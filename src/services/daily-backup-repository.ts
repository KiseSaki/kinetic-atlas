import type { LocalDateKey } from '@/types/training';
import { calendarOpeningDate, shiftLocalDateKey } from './calendar-service';
import {
  describeLocalBackupContent, localBackupChecksum, readLocalBackupFrame, RECOVERY_POINT_MAX_BYTES,
  RecoveryPointChangedError, type RecoveryPointFiles,
} from './recovery-point-repository';

const retentionDays = 7;
const maximumFiles = retentionDays + 1;
const settingsName = /^settings-(\d{16})\.json$/u;
const archiveName = /^archive-(\d{4}-\d{2}-\d{2})-(\d{16})\.json$/u;
const temporaryFile = 'writing.pending';

export interface DailyBackupInfo {
  date: LocalDateKey;
  createdAt: string;
  bytes: number;
  counts: { plans: number; logs: number };
  fingerprint: string;
}

export interface DailyBackupListing {
  enabled: boolean;
  points: DailyBackupInfo[];
  issue: string | null;
  clearedToday: boolean;
}

export interface DailyBackupStorage {
  ensure(day: LocalDateKey, snapshot: () => string | null): Promise<'saved' | 'present' | 'disabled' | 'empty' | 'cleared'>;
  list(today: LocalDateKey): Promise<DailyBackupListing>;
  read(day: LocalDateKey, expectedFingerprint?: string): Promise<string>;
  setEnabled(enabled: boolean): Promise<void>;
  clear(today: LocalDateKey): Promise<void>;
}

export class DailyBackupChangedError extends Error {
  constructor() { super('每日备份已变化或清理，请重新读取后再恢复。'); }
}

interface DailySettings {
  version: 1;
  enabled: boolean;
  clearedThrough: LocalDateKey | null;
}

interface ArchiveKey {
  name: string;
  date: LocalDateKey;
}

function validDay(day: unknown): day is LocalDateKey {
  return typeof day === 'string' && day.length > 0 && calendarOpeningDate(day, '') === day;
}

function requireDay(day: LocalDateKey) {
  if (!validDay(day)) throw new Error('每日备份要求有效的设备日期。');
}

export function dailyBackupNames(keys: readonly unknown[]): string[] {
  return keys.filter((key): key is string => typeof key === 'string'
    && (archiveName.test(key) || settingsName.test(key) || key === temporaryFile)).sort();
}

function archives(keys: readonly string[]): ArchiveKey[] {
  return keys.slice().reverse().flatMap((name) => {
    const [, date] = archiveName.exec(name) ?? [];
    return validDay(date) ? [{ name, date }] : [];
  });
}

function readArchive({ name, date }: ArchiveKey, file: string | null) {
  const { header, json } = readLocalBackupFrame(file);
  const { createdAt, bytes, fingerprint, counts } = header ?? {};
  if (header?.version !== 1 || header.name !== name || header.date !== date
    || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))
    || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > RECOVERY_POINT_MAX_BYTES
    || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(fingerprint)) {
    throw new Error('每日备份元数据无效。');
  }
  const content = new TextEncoder().encode(json);
  if (bytes !== content.byteLength || fingerprint !== localBackupChecksum([name, createdAt], content)) {
    throw new Error('每日备份完整性校验失败。');
  }
  const reviewed = describeLocalBackupContent(json);
  if (JSON.stringify(counts) !== JSON.stringify(reviewed)) {
    throw new Error('每日备份完整性校验失败。');
  }
  return { info: { date, createdAt, bytes, fingerprint, counts: reviewed }, json };
}

