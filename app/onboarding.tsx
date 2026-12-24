import { useRouter } from 'expo-router';
import { ArrowLeft, Check, LayoutTemplate, Play, Plus, Sparkles } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, useWindowDimensions, View, type ScrollView } from 'react-native';
import { Chip } from '@/components/Chip';
import { NumericWheelPicker } from '@/components/NumericWheelPicker';
import { OnboardingWelcome } from '@/components/onboarding/OnboardingWelcome';
import { StepIndicator } from '@/components/onboarding/StepIndicator';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { ActionButton } from '@/components/shared/ActionButton';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { getOnboardingDefaults, onboardingSubmission, ONBOARDING_STEPS, validateOnboardingStep, type OnboardingState, type OnboardingStepId } from '@/services/onboarding-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { TrainingGoal } from '@/types/exercise';
import type { SplitCount } from '@/types/training';
import { equipmentLabel, goalLabels } from '@/utils/labels';

const { layout, typography, spacing, touchTargets } = appearanceTokens;
const goals: readonly TrainingGoal[] = [
  'hypertrophy', 'strength', 'beginner', 'home', 'bodyweight', 'dumbbell', 'gym', 'isolation', 'low-stability', 'unilateral', 'progression',
];
const equipment = ['body weight', 'dumbbell', 'barbell', 'cable', 'leverage machine', 'band', 'kettlebell'];
const experience = [['beginner', '新手'], ['intermediate', '有经验'], ['advanced', '高阶']] as const;
const locations = [['home', '居家'], ['gym', '健身房'], ['outdoor', '户外']] as const;
const stepCopy = {
  goal: { title: '训练目标' },
  experience: { title: '训练经验' },
  equipment: { title: '可用器械', description: '可多选。' },
  location: { title: '训练地点' },
  body: { title: '身体数据', description: '可选。身高和体重可用于查看 BMI。' },
  frequency: { title: '训练节奏', description: '每轮最后一练打卡后，开始下一轮。' },
  'create-plan': { title: '开始训练' },
} satisfies Record<Exclude<OnboardingStepId, 'welcome'>, { title: string; description?: string }>;
type Destination = 'home' | 'free' | 'templates' | 'manual' | 'ai';

