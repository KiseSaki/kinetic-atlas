import { useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

export function useContentReveal(
  changeKey: string, enabled: boolean, duration: number, animateOnMount = false,
) {
  const [progress] = useState(() => new Animated.Value(enabled && animateOnMount ? 0 : 1));
  const previousKey = useRef(animateOnMount ? undefined : changeKey);

  useLayoutEffect(() => {
    const changed = previousKey.current !== changeKey;
    previousKey.current = changeKey;
    if (!enabled) {
      progress.setValue(1);
      return;
    }
    if (!changed) return;

    progress.setValue(0);
    const motion = Animated.timing(progress, {
      toValue: 1, duration, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web',
    });
    motion.start();
    return () => {
      motion.stop();
      progress.setValue(1);
    };
  }, [changeKey, duration, enabled, progress]);

  return progress;
}
