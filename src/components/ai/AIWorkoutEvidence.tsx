import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatEffectiveSets, formatWorkoutVolume } from '@/components/training/workout-log-display';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { AIWorkoutChoice, AIWorkoutPreviewRange } from '@/types/ai';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const percent = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });

export function choiceTitle(choice: AIWorkoutChoice) {
  return choice.ordinal === undefined ? choice.name : `${choice.name} · 列表第 ${choice.ordinal} 场`;
}

export function choiceDate({ localDate, source, timeLabel }: AIWorkoutChoice) {
  const time = source === 'manual' ? '补录 · 无训练时刻' : timeLabel === '时刻未记录' ? timeLabel : `${timeLabel} 完成`;
  return `${localDate} · ${time}`;
}

function comparisonDate(choice: AIWorkoutChoice) {
  return choiceDate(choice) + (choice.ordinal === undefined ? '' : `（列表第 ${choice.ordinal} 场）`);
}

export function scopeCounts(history: Readonly<AIWorkoutPreviewRange>) {
  const { detailCount, summaryCount, omittedCount, truncated } = history;
  return [
    `${detailCount} 场含明细`, `${summaryCount} 场仅摘要`, omittedCount ? `${omittedCount} 场省略` : null,
    truncated ? '已裁剪' : null,
  ].filter(Boolean).join(' · ');
}

/** 授权预览与结果共用实际发送的场次，不能用勾选列表补齐被裁掉的证据。 */
export function AIWorkoutComparison({ history }: { history: Readonly<AIWorkoutPreviewRange> }) {
  const { theme: { colors } } = useAppearance();
  const { rows, cycleComparison, unitComparison } = history.evidence;
  const change = cycleComparison ?? unitComparison;
  const unitCurrent = rows.find((row) => row.id === unitComparison?.currentLogId);
  const unitPrevious = rows.find((row) => row.id === unitComparison?.previousLogId);
  const current = cycleComparison?.current ?? unitCurrent;
  const previous = cycleComparison?.previous ?? unitPrevious;
  if (!change || !current || !previous) return null;
  const reason = !cycleComparison && unitComparison?.reason;
  const timed = change.timedComparable && current.timedSeconds > 0 && previous.timedSeconds > 0;
  const supporting = [typography.supporting, { color: colors.textSecondary }];
  const groups = (item: Pick<AIWorkoutChoice, 'effectiveSets' | 'knownEffectiveSets'>) => {
    const count = item.effectiveSets ?? item.knownEffectiveSets;
    return formatEffectiveSets(count ?? null, item.effectiveSets !== null, count !== undefined, true);
  };
  const before = formatWorkoutVolume(previous.volumeKg, previous.volumeComplete);
  const after = formatWorkoutVolume(current.volumeKg, current.volumeComplete);
  return (
    <View style={styles.group}>
      <Text style={[styles.title, { color: colors.textPrimary }]}>{cycleComparison ? '所选两轮对比' : `所选同单元对比 · ${unitCurrent?.name}（2 场）`}</Text>
      {!cycleComparison && unitPrevious && unitCurrent ? (
        <Text style={supporting}>{comparisonDate(unitPrevious)} · {comparisonDate(unitCurrent)}</Text>
      ) : null}
      {reason ? <Text style={supporting}>{reason}</Text> : null}
      {timed ? <Text style={supporting}>计时 {previous.timedSeconds} 秒 → {current.timedSeconds} 秒</Text> : null}
      {change.groupsComparable && change.groupsChangePercent !== undefined
        ? <Text style={supporting}>有效组 {previous.effectiveSets} → {current.effectiveSets} 组（{percent.format(change.groupsChangePercent)}%）</Text>
        : !timed || current.effectiveSets !== 0 || previous.effectiveSets !== 0
          ? <Text style={supporting}>有效组 · 上次 {groups(previous)} · 本次 {groups(current)}</Text> : null}
      {change.volumeComparable && change.volumeChangePercent !== undefined
        ? <Text style={supporting}>容量 {before} → {after}（{percent.format(change.volumeChangePercent)}%）</Text>
        : current.volumeKg !== null || previous.volumeKg !== null || !current.volumeComplete || !previous.volumeComplete
          ? <Text style={supporting}>容量 · 上次 {before} · 本次 {after}</Text> : null}
      {!reason && (!current.volumeComplete || !previous.volumeComplete)
        ? <Text style={supporting}>重量或逐组记录不全，容量无法比较。</Text> : null}
    </View>
  );
}

export function AIWorkoutEvidence({ history, onOpen }: {
  history: Readonly<AIWorkoutPreviewRange>;
  onOpen: (id: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const { rows, sampleHighs } = history.evidence;
  const supporting = [typography.supporting, { color: colors.textSecondary }];
  const title = [styles.title, { color: colors.textPrimary }];
  const more = rows.length > 3 || sampleHighs.length > 3;
  return (
    <View style={[styles.scope, { backgroundColor: colors.surfaceInset }]}>
      <Text accessibilityRole="header" style={title}>依据所选 {history.includedCount} 场</Text>
      <Text style={supporting}>{scopeCounts(history)}</Text>
      <AIWorkoutComparison history={history} />
      {sampleHighs.length ? (
        <View style={styles.group}>
          <Text style={title}>样本内最高重量</Text>
          {(expanded ? sampleHighs : sampleHighs.slice(0, 3)).map((high, index) => (
            <Text key={index} style={supporting}>{high.name} · {high.weightKg} kg × {high.reps} 次</Text>
          ))}
          <Text style={supporting}>仅比较所选场次。个人纪录按全部历史核对。</Text>
        </View>
      ) : null}
      {(expanded ? rows : rows.slice(0, 3)).map((row) => {
        const detail = row.detailed ? '含动作明细' : '仅发送摘要';
        return (
          <Pressable key={row.id} accessibilityRole="button" onPress={() => onOpen(row.id)}
            accessibilityLabel={`查看所选训练，${choiceTitle(row)}，${choiceDate(row)}，${row.totalsLabel}，${detail}`}
            style={({ pressed }) => [styles.row, { borderTopColor: colors.divider }, pressed && styles.pressed]}>
            <View style={styles.text}>
              <Text style={[styles.title, { color: colors.actionPrimary }]}>{choiceTitle(row)}</Text>
              <Text style={supporting}>{choiceDate(row)} · {detail}</Text>
              <Text style={supporting}>{row.totalsLabel}</Text>
            </View>
            <ChevronRight accessible={false} color={colors.actionPrimary} size={16} />
          </Pressable>
        );
      })}
      {more ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
        onPress={() => setExpanded(!expanded)} style={styles.more}>
        <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{expanded ? '收起所选明细' : '展开全部所选明细'}</Text>
      </Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scope: { borderRadius: radii.panel, padding: spacing.md, gap: spacing.xs },
  title: { ...typography.body, fontWeight: '600' },
  group: { gap: spacing.xs, marginVertical: spacing.sm },
  row: { minHeight: touchTargets.android, gap: spacing.sm, alignItems: 'center', flexDirection: 'row',
    paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, minWidth: 0, gap: spacing.xs },
  more: { minHeight: touchTargets.minimum, justifyContent: 'center', alignSelf: 'flex-start' },
  pressed: { opacity: 0.72 },
});
