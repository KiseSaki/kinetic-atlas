import { Check, ChevronRight, TriangleAlert } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AIGeneratedPlanPreview } from '@/types/ai';
import { colors, radii, spacing, typography } from '@/theme/tokens';

interface PlanPreviewCardProps {
  preview: AIGeneratedPlanPreview;
  onCreate: () => void;
  onDismiss: () => void;
}

/** 对话中检测到计划 JSON 时弹出的预览卡片 */
export function PlanPreviewCard({ preview, onCreate, onDismiss }: PlanPreviewCardProps) {
  const { plan, unmatchedCount } = preview;
  const allMatched = unmatchedCount === 0;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>检测到训练计划</Text>
        <Text style={styles.name}>{plan.name}</Text>
        <Text style={styles.meta}>
          {plan.splitCount} 分化 · {plan.sessions.length} 个训练单元
          {allMatched ? ' · 全部匹配' : ` · ${unmatchedCount} 个未匹配`}
        </Text>
      </View>

      {/* 训练单元摘要 */}
      <View style={styles.sessions}>
        {plan.sessions.map((session, index) => {
          const sessionMatches = preview.matches[index] ?? [];
          const matchedCount = sessionMatches.filter((m) => m.matched).length;
          return (
            <View key={index} style={styles.sessionRow}>
              <View style={styles.sessionDot}>
                {matchedCount === session.exercises.length ? (
                  <Check color={colors.signal} size={11} />
                ) : (
                  <TriangleAlert color={colors.danger} size={11} />
                )}
              </View>
              <Text style={styles.sessionName}>{session.name}</Text>
              <Text style={styles.sessionCount}>{session.exercises.length} 个动作</Text>
            </View>
          );
        })}
      </View>

      {!allMatched && (
        <Text style={styles.warn}>
          有 {unmatchedCount} 个动作未匹配到动作库，创建时将自动过滤。
        </Text>
      )}

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.dismissButton}>
          <Text style={styles.dismissText}>忽略</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onCreate} style={styles.createButton}>
          <Text style={styles.createText}>创建计划</Text>
          <ChevronRight color={colors.ink} size={14} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: spacing.lg, marginTop: spacing.sm, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.cyan, backgroundColor: colors.surface, overflow: 'hidden' },
  header: { padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  eyebrow: { ...typography.data, color: colors.cyan, fontSize: 9 },
  name: { ...typography.title, color: colors.text, fontSize: 15, marginTop: 4 },
  meta: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 3 },
  sessions: { padding: spacing.md, gap: spacing.xs },
  sessionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sessionDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  sessionName: { ...typography.label, color: colors.text, fontSize: 12, flex: 1 },
  sessionCount: { ...typography.body, color: colors.textDim, fontSize: 10 },
  warn: { ...typography.body, color: colors.danger, fontSize: 10, paddingHorizontal: spacing.md, paddingBottom: spacing.sm, lineHeight: 15 },
  actions: { flexDirection: 'row', gap: spacing.sm, padding: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  dismissButton: { flex: 1, height: 38, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  dismissText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  createButton: { flex: 1.5, height: 38, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.xs },
  createText: { ...typography.label, color: colors.ink, fontSize: 13 },
});
