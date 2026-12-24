import AsyncStorage from '@react-native-async-storage/async-storage';
import type { WorkoutRestSegment } from '@/types/training';

const preferenceKey = 'kinetic-atlas-workout-rest-reminders-v1';
const feedbackKey = 'kinetic-atlas-workout-rest-feedback-v1';
const maxTimerDelay = 2_147_483_647;

interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export interface WorkoutRestNotification {
  draftId: string;
  restId: string;
  deadline: number;
}

export function workoutRestNotification(draftId: string, rest: WorkoutRestSegment): WorkoutRestNotification | null {
  const deadline = Date.parse(rest.startedAt) + (rest.targetSeconds + rest.addedSeconds) * 1000;
  return Number.isFinite(new Date(deadline).getTime()) ? { draftId, restId: rest.id, deadline } : null;
}

export function workoutRestNotificationKey({ draftId, restId }: WorkoutRestNotification): string {
  return JSON.stringify([draftId, restId]);
}

/** 设备开关不进入训练数据、备份或同步。 */
export function createWorkoutRestReminderPreference(storage: Storage) {
  let enabled: boolean | null = null;
  let restoration: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  function publish(value: boolean) {
    if (enabled === value) return;
    enabled = value;
    for (const listener of listeners) listener();
  }

  function restore() {
    restoration ??= storage.getItem(preferenceKey).then((value) => publish(value === 'true'), () => publish(false));
    return restoration;
  }

  return {
    getSnapshot: () => enabled,
    getServerSnapshot: () => null,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    restore,
    async setEnabled(value: boolean) {
      await restore();
      await storage.setItem(preferenceKey, String(value));
      publish(value);
    },
  };
}

export const workoutRestReminderPreference = createWorkoutRestReminderPreference(AsyncStorage);

/** 同一休息段在前台最多反馈一次。重启沿用本机最后已反馈的段。 */
export function createWorkoutRestFeedback(storage: Storage, play: (isCurrent: () => boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let lastFeedback: string | undefined;

  function stop() {
    generation += 1;
    clearTimeout(timer);
  }

  function update(rest: WorkoutRestNotification | null, foreground: boolean) {
    stop();
    // 已在后台结束的休息只恢复倒计时状态，回前台或重启时不补震。
    if (!rest || !foreground || rest.deadline <= Date.now()) return;
    const key = workoutRestNotificationKey(rest);
    if (lastFeedback === key) return;
    const current = generation;

    function checkDeadline(deadline: number) {
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        timer = setTimeout(() => checkDeadline(deadline), Math.min(remaining, maxTimerDelay));
        return;
      }
      void storage.getItem(feedbackKey).catch(() => null).then((seen) => {
        if (generation !== current) return;
        lastFeedback = key;
        if (seen === key) return;
        void storage.setItem(feedbackKey, key).catch(() => undefined);
        // 触觉模块也可能异步加载，暂停或重排后不得补震。
        play(() => generation === current);
      });
    }

    checkDeadline(rest.deadline);
  }

  return { update, stop };
}
