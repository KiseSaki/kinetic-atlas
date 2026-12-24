import { useLocalSearchParams, useRouter } from 'expo-router';
import { Archive, Bell, CalendarArrowDown, ChevronDown, ChevronRight, Copy, FileDown, HardDrive, ListRestart, Pencil, Play, RefreshCw, RotateCcw, SkipForward, Sparkles, Trash2 } from 'lucide-react-native';
import { useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import { OfflineMediaSaveDialog } from '@/components/OfflineTeachingMedia';
import { AIPlanChangeTool } from '@/components/ai/AIPlanChangeTool';
import { PlanAction, PlanFeedback, PlanNameAndSplit, PlanPageHeading } from '@/components/plans/PlanPage';
import { PlanSessionEditor } from '@/components/plans/PlanSessionEditor';
import { PlanSessionOverview } from '@/components/plans/PlanSessionOverview';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { StatePanel } from '@/components/StatePanel';
import { WorkoutEntryDialog } from '@/components/training/WorkoutEntryDialog';
import { useDraftPlanGuard } from '@/components/training/useDraftPlanGuard';
import { useWorkoutPlanSync } from '@/components/training/useWorkoutPlanSync';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { usePlanEditorForm } from '@/hooks/use-plan-editor-form';
import { confirmPlanAction, usePlanEditorNavigation } from '@/hooks/use-plan-editor-navigation';
import { useWorkoutEntry } from '@/hooks/use-workout-entry';
import { planReminderSettings, supportsPlanReminders } from '@/services/notification-service';
import { isPersonalMediaBuild } from '@/services/personal-media';
import { hasPlanEditChanges, previewPlanEdit, type PlanEditPreview } from '@/services/plan-editor-service';
import { sharePlanFile } from '@/services/plan-file-io';
import { exportPlanFile } from '@/services/plan-file-service';
import { reminderScheduleLabel } from '@/services/plan-reminder-state';
import { SKIP_REASON_OPTIONS } from '@/services/training-cycle-service';
import { workoutSessionForPlan } from '@/services/workout-entry-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { TrainingPlan } from '@/types/training';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;
type ManagementPanel = 'next' | 'skip' | 'deload';

function sessionName(plan: TrainingPlan, index: number) {
  return plan.sessions[index]?.name.trim() || `第 ${index + 1} 练`;
}

export default function PlanDetailScreen() {
  const catalog = useExerciseCatalog();
  const { id, manage } = useLocalSearchParams<{ id: string; manage?: 'next' | 'edit' }>();
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const plan = useUserStore((state) => state.plans.find((item) => item.id === id));
  const activePlanId = useUserStore((state) => state.activePlanId);
  const reminder = useSyncExternalStore(planReminderSettings.subscribe, planReminderSettings.getSnapshot, planReminderSettings.getServerSnapshot);
  const form = usePlanEditorForm(plan ?? { name: '', splitCount: 3, sessions: [] });
  const [editingPlan, setEditingPlan] = useState<TrainingPlan | null>(() => manage === 'edit' && !plan?.archivedAt ? plan ?? null : null);
  const [preview, setPreview] = useState<PlanEditPreview | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [fileFeedback, setFileFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportRef = useRef(false);
  const [more, setMore] = useState(manage === 'next');
  const [showAIChanges, setShowAIChanges] = useState(false);
  const [showOffline, setShowOffline] = useState(false);
  const [panel, setPanel] = useState<ManagementPanel | null>(() => manage === 'next' && !plan?.archivedAt ? 'next' : null);
  const [nextSessionId, setNextSessionId] = useState<string | null>(() => manage === 'next' && plan ? plan.sessions[plan.currentSessionIndex]?.id ?? null : null);
  const [skipReason, setSkipReason] = useState('');
  const [skipNotes, setSkipNotes] = useState('');
  const scrollRef = useRef<ScrollView>(null);
  const jumpToNextSection = useRef(manage === 'next');
  usePlanEditorNavigation(editingPlan !== null && form.dirty, saving);
  const { changePlan, draftConflictDialog } = useDraftPlanGuard(setError);
  const planSync = useWorkoutPlanSync(id);
  const { beginPlanWorkout, begin, dialog, closeDialog, startError } = useWorkoutEntry();

  const toTop = () => scrollRef.current?.scrollTo({ y: 0, animated: false });
  const goBack = () => router.canGoBack() ? router.back() : router.replace('/plans');
  if (!plan) {
    return (
      <Screen scroll layout="standard" contentStyle={styles.content}>
        <StatePanel kind="error" actionLabel="返回计划列表" message="该计划可能已被删除。" onAction={goBack} title="计划不存在" />
      </Screen>
    );
  }

  const current = activePlanId === plan.id;
  const archived = Boolean(plan.archivedAt);
  const currentSessionId = plan.sessions[plan.currentSessionIndex]?.id;
  const exportFile = async () => {
    if (exportRef.current) return;
    exportRef.current = true;
    setExporting(true);
    setFileFeedback(null);
    try {
      const message = await sharePlanFile(plan.name, exportPlanFile(plan, catalog));
      setFileFeedback({ message });
    } catch (failure) {
      setFileFeedback({ message: failure instanceof Error ? failure.message : '无法导出计划文件。', error: true });
    } finally {
      exportRef.current = false;
      setExporting(false);
    }
  };
  const startEdit = () => {
    form.reset(plan);
    setError(null);
    setFeedback(null);
    setMore(false);
    setShowAIChanges(false);
    setPanel(null);
    setEditingPlan(plan);
    toTop();
  };
  const leaveEdit = () => {
    if (savingRef.current) return;
    if (preview) {
      setPreview(null);
      setError(null);
      toTop();
      return;
    }
    const close = () => {
      setEditingPlan(null);
      setError(null);
      toTop();
    };
    if (form.dirty) confirmPlanAction('放弃未保存的修改？', '离开编辑后，本次填写的内容会丢失。', '放弃修改', close, true);
    else close();
  };
  const openPreview = () => {
    setError(null);
    const input = form.read();
    if (!input || !editingPlan) return;
    const { activeWorkout, plans } = useUserStore.getState();
    if (plans.find((item) => item.id === id) !== editingPlan) {
      setError('这份计划在编辑期间已变化。请退出编辑，重新打开最新计划。');
      return;
    }
    const result = previewPlanEdit(editingPlan, input, activeWorkout, catalog);
    if (result.status === 'blocked') {
      if (result.issue) form.showIssue(result.issue);
      else setError(result.message);
      return;
    }
    setPreview(result.preview);
    toTop();
  };
  const save = async () => {
    if (!preview || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await useUserStore.getState().savePlanEdit(preview, preview.affectedDraft);
      if (result.status === 'blocked') {
        setError(result.message);
      } else {
        setPreview(null);
        setEditingPlan(null);
        setFeedback(result.status === 'unchanged' ? '计划没有变更。' : '计划已保存。');
        toTop();
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openPanel = (nextPanel: ManagementPanel) => {
    setPanel(nextPanel === panel ? null : nextPanel);
    setError(null);
    setFeedback(null);
    setNextSessionId(currentSessionId ?? null);
    setSkipReason('');
    setSkipNotes('');
  };
  const applyNext = () => {
    const chosen = nextSessionId;
    if (!chosen || chosen === currentSessionId) return;
    changePlan((discardDraftId) => {
      const latest = useUserStore.getState().plans.find((item) => item.id === plan.id);
      const index = latest?.sessions.findIndex(({ id: sessionId }) => sessionId === chosen) ?? -1;
      if (!latest || latest.archivedAt || index < 0 || latest.sessions[latest.currentSessionIndex]?.id !== currentSessionId) {
        throw new Error('计划进度已变化。请重新选择下一练。');
      }
      useUserStore.getState().setNextSession(plan.id, index, discardDraftId);
      setPanel(null);
      setFeedback('下一练已调整。');
    });
  };
  const applySkip = () => {
    const reason = (skipReason === '其他' ? skipNotes : skipReason).trim();
    if (!reason) {
      setError('请选择或填写跳过原因。');
      return;
    }
    changePlan(() => {
      const latest = useUserStore.getState().plans.find((item) => item.id === plan.id);
      if (!latest || latest.archivedAt || latest.sessions[latest.currentSessionIndex]?.id !== currentSessionId) {
        throw new Error('下一练已变化。请重新确认要跳过的训练。');
      }
      useUserStore.getState().skipWorkout(plan.id, reason);
      setPanel(null);
      setFeedback('已记录跳过原因，下一练保持原样。');
    });
  };
  const chosenNext = plan.sessions.findIndex(({ id: sessionId }) => sessionId === nextSessionId);
  const title = preview ? '预览计划修改' : editingPlan ? '编辑计划' : plan.name;

  return (
    <Screen scroll layout="standard" scrollRef={scrollRef} contentStyle={styles.content}>
      {draftConflictDialog}
      {planSync.dialog}
      <WorkoutEntryDialog state={dialog} error={startError} onClose={closeDialog} onBegin={begin} />
      <PlanPageHeading title={title} stacked={!editingPlan && title.length > 14} onBack={editingPlan ? leaveEdit : goBack} />
      {preview ? (
        <>
          <PlanChanges preview={preview} />
          <PlanSessionOverview sessions={preview.plan.sessions} nextIndex={preview.plan.currentSessionIndex} />
          {error ? <PlanFeedback message={error} error /> : null}
          <View style={styles.actions}>
            <PlanAction tone={preview.affectedDraft ? 'danger' : 'primary'} disabled={saving} onPress={() => void save()}>
              {saving ? '正在保存…' : preview.affectedDraft ? '放弃草稿并保存修改' : '确认保存修改'}
            </PlanAction>
            {preview.affectedDraft ? <PlanAction disabled={saving} onPress={() => router.push('/workout/active')}>继续原训练</PlanAction> : null}
            <PlanAction disabled={saving} onPress={leaveEdit}>返回编辑</PlanAction>
          </View>
        </>
      ) : editingPlan ? (
        <>
          <PlanNameAndSplit name={form.name} splitCount={form.splitCount} nameError={form.issue?.field === 'name'}
            onChangeName={form.setName} onChangeSplit={form.changeSplitCount}
          />
          <PlanSessionEditor sessions={form.sessions} onChange={form.setSessions} expandedSessionId={form.expandedSessionId}
            onExpandedSessionChange={form.setExpandedSessionId} onInputErrorChange={form.setInputIssue}
            {...(form.issue ? { error: form.issue } : {})}
          />
          {form.issue ? <PlanFeedback error message={form.issue.message} /> : null}
          {error ? <PlanFeedback error message={error} /> : null}
          <PlanAction tone="primary" onPress={openPreview}>预览修改</PlanAction>
          <PlanAction onPress={leaveEdit}>取消编辑</PlanAction>
        </>
      ) : (
        <>
          <SurfaceGroup style={styles.planSummary}>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              {archived ? '已归档 · ' : current ? '当前计划 · ' : ''}{plan.splitCount} 分化 · 第 {plan.cycleNumber} 轮
            </Text>
            {!archived && workoutSessionForPlan(plan) ? (
              <>
                <Text style={[styles.nextTitle, { color: colors.textPrimary }]}>下一练 · {sessionName(plan, plan.currentSessionIndex)}{plan.sessions[plan.currentSessionIndex]?.isDeload ? ' · 减量' : ''}</Text>
                <PlanAction icon={Play} tone="primary" onPress={() => beginPlanWorkout(plan.id)}>开始计划训练</PlanAction>
                {plan.id === activePlanId ? <PlanAction onPress={() => router.push({
                  pathname: '/plans/ai-generate', params: { planId: plan.id },
                })}>调整本次训练</PlanAction> : null}
              </>
            ) : null}
            {startError && !dialog ? <PlanFeedback error message={startError} /> : null}
            {archived ? <PlanAction icon={RotateCcw} tone="primary" onPress={() => {
              useUserStore.getState().restorePlan(plan.id);
              setFeedback('计划已恢复，可重新启用。');
            }}>恢复计划</PlanAction> : null}
          </SurfaceGroup>
          <View style={styles.actions}>
            {!archived && planSync.canReview ? <PlanAction icon={RefreshCw} onPress={planSync.open}>同步修改后续计划</PlanAction> : null}
            {planSync.feedback ? <PlanFeedback error={planSync.feedback.error} message={planSync.feedback.message} /> : null}
            {!more && feedback ? <PlanFeedback message={feedback} /> : null}
            {!more && error ? <PlanFeedback error message={error} /> : null}
            <SurfaceGroup>
              <SimpleMenuRow icon={Pencil} label="编辑训练计划" onPress={startEdit} last />
            </SurfaceGroup>
          </View>

          <View style={styles.actions}>
            <Text accessibilityRole="header" style={[styles.nextTitle, { color: colors.textPrimary }]}>训练单元</Text>
            <PlanSessionOverview sessions={plan.sessions} {...(!archived ? { nextIndex: plan.currentSessionIndex } : {})} />
          </View>

          <View onLayout={(event) => {
            if (!jumpToNextSection.current) return;
            jumpToNextSection.current = false;
            const { y } = event.nativeEvent.layout;
            requestAnimationFrame(() => scrollRef.current?.scrollTo({ y, animated: false }));
          }}>
            <SurfaceGroup>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: more }} aria-expanded={more} onPress={() => setMore(!more)}
                style={[styles.moreHeader, { borderColor: colors.divider }]}>
                <Text style={[styles.nextTitle, styles.grow, { color: colors.textPrimary }]}>更多操作</Text>
                {more ? <ChevronDown size={19} color={colors.textSecondary} /> : <ChevronRight size={19} color={colors.textSecondary} />}
              </Pressable>
              {more ? (
                <>
                  {error && !panel ? <View style={styles.notice}><PlanFeedback error message={error} /></View> : null}
                  {feedback ? <View style={styles.notice}><PlanFeedback message={feedback} /></View> : null}
                  {!archived && (showAIChanges ? <View style={styles.notice}>
                    <AIPlanChangeTool plan={plan} onClose={() => setShowAIChanges(false)} onManual={startEdit}
                      onSettings={() => router.push('/settings/ai')} onSaved={(saved) => {
                        setShowAIChanges(false);
                        if (saved.id === plan.id) setFeedback('已保存选中的后续计划变更。');
                        else router.push({ pathname: '/plans/[id]', params: { id: saved.id } });
                      }}
                    />
                  </View> : <SimpleMenuRow icon={Sparkles} label="预览计划变更" onPress={() => setShowAIChanges(true)} />)}
                  {!archived ? (
                    <>
                      <SimpleMenuRow icon={Play} label={current ? '停用当前计划' : '启用计划'}
                        onPress={() => changePlan((draftId) => useUserStore.getState().activatePlan(current ? null : plan.id, draftId))}
                      />
                      <SimpleMenuRow icon={ListRestart} label="调整下一练" onPress={() => openPanel('next')} />
                      {panel === 'next' ? (
                        <View style={[styles.management, { backgroundColor: colors.surfaceInset }]}>
                          <Text style={[styles.description, { color: colors.textSecondary }]}>当前下一练 · {sessionName(plan, plan.currentSessionIndex)}</Text>
                          {plan.sessions.map((session, index) => (
                            <ManagementChoice key={session.id} label={`第 ${index + 1} 练 · ${sessionName(plan, index)}`}
                              selected={session.id === nextSessionId} onPress={() => setNextSessionId(session.id)}
                            />
                          ))}
                          {chosenNext >= 0 && chosenNext !== plan.currentSessionIndex ? <Text style={[styles.description, { color: colors.textSecondary }]}>
                            保存后下一练将改为「{sessionName(plan, chosenNext)}」，轮次和训练历史会保留。
                          </Text> : null}
                          <PlanAction tone="primary" disabled={chosenNext < 0 || chosenNext === plan.currentSessionIndex} onPress={applyNext}>确认调整下一练</PlanAction>
                          {error ? <PlanFeedback error message={error} /> : null}
                        </View>
                      ) : null}
                      <SimpleMenuRow icon={SkipForward} label="跳过这次训练" onPress={() => openPanel('skip')} />
                      {panel === 'skip' ? (
                        <View style={[styles.management, { backgroundColor: colors.surfaceInset }]}>
                          <Text style={[styles.nextTitle, { color: colors.textPrimary }]}>跳过 · {sessionName(plan, plan.currentSessionIndex)}</Text>
                          <Text style={[styles.description, { color: colors.textSecondary }]}>只记录原因，下一练和轮次保持原样。</Text>
                          <View style={styles.choices}>
                            {SKIP_REASON_OPTIONS.map((reason) => <ManagementChoice key={reason} label={reason} selected={reason === skipReason} onPress={() => setSkipReason(reason)} />)}
                          </View>
                          {skipReason === '其他' ? <TextInput accessibilityLabel="跳过原因" value={skipNotes} onChangeText={setSkipNotes}
                            placeholder="填写原因" placeholderTextColor={colors.textTertiary}
                            style={[styles.input, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary, borderColor: colors.controlBorder }]}
                          /> : null}
                          <PlanAction tone="primary" disabled={!skipReason || (skipReason === '其他' && !skipNotes.trim())} onPress={applySkip}>确认记录跳过</PlanAction>
                          {error ? <PlanFeedback error message={error} /> : null}
                        </View>
                      ) : null}
                      <SimpleMenuRow icon={CalendarArrowDown} label="设置减量单元" onPress={() => openPanel('deload')} />
                      {panel === 'deload' ? (
                        <View style={[styles.management, { backgroundColor: colors.surfaceInset }]}>
                          {plan.sessions.map((session, index) => (
                            <ManagementChoice key={session.id} label={sessionName(plan, index)} selected={Boolean(session.isDeload)}
                              onPress={() => changePlan((draftId) => useUserStore.getState().toggleDeloadSession(plan.id, session.id, draftId))}
                            />
                          ))}
                          {error ? <PlanFeedback error message={error} /> : null}
                        </View>
                      ) : null}
                      <SimpleMenuRow icon={Bell} label="训练提醒" value={supportsPlanReminders()
                        ? `${plan.reminderEnabled ? '已开' : '已关'} · ${reminderScheduleLabel(reminder, plan.id)}` : '仅 Android'}
                        onPress={() => router.push('/settings/reminders')}
                      />
                    </>
                  ) : null}
                  <SimpleMenuRow icon={Copy} label="复制计划"
                    onPress={() => {
                      const copy = useUserStore.getState().duplicatePlan(plan.id);
                      if (!copy) setError('计划已不存在，无法复制。');
                      else router.replace({ pathname: '/plans/[id]', params: { id: copy.id } });
                    }}
                  />
                  <SimpleMenuRow icon={FileDown} label="导出计划文件" value={exporting ? '准备中…' : 'JSON'} disabled={exporting}
                    onPress={() => void exportFile()}
                  />
                  {fileFeedback ? <View style={styles.notice}><PlanFeedback message={fileFeedback.message} error={Boolean(fileFeedback.error)} /></View> : null}
                  {!isPersonalMediaBuild ? <SimpleMenuRow icon={HardDrive} label="计划离线媒体"
                    onPress={() => setShowOffline(true)} /> : null}
                  {!archived ? <SimpleMenuRow icon={Archive} label="归档计划" onPress={() => {
                    confirmPlanAction('归档计划？', '归档后会从当前安排中移除，已完成的训练记录会保留。', '归档', () => changePlan((draftId) => {
                      useUserStore.getState().archivePlan(plan.id, draftId);
                      router.dismissTo('/plans');
                    }));
                  }} /> : null}
                  <SimpleMenuRow icon={Trash2} label="删除计划" last onPress={() => {
                    confirmPlanAction('删除计划？', '计划删除后无法恢复。已完成的训练记录会保留。', '删除', () => changePlan((draftId) => {
                      useUserStore.getState().deletePlan(plan.id, draftId);
                      router.dismissTo('/plans');
                    }), true);
                  }} />
                </>
              ) : null}
            </SurfaceGroup>
          </View>
        </>
      )}
      {showOffline ? (
        <OfflineMediaSaveDialog name={plan.name} exerciseIds={[...new Set(plan.sessions.flatMap(({ exercises }) => exercises.map(({ exerciseId }) => exerciseId)))]}
          onClose={() => setShowOffline(false)} />
      ) : null}
    </Screen>
  );
}

function PlanChanges({ preview }: { preview: PlanEditPreview }) {
  const { theme: { colors } } = useAppearance();
  const { base, plan, changes, affectedDraft } = preview;
  const descriptions: string[] = [];
  if (changes.renamed) descriptions.push(`计划名称 · ${base.name} → ${plan.name}`);
  if (base.splitCount !== plan.splitCount) descriptions.push(`训练单元数 · ${base.splitCount} → ${plan.splitCount}`);
  for (const [label, ids, snapshot] of [
    ['新增', changes.addedSessions, plan],
    ['移除', changes.removedSessions, base],
    ['修改', changes.changedSessions, plan],
  ] as const) {
    if (ids.length) descriptions.push(`${label}单元 · ${snapshot.sessions.flatMap(({ id }, index) => ids.includes(id) ? [sessionName(snapshot, index)] : []).join('、')}`);
  }
  if (changes.orderChanged) descriptions.push('训练单元顺序已调整。');
  if (changes.nextSessionChanged) descriptions.push(`下一练 · ${sessionName(base, base.currentSessionIndex)} → ${sessionName(plan, plan.currentSessionIndex)}`);
  return (
    <View style={styles.actions}>
      <Text accessibilityRole="header" style={[styles.nextTitle, { color: colors.textPrimary }]}>{plan.name}</Text>
      {!hasPlanEditChanges(changes) ? <Text style={[styles.description, { color: colors.textSecondary }]}>计划没有变更。</Text> : null}
      {descriptions.map((line) => <Text key={line} style={[styles.description, { color: colors.textSecondary }]}>{line}</Text>)}
      <Text style={[styles.description, { color: colors.textSecondary }]}>保存只影响后续训练，轮次与已完成的训练记录会保留。</Text>
      {affectedDraft ? <Text accessibilityLiveRegion="polite" style={[styles.description, { color: colors.danger }]}>
        这次修改会影响当前训练草稿。可先继续原训练，或确认放弃该草稿后保存。
      </Text> : null}
    </View>
  );
}

function ManagementChoice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { theme: { colors } } = useAppearance();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
      style={[styles.choice, { backgroundColor: selected ? colors.actionPrimary : colors.surfaceRaised, borderColor: selected ? colors.actionPrimary : colors.controlBorder }]}>
      <Text style={[styles.description, { color: selected ? colors.onActionPrimary : colors.textPrimary }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  actions: { gap: spacing.sm },
  planSummary: { gap: spacing.sm, padding: spacing.lg },
  nextTitle: typography.section,
  description: typography.supporting,
  moreHeader: { minHeight: layout.menuRowHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  grow: { flex: 1, minWidth: 0 },
  management: { padding: spacing.md, gap: spacing.sm, borderRadius: radii.panel, marginHorizontal: spacing.sm },
  notice: { padding: spacing.md },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choice: {
    minHeight: touchTargets.android, justifyContent: 'center', borderRadius: radii.control, borderWidth: 1,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs,
  },
  input: {
    ...typography.body, borderWidth: 1, borderRadius: radii.control, minHeight: touchTargets.android,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
});
