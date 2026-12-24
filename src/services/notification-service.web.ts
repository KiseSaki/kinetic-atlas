import { initialPlanReminderSnapshot, type PlanReminderSettings } from './plan-reminder-state';
import type { WorkoutRestNotification } from './workout-rest-reminders';

/** 系统本地提醒当前只在 Android 提供。 */
export function supportsPlanReminders(): boolean { return false; }

export const planReminderSettings: PlanReminderSettings = {
  getSnapshot: () => initialPlanReminderSnapshot,
  getServerSnapshot: () => initialPlanReminderSnapshot,
  subscribe: () => () => undefined,
  async run() { return { ok: false, message: '当前平台不支持计划提醒。' }; },
};

export function supportsWorkoutRestNotifications(): boolean { return false; }

export function supportsWorkoutRestFeedback(): boolean { return false; }

export async function enableWorkoutRestNotifications(): Promise<boolean> { return false; }

export async function reconcileWorkoutRestNotification(_rest: WorkoutRestNotification | null): Promise<void> {}

export function playWorkoutRestFeedback(): void {}
