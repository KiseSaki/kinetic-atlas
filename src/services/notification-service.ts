import { Platform } from 'react-native';
import type { TrainingPlan } from '@/types/training';

/**
 * Android 本地训练提醒服务。
 * 使用 expo-notifications 发送系统级本地通知，不经过 FCM/APNs。
 * 提醒与周期推进完全解耦，仅作轻量提示。
 */

export const REMINDER_NOTIFICATION_ID = 'kinetic-atlas-reminder';
export const REMINDER_CHANNEL_ID = 'training-reminders';

/** 获取通知权限状态，不主动请求；Android 13+ 默认授予。 */
export async function getReminderPermissions(): Promise<{ granted: boolean; canAskAgain: boolean }> {
  if (Platform.OS !== 'android') {
    return { granted: true, canAskAgain: true };
  }
  try {
    const { getPermissionsAsync } = await import('expo-notifications');
    const perm = await getPermissionsAsync();
    return { granted: perm.granted, canAskAgain: perm.canAskAgain };
  } catch {
    return { granted: false, canAskAgain: true };
  }
}

/** 请求通知权限，首次展示说明用途，不强制开启。 */
export async function requestReminderPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  try {
    const { requestPermissionsAsync, AndroidImportance } = await import('expo-notifications');
    const result = await requestPermissionsAsync({
      android: { importance: AndroidImportance.DEFAULT },
    });
    return result.granted;
  } catch {
    return false;
  }
}

/** 为 Android 创建或确保通知渠道存在。 */
export async function ensureReminderChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const { setNotificationChannelAsync, AndroidImportance } = await import('expo-notifications');
    await setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
      name: '训练提醒',
      importance: AndroidImportance.DEFAULT,
      description: '周期训练打卡轻量提醒，不关联具体课程或医疗建议。',
    });
  } catch {
    // 渠道创建失败不阻塞主流程
  }
}

export interface ReminderConfig {
  hour: number;
  minute: number;
  enabled: boolean;
}

/** 校验提醒时间是否合法（0–23 时，0–59 分）。 */
export function isValidReminderTime(hour: number, minute: number): boolean {
  return Number.isInteger(hour) && hour >= 0 && hour <= 23
    && Number.isInteger(minute) && minute >= 0 && minute <= 59;
}

/** 为多个计划生成每日定时提醒。
 *  每个启用的计划独立生成一条每日通知，可在 Android 通知栏看到多条提示。 */
export async function scheduleReminders(plans: TrainingPlan[], config: Omit<ReminderConfig, 'enabled'>): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (!isValidReminderTime(config.hour, config.minute)) return;
  try {
    // 先取消旧提醒再创建新的
    await cancelAllReminders();
    const n = await import('expo-notifications');

    for (let index = 0; index < plans.length; index += 1) {
      const plan = plans[index];
      if (!plan?.reminderEnabled) continue;
      if (plan.archivedAt) continue;

      const identifier = `${REMINDER_NOTIFICATION_ID}-${plan.id}`;
      await n.scheduleNotificationAsync({
        identifier,
        content: {
          title: 'Kinetic Atlas',
          body: '今天练得更好——打开 Kinetic Atlas 看看下一练',
          data: { planId: plan.id, type: 'reminder' },
        },
        trigger: {
          type: n.SchedulableTriggerInputTypes.DAILY,
          hour: config.hour,
          minute: config.minute,
          channelId: REMINDER_CHANNEL_ID,
        },
      });
    }
  } catch {
    // 提醒设置失败不阻塞主流程
  }
}

/** 取消所有训练提醒。 */
export async function cancelAllReminders(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const { cancelAllScheduledNotificationsAsync } = await import('expo-notifications');
    await cancelAllScheduledNotificationsAsync();
  } catch {
    // 取消失败不阻塞主流程
  }
}

/** 发送一条即时测试通知，让用户确认通知能正常到达。 */
export async function sendTestNotification(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const { scheduleNotificationAsync } = await import('expo-notifications');
    await scheduleNotificationAsync({
      content: {
        title: 'Kinetic Atlas',
        body: '这是一条测试提醒。如果收到说明通知配置正常——训练提醒不包含医疗诊断或治疗承诺。',
        data: { type: 'test' },
      },
      trigger: null, // 立即触发
    });
  } catch {
    // 测试通知失败不阻塞主流程
  }
}
