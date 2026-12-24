import { useRouter } from 'expo-router';
import { Bookmark, Columns2, Scale, Settings, SlidersHorizontal, Trophy } from 'lucide-react-native';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { latestWeight } from '@/services/body-weight-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { goalLabels } from '@/utils/labels';

const { iconSizes, radii, spacing, touchTargets, typography } = appearanceTokens;

export default function ProfileScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { colors } = useScreenTheme();
  const { goal, heightCm } = useUserStore((state) => state.profile);
  const favoriteCount = useUserStore((state) => state.favorites.length);
  const compareCount = useUserStore((state) => state.compareIds.length);
  const bodyWeightRecords = useUserStore((state) => state.bodyWeightRecords);
  const logs = useUserStore(selectEffectiveWorkoutLogs);
  const trainingDays = useMemo(() => new Set(logs.map(({ localDate }) => localDate)).size, [logs]);
  const weight = latestWeight(bodyWeightRecords);
  const bodyValue = weight ? `${weight.weightKg.toFixed(1)} kg` : heightCm ? `${heightCm} cm` : undefined;

  return (
    <Screen scroll contentStyle={{ ...styles.content, paddingHorizontal: width <= 344 ? spacing.lg : spacing.page }}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>我的</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="设置"
          onPress={() => router.push('/settings')}
          style={({ pressed }) => [styles.settings, { backgroundColor: pressed ? colors.surfaceInset : colors.surfaceRaised }]}
        >
          <Settings color={colors.actionPrimary} size={iconSizes.navigation} strokeWidth={1.8} accessible={false} />
          <Text style={[styles.settingsLabel, { color: colors.actionPrimary }]}>设置</Text>
        </Pressable>
      </View>

      <View style={[styles.group, { backgroundColor: colors.surfaceRaised }]}>
        <View style={[styles.stats, { borderBottomColor: colors.divider }]}>
          <View accessible accessibilityLabel={`累计打卡 ${logs.length} 场`} style={styles.stat}>
            <Text style={[typography.metric, { color: colors.textPrimary }]}>{logs.length.toLocaleString('zh-CN')}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>累计打卡</Text>
          </View>
          <View accessible accessibilityLabel={`训练天数 ${trainingDays} 天`} style={styles.stat}>
            <Text style={[typography.metric, { color: colors.textPrimary }]}>{trainingDays.toLocaleString('zh-CN')}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>训练天数</Text>
          </View>
        </View>
        <SimpleMenuRow icon={Scale} label={bodyValue ? '身体数据' : '录入身体数据'} value={bodyValue}
          onPress={() => router.push('/body-data')} last />
      </View>

      <View style={[styles.group, { backgroundColor: colors.surfaceRaised }]}>
        <SimpleMenuRow icon={Bookmark} label="我的收藏" value={favoriteCount ? `${favoriteCount} 个` : undefined}
          onPress={() => router.push('/favorites')} />
        <SimpleMenuRow icon={Columns2} label="动作比较" value={compareCount ? `${compareCount} 个` : undefined}
          onPress={() => router.push('/compare')} />
        <SimpleMenuRow icon={Trophy} label="训练成就" onPress={() => router.push('/settings/achievements')} />
        <SimpleMenuRow icon={SlidersHorizontal} label="个性化偏好" value={goalLabels[goal]}
          onPress={() => router.push('/personalization')} last />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 640, paddingTop: spacing.lg, gap: spacing.lg },
  header: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { ...typography.title, fontWeight: '800', flex: 1, minWidth: 0 },
  settings: {
    minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.control,
  },
  settingsLabel: { ...typography.body, fontWeight: '600' },
  group: { borderRadius: radii.panel, overflow: 'hidden' },
  stats: {
    flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginHorizontal: spacing.lg,
    paddingTop: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stat: { flex: 1, minWidth: 92, gap: spacing.xs },
});
