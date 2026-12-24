import { mergedRevisionSummary, revisionSummaryText, workoutBackupUploadError, workoutRevisionMergeExplanation } from '@/components/training/workout-revision-summary';
import { backupDisclosure, chatDeletionImpact, parseBackup, summarizeBackup, type BackupFile } from '@/services/backup-service';
import { overwriteBodyWeightData, previewBodyWeightMerge, type BodyWeightConflict } from '@/services/body-weight-sync-service';
import {
  describeSyncDraft, describeSyncDraftSide, mergeTopLevelFields, missingRemoteVersion, readRemoteBackup, SyncRemoteChangedError, uploadBackup,
  type SyncConfig, type SyncDraftSummary,
} from '@/services/sync-service';
import { partializeUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import { confirmBackupChange } from '@/utils/confirm-backup-change';
import { backupPrivacyScope, disclosureText, formatSettingsTimestamp } from './BackupCounts';
import type { DraftComparison, SyncRequest } from './SyncDraftDecision';

export interface SyncPreview {
  raw: string;
  remoteModified: string | null;
  version: string | null;
  remote: BackupFile;
  local: BackupFile;
  merged: BackupFile;
  comparison: DraftComparison | null;
  bodyWeightConflicts: BodyWeightConflict[];
}

const getLocal = () => parseBackup(useUserStore.getState().createBackup());
const changed = '本机或远端数据已变化，请重新读取并比较。';
const pendingChanges = '等待期间的本机更改尚未上传。请再次合并，同步新增的修改和会话删除。';

export async function readSyncPreview(config: SyncConfig, remoteModified: string | null): Promise<SyncPreview> {
  const { raw, version, lastModified } = await readRemoteBackup(config);
  const remote = parseBackup(raw);
  const local = getLocal();
  // 在读取阶段处理原始日志冲突，避免在渲染中抛错或把冲突的日志写回。
  const weights = previewBodyWeightMerge(remote.data, local.data);
  const merged = { ...local, data: mergeTopLevelFields(remote.data, local.data, undefined, weights.data) };
  let comparison: DraftComparison | null = describeSyncDraft(local.data, remote.data, merged.data);
  if (!comparison && local.data.activeWorkout) {
    comparison = {
      kind: remote.data.activeWorkout ? 'same' : 'local-only',
      local: describeSyncDraftSide(local.data, merged.data), remote: describeSyncDraftSide(remote.data, merged.data),
    };
  }
  return { raw, remoteModified: lastModified ?? remoteModified, version, remote, local, merged, comparison, bodyWeightConflicts: weights.conflicts };
}

function checkLocal(preview: Pick<SyncPreview, 'local'>) {
  if (JSON.stringify(getLocal().data) !== JSON.stringify(preview.local.data)) throw new Error(changed);
}

export function remoteVersionText(time: string, version: string | null) {
  const label = version?.startsWith('"') ? '按版本标记核对' : version ? '按更新时间核对' : '服务器未提供版本校验';
  return `远端更新 ${formatSettingsTimestamp(time)} · ${label}`;
}

export function deletionImpactText(filtered: { local: number; incoming: number }) {
  return `删除记录会过滤本机 ${filtered.local} 个、远端 ${filtered.incoming} 个会话。已删除会话的离线追加也会移除。`;
}

export async function mergeSync(config: SyncConfig, request: SyncRequest, preview?: SyncPreview) {
  if (preview) checkLocal(preview);
  const snapshot = useUserStore.getState();
  const { hasNewLocalChanges } = await snapshot.mergeRemoteBackup(config, undefined, request.resolveDraft, {
    ...(preview ? { expectedRaw: preview.raw, expectedVersion: preview.version } : {}),
    isCurrent: () => {
      const current = useUserStore.getState();
      return request.isCurrent() && current.chatSessions === snapshot.chatSessions && current.bodyWeightRecords === snapshot.bodyWeightRecords
        && current.bodyWeightDeletions === snapshot.bodyWeightDeletions;
    },
    confirmMerge: ({ local, remote, merged, filtered, lastModified, exportedAt, version }) => confirmBackupChange('合并两端训练数据', [
      remoteVersionText(lastModified ?? preview?.remoteModified ?? exportedAt, version),
      '本机 ' + disclosureText(local), '远端 ' + disclosureText(remote), '合并后 ' + disclosureText(merged),
      deletionImpactText(filtered), backupPrivacyScope,
      '不同的训练草稿会另行核对。两端的组合删除记录会保留。' + workoutRevisionMergeExplanation,
    ].join('\n')),
  });
  const current = useUserStore.getState();
  return `合并完成。现有 ${mergedRevisionSummary(current)}。${disclosureText(backupDisclosure(current))}。${hasNewLocalChanges ? pendingChanges : '本机和远端备份均已更新。'}`;
}

function draftText(side: string, draft: SyncDraftSummary | null) {
  if (!draft) return `${side}没有草稿。`;
  const status = draft.logId ? '已打卡' : draft.paused ? '已暂停' : draft.resting ? '休息中' : '未打卡';
  return `${side}「${draft.name}」${formatSettingsTimestamp(draft.startedAt)} 开始，已确认 ${draft.confirmedSets} 组，${status}${draft.lastSet ? '，' + draft.lastSet : ''}。`;
}

export function overwriteImpact(comparison: DraftComparison | null, target: '本机' | '远端') {
  if (!comparison) return '';
  if (comparison.kind === 'same') return '两端草稿相同。';
  const local = target === '本机';
  const replaced = local ? comparison.local : comparison.remote;
  const incoming = local ? comparison.remote : comparison.local;
  if (incoming?.logId) return '来源草稿已经打卡，请改用合并以保留原记录。';
  if (!replaced) return `${target}会收到另一端的草稿。`;
  return `${target}的草稿及输入会被${incoming ? '另一端的草稿替换' : '移除'}。请先${local ? '导出本机备份' : '另存服务器上的备份'}。`;
}

function overwritePrivacy(preview: SyncPreview, target: '本机' | '远端') {
  const { local, remote, remoteModified, version } = preview;
  const filtered = chatDeletionImpact(local.data, remote.data);
  const upload = target === '远端';
  const source = upload ? local.data : remote.data;
  const targetData = upload ? remote.data : local.data;
  const bodyWeightCount = overwriteBodyWeightData(source, targetData).bodyWeightRecords.length;
  const remaining = source.chatSessions.length - (upload ? filtered.local : filtered.incoming);
  return [
    remoteVersionText(remoteModified ?? remote.exportedAt, version),
    '本机 ' + disclosureText(backupDisclosure(local.data)), '远端 ' + disclosureText(backupDisclosure(remote.data)),
    upload ? deletionImpactText(filtered) : `两端的删除记录会过滤下载内容中的 ${filtered.incoming} 个会话。下载只更新本机，远端备份不变。`,
    `覆盖后${target}将保留 ${remaining} 个聊天会话、${bodyWeightCount} 条身体记录。仅${target}有的内容会丢失。`,
    ...(preview.bodyWeightConflicts.length ? [`${preview.bodyWeightConflicts.length} 条并行体重更正将采用${upload ? '本机' : '远端'}版本。`] : []),
    '体重的明确删除和已核实的较新更正会保留。',
    backupPrivacyScope,
  ].join('\n');
}

function overwriteNotice(preview: SyncPreview, target: '本机' | '远端') {
  const { comparison } = preview;
  const impact = comparison ? [
    draftText('本机', comparison.local), draftText('远端', comparison.remote), overwriteImpact(comparison, target),
  ].join('\n') : '';
  return `${overwritePrivacy(preview, target)}\n整份备份将替换${target}的训练数据，包括计划、组合、记录和未合并的更正。两端的组合删除记录会保留。\n${impact}`;
}

export async function uploadSync(config: SyncConfig, request: SyncRequest, preview: SyncPreview | null) {
  if (preview) {
    if (!preview.version) throw new Error(missingRemoteVersion);
    const comparison = preview.comparison;
    if (comparison?.local?.logId) throw new Error('本机草稿已经打卡。请合并两端数据，保留原记录。');
    // 将覆盖远端异稿时，由服务按最新文件唤起整包覆盖决议。
    const promptsForDraft = comparison?.kind === 'remote-only' || comparison?.kind === 'diverged' || comparison?.kind === 'different';
    if (!promptsForDraft && !await confirmBackupChange('上传并覆盖远程备份', overwriteNotice(preview, '远端'))) return;
    if (!request.isCurrent()) return;
    checkLocal(preview);
  } else {
    const local = getLocal();
    const notice = ['远端尚无备份。', '本机 ' + disclosureText(backupDisclosure(local.data)), backupPrivacyScope].join('\n');
    if (!await confirmBackupChange('上传本机备份', notice) || !request.isCurrent()) return;
    checkLocal({ local });
  }
  const snapshot = useUserStore.getState();
  if (snapshot.pendingChatDeletionIds.length) throw new Error('正在保存会话删除，请稍后再上传。');
  const blocked = workoutBackupUploadError(snapshot);
  if (blocked) throw new Error(blocked);
  const now = new Date().toISOString();
  const combinationDeletions = await uploadBackup(partializeUserState(snapshot), config, now, undefined, {
    expectedRaw: preview?.raw ?? null,
    ...(preview ? { expectedVersion: preview.version } : {}),
    resolveDraft: (review) => request.resolveDraft(review, preview ? overwritePrivacy(preview, '远端') : undefined),
    isCurrent: () => request.isCurrent() && useUserStore.getState() === snapshot,
  });
  const hasChanges = useUserStore.getState() !== snapshot;
  try {
    const bodyWeights = preview ? { before: snapshot, uploaded: overwriteBodyWeightData(snapshot, preview.remote.data) } : undefined;
    await snapshot.setSyncMeta(now, preview?.remoteModified ?? now, combinationDeletions, preview?.remote.data.chatSessionDeletions, bodyWeights);
  } catch {
    throw new Error('远端备份已更新，本机同步状态保存失败。请重新读取两端数据。');
  }
  const current = useUserStore.getState();
  const deleted = new Set([...(snapshot.chatSessionDeletions ?? []), ...(preview?.remote.data.chatSessionDeletions ?? [])]);
  const pending = hasChanges || current.pendingChatDeletionIds.length || current.chatSessionDeletions?.some((id) => !deleted.has(id));
  return `上传成功，远程备份已更新（包含 ${snapshot.plans.length} 个计划）。${pending ? pendingChanges : ''}`;
}

export async function downloadSync(config: SyncConfig, request: SyncRequest, preview: SyncPreview) {
  const { remote, raw, remoteModified } = preview;
  const summary = summarizeBackup(remote);
  const notice = `包含 ${summary.plans} 个计划、${remote.data.workoutCombinations.length} 个训练组合、${summary.logs} 条记录、${summary.customExercises} 个自定义动作、${revisionSummaryText(summary)}。\n`;
  if (preview.comparison?.remote?.logId) throw new Error('远端草稿已经打卡。请合并两端数据，保留原记录。');
  if (!await confirmBackupChange('下载并覆盖', notice + overwriteNotice(preview, '本机')) || !request.isCurrent()) return;
  const latest = await readRemoteBackup(config);
  if (!request.isCurrent()) return;
  if (latest.raw !== raw || latest.version !== preview.version) throw new SyncRemoteChangedError();
  checkLocal(preview);
  const current = useUserStore.getState();
  const applied = await current.importBackup(raw, current.activeWorkout, { now: new Date().toISOString(), remoteModified });
  const pending = chatDeletionImpact(preview.local.data, remote.data).pending;
  return `已应用 ${applied.plans} 个计划、${applied.logs} 条记录、${applied.customExercises} 个自定义动作、${revisionSummaryText(applied)}。${disclosureText(applied)}。`
    + (pending ? `仍有 ${pending} 条会话删除记录未上传。请再次合并，更新远端。` : '');
}
