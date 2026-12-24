import { useRouter } from 'expo-router';
import { ChevronRight, History, PersonStanding, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { MuscleMap } from '@/components/MuscleMap';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { MenuRow } from '@/components/shared/MenuRow';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { figureRegions, type MuscleMapSide } from '@/data/muscle-figure';
import { muscleMapProjection } from '@/services/muscle-map-service';
import { buildMuscleVolumeSnapshot, type MuscleVolumeEntry, type MuscleVolumeRegion } from '@/services/muscle-volume-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { LocalDateKey, WorkoutLog } from '@/types/training';
import { formatEffectiveSets, workoutLogTitle } from './workout-log-display';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;
const pageSize = 6;
const chestId = 'pectoralis-major';
const chestRegions = muscleMapProjection(chestId)?.regions ?? [];
const rangeOptions = [
  { id: 'latest', label: '最近一次' }, { id: '7-days', label: '近 7 天' },
  { id: '30-days', label: '近 30 天' }, { id: 'cycle', label: '本轮' },
] as const;
const heatLabels = ['0 组', '1–3 组', '4–7 组', '8 组及以上'] as const;
type Range = (typeof rangeOptions)[number]['id'];
type ViewerFilters = { range: Range; side: MuscleMapSide; selected?: string; withoutRecent: boolean };

function heatLevel(sets: number) {
  return sets === 0 ? 0 : sets < 4 ? 1 : sets < 8 ? 2 : 3;
}

function blendColor(background: string, foreground: string, proportion: number) {
  const channels = [1, 3, 5].map((index) => {
    const from = Number.parseInt(background.slice(index, index + 2), 16);
    const to = Number.parseInt(foreground.slice(index, index + 2), 16);
    return Math.round(from + (to - from) * proportion).toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

export function MuscleVolumeTool({ logs, today }: { logs: readonly WorkoutLog[]; today: LocalDateKey }) {
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const [filters, setFilters] = useState<ViewerFilters>({ range: 'latest', side: 'front', withoutRecent: false });
  return (
    <>
      <SimpleMenuRow icon={PersonStanding} label="肌群训练量" onPress={() => setVisible(true)} />
      {visible && <MuscleVolumeViewer logs={logs} today={today} filters={filters} onChange={setFilters}
        onClose={() => setVisible(false)} onOpenLog={(id) => {
          setVisible(false);
          router.push({ pathname: '/workout/log/[id]', params: { id } });
        }} />}
    </>
  );
}

function MuscleVolumeViewer({ logs, today, filters, onChange, onClose, onOpenLog }: {
  logs: readonly WorkoutLog[];
  today: LocalDateKey;
  filters: ViewerFilters;
  onChange: (filters: ViewerFilters) => void;
  onClose: () => void;
  onOpenLog: (id: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const { width } = useWindowDimensions();
  const { range, side, selected, withoutRecent } = filters;
  const activePlan = useUserStore((state) => state.plans.find(({ id, archivedAt }) => id === state.activePlanId && !archivedAt));
  const planId = activePlan?.id;
  const cycleNumber = activePlan?.cycleNumber;
  const snapshot = useMemo(() => buildMuscleVolumeSnapshot(logs, {
    range, today, ...(planId && cycleNumber !== undefined ? { cycle: { planId, cycleNumber } } : {}),
  }, catalog), [catalog, cycleNumber, logs, planId, range, today]);
  const scroll = useRef<ScrollView>(null);
  const detailsY = useRef(0);
  const regions = new Map(snapshot.regions.map((region) => [region.muscle.id, region]));
  const palette = [
    colors.surfaceInset,
    blendColor(colors.surfaceInset, colors.musclePrimary, 0.36),
    blendColor(colors.surfaceInset, colors.musclePrimary, 0.66),
    colors.musclePrimary,
  ] as const;
  const chest = regions.get(chestId);
  const fills = Object.fromEntries(figureRegions[side].map(({ id }) => {
    const sets = regions.get(id)?.primarySets || (chestRegions.includes(id) ? chest?.primarySets ?? 0 : 0);
    return [id, palette[heatLevel(sets)]];
  }));
  const selectedRegion = selected ? regions.get(selected) : undefined;
  const selectedRegions = selectedRegion && selectedRegion.muscle.side === side
    ? muscleMapProjection(selectedRegion.muscle.id)?.regions ?? [] : [];
  const visible = snapshot.regions.filter(({ muscle, lastPrimaryDate, lastPrimaryDays }) => muscle.side === side
    && (!withoutRecent || lastPrimaryDate === undefined || (lastPrimaryDays !== undefined && lastPrimaryDays >= 30)));
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const missingCycle = range === 'cycle' && !activePlan;
  const incomplete = snapshot.logCount > 0 && !snapshot.groupCountsKnown;
  const [expandedRange, setExpandedRange] = useState<Range>();
  const expandMissing = expandedRange === range;
  const missing = useMemo(() => {
    if (!snapshot.missingGroupLogIds.length) return [];
    const byId = new Map(logs.map((log) => [log.id, log]));
    return snapshot.missingGroupLogIds.flatMap((id) => byId.get(id) ?? []);
  }, [logs, snapshot]);
  const groupLabel = !snapshot.logCount ? '此范围无训练' : !snapshot.hasKnownGroupCount ? '组数未记录' : undefined;
  const regionCount = (region: MuscleVolumeRegion) => groupLabel
    ?? `${incomplete ? '已知' : ''}主练 ${region.primarySets} 组 · 次要参与 ${region.secondarySets} 组`;

  const select = (id: string) => {
    onChange({ ...filters, selected: id });
    requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, detailsY.current - spacing.xs), animated: true }));
  };
  const selectFromMap = (id: string) => {
    const direct = regions.get(id);
    const directlyRecorded = !!direct && (direct.primarySets > 0 || direct.secondarySets > 0);
    if (chestRegions.includes(id) && !directlyRecorded && (chest?.primarySets ?? 0) > 0) {
      select(chestId);
      return;
    }
    if (id === chestId && !directlyRecorded) {
      const recordedParts = chestRegions.filter((part) => (regions.get(part)?.primarySets ?? 0) > 0);
      if (recordedParts.length === 1 && recordedParts[0]) {
        select(recordedParts[0]);
        return;
      }
    }
    select(id);
  };
  const rangeLabel = range === 'cycle' && activePlan ? `${activePlan.name} · 第 ${activePlan.cycleNumber} 轮`
    : snapshot.startDate && snapshot.endDate ? [snapshot.startDate, snapshot.endDate === snapshot.startDate ? '' : snapshot.endDate].filter(Boolean).join('—') : '';

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet">
      <Screen modal scroll layout="standard" scrollRef={scroll} contentStyle={styles.content}
        header={(
          <View style={[styles.header, { paddingHorizontal: gutter, borderBottomColor: colors.divider }]}>
            <Text accessibilityRole="header" style={[styles.headerTitle, { color: colors.textPrimary }]}>肌群训练量</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭肌群训练量" onPress={onClose} style={styles.close}>
              <X size={20} color={colors.actionPrimary} accessible={false} />
            </Pressable>
          </View>
        )}>
        <View style={styles.controls}>
          {rangeOptions.map(({ id, label }) => (
            <Choice key={id} label={label} selected={id === range} onPress={() => onChange({ ...filters, range: id })} />
          ))}
        </View>
        {!snapshot.hasHistory ? (
          <StatePanel title="还没有训练记录" />
        ) : (
          <>
            <SurfaceGroup style={styles.context}>
              {rangeLabel ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{rangeLabel}</Text> : null}
              <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.textPrimary }]}>
                {missingCycle ? '未选择循环计划。'
                  : snapshot.logCount === 0 ? '此范围内没有训练记录。'
                    : [`${snapshot.logCount} 次训练`, formatEffectiveSets(snapshot.totalSets, snapshot.groupCountsKnown, snapshot.hasKnownGroupCount),
                      snapshot.timedSeconds > 0 && `计时 ${snapshot.timedSeconds} 秒`,
                      snapshot.totalSets > 0 && `未分类 ${snapshot.unclassifiedSets} 组`].filter(Boolean).join(' · ')}
              </Text>
              {incomplete && <Text style={[typography.supporting, { color: colors.textSecondary }]}>组数有缺项，仅统计已记录的组。</Text>}
              {(expandMissing ? missing : missing.slice(0, 1)).map((log) => (
                <MenuRow key={log.id} icon={History} label="查看缺组数的训练" meta={`${log.localDate} · ${workoutLogTitle(log)}`}
                  onPress={() => onOpenLog(log.id)} />
              ))}
              {missing.length > 1 && <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandMissing }} aria-expanded={expandMissing}
                onPress={() => setExpandedRange(expandMissing ? undefined : range)} style={styles.choice}>
                <Text style={[styles.choiceLabel, { color: colors.actionPrimary }]}>{expandMissing ? '收起缺项' : `查看全部 ${missing.length} 场缺项`}</Text>
              </Pressable>}
              {snapshot.unclassifiedSets > 0 && <RegionRow title="查看未分类组" description={`${snapshot.unclassifiedSets} 组`}
                selected={selected === 'unclassified'} onPress={() => select('unclassified')} />}
            </SurfaceGroup>
            <MuscleMap compact side={side} onSideChange={(next) => onChange({ ...filters, side: next })}
              onRegionPress={selectFromMap} trainingVolume={{ fills, selectedRegions }} />
            {snapshot.hasKnownGroupCount && <View style={styles.legend}>
              {heatLabels.map((label, index) => (
                <View key={label} style={styles.legendItem}>
                  <View style={[styles.swatch, { backgroundColor: palette[index], borderColor: colors.controlBorder }]} />
                  <Text style={[typography.label, { color: colors.textSecondary }]}>{label}</Text>
                </View>
              ))}
            </View>}
            {(chest?.primarySets ?? 0) > 0 && side === 'front' && (
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>未细分到胸束的组计入胸大肌。</Text>
            )}
            <View onLayout={(event) => { detailsY.current = event.nativeEvent.layout.y; }}>
              {selected === 'unclassified' ? (
                <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
                  <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>未分类</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>这些有效组没有可核对的主练部位。</Text>
                  <VolumeEntries key={range} entries={snapshot.unclassified} onOpenLog={onOpenLog} />
                </View>
              ) : selectedRegion ? (
                <RegionDetails key={`${range}-${selected}`} region={selectedRegion} count={regionCount(selectedRegion)} onOpenLog={onOpenLog} />
              ) : null}
            </View>
            <View style={styles.sections}>
              <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{side === 'front' ? '正面肌群' : '背面肌群'}</Text>
              <Choice label="30 天无主练记录" selected={withoutRecent} onPress={() => onChange({ ...filters, withoutRecent: !withoutRecent })} />
              {withoutRecent && <Text style={[typography.supporting, { color: colors.textSecondary }]}>包括没有主练记录的部位，查看范围为已有训练历史。</Text>}
              <SurfaceGroup>{visible.map((region) => (
                <RegionRow key={region.muscle.id} title={region.muscle.zh}
                  description={regionCount(region)}
                  last={withoutRecent ? lastPrimaryLabel(region) : undefined}
                  selected={selected === region.muscle.id} onPress={() => select(region.muscle.id)} />
              ))}</SurfaceGroup>
              {visible.length === 0 && <Text style={[typography.supporting, { color: colors.textSecondary }]}>当前面没有符合条件的部位。</Text>}
            </View>
          </>
        )}
      </Screen>
    </Modal>
  );
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { theme: { colors } } = useAppearance();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} aria-selected={selected} onPress={onPress}
      style={({ pressed }) => [styles.choice, {
        backgroundColor: selected ? colors.actionPrimary : colors.surfaceRaised,
      }, pressed && styles.pressed]}>
      <Text style={[styles.choiceLabel, { color: selected ? colors.onActionPrimary : colors.actionPrimary }]}>{label}</Text>
    </Pressable>
  );
}

