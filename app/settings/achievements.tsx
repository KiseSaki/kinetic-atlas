import { useRouter } from 'expo-router';
import { ArrowLeft, Trophy } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { ACHIEVEMENT_DEFS } from '@/types/achievements';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function AchievementsScreen() {
  const router = useRouter();
  const achievements = useUserStore((state) => state.achievements);
  const unlockedIds = new Set(achievements.map((item) => item.id));
  const unlockedCount = achievements.length;

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>训练成就</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>ACHIEVEMENTS</Text>
      <Text style={styles.title}>训练成就</Text>
      <Text style={styles.intro}>成就记录你训练路上的里程碑，只作正向鼓励，不排名、不打分、不设惩罚。</Text>

      <View style={styles.summary}>
        <Trophy color={colors.signal} size={20} />
        <Text style={styles.summaryText}>已解锁 {unlockedCount} / {ACHIEVEMENT_DEFS.length}</Text>
      </View>

      <View style={styles.grid}>
        {ACHIEVEMENT_DEFS.map((def) => {
          const unlocked = unlockedIds.has(def.id);
          const unlockTime = achievements.find((item) => item.id === def.id)?.unlockedAt;
          return (
            <View key={def.id} style={[styles.card, !unlocked && styles.cardLocked]}>
              <Text style={[styles.emoji, !unlocked && styles.emojiLocked]}>{unlocked ? def.emoji : '🔒'}</Text>
              <Text style={[styles.name, !unlocked && styles.nameLocked]}>{def.name}</Text>
              <Text style={[styles.description, !unlocked && styles.descriptionLocked]}>{def.description}</Text>
              {unlocked && unlockTime ? <Text style={styles.unlockTime}>{formatDate(unlockTime)}</Text> : <Text style={styles.lockedHint}>继续训练即可解锁</Text>}
            </View>
          );
        })}
      </View>

      <Text style={styles.disclaimer}>成就由你的训练历史实时判定，已解锁的记录会一直保留，不会因为连续天数中断而消失。</Text>
    </Screen>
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

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xl, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  summaryText: { ...typography.label, color: colors.text, fontSize: 14 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.xl },
  card: { width: '47%', flexGrow: 1, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.signal, backgroundColor: colors.surface, minWidth: 140 },
  cardLocked: { borderColor: colors.border },
  emoji: { fontSize: 28 },
  emojiLocked: { opacity: 0.4 },
  name: { ...typography.title, color: colors.text, fontSize: 15, marginTop: spacing.sm },
  nameLocked: { color: colors.textMuted },
  description: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 15, marginTop: 4 },
  descriptionLocked: { color: colors.textDim },
  unlockTime: { ...typography.data, color: colors.signal, fontSize: 10, marginTop: spacing.sm },
  lockedHint: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: spacing.sm },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.xxl },
});
