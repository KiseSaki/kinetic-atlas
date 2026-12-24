import { exerciseById } from '@/data';
import { backupDisclosure, chatDeletionImpact, exportBackup, parseBackup, restoreCustomExerciseNotes, summarizeBackup, type BackupSummary } from '@/services/backup-service';
import { BodyWeightConflictError, overwriteBodyWeightData, previewBodyWeightMerge } from '@/services/body-weight-sync-service';
import type { BodyWeightData } from '@/types/body-weight';
import { mergeChatSessionDeletions, retainChatSessions } from '@/services/chat-deletion-service';
import { normalizeCompareIds } from '@/services/compare-selection';
import { assertSyncCurrent, decideSyncDraft, SyncDraftCancelledError, syncDraftReview, uploadDraftReview, type SyncDraftOptions } from '@/services/sync-draft-service';
import { sanitizedAIFields, type PersistedUserState } from '@/stores/user-persistence';
import { mergeWorkoutCombinationDeletions, retainWorkoutCombinations } from '@/services/workout-combination-service';
import { mergeOriginalWorkoutLogs, repairLegacyWorkoutLogSetIds } from '@/services/workout-log-identity';
import { mergeWorkoutLogRevisions } from '@/services/workout-log-revision-service';
import type { ChatSession } from '@/types/ai';
import type { CustomExercise } from '@/types/exercise';

export {
  describeSyncDraftSide, SyncDraftCancelledError, type ResolveSyncDraft, type SyncDraftChoice,
  type SyncDraftOptions, type SyncDraftReview, type SyncDraftSummary,
} from '@/services/sync-draft-service';

/**
 * WebDAV 远程同步纯函数。
 * 不提供账号体系，用户自行填写 WebDAV 地址与凭据；同步只由用户手动触发，绝不后台自动执行。
 * 网络操作通过注入的 fetch 执行，便于在测试中使用内存模拟，不依赖真实网络。
 */

export const SYNC_FILE_NAME = 'kinetic-atlas-backup.json';

export interface SyncConfig {
  baseUrl: string;
  username: string;
  password: string;
}

export type SyncDirection = 'upload' | 'download' | 'merge';

export type WebDavMethod = 'PUT' | 'GET' | 'PROPFIND' | 'HEAD';

export type FetchLike = (url: string, init: {
  method: WebDavMethod;
  headers: Record<string, string>;
  signal?: AbortSignal;
  body?: string;
}) => Promise<{ status: number; text: () => Promise<string>; headers: { get: (name: string) => string | null } }>;

/** 规整 WebDAV 根地址：去除查询串与哈希，保证以单个斜杠结尾，便于后续拼接固定文件名。 */
export function normalizeBaseUrl(baseUrl: string): string {
  let clean = baseUrl.trim();
  if (!clean) throw new Error('请输入 WebDAV 地址');
  const hashIndex = clean.indexOf('#');
  if (hashIndex !== -1) clean = clean.slice(0, hashIndex);
  const queryIndex = clean.indexOf('?');
  if (queryIndex !== -1) clean = clean.slice(0, queryIndex);
  clean = clean.replace(/\/+$/, '');
  return `${clean}/`;
}

/** 拼接远程文件完整地址；baseUrl 需先经 normalizeBaseUrl 规整。 */
export function remoteFileUrl(baseUrl: string): string {
  return `${normalizeBaseUrl(baseUrl)}${SYNC_FILE_NAME}`;
}

