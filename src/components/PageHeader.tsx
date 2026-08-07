import { ArrowLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, spacing, typography } from '@/theme/tokens';

interface PageHeaderProps {
  title: string;
  onBack: () => void;
  actions?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** 二级页面统一页头：标题始终相对屏幕居中，不受左右操作区宽度影响。 */
export function PageHeader({ title, onBack, actions, style }: PageHeaderProps) {
  return (
    <View style={[styles.header, style]}>
      <Pressable accessibilityLabel="返回" onPress={onBack} style={styles.back}>
        <ArrowLeft color={colors.text} size={21} />
      </Pressable>
      <Text numberOfLines={1} pointerEvents="none" style={styles.title}>{title}</Text>
      {actions ? <View style={styles.actions}>{actions}</View> : <View style={styles.placeholder} />}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { height: 46, flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md, position: 'relative' },
  back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  title: { ...typography.label, color: colors.textMuted, fontSize: 13, position: 'absolute', left: 52, right: 52, textAlign: 'center' },
  actions: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', zIndex: 1 },
  placeholder: { width: 42 },
});
