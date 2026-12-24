import type { NotificationRequestInput } from 'expo-notifications';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPlanReminderSettings, REMINDER_CHANNEL_ID, REMINDER_NOTIFICATION_ID, WORKOUT_REST_NOTIFICATION_PREFIX,
} from '@/services/notification-service';
import * as web from '@/services/notification-service.web';

const sdk = vi.hoisted(() => ({
  AndroidImportance: { NONE: 2, DEFAULT: 5 },
  SchedulableTriggerInputTypes: { DAILY: 'daily' },
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getNotificationChannelAsync: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  getAllScheduledNotificationsAsync: vi.fn(),
  scheduleNotificationAsync: vi.fn(),
  cancelScheduledNotificationAsync: vi.fn(),
  setNotificationHandler: vi.fn(),
}));

vi.mock('react-native', () => ({ Platform: { OS: 'android', Version: 35 } }));
vi.mock('expo-notifications', () => sdk);
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));

const evening = { hour: 19, minute: 30 };
const nextTime = { hour: 20, minute: 15 };
const expectedChannel = { importance: sdk.AndroidImportance.DEFAULT };
const allowed = { granted: true, canAskAgain: true };
const planId = (id: string) => `${REMINDER_NOTIFICATION_ID}-${id}`;
const restId = `${WORKOUT_REST_NOTIFICATION_PREFIX}active`;
const pending = new Map<string, NotificationRequestInput>();
const ids = () => ['a', 'b'];

function memory(value: string | null = null) {
  return { getItem: vi.fn(async () => value), setItem: vi.fn(async (_key: string, raw: string) => { value = raw; }) };
}

function seed(id: string, time = evening) {
  const identifier = planId(id);
  const item = { identifier, content: { data: { planId: id } }, trigger: { type: 'daily' as const, ...time, channelId: REMINDER_CHANNEL_ID } };
  pending.set(identifier, item);
  return item;
}

beforeEach(() => {
  vi.resetAllMocks();
  pending.clear();
  sdk.getPermissionsAsync.mockResolvedValue(allowed);
  sdk.requestPermissionsAsync.mockResolvedValue(allowed);
  sdk.getNotificationChannelAsync.mockResolvedValue(expectedChannel);
  sdk.setNotificationChannelAsync.mockResolvedValue(expectedChannel);
  sdk.getAllScheduledNotificationsAsync.mockImplementation(async () => [...pending.values()]);
  sdk.scheduleNotificationAsync.mockImplementation(async (item: NotificationRequestInput) => {
    if (item.identifier) pending.set(item.identifier, item);
    return item.identifier ?? 'test-id';
  });
  sdk.cancelScheduledNotificationAsync.mockImplementation(async (id: string) => { pending.delete(id); });
});

