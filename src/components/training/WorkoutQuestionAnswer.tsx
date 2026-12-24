import { useRouter } from 'expo-router';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { AIWorkoutQuestion } from '@/components/ai/AIWorkoutQuestion';
import { PlanAction } from '@/components/plans/PlanPage';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { SearchField } from '@/components/SearchField';
import { WorkoutVolumeDetails } from '@/components/training/WorkoutVolumeDetails';
import {
  buildWorkoutQuestion, workoutQuestionChoices, type parseWorkoutQuestion, type WorkoutQuestionData,
  type WorkoutQuestionKind, type WorkoutQuestionSelection,
} from '@/services/workout-question-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const filterTitles = { plan: '计划', session: '训练单元', cycle: '轮次', exercise: '动作', limit: '次数' };
type Filter = keyof typeof filterTitles;
type Parsed = ReturnType<typeof parseWorkoutQuestion> & { kind: WorkoutQuestionKind };
type Result = ReturnType<typeof buildWorkoutQuestion>;
const pageSize = 8;

function namedOptions(rows: readonly { id: string; name: string; deleted?: boolean }[]) {
  return rows.map((row, index) => ({
    id: row.id,
    label: [row.name, row.deleted && '已删除', rows.some((other) => other.id !== row.id && row.name === other.name)
      && '列表第 ' + (index + 1) + ' 项'].filter(Boolean).join(' · '),
  }));
}