/** 生成 Basic Auth 请求头；用户名或密码含中文等非 ASCII 字符时也按 UTF-8 正确编码。 */
function basicAuthHeader(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

export interface WebDavResult {
  status: number;
  body: string;
  etag: string | null;
  lastModified: string | null;
}

/** 发送一次 WebDAV 请求；网络层错误统一转成带中文说明的异常，不静默失败。 */
export async function requestWebDav(
  url: string,
  method: WebDavMethod,
  config: SyncConfig,
  body?: string,
  fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
  conditions: Record<string, string> = {},
): Promise<WebDavResult> {
  // 头与正文共用一个期限。部分原生适配器收到取消后仍可能不返回。
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new Error('WebDAV 请求超时'));
      controller.abort();
    }, 30_000);
  });
  try {
    const pending = fetchImpl(url, {
      method,
      signal: controller.signal,
      headers: {
        Authorization: basicAuthHeader(config.username, config.password),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...conditions,
      },
      ...(body !== undefined ? { body } : {}),
    });
    const response = await Promise.race([pending, deadline]);
    const text = await Promise.race([response.text(), deadline]);
    return { status: response.status, body: text, etag: response.headers.get('ETag'), lastModified: response.headers.get('Last-Modified') };
  } catch {
    const reason = controller.signal.aborted ? '请求超时' : '未收到完整响应';
    if (method === 'PUT') throw new Error(`WebDAV ${reason}，远端写入结果待核对。请重新读取两端备份，确认内容后再决定是否上传。`);
    if (controller.signal.aborted) throw new Error('读取 WebDAV 超时。请检查网络后重试。');
    throw new Error('无法连接 WebDAV 服务器，请检查地址与网络后重试');
  } finally {
    clearTimeout(timeout);
  }
}

/** PROPFIND 根目录，返回目录可读、文件可写状态与远程文件最后修改时间。 */
export async function testConnection(config: SyncConfig, fetchImpl?: FetchLike): Promise<{
  readable: boolean;
  writable: boolean;
  lastRemoteModified: string | null;
}> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const root = await requestWebDav(baseUrl, 'PROPFIND', config, undefined, fetchImpl);
  const readable = root.status >= 200 && root.status < 300;
  if (!readable) throw new Error(`WebDAV 服务器拒绝了连接请求（HTTP ${root.status}），请检查地址与凭据`);
  const file = await requestWebDav(remoteFileUrl(baseUrl), 'PROPFIND', config, undefined, fetchImpl);
  // 文件探针返回 404 表示目录可达但尚无备份文件，仍可尝试上传创建，视为可写
  const writable = (file.status >= 200 && file.status < 300) || file.status === 404;
  return {
    readable: true,
    writable,
    lastRemoteModified: extractLastModified(file.body),
  };
}

/** 从 PROPFIND 响应体提取 getlastmodified 属性值；未找到返回 null。 */
export function extractLastModified(propfindBody: string): string | null {
  const match = propfindBody.match(/<d:getlastmodified>([^<]+)<\/d:getlastmodified>/i);
  if (match?.[1]) return match[1];
  const alt = propfindBody.match(/<D:getlastmodified>([^<]+)<\/D:getlastmodified>/i);
  return alt?.[1] ?? null;
}

export interface RemoteFileInfo {
  exists: boolean;
  lastModified: string | null;
}

/** 检查远程文件是否存在并读取其最后修改时间。 */
export async function probeRemoteFile(config: SyncConfig, fetchImpl?: FetchLike): Promise<RemoteFileInfo> {
  const url = remoteFileUrl(normalizeBaseUrl(config.baseUrl));
  const result = await requestWebDav(url, 'PROPFIND', config, undefined, fetchImpl);
  if (result.status >= 200 && result.status < 300) {
    return { exists: true, lastModified: extractLastModified(result.body) };
  }
  if (result.status === 404) return { exists: false, lastModified: null };
  throw new Error(`无法确认远程备份是否存在（HTTP ${result.status}）。请检查地址与权限。`);
}

export class SyncRemoteChangedError extends Error {
  constructor() {
    super('远程备份已变化，请重新检查后再同步。');
  }
}

function remoteVersion({ etag, lastModified }: WebDavResult) {
  // If-Match 只接受单个强实体标签。日期必须能按 HTTP 标准格式完整回写。
  if (etag && /^"[\x21\x23-\x7e\x80-\xff]*"$/u.test(etag)) return etag;
  if (lastModified?.length === 29 && Number.isFinite(Date.parse(lastModified)) && new Date(lastModified).toUTCString() === lastModified) {
    return lastModified;
  }
  return null;
}

export const missingRemoteVersion = '服务器未提供可校验的版本，无法安全覆盖远端备份。仍可下载。请使用支持版本校验的服务器或新目录。';

