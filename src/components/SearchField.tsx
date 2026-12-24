import { Search, SlidersHorizontal, X } from 'lucide-react-native';
import { useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useContentReveal } from '@/hooks/use-content-reveal';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens, spacing } from '@/theme/tokens';

interface SearchFieldProps {
  value: string;
  onChangeText: (value: string) => void;
  onSubmit?: () => void;
  onFilterPress?: () => void;
  filterCount?: number;
  placeholder?: string;
  autoFocus?: boolean;
  emphasized?: boolean;
  reducedMotion?: boolean;
}

export function SearchField({
  value,
  onChangeText,
  onSubmit,
  onFilterPress,
  filterCount = 0,
  placeholder = '搜索动作、肌肉或器械',
  autoFocus = false,
  emphasized = false,
  reducedMotion = false,
}: SearchFieldProps) {
  const { colors, scheme } = useScreenTheme();
  const [focused, setFocused] = useState(false);
  const focusReveal = useContentReveal(focused ? 'focused' : '', emphasized && focused && !reducedMotion, appearanceTokens.motion.press);
  const filterSelected = filterCount > 0;
  const filterColor = filterSelected ? colors.onActionPrimary : colors.textPrimary;
  return (
    <View style={[styles.wrapper, {
      borderColor: focused && !emphasized ? colors.focusRing : emphasized ? colors.surfaceRaised : colors.controlBorder,
      backgroundColor: emphasized ? colors.surfaceRaised : colors.surfaceInset,
    }]}>
      {emphasized && focused && (
        <Animated.View pointerEvents="none" style={[styles.focusOutline, {
          borderColor: colors.focusRing,
          opacity: reducedMotion ? 1 : focusReveal.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
        }]} />
      )}
      <Search color={focused ? colors.actionPrimary : colors.textSecondary} size={20} strokeWidth={2.2} accessible={false} />
      <TextInput
        accessibilityLabel="搜索动作"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        keyboardAppearance={scheme}
        onBlur={() => setFocused(false)}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        returnKeyType="search"
        selectionColor={colors.actionPrimary}
        style={[styles.input, { color: colors.textPrimary }]}
        value={value}
      />
      {value ? (
        <Pressable
          accessibilityLabel="清空搜索"
          accessibilityRole="button"
          onPress={() => onChangeText('')}
          style={({ pressed }) => [styles.action, emphasized && pressed && { backgroundColor: colors.surfaceInset }]}
        >
          <X color={colors.textSecondary} size={18} />
        </Pressable>
      ) : null}
      {onFilterPress ? (
        <Pressable
          accessibilityLabel={`筛选${filterCount ? `，已选 ${filterCount} 项` : ''}`}
          accessibilityRole="button"
          accessibilityState={{ selected: filterSelected }}
          aria-pressed={filterSelected}
          onPress={onFilterPress}
          style={({ pressed }) => [styles.action, {
            backgroundColor: filterSelected ? colors.actionPrimary : emphasized ? (pressed ? colors.surfaceInset : 'transparent') : colors.surfaceRaised,
          }, emphasized && pressed && styles.pressed]}
        >
          <SlidersHorizontal color={filterColor} size={19} accessible={false} />
          {filterSelected && <Text style={[appearanceTokens.typography.label, { color: filterColor }]}>{filterCount}</Text>}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderWidth: 1,
    borderRadius: appearanceTokens.radii.control, paddingLeft: spacing.md, paddingRight: spacing.xs,
  },
  input: { ...appearanceTokens.typography.body, flex: 1, minWidth: 0 },
  focusOutline: { ...StyleSheet.absoluteFill, margin: -1, borderWidth: 2, borderRadius: appearanceTokens.radii.control },
  pressed: { opacity: 0.68 },
  action: {
    minWidth: appearanceTokens.touchTargets.android, minHeight: appearanceTokens.touchTargets.android,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs,
    borderRadius: appearanceTokens.radii.small, paddingHorizontal: spacing.xs,
  },
});
