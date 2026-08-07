import { useRouter } from 'expo-router';
import { ArrowLeft, Minus, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReactNode } from 'react';
import { Chip } from '@/components/Chip';
import { Screen } from '@/components/Screen';
import { calculateBMI, formatBMI, latestWeight } from '@/services/body-weight-service';
import { useUserStore } from '@/stores/user-store';
import { colors, spacing, typography } from '@/theme/tokens';
import type { TrainingGoal } from '@/types/exercise';
import type { ExperienceLevel } from '@/types/profile';
import { equipmentLabel, goalLabels } from '@/utils/labels';

const goals: TrainingGoal[] = ['hypertrophy', 'strength', 'beginner', 'home', 'bodyweight', 'dumbbell', 'gym', 'isolation', 'low-stability', 'unilateral', 'progression'];
const equipment = ['body weight', 'dumbbell', 'barbell', 'cable', 'leverage machine', 'band', 'kettlebell'];
const bodyParts = [
  { value: 'chest', label: '胸部' }, { value: 'back', label: '背部' }, { value: 'shoulders', label: '肩部' },
  { value: 'upper arms', label: '上臂' }, { value: 'waist', label: '腰腹' }, { value: 'upper legs', label: '大腿' },
  { value: 'lower legs', label: '小腿' },
];
const movementPatterns = ['水平推', '垂直推', '水平拉', '垂直拉', '蹲', '髋铰链', '核心', '旋转', '移动'];
const experiences: { value: ExperienceLevel; label: string }[] = [
  { value: 'beginner', label: '新手' }, { value: 'intermediate', label: '有经验' }, { value: 'advanced', label: '高阶' },
];

export default function PersonalizationScreen() {
  const router = useRouter();
  const profile = useUserStore((state) => state.profile);
  const updateProfile = useUserStore((state) => state.updateProfile);
  const bodyWeightRecords = useUserStore((state) => state.bodyWeightRecords);

  const latest = latestWeight(bodyWeightRecords);
  const bmi = calculateBMI(latest?.weightKg ?? 0, profile.heightCm);

  const toggleEquipment = (value: string) => {
    updateProfile({
      availableEquipment: profile.availableEquipment.includes(value)
        ? profile.availableEquipment.filter((item) => item !== value)
        : [...profile.availableEquipment, value],
      excludedEquipment: profile.excludedEquipment.filter((item) => item !== value),
    });
  };

  const toggleListValue = (field: 'preferredBodyParts' | 'excludedEquipment' | 'avoidedPatterns', value: string) => {
    const values = profile[field];
    const next = values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
    updateProfile({
      [field]: next,
      ...(field === 'excludedEquipment'
        ? { availableEquipment: profile.availableEquipment.filter((item) => item !== value) }
        : {}),
    });
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.back}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>个性化</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>YOUR TRAINING LENS</Text>
      <Text style={styles.title}>我的训练偏好</Text>
      <Text style={styles.intro}>这些设置只影响本地推荐与排序，不会进行医学诊断。</Text>

      <SettingSection title="训练目标" description="推荐权重会随目标变化">
        <View style={styles.chips}>{goals.map((goal) => <Chip key={goal} label={goalLabels[goal]} onPress={() => updateProfile({ goal })} selected={profile.goal === goal} />)}</View>
      </SettingSection>

      <SettingSection title="训练经验" description="影响学习成本和动作稳定性的权重">
        <View style={styles.chips}>{experiences.map((item) => <Chip key={item.value} label={item.label} onPress={() => updateProfile({ experience: item.value })} selected={profile.experience === item.value} tone="cyan" />)}</View>
      </SettingSection>

      <SettingSection title="训练地点" description="用于调整器械可获得性">
        <View style={styles.chips}>
          {(['home', 'gym', 'outdoor'] as const).map((location) => <Chip key={location} label={location === 'home' ? '居家' : location === 'gym' ? '健身房' : '户外'} onPress={() => updateProfile({ location })} selected={profile.location === location} />)}
        </View>
      </SettingSection>

      <SettingSection title="可用器械" description="推荐只使用这里选中的器械与徒手动作">
        <View style={styles.chips}>{equipment.map((item) => <Chip key={item} label={equipmentLabel(item)} onPress={() => toggleEquipment(item)} selected={profile.availableEquipment.includes(item)} />)}</View>
      </SettingSection>

      <SettingSection title="偏好部位" description="命中偏好部位的动作会获得额外推荐权重">
        <View style={styles.chips}>{bodyParts.map((item) => <Chip key={item.value} label={item.label} onPress={() => toggleListValue('preferredBodyParts', item.value)} selected={profile.preferredBodyParts.includes(item.value)} tone="cyan" />)}</View>
      </SettingSection>

      <SettingSection title="排除器械" description="被排除的器械不会进入个性化推荐">
        <View style={styles.chips}>{equipment.filter((item) => item !== 'body weight').map((item) => <Chip key={item} label={equipmentLabel(item)} onPress={() => toggleListValue('excludedEquipment', item)} selected={profile.excludedEquipment.includes(item)} />)}</View>
      </SettingSection>

      <SettingSection title="回避动作模式" description="仅用于筛选推荐，不代表医疗禁忌；疼痛或伤病请咨询专业人员">
        <View style={styles.chips}>{movementPatterns.map((item) => <Chip key={item} label={item} onPress={() => toggleListValue('avoidedPatterns', item)} selected={profile.avoidedPatterns.includes(item)} />)}</View>
      </SettingSection>

      <SettingSection title="每周训练次数" description="用于展示训练频率偏好">
        <View style={styles.counter}>
          <Pressable accessibilityLabel="减少训练次数" onPress={() => updateProfile({ weeklyFrequency: Math.max(1, profile.weeklyFrequency - 1) })} style={styles.counterButton}><Minus color={colors.text} size={18} /></Pressable>
          <View style={styles.counterValue}><Text style={styles.counterNumber}>{profile.weeklyFrequency}</Text><Text style={styles.counterUnit}>次 / 周</Text></View>
          <Pressable accessibilityLabel="增加训练次数" onPress={() => updateProfile({ weeklyFrequency: Math.min(7, profile.weeklyFrequency + 1) })} style={styles.counterButton}><Plus color={colors.text} size={18} /></Pressable>
        </View>
      </SettingSection>

      <SettingSection title="身体数据" description="身高用于计算 BMI，性别和年龄仅供 AI 计划生成参考">
        <View style={styles.chips}>
          <Chip label="男" onPress={() => updateProfile({ gender: 'male' })} selected={profile.gender === 'male'} />
          <Chip label="女" onPress={() => updateProfile({ gender: 'female' })} selected={profile.gender === 'female'} tone="cyan" />
        </View>
        <View style={styles.bodyDataRow}>
          <NumberStepper label="年龄" unit="岁" value={profile.age} min={10} max={100} onChange={(value) => updateProfile({ age: value })} />
          <NumberStepper label="身高" unit="cm" value={profile.heightCm} min={100} max={250} onChange={(value) => updateProfile({ heightCm: value })} />
        </View>
        {latest ? (
          <View style={styles.bmiRow}>
            <Text style={styles.bmiLabel}>最近体重</Text>
            <Text style={styles.bmiValue}>{latest.weightKg} kg</Text>
            <Text style={styles.bmiLabel}>BMI</Text>
            <Text style={[styles.bmiValue, { color: colors.cyan }]}>{formatBMI(bmi)}</Text>
          </View>
        ) : null}
      </SettingSection>

      <SettingSection title="训练频率偏好" description="每周可练天数和每次训练时长，用于 AI 计划生成时控制动作数量">
        <View style={styles.bodyDataRow}>
          <NumberStepper label="可练天数" unit="天/周" value={profile.availableDaysPerWeek} min={1} max={7} onChange={(value) => updateProfile({ availableDaysPerWeek: value })} />
          <NumberStepper label="训练时长" unit="分钟" value={profile.preferredSessionDurationMin} min={15} max={120} step={5} onChange={(value) => updateProfile({ preferredSessionDurationMin: value })} />
        </View>
      </SettingSection>
    </Screen>
  );
}

