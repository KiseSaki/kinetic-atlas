import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NotificationRequest } from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import {
  defaultReminderTime, formatReminderTime, initialPlanReminderSnapshot, isValidReminderTime,
  type PlanReminderCommand, type PlanReminderSettings, type PlanReminderSnapshot, type ReminderConfig,
} from './plan-reminder-state';
import { workoutRestNotificationKey, type WorkoutRestNotification } from './workout-rest-reminders';

/**
 * Android 本地训练提醒服务。
 * 使用 expo-notifications 发送系统级本地通知，不经过 FCM/APNs。
 * 提醒与周期推进完全解耦，仅作轻量提示。
 */

export const REMINDER_NOTIFICATION_ID = 'kinetic-atlas-reminder';
export const REMINDER_CHANNEL_ID = 'training-reminders';
export const WORKOUT_REST_NOTIFICATION_PREFIX = 'kinetic-atlas-workout-rest-';
const WORKOUT_REST_CHANNEL_ID = 'workout-rest-reminders';
const planReminderKey = 'kinetic-atlas-plan-reminders-v1';
type Notifications = typeof import('expo-notifications');

export function supportsPlanReminders(): boolean {
  return Platform.OS === 'android';
}

/** 获取通知权限状态，不主动请求。 */
async function getReminderPermissions() {
  try {
    const { getPermissionsAsync } = await import('expo-notifications');
    const perm = await getPermissionsAsync();
    return { granted: perm.granted, canAskAgain: perm.canAskAgain };
  } catch {
    return { granted: false, canAskAgain: true };
  }
}

function planReminderId(planId: string) {
  return `${REMINDER_NOTIFICATION_ID}-${planId}`;
}

function scheduledPlanReminders(requests: readonly NotificationRequest[]): NonNullable<PlanReminderSnapshot['scheduled']> {
  return requests.flatMap(({ identifier, content, trigger }) => {
    if (identifier !== REMINDER_NOTIFICATION_ID && !identifier.startsWith(`${REMINDER_NOTIFICATION_ID}-`)) return [];
    const storedId = content.data?.planId;
    const planId = identifier === REMINDER_NOTIFICATION_ID ? typeof storedId === 'string' ? storedId : undefined
      : identifier.slice(REMINDER_NOTIFICATION_ID.length + 1);
    const time = trigger && 'type' in trigger && trigger.type === 'daily' && isValidReminderTime(trigger.hour, trigger.minute)
      && (!('channelId' in trigger) || trigger.channelId === REMINDER_CHANNEL_ID)
      ? { hour: trigger.hour, minute: trigger.minute } : undefined;
    return [{ id: identifier, planId, time }];
  });
}

function readConfig(raw: string | null): ReminderConfig | null {
  if (raw == null) return null;
  const value = JSON.parse(raw) as Partial<ReminderConfig> & { version?: unknown } | null;
  if (value?.version !== 1 || typeof value.enabled !== 'boolean' || value.hour === undefined || value.minute === undefined
    || !isValidReminderTime(value.hour, value.minute)) throw new Error('计划提醒配置无效。');
  return { enabled: value.enabled, hour: value.hour, minute: value.minute };
}

async function readPlanReminderChannel(notifications: Notifications, create: boolean): Promise<PlanReminderSnapshot['channel']> {
  if (typeof Platform.Version === 'number' && Platform.Version < 26) return 'ready';
  try {
    let channel = await notifications.getNotificationChannelAsync(REMINDER_CHANNEL_ID);
    if (!channel && create) channel = await notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
      name: '训练提醒', importance: notifications.AndroidImportance.DEFAULT,
    });
    return !channel ? 'missing' : channel.importance === notifications.AndroidImportance.NONE ? 'blocked' : 'ready';
  } catch {
    return 'unknown';
  }
}