function writeConditions(existing: WebDavResult, { expectedRaw, expectedVersion }: SyncDraftOptions): Record<string, string> {
  const version = remoteVersion(existing);
  if ((expectedRaw !== undefined && expectedRaw !== (existing.status === 404 ? null : existing.body))
    || (expectedVersion !== undefined && expectedVersion !== version)) throw new SyncRemoteChangedError();
  if (existing.status === 404) return { 'If-None-Match': '*' };
  if (!version) throw new Error(missingRemoteVersion);
  return version === existing.etag ? { 'If-Match': version } : { 'If-Unmodified-Since': version };
}

async function writeRemoteBackup(state: PersistedUserState, config: SyncConfig, nowIso: string, conditions: Record<string, string>, fetchImpl?: FetchLike): Promise<void> {
  const result = await requestWebDav(remoteFileUrl(config.baseUrl), 'PUT', config, exportBackup(state, nowIso), fetchImpl, conditions);
  if (result.status < 200 || result.status >= 300) {
    if (result.status === 412) throw new SyncRemoteChangedError();
    throw new Error(`上传失败（HTTP ${result.status}），服务器拒绝了写入请求`);
  }
}

function requireRemoteBackup(result: WebDavResult): string {
  if (result.status >= 200 && result.status < 300) return result.body;
  if (result.status === 404) throw new Error('远程还没有备份文件，请先执行一次上传');
  throw new Error(`下载失败（HTTP ${result.status}），服务器拒绝了读取请求`);
}

/** 上传前先确认远程格式可读取，防止用当前版本覆盖未来版本。 */
export async function uploadBackup(state: PersistedUserState, config: SyncConfig, nowIso: string, fetchImpl?: FetchLike, options: SyncDraftOptions = {}) {
  const existing = await requestWebDav(remoteFileUrl(config.baseUrl), 'GET', config, undefined, fetchImpl);
  const remote = existing.status === 404 ? undefined : parseBackup(requireRemoteBackup(existing)).data;
  const conditions = writeConditions(existing, options);
  const chatSessionDeletions = mergeChatSessionDeletions(state.chatSessionDeletions, remote?.chatSessionDeletions);
  const outgoing = { ...state, chatSessionDeletions, chatSessions: retainChatSessions(state.chatSessions, chatSessionDeletions) };
  const review = uploadDraftReview(state, remote, true);
  if (review && remote) await decideSyncDraft(review, state, remote, options);
  const workoutCombinationDeletions = mergeWorkoutCombinationDeletions(state.workoutCombinationDeletions, remote?.workoutCombinationDeletions ?? []);
  assertSyncCurrent(options, remote);
  await writeRemoteBackup({
    ...outgoing, workoutCombinations: retainWorkoutCombinations(state.workoutCombinations, workoutCombinationDeletions), workoutCombinationDeletions,
    ...(remote ? overwriteBodyWeightData(state, remote) : {}),
  }, config, nowIso, conditions, fetchImpl);
  return workoutCombinationDeletions;
}

/** 将版本与本次读取的文件绑定，防止把旧预览用于新版本。 */
export async function readRemoteBackup(config: SyncConfig, fetchImpl?: FetchLike) {
  const result = await requestWebDav(remoteFileUrl(config.baseUrl), 'GET', config, undefined, fetchImpl);
  return { raw: requireRemoteBackup(result), lastModified: result.lastModified, version: remoteVersion(result) };
}

export async function downloadRawBackup(config: SyncConfig, fetchImpl?: FetchLike): Promise<string> {
  return (await readRemoteBackup(config, fetchImpl)).raw;
}

/** 下载：GET 远程文件，解析为备份；非法内容抛出可读错误。 */
export async function downloadBackup(config: SyncConfig, fetchImpl?: FetchLike, local?: Pick<PersistedUserState, 'chatSessionDeletions'>): Promise<{ backup: PersistedUserState; summary: BackupSummary }> {
  const raw = await downloadRawBackup(config, fetchImpl);
  const backup = parseBackup(raw);
  if (local) {
    const deleted = mergeChatSessionDeletions(local.chatSessionDeletions, backup.data.chatSessionDeletions);
    backup.data.chatSessionDeletions = deleted;
    backup.data.chatSessions = retainChatSessions(backup.data.chatSessions, deleted);
  }
  return { backup: backup.data, summary: summarizeBackup(backup) };
}

