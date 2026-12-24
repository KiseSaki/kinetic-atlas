import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Bookmark, ChevronDown, ChevronRight, HardDrive, History, RefreshCw, Scale, TriangleAlert } from 'lucide-react-native';
import { useEffect, useMemo, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { CustomExerciseDetails } from '@/components/CustomExerciseDetails';
import { ExerciseImage } from '@/components/ExerciseImage';
import { ExerciseTeachingMedia } from '@/components/ExerciseTeachingMedia';
import { MuscleMap } from '@/components/MuscleMap';
import { OfflineMediaSaveDialog } from '@/components/OfflineTeachingMedia';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { PersonalMediaCheckDialog } from '@/components/settings/PersonalMediaControls';
import { ActionButton } from '@/components/shared/ActionButton';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { StatePanel } from '@/components/StatePanel';
import { getExerciseEnrichment, getExerciseSourceConflict, getExerciseTeaching } from '@/data';
import { useCatalogExercise } from '@/hooks/use-exercise-catalog';
import { useExercise } from '@/hooks/use-exercises';
import { useExerciseWorkoutEntry } from '@/hooks/use-workout-entry';
import { MAX_COMPARE_EXERCISES } from '@/services/compare-selection';
import { alternativeCategories, exerciseAlternatives, type AlternativeCategory } from '@/services/exercise-service';
import { exerciseMuscleMap } from '@/services/muscle-map-service';
import { isPersonalMediaBuild } from '@/services/personal-media';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { ExerciseTeaching, NormalizedExercise } from '@/types/exercise';
import { bodyPartLabels, difficultyLabels, equipmentLabel, exerciseTypeLabels, lateralityLabels, targetLabel } from '@/utils/labels';

const { layout, radii, spacing, typography, touchTargets } = appearanceTokens;
const teachingSources = ['exercise-specific', 'generic'] as const;
const nameSourceLabels: Record<ExerciseTeaching['nameSource'], string> = {
  'naming-catalog': '名称来自中文命名库',
  'rule-derived': '名称来自规则译名',
  original: '名称来自原始数据',
};

export default function ExerciseDetailScreen() {
  const { id, workout, instance, fromHome } = useLocalSearchParams<{ id: string; workout?: string; instance?: string; fromHome?: string }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { theme: { colors } } = useAppearance();
  const { data: exercise, isError, refetch } = useExercise(id);
  const catalogItem = useCatalogExercise(id);
  const custom = catalogItem && 'source' in catalogItem ? catalogItem : undefined;
  const actualId = custom?.id ?? exercise?.id;
  const fromWorkout = useUserStore((state) => Boolean(workout && state.activeWorkout?.id === workout));
  const favorites = useUserStore((state) => state.favorites);
  const compareIds = useUserStore((state) => state.compareIds);
  const toggleFavorite = useUserStore((state) => state.toggleFavorite);
  const toggleCompare = useUserStore((state) => state.toggleCompare);
  const addRecentViewed = useUserStore((state) => state.addRecentViewed);

  useEffect(() => { if (actualId) addRecentViewed(actualId); }, [actualId, addRecentViewed]);

  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const backLabel = fromHome === 'plan' ? '返回计划预览' : fromHome === 'draft' ? '返回首页' : fromWorkout ? '返回本动作' : '返回';
  const known = Boolean(catalogItem);
  const favorite = actualId !== undefined && favorites.includes(actualId);
  const compared = actualId !== undefined && compareIds.includes(actualId);
  const compareFull = compareIds.length >= MAX_COMPARE_EXERCISES && !compared;

  function goBack() {
    if (router.canGoBack()) router.back();
    else if (fromWorkout && workout && instance) router.replace({ pathname: '/workout/active', params: { draftId: workout, instance } });
    else router.replace(fromHome === 'plan' || fromHome === 'draft' ? '/' : fromWorkout ? '/workout/active' : '/library');
  }

  const openHistory = () => router.push({
    pathname: '/exercise/history/[id]', params: fromWorkout && workout ? { id, workout } : { id },
  });
  const record = fromHome === 'plan' ? null : <ExerciseWorkoutAction key={id} id={id} origin={{ workout, instance }} known={known} />;

  return (
    <Screen
      scroll
      layout="standard"
      contentStyle={styles.page}
      header={(
        <View style={[styles.nav, { paddingHorizontal: gutter }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={goBack} style={styles.back}>
            <ArrowLeft color={colors.actionPrimary} size={21} />
          </Pressable>
          {actualId && (
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={compared ? '移出比较' : compareFull ? '已选满三个比较动作' : '加入比较'}
                accessibilityState={{ selected: compared, disabled: compareFull }}
                aria-pressed={compared}
                disabled={compareFull}
                onPress={() => toggleCompare(actualId)}
                style={styles.iconAction}
              >
                <Scale color={compareFull ? colors.textDisabled : compared ? colors.actionPrimary : colors.textPrimary} size={20} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={favorite ? '取消收藏' : '收藏'}
                accessibilityState={{ selected: favorite }}
                aria-pressed={favorite}
                onPress={() => toggleFavorite(actualId)}
                style={styles.iconAction}
              >
                <Bookmark color={favorite ? colors.actionPrimary : colors.textPrimary} fill={favorite ? colors.actionPrimary : 'none'} size={20} />
              </Pressable>
            </View>
          )}
        </View>
      )}
    >
      {custom ? <CustomExerciseDetails key={custom.id} exercise={custom} onOpenHistory={openHistory} record={record} />
        : !known ? (
          <>
            {record}
            <StatePanel title="未找到动作" message="这个动作可能已从本地动作库移除。" actionLabel="查看动作历史" onAction={openHistory} />
          </>
        )
        : isError ? <StatePanel kind="error" title="详情加载失败" message="动作资料暂时无法读取。" actionLabel="重新读取" onAction={() => void refetch()} />
        : exercise ? (
          <ExerciseDetails
            key={exercise.id}
            exercise={exercise}
            mediaHeight={Math.min(360, Math.round(Math.min(width, layout.contentWidth) * 0.79))}
            compareCount={compareIds.length}
            onOpenHistory={openHistory}
            record={record}
          />
        ) : <StatePanel kind="loading" title="加载动作" message="正在读取动作说明。" />}
    </Screen>
  );
}

function ExerciseWorkoutAction({ id, origin, known }: {
  id: string;
  origin: { workout: string | undefined; instance: string | undefined };
  known: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const { entry, busy, error, open } = useExerciseWorkoutEntry(id, origin);
  const { choices, preferredInstanceId, kind, note, label } = entry;
  if (!known && kind !== 'locate' && kind !== 'resume') return null;
  const choose = choices.length > 1 && !preferredInstanceId;
  const original = choices.length > 1 ? choices.find((row) => row.exerciseInstanceId === preferredInstanceId) : undefined;
  return (
    <View style={styles.group}>
      {note ? <SourceLabel>{note}</SourceLabel> : null}
      {original ? <SourceLabel>第 {original.order} 项 · 已确认 {original.confirmedSets} 组</SourceLabel> : null}
      {choose ? (
        <>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{label}</Text>
          {choices.map(({ exerciseInstanceId, order, confirmedSets }) => (
            <ActionButton key={exerciseInstanceId} disabled={busy} onPress={() => void open(exerciseInstanceId)}>
              {`第 ${order} 项 · 已确认 ${confirmedSets} 组`}
            </ActionButton>
          ))}
        </>
      ) : (
        <ActionButton tone="primary" disabled={busy || kind === 'blocked' || kind === 'restoring'} onPress={() => void open()}>
          {busy ? '正在打开训练…' : label}
        </ActionButton>
      )}
      {error ? <PlanFeedback message={error} error /> : null}
    </View>
  );
}

function ExerciseDetails({ exercise, mediaHeight, compareCount, onOpenHistory, record }: {
  exercise: NormalizedExercise;
  mediaHeight: number;
  compareCount: number;
  onOpenHistory: () => void;
  record: ReactNode;
}) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const teaching = useMemo(() => getExerciseTeaching(exercise), [exercise]);
  const conflict = getExerciseSourceConflict(exercise.id);
  const [showOriginal, setShowOriginal] = useState(false);
  const [showOffline, setShowOffline] = useState(false);
  const showTeaching = !conflict || showOriginal;
  const hasSteps = showTeaching && teaching.steps.values.length > 0;
  const media = <ExerciseTeachingMedia exercise={exercise} height={mediaHeight} />;
  return (
    <>
      <View style={styles.identity}>
        <Text accessibilityRole="header" style={[typography.title, { color: colors.textPrimary }]}>{exercise.chineseName}</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>{exercise.name}</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          {equipmentLabel(exercise.equipment)} · {difficultyLabels[exercise.difficulty]} · {exerciseTypeLabels[exercise.exerciseType]}
        </Text>
      </View>
      {conflict && (
        <View style={[styles.sourceConflict, { backgroundColor: colors.surfaceInset }]}>
          <View style={styles.sourceConflictTitle}>
            <TriangleAlert color={colors.danger} size={20} />
            <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>动作资料冲突待复核</Text>
          </View>
          <SourceLabel>{conflict.summary}</SourceLabel>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showOriginal }}
            aria-expanded={showOriginal}
            onPress={() => setShowOriginal((value) => !value)}
            style={styles.sourceConflictAction}
          >
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{showOriginal ? '收起原始教学资料' : '查看原始教学资料'}</Text>
          </Pressable>
        </View>
      )}
      {record && <View style={styles.record}>{record}</View>}
      {isPersonalMediaBuild ? (
        <View style={styles.group}>
          {media}
          <ActionButton icon={RefreshCw} style={styles.mediaCheck} onPress={() => setShowOffline(true)}>检查本动作更新</ActionButton>
        </View>
      ) : null}
      {hasSteps && (
        <DetailSection title={conflict ? '原始动作步骤（待复核）' : '动作步骤'}>
          <SourceLabel>{teaching.steps.language === 'zh' ? '基础说明 · 原始数据' : '基础说明 · 原始英文'}</SourceLabel>
          {teaching.steps.values.map((step, index) => (
            <View key={index} style={[styles.step, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.stepNumber, { color: colors.actionPrimary }]}>{index + 1}</Text>
              <Text style={[styles.stepText, { color: colors.textPrimary }]}>{step}</Text>
            </View>
          ))}
        </DetailSection>
      )}
      {!isPersonalMediaBuild ? media : null}
      <SurfaceGroup>
        <SimpleMenuRow label="动作历史" icon={History} onPress={onOpenHistory} last={isPersonalMediaBuild && !compareCount} />
        {!isPersonalMediaBuild ? <SimpleMenuRow label="离线媒体" icon={HardDrive} onPress={() => setShowOffline(true)} last={!compareCount} /> : null}
        {compareCount > 0 && <SimpleMenuRow label="比较已选动作" icon={Scale} value={`${compareCount} / ${MAX_COMPARE_EXERCISES}`}
          onPress={() => router.push('/compare')} last />}
      </SurfaceGroup>
      {showOffline && (isPersonalMediaBuild
        ? <PersonalMediaCheckDialog name={exercise.chineseName} exerciseId={exercise.id} onClose={() => setShowOffline(false)} />
        : <OfflineMediaSaveDialog name={exercise.chineseName} exerciseIds={[exercise.id]} onClose={() => setShowOffline(false)} />)}
      {showTeaching && <TeachingNotes teaching={teaching} />}
      <TrainingTargets exercise={exercise} />
      {teaching.cautions.length > 0 && (
        <DetailSection title="注意事项">
          {teachingSources.map((source) => {
            const cautions = teaching.cautions.filter((item) => item.source === source);
            return cautions.length > 0 && (
              <View key={source} style={styles.group}>
                <SourceLabel>{source === 'generic' ? '通用安全提示' : '专项注意事项'}</SourceLabel>
                {cautions.map(({ value }) => <Body key={value}>{value}</Body>)}
              </View>
            );
          })}
        </DetailSection>
      )}
      <Alternatives exercise={exercise} teaching={teaching} />
      <DetailSection title="数据来源与媒体署名" collapsible>
        <SourceLabel>{nameSourceLabels[teaching.nameSource]}</SourceLabel>
        <SourceLabel>动作数据 · hasaneyldrm/exercises-dataset</SourceLabel>
        <SourceLabel>媒体 · {exercise.attribution || '原始记录未提供署名'}</SourceLabel>
        <SourceLabel>图片与 GIF 不适用数据集的 MIT 许可，正式发布前需另行确认媒体使用权。</SourceLabel>
      </DetailSection>
    </>
  );
}

function TeachingNotes({ teaching }: { teaching: ExerciseTeaching }) {
  return (
    <>
      {(teaching.breathing || teaching.tempo || teaching.coachingCues.length > 0) && (
        <DetailSection title="动作提示" collapsible>
          {teachingSources.map((source) => {
            const breathing = teaching.breathing?.source === source ? teaching.breathing.value : null;
            const tempo = teaching.tempo?.source === source ? teaching.tempo.value : null;
            const cues = teaching.coachingCues.filter((item) => item.source === source);
            if (!breathing && !tempo && cues.length === 0) return null;
            return (
              <View key={source} style={styles.group}>
                <SourceLabel>{source === 'generic' ? '通用提示' : '专项提示'}</SourceLabel>
                {breathing && <Body>呼吸 · {breathing}</Body>}
                {tempo && <Body>节奏 · {tempo}</Body>}
                {cues.map(({ value }) => <Body key={value}>{value}</Body>)}
              </View>
            );
          })}
        </DetailSection>
      )}
      {teaching.commonMistakes.length > 0 && (
        <DetailSection title="常见错误" collapsible>
          {teachingSources.map((source) => {
            const mistakes = teaching.commonMistakes.filter((item) => item.source === source);
            if (mistakes.length === 0) return null;
            return (
              <View key={source} style={styles.group}>
                <SourceLabel>{source === 'generic' ? '通用示例' : '专项示例'}</SourceLabel>
                {mistakes.map(({ value }) => (
                  <View key={value.mistake} style={styles.mistake}>
                    <Body strong>{value.mistake}</Body>
                    <SourceLabel>{value.reason}</SourceLabel>
                    <Body>修正 · {value.correction}</Body>
                  </View>
                ))}
              </View>
            );
          })}
        </DetailSection>
      )}
    </>
  );
}

function TrainingTargets({ exercise }: { exercise: NormalizedExercise }) {
  const { fontScale } = useWindowDimensions();
  const { primary, secondary, side } = exerciseMuscleMap(exercise);
  const { stabilizerMuscles } = getExerciseEnrichment(exercise);

  return (
    <DetailSection title="训练目标">
      <View style={[styles.targets, fontScale > 1.3 && styles.targetsStacked]}>
        {side && (
          <View style={styles.targetMap}><MuscleMap compact primary={primary} secondary={secondary} side={side} /></View>
        )}
        <View style={styles.targetText}>
          <Body strong>主要锻炼 · {targetLabel(exercise.target)}</Body>
          {exercise.secondaryMuscles.length > 0 && <SourceLabel>辅助锻炼 · {exercise.secondaryMuscles.map(targetLabel).join('、')}</SourceLabel>}
          {stabilizerMuscles.length > 0 && <SourceLabel>稳定参与（增强资料） · {stabilizerMuscles.join('、')}</SourceLabel>}
          <SourceLabel>{bodyPartLabels[exercise.bodyPart] ?? exercise.bodyPart} · {lateralityLabels[exercise.laterality]}</SourceLabel>
          {exercise.movementPatterns.length > 0 && <SourceLabel>动作模式 · {exercise.movementPatterns.join('、')}</SourceLabel>}
        </View>
      </View>
    </DetailSection>
  );
}

function Alternatives({ exercise, teaching }: { exercise: NormalizedExercise; teaching: ExerciseTeaching }) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const profile = useUserStore((state) => state.profile);
  const [category, setCategory] = useState<AlternativeCategory>('sameTarget');
  const categories = alternativeCategories.filter(({ value }) =>
    (value !== 'regression' || teaching.regressions.length > 0) && (value !== 'progression' || teaching.progressions.length > 0));
  const results = useMemo(() => exerciseAlternatives(exercise, category, profile), [exercise, category, profile]);

  return (
    <DetailSection title="替代动作" collapsible>
      <View style={styles.filters}>
        {categories.map(({ value, label }) => <Chip key={value} label={label} onPress={() => setCategory(value)} selected={category === value} />)}
      </View>
      {results.length > 0 ? results.map(({ exercise: alternative, reason }) => (
        <Pressable
          key={alternative.id}
          accessibilityRole="button"
          onPress={() => router.push(`/exercise/${alternative.id}`)}
          style={[styles.alternativeRow, { borderBottomColor: colors.divider }]}
        >
          <View aria-hidden importantForAccessibility="no-hide-descendants">
            <ExerciseImage exercise={alternative} contentFit="contain" containerStyle={styles.thumbnail} fallbackIconSize={18} />
          </View>
          <View style={styles.alternativeCopy}>
            <Body strong>{alternative.chineseName}</Body>
            <SourceLabel>{equipmentLabel(alternative.equipment)} · {reason}</SourceLabel>
          </View>
          <ChevronRight color={colors.actionPrimary} size={16} />
        </Pressable>
      )) : (
        <View style={styles.group}>
          <SourceLabel>当前器械、训练地点与动作条件下没有合适的替代动作。</SourceLabel>
          <Pressable accessibilityRole="button" onPress={() => router.push('/personalization')} style={styles.adjustPreferences}>
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>调整训练偏好</Text>
          </Pressable>
        </View>
      )}
    </DetailSection>
  );
}

