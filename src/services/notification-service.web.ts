import type { TrainingPlan } from '@/types/training';

/**
 * Web 端空实现。训练提醒仅 Android 平台可用。
 */

export const REMINDER_NOTIFICATION_ID = 'kinetic-atlas-reminder';
export const REMINDER_CHANNEL_ID = 'training-reminders';

export async function getReminderPermissions(): Promise<{ granted: boolean; canAskAgain: boolean }> {
  return { granted: false, canAskAgain: false };
}

export async function requestReminderPermissions(): Promise<boolean> {
  return false;
}

export async function ensureReminderChannel(): Promise<void> {}

export function isValidReminderTime(hour: number, minute: number): boolean {
  return Number.isInteger(hour) && hour >= 0 && hour <= 23
    && Number.isInteger(minute) && minute >= 0 && minute <= 59;
}

export interface ReminderConfig {
  hour: number;
  minute: number;
  enabled: boolean;
}

export async function scheduleReminders(_plans: TrainingPlan[], _config: Omit<ReminderConfig, 'enabled'>): Promise<void> {}

export async function cancelAllReminders(): Promise<void> {}

export async function sendTestNotification(): Promise<void> {}
