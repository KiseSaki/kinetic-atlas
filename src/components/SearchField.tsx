import { Search, SlidersHorizontal, X } from 'lucide-react-native';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { colors, radii, spacing, typography } from '@/theme/tokens';

interface SearchFieldProps {
  value: string;
  onChangeText: (value: string) => void;
  onSubmit?: () => void;
  onFilterPress?: () => void;
  filterCount?: number;
  placeholder?: string;
  autoFocus?: boolean;
}

export function SearchField({
  value,
  onChangeText,
  onSubmit,
  onFilterPress,
  filterCount = 0,
  placeholder = '搜索动作、肌肉或器械',
  autoFocus = false,
}: SearchFieldProps) {
  return (
    <View style={styles.wrapper}>
      <Search color={colors.textMuted} size={20} strokeWidth={2.2} />
      <TextInput
        accessibilityLabel="搜索动作"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.textDim}
        returnKeyType="search"
        style={styles.input}
        value={value}
      />
      {value ? (
        <Pressable accessibilityLabel="清空搜索" accessibilityRole="button" hitSlop={8} onPress={() => onChangeText('')}>
          <X color={colors.textMuted} size={18} />
        </Pressable>
      ) : null}
      {onFilterPress ? (
        <Pressable
          accessibilityLabel={`筛选${filterCount ? `，已选 ${filterCount} 项` : ''}`}
          accessibilityRole="button"
          onPress={onFilterPress}
          style={[styles.filter, filterCount > 0 && styles.filterActive]}
        >
          <SlidersHorizontal color={filterCount ? colors.ink : colors.text} size={19} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
  },
  input: { ...typography.body, flex: 1, color: colors.text, fontSize: 15, minWidth: 0 },
  filter: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  filterActive: { backgroundColor: colors.signal },
});
