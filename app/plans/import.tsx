import { useRouter } from 'expo-router';
import { ChevronDown, ChevronRight, FileUp } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ScrollView } from 'react-native';
import { ExercisePickerModal } from '@/components/ExercisePickerModal';
import { PlanAction, PlanFeedback, PlanPageHeading } from '@/components/plans/PlanPage';
import { PlanSupersetSummary } from '@/components/plans/PlanSupersetEditor';
import { Screen } from '@/components/Screen';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { muscleTaxonomy } from '@/data';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { usePlanEditorNavigation } from '@/hooks/use-plan-editor-navigation';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { pickPlanFile, planFileSizeLabel } from '@/services/plan-file-io';
import { parsePlanFile, previewPlanFile, type PlanFilePreview, type PlanFileResolutions } from '@/services/plan-file-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { ExercisePrescription } from '@/types/training';
import { equipmentLabel, exerciseTypeLabels, lateralityLabels } from '@/utils/labels';

const { spacing, touchTargets, typography } = appearanceTokens;

export default function ImportPlanScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const [chosen, setChosen] = useState<{ name: string; preview: PlanFilePreview } | null>(null);
  const [resolutions, setResolutions] = useState<PlanFileResolutions>({});
  const [pickingRef, setPickingRef] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmFailed, setConfirmFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);
  const leaveAfterSave = usePlanEditorNavigation(Object.keys(resolutions).length > 0, saving);
  const target = chosen?.preview.requirements.find(({ ref }) => ref === pickingRef);
  const selected = target ? resolutions[target.ref] : undefined;
  const selectedId = selected?.kind === 'use' ? selected.exerciseId : selected?.kind === 'create' ? undefined : target?.matchingExerciseId;
  const unresolvedCount = chosen?.preview.requirements.filter(({ ref, matchingExerciseId }) => !resolutions[ref] && !matchingExerciseId).length ?? 0;
  const definitions = new Map(chosen?.preview.document.customExercises.map((definition) => [definition.ref, definition]));
  const resolvedNames = new Map(chosen?.preview.requirements.flatMap(({ ref, matchingExerciseId }) => {
    const resolution = resolutions[ref];
    if (resolution?.kind === 'create') return [];
    const exercise = catalog.byId.get(resolution?.exerciseId ?? matchingExerciseId ?? '');
    return exercise ? [[ref, exercise.chineseName] as const] : [];
  }));

  useEffect(() => () => request.current?.abort(), []);

  const goBack = () => {
    if (savingRef.current) return;
    if (router.canGoBack()) router.back();
    else router.replace('/plans');
  };

  const applyPreview = (name: string, document: PlanFilePreview['document']) => {
    const latestCatalog = exerciseCatalog(useUserStore.getState().customExercises);
    setChosen({ name, preview: previewPlanFile(document, latestCatalog) });
    setResolutions({});
    setPickingRef(null);
    setConfirmFailed(false);
    setError(null);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const chooseFile = async () => {
    if (request.current || savingRef.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPicking(true);
    setError(null);
    try {
      const file = await pickPlanFile(controller.signal);
      if (file && !controller.signal.aborted) applyPreview(file.name, parsePlanFile(file.text));
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '无法读取所选计划文件。');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPicking(false);
    }
  };

  const resolve = (ref: string, selection: PlanFileResolutions[string]) => {
    setResolutions((previous) => ({ ...previous, [ref]: selection }));
    setError(null);
  };

  const save = async () => {
    if (!chosen || unresolvedCount || request.current || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    setConfirmFailed(false);
    try {
      const result = await useUserStore.getState().importPlanFile(chosen.preview, resolutions);
      if (result.status === 'blocked') {
        setError(result.message);
        setConfirmFailed(true);
      } else {
        leaveAfterSave(() => router.replace({ pathname: '/plans/[id]', params: { id: result.plan.id } }));
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const busy = saving || picking;

  return (
    <Screen scroll layout="standard" scrollRef={scrollRef} contentStyle={styles.content}>
      <PlanPageHeading title={chosen ? '导入预览' : '导入计划'} onBack={goBack} />
      {!chosen ? (
        <>
          <Text style={[typography.body, { color: colors.textSecondary }]}>选择单计划 JSON 文件（最多 {planFileSizeLabel}），核对内容后再导入。</Text>
          {error ? <PlanFeedback error message={error} /> : null}
          <PlanAction tone="primary" icon={FileUp} disabled={busy} onPress={() => void chooseFile()}>{picking ? '读取中…' : '选择计划文件'}</PlanAction>
        </>
      ) : (
        <>
          <SurfaceGroup style={styles.requirement}>
            <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{chosen.preview.document.plan.name}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>{chosen.name} · {chosen.preview.document.plan.splitCount} 分化</Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>将添加到「其他计划」，从第 1 轮开始。当前计划与训练记录会保留。</Text>
          </SurfaceGroup>
          {chosen.preview.requirements.length ? (
            <View style={styles.section}>
              <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>核对动作</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                {unresolvedCount ? `还有 ${unresolvedCount} 项待处理。` : '所有需核对的动作均已处理。'}
              </Text>
              <SurfaceGroup>{chosen.preview.requirements.map((requirement, index) => {
                const selection = resolutions[requirement.ref];
                const selectedExerciseId = selection?.kind === 'use' ? selection.exerciseId : requirement.matchingExerciseId;
                const selectedExercise = selectedExerciseId ? catalog.byId.get(selectedExerciseId) : undefined;
                const definition = definitions.get(requirement.ref);
                const creating = selection?.kind === 'create';
                return (
                  <View key={requirement.ref} style={[styles.requirement, index > 0 && styles.divided, { borderColor: colors.divider }]}>
                    <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>{requirement.name}</Text>
                    {definition ? (
                      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                        {[definition.englishName, exerciseTypeLabels[definition.exerciseType], muscleTaxonomy.find(({ id }) => id === definition.muscleId)?.zh,
                          equipmentLabel(definition.equipment), lateralityLabels[definition.laterality]].filter(Boolean).join(' · ')}
                      </Text>
                    ) : null}
                    <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                      {creating ? '将按文件定义新建自定义动作'
                        : selectedExercise ? `将使用「${selectedExercise.chineseName}」`
                        : requirement.kind === 'missing' ? '动作库中未找到，需要指定替换动作。' : '请选择如何处理文件中的自定义动作。'}
                    </Text>
                    {requirement.createBlockedReason && !selection && !selectedExercise ? (
                      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{requirement.createBlockedReason}</Text>
                    ) : null}
                    <View style={styles.inlineActions}>
                      <PlanAction disabled={busy} onPress={() => setPickingRef(requirement.ref)}>
                        {selectedExercise ? '更换匹配动作' : '从动作库选择'}
                      </PlanAction>
                      {requirement.canCreate && !creating ? <PlanAction
                        disabled={busy} onPress={() => resolve(requirement.ref, { kind: 'create' })}
                      >按文件新建动作</PlanAction> : null}
                    </View>
                  </View>
                );
              })}</SurfaceGroup>
            </View>
          ) : null}
          <PlanFileOutline key={chosen.name} preview={chosen.preview} resolvedNames={resolvedNames} />
          {error ? <PlanFeedback error message={error} /> : null}
          <View style={styles.section}>
            <PlanAction tone="primary" disabled={busy || unresolvedCount > 0} onPress={() => void save()}>{saving ? '正在导入…' : '确认导入计划'}</PlanAction>
            {confirmFailed ? (
              <PlanAction disabled={busy} onPress={() => applyPreview(chosen.name, chosen.preview.document)}>重新预览</PlanAction>
            ) : null}
            <PlanAction disabled={busy} onPress={() => void chooseFile()}>{picking ? '读取中…' : '更换计划文件'}</PlanAction>
            <PlanAction disabled={saving} onPress={goBack}>取消导入</PlanAction>
          </View>
        </>
      )}
      <ExercisePickerModal closeOnPick visible={target !== undefined} title={target ? `为「${target.name}」选择动作` : '选择动作'}
        selectedIds={selectedId === undefined ? [] : [selectedId]}
        onClose={() => setPickingRef(null)}
        onPick={(exerciseId) => { if (target) resolve(target.ref, { kind: 'use', exerciseId }); }}
      />
    </Screen>
  );
}

function PlanFileOutline({ preview, resolvedNames }: { preview: PlanFilePreview; resolvedNames: ReadonlyMap<string, string> }) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState<number | null>(0);
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>训练单元</Text>
      <SurfaceGroup>{preview.document.plan.sessions.map((session, index) => {
        const open = expanded === index;
        return (
          <View key={index} style={[styles.requirement, index > 0 && styles.divided, { borderColor: colors.divider }]}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} onPress={() => setExpanded(open ? null : index)} style={styles.unit}>
              <View style={styles.unitCopy}>
                <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>{session.name.trim() || `第 ${index + 1} 练`}</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {`第 ${index + 1} 练 · ${session.exercises.length} 个动作${session.isDeload ? ' · 减量' : ''}`}
                </Text>
              </View>
              {open ? <ChevronDown color={colors.textSecondary} size={18} /> : <ChevronRight color={colors.textSecondary} size={18} />}
            </Pressable>
            {open ? session.supersets?.map((group, groupIndex) => (
              <PlanSupersetSummary key={groupIndex} index={groupIndex} restSeconds={group.roundRestSeconds}
                names={group.exerciseIndexes.map((exerciseIndex) => {
                  const ref = session.exercises[exerciseIndex]?.ref ?? '';
                  return resolvedNames.get(ref) ?? preview.exerciseNames[ref] ?? ref;
                })}
              />
            )) : null}
            {open ? session.exercises.map(({ ref, prescription }, row) => {
              const source = preview.exerciseNames[ref] ?? ref;
              const resolved = resolvedNames.get(ref);
              return (
                <View key={`${ref}-${row}`} style={styles.row}>
                  <Text style={[typography.body, { color: colors.textPrimary }]}>{resolved && resolved !== source ? `${source} → ${resolved}` : source}</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>{describePrescription(prescription)}</Text>
                </View>
              );
            }) : null}
          </View>
        );
      })}</SurfaceGroup>
    </View>
  );
}

function describePrescription({ sets, repMin, repMax, durationSeconds, restSeconds }: ExercisePrescription) {
  const parts = [`${sets} 组`];
  if (repMin !== undefined && repMax !== undefined) parts.push(repMin === repMax ? `${repMin} 次` : `${repMin}–${repMax} 次`);
  if (durationSeconds !== undefined) parts.push(`每组 ${durationSeconds} 秒`);
  if (restSeconds !== undefined) parts.push(restSeconds ? `组间休息 ${restSeconds} 秒` : '无组间休息');
  return parts.join(' · ');
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  section: { gap: spacing.sm },
  requirement: { gap: spacing.sm, padding: spacing.md },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  inlineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  itemTitle: { ...typography.body, fontWeight: '600' },
  unit: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  unitCopy: { flex: 1, minWidth: 0 },
  row: { gap: spacing.xs },
});
