import { useRouter } from 'expo-router';
import { Bell, Bot, Bookmark, ChevronRight, Cloud, Database, Scale, ShieldCheck, SlidersHorizontal, Stethoscope, Trophy } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MenuRow } from '@/components/shared/MenuRow';
import { Screen } from '@/components/Screen';
import { calculateBMI, formatBMI, latestWeight } from '@/services/body-weight-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { goalLabels } from '@/utils/labels';

export default function ProfileScreen() {
  const router = useRouter();
  const profile = useUserStore((state) => state.profile);
  const favorites = useUserStore((state) => state.favorites);
  const compareIds = useUserStore((state) => state.compareIds);
  const bodyWeightRecords = useUserStore((state) => state.bodyWeightRecords);

  const weightLatest = latestWeight(bodyWeightRecords);
  const bmi = calculateBMI(weightLatest?.weightKg ?? 0, profile.heightCm);
  const locationLabel = profile.location === 'home' ? '居家' : profile.location === 'gym' ? '健身房' : '户外';

  return (
    <Screen scroll contentStyle={styles.content}>
      <Text style={styles.eyebrow}>PROFILE</Text>
      <Text style={styles.title}>我的</Text>

      {/* 个人训练档案摘要 */}
      <View style={styles.profileCard}>
        <View style={styles.avatar}><Text style={styles.avatarText}>练</Text></View>
        <View style={styles.profileCopy}>
          <Text style={styles.profileName}>{goalLabels[profile.goal]}</Text>
          <Text style={styles.profileMeta}>{locationLabel} · 每轮 {profile.preferredSplitCount} 练</Text>
        </View>
        <ShieldCheck color={colors.cyan} size={22} />
      </View>

      {/* 身体数据摘要 */}
      <View style={styles.bodySummary}>
        <View style={styles.bodyStat}>
          <Text style={styles.bodyStatValue}>{profile.heightCm ? `${profile.heightCm} cm` : '--'}</Text>
          <Text style={styles.bodyStatLabel}>身高</Text>
        </View>
        <View style={styles.bodyStat}>
          <Text style={styles.bodyStatValue}>{weightLatest ? `${weightLatest.weightKg} kg` : '--'}</Text>
          <Text style={styles.bodyStatLabel}>体重</Text>
        </View>
        <View style={styles.bodyStat}>
          <Text style={styles.bodyStatValue}>{formatBMI(bmi)}</Text>
          <Text style={styles.bodyStatLabel}>BMI</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => router.push('/body-data')} style={styles.bodyButton}>
          <Text style={styles.bodyButtonText}>{weightLatest ? '记录身体数据' : '补充身体数据'}</Text>
        </Pressable>
      </View>

      {/* 收藏主入口 */}
      <Pressable accessibilityRole="button" onPress={() => router.push('/favorites')} style={styles.favCard}>
        <View style={styles.favIcon}><Bookmark color={colors.signal} size={22} /></View>
        <View style={styles.favCopy}>
          <Text style={styles.favLabel}>我的收藏</Text>
          <Text style={styles.favMeta}>{favorites.length} 个已收藏动作</Text>
        </View>
        <ChevronRight color={colors.textDim} size={20} />
      </Pressable>

      {/* 快捷入口 */}
      <View style={styles.quickGrid}>
        <Pressable accessibilityRole="button" onPress={() => router.push('/personalization')} style={styles.quickCard}>
          <SlidersHorizontal color={colors.signal} size={20} />
          <Text style={styles.quickLabel}>个性化</Text>
          <Text style={styles.quickMeta}>目标 · 器械 · 偏好</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/body-data')} style={styles.quickCard}>
          <Scale color={colors.signal} size={20} />
          <Text style={styles.quickLabel}>身体数据</Text>
          <Text style={styles.quickMeta}>体重 · BMI · 趋势</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/settings/achievements')} style={styles.quickCard}>
          <Trophy color={colors.signal} size={20} />
          <Text style={styles.quickLabel}>训练成就</Text>
          <Text style={styles.quickMeta}>里程碑 · 正向激励</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/compare')} style={styles.quickCard}>
          <Scale color={colors.signal} size={20} />
          <Text style={styles.quickLabel}>动作比较</Text>
          <Text style={styles.quickMeta}>{compareIds.length ? `${compareIds.length} 个已选择` : '可比较 2–3 个'}</Text>
        </Pressable>
      </View>

      {/* 训练设置 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>训练设置</Text>
        <View style={styles.links}>
          <MenuRow icon={Bell} label="训练提醒" meta="Android · 每日定时提醒" onPress={() => router.push('/settings/reminders')} />
          <MenuRow icon={Bot} label="AI 设置" meta="DeepSeek · API Key · 隐私同意" onPress={() => router.push('/settings/ai')} />
        </View>
      </View>

      {/* 数据与服务 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>数据与服务</Text>
        <View style={styles.links}>
          <MenuRow icon={Cloud} label="远程同步" meta="WebDAV · 手动上传/下载" onPress={() => router.push('/settings/sync')} />
          <MenuRow icon={Database} label="数据备份" meta="导入导出 · 本地 JSON" onPress={() => router.push('/settings/backup')} />
        </View>
      </View>

      {/* 关于 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>关于</Text>
        <View style={styles.links}>
          <MenuRow icon={ShieldCheck} label="数据来源与版权" meta="MIT 数据 · 媒体单独授权" onPress={() => router.push('/settings/license')} />
          <MenuRow icon={Stethoscope} label="健康与安全说明" meta="不替代医疗诊断" onPress={() => router.push('/settings/health-safety')} />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, marginTop: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  avatar: { width: 52, height: 52, borderRadius: 17, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...typography.title, color: colors.ink, fontSize: 19 },
  profileCopy: { flex: 1 },
  profileName: { ...typography.title, color: colors.text, fontSize: 17 },
  profileMeta: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 4 },
  bodySummary: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md, padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  bodyStat: { alignItems: 'center' },
  bodyStatValue: { ...typography.data, color: colors.text, fontSize: 16 },
  bodyStatLabel: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  bodyButton: { marginLeft: 'auto', height: 36, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  bodyButtonText: { ...typography.label, color: colors.ink, fontSize: 12 },
  favCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.lg, padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  favIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center' },
  favCopy: { flex: 1 },
  favLabel: { ...typography.title, color: colors.text, fontSize: 16 },
  favMeta: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: 3 },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.lg },
  quickCard: { flexBasis: '48%', flexGrow: 1, padding: spacing.lg, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  quickLabel: { ...typography.label, color: colors.text, fontSize: 14, marginTop: spacing.sm },
  quickMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  section: { marginTop: spacing.xxl },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 18, marginBottom: spacing.md },
  links: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
});