function deliveryIssue(permission: PlanReminderSnapshot['permission'], channel: PlanReminderSnapshot['channel']) {
  if (!permission) return '无法读取系统通知权限，请重试。';
  if (!permission.granted) return '系统通知权限未开启。';
  if (channel === 'blocked') return 'Android 的「训练提醒」通知渠道已关闭。';
  if (channel !== 'ready') return '无法确认「训练提醒」通知渠道，请重试。';
  return null;
}

async function alignPlanReminders(notifications: Notifications, scheduled: NonNullable<PlanReminderSnapshot['scheduled']>,
  desired: ReadonlySet<string>, config: ReminderConfig | null, canSchedule: boolean) {
  const targetTime = config && formatReminderTime(config);
  const kept = new Set<string>();
  const failed = new Set<string>();
  let failures = 0;
  let attempted = false;
  for (const item of scheduled) {
    if (item.planId && desired.has(item.planId) && (!config || !canSchedule
      || (item.id === planReminderId(item.planId) && item.time && formatReminderTime(item.time) === targetTime))) {
      kept.add(item.planId);
      continue;
    }
    attempted = true;
    try {
      await notifications.cancelScheduledNotificationAsync(item.id);
    } catch {
      if (item.planId) failed.add(item.planId);
      failures += 1;
    }
  }
  if (config && canSchedule) for (const planId of desired) {
    if (kept.has(planId) || failed.has(planId)) continue;
    attempted = true;
    try {
      await notifications.scheduleNotificationAsync({
        identifier: planReminderId(planId),
        content: { title: '力迹', body: '打开力迹，查看下一练。', data: { planId, type: 'reminder' } },
        trigger: { type: notifications.SchedulableTriggerInputTypes.DAILY, hour: config.hour, minute: config.minute, channelId: REMINDER_CHANNEL_ID },
      });
    } catch {
      failures += 1;
    }
  }
  return { attempted, failures };
}

let testHandlerRegistered = false;

async function submitTestNotification(notifications: Notifications) {
  if (!testHandlerRegistered) {
    // 前台只展示用户主动发出的测试通知，休息到时继续走原有触觉。
    notifications.setNotificationHandler({ handleNotification: async ({ request }) => {
      const isTest = request.content.data?.type === 'plan-reminder-test';
      return { shouldShowBanner: isTest, shouldShowList: isTest, shouldPlaySound: false, shouldSetBadge: false };
    } });
    testHandlerRegistered = true;
  }
  await notifications.scheduleNotificationAsync({
    content: { title: '力迹', body: '这是一条计划提醒测试通知。', data: { type: 'plan-reminder-test' } },
    trigger: { channelId: REMINDER_CHANNEL_ID },
  });
}

