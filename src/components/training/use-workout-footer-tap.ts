import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';
import type { GestureResponderEvent } from 'react-native';

// Web 读屏点击的 detail 为 0，键盘激活和原生无障碍点击也没有触点。
function isPhysicalTap(event?: GestureResponderEvent) {
  const input = event?.nativeEvent as (GestureResponderEvent['nativeEvent'] & { detail?: number }) | undefined;
  return !!input?.changedTouches?.length || (event?.type === 'click' && (input?.detail ?? 0) > 0);
}

/** 只保护当前页底部同一位置的连续点按，离开页面立即释放。 */
export function useWorkoutFooterTap() {
  const release = useRef<(() => void) | null>(null);
  useFocusEffect(useCallback(() => () => { release.current?.(); }, []));

  const isRepeat = (event: GestureResponderEvent) => !!release.current && isPhysicalTap(event);
  const hold = (event?: GestureResponderEvent) => {
    if (!isPhysicalTap(event)) return;
    release.current?.();
    return new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        release.current = null;
        resolve();
      };
      const timer = setTimeout(finish, 280);
      release.current = finish;
    });
  };
  return { hold, isRepeat };
}
