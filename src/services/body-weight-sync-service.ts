import type { BodyWeightData, BodyWeightRecord, BodyWeightRevision } from '@/types/body-weight';
import { calendarOpeningDate } from '@/services/calendar-service';
import { sha256Hex } from './media-cache-integrity';

export interface BodyWeightConflict {
  local: BodyWeightRecord;
  remote: BodyWeightRecord;
}

export class BodyWeightConflictError extends Error {
  constructor() {
    super('两端有不同的体重更正。请进入「处理冲突」重新读取，核对后选择保留哪一端。');
  }
}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export function mergeBodyWeightDeletions(one: readonly string[] = [], two: readonly string[] = []) {
  return [...new Set([...one, ...two])].sort();
}

export function retainBodyWeightRecords(records: BodyWeightRecord[], deletions: readonly string[]) {
  const removed = new Set(deletions);
  return records.some(({ id }) => removed.has(id)) ? records.filter(({ id }) => !removed.has(id)) : records;
}

function readRevision(value: unknown): BodyWeightRevision {
  const revision = value as Partial<BodyWeightRevision> | null;
  if (!revision || !nonEmpty(revision.id) || !Array.isArray(revision.supersedes)
    || !revision.supersedes.every(nonEmpty) || revision.supersedes.includes(revision.id)) {
    throw new Error('体重更正的版本格式无效。');
  }
  return { id: revision.id, supersedes: [...new Set(revision.supersedes)].sort() };
}

function fingerprint(record: BodyWeightRecord) {
  const { id, weightKg, localDate, recordedAt, source } = record;
  return sha256Hex(new TextEncoder().encode(JSON.stringify([id, weightKg, localDate, recordedAt, source])));
}

const versionId = (record: BodyWeightRecord) => record.revision?.id ?? `bw-base-${fingerprint(record)}`;

/** 旧文件中的任何版本或删除字段都不能充当新格式的证据。 */
export function readBodyWeightData(records: unknown, deleted: unknown, version: number): BodyWeightData {
  if (records !== undefined && !Array.isArray(records)) throw new Error('体重记录格式无效。');
  const current = version >= 30;
  if (current && deleted !== undefined && (!Array.isArray(deleted) || !deleted.every(nonEmpty))) {
    throw new Error('体重删除记录格式无效。');
  }
  const bodyWeightDeletions = current && Array.isArray(deleted) ? mergeBodyWeightDeletions(deleted) : [];
  const ids = new Set<string>();
  const bodyWeightRecords = (Array.isArray(records) ? records as BodyWeightRecord[] : []).map((record) => {
    if (!record || !nonEmpty(record.id) || !Number.isFinite(record.weightKg)
      || !nonEmpty(record.recordedAt) || !['manual', 'workout', 'onboarding'].includes(record.source) || ids.has(record.id)) {
      throw new Error('体重记录格式无效。');
    }
    ids.add(record.id);
    const { id, weightKg, recordedAt, source, revision } = record;
    // v8 等旧记录可能未保存本地日。沿用时间戳的日期，避免两端按各自时区算出不同版本。
    const derive = !current && record.localDate === undefined;
    const localDate = derive ? recordedAt.slice(0, 10) : record.localDate;
    if (!nonEmpty(localDate) || !calendarOpeningDate(localDate, '') || !Number.isFinite(Date.parse(recordedAt))) {
      throw new Error('体重记录日期无效。');
    }
    const base: BodyWeightRecord = { id, weightKg, localDate, recordedAt, source };
    if (derive || (current && record.dateFromTimestamp === true && recordedAt.startsWith(localDate))) base.dateFromTimestamp = true;
    return current && revision !== undefined ? { ...base, revision: readRevision(revision) } : base;
  });
  return { bodyWeightRecords: retainBodyWeightRecords(bodyWeightRecords, bodyWeightDeletions), bodyWeightDeletions };
}

