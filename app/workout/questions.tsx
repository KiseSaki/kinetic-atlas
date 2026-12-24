import { useLocalSearchParams, useRouter } from 'expo-router';
import { CircleCheck, Dumbbell, Route, Scale } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { WorkoutQuestionAnswer } from '@/components/training/WorkoutQuestionAnswer';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { parseWorkoutQuestion } from '@/services/workout-question-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const questions = [
  { title: '最近三次的最后一项做完了吗？', icon: CircleCheck },
  { title: '哪组少记了重量？', icon: Scale },
  { title: '卧推最近五次怎样？', icon: Dumbbell },
  { title: '本轮练到哪了？', icon: Route },
];

export default function WorkoutQuestionsScreen() {
  const router = useRouter();
  const { planId, sessionId } = useLocalSearchParams<{ planId?: string; sessionId?: string }>();
  const { theme: { colors, scheme } } = useAppearance();
  const { logs, byLog } = useUserStore(selectWorkoutLogHistory);
  const plans = useUserStore((state) => state.plans);
  const skips = useUserStore((state) => state.workoutSkips);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const catalog = useExerciseCatalog();
  const data = useMemo(() => ({ logs, byLog, plans, skips, catalog }), [logs, byLog, plans, skips, catalog]);
  const input = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ReturnType<typeof parseWorkoutQuestion>>();
  const question = parsed?.kind && !parsed.message ? { ...parsed, kind: parsed.kind } : undefined;
  const edit = (value: string) => {
    setText(value);
    setParsed(undefined);
  };
  const ask = (value: string) => {
    Keyboard.dismiss();
    setText(value);
    setParsed(parseWorkoutQuestion(value.trim()));
  };
  const changeQuestion = () => {
    setParsed(undefined);
    requestAnimationFrame(() => input.current?.focus());
  };
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/ai/analysis');
  };

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title="问我的记录" onBack={goBack} style={styles.header} />
      {question ? (
        <View style={styles.status}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>本机查询 · 不发送原文</Text>
          <Pressable accessibilityRole="button" onPress={changeQuestion}
            style={({ pressed }) => [styles.submit, { backgroundColor: colors.surfaceRaised }, pressed && styles.pressed]}>
            <Text style={[styles.submitLabel, { color: colors.actionPrimary }]}>换个问题</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.query}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>只查本机训练记录，不发送提问。</Text>
          <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: focused ? colors.focusRing : colors.controlBorder }]}>
            <TextInput ref={input} value={text} accessibilityLabel="输入训练问题" autoComplete="off" autoCorrect={false}
              keyboardAppearance={scheme} returnKeyType="search" selectTextOnFocus placeholder="输入训练问题"
              placeholderTextColor={colors.textTertiary} selectionColor={colors.actionPrimary}
              onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChangeText={edit}
              onSubmitEditing={() => ask(text)} style={[styles.input, { color: colors.textPrimary }]} />
            <Pressable accessibilityRole="button" accessibilityLabel="本机查询" onPress={() => ask(text)}
              style={({ pressed }) => [styles.submit, { backgroundColor: colors.actionPrimary }, pressed && styles.pressed]}>
              <Text style={[styles.submitLabel, { color: colors.onActionPrimary }]}>查询</Text>
            </Pressable>
          </View>
        </View>
      )}
      {question ? (
        <WorkoutQuestionAnswer data={data} parsed={question}
          initialPlanId={planId ?? activePlanId ?? undefined} initialSessionId={sessionId} />
      ) : (
        <View style={styles.examples}>
          {parsed && <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
            {parsed.message || '暂时只支持下面四种问法。'}
          </Text>}
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>常用问题</Text>
          <SurfaceGroup>
            {questions.map(({ title, icon }, index) => (
              <SimpleMenuRow key={title} icon={icon} label={title} onPress={() => ask(title)} last={index === questions.length - 1} />
            ))}
          </SurfaceGroup>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  header: { marginBottom: 0 },
  status: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  query: { gap: spacing.sm },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radii.button, borderWidth: 1,
    paddingLeft: spacing.md, paddingRight: spacing.xs, paddingVertical: spacing.xs, gap: spacing.xs },
  input: { ...typography.body, flex: 1, minWidth: 0, minHeight: touchTargets.minimum },
  submit: { minHeight: touchTargets.minimum, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs, borderRadius: radii.control },
  submitLabel: { ...typography.supporting, fontWeight: '600' },
  examples: { gap: spacing.sm },
  pressed: { opacity: 0.72 },
});