export default function OnboardingScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { width } = useWindowDimensions();
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const [step, setStep] = useState(0);
  const [data, setData] = useState<OnboardingState>(getOnboardingDefaults);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);
  const stepId = ONBOARDING_STEPS[step]!;

  const moveTo = (index: number) => {
    setStep(index);
    setError(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  useEffect(() => {
    if (!step) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      moveTo(step - 1);
      return true;
    });
    return () => subscription.remove();
  }, [step]);

  const finish = (destination: Destination) => {
    const store = useUserStore.getState();
    if (store.onboardingCompleted || store.persistenceError || !useUserStore.persist.hasHydrated()) return;
    if (destination === 'free' && !store.activeWorkout && !store.pendingWorkoutSave) {
      const result = store.startFreeWorkout();
      if (result.status === 'blocked') {
        setError(result.message);
        return;
      }
    }
    const submitted = onboardingSubmission(stepId, data);
    if (submitted) {
      store.updateProfile(submitted.profile);
      if (submitted.weightKg !== undefined) store.addBodyWeight(submitted.weightKg, 'onboarding');
    }
    store.completeOnboarding();
    if (destination === 'free') router.replace('/workout/active');
    else if (destination === 'manual') router.replace('/plans/create');
    else if (destination === 'ai') router.replace('/plans/ai-generate');
    else if (destination === 'templates') router.replace('/templates');
    else router.replace('/(tabs)');
  };

  const next = () => {
    if ((stepId === 'body' || stepId === 'frequency') && !validateOnboardingStep(stepId, data)) {
      setError('请查看这一页的输入。');
      return;
    }
    moveTo(step + 1);
  };

  const skipOptional = () => {
    const updated = { ...data };
    if (stepId === 'body') {
      delete updated.gender;
      delete updated.age;
      delete updated.heightCm;
      delete updated.weightKg;
    } else {
      delete updated.preferredSplitCount;
      delete updated.preferredSessionDurationMin;
    }
    setData(updated);
    moveTo(step + 1);
  };

  if (stepId === 'welcome') {
    return <OnboardingWelcome onSetup={next} onTemplates={() => finish('templates')} onSkip={() => finish('home')} />;
  }
  const copy = stepCopy[stepId];
  const setupSteps = ONBOARDING_STEPS.length - 1;
  return (
    <Screen scroll layout="standard" scrollRef={scroll} contentStyle={styles.content}
      header={(
        <View style={[styles.top, { paddingHorizontal: gutter }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="上一步" onPress={() => moveTo(step - 1)}
            style={styles.back}>
            <ArrowLeft color={colors.textPrimary} size={20} />
          </Pressable>
          <StepIndicator current={step - 1} total={setupSteps} />
        </View>
      )}
      footer={stepId === 'create-plan' ? undefined : (
        <View style={[styles.footer, { paddingHorizontal: gutter, borderTopColor: colors.divider }]}>
          {stepId === 'body' || stepId === 'frequency' ? (
            <ActionButton onPress={skipOptional}>跳过此步</ActionButton>
          ) : null}
          <ActionButton style={styles.next} tone="primary" onPress={next}>下一步</ActionButton>
        </View>
      )}
    >
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>{copy.title}</Text>
        {'description' in copy && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{copy.description}</Text>}
      </View>
      {stepId === 'goal' ? <View style={styles.choices}>
        {goals.map((value) => <Chip key={value} label={goalLabels[value]} selected={data.goal === value}
          onPress={() => setData((current) => ({ ...current, goal: value }))} />)}
      </View> : null}
      {stepId === 'experience' ? <View style={styles.choices}>
        {experience.map(([value, label]) => <Chip key={value} label={label} selected={data.experience === value}
          onPress={() => setData((current) => ({ ...current, experience: value }))} />)}
      </View> : null}
      {stepId === 'equipment' ? <View style={styles.choices}>
        {equipment.map((value) => <Chip key={value} label={equipmentLabel(value)} selected={data.availableEquipment.includes(value)}
          onPress={() => setData((current) => ({ ...current, availableEquipment: current.availableEquipment.includes(value)
            ? current.availableEquipment.filter((item) => item !== value) : [...current.availableEquipment, value] }))} />)}
      </View> : null}
      {stepId === 'location' ? <View style={styles.choices}>
        {locations.map(([value, label]) => <Chip key={value} label={label} selected={data.location === value}
          onPress={() => setData((current) => ({ ...current, location: value }))} />)}
      </View> : null}
      {stepId === 'body' ? (
        <>
          <View style={styles.heading}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>性别</Text>
            <View style={styles.choices}>
              <Chip label="未设置" selected={!data.gender} onPress={() => setData((current) => {
                const updated = { ...current };
                delete updated.gender;
                return updated;
              })} />
              <Chip label="男" selected={data.gender === 'male'} onPress={() => setData((current) => ({ ...current, gender: 'male' }))} />
              <Chip label="女" selected={data.gender === 'female'} onPress={() => setData((current) => ({ ...current, gender: 'female' }))} />
            </View>
          </View>
          <View style={styles.wheels}>
            <NumericWheelPicker label="年龄" unit="岁" value={data.age} min={10} max={100} initialValue={25}
              onChange={(age) => setData((current) => ({ ...current, age }))} />
            <NumericWheelPicker label="身高" unit="cm" value={data.heightCm} min={100} max={250} initialValue={170}
              onChange={(heightCm) => setData((current) => ({ ...current, heightCm }))} />
            <NumericWheelPicker label="体重" unit="kg" value={data.weightKg} min={20} max={300} step={0.1} initialValue={70}
              onChange={(weightKg) => setData((current) => ({ ...current, weightKg }))} />
          </View>
        </>
      ) : null}
      {stepId === 'frequency' ? <View style={styles.wheels}>
        <NumericWheelPicker label="每轮训练次数" unit="练" value={data.preferredSplitCount} min={3} max={7}
          onChange={(value) => setData((current) => ({ ...current, preferredSplitCount: value as SplitCount }))} />
        <NumericWheelPicker label="每次训练时长" unit="分钟" value={data.preferredSessionDurationMin} min={15} max={120} step={5} initialValue={60}
          onChange={(preferredSessionDurationMin) => setData((current) => ({ ...current, preferredSessionDurationMin }))} />
      </View> : null}
      {stepId === 'create-plan' ? <View style={styles.heading}>
        <ActionButton icon={Play} tone="primary" onPress={() => finish('free')}>开始自由训练</ActionButton>
        <SurfaceGroup>
          <SimpleMenuRow icon={LayoutTemplate} label="挑选模板" onPress={() => finish('templates')} />
          <SimpleMenuRow icon={Plus} label="手动建计划" onPress={() => finish('manual')} />
          <SimpleMenuRow icon={Sparkles} label="AI 辅助方案" onPress={() => finish('ai')} />
          <SimpleMenuRow icon={Check} label="完成设置" onPress={() => finish('home')} last />
        </SurfaceGroup>
      </View> : null}
      {error ? <PlanFeedback error message={error} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', minHeight: touchTargets.android, flexDirection: 'row',
    alignItems: 'center', gap: spacing.md, paddingTop: spacing.lg },
  back: { width: touchTargets.android, height: touchTargets.android, alignItems: 'flex-start', justifyContent: 'center' },
  content: { gap: spacing.lg },
  title: { ...typography.title, fontWeight: '800' },
  heading: { gap: spacing.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  wheels: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  footer: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row', paddingVertical: spacing.sm, gap: spacing.sm },
  next: { flex: 1, minWidth: 0 },
});
