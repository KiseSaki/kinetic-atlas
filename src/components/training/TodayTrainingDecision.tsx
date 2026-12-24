import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AdjustmentChoice } from '@/components/ai/TrainingConditionFields';
import { PlanAction } from '@/components/plans/PlanPage';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { todayTrainingAdvice, type TodayTrainingFacts } from '@/services/today-training-decision-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, touchTargets, typography } = appearanceTokens;
const quickMinutes = [15, 30, 45];

export function TodayTrainingDecision({ facts, availableMinutes, onChooseOriginal, onChooseShort, onChooseLater }: {
  facts: TodayTrainingFacts;
  availableMinutes?: number | undefined;
  onChooseOriginal: (minutes?: number) => void;
  onChooseShort: (minutes?: number) => void;
  onChooseLater: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [timeChoice, setTimeChoice] = useState<number | null>();
  const [feelingOpen, setFeelingOpen] = useState(false);
  const [energy, setEnergy] = useState<'usual' | 'low'>();
  const [sleep, setSleep] = useState<'usual' | 'short'>();
  const [rest, setRest] = useState(false);
  const minutes = timeChoice === undefined ? availableMinutes : timeChoice ?? undefined;
  // 自评只在这块界面内用于显示提示，离开后清除，仅时间可以交接到本次表单。
  const advice = todayTrainingAdvice(facts, { energy, sleep, rest }, minutes);
  const muted = [typography.supporting, { color: colors.textSecondary }];
  if (advice.kind === 'continue') return <Text accessibilityLiveRegion="polite" style={muted}>{advice.message}</Text>;

  const Chevron = feelingOpen ? ChevronUp : ChevronDown;
  const times = [...new Set([...quickMinutes, ...(availableMinutes === undefined ? [] : [availableMinutes])])];
  const preferShort = advice.kind === 'time' || advice.kind === 'feeling';
  return (
    <View style={styles.content}>
      <SurfaceGroup style={styles.group}>
        <Text style={muted}>{facts.originalSeconds === null ? '原计划暂无时长估计。' : `原计划预计约 ${Math.ceil(facts.originalSeconds / 60)} 分钟`}</Text>
        <Text style={[typography.body, { color: colors.textPrimary }]}>今天可用时间</Text>
        <View style={styles.choices}>
          {times.map((value) => <AdjustmentChoice compact role="radio" key={value} checked={minutes === value}
            onPress={() => setTimeChoice(value)}>{`${value} 分钟`}</AdjustmentChoice>)}
          <AdjustmentChoice compact role="radio" checked={minutes === undefined} onPress={() => setTimeChoice(null)}>暂不选</AdjustmentChoice>
        </View>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: feelingOpen }} aria-expanded={feelingOpen}
          onPress={() => setFeelingOpen((open) => !open)} style={({ pressed }) => [styles.disclosure, pressed && styles.pressed]}>
          <Text style={[typography.body, { color: colors.actionPrimary }]}>今天的感受（可选）</Text>
          <Chevron size={16} color={colors.actionPrimary} accessible={false} />
        </Pressable>
        {feelingOpen && <>
          <Text style={muted}>只有本页用这份自评提供提示。</Text>
          <View style={styles.choices}>
            <AdjustmentChoice compact checked={energy === 'usual'} onPress={() => setEnergy(energy === 'usual' ? undefined : 'usual')}>精力和平常一样</AdjustmentChoice>
            <AdjustmentChoice compact checked={energy === 'low'} onPress={() => setEnergy(energy === 'low' ? undefined : 'low')}>精力一般</AdjustmentChoice>
          </View>
          <View style={styles.choices}>
            <AdjustmentChoice compact checked={sleep === 'usual'} onPress={() => setSleep(sleep === 'usual' ? undefined : 'usual')}>睡得够</AdjustmentChoice>
            <AdjustmentChoice compact checked={sleep === 'short'} onPress={() => setSleep(sleep === 'short' ? undefined : 'short')}>昨晚没睡够</AdjustmentChoice>
          </View>
          <View style={styles.choices}>
            <AdjustmentChoice compact checked={rest} onPress={() => setRest((value) => !value)}>今天想休息</AdjustmentChoice>
          </View>
        </>}
        <View accessibilityLiveRegion="polite" aria-live="polite" style={[styles.advice, { borderTopColor: colors.divider }]}>
          {advice.facts.length > 0 && <Text style={muted}>{advice.facts.join(' · ')}</Text>}
          <Text style={[typography.body, { color: colors.textPrimary }]}>{advice.message}</Text>
        </View>
      </SurfaceGroup>
      <View style={styles.actions}>
        <PlanAction tone={preferShort || advice.kind === 'rest' ? 'secondary' : 'primary'} onPress={() => onChooseOriginal(minutes)}>查看原计划</PlanAction>
        <PlanAction tone={preferShort ? 'primary' : 'secondary'} onPress={() => onChooseShort(minutes)}>调整本次</PlanAction>
        <PlanAction tone={advice.kind === 'rest' ? 'primary' : 'secondary'} onPress={onChooseLater}>稍后再练</PlanAction>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  group: { gap: spacing.sm, padding: spacing.lg },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  disclosure: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs },
  pressed: { opacity: 0.75 },
  advice: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
