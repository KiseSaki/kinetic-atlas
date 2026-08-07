import { CircleAlert, Dumbbell, WifiOff } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@/theme/tokens';

interface StatePanelProps {
  kind?: 'empty' | 'error' | 'offline';
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function StatePanel({ kind = 'empty', title, message, actionLabel, onAction }: StatePanelProps) {
  const Icon = kind === 'error' ? CircleAlert : kind === 'offline' ? WifiOff : Dumbbell;
  return (
    <View style={styles.panel}>
      <View style={styles.iconWrap}><Icon color={colors.signal} size={28} /></View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.message}>{message}</Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} style={styles.action}><Text style={styles.actionText}>{actionLabel}</Text></Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { margin: spacing.xl, padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface },
  iconWrap: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.signalSoft, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md },
  title: { ...typography.title, color: colors.text, fontSize: 18, textAlign: 'center' },
  message: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: spacing.sm, maxWidth: 320 },
  action: { marginTop: spacing.lg, height: 42, paddingHorizontal: spacing.xl, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  actionText: { ...typography.label, color: colors.ink, fontSize: 13 },
});