describe('Android 计划提醒 B101', () => {
  it('回读旧系统排程的 19:30，重开后辨认已设时间，并按稳定 ID 改点去重', async () => {
    const storage = memory();
    seed('a');
    seed('b');
    const settings = createPlanReminderSettings(storage);
    expect(await settings.run({ kind: 'sync' }, ids)).toMatchObject({ ok: true });
    expect(settings.getSnapshot().config).toEqual({ enabled: true, ...evening });
    expect(storage.setItem).toHaveBeenCalledOnce();
    expect(sdk.scheduleNotificationAsync).not.toHaveBeenCalled();

    const restarted = createPlanReminderSettings(storage);
    await restarted.run({ kind: 'sync' }, ids);
    expect(restarted.getSnapshot().config).toEqual({ enabled: true, ...evening });
    expect(await restarted.run({ kind: 'apply', time: nextTime }, ids)).toMatchObject({ ok: true });
    expect(await restarted.run({ kind: 'apply', time: nextTime }, ids)).toMatchObject({ ok: true });
    expect(sdk.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
    expect([...pending.keys()]).toEqual([planId('a'), planId('b')]);
    expect(restarted.getSnapshot().scheduled?.map(({ time }) => time)).toEqual([nextTime, nextTime]);
  });

  it('关闭、归档和删除清除对应排程，恢复仅在本机排程仍启用时生效', async () => {
    const storage = memory();
    const settings = createPlanReminderSettings(storage);
    await settings.run({ kind: 'apply', time: evening }, ids);
    await settings.run({ kind: 'sync' }, () => ['b']);
    expect([...pending.keys()]).toEqual([planId('b')]);
    await settings.run({ kind: 'sync' }, () => []);
    expect([...pending.keys()]).toEqual([]);
    await settings.run({ kind: 'sync' }, () => ['a']);
    expect([...pending.keys()]).toEqual([planId('a')]);

    expect(await settings.run({ kind: 'cancel' }, () => ['a'])).toMatchObject({ ok: true });
    const reopened = createPlanReminderSettings(storage);
    await reopened.run({ kind: 'sync' }, ids);
    expect(reopened.getSnapshot().config).toEqual({ enabled: false, ...evening });
    expect([...pending.keys()]).toEqual([]);
    await reopened.run({ kind: 'apply', time: evening }, ids);
    expect([...pending.keys()]).toEqual([planId('a'), planId('b')]);
  });

  it('批量部分失败报告实际系统排程，重试只补缺项且不动休息', async () => {
    pending.set(restId, { identifier: restId, content: {}, trigger: null });
    const settings = createPlanReminderSettings(memory());
    sdk.scheduleNotificationAsync.mockRejectedValueOnce(new Error('排程 A 失败'));
    expect(await settings.run({ kind: 'apply', time: evening }, ids)).toMatchObject({ ok: false, message: expect.stringContaining('1 条') });
    expect([...pending.keys()]).toEqual([restId, planId('b')]);
    expect(await settings.run({ kind: 'sync' }, ids)).toMatchObject({ ok: true });
    expect(sdk.scheduleNotificationAsync).toHaveBeenCalledTimes(3);

    sdk.cancelScheduledNotificationAsync.mockRejectedValueOnce(new Error('取消 B 失败'));
    expect(await settings.run({ kind: 'cancel' }, ids)).toMatchObject({ ok: false, message: expect.stringContaining('1 条') });
    expect(settings.getSnapshot().config).toEqual({ enabled: false, ...evening });
    expect([...pending.keys()]).toEqual([restId, planId('b')]);
    expect(await settings.run({ kind: 'cancel' }, ids)).toMatchObject({ ok: true });
    await settings.run({ kind: 'sync' }, ids);
    expect([...pending.keys()]).toEqual([restId]);
    expect(sdk.scheduleNotificationAsync).toHaveBeenCalledTimes(3);
  });

  it('计划通知回读的标识须一一匹配，数量相同的重复计划仍报告失败', async () => {
    const settings = createPlanReminderSettings(memory());
    sdk.getAllScheduledNotificationsAsync.mockResolvedValueOnce([]).mockImplementationOnce(async () => {
      const duplicate = seed('a');
      return [duplicate, duplicate];
    });
    expect(await settings.run({ kind: 'apply', time: evening }, ids)).toEqual({ ok: false, message: '系统排程与设置不一致，请重试。' });
  });

  it('区分拒权、不能再询问和渠道关闭，核对不会请求权限', async () => {
    const settings = createPlanReminderSettings(memory());
    sdk.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    sdk.requestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    expect(await settings.run({ kind: 'apply', time: evening }, ids)).toEqual({ ok: false, message: '系统通知权限未开启。' });
    expect(settings.getSnapshot().config).toEqual({ enabled: true, ...evening });
    expect(sdk.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(await settings.run({ kind: 'permission' }, ids)).toMatchObject({ ok: false });
    expect(settings.getSnapshot().permission?.canAskAgain).toBe(false);
    sdk.getPermissionsAsync.mockResolvedValue(settings.getSnapshot().permission);
    await settings.run({ kind: 'permission' }, ids);
    expect(sdk.requestPermissionsAsync).toHaveBeenCalledOnce();

    sdk.getPermissionsAsync.mockResolvedValue(allowed);
    sdk.getNotificationChannelAsync.mockResolvedValue({ importance: sdk.AndroidImportance.NONE });
    expect(await settings.run({ kind: 'sync' }, ids)).toEqual({ ok: false, message: 'Android 的「训练提醒」通知渠道已关闭。' });
    expect(sdk.scheduleNotificationAsync).not.toHaveBeenCalled();
    sdk.getNotificationChannelAsync.mockResolvedValueOnce(null);
    sdk.setNotificationChannelAsync.mockRejectedValueOnce(new Error('写渠道失败'));
    expect(await settings.run({ kind: 'sync' }, ids)).toMatchObject({ ok: false, message: expect.stringContaining('无法确认') });
    sdk.getNotificationChannelAsync.mockResolvedValue(expectedChannel);
    expect(await settings.run({ kind: 'sync' }, ids)).toMatchObject({ ok: true });
    expect(sdk.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  });

  it('存储失败、未知格式和系统回读失败均不伪报成功', async () => {
    const future = memory(JSON.stringify({ version: 2, enabled: true, ...evening }));
    seed('a');
    expect(await createPlanReminderSettings(future).run({ kind: 'cancel' }, ids)).toMatchObject({ ok: false });
    expect(future.setItem).not.toHaveBeenCalled();
    expect(sdk.cancelScheduledNotificationAsync).not.toHaveBeenCalled();

    const storage = memory(JSON.stringify({ version: 1, enabled: true, ...evening }));
    const settings = createPlanReminderSettings(storage);
    storage.setItem.mockRejectedValueOnce(new Error('写本机失败'));
    expect(await settings.run({ kind: 'apply', time: nextTime }, ids)).toMatchObject({ ok: false });
    expect(settings.getSnapshot().config).toEqual({ enabled: true, ...evening });
    expect(sdk.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    sdk.getAllScheduledNotificationsAsync.mockResolvedValueOnce([...pending.values()]).mockRejectedValueOnce(new Error('核验失败'));
    expect(await settings.run({ kind: 'cancel' }, ids)).toMatchObject({ ok: false });
    expect(settings.getSnapshot().scheduled).toBeNull();
    expect(await settings.run({ kind: 'sync' }, ids)).toMatchObject({ ok: true });
  });

  it('两次命令按序执行，取消结果不会被较早的排程覆盖', async () => {
    const settings = createPlanReminderSettings(memory());
    await Promise.all([
      settings.run({ kind: 'apply', time: evening }, ids),
      settings.run({ kind: 'cancel' }, ids),
    ]);
    expect([...pending.keys()]).toEqual([]);
    expect(settings.getSnapshot().config).toEqual({ enabled: false, ...evening });
  });

  it('测试通知使用计划渠道，系统接收与抛错反馈不同，Web 不调用系统', async () => {
    const settings = createPlanReminderSettings(memory());
    sdk.scheduleNotificationAsync.mockRejectedValueOnce(new Error('系统未接收'));
    expect(await settings.run({ kind: 'test' }, ids)).toMatchObject({ ok: false });
    expect(await settings.run({ kind: 'test' }, ids)).toMatchObject({ ok: true, message: expect.stringContaining('系统已接收') });
    expect(sdk.scheduleNotificationAsync).toHaveBeenLastCalledWith(expect.objectContaining({ trigger: { channelId: REMINDER_CHANNEL_ID } }));
    const handler = sdk.setNotificationHandler.mock.calls[0]![0];
    expect(await handler.handleNotification({ request: { content: { data: { type: 'plan-reminder-test' } } } })).toMatchObject({ shouldShowList: true });
    expect(await handler.handleNotification({ request: { content: { data: { type: 'workout-rest' } } } })).toMatchObject({ shouldShowList: false });
    expect(web.supportsPlanReminders()).toBe(false);
    expect(await web.planReminderSettings.run({ kind: 'test' }, ids)).toMatchObject({ ok: false });
    expect(sdk.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  });
});