export function WorkoutQuestionAnswer({ data, parsed, initialPlanId, initialSessionId }: {
  data: WorkoutQuestionData;
  parsed: Parsed;
  initialPlanId: string | undefined;
  initialSessionId: string | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const { kind } = parsed;
  const scopedPlan = kind === 'last' || kind === 'cycle';
  const [planId, setPlanId] = useState(initialPlanId);
  const [sessionId, setSessionId] = useState(parsed.sessionQuery ? undefined : initialSessionId);
  const [sessionHint, setSessionHint] = useState(parsed.sessionQuery);
  const [target, setTarget] = useState<'session' | 'original'>(parsed.target ?? 'session');
  const [exerciseId, setExerciseId] = useState<string>();
  const [search, setSearch] = useState(parsed.exerciseQuery ?? '');
  const [shown, setShown] = useState(pageSize);
  const [limit, setLimit] = useState(parsed.limit ?? (kind === 'last' ? 3 : kind === 'exercise' ? 5 : undefined));
  const [cycle, setCycle] = useState<number | 'previous' | undefined>(parsed.previousCycle ? 'previous' : undefined);
  const [picker, setPicker] = useState<Filter>();
  const choices = useMemo(() => workoutQuestionChoices(data, {
    kind,
    ...(planId && scopedPlan ? { planId } : {}),
    ...(search && kind === 'exercise' ? { exerciseQuery: search } : {}),
  }), [data, kind, planId, scopedPlan, search]);
  const matches = useMemo(() => sessionHint && planId && kind === 'last'
    ? workoutQuestionChoices(data, { kind, planId, sessionQuery: sessionHint }).sessions : undefined,
  [sessionHint, planId, kind, data]);
  const plans = namedOptions(choices.plans);
  const sessions = namedOptions(choices.sessions);
  const plan = plans.find((row) => row.id === planId);
  const session = sessions.find((row) => row.id === sessionId);
  const exercise = choices.exercises.find((row) => row.id === exerciseId);
  const cycleNumber = cycle === 'previous' ? choices.previousCycle : cycle ?? choices.currentCycle;
  const hasCycle = cycleNumber !== undefined && choices.cycles.includes(cycleNumber);
  const required = scopedPlan && !plan ? 'plan' : kind === 'last' && !session ? 'session'
    : kind === 'exercise' && !exercise ? 'exercise'
      : kind === 'cycle' && !hasCycle && choices.cycles.length ? 'cycle' : undefined;
  const open = picker ?? required;
  const select = (field: Filter, id: string) => {
    Keyboard.dismiss();
    setPicker(undefined);
    if (field === 'plan' && id !== planId) {
      setPlanId(id);
      setSessionId(undefined);
      setSessionHint(parsed.sessionQuery);
      setCycle(parsed.previousCycle ? 'previous' : undefined);
    }
    if (field === 'session') { setSessionId(id); setSessionHint(undefined); }
    if (field === 'cycle') setCycle(Number(id));
    if (field === 'limit') setLimit(id === 'all' ? undefined : Number(id));
    if (field === 'exercise') { setExerciseId(id); setSearch(''); setShown(pageSize); }
  };
  const button = (field: Filter, value: string) => {
    const expanded = open === field;
    const label = filterTitles[field] + ' · ' + value;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} aria-expanded={expanded}
        accessibilityState={{ expanded }} onPress={() => {
          if (expanded && field === 'exercise' && exerciseId) setSearch('');
          setPicker(expanded ? undefined : field);
        }}
        style={({ pressed }) => [styles.chip, { backgroundColor: colors.surfaceRaised }, pressed && styles.pressed]}>
        <Text style={[styles.chipLabel, { color: colors.actionPrimary }]}>{label}</Text>
        {expanded ? <ChevronUp size={16} color={colors.actionPrimary} /> : <ChevronDown size={16} color={colors.actionPrimary} />}
      </Pressable>
    );
  };

  // 查询只携带已确认的身份和范围。动作关键词、单元提示和问题原文都不传给解释组件。
  const query = useMemo<WorkoutQuestionSelection>(() => ({
    kind,
    ...(scopedPlan && planId ? { planId } : {}),
    ...(kind === 'last' ? { target, ...(sessionId ? { sessionId } : {}) } : {}),
    ...(kind === 'exercise' && exerciseId ? { exerciseId } : {}),
    ...(kind !== 'cycle' && limit ? { limit } : {}),
    ...(kind === 'cycle' && hasCycle ? { cycleNumber } : {}),
  }), [kind, scopedPlan, planId, target, sessionId, exerciseId, limit, hasCycle, cycleNumber]);
  const result = useMemo(() => open ? undefined : buildWorkoutQuestion(data, query), [open, data, query]);
  const choose = (field: Filter, id: string, label: string, selected: boolean) => (
    <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected }} aria-selected={selected}
      accessibilityLabel={'选择' + filterTitles[field] + '，' + label} onPress={() => select(field, id)}
      style={({ pressed }) => [styles.option, { backgroundColor: selected ? colors.actionPrimary : colors.surfaceRaised },
        pressed && styles.pressed]}>
      <Text style={[styles.optionText, { color: selected ? colors.onActionPrimary : colors.textPrimary }]}>{label}</Text>
    </Pressable>
  );
  const muted = [typography.supporting, { color: colors.textSecondary }];
  return (
    <View style={styles.group}>
      <View style={styles.wrap}>
        {scopedPlan && button('plan', plan?.label ?? '请选择')}
        {kind === 'last' && plan && button('session', session?.label ?? '请选择')}
        {kind === 'cycle' && plan && button('cycle', hasCycle ? '第 ' + cycleNumber + ' 轮' : '请选择')}
        {kind === 'exercise' && button('exercise', exercise?.label ?? '请选择')}
        {kind !== 'cycle' && button('limit', limit ? '最近 ' + limit + ' 次' : '全部')}
      </View>
      {open && <View style={styles.picker}>
        {open === 'session' && sessionHint && sessions.length ? <>
          <Text style={muted}>{matches?.length ? '请确认「' + sessionHint + '」对应的训练单元。'
            : '没有匹配「' + sessionHint + '」的单元，可从下方选择。'}</Text>
          {matches?.length && matches.length < sessions.length ? (
            <PlanAction onPress={() => setSessionHint(undefined)}>查看全部单元</PlanAction>
          ) : null}
        </> : null}
        {open === 'cycle' && cycle === 'previous' && !hasCycle ? <Text style={muted}>找不到上一轮，可选择其他轮次。</Text> : null}
        {open === 'exercise' && <SearchField value={search} onChangeText={(value) => { setSearch(value); setShown(pageSize); }}
          placeholder="搜索练过的动作" />}
        <View style={styles.wrap}>
          {open === 'plan' && (plans.length ? plans.map((item) => choose('plan', item.id, item.label, item.id === planId))
            : <Text style={muted}>没有计划或计划训练记录。</Text>)}
          {open === 'session' && (sessions.length ? sessions.filter((item) => !matches?.length || matches.some((row) => row.id === item.id))
            .map((item) => choose('session', item.id, item.label, item.id === sessionId))
            : <Text style={muted}>这份计划暂无可查的训练单元。</Text>)}
          {open === 'cycle' && (choices.cycles.length ? choices.cycles.map((n) => choose('cycle', String(n), '第 ' + n + ' 轮', cycleNumber === n))
            : <Text style={muted}>暂无轮次记录。</Text>)}
          {open === 'exercise' && (choices.exercises.length ? choices.exercises.slice(0, shown).map((item) =>
            choose('exercise', item.id, item.label + ' · ' + item.count + ' 场', item.id === exerciseId))
            : <Text style={muted}>{search ? '没有匹配的动作。清空搜索可查看全部练过的动作。' : '暂无实做过的动作。'}</Text>)}
          {open === 'limit' && kind === 'missing' && choose('limit', 'all', '全部', !limit)}
          {open === 'limit' && [1, 2, 3, 4, 5].map((n) => choose('limit', String(n), n + ' 次', n === limit))}
        </View>
        {open === 'exercise' && choices.exercises.length > shown &&
          <PlanAction onPress={() => setShown(shown + pageSize)}>查看更多动作</PlanAction>}
      </View>}
      {kind === 'last' && !open && <View style={styles.wrap}>
        {(['session', 'original'] as const).map((id) => (
          <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: target === id }} aria-selected={target === id}
            onPress={() => setTarget(id)} style={[styles.option, { backgroundColor: target === id ? colors.actionPrimary : colors.surfaceRaised }]}>
            <Text style={[styles.optionText, { color: target === id ? colors.onActionPrimary : colors.textPrimary }]}>
              {id === 'session' ? '本次末项' : '原定末项'}
            </Text>
          </Pressable>
        ))}
      </View>}
      {result && <QuestionFacts key={JSON.stringify(query)} result={result} onCycle={setCycle} />}
    </View>
  );
}

