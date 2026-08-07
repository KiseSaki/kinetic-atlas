import { StyleSheet, View } from 'react-native';
import { colors } from '@/theme/tokens';

interface StepIndicatorProps {
  /** 当前步骤索引（0 起） */
  current: number;
  /** 总步骤数 */
  total: number;
}

/** 引导流程顶部步骤指示器，用圆点表示进度 */
export function StepIndicator({ current, total }: StepIndicatorProps) {
  return (
    <View style={styles.container} accessibilityRole="progressbar" accessibilityLabel={`第 ${current + 1} 步，共 ${total} 步`}>
      {Array.from({ length: total }, (_, index) => (
        <View
          key={index}
          style={[styles.dot, index <= current ? styles.dotActive : styles.dotInactive]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  dot: { height: 6, borderRadius: 3 },
  dotActive: { flex: 1, backgroundColor: colors.signal },
  dotInactive: { flex: 1, backgroundColor: colors.border },
});
