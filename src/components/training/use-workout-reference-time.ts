import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';

/** 参考按本地日历日计算。返回页面、切回前台或跨日时更新，不跟随训练秒表反复查询。 */
export function useWorkoutReferenceTime() {
  const [now, setNow] = useState(() => new Date().toISOString());
  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const current = new Date();
      setNow(current.toISOString());
      const next = new Date(current);
      next.setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, Math.max(1000, next.getTime() - current.getTime()));
    };
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, []));
  return { now, refresh: () => setNow(new Date().toISOString()) };
}
