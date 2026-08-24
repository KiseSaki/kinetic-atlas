import { Check, Plus, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FilterModal } from './FilterModal';
import { SearchField } from './SearchField';
import { StatePanel } from './StatePanel';
import { ExerciseImage } from './ExerciseImage';
import { exercises } from '@/data';
import { countActiveFilters, emptyFilters, filterExercises } from '@/services/filter-service';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { ExerciseFilters } from '@/types/exercise';
import { equipmentLabel, targetLabel } from '@/utils/labels';

interface ExercisePickerModalProps {
  visible: boolean;
  title: string;
  selectedIds: string[];
  onClose: () => void;
  onPick: (exerciseId: string) => void;
  closeOnPick?: boolean;
}

export function ExercisePickerModal({
  visible,
  title,
  selectedIds,
  onClose,
  onPick,
  closeOnPick = false,
}: ExercisePickerModalProps) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ExerciseFilters>({ ...emptyFilters });
  const [filterVisible, setFilterVisible] = useState(false);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const candidates = useMemo(() => filterExercises(exercises, query, filters), [filters, query]);
  const activeCount = countActiveFilters(filters);

  const close = () => {
    setQuery('');
    setFilters({ ...emptyFilters });
    setFilterVisible(false);
    onClose();
  };

  return (
    <Modal animationType="slide" onRequestClose={close} presentationStyle="pageSheet" visible={visible}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.nav}>
          <View style={styles.navSpace} />
          <Text numberOfLines={1} style={styles.navTitle}>{title}</Text>
          <Pressable accessibilityLabel="关闭选择动作" accessibilityRole="button" onPress={close} style={styles.navButton}>
            <X color={colors.text} size={21} />
          </Pressable>
        </View>
        <View style={styles.searchArea}>
          <SearchField
            filterCount={activeCount}
            onChangeText={setQuery}
            onFilterPress={() => setFilterVisible(true)}
            value={query}
          />
          <Text style={styles.resultCount}>{candidates.length} 个动作{selected.size ? ` · 已选 ${selected.size}` : ''}</Text>
        </View>
        <FlatList
          contentContainerStyle={styles.list}
          data={candidates}
          initialNumToRender={12}
          keyboardDismissMode="on-drag"
          keyExtractor={(item) => item.id}
          ListEmptyComponent={
            <StatePanel
              actionLabel="清空筛选"
              message="尝试更短的关键词，或减少器械、部位和难度条件。"
              onAction={() => { setQuery(''); setFilters({ ...emptyFilters }); }}
              title="没有找到匹配动作"
            />
          }
          renderItem={({ item }) => {
            const picked = selected.has(item.id);
            return (
              <Pressable
                accessibilityLabel={picked ? `取消选择${item.chineseName}` : `添加${item.chineseName}`}
                accessibilityRole="button"
                onPress={() => {
                  onPick(item.id);
                  if (closeOnPick) close();
                }}
                style={[styles.row, picked && styles.rowSelected]}
              >
                <ExerciseImage containerStyle={styles.thumbnail} exercise={item} fallbackIconSize={20} />
                <View style={styles.copy}>
                  <Text style={styles.name}>{item.chineseName}</Text>
                  <Text numberOfLines={1} style={styles.meta}>{item.name} · {targetLabel(item.target)} · {equipmentLabel(item.equipment)}</Text>
                </View>
                {picked ? <Check color={colors.signal} size={18} /> : <Plus color={colors.textMuted} size={18} />}
              </Pressable>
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
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ink },
  nav: { height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  navTitle: { ...typography.label, color: colors.text, fontSize: 14, flex: 1, textAlign: 'center' },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navSpace: { width: 42 },
  searchArea: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  resultCount: { ...typography.data, color: colors.textDim, fontSize: 10, marginTop: spacing.sm, textAlign: 'right' },
  list: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xxl },
  row: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowSelected: { backgroundColor: colors.surfaceMuted },
  thumbnail: { width: 52, height: 52, borderRadius: radii.md },
  copy: { flex: 1, minWidth: 0 },
  name: { ...typography.label, color: colors.text, fontSize: 14 },
  meta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
