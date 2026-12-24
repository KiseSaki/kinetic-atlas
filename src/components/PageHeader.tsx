import { ArrowLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { iconSizes, radii, spacing, touchTargets, typography } = appearanceTokens;

interface PageHeaderProps {
  title: string;
  description?: string | undefined;
  onBack: () => void;
  actions?: ReactNode;
  style?: StyleProp<ViewStyle>;
  stacked?: boolean;
}

export function PageHeader({ title, description, onBack, actions, style, stacked = false }: PageHeaderProps) {
  const { colors } = useScreenTheme();
  return (
    <View style={[styles.header, stacked && styles.stacked, style]}>
      <Pressable
        accessibilityLabel="返回"
        accessibilityRole="button"
        onPress={onBack}
        style={({ pressed }) => [styles.back, { backgroundColor: pressed ? colors.surfaceRaised : colors.surfaceInset }]}
      >
        <ArrowLeft color={colors.textPrimary} size={iconSizes.navigation} accessible={false} />
      </Pressable>
      <Text
        accessibilityRole="header"
        pointerEvents="none"
        style={[typography.title, !stacked && styles.rowTitle, !stacked && !!actions && styles.titleWithActions, { color: colors.textPrimary }]}
      >
        {title}
      </Text>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
      {description ? <Text style={[styles.description, { color: colors.textSecondary }]}>{description}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    minHeight: touchTargets.android, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    gap: spacing.md, marginBottom: spacing.lg,
  },
  stacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'flex-start', gap: spacing.sm, marginBottom: 0 },
  back: {
    minWidth: touchTargets.android, minHeight: touchTargets.android,
    borderRadius: radii.control, alignItems: 'center', justifyContent: 'center',
  },
  rowTitle: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  titleWithActions: { flexBasis: 120 },
  actions: { marginLeft: 'auto', maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  description: { ...typography.supporting, width: '100%' },
});