/** 在同一队列中核对设备配置与排程。排程时间和暂停只保存在设备上。 */
export function createPlanReminderSettings(storage: Pick<typeof AsyncStorage, 'getItem' | 'setItem'>): PlanReminderSettings {
  let snapshot = initialPlanReminderSnapshot;
  const listeners = new Set<() => void>();
  let queue = Promise.resolve();
  function publish(patch: Partial<PlanReminderSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const notify of listeners) notify();
  }

  async function execute(command: PlanReminderCommand, readPlanIds: () => readonly string[] | null) {
    const record = (issue: string | null, message = '') => {
      publish({ issue, checking: false });
      return { ok: !issue, message: issue ?? message };
    };
    if (command.kind === 'apply' && !isValidReminderTime(command.time.hour, command.time.minute)) return record('请选择有效的提醒时间。');
    publish({ checking: true });
    let notifications: Notifications;
    let config: ReminderConfig | null;
    try {
      config = readConfig(await storage.getItem(planReminderKey));
      publish({ config });
    } catch {
      return record('无法读取本机提醒设置，已保留原排程。请重试。');
    }
    try {
      notifications = await import('expo-notifications');
    } catch {
      return record('无法读取 Android 本地通知，请重试。');
    }
    const permission = await notifications.getPermissionsAsync().catch(() => null);
    const needsChannel = command.kind === 'sync' ? !!config?.enabled : command.kind !== 'cancel';
    const channel = await readPlanReminderChannel(notifications, needsChannel);
    const authorized = command.kind === 'permission' && permission && !permission.granted && permission.canAskAgain
      ? await notifications.requestPermissionsAsync().catch(() => null) : permission;
    const availability = deliveryIssue(authorized, channel);
    publish({ permission: authorized, channel });

    if (command.kind === 'test') {
      if (availability) return record(availability);
      try {
        await submitTestNotification(notifications);
        return record(null, '系统已接收测试请求，请查看通知栏。');
      } catch {
        return record('系统未能安排测试通知，请重试。');
      }
    }

    const pending = await notifications.getAllScheduledNotificationsAsync().then(scheduledPlanReminders, () => null);
    publish({ scheduled: pending });
    if (!pending) return record('无法读取 Android 计划提醒排程，请重试。');
    // 旧版本只在系统里保存时间。只有所有旧排程时间相同，才迁入本机配置。
    const oldTime = !config && pending[0]?.time;
    const recovered = oldTime && pending.every(({ time }) => time && formatReminderTime(time) === formatReminderTime(oldTime))
      ? { ...oldTime, enabled: true } : null;
    const nextConfig = command.kind === 'apply' ? { ...command.time, enabled: true }
      : command.kind === 'cancel' ? { ...(config ?? recovered ?? defaultReminderTime), enabled: false } : config ?? recovered;
    if (nextConfig && (!config || config.enabled !== nextConfig.enabled || formatReminderTime(config) !== formatReminderTime(nextConfig))) {
      try {
        await storage.setItem(planReminderKey, JSON.stringify({ version: 1, ...nextConfig }));
      } catch {
        return record('本机提醒设置未保存，已保留原排程。请重试。');
      }
      publish({ config: nextConfig });
    }

    const planIds = nextConfig?.enabled === false ? [] : readPlanIds();
    if (planIds === null) return record('训练计划尚未读取，已保留现有排程。');
    const desired = new Set(nextConfig?.enabled === false ? [] : planIds);
    const { attempted, failures } = await alignPlanReminders(notifications, pending, desired, nextConfig, !availability);
    const confirmed = attempted ? await notifications.getAllScheduledNotificationsAsync().then(scheduledPlanReminders, () => null) : pending;
    publish({ scheduled: confirmed });
    if (!confirmed) return record('无法核对系统排程结果，请重试。');
    if (failures || confirmed.some(({ planId }) => !planId || !desired.has(planId))) {
      return record(`有提醒排程未完成，系统仍有 ${confirmed.length} 条计划提醒。请重试。`);
    }
    if (command.kind === 'cancel') return record(null, '系统中的计划提醒已取消。计划开关仍保留。');
    if (availability && (command.kind === 'permission' || (nextConfig?.enabled && desired.size))) return record(availability);
    if (nextConfig?.enabled && !availability && (confirmed.length !== desired.size || new Set(confirmed.map(({ planId }) => planId)).size !== desired.size
      || confirmed.some(({ id, planId, time }) => !planId || id !== planReminderId(planId) || !time
        || formatReminderTime(time) !== formatReminderTime(nextConfig)))) return record('系统排程与设置不一致，请重试。');
    if (command.kind === 'apply') return record(null, desired.size
      ? `本机已排程 ${confirmed.length} 个计划，每天 ${formatReminderTime(command.time)}。` : '已保存本机时间，当前没有选择开启提醒的计划。');
    if (command.kind === 'permission') return record(null, '已获得系统通知权限。');
    return record(null);
  }

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => initialPlanReminderSnapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    run(command, readPlanIds) {
      if (!supportsPlanReminders()) return Promise.resolve({ ok: false, message: '当前平台不支持计划提醒。' });
      const result = queue.then(() => execute(command, readPlanIds)).catch(() => {
        const message = '无法核对计划提醒，请重试。';
        publish({ scheduled: null, issue: message, checking: false });
        return { ok: false, message };
      });
      queue = result.then(() => undefined);
      return result;
    },
  };
}

