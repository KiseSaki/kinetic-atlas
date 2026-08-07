import { useRouter } from 'expo-router';
import { ArrowLeft, Bell, BellOff, Clock, Send } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { cancelAllReminders, ensureReminderChannel, getReminderPermissions, isValidReminderTime, requestReminderPermissions, scheduleReminders, sendTestNotification } from '@/services/notification-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

/** 简单的时间选择器（时/分），不新增第三方依赖，用原生滚动或提示替代。 */
function TimePicker({ hour, minute, onPick }: { hour: number; minute: number; onPick: (h: number, m: number) => void }) {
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
      <Pressable accessibilityLabel="增加小时" onPress={() => changeHour(-1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>◀</Text></Pressable>
      <Pressable accessibilityLabel="增加小时" onPress={() => changeHour(1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>▶</Text></Pressable>
      <Text style={styles.timeValue}>{pad(hour)}</Text>
      <Text style={styles.timeSep}>:</Text>
      <Text style={styles.timeValue}>{pad(minute)}</Text>
      <Pressable accessibilityLabel="增加分钟" onPress={() => changeMinute(-1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>◀</Text></Pressable>
      <Pressable accessibilityLabel="增加分钟" onPress={() => changeMinute(1)} style={styles.timeArrow}><Text style={styles.timeArrowText}>▶</Text></Pressable>
    </View>
  );
}

export default function RemindersScreen() {
  const router = useRouter();
  const plans = useUserStore((state) => state.plans);
  const toggleReminder = useUserStore((state) => state.toggleReminder);
  const [hour, setHour] = useState(8);
  const [minute, setMinute] = useState(0);
  const [permissionGranted, setPermissionGranted] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // 仅在 Android 平台初始化通知权限
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    (async () => {
      await ensureReminderChannel();
      const perm = await getReminderPermissions();
      setPermissionGranted(perm.granted);
    })();
  }, []);

  const flash = (kind: 'ok' | 'error', text: string) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 4000);
  };

  const handleRequestPermission = useCallback(async () => {
    const granted = await requestReminderPermissions();
    setPermissionGranted(granted);
    if (!granted) flash('error', '未获得通知权限，无法发送训练提醒。');
  }, []);

  const handleApply = useCallback(async () => {
    if (!isValidReminderTime(hour, minute)) {
      flash('error', '请选择有效时间（0–23 时，0–59 分）。');
      return;
    }
    try {
      await scheduleReminders(plans, { hour, minute });
      flash('ok', `提醒已设置：每天 ${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}。`);
    } catch {
      flash('error', '提醒设置失败，请确认通知权限已开启。');
    }
  }, [plans, hour, minute]);

  const handleCancelAll = useCallback(async () => {
    await cancelAllReminders();
    flash('ok', '已取消全部训练提醒。');
  }, []);

  const handleTest = useCallback(async () => {
    await ensureReminderChannel();
    await sendTestNotification();
    flash('ok', '测试通知已发送，请下拉通知栏查看。');
  }, []);

  const enabledPlans = plans.filter((plan) => plan.reminderEnabled && !plan.archivedAt);

  if (Platform.OS !== 'android') {
    return (
      <Screen scroll contentStyle={styles.content}>
        <View style={styles.nav}>
          <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
          <Text style={styles.navTitle}>训练提醒</Text>
          <View style={styles.navSpace} />
        </View>
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>当前平台不支持系统本地通知</Text>
          <Text style={styles.emptyBody}>训练提醒仅 Android 平台可用。iOS 和 Web 使用通知需要额外配置，暂不在本版本范围内。</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>训练提醒</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>NOTIFICATIONS</Text>
      <Text style={styles.title}>本地训练提醒</Text>
      <Text style={styles.intro}>设置每日定时系统通知作为轻量提醒，不与具体训练日程绑定，也不做医疗诊断承诺。提醒仅在 Android 平台生效。</Text>

      {/* 权限卡片 */}
      <View style={styles.card}>
        {permissionGranted ? (
          <Bell color={colors.signal} size={20} />
        ) : (
          <BellOff color={colors.textDim} size={20} />
        )}
        <View style={styles.cardCopy}>
          <Text style={styles.cardTitle}>通知权限</Text>
          <Text style={styles.cardDesc}>{permissionGranted ? '已授权，可正常发送提醒。' : '未授权，提醒无法送达。'}</Text>
        </View>
        {!permissionGranted && (
          <Pressable accessibilityRole="button" onPress={handleRequestPermission} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>授权</Text>
          </Pressable>
        )}
      </View>

      {/* 时间选择 */}
      <Text style={styles.sectionTitle}>每日提醒时间</Text>
      <TimePicker hour={hour} minute={minute} onPick={(h, m) => { setHour(h); setMinute(m); }} />

      {/* 应用/取消按钮 */}
      <View style={styles.buttonRow}>
        <Pressable accessibilityRole="button" onPress={handleApply} style={styles.primaryButton}>
          <Clock color={colors.ink} size={15} />
          <Text style={styles.primaryButtonText}>应用提醒</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={handleCancelAll} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>取消全部</Text>
        </Pressable>
      </View>

      {/* 测试通知 */}
      <Pressable accessibilityRole="button" onPress={handleTest} style={styles.testButton}>
        <Send color={colors.cyan} size={15} />
        <Text style={styles.testButtonText}>发送测试通知</Text>
      </Pressable>

      {/* 计划开关列表 */}
      {plans.filter((plan) => !plan.archivedAt).length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>计划提醒开关</Text>
          <Text style={styles.planHint}>仅开启提醒的计划会按上方时间推送通知。</Text>
          <View style={styles.planList}>
            {plans.filter((plan) => !plan.archivedAt).map((plan) => (
              <View key={plan.id} style={styles.planRow}>
                <View style={styles.planInfo}>
                  <Text style={styles.planName}>{plan.name}</Text>
                  <Text style={styles.planMeta}>{plan.splitCount} 分化 · {plan.reminderEnabled ? '提醒已开' : '提醒已关'}</Text>
                </View>
                <Pressable
                  accessibilityLabel={`切换 ${plan.name} 提醒`}
                  accessibilityRole="switch"
                  onPress={() => toggleReminder(plan.id)}
                  style={[styles.toggle, plan.reminderEnabled && styles.toggleOn]}
                >
                  <View style={[styles.toggleKnob, plan.reminderEnabled && styles.toggleKnobOn]} />
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      )}

      {enabledPlans.length > 0 && (
        <Text style={styles.summary}>当前 {enabledPlans.length} 个计划开启提醒。提醒不会在当日打卡后自动取消，亦不通过远程推送服务。</Text>
      )}

      {msg && (
        <View style={[styles.message, msg.kind === 'ok' ? styles.messageOk : styles.messageError]}>
          <Text style={styles.messageText}>{msg.text}</Text>
        </View>
      )}

      <Text style={styles.disclaimer}>本提醒仅作为训练打卡轻量参考。不通过 FCM/APNs 远程推送，内容不包含医学诊断或治疗承诺。提醒与训练周期推进完全独立，不免除安全训练与就医建议的义务。</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.xl, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: { ...typography.title, color: colors.text, fontSize: 15 },
  cardDesc: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 16, marginTop: 4 },
  primaryButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 36, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.signal },
  primaryButtonText: { ...typography.label, color: colors.ink, fontSize: 12 },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 18, marginTop: spacing.xxl },
  timePicker: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: spacing.md, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  timeArrow: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  timeArrowText: { color: colors.text, fontSize: 15 },
  timeValue: { ...typography.data, color: colors.signal, fontSize: 34 },
  timeSep: { ...typography.data, color: colors.textDim, fontSize: 28 },
  buttonRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  secondaryButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, height: 36, paddingHorizontal: spacing.lg, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan },
  secondaryButtonText: { ...typography.label, color: colors.cyan, fontSize: 12 },
  testButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: spacing.lg, height: 44, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  testButtonText: { ...typography.label, color: colors.cyan, fontSize: 13 },
  emptyCard: { marginTop: spacing.xl, padding: spacing.xl, borderRadius: radii.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center' },
  emptyTitle: { ...typography.title, color: colors.text, fontSize: 18, textAlign: 'center' },
  emptyBody: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: spacing.sm, maxWidth: 360 },
  section: { marginTop: spacing.xxl },
  planHint: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: spacing.xs },
  planList: { marginTop: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
  planRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  planInfo: { flex: 1 },
  planName: { ...typography.label, color: colors.text, fontSize: 14 },
  planMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  toggle: { width: 48, height: 28, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted, justifyContent: 'center', paddingHorizontal: 2 },
  toggleOn: { backgroundColor: colors.signal },
  toggleKnob: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.textDim },
  toggleKnobOn: { backgroundColor: colors.ink, alignSelf: 'flex-end' },
  summary: { ...typography.body, color: colors.textDim, fontSize: 11, lineHeight: 16, marginTop: spacing.md },
  message: { marginTop: spacing.lg, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1 },
  messageOk: { borderColor: colors.signal },
  messageError: { borderColor: colors.danger },
  messageText: { ...typography.body, color: colors.text, fontSize: 12, lineHeight: 18 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.xxl },
});