function SettingSection({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.sectionDescription}>{description}</Text><View style={styles.sectionBody}>{children}</View></View>;
}

function NumberStepper({ label, unit, value, min, max, step = 1, onChange }: { label: string; unit: string; value: number | undefined; min: number; max: number; step?: number; onChange: (value: number) => void }) {
  const stepValue = (delta: number) => {
    const current = value ?? min;
    const next = Math.min(max, Math.max(min, current + delta * step));
    onChange(next);
  };
  return (
    <View style={styles.stepperField}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperRow}>
        <Pressable accessibilityLabel={`减少${label}`} onPress={() => stepValue(-1)} style={styles.stepperButton}><Minus color={colors.text} size={15} /></Pressable>
        <View style={styles.stepperValue}><Text style={styles.stepperNumber}>{value ?? '–'}</Text><Text style={styles.stepperUnit}>{unit}</Text></View>
        <Pressable accessibilityLabel={`增加${label}`} onPress={() => stepValue(1)} style={styles.stepperButton}><Plus color={colors.text} size={15} /></Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm },
  section: { marginTop: spacing.xxl, paddingBottom: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 18 },
  sectionDescription: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: 4 },
  sectionBody: { marginTop: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  counter: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  counterButton: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  counterValue: { minWidth: 90, alignItems: 'center' },
  counterNumber: { ...typography.data, color: colors.signal, fontSize: 26 },
  counterUnit: { ...typography.label, color: colors.textMuted, fontSize: 10 },
  bodyDataRow: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.md },
  stepperField: { flex: 1, gap: spacing.xs },
  stepperLabel: { ...typography.body, color: colors.textDim, fontSize: 10 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepperButton: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { flex: 1, alignItems: 'center' },
  stepperNumber: { ...typography.data, color: colors.signal, fontSize: 20 },
  stepperUnit: { ...typography.label, color: colors.textMuted, fontSize: 9, marginTop: 2 },
  bmiRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, padding: spacing.md, borderRadius: 10, backgroundColor: colors.surfaceMuted },
  bmiLabel: { ...typography.body, color: colors.textDim, fontSize: 10 },
  bmiValue: { ...typography.data, color: colors.signal, fontSize: 14 },
});
