import { useRouter } from 'expo-router';
import { ChevronRight, CircleHelp, Database, MapPin, Scale, Settings2, ShieldCheck } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { goalLabels } from '@/utils/labels';

export default function ProfileScreen() {
  const router = useRouter();
  const profile = useUserStore((state) => state.profile);
  const compareIds = useUserStore((state) => state.compareIds);

  return (
    <Screen scroll contentStyle={styles.content}>
      <Text style={styles.eyebrow}>TRAINING CENTER</Text>
      <Text style={styles.title}>训练中心</Text>
      <Text style={styles.intro}>创建循环计划、开始打卡，并查看你的周期进度与训练记录。</Text>

      <View style={styles.profileCard}>
        <View style={styles.avatar}><Text style={styles.avatarText}>练</Text></View>
        <View style={styles.profileCopy}><Text style={styles.profileName}>{goalLabels[profile.goal]}</Text><Text style={styles.profileMeta}>{profile.weeklyFrequency} 次 / 周 · {profile.location === 'home' ? '居家' : profile.location === 'gym' ? '健身房' : '户外'}</Text></View>
        <ShieldCheck color={colors.cyan} size={22} />
      </View>

      <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>还没有循环训练计划</Text>
        <Text style={styles.emptyBody}>创建一份三至七分化的计划后，首页会引导你按周期依次完成打卡，并在日历中留下训练记录。</Text>
        <Pressable accessibilityRole="button" onPress={() => router.push('/plans')} style={styles.primaryButton}><Text style={styles.primaryButtonText}>去创建计划</Text></Pressable>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>训练数据</Text>
        <View style={styles.links}>
          <MenuRow icon={Scale} label="动作比较" meta={compareIds.length ? `${compareIds.length} 个已选择` : '可比较 2–3 个动作'} onPress={() => router.push('/compare')} />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>设置</Text>
        <View style={styles.links}>
          <MenuRow icon={Settings2} label="个性化" meta="目标 · 器械 · 偏好部位" onPress={() => router.push('/personalization')} />
          <MenuRow icon={Database} label="数据来源与版权" meta="MIT 数据 · 媒体单独授权" onPress={() => router.push('/settings/license')} />
          <MenuRow icon={MapPin} label="媒体服务" meta="默认 localhost:4173" />
          <MenuRow icon={CircleHelp} label="健康与安全说明" meta="不替代医疗诊断" />
        </View>
      </View>
    </Screen>
  );
}

function MenuRow({ icon: Icon, label, meta, onPress }: { icon: typeof Scale; label: string; meta: string; onPress?: () => void }) {
  return <Pressable disabled={!onPress} onPress={onPress} style={styles.menuRow}><View style={styles.menuIcon}><Icon color={colors.signal} size={18} /></View><View style={styles.menuCopy}><Text style={styles.menuLabel}>{label}</Text><Text style={styles.menuMeta}>{meta}</Text></View>{onPress ? <ChevronRight color={colors.textDim} size={18} /> : null}</Pressable>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, marginTop: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  avatar: { width: 52, height: 52, borderRadius: 17, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...typography.title, color: colors.ink, fontSize: 19 },
  profileCopy: { flex: 1 },
  profileName: { ...typography.title, color: colors.text, fontSize: 17 },
  profileMeta: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 4 },
  emptyCard: { marginTop: spacing.lg, padding: spacing.xl, borderRadius: radii.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center' },
  emptyTitle: { ...typography.title, color: colors.text, fontSize: 18, textAlign: 'center' },
  emptyBody: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: spacing.sm, maxWidth: 360 },
  primaryButton: { marginTop: spacing.lg, height: 42, paddingHorizontal: spacing.xl, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { ...typography.label, color: colors.ink, fontSize: 13 },
  section: { marginTop: spacing.xxl },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 18, marginBottom: spacing.md },
  links: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
  menuRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  menuIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  menuCopy: { flex: 1 },
  menuLabel: { ...typography.label, color: colors.text, fontSize: 14 },
  menuMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
