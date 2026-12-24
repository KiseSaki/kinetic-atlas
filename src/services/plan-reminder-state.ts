export interface ReminderTime {
  hour: number;
  minute: number;
}

export interface ReminderConfig extends ReminderTime {
  enabled: boolean;
}

export type ReminderPermission = { granted: boolean; canAskAgain: boolean };
export type ReminderChannel = 'ready' | 'missing' | 'blocked' | 'unknown';

export interface PlanReminderSnapshot {
  config: ReminderConfig | null;
  permission: ReminderPermission | null;
  channel: ReminderChannel;
  scheduled: readonly { id: string; planId: string | undefined; time: ReminderTime | undefined }[] | null;
  checking: boolean;
  issue: string | null;
}

export const initialPlanReminderSnapshot: PlanReminderSnapshot = {
  config: null, permission: null, channel: 'unknown', scheduled: null, checking: false, issue: null,
};

export type PlanReminderCommand = { kind: 'sync' | 'cancel' | 'permission' | 'test' } | { kind: 'apply'; time: ReminderTime };

export interface PlanReminderSettings {
  getSnapshot: () => PlanReminderSnapshot;
  getServerSnapshot: () => PlanReminderSnapshot;
  subscribe: (listener: () => void) => () => void;
  run: (command: PlanReminderCommand, readPlanIds: () => readonly string[] | null) => Promise<{ ok: boolean; message: string }>;
}

export const defaultReminderTime: ReminderTime = { hour: 8, minute: 0 };

export function isValidReminderTime(hour: unknown, minute: unknown): boolean {
  return typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour <= 23
    && typeof minute === 'number' && Number.isInteger(minute) && minute >= 0 && minute <= 59;
}

export function formatReminderTime({ hour, minute }: ReminderTime): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function reminderScheduleLabel(snapshot: PlanReminderSnapshot, planId: string): string {
  if (snapshot.checking) return '正在核对本机排程';
  if (!snapshot.scheduled) return '本机排程尚未核实';
  const items = snapshot.scheduled.filter((item) => item.planId === planId);
  if (!items.length) return '本机未排程';
  const times = items.map(({ time }) => time ? formatReminderTime(time) : '时间未知');
  const availability = snapshot.permission?.granted === false ? '，系统权限关闭'
    : snapshot.channel === 'blocked' ? '，通知渠道关闭'
      : snapshot.permission === null || snapshot.channel === 'unknown' || snapshot.channel === 'missing' ? '，送达条件待核对' : '';
  return `本机排程 ${times.join('、')}${availability}`;
}
