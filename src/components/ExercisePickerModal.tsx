import { BookOpen, Check, ChevronDown, ChevronUp, Heart, Plus, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { FilterModal } from './FilterModal';
import { exerciseTargetLabel } from './exercise-catalog-labels';
import { Screen } from './Screen';
import { screenBottomPadding } from './screen-layout';
import { SearchField } from './SearchField';
import { StatePanel } from './StatePanel';
import { ExerciseImage } from './ExerciseImage';
import { PlanAction } from './plans/PlanPage';
import { useWorkoutKeyboardInset } from './training/use-workout-position';
import { getExerciseSourceConflict } from '@/data';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { arrangeExercisePickerRows, exerciseQuickPicks, type ExerciseQuickSource, type firstSetExerciseChoices } from '@/services/exercise-picker-service';
import { countActiveFilters, emptyFilters, filterExercises } from '@/services/filter-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CatalogExercise, ExerciseFilters } from '@/types/exercise';
import { equipmentLabel } from '@/utils/labels';

const { radii, spacing, typography } = appearanceTokens;

interface BatchExerciseSelection {
  existingIds: readonly string[];
  allowExisting?: boolean;
  autoFocus?: boolean;
  confirmLabel?: string;
  onConfirm: (ids: readonly string[]) => string | undefined | Promise<string | undefined>;
}

type ExercisePickerModalProps = {
  visible: boolean;
  title: string;
  onClose: () => void;
  exerciseOptions?: readonly CatalogExercise[];
  exerciseNotices?: ReadonlyMap<string, string>;
  starters?: ReturnType<typeof firstSetExerciseChoices>;
} & (
  | { batch: BatchExerciseSelection; selectedIds?: never; onPick?: never; closeOnPick?: never }
  | { batch?: never; selectedIds: readonly string[]; onPick: (exerciseId: string) => void; closeOnPick?: boolean }
);

const sourceLabels = { recent: '最近完成', frequent: '常练', favorites: '收藏', starter: '适合入门', all: '更多动作' };
const noIds: readonly string[] = [];
const noLogs: ReturnType<typeof selectEffectiveWorkoutLogs> = [];
type Starter = ReturnType<typeof firstSetExerciseChoices>[number];
type PickerRow = { key: string; exercise: CatalogExercise; starter?: Starter } | { key: string; source: keyof typeof sourceLabels };

export function ExercisePickerModal(props: ExercisePickerModalProps) {
  return props.visible ? <ExercisePickerContent {...props} /> : null;
}

function ExercisePickerContent({
  title,
  selectedIds = noIds,
  onClose,
  onPick,
  closeOnPick = false,
  exerciseOptions,
  exerciseNotices,
  starters,
  batch,
}: ExercisePickerModalProps) {
  const { theme: { colors } } = useAppearance();
  const isBatch = batch !== undefined;
  const catalog = useExerciseCatalog();
  const options = exerciseOptions ?? catalog.selectable;
  const logs = useUserStore((state) => isBatch ? selectEffectiveWorkoutLogs(state) : noLogs);
  const favorites = useUserStore((state) => isBatch ? state.favorites : noIds);
  const toggleFavorite = useUserStore((state) => state.toggleFavorite);
  const keyboardInset = useWorkoutKeyboardInset();
  const { height } = useWindowDimensions();
  const compact = isBatch && (height - keyboardInset < 460 || (Platform.OS === 'ios' && height < 700));
  const quick = useMemo(() => isBatch ? exerciseQuickPicks(logs, favorites, catalog) : undefined, [isBatch, catalog, favorites, logs]);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ExerciseFilters>({ ...emptyFilters });
  const [filterVisible, setFilterVisible] = useState(false);
  const [scope, setScope] = useState<'quick' | 'all'>(() => options.some(({ id }) => quick?.sourcesById.has(id)) ? 'quick' : 'all');
  const [pending, setPending] = useState<string[]>([]);
  const [showSelected, setShowSelected] = useState(false);
  const [teaching, setTeaching] = useState<string>();
  const [error, setError] = useState<string>();
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const selected = useMemo(() => new Set(isBatch ? pending : selectedIds), [isBatch, pending, selectedIds]);
  const existing = useMemo(() => new Set(batch?.existingIds), [batch?.existingIds]);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const searching = Boolean(query.trim());
  const showQuick = Boolean(batch && scope === 'quick' && !searching);
  const eligible = useMemo(() => filterExercises(options, query, filters), [options, filters, query]);
  const candidates = useMemo(() => arrangeExercisePickerRows(eligible, (exercise) => exercise.id, showQuick ? quick?.all : undefined, searching),
    [eligible, quick, searching, showQuick]);
  const activeCount = countActiveFilters(filters);
  const rows = useMemo<PickerRow[]>(() => {
    if (!showQuick) {
      if (searching || activeCount || !starters?.length) return candidates.map((exercise) => ({ key: exercise.id, exercise }));
      const byId = new Map(candidates.map((exercise) => [exercise.id, exercise]));
      const first = starters.flatMap((starter) => {
        const exercise = byId.get(starter.id);
        if (!exercise) return [];
        byId.delete(starter.id);
        return [{ key: starter.id, exercise, starter }];
      });
      const rest = Array.from(byId.values(), (exercise) => ({ key: exercise.id, exercise }));
      return first.length ? [{ key: 'heading-starter', source: 'starter' }, ...first,
        ...(rest.length ? [{ key: 'heading-all', source: 'all' } as const, ...rest] : [])] : rest;
    }
    return (['recent', 'frequent', 'favorites'] as const).flatMap((source: ExerciseQuickSource): PickerRow[] => {
      const group = candidates.filter(({ id }) => quick?.sourcesById.get(id)?.[0] === source);
      return group.length ? [{ key: `heading-${source}`, source }, ...group.map((exercise) => ({ key: exercise.id, exercise }))] : [];
    });
  }, [activeCount, candidates, quick, searching, showQuick, starters]);

  const toggleSelection = (id: string) => {
    if (submitting.current) return;
    setError(undefined);
    setPending((previous) => previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]);
  };
  const close = () => {
    if (submitting.current) return;
    Keyboard.dismiss();
    onClose();
  };
  const confirmSelection = async () => {
    if (!batch || !pending.length || submitting.current) return;
    submitting.current = true;
    setError(undefined);
    setSaving(true);
    Keyboard.dismiss();
    try {
      const message = await batch.onConfirm(pending);
      if (message) setError(message);
      else onClose();
    } catch {
      setError('未能保存所选动作，请重试。');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const closeButton = (
    <Pressable accessibilityLabel="关闭选择动作" accessibilityRole="button" disabled={saving} onPress={close}
      style={[styles.navButton, { backgroundColor: colors.surfaceRaised }]}>
      <X color={colors.textPrimary} size={21} />
    </Pressable>
  );

  return (
    <Modal animationType={batch?.autoFocus && Platform.OS === 'web' ? 'none' : 'slide'}
      onRequestClose={() => { if (teaching && !saving) setTeaching(undefined); else close(); }} presentationStyle="pageSheet" visible>
      <KeyboardAvoidingView style={[styles.viewport, { marginBottom: isBatch ? keyboardInset : 0 }]}
        behavior={isBatch && Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen modal
        footer={batch ? (
          <View style={[styles.selectionFooter, { borderColor: colors.divider }]}>
            {showSelected && pending.length ? (
              <ScrollView keyboardShouldPersistTaps="handled" style={styles.selectionList}>
                {pending.map((id) => {
                  const name = catalog.byId.get(id)?.chineseName ?? id;
                  return <Pressable key={id} accessibilityRole="button" accessibilityLabel={`从已选清单移除${name}`} disabled={saving} onPress={() => toggleSelection(id)}
                    style={[styles.selectedLine, { borderColor: colors.divider }]}>
                    <Text style={[styles.meta, styles.copy, { color: colors.textPrimary }]}>{name}</Text>
                    <X size={17} color={colors.actionPrimary} />
                  </Pressable>;
                })}
              </ScrollView>
            ) : null}
            {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.supporting, { color: colors.danger }]}>{error}</Text> : null}
            <View style={styles.selectionActions}>
              <Pressable accessibilityRole="button" accessibilityLabel={`已选 ${pending.length} 个动作，${showSelected ? '收起' : '查看'}清单`}
                accessibilityState={{ expanded: showSelected && pending.length > 0, disabled: !pending.length }}
                onPress={() => { Keyboard.dismiss(); setShowSelected(!showSelected); }} disabled={!pending.length} style={styles.selectionToggle}>
                <Text style={[styles.supporting, { color: colors.textSecondary }]}>已选 {pending.length} 个</Text>
                {pending.length ? showSelected ? <ChevronDown size={16} color={colors.actionPrimary} />
                  : <ChevronUp size={16} color={colors.actionPrimary} /> : null}
              </Pressable>
              <View style={styles.selectionConfirm}>
                <PlanAction tone="primary" disabled={saving || !pending.length} onPress={() => void confirmSelection()}>
                  {saving ? '正在保存…' : batch.confirmLabel ?? (pending.length ? `添加 ${pending.length} 个动作` : '确认添加')}
                </PlanAction>
              </View>
            </View>
          </View>
        ) : null}
      >
        {!compact ? (
          <View style={[styles.nav, { borderBottomColor: colors.divider }]}>
            <View style={styles.navSpace} />
            <Text numberOfLines={2} style={[styles.navTitle, { color: colors.textPrimary }]}>{title}</Text>
            {closeButton}
          </View>
        ) : null}
        <View style={styles.searchArea}>
          <View style={styles.searchRow}>
            <View style={styles.copy}>
              <SearchField
                autoFocus={!!batch?.autoFocus}
                filterCount={activeCount}
                onChangeText={(value) => { setQuery(value); setError(undefined); setTeaching(undefined); }}
                onFilterPress={() => setFilterVisible(true)}
                value={query}
              />
            </View>
            {compact ? closeButton : null}
          </View>
          {batch && !searching ? (
            <View style={styles.scopes}>
              {([['quick', '常用动作'], ['all', '全部动作']] as const).map(([choice, label]) => (
                <Pressable key={choice} accessibilityRole="button" accessibilityState={{ selected: choice === scope }}
                  onPress={() => { setScope(choice); setTeaching(undefined); }} style={[styles.scope, { borderColor: choice === scope ? colors.actionPrimary : colors.controlBorder }]}>
                  <Text style={[styles.supporting, { color: choice === scope ? colors.actionPrimary : colors.textSecondary }]}>{label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {!compact ? <Text style={[styles.resultCount, { color: colors.textSecondary }]}>
            {candidates.length} 个动作{!batch && selected.size ? ` · 已选 ${selected.size}` : ''}
          </Text> : null}
        </View>
        <FlatList
          automaticallyAdjustContentInsets={false}
          contentContainerStyle={styles.list}
          key={showQuick ? 'quick' : 'all'}
          data={rows}
          initialNumToRender={12}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.key}
          ListEmptyComponent={
            <StatePanel
              actionLabel={showQuick ? '查看全部动作' : '清空筛选'}
              message={showQuick
                ? quick?.all.length ? '当前筛选条件下暂无可用的常用动作。' : '完成训练或在全部动作中收藏后，可以在这里快速找到动作。'
                : '尝试更短的关键词，或减少器械、部位和难度条件。'}
              onAction={() => { if (showQuick) setScope('all'); else { setQuery(''); setFilters({ ...emptyFilters }); } }}
              title={showQuick ? '暂无符合条件的常用动作' : '没有找到匹配动作'}
            />
          }
          renderItem={({ item }) => {
            if ('source' in item) return <Text accessibilityRole="header" style={[styles.sourceHeading, { color: colors.textPrimary }]}>{sourceLabels[item.source]}</Text>;
            const { exercise, starter } = item;
            const picked = selected.has(exercise.id);
            const present = existing.has(exercise.id);
            const disabled = saving || (present && !batch?.allowExisting);
            // 网页端复选框已支持回车，空格需自行处理并阻止列表滚动。
            const webKeys = batch && !disabled && Platform.OS === 'web' ? {
              onKeyDown: (event: { key: string; repeat: boolean; preventDefault: () => void }) => {
                if (event.key !== ' ' && event.key !== 'Spacebar') return;
                event.preventDefault();
                if (!event.repeat) toggleSelection(exercise.id);
              },
            } : {};
            const favorite = favoriteSet.has(exercise.id);
            const presentLabel = present ? batch?.allowExisting ? '本次已添加' : '已在本练' : undefined;
            const tags = quick?.sourcesById.get(exercise.id)?.map((source) => sourceLabels[source]);
            const notice = [exerciseNotices?.get(exercise.id), getExerciseSourceConflict(exercise.id) && '动作资料冲突待复核']
              .filter(Boolean).join(' · ');
            const starterMeta = starter && [equipmentLabel(exercise.equipment), starter.requiresWall && '需要墙面', '新手'].filter(Boolean).join(' · ');
            const showingTeaching = !!starter && teaching === exercise.id;
            return (
              <View style={[styles.rowFrame, {
                  borderBottomColor: colors.divider, backgroundColor: picked ? colors.navigationSelectedSurface : colors.page,
                }]}
              >
                <View style={styles.row}>
                <Pressable
                  {...webKeys}
                  accessibilityLabel={disabled && presentLabel ? `${exercise.chineseName}，${presentLabel}`
                    : [`${picked ? '取消选择' : batch ? '选择' : '添加'}${exercise.chineseName}`, presentLabel].filter(Boolean).join('，')}
                  accessibilityHint={[starterMeta, notice].filter(Boolean).join('，') || undefined}
                  accessibilityRole={batch ? 'checkbox' : 'button'}
                  {...(batch ? { 'aria-checked': picked } : {})}
                  tabIndex={disabled ? -1 : 0}
                  accessibilityState={batch ? { checked: picked, disabled } : { selected: picked }}
                  disabled={disabled}
                  onPress={() => {
                    if (batch) toggleSelection(exercise.id);
                    else if (onPick) {
                      onPick(exercise.id);
                      if (closeOnPick) onClose();
                    }
                  }}
                  style={styles.rowChoice}
                >
                  {!starter && <ExerciseImage containerStyle={styles.thumbnail} exercise={exercise} fallbackIconSize={20} />}
                  <View style={styles.copy}>
                    <Text style={[styles.name, { color: colors.textPrimary }]}>{exercise.chineseName}</Text>
                    <Text numberOfLines={2} style={[styles.meta, { color: colors.textSecondary }]}>
                      {starterMeta || [exercise.name, exerciseTargetLabel(exercise), equipmentLabel(exercise.equipment), 'source' in exercise ? '自定义' : ''].filter(Boolean).join(' · ')}
                    </Text>
                    {notice || presentLabel || tags?.length ? <Text style={[styles.supporting, { color: colors.actionPrimary }]}>
                      {[notice, presentLabel, ...(tags ?? [])].filter(Boolean).join(' · ')}
                    </Text> : null}
                  </View>
                  {disabled ? null : picked ? <Check color={colors.actionPrimary} size={18} /> : <Plus color={colors.textSecondary} size={18} />}
                </Pressable>
                {starter ? <Pressable accessibilityRole="button" accessibilityLabel={`${showingTeaching ? '收起' : '查看'}教学，${exercise.chineseName}`}
                  accessibilityState={{ expanded: showingTeaching, disabled: saving }} aria-expanded={showingTeaching} disabled={saving}
                  onPress={() => { Keyboard.dismiss(); setTeaching(showingTeaching ? undefined : exercise.id); }} style={styles.teachingToggle}>
                  <BookOpen color={colors.actionPrimary} size={16} accessible={false} />
                  <Text style={[styles.supporting, { color: colors.actionPrimary }]}>{showingTeaching ? '收起教学' : '看教学'}</Text>
                </Pressable> : batch ? <Pressable accessibilityRole="button" accessibilityLabel={`${favorite ? '取消收藏' : '收藏'}${exercise.chineseName}`}
                  disabled={saving} accessibilityState={{ selected: favorite }} onPress={() => toggleFavorite(exercise.id)} style={styles.favorite}>
                  <Heart size={18} color={colors.actionPrimary} fill={favorite ? colors.actionPrimary : 'none'} />
                </Pressable> : null}
                </View>
                {showingTeaching && <View style={[styles.teaching, { backgroundColor: colors.surfaceRaised }]}>
                  <Text accessibilityRole="header" style={[typography.label, { color: colors.textSecondary }]}>原始中文步骤</Text>
                  {starter.steps.map((step, index) => <Text key={index} style={[styles.supporting, { color: colors.textPrimary }]}>{index + 1}. {step}</Text>)}
                  {!picked && <PlanAction disabled={disabled} onPress={() => { toggleSelection(exercise.id); setTeaching(undefined); }}>选择此动作</PlanAction>}
                </View>}
              </View>
            );
          }}
          windowSize={5}
        />
        <FilterModal
          filters={filters}
          onChange={setFilters}
          onClose={() => setFilterVisible(false)}
          visible={filterVisible}
        />
      </Screen>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  nav: { minHeight: 56, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, borderBottomWidth: 1 },
  navTitle: { ...typography.section, flex: 1, textAlign: 'center' },
  navButton: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  navSpace: { width: 44 },
  searchArea: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  resultCount: { ...typography.supporting, marginTop: spacing.sm, textAlign: 'right' },
  supporting: typography.supporting,
  scopes: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  scope: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: 'center', borderWidth: 1, borderRadius: radii.small },
  sourceHeading: { ...typography.section, paddingVertical: spacing.sm },
  list: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: screenBottomPadding() },
  rowFrame: { borderBottomWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, gap: spacing.xs },
  rowChoice: { flex: 1, minWidth: 0, minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  thumbnail: { width: 52, height: 52, borderRadius: radii.control },
  copy: { flex: 1, minWidth: 0 },
  name: { ...typography.body, fontWeight: '600' },
  meta: { ...typography.supporting, marginTop: spacing.xs },
  favorite: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  teachingToggle: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs, flexDirection: 'row', gap: spacing.xs },
  teaching: { padding: spacing.sm, marginBottom: spacing.sm, borderRadius: radii.control, gap: spacing.xs },
  selectionFooter: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs },
  selectionActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  selectionToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  selectionConfirm: { minWidth: 125, flexGrow: 1 },
  selectionList: { maxHeight: 112 },
  selectedLine: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
});
