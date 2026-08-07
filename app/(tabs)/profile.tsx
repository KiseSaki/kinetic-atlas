import { useRouter } from 'expo-router';
import { ChevronRight, CircleHelp, Database, MapPin, Minus, Plus, Scale, ShieldCheck } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReactNode } from 'react';
import { Chip } from '@/components/Chip';
import { Screen } from '@/components/Screen';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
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

export default function ProfileScreen() {
  const router = useRouter();
  const profile = useUserStore((state) => state.profile);
  const updateProfile = useUserStore((state) => state.updateProfile);
  const compareIds = useUserStore((state) => state.compareIds);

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
      <Text style={styles.eyebrow}>YOUR TRAINING LENS</Text>
      <Text style={styles.title}>我的训练偏好</Text>
      <Text style={styles.intro}>这些设置只影响本地推荐与排序，不会进行医学诊断。</Text>

      <View style={styles.profileCard}>
        <View style={styles.avatar}><Text style={styles.avatarText}>练</Text></View>
        <View style={styles.profileCopy}><Text style={styles.profileName}>{goalLabels[profile.goal]}</Text><Text style={styles.profileMeta}>{profile.weeklyFrequency} 次 / 周 · {profile.location === 'home' ? '居家' : profile.location === 'gym' ? '健身房' : '户外'}</Text></View>
        <ShieldCheck color={colors.cyan} size={22} />
      </View>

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

      <SettingSection title="可用器械" description="首页推荐只使用这里选中的器械与徒手动作">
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

      <View style={styles.links}>
        <MenuRow icon={Scale} label="动作比较" meta={compareIds.length ? `${compareIds.length} 个已选择` : '可比较 2–3 个动作'} onPress={() => router.push('/compare')} />
        <MenuRow icon={Database} label="数据来源与版权" meta="MIT 数据 · 媒体单独授权" onPress={() => router.push('/settings/license')} />
        <MenuRow icon={MapPin} label="媒体服务" meta="默认 localhost:4173" />
        <MenuRow icon={CircleHelp} label="健康与安全说明" meta="不替代医疗诊断" />
      </View>
    </Screen>
  );
}

function SettingSection({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.sectionDescription}>{description}</Text><View style={styles.sectionBody}>{children}</View></View>;
}

function MenuRow({ icon: Icon, label, meta, onPress }: { icon: typeof Scale; label: string; meta: string; onPress?: () => void }) {
  return <Pressable disabled={!onPress} onPress={onPress} style={styles.menuRow}><View style={styles.menuIcon}><Icon color={colors.signal} size={18} /></View><View style={styles.menuCopy}><Text style={styles.menuLabel}>{label}</Text><Text style={styles.menuMeta}>{meta}</Text></View>{onPress ? <ChevronRight color={colors.textDim} size={18} /> : null}</Pressable>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, marginTop: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  avatar: { width: 52, height: 52, borderRadius: 17, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...typography.title, color: colors.ink, fontSize: 19 },
  profileCopy: { flex: 1 },
  profileName: { ...typography.title, color: colors.text, fontSize: 17 },
  profileMeta: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 4 },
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
  links: { marginTop: spacing.xxl, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
  menuRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  menuIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  menuCopy: { flex: 1 },
  menuLabel: { ...typography.label, color: colors.text, fontSize: 14 },
  menuMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