function lastPrimaryLabel(region: MuscleVolumeRegion) {
  if (region.lastPrimaryDays === undefined) return region.lastPrimaryDate ? '有主练记录' : '无主练记录';
  return region.lastPrimaryDays === 0 ? '今天有主练记录' : `距上次主练 ${region.lastPrimaryDays} 天`;
}

function RegionRow({ title, description, last, selected, onPress }: {
  title: string;
  description: string;
  last?: string | undefined;
  selected: boolean;
  onPress: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} aria-selected={selected} onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: colors.divider }, selected && { backgroundColor: colors.surfaceInset }, pressed && styles.pressed]}>
      <View style={styles.rowCopy}>
        <Text style={[typography.body, { color: selected ? colors.actionPrimary : colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{description}</Text>
        {last && <Text style={[typography.supporting, { color: colors.textSecondary }]}>{last}</Text>}
      </View>
      <ChevronRight size={17} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

function RegionDetails({ region, count, onOpenLog }: { region: MuscleVolumeRegion; count: string; onOpenLog: (id: string) => void }) {
  const { theme: { colors } } = useAppearance();
  const last = region.lastPrimary;
  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{region.muscle.zh}</Text>
      {region.muscle.id === chestId && <Text style={[typography.supporting, { color: colors.textSecondary }]}>此项为未细分到胸束的记录。</Text>}
      <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textPrimary }]}>
        {count}
      </Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        {lastPrimaryLabel(region)}{region.lastPrimaryDate ? ` · ${region.lastPrimaryDate}` : ''}
      </Text>
      {last && !region.primary.some(({ logId }) => logId === last.logId) && (
        <MenuRow icon={History} label="查看上次主练" meta={`${last.localDate} · ${last.name}`} onPress={() => onOpenLog(last.logId)} />
      )}
      {region.primary.length === 0 && region.secondary.length === 0 ? (
        <Text style={[typography.body, { color: colors.textSecondary }]}>此范围内没有可核对的该部位有效组。</Text>
      ) : (
        <>
          {region.primary.length > 0 && <VolumeEntries title="主练记录" entries={region.primary} onOpenLog={onOpenLog} />}
          {region.secondary.length > 0 && <VolumeEntries title="次要参与记录" entries={region.secondary} onOpenLog={onOpenLog} />}
        </>
      )}
    </View>
  );
}

