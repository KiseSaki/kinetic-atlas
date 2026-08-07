import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { ACHIEVEMENT_DEFS, type AchievementDef } from '@/types/achievements';

/**
 * 成就解锁提示：订阅 store 中的待展示队列，以顶部横幅 toast 形式展示，
 * 展示后自动消失并消费队列。只作轻量正向反馈，不打断当前操作。
 */
export function AchievementToast() {
  const queue = useUserStore((state) => state.achievementToastQueue);
  const clearQueue = useUserStore((state) => state.clearAchievementToast);
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!queue.length) return;
    opacity.setValue(0);
    Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    const timer = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(() => {
        clearQueue();
      });
    }, 3400);
    return () => clearTimeout(timer);
  }, [queue, opacity, clearQueue]);

  if (!queue.length) return null;

  const defs = queue
    .map((id) => ACHIEVEMENT_DEFS.find((def) => def.id === id))
    .filter((def): def is AchievementDef => def !== undefined);

  return (
    <Animated.View pointerEvents="none" style={[styles.wrap, { opacity }]}>
      {defs.map((item) => (
        <View key={item.id} style={styles.toast}>
          <Text style={styles.emoji}>{item.emoji}</Text>
          <View style={styles.copy}>
            <Text style={styles.title}>解锁成就</Text>
            <Text style={styles.name}>{item.name}</Text>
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
    borderRadius: radii.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.signal,
  },
  emoji: { fontSize: 22 },
  copy: { flex: 1 },
  title: { ...typography.data, color: colors.signal, fontSize: 10 },
  name: { ...typography.title, color: colors.text, fontSize: 14, marginTop: 2 },
});
