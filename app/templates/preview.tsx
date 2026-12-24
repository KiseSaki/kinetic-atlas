import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, ChevronRight, Lock, ShieldAlert } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { Alert as RNAlert, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ExercisePickerModal } from '@/components/ExercisePickerModal';
import { Screen } from '@/components/Screen';
import { PageHeader } from '@/components/PageHeader';
import { StatePanel } from '@/components/StatePanel';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useDraftPlanGuard } from '@/components/training/useDraftPlanGuard';
import { discardTemplateTimeHandoff, stageTemplateTimeHandoff } from '@/components/ai/template-time-handoff';
import { exercises } from '@/data';
import { recommendationNotice } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { createTemplatePreview, getTemplateCandidates, PLAN_TEMPLATES, regenerateTemplatePreview, replaceTemplateSlot, templateResultToCreateInput, templateSlotAlternatives, toggleTemplateSlotLock } from '@/services/template-service';
import { appearanceThemes, type AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { equipmentLabel, goalLabels } from '@/utils/labels';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;

function confirmWeb(title: string, message: string, confirmLabel: string, onConfirm: () => void): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}\n\n${confirmLabel}？`)) onConfirm();
    return;
  }
  RNAlert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: confirmLabel, onPress: onConfirm },
  ]);
}

export default function TemplatePreviewScreen() {
  const router = useRouter();
  const { templateId, goal, from } = useLocalSearchParams<{ templateId?: string; goal?: string; from?: string }>();
  const { theme } = useAppearance();
  const { colors } = theme;
  const { width } = useWindowDimensions();
  const pagePadding = { paddingHorizontal: width <= layout.compactWidth ? spacing.lg : spacing.page };
  const styles = layouts[theme.scheme];
  const profile = useUserStore((state) => state.profile);
  const createPlan = useUserStore((state) => state.createPlan);
  const selectedGoal = goal === 'hypertrophy' || goal === 'strength' || goal === 'beginner' ? goal : null;
  const selectedTemplate = selectedGoal ? PLAN_TEMPLATES.find((template) => template.id === templateId && template.goals.includes(selectedGoal)) : undefined;
  const [saveError, setSaveError] = useState<string | null>(null);
  const { changePlan, draftConflictDialog } = useDraftPlanGuard(setSaveError);
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  const handoffToken = useRef<string | null>(null);
  const timeButton = useRef<View>(null);
  useEffect(() => () => { if (handoffToken.current) discardTemplateTimeHandoff(handoffToken.current); }, []);
  useFocusEffect(useCallback(() => {
    if (!handoffToken.current) return;
    // 返回原预览后保留手选、锁定和撤销栈，旧链接不能再次取用这批选择。
    discardTemplateTimeHandoff(handoffToken.current);
    handoffToken.current = null;
    if (Platform.OS !== 'web') return;
    const frame = requestAnimationFrame(() => timeButton.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []));
  const candidates = useMemo(
    () => selectedTemplate && selectedGoal ? getTemplateCandidates(selectedTemplate, exercises, profile, selectedGoal) : null,
    [selectedTemplate, profile, selectedGoal],
  );
  const [draft, setDraft] = useState<{ candidates: ReturnType<typeof getTemplateCandidates>; preview: ReturnType<typeof createTemplatePreview> } | null>(null);
  const [undo, setUndo] = useState<ReturnType<typeof createTemplatePreview> | null>(null);
  if (candidates && draft?.candidates !== candidates) {
    setDraft({ candidates, preview: createTemplatePreview(candidates, draft?.preview) });
    if (pickerIndex !== null) setPickerIndex(null);
    if (undo) setUndo(null);
  }
  const preview = draft && draft.candidates === candidates ? draft.preview : null;
  const result = preview?.result;
  const hasEmptySession = result?.sessions.some((session) => !session.exercises.length) ?? false;
  const hasMissingSlots = (result?.excludedSlots.length ?? 0) > 0;
  const hasLockConflict = !!preview?.conflicts.length;
  const cannotSave = hasEmptySession || hasLockConflict;
  const pickerOptions = preview && candidates && pickerIndex !== null ? templateSlotAlternatives(candidates, preview, pickerIndex) : [];
  const pickerNotices = new Map(pickerOptions.map((exercise) => [exercise.id, recommendationNotice(exercise, profile)]));

  const updatePreview = (next: ReturnType<typeof createTemplatePreview>) => {
    if (!candidates || !preview) return;
    setSaveError(null);
    if (next.selection !== preview.selection || next.locks !== preview.locks) setUndo(preview);
    setDraft({ candidates, preview: next });
  };

  const undoPreview = () => {
    if (!candidates || !undo) return;
    setDraft({ candidates, preview: undo });
    setUndo(null);
    setSaveError(null);
  };

  const adjustTime = () => {
    if (!candidates || !preview || !selectedGoal || !selectedTemplate || handoffToken.current) return;
    const token = stageTemplateTimeHandoff(candidates, preview, selectedGoal);
    handoffToken.current = token;
    router.push({ pathname: '/plans/ai-generate', params: { templateId: selectedTemplate.id, templateHandoff: token } });
  };

  const goBack = () => {
    if (from === 'templates' && router.canGoBack()) router.back();
    else router.replace({ pathname: '/templates', params: { ...(selectedGoal ? { goal: selectedGoal } : {}),
      ...(selectedTemplate ? { templateId: selectedTemplate.id } : {}) } });
  };

  const confirmSave = () => {
    if (!result || cannotSave) return;
    setSaveError(null);
    confirmWeb(
      hasMissingSlots ? '确认缩减动作' : '保存模板计划',
      hasMissingSlots
        ? `有 ${result.excludedSlots.length} 个动作槽位缺项。确认采用当前每练的动作并启用计划。`
        : '将按当前推荐创建并启用计划。',
      hasMissingSlots ? '接受缩减并启用' : '保存并启用',
      () => changePlan((discardDraftId) => {
        if (useUserStore.getState().profile !== profile) {
          setSaveError('训练偏好已变化，请检查新预览后再保存。');
          return;
        }
        createPlan(templateResultToCreateInput(result), { activate: true, ...(discardDraftId === undefined ? {} : { discardDraftId }) });
        router.dismissTo('/plans');
      }),
    );
  };

  if (!result || !preview || !candidates || !selectedGoal) return (
    <Screen scroll layout="standard">
      <PageHeader title="模板预览" onBack={() => router.replace('/templates')} />
      <StatePanel title="无法打开模板预览" message="请返回计划模板，重新选择模板和目标。" actionLabel="返回重选" onAction={() => router.replace('/templates')} />
    </Screen>
  );

  return (
    <Screen scroll layout="standard"
      header={<View style={[styles.header, pagePadding]}>
        <PageHeader title="模板预览" onBack={goBack} style={styles.pageHeader} />
      </View>}
      footer={<View style={[styles.footer, pagePadding]}>
        {saveError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{saveError}</Text> : null}
        <ActionButton tone="primary" disabled={cannotSave} onPress={confirmSave}>
          {hasMissingSlots && !hasEmptySession ? '缩减后保存并启用' : '保存并启用计划'}
        </ActionButton>
      </View>}>
        {draftConflictDialog}
        <View style={styles.section}>
          <ExercisePickerModal
            onClose={() => setPickerIndex(null)}
            onPick={(id) => { if (pickerIndex !== null) updatePreview(replaceTemplateSlot(candidates, preview, pickerIndex, id)); }}
            title={pickerIndex === null ? '手选动作' : `为${candidates.slots[pickerIndex]!.preset.label}选择动作`}
            visible={pickerIndex !== null}
            selectedIds={[]}
            exerciseOptions={pickerOptions}
            exerciseNotices={pickerNotices}
            closeOnPick
          />
          <View style={styles.summary}>
            <Text accessibilityRole="header" style={styles.templateName}>{result.template.name}</Text>
            <Text style={styles.choiceMeta}>{goalLabels[selectedGoal]} · 每轮 {result.template.splitCount} 练</Text>
            <View style={styles.toolbar}>
              <SlotAction label="换一批" onPress={() => updatePreview(regenerateTemplatePreview(candidates, preview))} />
              <SlotAction label="调整偏好" onPress={() => router.push('/personalization')} />
              <SlotAction label="按时间调整" onPress={adjustTime} buttonRef={timeButton} />
              {undo ? <SlotAction label="撤销上次调整" onPress={undoPreview} /> : null}
            </View>
          </View>
          {preview.message ? <Text accessibilityLiveRegion="polite" style={styles.previewMessage}>{preview.message}</Text> : null}
          {result.note ? (
            <View style={styles.notice}><ShieldAlert color={colors.actionPrimary} size={15} /><Text style={styles.noticeText}>{result.note}</Text></View>
          ) : null}
          {result.sessions.map((session, sessionIndex) => (
            <SurfaceGroup key={sessionIndex} style={styles.sessionCard}>
              <Text accessibilityRole="header" style={styles.sessionName}>第 {sessionIndex + 1} 练 · {session.name}</Text>
              {session.exercises.length ? session.exercises.map((choice) => {
                const { index } = candidates.sessions[sessionIndex]![choice.slotIndex]!;
                const locked = !!preview.locks[index];
                const expanded = openSlot === index;
                const Chevron = expanded ? ChevronDown : ChevronRight;
                return (
                  <View key={choice.slotIndex} style={styles.choiceRow}>
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
                      onPress={() => setOpenSlot(expanded ? null : index)} style={styles.choiceHeader}>
                      <View style={styles.choiceCopy}>
                        <Text style={styles.choiceName}>{choice.exercise.chineseName}</Text>
                        <Text style={styles.choiceMeta}>
                          {equipmentLabel(choice.exercise.equipment)} · {choice.prescription.sets} 组 × {choice.prescription.repMin ?? '—'}–{choice.prescription.repMax ?? '—'} 次
                          {choice.prescription.restSeconds === undefined ? '' : ` · 休息 ${choice.prescription.restSeconds} 秒`}
                        </Text>
                        {choice.limitation ? <Text style={styles.choiceMeta}>{choice.limitation}</Text> : null}
                      </View>
                      {locked ? <Lock size={15} color={colors.actionPrimary} accessibilityLabel="已锁定" /> : null}
                      <Chevron size={18} color={colors.textTertiary} accessible={false} />
                    </Pressable>
                    {expanded ? <View>
                      <Text style={styles.choiceMeta}>{choice.exercise.name}</Text>
                      {choice.reason !== choice.limitation && <Text style={styles.choiceMeta}>推荐 · {choice.reason}</Text>}
                      <View style={styles.choiceActions}>
                        <SlotAction label={locked ? '解锁' : '锁定'} exerciseName={choice.exercise.chineseName} onPress={() => updatePreview(toggleTemplateSlotLock(candidates, preview, index))} />
                        {locked ? null : <>
                          <SlotAction label="换这个" exerciseName={choice.exercise.chineseName} onPress={() => updatePreview(replaceTemplateSlot(candidates, preview, index))} />
                          <SlotAction label="手选" exerciseName={choice.exercise.chineseName} onPress={() => {
                            if (templateSlotAlternatives(candidates, preview, index).length) setPickerIndex(index);
                            else updatePreview(replaceTemplateSlot(candidates, preview, index));
                          }} />
                        </>}
                      </View>
                    </View> : null}
                  </View>
                );
              }) : <Text style={styles.choiceEmpty}>该训练单元暂无可用动作。</Text>}
              {result.excludedSlots.filter((slot) => slot.sessionIndex === sessionIndex).map(({ slotIndex, label, reason }) => {
                const { index } = candidates.sessions[sessionIndex]![slotIndex]!;
                return (
                  <View key={slotIndex} style={styles.missingRow}>
                    <Text style={styles.choiceName}>缺少{label}</Text>
                    <Text style={styles.choiceEmpty}>{reason}</Text>
                    {preview.conflicts.includes(index) ? (
                      <SlotAction label="解锁" exerciseName={label} onPress={() => updatePreview(toggleTemplateSlotLock(candidates, preview, index))} />
                    ) : templateSlotAlternatives(candidates, preview, index).length ? (
                      <SlotAction label="手选" exerciseName={label} onPress={() => setPickerIndex(index)} />
                    ) : null}
                  </View>
                );
              })}
            </SurfaceGroup>
          ))}
          {hasEmptySession ? <Text accessibilityLiveRegion="polite" style={styles.error}>请为每一练安排至少一个动作，再保存计划。</Text> : null}
          {hasMissingSlots ? (
            <ActionButton
              onPress={() => router.push({ pathname: '/plans/create', params: { templateId: result.template.id, goal: selectedGoal, slots: JSON.stringify(preview.selection) } })}
            >手动补齐动作</ActionButton>
          ) : null}
          <Text style={styles.disclaimer}>训练中出现疼痛，请停止并寻求专业帮助。</Text>
        </View>
    </Screen>
  );
}

function SlotAction({ label, exerciseName, onPress, buttonRef }: {
  label: string; exerciseName?: string; onPress: () => void; buttonRef?: Ref<View>;
}) {
  const { theme } = useAppearance();
  const styles = layouts[theme.scheme];
  return (
    <Pressable ref={buttonRef} accessibilityLabel={exerciseName ? `${label} ${exerciseName}` : label} accessibilityRole="button" onPress={onPress} style={styles.choiceButton}>
      <Text style={styles.choiceButtonText}>{label}</Text>
    </Pressable>
  );
}

function createStyles(colors: AppearanceColors) {
  return StyleSheet.create({
    header: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', backgroundColor: colors.page, paddingVertical: spacing.xs,
      borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider },
    pageHeader: { marginBottom: 0 },
    footer: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', backgroundColor: colors.page, paddingVertical: spacing.sm, gap: spacing.xs,
      borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider },
    section: { gap: spacing.md },
    summary: { gap: spacing.xs },
    toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    templateName: { ...typography.section, color: colors.textPrimary },
    notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radii.control, backgroundColor: colors.surfaceInset },
    noticeText: { ...typography.supporting, color: colors.textSecondary, flex: 1 },
    previewMessage: { ...typography.supporting, color: colors.actionPrimary, marginTop: spacing.sm },
    sessionCard: { padding: spacing.lg },
    sessionName: { ...typography.section, color: colors.textPrimary, marginBottom: spacing.md },
    choiceRow: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
    choiceHeader: { minHeight: layout.menuRowHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
    choiceCopy: { flex: 1, minWidth: 0 },
    choiceName: { ...typography.label, color: colors.textPrimary, fontSize: 14 },
    choiceMeta: { ...typography.supporting, color: colors.textSecondary, marginTop: 2 },
    choiceEmpty: { ...typography.supporting, color: colors.textSecondary },
    choiceActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
    choiceButton: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: touchTargets.android, paddingHorizontal: spacing.sm },
    choiceButtonText: { ...typography.supporting, color: colors.actionPrimary, fontWeight: '600' },
    missingRow: { paddingVertical: spacing.sm, gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
    error: { ...typography.supporting, color: colors.danger },
    disclaimer: { ...typography.supporting, color: colors.textSecondary, textAlign: 'center', marginTop: spacing.md },
  });
}

const layouts = {
  light: createStyles(appearanceThemes.light.colors),
  dark: createStyles(appearanceThemes.dark.colors),
};
