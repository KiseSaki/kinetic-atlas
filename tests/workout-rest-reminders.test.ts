import type { NotificationRequestInput } from 'expo-notifications';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enableWorkoutRestNotifications, planReminderSettings, playWorkoutRestFeedback, reconcileWorkoutRestNotification,
  REMINDER_NOTIFICATION_ID, supportsWorkoutRestNotifications, WORKOUT_REST_NOTIFICATION_PREFIX,
} from '@/services/notification-service';
import * as webNotifications from '@/services/notification-service.web';
import { pauseWorkoutDraft, resumeWorkoutDraft } from '@/services/training-cycle-service';
import {
  createWorkoutRestFeedback, createWorkoutRestReminderPreference, workoutRestNotification,
} from '@/services/workout-rest-reminders';

const fake = vi.hoisted(() => ({
  platform: { os: 'android' },
  notifications: {
    AndroidImportance: { DEFAULT: 3 },
    SchedulableTriggerInputTypes: { DATE: 'date', DAILY: 'daily' },
    getPermissionsAsync: vi.fn(),
    requestPermissionsAsync: vi.fn(),
    setNotificationChannelAsync: vi.fn(),
    getAllScheduledNotificationsAsync: vi.fn(),
    scheduleNotificationAsync: vi.fn(),
    cancelScheduledNotificationAsync: vi.fn(),
  },
  impact: vi.fn(),
}));

vi.mock('react-native', () => ({ Platform: { get OS() { return fake.platform.os; } }, AppState: { currentState: 'active' } }));
vi.mock('expo-notifications', () => fake.notifications);
vi.mock('expo-haptics', () => ({ impactAsync: fake.impact, ImpactFeedbackStyle: { Light: 'light' } }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));

const now = '2026-08-05T10:00:00.000Z';
const scheduled = new Map<string, NotificationRequestInput>();
const sdk = fake.notifications;

function remember(request: NotificationRequestInput): string {
  const identifier = request.identifier!;
  scheduled.set(identifier, request);
  return identifier;
}

function seed(identifier: string) {
  remember({ identifier, content: {}, trigger: null });
}

function segment(restId = 'rest-1', addedSeconds = 0) {
  return workoutRestNotification('draft', { id: restId, startedAt: now, targetSeconds: 45, addedSeconds })!;
}

function pendingRest() {
  return [...scheduled.values()].filter((item) => item.identifier?.startsWith(WORKOUT_REST_NOTIFICATION_PREFIX));
}

function deferred() {
  let resume!: () => void;
  const promise = new Promise<void>((resolve) => { resume = resolve; });
  return { promise, resume };
}

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => { store.set(key, value); },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  vi.resetAllMocks();
  scheduled.clear();
  fake.platform.os = 'android';
  sdk.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  sdk.requestPermissionsAsync.mockResolvedValue({ granted: true });
  sdk.setNotificationChannelAsync.mockResolvedValue(null);
  sdk.getAllScheduledNotificationsAsync.mockImplementation(async () => [...scheduled.values()]);
  sdk.scheduleNotificationAsync.mockImplementation(async (request: NotificationRequestInput) => remember(request));
  sdk.cancelScheduledNotificationAsync.mockImplementation(async (id: string) => { scheduled.delete(id); });
});

afterEach(() => { vi.useRealTimers(); });