function QuestionFacts({ result, onCycle }: { result: Result; onCycle: (n: number) => void }) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { title, range, selection, volumeGaps, previousCycle, evidence } = result;
  const heading = (
    <View accessibilityLiveRegion="polite" style={styles.picker}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{range}</Text>
      {selection.kind === 'last' && result.facts.length
        ? <Text style={[typography.body, { color: colors.textPrimary }]}>{result.facts.join(' · ')}</Text>
        : result.facts.map((line, index) => <Text key={index} style={[typography.body, { color: colors.textPrimary }]}>{line}</Text>)}
      {result.message ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{result.message}</Text> : null}
    </View>
  );
  const exerciseId = selection.kind === 'exercise' ? selection.exerciseId : undefined;
  return (
    <View style={styles.group}>
      <SurfaceGroup style={styles.answer}>
        {volumeGaps ? (
          <WorkoutVolumeDetails title="查询范围" gaps={volumeGaps} anchorLabel={[title, range, ...result.facts, result.message].filter(Boolean).join('，')}>
            {heading}
          </WorkoutVolumeDetails>
        ) : heading}
        {evidence.filter((item) => !item.gap).map((item) => {
          const label = item.localDate + ' · ' + item.sessionLabel;
          const copy = (
            <View style={styles.copy}>
              <Text style={[typography.label, { color: colors.textSecondary }]}>{label}</Text>
              <Text style={[typography.body, { color: colors.textPrimary }]}>{item.title}</Text>
              {item.facts.map((line, index) => <Text key={index} style={[typography.supporting, { color: colors.textSecondary }]}>{line}</Text>)}
            </View>
          );
          const style = [styles.evidence, { borderTopColor: colors.divider }];
          if (item.canOpenLog === false) return <View key={item.id} style={style}>{copy}</View>;
          return (
            <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={['查看原记录', label, item.title, ...item.facts].join('，')}
              onPress={() => {
                if (selection.cycleNumber !== undefined) onCycle(selection.cycleNumber);
                router.push({ pathname: '/workout/log/[id]', params: { id: item.logId } });
              }}
              style={({ pressed }) => [style, pressed && styles.pressed]}>
              {copy}
              <ChevronRight color={colors.actionPrimary} size={16} accessible={false} />
            </Pressable>
          );
        })}
      </SurfaceGroup>
      {exerciseId && <PlanAction onPress={() => router.push({ pathname: '/exercise/history/[id]', params: { id: exerciseId } })}>查看动作历史</PlanAction>}
      {selection.kind === 'cycle' && previousCycle !== undefined &&
        <PlanAction onPress={() => onCycle(previousCycle)}>{'查看上一轮 · 第 ' + previousCycle + ' 轮'}</PlanAction>}
      {evidence.some((item) => item.canExplain) && <AIWorkoutQuestion query={selection} result={result} />}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.lg },
  picker: { gap: spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { maxWidth: '100%', minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center',
    gap: spacing.xs, borderRadius: radii.control, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  chipLabel: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  option: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, maxWidth: '100%', alignItems: 'center',
    justifyContent: 'center', borderRadius: radii.control, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  optionText: { ...typography.supporting, fontWeight: '600' },
  answer: { padding: spacing.lg, gap: spacing.sm },
  evidence: { minHeight: touchTargets.minimum, gap: spacing.sm, flexDirection: 'row', alignItems: 'center',
    paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  copy: { gap: spacing.xs, minWidth: 0, flex: 1 },
  pressed: { opacity: 0.72 },
});