function VolumeEntries({ title, entries, onOpenLog }: {
  title?: string;
  entries: readonly MuscleVolumeEntry[];
  onOpenLog: (id: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [limit, setLimit] = useState(pageSize);
  if (entries.length === 0) return <Text style={[typography.supporting, { color: colors.textSecondary }]}>此范围内没有未分类的有效组。</Text>;
  return (
    <View style={styles.entryList}>
      {title && <Text style={[styles.groupTitle, { color: colors.textPrimary }]}>{title}</Text>}
      {entries.slice(0, limit).map(({ logId, localDate, exerciseId, name, sets }) => (
        <Pressable key={`${logId}-${exerciseId}`} accessibilityRole="button" onPress={() => onOpenLog(logId)}
          style={({ pressed }) => [styles.entry, { borderBottomColor: colors.divider }, pressed && styles.pressed]}>
          <View style={styles.rowCopy}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>{name}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>{localDate} · {sets} 个有效组</Text>
          </View>
          <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
        </Pressable>
      ))}
      {entries.length > limit && <Pressable accessibilityRole="button" onPress={() => setLimit((current) => current + pageSize)} style={styles.choice}>
        <Text style={[styles.choiceLabel, { color: colors.actionPrimary }]}>显示更多记录</Text>
      </Pressable>}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  header: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center',
    gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, paddingTop: spacing.lg },
  headerTitle: { ...typography.title, fontWeight: '800', flex: 1, minWidth: 0 },
  close: { minHeight: touchTargets.android, minWidth: touchTargets.android, alignItems: 'center', justifyContent: 'center' },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { minHeight: touchTargets.minimum, borderRadius: radii.control, paddingVertical: spacing.xs, paddingHorizontal: spacing.md,
    justifyContent: 'center', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%' },
  choiceLabel: { ...typography.supporting, fontWeight: '600', textAlign: 'center' },
  context: { padding: spacing.lg, gap: spacing.xs },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.xs, justifyContent: 'center' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  swatch: { width: 14, height: 14, borderRadius: radii.small, borderWidth: StyleSheet.hairlineWidth },
  sections: { gap: spacing.xs },
  panel: { padding: spacing.md, borderRadius: radii.panel, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: touchTargets.android, gap: spacing.sm,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  pressed: { opacity: 0.76 },
  entryList: { gap: spacing.xs, marginTop: spacing.xs },
  groupTitle: { ...typography.supporting, fontWeight: '600' },
  entry: { flexDirection: 'row', alignItems: 'center', minHeight: touchTargets.android, gap: spacing.sm,
    paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
});
