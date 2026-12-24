import { StyleSheet, View } from 'react-native';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

interface StepIndicatorProps {
  /** 当前步骤索引（0 起） */
  current: number;
  /** 总步骤数 */
  total: number;
}

/** 引导流程顶部步骤指示器，用圆点表示进度 */
export function StepIndicator({ current, total }: StepIndicatorProps) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.container} accessibilityRole="progressbar" accessibilityLabel="首次引导进度"
      accessibilityValue={{ min: 1, max: total, now: current + 1, text: `第 ${current + 1} 步，共 ${total} 步` }}
      aria-valuemin={1} aria-valuemax={total} aria-valuenow={current + 1} aria-valuetext={`第 ${current + 1} 步，共 ${total} 步`}>
      {Array.from({ length: total }, (_, index) => (
        <View
          key={index}
          style={[styles.dot, { backgroundColor: index <= current ? colors.actionPrimary : colors.divider }]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, flexDirection: 'row', gap: appearanceTokens.spacing.xs, alignItems: 'center' },
  dot: { flex: 1, height: 4, borderRadius: appearanceTokens.radii.pill },
});