/** 每日归档与导入前恢复点使用不同命名空间。归档失败留在备份功能中反馈。 */
export function createDailyBackupStorage(files: RecoveryPointFiles, now = Date.now): DailyBackupStorage {
  let tail = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = tail.then(operation);
    tail = pending.then(() => undefined, () => undefined);
    return pending;
  };

  async function retryOnChange<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await operation(); } catch (error) {
        if (!(error instanceof RecoveryPointChangedError)) throw error;
      }
    }
    throw new DailyBackupChangedError();
  }

  async function keys() {
    try { return dailyBackupNames(await files.keys()); } catch {
      throw new Error('无法读取本机每日备份。请检查设备或浏览器的存储权限后重试。');
    }
  }

  async function settings(keys: readonly string[]): Promise<DailySettings> {
    const current = keys.findLast((name) => settingsName.test(name));
    if (!current) return { version: 1, enabled: true, clearedThrough: null };
    try {
      const raw = await files.get(current);
      if (!raw) throw new RecoveryPointChangedError();
      const value = JSON.parse(raw) as Partial<DailySettings> | null;
      if (value?.version === 1 && typeof value.enabled === 'boolean' && (value.clearedThrough === null || validDay(value.clearedThrough))) {
        return { version: 1, enabled: value.enabled, clearedThrough: value.clearedThrough };
      }
    } catch (error) {
      if (error instanceof RecoveryPointChangedError) throw error;
    }
    throw new Error('无法读取每日备份设置。请检查本机存储后重试。');
  }

  function nextId(keys: readonly string[], timestamp: number) {
    return String(Math.max(timestamp, ...keys.flatMap((key) => key === temporaryFile ? [] : [Number(key.slice(-21, -5)) + 1]))).padStart(16, '0');
  }

  async function addChecked(name: string, raw: string, existing: string[], failure: string) {
    let added = false;
    try {
      await files.add(name, raw, existing);
      added = true;
      if (await files.get(name) !== raw) throw new Error('每日备份回读失败。');
    } catch (error) {
      if (added) await files.remove([name], [...existing, name].sort()).catch(() => undefined);
      if (error instanceof RecoveryPointChangedError) throw error;
      throw new Error(failure);
    }
  }

  async function saveSettings(value: DailySettings, existing: string[], remove: readonly string[] = []) {
    const name = `settings-${nextId(existing, now())}.json`;
    await addChecked(name, JSON.stringify(value), existing, '无法保存每日备份设置。请检查本机存储后重试。');
    const superseded = existing.filter((key) => settingsName.test(key));
    const expired = [...superseded, ...remove];
    if (expired.length) await removeFiles(expired, [...existing, name].sort());
  }

  async function removeFiles(names: string[], known: string[]) {
    try { await files.remove(names, known); } catch (error) {
      if (error instanceof RecoveryPointChangedError) throw error;
      throw new Error('本机每日备份清理未完成，请重试。');
    }
  }

  async function latest(candidates: readonly ArchiveKey[]) {
    let damaged = false;
    for (const key of candidates) {
      try { return { key, backup: readArchive(key, await files.get(key.name)), damaged }; } catch { damaged = true; }
    }
    return { key: null, backup: null, damaged };
  }

  async function prune(existing: string[], verified: ArchiveKey) {
    const oldest = shiftLocalDateKey(verified.date, 1 - retentionDays);
    // 设备时间回拨时保留较晚的现有归档，避免单次校时误清数据。
    const expired = archives(existing).filter(({ date, name }) => date < oldest || (date === verified.date && name !== verified.name));
    if (expired.length) await removeFiles(expired.map(({ name }) => name), existing);
  }

  return {
    ensure: (day, snapshot) => serial(() => retryOnChange(async () => {
      requireDay(day);
      const existing = await keys();
      const options = await settings(existing);
      if (!options.enabled) return 'disabled';
      if (options.clearedThrough && day <= options.clearedThrough) return 'cleared';
      const entries = archives(existing);
      const current = await latest(entries.filter(({ date }) => date === day));
      if (current.key) {
        await prune(existing, current.key);
        return 'present';
      }
      const json = snapshot();
      if (json === null) return 'empty';
      if (existing.filter((name) => archiveName.test(name)).length >= maximumFiles) {
        throw new Error('本机每日备份已达到容量上限，现有归档仍可核对。');
      }
      if (json.length > RECOVERY_POINT_MAX_BYTES) throw new Error('本机数据超过每日备份的 16 MiB 上限。');
      const encoded = new TextEncoder().encode(json);
      if (encoded.byteLength > RECOVERY_POINT_MAX_BYTES) throw new Error('本机数据超过每日备份的 16 MiB 上限。');
      let counts: DailyBackupInfo['counts'];
      try { counts = describeLocalBackupContent(json); } catch { throw new Error('本机数据未通过每日备份校验。'); }
      const timestamp = now();
      const name = `archive-${day}-${nextId(existing, timestamp)}.json`;
      const createdAt = new Date(timestamp).toISOString();
      const fingerprint = localBackupChecksum([name, createdAt], encoded);
      const header = { version: 1, name, date: day, createdAt, bytes: encoded.byteLength, counts, fingerprint };
      await addChecked(name, `${JSON.stringify(header)}\n${json}`, existing, '每日备份写入或回读失败。请检查本机存储空间后重试。');
      await prune([...existing, name].sort(), { name, date: day });
      return 'saved';
    })),

    list: (today) => serial(() => retryOnChange(async () => {
      requireDay(today);
      const existing = await keys();
      const options = await settings(existing);
      const oldest = shiftLocalDateKey(today, 1 - retentionDays);
      const entries = archives(existing);
      const filesOnDisk = existing.filter((name) => archiveName.test(name)).length;
      const { clearedThrough } = options;
      const days = new Map<LocalDateKey, ArchiveKey[]>();
      for (const entry of entries) {
        if (entry.date < oldest || entry.date > today) continue;
        const sameDate = days.get(entry.date);
        if (sameDate) sameDate.push(entry);
        else days.set(entry.date, [entry]);
      }
      let damaged = false;
      const points: DailyBackupInfo[] = [];
      for (const sameDate of days.values()) {
        const review = await latest(sameDate);
        damaged ||= review.damaged;
        if (review.backup) points.push(review.backup.info);
      }
      const issues = [
        damaged || filesOnDisk > entries.length ? '有每日备份已损坏或无法读取，仍可使用通过核对的归档。' : '',
        entries.some(({ date }) => date < oldest) ? '本机仍有超过七天的归档，可手动清理。' : '',
        entries.some(({ date }) => date > today) ? '设备日期早于部分归档日期，校时后可重新查看。' : '',
        filesOnDisk >= maximumFiles ? '每日备份已达到容量上限。' : '',
        existing.includes(temporaryFile) || (clearedThrough && entries.some(({ date }) => date <= clearedThrough))
          ? '本机仍有上次未清理的备份文件，可重新清理。' : '',
      ];
      return {
        enabled: options.enabled, points, issue: issues.filter(Boolean).join(' ') || null,
        clearedToday: !!clearedThrough && today <= clearedThrough,
      };
    })),

    read: (day, expectedFingerprint) => serial(async () => {
      requireDay(day);
      const review = await latest(archives(await keys()).filter(({ date }) => date === day));
      if (!review.backup) {
        if (review.damaged) throw new Error('这天的每日备份已损坏或无法读取。');
        throw new DailyBackupChangedError();
      }
      if (expectedFingerprint !== undefined && review.backup.info.fingerprint !== expectedFingerprint) throw new DailyBackupChangedError();
      return review.backup.json;
    }),

    setEnabled: (enabled) => serial(() => retryOnChange(async () => {
      const existing = await keys();
      const current = await settings(existing);
      if (enabled !== current.enabled) await saveSettings({ ...current, enabled }, existing);
    })),

    clear: (today) => serial(() => retryOnChange(async () => {
      requireDay(today);
      const existing = await keys();
      const current = await settings(existing);
      const clearedThrough = current.clearedThrough && current.clearedThrough > today ? current.clearedThrough : today;
      // 先持久化停止当天自动写入的标记，再仅清理每日仓储中的归档文件。
      await saveSettings({ ...current, clearedThrough }, existing, existing.filter((name) => archiveName.test(name) || name === temporaryFile));
    })),
  };
}
