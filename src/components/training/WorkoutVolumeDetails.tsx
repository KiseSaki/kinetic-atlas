import { useFocusEffect, useRouter } from 'expo-router';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { WorkoutVolumeGap, WorkoutVolumeGaps } from '@/services/workout-log-revision-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, touchTargets, typography } = appearanceTokens;

interface Scope {
  title: string;
  gaps: WorkoutVolumeGaps;
}

function evidence(item: WorkoutVolumeGap) {
  if (item.kind === 'legacy') return item.reason || '旧记录没有逐组数据';
  const known = item.field === 'reps'
    ? item.weightKg === undefined ? '' : `${item.weightKg} kg`
    : item.reps === undefined ? '' : `${item.reps} 次`;
  const missing = item.field === 'reps' ? '次数未记' : '重量未记';
  return [
    item.setNumber ? `第 ${item.setNumber} 组` : '',
    item.side === 'left' ? '左侧' : item.side === 'right' ? '右侧' : '',
    [known, missing].filter(Boolean).join('，'),
  ].filter(Boolean).join(' · ');
}

/** 展开状态属于当前对照范围。只在主动打开明细后接回焦点，不干预普通浏览。 */
export function WorkoutVolumeDetails({ title, gaps, previous, children, anchorLabel, onOpen }: Scope & {
  previous?: Scope;
  children: ReactNode;
  anchorLabel: string;
  onOpen?: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const anchor = useRef<View>(null);
  const controls = useRef(new Map<string, View>());
  const returning = useRef<{ key: string; index: number } | null>(null);
  useFocusEffect(useCallback(() => {
    const origin = returning.current;
    if (!origin) return;
    const frame = requestAnimationFrame(() => {
      returning.current = null;
      const rows = controls.current;
      const node = rows.get(origin.key) ?? [...rows.values()][Math.min(origin.index, rows.size - 1)] ?? anchor.current;
      if (!node) return;
      if (Platform.OS === 'web') {
        if (node instanceof HTMLElement) {
          node.focus({ preventScroll: true });
          node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      } else {
        node.focus();
        AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []));

  const total = gaps.items.length + (previous?.gaps.items.length ?? 0);
  const fieldCount = gaps.fieldCount + (previous?.gaps.fieldCount ?? 0);
  const groupCount = gaps.groupCount + (previous?.gaps.groupCount ?? 0);
  const legacyCount = gaps.legacyCount + (previous?.gaps.legacyCount ?? 0);
  const summary = [
    fieldCount ? `${groupCount} 组缺 ${fieldCount} 个字段` : '',
    legacyCount ? `${legacyCount} 项旧汇总` : '',
  ].filter(Boolean).join(' · ');

  const handlers = {
    onOpen: (key: string, index: number) => {
      onOpen?.();
      returning.current = { key, index };
    },
    register: (key: string, node: View | null) => {
      if (node) controls.current.set(key, node);
      else controls.current.delete(key);
    },
  };
  const first = gaps.items[0] ?? previous?.gaps.items[0];
  const firstRange = !gaps.items.length && previous ? previous.title : title;

  return (
    <View style={styles.group}>
      <View ref={anchor} collapsable={false} tabIndex={-1} accessibilityLabel={anchorLabel}>{children}</View>
      {total > 0 && <View>
        {first && <VolumeGapRow {...handlers} item={first} range={firstRange} index={0} />}
        {total > 1 && (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
            accessibilityLabel={`${expanded ? '收起缺项' : '查看其余缺项'}，${title}${previous ? '与' + previous.title : ''}，${summary}`}
            onPress={() => setExpanded(!expanded)} style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>{summary}</Text>
            <View style={styles.control}>
              <Text style={[styles.action, { color: colors.actionPrimary }]}>{expanded ? '收起缺项' : '查看其余缺项'}</Text>
              {expanded ? <ChevronUp size={16} color={colors.actionPrimary} /> : <ChevronDown size={16} color={colors.actionPrimary} />}
            </View>
          </Pressable>
        )}
        {expanded && gaps.items.slice(1).map((item, index) => <VolumeGapRow key={item.key} {...handlers} item={item} range={title} index={index + 1} />)}
        {expanded && previous?.gaps.items.map((item, index) => {
          const position = gaps.items.length + index;
          return position ? <VolumeGapRow key={item.key} {...handlers} item={item} range={previous.title} index={position} /> : null;
        })}
      </View>}
    </View>
  );
}

function VolumeGapRow({ item, range, index, onOpen, register }: {
  item: WorkoutVolumeGap;
  range: string;
  index: number;
  onOpen: (key: string, index: number) => void;
  register: (key: string, node: View | null) => void;
}) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { target } = item;
  const session = [range, item.localDate, item.sessionLabel].join(' · ');
  const exercise = `第 ${item.exerciseNumber} 项 · ${item.exerciseName}`;
  const value = evidence(item);
  const reason = item.kind === 'field' && !target ? item.reason : undefined;
  const action = item.canOpenLog === false ? '' : !target ? '查看原记录' : target.field === 'reps' ? '补记次数' : '补记重量';
  const label = [action, session, exercise, value, reason].filter(Boolean).join('，');
  const copy = (
    <View style={styles.copy}>
      <Text style={[typography.label, { color: colors.textSecondary }]}>{session}</Text>
      <Text style={[typography.supporting, { color: colors.textPrimary }]}>{exercise}</Text>
      <Text style={[styles.action, { color: target ? colors.actionPrimary : colors.textPrimary }]}>{value}</Text>
      {reason && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{reason}</Text>}
      {!target && action ? <Text style={[styles.action, { color: colors.actionPrimary }]}>{action}</Text> : null}
    </View>
  );
  const ref = (node: View | null) => register(item.key, node);
  const itemStyle = [styles.item, { borderTopColor: colors.divider }];
  if (item.canOpenLog === false) {
    return <View ref={ref} tabIndex={-1} accessibilityLabel={label} style={itemStyle}>{copy}</View>;
  }
  const open = () => {
    onOpen(item.key, index);
    router.push({ pathname: '/workout/log/[id]', params: target ? {
      id: target.logId, exerciseKey: target.exerciseKey, setId: target.setId, field: target.field,
      ...(target.side ? { side: target.side } : {}),
    } : { id: item.logId } });
  };
  return (
    <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={label}
      onPress={open} style={({ pressed }) => [itemStyle, pressed && styles.pressed]}>
      {copy}
      <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTargets.minimum,
    borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  action: { ...typography.supporting, fontWeight: '600' },
  control: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  toggle: { minHeight: touchTargets.minimum, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    justifyContent: 'space-between', gap: spacing.xs, paddingVertical: spacing.xs },
  pressed: { opacity: 0.72 },
});
