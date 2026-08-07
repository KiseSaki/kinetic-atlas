import { useRouter } from 'expo-router';
import { Minus, Plus, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { Screen } from '@/components/Screen';
import { StepIndicator } from '@/components/onboarding/StepIndicator';
import {
  getOnboardingDefaults,
  onboardingStateToProfilePatch,
  ONBOARDING_STEPS,
  type OnboardingState,
} from '@/services/onboarding-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { TrainingGoal } from '@/types/exercise';
import type { ExperienceLevel } from '@/types/profile';
import { equipmentLabel, goalLabels } from '@/utils/labels';

const GOALS: TrainingGoal[] = [
  'hypertrophy', 'strength', 'beginner', 'home', 'bodyweight',
  'dumbbell', 'gym', 'isolation', 'low-stability', 'unilateral', 'progression',
];
const EQUIPMENT = ['body weight', 'dumbbell', 'barbell', 'cable', 'leverage machine', 'band', 'kettlebell'];
const EXPERIENCES: { value: ExperienceLevel; label: string }[] = [
  { value: 'beginner', label: '新手' },
  { value: 'intermediate', label: '有经验' },
  { value: 'advanced', label: '高阶' },
];
const LOCATIONS: { value: 'home' | 'gym' | 'outdoor'; label: string }[] = [
  { value: 'home', label: '居家' },
  { value: 'gym', label: '健身房' },
  { value: 'outdoor', label: '户外' },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const updateProfile = useUserStore((state) => state.updateProfile);
  const addBodyWeight = useUserStore((state) => state.addBodyWeight);
  const completeOnboarding = useUserStore((state) => state.completeOnboarding);

  const [step, setStep] = useState(0);
  const [data, setData] = useState<OnboardingState>(() => getOnboardingDefaults());
  const [ageText, setAgeText] = useState('');
  const [heightText, setHeightText] = useState('');
  const [weightText, setWeightText] = useState('');

  const totalSteps = ONBOARDING_STEPS.length;
  const currentStepId = ONBOARDING_STEPS[step]!;

  /** 保存收集的数据并完成引导，可指定跳转目标 */
  const finish = (redirect?: '/plans/create') => {
    updateProfile(onboardingStateToProfilePatch(data));
    if (data.weightKg !== undefined && data.weightKg > 0) {
      addBodyWeight(data.weightKg, 'onboarding');
    }
    completeOnboarding();
    router.replace(redirect ?? '/(tabs)');
  };

  /** 跳过全部，不写入任何数据 */
  const skipAll = () => {
    completeOnboarding();
    router.replace('/(tabs)');
  };

  /** 进入下一步；身体数据步骤需要先解析文本输入 */
  const handleNext = () => {
    if (currentStepId === 'body') {
      const next: OnboardingState = { ...data };
      const age = parseInt(ageText, 10);
      if (!Number.isNaN(age) && age >= 10 && age <= 100) next.age = age;
      const height = parseFloat(heightText);
      if (!Number.isNaN(height) && height >= 100 && height <= 250) next.heightCm = height;
      const weight = parseFloat(weightText);
      if (!Number.isNaN(weight) && weight >= 20 && weight <= 300) next.weightKg = weight;
      setData(next);
    }
    if (step < totalSteps - 1) {
      setStep(step + 1);
    } else {
      finish();
    }
  };

  /** 跳过当前步骤（保持默认值），直接进入下一步 */
  const handleSkip = () => {
    if (step < totalSteps - 1) {
      setStep(step + 1);
    }
  };

  return (
    <Screen>
      <View style={styles.header}>
        <StepIndicator current={step} total={totalSteps} />
        <Text style={styles.stepCount}>{step + 1} / {totalSteps}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {currentStepId === 'welcome' && <WelcomeStep />}
        {currentStepId === 'goal' && (
          <GoalStep selected={data.goal} onSelect={(goal) => setData({ ...data, goal })} />
        )}
        {currentStepId === 'experience' && (
          <ExperienceStep selected={data.experience} onSelect={(experience) => setData({ ...data, experience })} />
        )}
        {currentStepId === 'equipment' && (
          <EquipmentStep selected={data.availableEquipment} onToggle={toggleEquipment(data, setData)} />
        )}
        {currentStepId === 'location' && (
          <LocationStep selected={data.location} onSelect={(location) => setData({ ...data, location })} />
        )}
        {currentStepId === 'body' && (
          <BodyStep
            gender={data.gender}
            onGenderSelect={(gender) => setData({ ...data, gender })}
            ageText={ageText}
            heightText={heightText}
            weightText={weightText}
            onAgeChange={setAgeText}
            onHeightChange={setHeightText}
            onWeightChange={setWeightText}
          />
        )}
        {currentStepId === 'frequency' && (
          <FrequencyStep
            days={data.availableDaysPerWeek}
            duration={data.preferredSessionDurationMin}
            onDaysChange={(v) => setData({ ...data, availableDaysPerWeek: v })}
            onDurationChange={(v) => setData({ ...data, preferredSessionDurationMin: v })}
          />
        )}
        {currentStepId === 'create-plan' && (
          <CreatePlanStep onManualCreate={() => finish('/plans/create')} onSkip={() => finish()} />
        )}
      </ScrollView>

      {currentStepId !== 'create-plan' && (
        <View style={styles.nav}>
          {currentStepId === 'welcome' ? (
            <Pressable accessibilityRole="button" onPress={skipAll} style={styles.skipButton}>
              <Text style={styles.skipText}>跳过全部</Text>
            </Pressable>
          ) : (
            <Pressable accessibilityRole="button" onPress={handleSkip} style={styles.skipButton}>
              <Text style={styles.skipText}>跳过</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" onPress={handleNext} style={styles.nextButton}>
            <Text style={styles.nextText}>{currentStepId === 'welcome' ? '开始设置' : '下一步'}</Text>
          </Pressable>
        </View>
      )}
    </Screen>
  );
}

/** 切换器械多选 */
function toggleEquipment(
  data: OnboardingState,
  setData: (state: OnboardingState) => void,
): (value: string) => void {
  return (value: string) => {
    const current = data.availableEquipment;
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
    setData({ ...data, availableEquipment: next });
  };
}

function StepHeader({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return (
    <View style={styles.stepHeader}>
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.description}>{description}</Text>
    </View>
  );
}

function WelcomeStep() {
  return (
    <View style={styles.welcome}>
      <Text style={styles.welcomeEyebrow}>KINETIC ATLAS</Text>
      <Text style={styles.welcomeTitle}>欢迎使用</Text>
      <Text style={styles.welcomeBody}>
        这是一款循环训练计划管理工具，帮助你科学安排训练单元、记录打卡进度并追踪体重变化。{'\n\n'}
        接下来花 1 分钟设置你的训练偏好和身体数据，也可以随时跳过。
      </Text>
    </View>
  );
}

function GoalStep({ selected, onSelect }: { selected: TrainingGoal; onSelect: (goal: TrainingGoal) => void }) {
  return (
    <View>
      <StepHeader eyebrow="STEP 02" title="训练目标" description="选择你的主要训练目标，影响推荐权重" />
      <View style={styles.chips}>
        {GOALS.map((goal) => (
          <Chip key={goal} label={goalLabels[goal]} selected={selected === goal} onPress={() => onSelect(goal)} />
        ))}
      </View>
    </View>
  );
}

function ExperienceStep({ selected, onSelect }: { selected: ExperienceLevel; onSelect: (v: ExperienceLevel) => void }) {
  return (
    <View>
      <StepHeader eyebrow="STEP 03" title="训练经验" description="你的训练经验水平" />
      <View style={styles.chips}>
        {EXPERIENCES.map((item) => (
          <Chip key={item.value} label={item.label} selected={selected === item.value} onPress={() => onSelect(item.value)} tone="cyan" />
        ))}
      </View>
    </View>
  );
}

function EquipmentStep({ selected, onToggle }: { selected: string[]; onToggle: (value: string) => void }) {
  return (
    <View>
      <StepHeader eyebrow="STEP 04" title="可用器械" description="选择你目前可以使用的器械，可多选" />
      <View style={styles.chips}>
        {EQUIPMENT.map((item) => (
          <Chip key={item} label={equipmentLabel(item)} selected={selected.includes(item)} onPress={() => onToggle(item)} />
        ))}
      </View>
    </View>
  );
}

function LocationStep({ selected, onSelect }: { selected: 'home' | 'gym' | 'outdoor'; onSelect: (v: 'home' | 'gym' | 'outdoor') => void }) {
  return (
    <View>
      <StepHeader eyebrow="STEP 05" title="训练地点" description="你通常在哪里训练" />
      <View style={styles.chips}>
        {LOCATIONS.map((item) => (
          <Chip key={item.value} label={item.label} selected={selected === item.value} onPress={() => onSelect(item.value)} />
        ))}
      </View>
    </View>
  );
}

function BodyStep({
  gender,
  onGenderSelect,
  ageText,
  heightText,
  weightText,
  onAgeChange,
  onHeightChange,
  onWeightChange,
}: {
  gender: 'male' | 'female' | undefined;
  onGenderSelect: (v: 'male' | 'female') => void;
  ageText: string;
  heightText: string;
  weightText: string;
  onAgeChange: (v: string) => void;
  onHeightChange: (v: string) => void;
  onWeightChange: (v: string) => void;
}) {
  return (
    <View>
      <StepHeader eyebrow="STEP 06" title="身体数据" description="性别和年龄供 AI 计划生成参考，身高用于计算 BMI，体重可记录趋势" />
      <Text style={styles.fieldLabel}>性别</Text>
      <View style={styles.chips}>
        <Chip label="男" selected={gender === 'male'} onPress={() => onGenderSelect('male')} />
        <Chip label="女" selected={gender === 'female'} onPress={() => onGenderSelect('female')} tone="cyan" />
      </View>
      <Text style={styles.fieldLabel}>年龄</Text>
      <TextInput
        accessibilityLabel="年龄"
        keyboardType="numeric"
        maxLength={3}
        onChangeText={onAgeChange}
        placeholder="例如 25"
        placeholderTextColor={colors.textDim}
        style={styles.input}
        value={ageText}
      />
      <Text style={styles.fieldLabel}>身高（cm）</Text>
      <TextInput
        accessibilityLabel="身高"
        keyboardType="numeric"
        maxLength={6}
        onChangeText={onHeightChange}
        placeholder="例如 175"
        placeholderTextColor={colors.textDim}
        style={styles.input}
        value={heightText}
      />
      <Text style={styles.fieldLabel}>体重（kg）</Text>
      <TextInput
        accessibilityLabel="体重"
        keyboardType="numeric"
        maxLength={6}
        onChangeText={onWeightChange}
        placeholder="例如 70"
        placeholderTextColor={colors.textDim}
        style={styles.input}
        value={weightText}
      />
    </View>
  );
}

function FrequencyStep({
  days,
  duration,
  onDaysChange,
  onDurationChange,
}: {
  days: number | undefined;
  duration: number | undefined;
  onDaysChange: (v: number) => void;
  onDurationChange: (v: number) => void;
}) {
  return (
    <View>
      <StepHeader eyebrow="STEP 07" title="训练频率偏好" description="每周可练天数和每次训练时长，用于 AI 计划生成时控制动作数量" />
      <Stepper
        label="每周可练天数"
        unit="天"
        value={days ?? 3}
        min={1}
        max={7}
        onChange={onDaysChange}
      />
      <Stepper
        label="每次训练时长"
        unit="分钟"
        value={duration ?? 60}
        min={15}
        max={120}
        step={5}
        onChange={onDurationChange}
      />
    </View>
  );
}

function CreatePlanStep({
  onManualCreate,
  onSkip,
}: {
  onManualCreate: () => void;
  onSkip: () => void;
}) {
  return (
    <View>
      <StepHeader eyebrow="STEP 08" title="创建计划" description="现在创建你的第一个训练计划，或稍后再创建" />
      <Pressable accessibilityRole="button" onPress={onManualCreate} style={styles.planButton}>
        <Text style={styles.planButtonTitle}>手动创建</Text>
        <Text style={styles.planButtonDesc}>自行选择分化数、训练单元和动作</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled style={styles.planButtonDisabled}>
        <View style={styles.planButtonHeader}>
          <Sparkles color={colors.textDim} size={16} />
          <Text style={styles.planButtonTitleDisabled}>AI 智能生成</Text>
        </View>
        <Text style={styles.planButtonDescDisabled}>即将上线</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onSkip} style={styles.planButtonSecondary}>
        <Text style={styles.planButtonSecondaryText}>稍后再说</Text>
      </Pressable>
    </View>
  );
}

function Stepper({
  label,
  unit,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  const adjust = (delta: number) => {
    const next = Math.min(max, Math.max(min, value + delta * step));
    onChange(next);
  };
  return (
    <View style={styles.stepperField}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperRow}>
        <Pressable accessibilityLabel={`减少${label}`} onPress={() => adjust(-1)} style={styles.stepperButton}>
          <Minus color={colors.text} size={15} />
        </Pressable>
        <View style={styles.stepperValue}>
          <Text style={styles.stepperNumber}>{value}</Text>
          <Text style={styles.stepperUnit}>{unit}</Text>
        </View>
        <Pressable accessibilityLabel={`增加${label}`} onPress={() => adjust(1)} style={styles.stepperButton}>
          <Plus color={colors.text} size={15} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  stepCount: { ...typography.label, color: colors.textMuted, fontSize: 11 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
  nav: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, paddingTop: spacing.sm },
  skipButton: { flex: 1, height: 50, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  skipText: { ...typography.label, color: colors.textMuted, fontSize: 14 },
  nextButton: { flex: 2, height: 50, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  nextText: { ...typography.label, color: colors.ink, fontSize: 14 },
  stepHeader: { marginBottom: spacing.xl },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 28, marginTop: 4 },
  description: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  fieldLabel: { ...typography.label, color: colors.textMuted, fontSize: 12, marginTop: spacing.lg, marginBottom: spacing.xs },
  input: { height: 50, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, paddingHorizontal: spacing.lg, fontSize: 15 },
  stepperField: { marginTop: spacing.lg },
  stepperLabel: { ...typography.body, color: colors.textDim, fontSize: 12, marginBottom: spacing.xs },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepperButton: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { flex: 1, alignItems: 'center' },
  stepperNumber: { ...typography.data, color: colors.signal, fontSize: 22 },
  stepperUnit: { ...typography.label, color: colors.textMuted, fontSize: 10, marginTop: 2 },
  welcome: { flex: 1, justifyContent: 'center', paddingVertical: spacing.huge },
  welcomeEyebrow: { ...typography.data, color: colors.signal, fontSize: 11, letterSpacing: 2 },
  welcomeTitle: { ...typography.display, color: colors.text, fontSize: 34, marginTop: spacing.sm },
  welcomeBody: { ...typography.body, color: colors.textMuted, fontSize: 14, lineHeight: 24, marginTop: spacing.lg },
  planButton: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.signal, backgroundColor: colors.signalSoft, padding: spacing.lg, marginTop: spacing.md },
  planButtonTitle: { ...typography.label, color: colors.signal, fontSize: 15 },
  planButtonDesc: { ...typography.body, color: colors.textMuted, fontSize: 12, marginTop: spacing.xs },
  planButtonDisabled: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg, marginTop: spacing.md, opacity: 0.6 },
  planButtonHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  planButtonTitleDisabled: { ...typography.label, color: colors.textDim, fontSize: 15 },
  planButtonDescDisabled: { ...typography.body, color: colors.textDim, fontSize: 12, marginTop: spacing.xs },
  planButtonSecondary: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: 'transparent', padding: spacing.lg, marginTop: spacing.md, alignItems: 'center' },
  planButtonSecondaryText: { ...typography.label, color: colors.textMuted, fontSize: 14 },
});
