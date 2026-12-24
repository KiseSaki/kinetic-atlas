import { useRouter } from 'expo-router';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { NumericWheelPicker } from '@/components/NumericWheelPicker';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { TrainingGoal } from '@/types/exercise';
import type { ExperienceLevel } from '@/types/profile';
import { equipmentLabel, goalLabels } from '@/utils/labels';

const { iconSizes, spacing, touchTargets, typography } = appearanceTokens;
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
  const { theme: { colors } } = useAppearance();
  const [advanced, setAdvanced] = useState(false);
  const profile = useUserStore((state) => state.profile);
  const updateProfile = useUserStore((state) => state.updateProfile);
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
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title="训练偏好" description="偏好会影响动作推荐和训练方案。" style={styles.heading}
        onBack={() => router.canGoBack() ? router.back() : router.replace('/profile')} />
      <SettingSection title="训练目标">
        <View accessibilityRole="radiogroup" accessibilityLabel="训练目标" style={styles.chips}>
          {goals.map((goal) => <Chip key={goal} selectionRole="radio" label={goalLabels[goal]} onPress={() => updateProfile({ goal })} selected={profile.goal === goal} />)}
        </View>
      </SettingSection>

      <SettingSection title="训练经验">
        <View accessibilityRole="radiogroup" accessibilityLabel="训练经验" style={styles.chips}>
          {experiences.map((item) => <Chip key={item.value} selectionRole="radio" label={item.label} onPress={() => updateProfile({ experience: item.value })} selected={profile.experience === item.value} />)}
        </View>
      </SettingSection>

      <SettingSection title="训练地点">
        <View accessibilityRole="radiogroup" accessibilityLabel="训练地点" style={styles.chips}>
          {(['home', 'gym', 'outdoor'] as const).map((location) => <Chip key={location} selectionRole="radio" label={location === 'home' ? '居家' : location === 'gym' ? '健身房' : '户外'} onPress={() => updateProfile({ location })} selected={profile.location === location} />)}
        </View>
      </SettingSection>

      <SettingSection title="可用器械" description="推荐只使用这里选中的器械与徒手动作">
        <View style={styles.chips}>{equipment.map((item) => <Chip key={item} label={equipmentLabel(item)} onPress={() => toggleEquipment(item)} selected={profile.availableEquipment.includes(item)} />)}</View>
      </SettingSection>

      <SettingSection title="训练轮次偏好" description="每轮训练次数与每练可用时间供方案预览参考">
        <View style={styles.bodyDataRow}>
          <NumericWheelPicker label="每轮训练次数" unit="练" value={profile.preferredSplitCount} min={3} max={7} onChange={(value) => updateProfile({ preferredSplitCount: value as 3 | 4 | 5 | 6 | 7 })} />
          <NumericWheelPicker label="训练时长" unit="分钟" value={profile.preferredSessionDurationMin} min={15} max={120} step={5} initialValue={60} onChange={(value) => updateProfile({ preferredSessionDurationMin: value })} />
        </View>
      </SettingSection>
      <SurfaceGroup>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }} aria-expanded={advanced}
          onPress={() => setAdvanced(!advanced)} style={({ pressed }) => [styles.disclosure, pressed && { backgroundColor: colors.surfaceInset }]}>
          <View style={styles.disclosureCopy}>
            <Text style={[typography.section, { color: colors.textPrimary }]}>更多训练偏好</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>偏好部位、排除器械和回避动作模式</Text>
          </View>
          {advanced ? <ChevronUp color={colors.actionPrimary} size={iconSizes.navigation} accessible={false} />
            : <ChevronDown color={colors.actionPrimary} size={iconSizes.navigation} accessible={false} />}
        </Pressable>
        {advanced ? <View style={styles.advancedOptions}>
          <SettingSection title="偏好部位" description="优先推荐符合部位偏好的动作。" nested>
            <View style={styles.chips}>{bodyParts.map((item) => <Chip key={item.value} label={item.label} onPress={() => toggleListValue('preferredBodyParts', item.value)} selected={profile.preferredBodyParts.includes(item.value)} />)}</View>
          </SettingSection>
          <SettingSection title="排除器械" description="被排除的器械不会进入个性化推荐。" nested>
            <View style={styles.chips}>{equipment.filter((item) => item !== 'body weight').map((item) => <Chip key={item} label={equipmentLabel(item)} onPress={() => toggleListValue('excludedEquipment', item)} selected={profile.excludedEquipment.includes(item)} />)}</View>
          </SettingSection>
          <SettingSection title="回避动作模式" description="用于筛选推荐。如有疼痛或伤病，请咨询专业人员。" nested>
            <View style={styles.chips}>{movementPatterns.map((item) => <Chip key={item} label={item} onPress={() => toggleListValue('avoidedPatterns', item)} selected={profile.avoidedPatterns.includes(item)} />)}</View>
          </SettingSection>
        </View> : null}
      </SurfaceGroup>
    </Screen>
  );
}

function SettingSection({ title, description, children, nested }: { title: string; description?: string; children: ReactNode; nested?: boolean }) {
  const { theme: { colors } } = useAppearance();
  const Container = nested ? View : SurfaceGroup;
  return (
    <Container style={nested ? styles.nestedSection : styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
      {description ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{description}</Text> : null}
      {children}
    </Container>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  heading: { marginBottom: 0 },
  section: { gap: spacing.sm, padding: spacing.lg },
  nestedSection: { gap: spacing.sm },
  disclosure: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: touchTargets.android, padding: spacing.lg },
  disclosureCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  advancedOptions: { gap: spacing.lg, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  bodyDataRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
