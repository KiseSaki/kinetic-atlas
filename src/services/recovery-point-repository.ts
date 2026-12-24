import { parseBackup } from './backup-service';
import { sha256Hex } from './media-cache-integrity';

const retainedPoints = 3;
const maximumPoints = 8;
const abandonedAfterMs = 24 * 60 * 60 * 1000;
export const RECOVERY_POINT_MAX_BYTES = 16 * 1024 * 1024;
export const RECOVERY_POINT_MAX_FILE_BYTES = RECOVERY_POINT_MAX_BYTES + 1024;

const pointName = /^(\d{16})\.json$/u;
const reasons = ['incremental', 'overwrite', 'rollback'] as const;
export type RecoveryPointReason = typeof reasons[number];

export interface RecoveryPointInfo {
  id: string;
  createdAt: string;
  reason: RecoveryPointReason;
  bytes: number;
  counts: { plans: number; logs: number };
}

export interface RecoveryPointListing {
  points: RecoveryPointInfo[];
  issue: string | null;
}

export interface RecoveryPointStorage {
  prepare(json: string, reason: RecoveryPointReason, expectedId?: string): Promise<RecoveryPointInfo>;
  confirm(id: string): Promise<void>;
  discard(id: string): Promise<void>;
  read(id: string): Promise<string>;
  list(): Promise<RecoveryPointListing>;
}

/** 仓储独占命名空间，跨标签页的后端必须按既有键集合核对新增事务。 */
export interface RecoveryPointFiles {
  keys(): Promise<string[]>;
  get(name: string): Promise<string | null>;
  add(name: string, content: string, expectedKeys?: readonly string[]): Promise<void>;
  remove(names: readonly string[], expectedKeys?: readonly string[]): Promise<void>;
}

export class RecoveryPointChangedError extends Error {
  constructor() {
    super('恢复点已变化，请重新核对后再回滚。');
  }
}

export function recoveryPointNames(keys: readonly unknown[]): string[] {
  return keys.filter((name): name is string => typeof name === 'string' && /^\d{16}\.(?:json|ok)$/u.test(name)).sort();
}

function pointIds(keys: readonly string[]): string[] {
  return keys.flatMap((key) => pointName.exec(key)?.[1] ?? []).sort().reverse();
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

function isReason(value: unknown): value is RecoveryPointReason {
  return reasons.some((reason) => value === reason);
}

export function describeLocalBackupContent(json: string): RecoveryPointInfo['counts'] {
  const envelope = record(JSON.parse(json));
  const data = record(envelope?.data);
  const settings = record(data?.aiSettings);
  const fields = ['app', 'backupVersion', 'stateVersion', 'exportedAt', 'data', 'localExerciseNotes'];
  if (!envelope || !data || Object.keys(envelope).some((key) => !fields.includes(key))
    || (settings && (settings.apiKey || settings.consentAccepted || settings.sceneConsent !== undefined))) {
    throw new Error('恢复点包含不应保存的本机字段。');
  }
  const { data: backup } = parseBackup(json);
  if (envelope.localExerciseNotes !== undefined) {
    const notes = record(envelope.localExerciseNotes);
    const exerciseIds = new Set(backup.customExercises.map(({ id }) => id));
    if (!notes || Object.entries(notes).some(([id, note]) => !exerciseIds.has(id) || typeof note !== 'string')) {
      throw new Error('恢复点的本机动作备注无效。');
    }
  }
  return { plans: backup.plans.length, logs: backup.workoutLogs.length };
}

export function localBackupChecksum(identity: readonly string[], content: Uint8Array): string {
  // 固定格式的元数据与正文各自核验，避免为了拼接正文再分配一份大缓冲区。
  return sha256Hex(new TextEncoder().encode(JSON.stringify([...identity, sha256Hex(content)])));
}

export function readLocalBackupFrame(file: string | null) {
  if (file === null || file.length > RECOVERY_POINT_MAX_FILE_BYTES) throw new Error('恢复点文件无法读取。');
  const split = file.indexOf('\n');
  if (split < 0 || split > 1024) throw new Error('恢复点文件格式无效。');
  return { header: record(JSON.parse(file.slice(0, split))), json: file.slice(split + 1) };
}

function readPoint(id: string, file: string | null) {
  const { header, json } = readLocalBackupFrame(file);
  const { createdAt, reason, bytes, checksum } = header ?? {};
  if (header?.version !== 1 || header.id !== id || !isReason(reason)
    || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))
    || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > RECOVERY_POINT_MAX_BYTES) {
    throw new Error('恢复点元数据无效。');
  }
  const encoded = new TextEncoder().encode(json);
  if (encoded.length !== bytes || checksum !== localBackupChecksum([id, reason, createdAt], encoded)) throw new Error('恢复点完整性校验失败。');
  return { info: { id, createdAt, reason, bytes, counts: describeLocalBackupContent(json) }, json };
}