function DetailSection({ title, children, collapsible = false }: PropsWithChildren<{ title: string; collapsible?: boolean }>) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const Arrow = expanded ? ChevronDown : ChevronRight;
  if (collapsible) return (
    <View style={[styles.disclosure, { borderTopColor: colors.divider }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
        onPress={() => setExpanded(!expanded)} style={({ pressed }) => [styles.disclosureButton, pressed && styles.pressed]}>
        <Text style={[styles.disclosureLabel, { color: colors.textPrimary }]}>{title}</Text>
        <Arrow color={colors.textTertiary} size={18} accessible={false} />
      </Pressable>
      {expanded && <View style={styles.group}>{children}</View>}
    </View>
  );
  return (
    <View style={[styles.section, { borderTopColor: colors.divider }]}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
      {children}
    </View>
  );
}

function SourceLabel({ children }: PropsWithChildren) {
  const { theme: { colors } } = useAppearance();
  return <Text style={[typography.supporting, { color: colors.textSecondary }]}>{children}</Text>;
}

function Body({ strong, children }: PropsWithChildren<{ strong?: boolean }>) {
  const { theme: { colors } } = useAppearance();
  return <Text style={[typography.body, { color: colors.textPrimary }, strong && styles.strong]}>{children}</Text>;
}

const styles = StyleSheet.create({
  page: { gap: spacing.lg },
  nav: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: spacing.lg, gap: spacing.xs },
  back: { minHeight: touchTargets.android, minWidth: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  actions: { flexDirection: 'row', gap: spacing.xs },
  iconAction: { width: touchTargets.android, height: touchTargets.android, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control },
  identity: { gap: spacing.xs },
  record: { paddingVertical: spacing.xs },
  mediaCheck: { alignSelf: 'flex-start' },
  pressed: { opacity: 0.76 },
  sourceConflict: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md, borderRadius: radii.control, marginBottom: spacing.md },
  sourceConflictTitle: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  sourceConflictAction: { minHeight: touchTargets.minimum, alignSelf: 'flex-start', justifyContent: 'center' },
  section: { paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm },
  disclosure: { borderTopWidth: StyleSheet.hairlineWidth, marginBottom: -spacing.sm },
  disclosureButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTargets.android },
  disclosureLabel: { ...typography.body, fontWeight: '600', flex: 1, minWidth: 0 },
  group: { gap: spacing.sm, paddingVertical: spacing.xs },
  step: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  stepNumber: { ...typography.supporting, fontVariant: typography.metric.fontVariant, minWidth: 20 },
  stepText: { ...typography.body, flex: 1, minWidth: 0 },
  strong: { fontWeight: '600' },
  mistake: { gap: spacing.xs, paddingTop: spacing.xs },
  targets: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  targetsStacked: { flexDirection: 'column', alignItems: 'stretch' },
  targetMap: { width: '42%', minWidth: 120, maxWidth: 200 },
  targetText: { flex: 1, minWidth: 0, gap: spacing.sm },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.xs },
  alternativeRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  alternativeCopy: { flex: 1, minWidth: 0 },
  thumbnail: { width: 56, height: 56, borderRadius: radii.small },
  adjustPreferences: { minHeight: touchTargets.minimum, alignSelf: 'flex-start', justifyContent: 'center' },
});