/** 比较两个 ISO 时间先后：返回 true 表示 local 比 remote 更新。 */
export function isLocalNewer(localIso: string | null, remoteModified: string | null): boolean {
  if (!remoteModified) return true;
  if (!localIso) return false;
  return new Date(localIso).getTime() > Date.parse(remoteModified);
}

/** 顶层字段合并：计划、日志、跳过记录等按 ID 去重合并；同名计划取较新的 updatedAt。 */
export function mergeTopLevelFields(remote: PersistedUserState, local: PersistedUserState, beforeSync?: PersistedUserState,
  reviewedBodyWeights?: BodyWeightData): PersistedUserState {
  const weights = reviewedBodyWeights ?? (() => {
    const review = previewBodyWeightMerge(remote, local);
    if (review.conflicts.length) throw new BodyWeightConflictError();
    return review.data;
  })();
  const workoutCombinationDeletions = mergeWorkoutCombinationDeletions(remote.workoutCombinationDeletions, local.workoutCombinationDeletions);
  const remoteHistory = repairLegacyWorkoutLogSetIds(remote.workoutLogs, remote.workoutLogRevisions);
  const localHistory = repairLegacyWorkoutLogSetIds(local.workoutLogs, local.workoutLogRevisions);
  const workoutLogRevisions = mergeWorkoutLogRevisions(remoteHistory.workoutLogRevisions, localHistory.workoutLogRevisions);
  const customExercises = restoreCustomExerciseNotes(
    mergeByIdNewest(remote.customExercises, local.customExercises, (exercise) => exercise.updatedAt, beforeSync?.customExercises, customExerciseMetadataChanged),
    local.customExercises,
  );
  const customExerciseIds = new Set(customExercises.map(({ id }) => id));
  const chatSessionDeletions = mergeChatSessionDeletions(local.chatSessionDeletions, remote.chatSessionDeletions);
  const selected = mergeByIdNewest(remote.chatSessions, beforeSync?.chatSessions ?? local.chatSessions, (session) => session.updatedAt);
  const chatSessions = retainChatSessions(beforeSync
    ? appendPendingChatMessages(selected, beforeSync.chatSessions, local.chatSessions)
    : selected, chatSessionDeletions);
  const achievements = new Map<string, PersistedUserState['achievements'][number]>();
  for (const achievement of [...remote.achievements, ...local.achievements]) {
    const previous = achievements.get(achievement.id);
    if (!previous || Date.parse(achievement.unlockedAt) < Date.parse(previous.unlockedAt)) achievements.set(achievement.id, achievement);
  }
  return {
    ...local,
    plans: mergeByIdNewest(remote.plans, local.plans, (plan) => plan.updatedAt, beforeSync?.plans),
    customExercises,
    workoutLogs: mergeOriginalWorkoutLogs(remoteHistory.workoutLogs, localHistory.workoutLogs, workoutLogRevisions),
    workoutLogRevisions,
    workoutSkips: mergeById(remote.workoutSkips, local.workoutSkips),
    workoutCombinations: retainWorkoutCombinations(
      mergeByIdNewest(remote.workoutCombinations, local.workoutCombinations, (combination) => combination.updatedAt, beforeSync?.workoutCombinations),
      workoutCombinationDeletions,
    ),
    workoutCombinationDeletions,
    achievements: [...achievements.values()],
    ...weights,
    ...sanitizedAIFields(local.aiSettings, chatSessions, remote.aiSettings.apiKey),
    chatSessionDeletions,
    favorites: appendUnique(local.favorites, remote.favorites, beforeSync?.favorites),
    recentViewed: appendUnique(local.recentViewed, remote.recentViewed, beforeSync?.recentViewed),
    recentSearches: appendUnique(local.recentSearches, remote.recentSearches, beforeSync?.recentSearches),
    compareIds: normalizeCompareIds(appendUnique(local.compareIds, remote.compareIds, beforeSync?.compareIds),
      (id) => exerciseById.has(id) || customExerciseIds.has(id)),
    onboardingCompleted: local.onboardingCompleted || remote.onboardingCompleted,
  };
}

