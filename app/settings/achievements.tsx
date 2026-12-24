import { Trophy } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { ACHIEVEMENT_DEFS } from '@/types/achievements';
import { useUserStore } from '@/stores/user-store';
import type { AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, typography } = appearanceTokens;

export default function AchievementsScreen() {
  const { theme: { colors } } = useAppearance();
  const styles = makeStyles(colors);
  const achievements = useUserStore((state) => state.achievements);
  const unlockedIds = new Set(achievements.map((item) => item.id));
  const unlockedCount = achievements.length;

  return (
    <SettingsPage title="训练成就">
      <View style={styles.summary}>
        <Trophy color={colors.actionPrimary} size={20} accessible={false} />
        <Text style={styles.summaryText}>已解锁 {unlockedCount} / {ACHIEVEMENT_DEFS.length}</Text>
      </View>

      <SurfaceGroup>
        {ACHIEVEMENT_DEFS.map((def, index) => {
          const unlocked = unlockedIds.has(def.id);
          const unlockTime = achievements.find((item) => item.id === def.id)?.unlockedAt;
          return (
            <View key={def.id} style={[styles.row, index > 0 && styles.divider]}>
              <Text style={styles.emoji} accessibilityElementsHidden importantForAccessibility="no" aria-hidden>{unlocked ? def.emoji : '🔒'}</Text>
              <View style={styles.copy}>
                <Text style={styles.name}>{def.name}</Text>
                <Text style={styles.description}>{def.description}</Text>
                {unlocked ? <Text style={styles.unlockTime}>已解锁{unlockTime ? ` · ${formatDate(unlockTime)}` : ''}</Text>
                  : <Text style={styles.description}>未解锁</Text>}
              </View>
            </View>
          );
        })}
      </SurfaceGroup>

      <Text style={styles.disclaimer}>成就由你的训练历史实时判定，已解锁的记录会一直保留，不会因为连续天数中断而消失。</Text>
    </SettingsPage>
  );
}

function formatDate(iso: string): string {
  try {
    const date = new Date(iso);
    return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;
  } catch {
    return iso;
  }
}

const makeStyles = (colors: AppearanceColors) => StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.lg },
  summaryText: { ...typography.section, color: colors.textPrimary, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, marginHorizontal: spacing.lg, paddingVertical: spacing.md },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  emoji: { fontSize: 20 },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  name: { ...typography.body, color: colors.textPrimary, fontWeight: '600' },
  description: { ...typography.supporting, color: colors.textSecondary },
  unlockTime: { ...typography.supporting, color: colors.success },
  disclaimer: { ...typography.supporting, color: colors.textSecondary, marginTop: spacing.lg },
});