describe('休息结束通知', () => {
  it('跨日暂停撤下通知，原段异步取消完成后按剩余 95 秒重排，到时后暂停再恢复不补发', async () => {
    const start = '2026-08-05T23:59:00.000Z';
    const pause = '2026-08-05T23:59:10.000Z';
    const resume = '2026-08-06T00:09:10.000Z';
    const rest = { id: 'current', startedAt: start, targetSeconds: 90, addedSeconds: 15 };
    const paused = pauseWorkoutDraft({ id: 'free', source: 'free', startedAt: start, updatedAt: start, rest, exercises: [] }, pause);
    const play = vi.fn();
    const feedback = createWorkoutRestFeedback(memoryStorage(), play);
    vi.setSystemTime(new Date(start));
    const initial = workoutRestNotification(paused.id, rest);
    feedback.update(initial, true);
    await reconcileWorkoutRestNotification(initial);
    const identifier = pendingRest()[0]!.identifier;
    await vi.advanceTimersByTimeAsync(10_000);
    feedback.update(null, true);
    const canceling = deferred();
    const release = deferred();
    sdk.cancelScheduledNotificationAsync.mockImplementationOnce(async (id: string) => {
      canceling.resume();
      await release.promise;
      scheduled.delete(id);
    });
    const cancel = reconcileWorkoutRestNotification(null);
    await canceling.promise;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(play).not.toHaveBeenCalled();
    const active = resumeWorkoutDraft(paused, resume);
    const next = workoutRestNotification(active.id, active.rest!);
    feedback.update(next, true);
    const rearm = reconcileWorkoutRestNotification(next);
    release.resume();
    await Promise.all([cancel, rearm]);
    expect(pendingRest()).toEqual([expect.objectContaining({
      identifier, trigger: expect.objectContaining({ date: new Date('2026-08-06T00:10:45.000Z') }),
    })]);
    await vi.advanceTimersByTimeAsync(94_999);
    expect(play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(play).toHaveBeenCalledOnce();
    const expired = pauseWorkoutDraft(active, new Date().toISOString());
    feedback.update(null, true);
    await reconcileWorkoutRestNotification(null);
    await vi.advanceTimersByTimeAsync(60_000);
    const late = resumeWorkoutDraft(expired, new Date().toISOString());
    const due = workoutRestNotification(late.id, late.rest!);
    feedback.update(due, true);
    await reconcileWorkoutRestNotification(due);
    expect(pendingRest()).toEqual([]);
    expect(sdk.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
    expect(play).toHaveBeenCalledOnce();
  });

  it('冷启动按绝对时间重建并去重，加时改排且两类清理互不影响', async () => {
    const plan = `${REMINDER_NOTIFICATION_ID}-plan`;
    seed(plan);
    seed('other-feature');
    seed(`${WORKOUT_REST_NOTIFICATION_PREFIX}stale`);
    vi.setSystemTime(new Date('2026-08-05T10:00:10.000Z'));
    await reconcileWorkoutRestNotification(segment());
    await reconcileWorkoutRestNotification(segment());
    expect(pendingRest()).toEqual([expect.objectContaining({ trigger: expect.objectContaining({ date: new Date('2026-08-05T10:00:45.000Z') }) })]);
    expect(sdk.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(scheduled.has(plan)).toBe(true);

    const original = pendingRest()[0]!.identifier;
    await reconcileWorkoutRestNotification(segment('rest-1', 15));
    expect(pendingRest()).toEqual([expect.objectContaining({ identifier: original,
      trigger: expect.objectContaining({ date: new Date('2026-08-05T10:01:00.000Z') }) })]);
    expect(sdk.cancelScheduledNotificationAsync).toHaveBeenCalledWith(original);
    expect(await planReminderSettings.run({ kind: 'cancel' }, () => ['plan'])).toMatchObject({ ok: true });
    expect(scheduled.has(plan)).toBe(false);
    expect(scheduled.has(original!)).toBe(true);
    await reconcileWorkoutRestNotification(null);
    expect([...scheduled.keys()]).toEqual(['other-feature']);
  });

  it('切换休息段和关闭时，旧异步安排或取消不能误留旧通知或清掉新任务', async () => {
    const scheduling = deferred();
    const releaseSchedule = deferred();
    sdk.scheduleNotificationAsync.mockImplementationOnce(async (request: NotificationRequestInput) => {
      scheduling.resume();
      await releaseSchedule.promise;
      return remember(request);
    });
    const old = reconcileWorkoutRestNotification(segment('old'));
    await scheduling.promise;
    const next = reconcileWorkoutRestNotification(segment('new', 15));
    releaseSchedule.resume();
    await Promise.all([old, next]);
    expect(pendingRest()).toHaveLength(1);
    expect(pendingRest()[0]!.trigger).toMatchObject({ date: new Date('2026-08-05T10:01:00.000Z') });

    const canceling = deferred();
    const releaseCancel = deferred();
    sdk.cancelScheduledNotificationAsync.mockImplementationOnce(async (id: string) => {
      canceling.resume();
      await releaseCancel.promise;
      scheduled.delete(id);
    });
    const disable = reconcileWorkoutRestNotification(null);
    await canceling.promise;
    const reenable = reconcileWorkoutRestNotification(segment('new', 30));
    releaseCancel.resume();
    await Promise.all([disable, reenable]);
    expect(pendingRest()).toHaveLength(1);
    expect(pendingRest()[0]!.trigger).toMatchObject({ date: new Date('2026-08-05T10:01:15.000Z') });
  });

  it('自动对齐不触发权限请求，拒绝授权后仍可以清除过期通知', async () => {
    sdk.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    sdk.requestPermissionsAsync.mockResolvedValue({ granted: false });
    seed(`${WORKOUT_REST_NOTIFICATION_PREFIX}expired`);
    await reconcileWorkoutRestNotification(segment());
    expect(sdk.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(pendingRest()).toEqual([]);
    expect(await enableWorkoutRestNotifications()).toBe(false);
    expect(sdk.requestPermissionsAsync).toHaveBeenCalledTimes(1);

    sdk.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    vi.setSystemTime(new Date('2026-08-05T10:01:00.000Z'));
    await reconcileWorkoutRestNotification(segment());
    expect(sdk.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(workoutRestNotification('draft', { id: 'overflow', startedAt: now, targetSeconds: Number.MAX_SAFE_INTEGER, addedSeconds: 0 })).toBeNull();
  });

  it('仅在支持平台声明并使用通知能力，网页不触发原生反馈', async () => {
    fake.platform.os = 'ios';
    expect(supportsWorkoutRestNotifications()).toBe(false);
    expect(await enableWorkoutRestNotifications()).toBe(false);
    await reconcileWorkoutRestNotification(segment());
    expect(webNotifications.supportsWorkoutRestNotifications()).toBe(false);
    await webNotifications.reconcileWorkoutRestNotification(segment());
    webNotifications.playWorkoutRestFeedback();
    expect(fake.impact).not.toHaveBeenCalled();
    expect(sdk.getAllScheduledNotificationsAsync).not.toHaveBeenCalled();
    playWorkoutRestFeedback();
    await vi.waitFor(() => expect(fake.impact).toHaveBeenCalledWith('light'));
  });
});

describe('休息设备开关与前台触觉', () => {
  it('默认关闭，只读取本机持久化的明确选择', async () => {
    const storage = memoryStorage();
    const preference = createWorkoutRestReminderPreference(storage);
    const notify = vi.fn();
    const unsubscribe = preference.subscribe(notify);
    await preference.restore();
    expect(preference.getSnapshot()).toBe(false);
    await preference.setEnabled(true);
    expect(notify).toHaveBeenCalledTimes(2);
    unsubscribe();
    const restarted = createWorkoutRestReminderPreference(storage);
    await restarted.restore();
    expect(restarted.getSnapshot()).toBe(true);
    await restarted.setEnabled(false);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('前台经历到时只反馈一次，后台到时后回前台或冷启都不补发', async () => {
    const storage = memoryStorage();
    const play = vi.fn();
    const feedback = createWorkoutRestFeedback(storage, play);
    feedback.update(segment(), true);
    await vi.advanceTimersByTimeAsync(10_000);
    feedback.update(segment('rest-1', 15), true);
    await vi.advanceTimersByTimeAsync(35_000);
    expect(play).not.toHaveBeenCalled();
    feedback.update(segment('rest-1', 15), false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(play).not.toHaveBeenCalled();
    feedback.update(segment('rest-1', 15), true);
    createWorkoutRestFeedback(storage, play).update(segment('rest-1', 15), true);
    await vi.advanceTimersByTimeAsync(0);
    expect(play).not.toHaveBeenCalled();

    feedback.update(segment('rest-2', 30), true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(play).toHaveBeenCalledTimes(1);
    feedback.update(segment('rest-2', 45), true);
    createWorkoutRestFeedback(storage, play).update(segment('rest-2', 45), true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('结束当下段时丢弃尚未完成的反馈恢复操作', async () => {
    const read = deferred();
    const play = vi.fn();
    const feedback = createWorkoutRestFeedback({
      getItem: async () => { await read.promise; return null; },
      setItem: async () => undefined,
    }, play);
    feedback.update(segment(), true);
    await vi.advanceTimersByTimeAsync(45_000);
    feedback.update(null, true);
    read.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(play).not.toHaveBeenCalled();
  });

  it('到时后触觉模块仍在加载，暂停已生效则丢弃旧段反馈', async () => {
    const ready = deferred();
    const delivered = deferred();
    const feedback = createWorkoutRestFeedback(memoryStorage(), (isCurrent) => {
      void ready.promise.then(() => {
        playWorkoutRestFeedback(isCurrent);
        delivered.resume();
      });
    });
    feedback.update(segment(), true);
    await vi.advanceTimersByTimeAsync(45_000);
    feedback.update(null, true);
    ready.resume();
    await delivered.promise;
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.impact).not.toHaveBeenCalled();
  });
});
