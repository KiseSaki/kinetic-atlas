import { useRouter } from 'expo-router';
import { TriangleAlert, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { MenuRow } from '@/components/shared/MenuRow';
import type { WorkoutLogRevisionDiagnostic } from '@/services/workout-log-revision-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { workoutLogTitle } from './workout-log-display';

const { spacing, typography, touchTargets } = appearanceTokens;
const labels: Record<WorkoutLogRevisionDiagnostic['reason'], string> = {
  'invalid-shape': '修订格式无效',
  'duplicate-id': '同编号修订的内容不同',
  'missing-source': '缺少原始训练记录',
  'missing-parent': '缺少前一条修订',
  cycle: '修订关联形成循环',
  'invalid-patch': '更正内容无法应用',
  'invalid-resolution': '分支决议无效',
};
const pageSize = 12;

export function WorkoutRevisionDiagnostics() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const history = useUserStore(selectWorkoutLogHistory);
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const conflicts = [...history.byLog.values()].filter(({ branches }) => branches.length > 1);
  if (!conflicts.length && !history.diagnostics.length) return null;

  const openLog = (id: string) => {
    setExpanded(false);
    router.push({ pathname: '/workout/log/[id]', params: { id } });
  };
  return (
    <>
      <MenuRow icon={TriangleAlert} label="历史更正诊断" meta={`${conflicts.length} 条记录有分支 · ${history.diagnostics.length} 项已隔离`}
        onPress={() => setExpanded(true)} />
      {expanded && (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setExpanded(false)}>
          <Screen modal scroll contentStyle={styles.content} header={(
            <View style={[styles.header, { borderBottomColor: colors.divider }]}>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>历史更正诊断</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭历史更正诊断" onPress={() => setExpanded(false)} style={styles.close}>
                <X size={20} color={colors.actionPrimary} accessible={false} />
              </Pressable>
            </View>
          )}>
            {conflicts.length > 0 && (
              <View style={styles.section}>
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>待选择的更正分支</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>在训练记录的更正区比较分支并保存决议。期间仍按共同基线统计。</Text>
                {conflicts.slice(0, limit).map(({ effective, branches }) => (
                  <MenuRow key={effective.id} icon={TriangleAlert}
                    label={workoutLogTitle(effective)}
                    meta={`${effective.localDate} · ${branches.length} 个分支`} onPress={() => openLog(effective.id)} />
                ))}
              </View>
            )}
            {history.diagnostics.length > 0 && (
              <View style={styles.section}>
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>隔离的修订</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>隔离修订保留用于核对，当前统计使用可验证的记录。</Text>
                {history.diagnostics.slice(0, limit).map(({ revisionId, logId, reason }, index) => (
                  <View key={`${revisionId}-${index}`} style={[styles.diagnostic, { borderBottomColor: colors.divider }]}>
                    <Text style={[typography.body, { color: colors.textPrimary }]}>{labels[reason]}</Text>
                    <Text selectable style={[typography.supporting, { color: colors.textSecondary }]}>修订 {revisionId}</Text>
                    {logId && <Text selectable style={[typography.supporting, { color: colors.textSecondary }]}>训练记录 {logId}</Text>}
                    {logId && history.byLog.has(logId) && (
                      <Pressable accessibilityRole="button" onPress={() => openLog(logId)} style={styles.link}>
                        <Text style={[typography.supporting, { color: colors.actionPrimary }]}>查看关联训练记录</Text>
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>
            )}
            {Math.max(conflicts.length, history.diagnostics.length) > limit && (
              <Pressable accessibilityRole="button" onPress={() => setLimit((current) => current + pageSize)} style={styles.link}>
                <Text style={[typography.body, { color: colors.actionPrimary }]}>显示更多诊断</Text>
              </Pressable>
            )}
          </Screen>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  header: { width: '100%', maxWidth: 560, alignSelf: 'center', flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing.lg, gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { ...typography.section, flex: 1, minWidth: 0 },
  close: { minHeight: touchTargets.android, minWidth: touchTargets.android, alignItems: 'center', justifyContent: 'center' },
  content: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingTop: spacing.lg, paddingHorizontal: spacing.lg, gap: spacing.lg },
  section: { gap: spacing.xs },
  diagnostic: { paddingVertical: spacing.sm, gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  link: { minHeight: touchTargets.minimum, justifyContent: 'center', alignSelf: 'flex-start' },
});
