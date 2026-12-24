import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { ACHIEVEMENT_DEFS, type AchievementDef } from '@/types/achievements';

const { radii, spacing, typography } = appearanceTokens;

/**
 * 成就解锁提示：订阅 store 中的待展示队列，以顶部横幅 toast 形式展示，
 * 展示后自动消失并消费队列。只作轻量正向反馈，不打断当前操作。
 */
export function AchievementToast() {
  const { theme: { colors } } = useAppearance();
  const queue = useUserStore((state) => state.achievementToastQueue);
  const isWorkoutSaving = useUserStore((state) => state.pendingWorkoutSave !== null);
  const clearQueue = useUserStore((state) => state.clearAchievementToast);
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (isWorkoutSaving || !queue.length) return;
    opacity.setValue(0);
    Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    const timer = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(({ finished }) => {
        const state = useUserStore.getState();
        if (finished && state.pendingWorkoutSave === null && state.achievementToastQueue === queue) clearQueue();
      });
    }, 3400);
    return () => {
      clearTimeout(timer);
      opacity.stopAnimation();
    };
  }, [queue, opacity, clearQueue, isWorkoutSaving]);

  if (isWorkoutSaving || !queue.length) return null;

  const defs = queue
    .map((id) => ACHIEVEMENT_DEFS.find((def) => def.id === id))
    .filter((def): def is AchievementDef => def !== undefined);

  return (
    <Animated.View pointerEvents="none" style={[styles.wrap, { opacity }]}>
      {defs.map((item) => (
        <View key={item.id} style={[styles.toast, { backgroundColor: colors.surfaceRaised, borderColor: colors.success }]}>
          <Text style={styles.emoji}>{item.emoji}</Text>
          <View style={styles.copy}>
            <Text style={[typography.label, { color: colors.success }]}>解锁成就</Text>
            <Text style={[typography.body, { color: colors.textPrimary }]}>{item.name}</Text>
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 56,
    left: spacing.lg,
    right: spacing.lg,
    zIndex: 1000,
    gap: spacing.sm,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.panel,
    borderWidth: 1,
  },
  emoji: { fontSize: 22 },
  copy: { flex: 1 },
});
