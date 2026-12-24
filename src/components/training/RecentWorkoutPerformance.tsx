import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { recentWorkoutPerformance } from '@/services/workout-target-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { formatPersonalRecordNumber } from './PersonalRecordRow';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

export function RecentWorkoutPerformance({ comparison, onOpenLog }: {
  comparison: ReturnType<typeof recentWorkoutPerformance>;
  onOpenLog: (logId: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  if (comparison.sessions.length < 3) return null;
  const Icon = expanded ? ChevronDown : ChevronRight;

  return (
    <View style={[styles.section, { backgroundColor: colors.surfaceRaised }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
        onPress={() => setExpanded((open) => !open)} style={styles.toggle}>
        <View style={styles.copy}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>最近三场可比负重</Text>
          {comparison.sameTopSet && <Text style={[typography.supporting, { color: colors.textSecondary }]}>单组最高重量和该重量下的最多次数相同</Text>}
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            该动作有效组 · 由早到晚 {[...comparison.sessions].reverse().map((s) => s.effectiveSets ?? '未知').join(' → ')}
          </Text>
        </View>
        <Icon size={18} color={colors.actionPrimary} accessible={false} />
      </Pressable>
      {expanded && (
        <>
          {comparison.sameWeight && (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              同重量 {formatPersonalRecordNumber(comparison.sameWeight.weightKg)} kg · 单组最多次数由早到晚{' '}
              {[...comparison.sameWeight.reps].reverse().join(' → ')} 次
            </Text>
          )}
          {comparison.sessions.map((session) => (
            <Pressable key={session.logId} accessibilityRole="button" onPress={() => onOpenLog(session.logId)}
              style={({ pressed }) => [styles.source, { borderTopColor: colors.divider }, pressed && styles.pressed]}>
              <View style={styles.copy}>
                <Text style={[styles.date, { color: colors.textPrimary }]}>
                  {session.localDate} · {session.completedAt ? clock.format(new Date(session.completedAt)) + ' 完成' : '补录'}
                </Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  最高负重 {formatPersonalRecordNumber(session.maxWeightKg)} kg × {session.repsAtMaxWeight} 次
                </Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {session.effectiveSets === null ? '有效组总数未知' : session.effectiveSets + ' 个有效组'} · 可比正式组 {session.comparableSets - session.comparableDrops}，递减组 {session.comparableDrops}
                </Text>
              </View>
              <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
            </Pressable>
          ))}
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            只比较已记录正重量和次数的双侧正式组、递减组。分侧、计时、缺项和有修订分歧的记录不参与最高负重比较。
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderRadius: radii.control, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, gap: spacing.xs },
  toggle: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { ...typography.body, fontWeight: '600' },
  date: { ...typography.supporting, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  source: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.76 },
});