export function reviseBodyWeight(record: BodyWeightRecord, weightKg: number, id: string): BodyWeightRecord {
  return { ...record, weightKg, revision: { id, supersedes: [...(record.revision?.supersedes ?? []), versionId(record)].sort() } };
}

const sameValue = (one: BodyWeightRecord, two: BodyWeightRecord) => one.weightKg === two.weightKg
  && one.recordedAt === two.recordedAt && one.localDate === two.localDate && one.source === two.source;

function descendsFrom(one: BodyWeightRecord, two: BodyWeightRecord) {
  return !!one.revision && one.revision.supersedes.includes(versionId(two));
}

/** 选中的头同时记下另一条分支，随后再见到旧副本也不会重开已核对的冲突。 */
function adopt(chosen: BodyWeightRecord, other: BodyWeightRecord): BodyWeightRecord {
  const first = chosen.revision;
  const second = other.revision;
  const id = first && (first.id !== second?.id || sameValue(chosen, other)) ? first.id
    : `bw-choice-${fingerprint(chosen)}`;
  const supersedes = [...new Set([...(first?.supersedes ?? []), ...(second?.supersedes ?? []), versionId(chosen), versionId(other)])]
    .filter((version) => version !== id).sort();
  if (first?.id === id && supersedes.length === first.supersedes.length
    && supersedes.every((version, index) => version === first.supersedes[index])) return chosen;
  return { ...chosen, revision: { id, supersedes } };
}

function agreedRecord(local: BodyWeightRecord, remote: BodyWeightRecord) {
  const localAfter = descendsFrom(local, remote);
  const remoteAfter = descendsFrom(remote, local);
  if (localAfter !== remoteAfter) return localAfter ? adopt(local, remote) : adopt(remote, local);
  if (!sameValue(local, remote)) return undefined;
  if (!local.revision || !remote.revision) return local.revision ? adopt(local, remote) : remote.revision ? adopt(remote, local) : local;
  return local.revision.id <= remote.revision.id ? adopt(local, remote) : adopt(remote, local);
}

/** 普通合并只用可以核对的因果依据。同值分支合拢，不同值保留给本人确认。 */
export function previewBodyWeightMerge(remote: BodyWeightData, local: BodyWeightData): { data: BodyWeightData; conflicts: BodyWeightConflict[] } {
  const bodyWeightDeletions = mergeBodyWeightDeletions(remote.bodyWeightDeletions, local.bodyWeightDeletions);
  const records = new Map(retainBodyWeightRecords(remote.bodyWeightRecords, bodyWeightDeletions).map((row) => [row.id, row]));
  const conflicts: BodyWeightConflict[] = [];
  for (const row of retainBodyWeightRecords(local.bodyWeightRecords, bodyWeightDeletions)) {
    const incoming = records.get(row.id);
    const agreed = incoming ? agreedRecord(row, incoming) : row;
    if (agreed) records.set(row.id, agreed);
    else if (incoming) {
      conflicts.push({ local: row, remote: incoming });
      records.delete(row.id);
    }
  }
  return { data: { bodyWeightRecords: [...records.values()], bodyWeightDeletions }, conflicts };
}

/** 整份覆盖采用选中的分支，但保留明确删除和两端已经证实的新版本。 */
export function overwriteBodyWeightData(source: BodyWeightData, target: BodyWeightData): BodyWeightData {
  const bodyWeightDeletions = mergeBodyWeightDeletions(source.bodyWeightDeletions, target.bodyWeightDeletions);
  const prior = new Map(target.bodyWeightRecords.map((row) => [row.id, row]));
  const bodyWeightRecords = retainBodyWeightRecords(source.bodyWeightRecords, bodyWeightDeletions).map((chosen) => {
    const other = prior.get(chosen.id);
    return other ? agreedRecord(chosen, other) ?? adopt(chosen, other) : chosen;
  });
  return { bodyWeightRecords, bodyWeightDeletions };
}
