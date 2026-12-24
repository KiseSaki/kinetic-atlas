import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { CombinationForm, WorkoutCombinationSheet } from '@/components/training/WorkoutCombinationSheet';
import {
  SyncDraftCancelledError, SyncRemoteChangedError, type SyncConfig, type SyncDraftChoice, type SyncDraftReview, type SyncDraftSummary,
} from '@/services/sync-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { confirmBackupChange } from '@/utils/confirm-backup-change';
import { BackupCounts, formatSettingsTimestamp } from './BackupCounts';
import { readSyncPreview, remoteVersionText, type SyncPreview } from './sync-actions';

const { radii, spacing, typography } = appearanceTokens;
type Action = 'test' | 'read' | 'merge' | 'upload' | 'download';
type Decision = { review: SyncDraftReview; disclosure?: string; finish: (choice: SyncDraftChoice | null) => void };
type Result = { text: string; error: boolean; logIds: string[]; updated?: SyncPreview };
export type SyncRequest = {
  isCurrent: () => boolean;
  resolveDraft: (review: SyncDraftReview, disclosure?: string) => Promise<SyncDraftChoice | null>;
};
export type DraftComparison = Pick<SyncDraftReview, 'local' | 'remote'> & {
  kind: SyncDraftReview['kind'] | 'same' | 'local-only';
};

const comparisonText = {
  'remote-only': '远端还有一份未打卡训练。',
  'local-only': '只有本机有草稿，合并会将草稿同步到远端。',
  same: '两端的训练草稿相同。',
  different: '两端是不同的训练，分别保留就能各自继续。',
  diverged: '同一次训练有两份不同的输入。组次和休息计时不会拼接。',
  settled: '已有同源打卡记录。合并将保留记录并移除已打卡的草稿。',
  binding: '合并后有草稿无法按原计划打卡。请先核对计划和训练进度。',
  upload: '上传会替换整份远端备份，包括远端未合并的训练和更正。',
};

function DraftSide({ side, draft }: { side: string; draft: SyncDraftSummary | null }) {
  const { theme: { colors } } = useAppearance();
  if (!draft) return <Text style={[typography.supporting, { color: colors.textSecondary }]}>{side} · 没有草稿</Text>;
  const status = draft.logId ? '已打卡' : draft.paused ? '已暂停' : draft.resting ? '休息中' : '未打卡';
  return (
    <View style={[styles.side, { backgroundColor: colors.surfaceInset }]}>
      <Text style={[styles.name, { color: colors.textPrimary }]}>{side} · {draft.name}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>开始于 {formatSettingsTimestamp(draft.startedAt)}</Text>
      <Text style={[typography.supporting, { color: colors.textPrimary }]}>已确认 {draft.confirmedSets} 组 · {status}</Text>
      {draft.lastSet ? <Text style={[styles.value, { color: colors.textPrimary }]}>{draft.lastSet}</Text> : null}
      {draft.bindingIssue ? <Text style={[typography.supporting, { color: colors.danger }]}>{draft.bindingIssue}</Text> : null}
      {draft.unrecorded ? (
        <Text style={[typography.supporting, { color: colors.danger }]}>还有输入未记入打卡。移除草稿会丢失这些输入，请先导出{side}备份。</Text>
      ) : null}
    </View>
  );
}

function originalLogIds({ local, remote }: DraftComparison) {
  return [...new Set([local?.logId, remote?.logId].filter((id): id is string => !!id))];
}

function OriginalLogs({ ids, onLeave }: { ids: string[]; onLeave?: (() => void) | undefined }) {
  const router = useRouter();
  const logs = useUserStore((state) => state.workoutLogs);
  const { theme: { colors } } = useAppearance();
  return ids.map((id, index) => logs.some((log) => log.id === id) ? (
    <PlanAction key={id} onPress={() => {
      onLeave?.();
      router.push({ pathname: '/workout/log/[id]', params: { id } });
    }}>{ids.length === 1 ? '查看原记录' : `查看原记录 ${index + 1}`}</PlanAction>
  ) : <Text key={id} style={[typography.supporting, { color: colors.textSecondary }]}>原记录在远端，合并到本机后可查看。</Text>);
}

export function SyncDraftComparison({ comparison, onLeave }: { comparison: DraftComparison; onLeave?: () => void }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.group}>
      <Text style={[typography.body, { color: colors.textPrimary }]}>{comparisonText[comparison.kind]}</Text>
      <DraftSide side="本机" draft={comparison.local} />
      <DraftSide side="远端" draft={comparison.remote} />
      <OriginalLogs ids={originalLogIds(comparison)} onLeave={onLeave} />
    </View>
  );
}

function choiceDetails(choice: SyncDraftChoice, review: SyncDraftReview) {
  if (choice === 'separate') {
    if (review.local?.logId || review.remote?.logId) {
      const loss = review.local?.unrecorded || review.remote?.unrecorded;
      return { label: '保留打卡记录', note: loss
        ? '已打卡草稿中未记入原记录的输入会丢失。请先核对并备份。'
        : '已打卡的草稿不会恢复。其他未打卡草稿仍留在原设备。', danger: !!loss };
    }
    return { label: '各自保留', note: review.local
      ? '只合并其他数据。两端分别保留自己的输入。' : '只合并其他数据。远端保留草稿，本机仍无草稿。', danger: false };
  }
  if (choice === 'remote') {
    return review.local
      ? { label: '用远端草稿替换本机', note: '本机草稿及其中的输入和计时会丢失。请先导出本机备份。', danger: true }
      : { label: '恢复到本机', note: '本机可以接着练，远端也保留这份草稿。', danger: false };
  }
  const upload = review.kind === 'upload';
  return {
    label: review.local ? '用本机草稿覆盖远端' : '覆盖并移除远端草稿',
    note: (upload ? '本机整份备份将覆盖远端。' : '') + '远端草稿及其中的输入和计时会丢失。请先在服务器上另存远端备份。', danger: true,
  };
}

