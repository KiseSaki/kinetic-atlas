import { CircleAlert, Dumbbell, WifiOff } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from '@/components/shared/ActionButton';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens, spacing } from '@/theme/tokens';

interface StatePanelProps {
  kind?: 'loading' | 'empty' | 'error' | 'offline';
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionTone?: 'primary' | 'danger';
  actionDisabled?: boolean;
}

export function StatePanel({
  kind = 'empty', title, message, actionLabel, onAction, actionTone = 'primary', actionDisabled = false,
}: StatePanelProps) {
  const { colors } = useScreenTheme();
  const loading = kind === 'loading';
  const Icon = kind === 'error' ? CircleAlert : kind === 'offline' ? WifiOff : Dumbbell;
  const iconColor = kind === 'error' ? colors.danger : colors.actionPrimary;
  return (
    <View style={styles.panel}>
      <View style={styles.iconWrap}>
        {loading ? <ActivityIndicator color={iconColor} accessible={false} /> : <Icon color={iconColor} size={28} accessible={false} />}
      </View>
      <View accessibilityLiveRegion={kind === 'empty' ? undefined : 'polite'} style={styles.copy}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
        {message ? <Text style={[styles.message, { color: colors.textSecondary }]}>{message}</Text> : null}
      </View>
      {actionLabel && onAction ? (
        <ActionButton style={styles.action} tone={actionTone} disabled={actionDisabled} onPress={onAction}>{actionLabel}</ActionButton>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: spacing.lg, paddingVertical: spacing.xxl, alignItems: 'center' },
  iconWrap: { minHeight: 32, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md },
  copy: { width: '100%', maxWidth: 360, gap: spacing.sm },
  title: { ...appearanceTokens.typography.section, textAlign: 'center' },
  message: { ...appearanceTokens.typography.body, textAlign: 'center' },
  action: { marginTop: spacing.lg, paddingHorizontal: spacing.xl },
});