function customExerciseMetadataChanged(previous: CustomExercise | undefined, current: CustomExercise): boolean {
  return !previous || previous.updatedAt !== current.updatedAt || previous.archivedAt !== current.archivedAt
    || previous.chineseName !== current.chineseName || previous.englishName !== current.englishName
    || previous.exerciseType !== current.exerciseType || previous.muscleId !== current.muscleId
    || previous.equipment !== current.equipment || previous.laterality !== current.laterality || previous.createdAt !== current.createdAt;
}

function remoteWithoutLocalDeletions<T extends { id: string }>(remote: T[], local: T[], beforeSync?: T[]): T[] {
  if (!beforeSync) return remote;
  const retained = new Set(local.map(({ id }) => id));
  const removed = new Set(beforeSync.filter(({ id }) => !retained.has(id)).map(({ id }) => id));
  return remote.filter(({ id }) => !removed.has(id));
}

/** 按 ID 合并两个列表，同 ID 条目保留本地已有值。 */
function mergeById<T extends { id: string }>(remote: T[], local: T[], beforeSync?: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of remoteWithoutLocalDeletions(remote, local, beforeSync)) byId.set(item.id, item);
  for (const item of local) byId.set(item.id, item);
  return [...byId.values()];
}

/** 按 ID 合并两个列表，并针对具有时间戳的条目保留更新时间更新的那份。 */
function mergeByIdNewest<T extends { id: string }>(
  remote: T[], local: T[], getUpdatedAt: (item: T) => string, beforeSync?: T[],
  locallyEdited: (previous: T | undefined, current: T) => boolean = (previous, current) => previous !== current,
): T[] {
  const original = beforeSync && new Map(beforeSync.map((item) => [item.id, item]));
  const byId = new Map<string, T>();
  for (const item of remoteWithoutLocalDeletions(remote, local, beforeSync)) byId.set(item.id, item);
  for (const item of local) {
    const existing = byId.get(item.id);
    const editedDuringSync = original && locallyEdited(original.get(item.id), item);
    if (!editedDuringSync && existing && Date.parse(getUpdatedAt(existing)) > Date.parse(getUpdatedAt(item))) continue;
    byId.set(item.id, item);
  }
  return [...byId.values()];
}

/** 先按原规则选定会话，网络或落盘等待期间只补本机新发、收到的消息。删除标记由调用方统一过滤。 */
export function appendPendingChatMessages(applied: ChatSession[], before: ChatSession[], current: ChatSession[]) {
  if (before === current) return applied;
  const original = new Map(before.map((session) => [session.id, session]));
  const result = new Map(applied.map((session) => [session.id, session]));
  for (const session of current) {
    const previous = original.get(session.id);
    if (session === previous) continue;
    if (!previous) {
      result.set(session.id, session);
      continue;
    }
    // 整份覆盖已移除这个会话，迟到的消息不能把它带回。
    const selected = result.get(session.id);
    if (!selected) continue;
    const known = new Set([...previous.messages, ...selected.messages].map(({ id }) => id));
    const added = session.messages.filter(({ id }) => !known.has(id));
    const first = added[0];
    if (!first) continue;
    result.set(session.id, {
      ...selected, messages: [...selected.messages, ...added],
      title: selected.messages.length === 0 && first.role === 'user' ? first.content.slice(0, 20) : selected.title,
      updatedAt: Date.parse(selected.updatedAt) > Date.parse(session.updatedAt) ? selected.updatedAt : session.updatedAt,
    });
  }
  return [...result.values()];
}

/** 保持本地顺序在前，把远程中尚未出现过的条目追加到末尾。 */
export function appendUnique(local: string[], remote: string[], beforeSync?: string[]): string[] {
  const seen = new Set(local);
  const removed = new Set(beforeSync?.filter((item) => !seen.has(item)));
  const added: string[] = [];
  for (const item of remote) {
    if (!seen.has(item) && !removed.has(item)) {
      seen.add(item);
      added.push(item);
    }
  }
  return [...local, ...added];
}