function SyncDraftSheet({ decision }: { decision: Decision }) {
  const { theme: { colors } } = useAppearance();
  const router = useRouter();
  const { review, finish } = decision;
  const cancel = () => finish(null);
  return (
    <WorkoutCombinationSheet title="核对训练草稿" backLabel="取消" onBack={cancel}>
      <CombinationForm>
        {decision.disclosure ? <Text style={[typography.supporting, { color: colors.textPrimary }]}>{decision.disclosure}</Text> : null}
        <SyncDraftComparison comparison={review} onLeave={cancel} />
        {!review.protectedWrite && review.remote ? (
          <Text style={[typography.supporting, { color: colors.danger }]}>服务器未提供可校验的版本，无法安全覆盖远端草稿。</Text>
        ) : null}
        {review.choices.map((choice) => {
          const { label, note, danger } = choiceDetails(choice, review);
          return (
            <View key={choice} style={styles.option}>
              <Text style={[typography.supporting, { color: danger ? colors.danger : colors.textSecondary }]}>{note}</Text>
              <PlanAction tone={danger ? 'danger' : choice === 'separate' ? 'primary' : 'secondary'} onPress={async () => {
                if (danger && !await confirmBackupChange(label, note)) return;
                finish(choice);
              }}>{label}</PlanAction>
            </View>
          );
        })}
        <PlanAction onPress={() => { cancel(); router.push('/settings/backup'); }}>先导出本机备份</PlanAction>
      </CombinationForm>
    </WorkoutCombinationSheet>
  );
}

/** 每次请求独占一份决议，离开页面时释放等待，旧回调不能完成新请求。 */
export function useSyncOperation(config: SyncConfig | null, onRefresh?: (preview: SyncPreview) => void) {
  const navigation = useNavigation();
  const active = useRef<object | null>(null);
  const pending = useRef<Decision | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  useFocusEffect(useCallback(() => () => {
    active.current = null;
    pending.current?.finish(null);
    setBusy(null);
  }, []));

  const run = async (action: Action, perform: (request: SyncRequest) => Promise<string | void>) => {
    if (active.current || !navigation.isFocused()) return;
    Keyboard.dismiss();
    const token = {};
    active.current = token;
    const isCurrent = () => active.current === token && navigation.isFocused();
    let logIds: string[] = [];
    const resolveDraft: SyncRequest['resolveDraft'] = (review, disclosure) => new Promise((resolve) => {
      if (!isCurrent()) return resolve(null);
      if (action === 'merge') logIds = originalLogIds(review);
      const prompt: Decision = {
        review,
        ...(disclosure ? { disclosure } : {}),
        finish: (choice) => {
          if (pending.current !== prompt) return;
          pending.current = null;
          setDecision(null);
          resolve(isCurrent() ? choice : null);
        },
      };
      pending.current = prompt;
      setDecision(prompt);
    });
    setBusy(action);
    setResult(null);
    try {
      const text = await perform({ isCurrent, resolveDraft });
      if (isCurrent() && text) setResult({ text, error: false, logIds });
    } catch (error) {
      if (!isCurrent() || error instanceof SyncDraftCancelledError) return;
      const failure: Result = { text: error instanceof Error ? error.message : '同步操作失败，请重新读取两端备份。', error: true, logIds: [] };
      if (error instanceof SyncRemoteChangedError && config) {
        // 只重读预览，绝不复用之前的草稿决议发起第二次写入。
        try {
          const latest = await readSyncPreview(config, null);
          if (!isCurrent()) return;
          if (onRefresh) onRefresh(latest);
          else failure.updated = latest;
          failure.text = '远端备份已变化，本次未写入。本机删除记录已保留。已重新读取，请核对后再同步。';
        } catch (refreshError) {
          failure.text = '远端备份已变化，本次未写入。' + (refreshError instanceof Error ? refreshError.message : '请重新读取。');
        }
      }
      if (isCurrent()) setResult(failure);
    } finally {
      if (active.current === token) {
        active.current = null;
        setBusy(null);
      }
    }
  };

  const feedback = (
    <>
      {result ? (
        <View style={styles.result}>
          <PlanFeedback error={result.error} message={result.text} />
          {result.updated ? <BackupCounts backup={result.updated.remote} title="最新远端备份"
            timestamp={remoteVersionText(result.updated.remoteModified ?? result.updated.remote.exportedAt, result.updated.version)} /> : null}
          {result.updated?.comparison ? <SyncDraftComparison comparison={result.updated.comparison} /> : null}
          <OriginalLogs ids={result.logIds} />
        </View>
      ) : null}
      {decision ? <SyncDraftSheet decision={decision} /> : null}
    </>
  );
  return { busy, run, feedback };
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  side: { gap: spacing.xs, padding: spacing.md, borderRadius: radii.control },
  name: { ...typography.body, fontWeight: '600' },
  value: { ...typography.body, fontWeight: '600', fontVariant: ['tabular-nums'] },
  option: { gap: spacing.sm },
  result: { gap: spacing.sm, marginTop: spacing.md },
});
