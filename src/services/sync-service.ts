import { exportBackup, parseBackup, summarizeBackup, type BackupSummary } from '@/services/backup-service';
import { migratePersistedState, type PersistedUserState } from '@/stores/user-persistence';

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
}

/** 发送一次 WebDAV 请求；网络层错误统一转成带中文说明的异常，不静默失败。 */
export async function requestWebDav(
  url: string,
  method: WebDavMethod,
  config: SyncConfig,
  body?: string,
  fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
): Promise<WebDavResult> {
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: basicAuthHeader(config.username, config.password),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body } : {}),
    });
  } catch {
    throw new Error('无法连接 WebDAV 服务器，请检查地址与网络后重试');
  }
  return { status: response.status, body: await response.text() };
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
  return { exists: false, lastModified: null };
}

/** 上传：把当前状态序列化为备份 JSON 并 PUT 到远程固定文件；冲突由调用方在写入前处理。 */
export async function uploadBackup(state: PersistedUserState, config: SyncConfig, nowIso: string, fetchImpl?: FetchLike): Promise<void> {
  // API Key 不参与 WebDAV 同步，上传时置空
  const safeState: PersistedUserState = {
    ...state,
    aiSettings: { ...state.aiSettings, apiKey: '' },
  };
  const json = exportBackup(safeState, nowIso);
  const url = remoteFileUrl(normalizeBaseUrl(config.baseUrl));
  const result = await requestWebDav(url, 'PUT', config, json, fetchImpl);
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`上传失败（HTTP ${result.status}），服务器拒绝了写入请求`);
  }
}

/** 下载远程文件原始文本；失败抛出可读错误。 */
export async function downloadRawBackup(config: SyncConfig, fetchImpl?: FetchLike): Promise<string> {
  const url = remoteFileUrl(normalizeBaseUrl(config.baseUrl));
  const result = await requestWebDav(url, 'GET', config, undefined, fetchImpl);
  if (result.status >= 200 && result.status < 300) return result.body;
  if (result.status === 404) throw new Error('远程还没有备份文件，请先执行一次上传');
  throw new Error(`下载失败（HTTP ${result.status}），服务器拒绝了读取请求`);
}

/** 下载：GET 远程文件，解析为备份；非法内容抛出可读错误。 */
export async function downloadBackup(config: SyncConfig, fetchImpl?: FetchLike): Promise<{ backup: PersistedUserState; summary: BackupSummary }> {
  const raw = await downloadRawBackup(config, fetchImpl);
  const backup = parseBackup(raw);
  return { backup: backup.data, summary: summarizeBackup(backup) };
}

/** 比较两个 ISO 时间先后：返回 true 表示 local 比 remote 更新。 */
export function isLocalNewer(localIso: string | null, remoteModified: string | null): boolean {
  if (!remoteModified) return true;
  if (!localIso) return false;
  return new Date(localIso).getTime() > Date.parse(remoteModified);
}

/** 顶层字段合并：计划、日志、跳过记录等按 ID 去重合并；同名计划取较新的 updatedAt。 */
export function mergeTopLevelFields(remote: PersistedUserState, local: PersistedUserState): PersistedUserState {
  return {
    ...local,
    plans: mergeByIdNewest(remote.plans, local.plans, (plan) => plan.updatedAt),
    workoutLogs: mergeById(remote.workoutLogs, local.workoutLogs),
    workoutSkips: mergeById(remote.workoutSkips, local.workoutSkips),
    bodyWeightRecords: mergeById(remote.bodyWeightRecords, local.bodyWeightRecords),
    chatSessions: mergeByIdNewest(remote.chatSessions, local.chatSessions, (session) => session.updatedAt),
    // API Key 仅保留本地，不取远程；consentAccepted 取两者为 true；enabled 保留本地设置；selectedModelId 保留本地
    aiSettings: {
      apiKey: local.aiSettings.apiKey,
      consentAccepted: local.aiSettings.consentAccepted || remote.aiSettings.consentAccepted,
      enabled: local.aiSettings.enabled,
      selectedModelId: local.aiSettings.selectedModelId,
    },
    favorites: [...new Set([...local.favorites, ...remote.favorites])],
    recentViewed: appendUnique(local.recentViewed, remote.recentViewed),
    recentSearches: appendUnique(local.recentSearches, remote.recentSearches),
    compareIds: [...new Set([...local.compareIds, ...remote.compareIds])],
    onboardingCompleted: local.onboardingCompleted || remote.onboardingCompleted,
  };
}

/** 按 ID 合并两个列表：同 ID 条目保留本地已有值（日志为不可变快照，同 ID 即同一份记录）。 */
function mergeById<T extends { id: string }>(remote: T[], local: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of remote) byId.set(item.id, item);
  for (const item of local) byId.set(item.id, item);
  return [...byId.values()];
}

/** 按 ID 合并两个列表，并针对具有时间戳的条目保留更新时间更新的那份。 */
function mergeByIdNewest<T extends { id: string }>(remote: T[], local: T[], getUpdatedAt: (item: T) => string): T[] {
  const byId = new Map<string, T>();
  for (const item of remote) byId.set(item.id, item);
  for (const item of local) {
    const existing = byId.get(item.id);
    if (existing && getUpdatedAt(existing) > getUpdatedAt(item)) continue;
    byId.set(item.id, item);
  }
  return [...byId.values()];
}

/** 保持本地顺序在前，把远程中尚未出现过的条目追加到末尾。 */
function appendUnique(local: string[], remote: string[]): string[] {
  const seen = new Set(local);
  const added: string[] = [];
  for (const item of remote) {
    if (!seen.has(item)) {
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
export async function applyRemoteOverLocal(config: SyncConfig, fetchImpl?: FetchLike): Promise<{ backup: PersistedUserState; summary: BackupSummary }> {
  return downloadBackup(config, fetchImpl);
}

/** 上传本地状态并覆盖远程（保留用户选择的“保留本地”策略）。 */
export async function applyLocalOverRemote(state: PersistedUserState, config: SyncConfig, nowIso: string, fetchImpl?: FetchLike): Promise<void> {
  await uploadBackup(state, config, nowIso, fetchImpl);
}

/** 合并：下载远程，与本地按顶层字段合并后重新上传。 */
export async function applyMergeSync(state: PersistedUserState, config: SyncConfig, nowIso: string, fetchImpl?: FetchLike): Promise<{ remote: PersistedUserState; merged: PersistedUserState; summary: BackupSummary }> {
  const remote = await downloadBackup(config, fetchImpl);
  const merged = mergeTopLevelFields(remote.backup, state);
  await uploadBackup(merged, config, nowIso, fetchImpl);
  return { remote: remote.backup, merged, summary: remote.summary };
}

/** 远程文件内容解析为持久化状态；用于手动合并前的预览与导入。 */
export function parseRemoteState(json: string): PersistedUserState {
  return migratePersistedState(parseBackup(json).data);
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