export const planReminderSettings = createPlanReminderSettings(AsyncStorage);

export function supportsWorkoutRestNotifications(): boolean {
  return Platform.OS === 'android';
}

export function supportsWorkoutRestFeedback(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

async function ensureWorkoutRestChannel(notifications: typeof import('expo-notifications')) {
  await notifications.setNotificationChannelAsync(WORKOUT_REST_CHANNEL_ID, {
    name: '休息结束', importance: notifications.AndroidImportance.DEFAULT,
  });
}

/** 只能由用户主动开启本机休息通知时调用。 */
export async function enableWorkoutRestNotifications(): Promise<boolean> {
  if (!supportsWorkoutRestNotifications()) return false;
  try {
    const notifications = await import('expo-notifications');
    await ensureWorkoutRestChannel(notifications);
    const permission = await notifications.getPermissionsAsync();
    return permission.granted || (permission.canAskAgain && (await notifications.requestPermissionsAsync()).granted);
  } catch {
    return false;
  }
}

let restQueue = Promise.resolve();
let restRevision = 0;

/** 以草稿和休息段为标识对齐待发通知，串行隔离异步加时、切段和关闭。 */
export function reconcileWorkoutRestNotification(rest: WorkoutRestNotification | null): Promise<void> {
  if (!supportsWorkoutRestNotifications()) return Promise.resolve();
  const revision = ++restRevision;
  restQueue = restQueue.then(async () => {
    if (revision !== restRevision) return;
    const notifications = await import('expo-notifications');
    const allowed = rest && rest.deadline > Date.now() && (await getReminderPermissions()).granted;
    const identifier = allowed && rest
      ? `${WORKOUT_REST_NOTIFICATION_PREFIX}${encodeURIComponent(workoutRestNotificationKey(rest))}`
      : null;
    const scheduled = (await notifications.getAllScheduledNotificationsAsync())
      .filter((item) => item.identifier.startsWith(WORKOUT_REST_NOTIFICATION_PREFIX));
    if (revision !== restRevision) return;
    const kept = rest && rest.deadline > Date.now() ? scheduled.find((item) => item.identifier === identifier
      && item.content.data?.deadline === rest.deadline) : undefined;
    const canceled = await Promise.allSettled(scheduled.filter((item) => item !== kept)
      .map((item) => notifications.cancelScheduledNotificationAsync(item.identifier)));
    if (!rest || !identifier || kept || revision !== restRevision || rest.deadline <= Date.now()
      || canceled.some((item) => item.status === 'rejected')) return;
    await ensureWorkoutRestChannel(notifications);
    if (revision !== restRevision || rest.deadline <= Date.now()) return;
    // 前台沿用 Expo 默认不展示本地通知，由训练休息触觉处理到时反馈。
    const scheduledId = await notifications.scheduleNotificationAsync({
      identifier,
      content: { title: '力迹', body: '休息结束，可以开始下一组。', data: { type: 'workout-rest', deadline: rest.deadline } },
      trigger: { type: notifications.SchedulableTriggerInputTypes.DATE, date: new Date(rest.deadline), channelId: WORKOUT_REST_CHANNEL_ID },
    });
    if (revision !== restRevision || rest.deadline <= Date.now()) {
      await notifications.cancelScheduledNotificationAsync(scheduledId);
    }
  }).catch(() => undefined);
  return restQueue;
}

export function playWorkoutRestFeedback(isCurrent?: () => boolean): void {
  if (!supportsWorkoutRestFeedback()) return;
  void import('expo-haptics').then(({ impactAsync, ImpactFeedbackStyle }) => {
    if (AppState.currentState === 'active' && (!isCurrent || isCurrent())) return impactAsync(ImpactFeedbackStyle.Light);
  }).catch(() => undefined);
}