export interface SyncConflictInfo {
  remoteExists: boolean;
  remoteModified: string | null;
  localLastSyncedAt: string | null;
  remoteChangedSinceLastSync: boolean;
}

/** 判断是否需要冲突处理：本地从未同步或远程在最近一次同步后发生变化时需要。 */
export function detectConflict(remoteInfo: RemoteFileInfo, lastSyncedAt: string | null): SyncConflictInfo {
  const remoteChangedSinceLastSync = remoteInfo.exists && (!lastSyncedAt || (remoteInfo.lastModified !== null && Date.parse(remoteInfo.lastModified) > Date.parse(lastSyncedAt)));
  return {
    remoteExists: remoteInfo.exists,
    remoteModified: remoteInfo.lastModified,
    localLastSyncedAt: lastSyncedAt,
    remoteChangedSinceLastSync,
  };
}

/** 下载并直接覆盖本地状态（保留用户选择的“保留远程”策略）。 */
export async function applyRemoteOverLocal(config: SyncConfig, fetchImpl?: FetchLike, local?: Pick<PersistedUserState, 'chatSessionDeletions'>) {
  return downloadBackup(config, fetchImpl, local);
}

/** 上传本地状态并覆盖远程（保留用户选择的“保留本地”策略）。 */
export function applyLocalOverRemote(state: PersistedUserState, config: SyncConfig, nowIso: string, fetchImpl?: FetchLike, options?: SyncDraftOptions) {
  return uploadBackup(state, config, nowIso, fetchImpl, options);
}

export function describeSyncDraft(local: PersistedUserState, remote: PersistedUserState, merged = mergeTopLevelFields(remote, local), protectedWrite = false) {
  return syncDraftReview(local, remote, merged, protectedWrite);
}

/** 合并共用同一次读取的原文和版本。各自保留时，回传备份与本机结果只差各自的草稿。 */
export async function applyMergeSync(state: PersistedUserState, config: SyncConfig, nowIso: string, fetchImpl?: FetchLike, options: SyncDraftOptions = {}): Promise<{ remote: PersistedUserState; merged: PersistedUserState; summary: BackupSummary }> {
  const existing = await requestWebDav(remoteFileUrl(config.baseUrl), 'GET', config, undefined, fetchImpl);
  const remote = parseBackup(requireRemoteBackup(existing));
  const conditions = writeConditions(existing, options);
  const merged = mergeTopLevelFields(remote.data, state);
  if (options.confirmMerge) {
    assertSyncCurrent(options, remote.data);
    const confirmed = await options.confirmMerge({
      local: backupDisclosure(state), remote: backupDisclosure(remote.data), merged: backupDisclosure(merged),
      filtered: chatDeletionImpact(state, remote.data), exportedAt: remote.exportedAt,
      lastModified: existing.lastModified, version: remoteVersion(existing),
    });
    if (!confirmed) throw new SyncDraftCancelledError();
  }
  const review = describeSyncDraft(state, remote.data, merged, true);
  const drafts = review ? await decideSyncDraft(review, state, remote.data, options) : null;
  if (drafts) merged.activeWorkout = drafts.local;
  assertSyncCurrent(options, remote.data);
  await writeRemoteBackup(drafts ? { ...merged, activeWorkout: drafts.remote } : merged, config, nowIso, conditions, fetchImpl);
  return { remote: remote.data, merged, summary: summarizeBackup(remote) };
}

/** 远程文件内容解析为持久化状态；用于手动合并前的预览与导入。 */
export function parseRemoteState(json: string): PersistedUserState {
  return parseBackup(json).data;
}

/**
 * 会话内 WebDAV 配置缓存：不同页面（同步页、冲突页）共享同一份已填写的凭据，
 * 避免把密码通过路由参数传递；仅存于内存，重启应用即清空，不参与持久化。
 */
let sessionConfig: SyncConfig | null = null;

export function setActiveSyncConfig(config: SyncConfig | null): void {
  sessionConfig = config;
}

export function getActiveSyncConfig(): SyncConfig | null {
  return sessionConfig;
}
