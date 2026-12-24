import { Bell, BellOff, Clock, Send } from 'lucide-react-native';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SettingsPage } from '@/components/settings/SettingsPage';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { StatePanel } from '@/components/StatePanel';
import { readPlanReminderIds } from '@/components/training/PlanReminderListener';
import { enableWorkoutRestNotifications, planReminderSettings, supportsPlanReminders } from '@/services/notification-service';
import { defaultReminderTime, formatReminderTime, reminderScheduleLabel, type PlanReminderCommand, type ReminderTime } from '@/services/plan-reminder-state';
import { workoutRestReminderPreference } from '@/services/workout-rest-reminders';
import { useUserStore } from '@/stores/user-store';
import type { AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, typography } = appearanceTokens;

function TimePicker({ hour, minute, onPick, disabled }: ReminderTime & { onPick: (h: number, m: number) => void; disabled: boolean }) {
  const { theme: { colors } } = useAppearance();
  const styles = makeStyles(colors);
  const pad = (v: number) => v.toString().padStart(2, '0');

  const changeHour = (delta: number) => {
    let next = hour + delta;
    if (next > 23) next = 0;
    if (next < 0) next = 23;
    onPick(next, minute);
  };

  const changeMinute = (delta: number) => {
    let next = minute + delta;
    if (next > 59) next = 0;
    if (next < 0) next = 59;
    onPick(hour, next);
  };

  return (
    <View style={styles.timePicker}>
      <View style={styles.timeUnit}>
        <Pressable accessibilityRole="button" accessibilityLabel="减少小时" disabled={disabled} onPress={() => changeHour(-1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>−</Text></Pressable>
        <Text accessibilityLabel={`${hour} 时`} style={styles.timeValue}>{pad(hour)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="增加小时" disabled={disabled} onPress={() => changeHour(1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>+</Text></Pressable>
      </View>
      <Text style={styles.timeSep} accessible={false}>:</Text>
      <View style={styles.timeUnit}>
        <Pressable accessibilityRole="button" accessibilityLabel="减少分钟" disabled={disabled} onPress={() => changeMinute(-1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>−</Text></Pressable>
        <Text accessibilityLabel={`${minute} 分`} style={styles.timeValue}>{pad(minute)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="增加分钟" disabled={disabled} onPress={() => changeMinute(1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>+</Text></Pressable>
      </View>
    </View>
  );
}

export default function RemindersScreen() {
  const { theme: { colors } } = useAppearance();
  const styles = makeStyles(colors);
  const plans = useUserStore((state) => state.plans);
  const dataWriteFailed = useUserStore((state) => state.dataWriteFailed);
  const toggleReminder = useUserStore((state) => state.toggleReminder);
  const reminder = useSyncExternalStore(planReminderSettings.subscribe, planReminderSettings.getSnapshot, planReminderSettings.getServerSnapshot);
  const [editedTime, setEditedTime] = useState<ReminderTime | null>(null);
  const time = editedTime ?? reminder.config ?? defaultReminderTime;
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const commandInFlight = useRef(false);
  const workoutRestEnabled = useSyncExternalStore(
    workoutRestReminderPreference.subscribe, workoutRestReminderPreference.getSnapshot, workoutRestReminderPreference.getServerSnapshot,
  );
  const [changingWorkoutRest, setChangingWorkoutRest] = useState(false);
  const [restIssue, setRestIssue] = useState<string | null>(null);
  const workoutRestChange = useRef(false);

  useEffect(() => {
    if (supportsPlanReminders()) void workoutRestReminderPreference.restore();
  }, []);

  const run = async (command: PlanReminderCommand) => {
    if (commandInFlight.current) return;
    commandInFlight.current = true;
    setMessage(null);
    try {
      const result = await planReminderSettings.run(command, readPlanReminderIds);
      if (result.ok) setMessage(result);
      const saved = planReminderSettings.getSnapshot().config;
      if (command.kind === 'apply' && saved?.enabled && formatReminderTime(saved) === formatReminderTime(command.time)) setEditedTime(null);
    } finally {
      commandInFlight.current = false;
    }
  };

  const openSystemSettings = () => {
    setMessage(null);
    void Linking.openSettings().catch(() => setMessage({ ok: false, message: '无法打开系统设置，请手动核对力迹的通知权限和渠道。' }));
  };

  const handleWorkoutRestToggle = async () => {
    if (workoutRestChange.current || workoutRestEnabled === null) return;
    workoutRestChange.current = true;
    setChangingWorkoutRest(true);
    setRestIssue(null);
    try {
      const enabled = !workoutRestEnabled;
      if (enabled && !await enableWorkoutRestNotifications()) {
        setRestIssue('休息通知未开启。可在系统设置中检查通知权限，倒计时仍可使用。');
        return;
      }
      await workoutRestReminderPreference.setEnabled(enabled);
      if (enabled) void planReminderSettings.run({ kind: 'sync' }, readPlanReminderIds);
    } catch {
      setRestIssue('无法保存休息通知设置，请重试。');
    } finally {
      workoutRestChange.current = false;
      setChangingWorkoutRest(false);
    }
  };

  const activePlans = plans.filter((plan) => !plan.archivedAt);
  const permission = reminder.permission;
  const scheduledCount = reminder.scheduled?.length;
  const feedback = reminder.issue ? { ok: false, message: reminder.issue } : message;

  if (!supportsPlanReminders()) {
    return (
      <SettingsPage title="训练提醒">
        <StatePanel title="当前平台不支持系统本地通知"
          message="计划与休息结束的系统通知当前仅在 Android 可用。打卡页面仍会显示休息倒计时。" />
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title="训练提醒" description="管理 Android 计划提醒与休息结束通知。">
      <SurfaceGroup style={styles.permissionGroup}>
        <View style={styles.card}>
          {permission?.granted ? (
            <Bell color={colors.actionPrimary} size={20} accessible={false} />
          ) : (
            <BellOff color={colors.textSecondary} size={20} accessible={false} />
          )}
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>通知权限</Text>
            <Text style={styles.cardDesc}>{permission?.granted ? '系统通知权限已开启。' : permission ? '系统通知权限未开启。' : '尚未确认系统通知权限。'}</Text>
            {reminder.channel === 'blocked' && <Text style={styles.cardDesc}>Android 的「训练提醒」通知渠道已关闭。</Text>}
          </View>
          {(permission?.granted === false || reminder.channel === 'blocked') && (
            <ActionButton tone="primary" disabled={reminder.checking} onPress={() => {
              if (permission?.granted === false && permission.canAskAgain) void run({ kind: 'permission' });
              else openSystemSettings();
            }}>{permission?.granted === false && permission.canAskAgain ? '授权' : '系统设置'}</ActionButton>
          )}
          {!permission && <ActionButton disabled={reminder.checking} onPress={() => void run({ kind: 'sync' })}>重新读取</ActionButton>}
        </View>

        <View style={[styles.card, styles.divider]}>
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>休息结束通知</Text>
            <Text style={styles.cardDesc}>切到后台时通知下一组可以开始。只在本机开启。</Text>
            {permission?.granted === false && workoutRestEnabled === true && (
              <Text style={styles.cardDesc}>系统通知权限已关闭。</Text>
            )}
            {restIssue && <Text accessibilityLiveRegion="polite" style={styles.cardDesc}>{restIssue}</Text>}
          </View>
          <Pressable
            accessibilityLabel="休息结束通知"
            accessibilityRole="switch"
            accessibilityState={{ checked: workoutRestEnabled === true, disabled: changingWorkoutRest || workoutRestEnabled === null }}
            aria-checked={workoutRestEnabled === true}
            disabled={changingWorkoutRest || workoutRestEnabled === null}
            onPress={() => { void handleWorkoutRestToggle(); }}
            style={styles.restSwitchTarget}
          >
            <View style={[styles.toggle, workoutRestEnabled && styles.toggleOn]}>
              <View style={[styles.toggleKnob, workoutRestEnabled && styles.toggleKnobOn]} />
            </View>
          </Pressable>
        </View>
      </SurfaceGroup>

      <SurfaceGroup style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>本机计划排程</Text>
        <Text accessibilityLiveRegion="polite" style={styles.planHint}>{reminder.checking ? '正在核对 Android 排程…'
          : scheduledCount === undefined ? '当前排程未核实。' : `系统登记了 ${scheduledCount} 条计划提醒。`}</Text>
        <Text style={styles.planHint}>{reminder.config ? `已保存时间 ${formatReminderTime(reminder.config)}${reminder.config.enabled ? '' : ' · 本机设置为停用'}`
          : '尚未保存每日时间。'}</Text>
        <TimePicker {...time} disabled={reminder.checking} onPick={(hour, minute) => setEditedTime({ hour, minute })} />

        <View style={styles.buttonRow}>
          <ActionButton icon={Clock} tone="primary" disabled={reminder.checking} onPress={() => void run({ kind: 'apply', time })}>应用提醒</ActionButton>
          <ActionButton disabled={reminder.checking} onPress={() => void run({ kind: 'cancel' })}>取消全部计划提醒</ActionButton>
        </View>

        <ActionButton icon={Send} disabled={reminder.checking} onPress={() => void run({ kind: 'test' })} style={styles.testButton}>发送测试通知</ActionButton>

        {(dataWriteFailed || feedback?.message) && (
          <View style={[styles.message, !dataWriteFailed && feedback?.ok ? styles.messageOk : styles.messageError]}>
            <Text accessibilityLiveRegion="polite" style={styles.messageText}>{dataWriteFailed
              ? '训练数据有更改尚未保存。请先重试保存，再核对计划提醒。' : feedback?.message}</Text>
            {reminder.issue && <Pressable accessibilityRole="button" disabled={reminder.checking || dataWriteFailed}
              onPress={() => void run({ kind: 'sync' })} style={styles.retry}><Text style={styles.secondaryButtonText}>重新核对排程</Text></Pressable>}
          </View>
        )}
      </SurfaceGroup>

      {activePlans.length > 0 && (
        <SurfaceGroup style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>计划提醒开关</Text>
          <Text style={styles.planHint}>计划开关记录你的选择。应用本机排程后，开关更改会同步核对 Android 排程。</Text>
          <View style={styles.planList}>
            {activePlans.map((plan, index) => (
              <View key={plan.id} style={[styles.planRow, index > 0 && styles.divider]}>
                <View style={styles.planInfo}>
                  <Text style={styles.planName}>{plan.name}</Text>
                  <Text style={styles.planMeta}>{plan.reminderEnabled ? '计划开关已开' : '计划开关已关'} · {reminderScheduleLabel(reminder, plan.id)}</Text>
                </View>
                <Pressable
                  accessibilityLabel={`切换 ${plan.name} 提醒`}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: !!plan.reminderEnabled, disabled: reminder.checking || dataWriteFailed }}
                  aria-checked={!!plan.reminderEnabled}
                  disabled={reminder.checking || dataWriteFailed}
                  onPress={() => {
                    setMessage(null);
                    try { toggleReminder(plan.id); } catch {
                      setMessage({ ok: false, message: '暂时无法更改计划开关，请稍后再试。' });
                    }
                  }}
                  style={styles.restSwitchTarget}
                >
                  <View style={[styles.toggle, plan.reminderEnabled && styles.toggleOn]}>
                    <View style={[styles.toggleKnob, plan.reminderEnabled && styles.toggleKnobOn]} />
                  </View>
                </Pressable>
              </View>
            ))}
          </View>
        </SurfaceGroup>
      )}

      <Text style={styles.disclaimer}>计划提醒每天由本机发送，与训练打卡和轮次推进独立。取消计划排程会保留计划开关和休息通知。</Text>
    </SettingsPage>
  );
}

const makeStyles = (colors: AppearanceColors) => StyleSheet.create({
  permissionGroup: { marginTop: spacing.lg, paddingHorizontal: spacing.lg },
  card: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md },
  cardCopy: { flexGrow: 1, flexShrink: 1, flexBasis: 125, minWidth: 0 },
  cardTitle: { ...typography.section, color: colors.textPrimary, fontSize: 15 },
  cardDesc: { ...typography.body, color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginTop: 4 },
  sectionTitle: { ...typography.section, color: colors.textPrimary },
  timePicker: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: spacing.md },
  timeUnit: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  timeArrow: { width: 48, minHeight: 48, borderRadius: radii.control, backgroundColor: colors.surfaceInset, alignItems: 'center', justifyContent: 'center' },
  timeArrowText: { color: colors.textPrimary, fontSize: 15 },
  timeValue: { ...typography.body, fontVariant: typography.metric.fontVariant, color: colors.actionPrimary, fontSize: 24 },
  timeSep: { ...typography.body, color: colors.textSecondary, fontSize: 22 },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  secondaryButtonText: { ...typography.supporting, color: colors.actionPrimary, fontSize: 14 },
  testButton: { alignSelf: 'flex-start', marginTop: spacing.sm },
  section: { marginTop: spacing.lg, padding: spacing.lg },
  planHint: { ...typography.body, color: colors.textSecondary, fontSize: 14, marginTop: spacing.xs },
  planList: { marginTop: spacing.md },
  planRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  planInfo: { flex: 1, minWidth: 0 },
  planName: { ...typography.supporting, color: colors.textPrimary, fontSize: 14 },
  planMeta: { ...typography.body, color: colors.textSecondary, fontSize: 14, marginTop: 3 },
  toggle: { width: 48, height: 28, borderRadius: radii.button, backgroundColor: colors.surfaceInset, justifyContent: 'center', paddingHorizontal: 2 },
  restSwitchTarget: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  toggleOn: { backgroundColor: colors.actionPrimary },
  toggleKnob: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.textSecondary },
  toggleKnobOn: { backgroundColor: colors.onActionPrimary, alignSelf: 'flex-end' },
  message: { marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.control, backgroundColor: colors.surfaceRaised, borderWidth: 1 },
  messageOk: { borderColor: colors.actionPrimary },
  messageError: { borderColor: colors.danger },
  messageText: { ...typography.body, color: colors.textPrimary, fontSize: 14, lineHeight: 20 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  disclaimer: { ...typography.body, color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginTop: spacing.xxl },
});