/** 导入前只新增独立文件。主键成功后再确认并轮换，主键失败只能清理本次暂存。 */
export function createRecoveryPointStorage(files: RecoveryPointFiles, now = Date.now): RecoveryPointStorage {
  let tail = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = tail.then(operation);
    tail = pending.then(() => undefined, () => undefined);
    return pending;
  };

  const checked = async (id: string) => readPoint(id, await files.get(`${id}.json`));

  async function inspect(keys: readonly string[]): Promise<RecoveryPointListing> {
    const points: RecoveryPointInfo[] = [];
    let corrupt = false;
    for (const id of pointIds(keys)) {
      try { points.push((await checked(id)).info); } catch { corrupt = true; }
    }
    return { points, issue: corrupt ? '有恢复点已损坏或无法读取，仍可使用通过核对的副本。' : null };
  }

  async function keys() {
    try { return recoveryPointNames(await files.keys()); } catch {
      throw new Error('无法读取设备上的恢复点。请检查本机存储后重试。');
    }
  }

  return {
    prepare: (json, reason, expectedId) => serial(async () => {
      const existing = await keys();
      const ids = pointIds(existing);
      if (expectedId !== undefined && (await inspect(existing)).points[0]?.id !== expectedId) throw new RecoveryPointChangedError();
      if (!isReason(reason)) throw new Error('恢复点来源无效。');
      if (ids.length >= maximumPoints) throw new Error('本机恢复点已达到存储上限，已保留现有副本。');
      if (json.length > RECOVERY_POINT_MAX_BYTES) throw new Error('本机数据超过恢复点的 16 MB 上限。');
      const encoded = new TextEncoder().encode(json);
      if (encoded.byteLength > RECOVERY_POINT_MAX_BYTES) throw new Error('本机数据超过恢复点的 16 MB 上限。');

      let counts: RecoveryPointInfo['counts'];
      try { counts = describeLocalBackupContent(json); } catch {
        throw new Error('本机数据未通过恢复点校验，原训练数据已保留。');
      }
      const timestamp = now();
      const id = String(Math.max(timestamp, Number(ids[0] ?? 0) + 1)).padStart(16, '0');
      const createdAt = new Date(timestamp).toISOString();
      const info = { id, createdAt, reason, bytes: encoded.byteLength, counts };
      const name = `${id}.json`;
      const header = { version: 1, id, createdAt, reason, bytes: info.bytes, checksum: localBackupChecksum([id, reason, createdAt], encoded) };
      const file = `${JSON.stringify(header)}\n${json}`;
      let added = false;
      try {
        await files.add(name, file, existing);
        added = true;
        // 等待存储提交，并从正式位置逐字核对后才交还主数据写入许可。
        if (await files.get(name) !== file) throw new Error('恢复点回读失败。');
      } catch (error) {
        if (added) await files.remove([name]).catch(() => undefined);
        if (error instanceof RecoveryPointChangedError) throw error;
        throw new Error('无法保存并核对恢复点。请检查本机存储空间后重试。');
      }
      return info;
    }),

    confirm: (id) => serial(async () => {
      const existing = await keys();
      if (!pointIds(existing).includes(id)) throw new RecoveryPointChangedError();
      const marker = `${id}.ok`;
      const current = (await checked(id)).info;
      if (!existing.includes(marker)) await files.add(marker, '1');
      const confirmed = new Set([...existing, marker]);
      const { points } = await inspect(existing);
      const retained = points.filter((point) => confirmed.has(`${point.id}.ok`)).slice(0, retainedPoints);
      if (retained.length < retainedPoints) return;
      const oldest = retained.at(-1)!.id;
      const olderThan = Date.parse(current.createdAt) - abandonedAfterMs;
      const available = new Map(points.map((point) => [point.id, point]));
      // 仅在已有足够的新副本时清除更旧的已确认点或明显中断的上次暂存。
      const expired = pointIds(existing).filter((candidate) => candidate < oldest && (
        confirmed.has(`${candidate}.ok`) || (available.has(candidate) && Date.parse(available.get(candidate)!.createdAt) < olderThan)
      ));
      if (expired.length) {
        await files.remove(expired.flatMap((expiredId) => [`${expiredId}.json`, `${expiredId}.ok`]), [...confirmed].sort());
      }
    }),

    discard: (id) => serial(async () => {
      const existing = await keys();
      if (!pointIds(existing).includes(id) || existing.includes(`${id}.ok`)) return;
      const others = existing.filter((key) => key !== `${id}.json`);
      if ((await inspect(others)).points.length) await files.remove([`${id}.json`], existing);
    }),

    read: (id) => serial(async () => {
      if (!/^\d{16}$/u.test(id)) throw new RecoveryPointChangedError();
      try { return (await checked(id)).json; } catch { throw new Error('恢复点已损坏、被清理或无法读取。'); }
    }),

    list: () => serial(async () => inspect(await keys())),
  };
}
