import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Archive, Bell, ChevronDown, Copy, Plus, SkipForward, Trash2, X } from 'lucide-react-native';
import { useState } from 'react';
import { Alert as RNAlert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { exerciseById } from '@/data';
import { isDuplicateExercise, SKIP_REASON_OPTIONS } from '@/services/training-cycle-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { ExercisePrescription, PlanExercise, PlanSession } from '@/types/training';
import { equipmentLabel, targetLabel } from '@/utils/labels';

export default function PlanDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const planId = params.id;
  const router = useRouter();
  const plan = useUserStore((state) => state.plans.find((item) => item.id === planId));
  const updatePlan = useUserStore((state) => state.updatePlan);
  const deletePlan = useUserStore((state) => state.deletePlan);
  const activatePlan = useUserStore((state) => state.activatePlan);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const duplicatePlan = useUserStore((state) => state.duplicatePlan);
  const archivePlan = useUserStore((state) => state.archivePlan);
  const setNextSession = useUserStore((state) => state.setNextSession);
  const toggleDeloadSession = useUserStore((state) => state.toggleDeloadSession);
  const skipWorkout = useUserStore((state) => state.skipWorkout);
  const toggleReminder = useUserStore((state) => state.toggleReminder);
  const [name, setName] = useState(plan?.name ?? '');
  const [expanded, setExpanded] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  if (!plan) {
    return (
      <Screen contentStyle={styles.screen}>
        <StatePanel actionLabel="返回计划列表" message="该计划可能已被删除。" onAction={() => router.replace('/plans')} title="计划不存在" />
      </Screen>
    );
  }

  const updateSession = (sessionId: string, patch: Partial<Omit<PlanSession, 'id' | 'order'>>) => {
    updatePlan(plan.id, { sessions: plan.sessions.map((session) => (session.id === sessionId ? { ...session, ...patch } : session)) });
  };

  const updateExercise = (sessionId: string, exerciseId: string, prescription: ExercisePrescription) => {
    updatePlan(plan.id, {
      sessions: plan.sessions.map((session) =>
        session.id === sessionId
          ? { ...session, exercises: session.exercises.map((exercise) => (exercise.id === exerciseId ? { ...exercise, prescription } : exercise)) }
          : session,
      ),
    });
  };

  const removeExercise = (sessionId: string, exerciseId: string) => {
    updatePlan(plan.id, {
      sessions: plan.sessions.map((session) =>
        session.id === sessionId ? { ...session, exercises: session.exercises.filter((exercise) => exercise.id !== exerciseId) } : session,
      ),
    });
  };

  const addExercise = (sessionId: string, exerciseId: string) => {
    const session = plan.sessions.find((item) => item.id === sessionId);
    if (!session || isDuplicateExercise(session, exerciseId)) return;
    const allCount = plan.sessions.reduce((count, item) => count + item.exercises.length, 0);
    updatePlan(plan.id, {
      sessions: plan.sessions.map((item) =>
        item.id === sessionId
          ? { ...item, exercises: [...item.exercises, { id: `px-${sessionId}-${allCount}`, exerciseId, order: item.exercises.length, prescription: { sets: 3, repMin: 8, repMax: 12 } }] }
          : item,
      ),
    });
  };

  const saveName = () => {
    if (!name.trim()) {
      setError('计划名称不能为空');
      return;
    }
    setError(null);
    updatePlan(plan.id, { name: name.trim() });
  };

  const confirmDelete = () => {
    const onConfirm = () => { deletePlan(plan.id); router.replace('/plans'); };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('删除计划\n\n删除计划会保留已完成的训练历史，但不可撤销。确定继续吗？')) onConfirm();
      return;
    }
    RNAlert.alert('删除计划', '删除计划会保留已完成的训练历史，但不可撤销。确定继续吗？', [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: onConfirm },
    ]);
  };

  const confirmArchive = () => {
    const onConfirm = () => { archivePlan(plan.id); router.replace('/plans'); };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('归档计划\n\n归档后计划不再出现在首页与推荐，训练历史保留；可在“我的计划”中随时恢复。确定归档吗？')) onConfirm();
      return;
    }
    RNAlert.alert('归档计划', '归档后计划不再出现在首页与推荐，训练历史保留；可在“我的计划”中随时恢复。确定归档吗？', [
      { text: '取消', style: 'cancel' },
      { text: '归档', onPress: onConfirm },
    ]);
  };

  const confirmSkip = (reason: string) => {
    skipWorkout(plan.id, reason);
  };

  const confirmDuplicate = () => {
    duplicatePlan(plan.id);
    router.replace('/plans');
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>编辑计划</Text>
        <Pressable accessibilityLabel="删除计划" onPress={confirmDelete} style={styles.navButton}><Trash2 color={colors.danger} size={19} /></Pressable>
      </View>

      <Text style={styles.eyebrow}>PLAN EDITOR</Text>
      <Text style={styles.title}>{plan.name}</Text>
      <Text style={styles.intro}>{plan.splitCount} 分化 · 周期 {plan.cycleNumber} · 第 {plan.currentSessionIndex + 1} 练。编辑只影响下一次训练，不会改动历史记录。</Text>

      <View style={styles.field}>
        <Text style={styles.label}>计划名称</Text>
        <TextInput accessibilityLabel="计划名称" onChangeText={setName} onSubmitEditing={saveName} style={styles.input} value={name} />
        <Pressable onPress={saveName} style={styles.inlineSave}><Text style={styles.inlineSaveText}>保存名称</Text></Pressable>
      </View>

      <View style={styles.activateRow}>
        <Text style={styles.activateLabel}>{activePlanId === plan.id ? '当前计划已启用' : '启用为当前计划'}</Text>
        <Pressable
          accessibilityLabel={activePlanId === plan.id ? '停用当前计划' : '启用计划'}
          accessibilityState={{ selected: activePlanId === plan.id }}
          onPress={() => activatePlan(activePlanId === plan.id ? null : plan.id)}
          style={[styles.activeButton, activePlanId === plan.id && styles.activeButtonOn]}
        >
          <Text style={[styles.activeText, activePlanId === plan.id && styles.activeTextOn]}>{activePlanId === plan.id ? '已启用' : '启用'}</Text>
        </Pressable>
      </View>

      <View style={styles.actionRow}>
        <Text style={styles.actionLabel}>周期管理</Text>
        <View style={styles.actionChips}>
          <Pressable accessibilityRole="button" onPress={confirmDuplicate} style={styles.actionChip}><Copy color={colors.textMuted} size={14} /><Text style={styles.actionChipText}>复制计划</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => toggleReminder(plan.id)} style={[styles.actionChip, plan.reminderEnabled && styles.actionChipOn]}><Bell color={plan.reminderEnabled ? colors.ink : colors.textMuted} size={14} /><Text style={[styles.actionChipText, plan.reminderEnabled && styles.actionChipTextOn]}>{plan.reminderEnabled ? '提醒已开' : '训练提醒'}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={confirmArchive} style={styles.actionChip}><Archive color={colors.textMuted} size={14} /><Text style={styles.actionChipText}>归档计划</Text></Pressable>
        </View>
        <Text style={styles.actionHint}>提醒仅作轻量提示，与周期推进解耦；不打开也完全不影响训练。</Text>
      </View>

      <View style={styles.actionRow}>
        <Text style={styles.actionLabel}>当前进度</Text>
        <View style={styles.nextRow}>
          {plan.sessions.map((session, index) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: index === plan.currentSessionIndex }}
              key={session.id}
              onPress={() => setNextSession(plan.id, index)}
              style={[styles.nextChip, index === plan.currentSessionIndex && styles.nextChipOn]}
            >
              <Text style={[styles.nextChipText, index === plan.currentSessionIndex && styles.nextChipTextOn]}>第 {index + 1} 练</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.actionHint}>手动调整下一练只改变当前进度，不修改历史记录；完成打卡仍按“第 N 练”规则推进。</Text>
      </View>

      <View style={styles.actionRow}>
        <Text style={styles.actionLabel}>跳过当前练（第 {plan.currentSessionIndex + 1} 练）</Text>
        <View style={styles.actionChips}>
          {SKIP_REASON_OPTIONS.map((reason) => (
            <Pressable accessibilityRole="button" key={reason} onPress={() => confirmSkip(reason)} style={styles.actionChip}><SkipForward color={colors.textMuted} size={14} /><Text style={styles.actionChipText}>{reason}</Text></Pressable>
          ))}
        </View>
        <Text style={styles.actionHint}>跳过只记录原因，不生成训练记录，也不推进周期；下一练仍保持不变。</Text>
      </View>

      {plan.sessions.map((session, index) => (
        <View key={session.id} style={styles.sessionCard}>
          <Pressable accessibilityRole="button" onPress={() => setExpanded(expanded === index ? -1 : index)} style={styles.sessionHeader}>
            <ChevronDown color={colors.textMuted} size={16} />
            <Text style={styles.sessionTitle}>{session.name}</Text>
            {session.isDeload ? <Text style={styles.deloadBadge}>减量</Text> : null}
            <Text style={styles.sessionCount}>{session.exercises.length} 个动作</Text>
          </Pressable>
          <TextInput
            accessibilityLabel={`${session.name}名称`}
            onChangeText={(value) => updateSession(session.id, { name: value })}
            style={styles.sessionNameInput}
            value={session.name}
          />
          <Pressable accessibilityRole="button" onPress={() => toggleDeloadSession(plan.id, session.id)} style={styles.deloadToggle}>
            <Text style={[styles.deloadToggleText, session.isDeload && styles.deloadToggleTextOn]}>{session.isDeload ? '取消减量标记' : '标记为减量/恢复周'}</Text>
          </Pressable>
          {expanded === index ? (
            <View>
              {session.exercises.map((exercise) => (
                <PlanExerciseRow
                  exercise={exercise}
                  exerciseName={exerciseById.get(exercise.exerciseId)?.chineseName ?? '未知动作'}
                  key={exercise.id}
                  onRemove={() => removeExercise(session.id, exercise.id)}
                  onUpdate={(prescription) => updateExercise(session.id, exercise.id, prescription)}
                />
              ))}
              <AddExerciseButton onAdd={(exerciseId) => addExercise(session.id, exerciseId)} session={session} />
            </View>
          ) : null}
        </View>
      ))}

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Screen>
  );
}

function PlanExerciseRow({ exercise, exerciseName, onRemove, onUpdate }: { exercise: PlanExercise; exerciseName: string; onRemove: () => void; onUpdate: (prescription: ExercisePrescription) => void }) {
  const prescription = exercise.prescription;
  return (
    <View style={styles.exerciseRow}>
      <View style={styles.exerciseHeader}>
        <Text style={styles.exerciseName}>{exerciseName}</Text>
        <Pressable accessibilityLabel="移除动作" hitSlop={8} onPress={onRemove}><X color={colors.textDim} size={17} /></Pressable>
      </View>
      <View style={styles.prescriptionRow}>
        <PrescriptionNumber label="组数" onChange={(value) => onUpdate({ ...prescription, sets: value })} value={prescription.sets} />
        <PrescriptionNumber label="次" onChange={(value) => onUpdate({ ...prescription, repMin: value, repMax: value })} value={prescription.repMin ?? 8} />
        <PrescriptionNumber label="组间休息（秒）" onChange={(value) => onUpdate({ ...prescription, restSeconds: value })} value={prescription.restSeconds ?? 90} />
      </View>
    </View>
  );
}

function PrescriptionNumber({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <View style={styles.numberField}>
      <Text style={styles.numberLabel}>{label}</Text>
      <View style={styles.numberStepper}>
        <Pressable accessibilityLabel={`减少${label}`} onPress={() => onChange(Math.max(1, value - 1))} style={styles.stepButton}><Text style={styles.stepText}>−</Text></Pressable>
        <Text style={styles.numberValue}>{value}</Text>
        <Pressable accessibilityLabel={`增加${label}`} onPress={() => onChange(Math.min(20, value + 1))} style={styles.stepButton}><Text style={styles.stepText}>+</Text></Pressable>
      </View>
    </View>
  );
}

function AddExerciseButton({ session, onAdd }: { session: PlanSession; onAdd: (exerciseId: string) => void }) {
  const [open, setOpen] = useState(false);
  const candidates = exercisesByMuscleSlice(session);
  return (
    <View style={styles.addWrap}>
      <Pressable onPress={() => setOpen(!open)} style={styles.addButton}>
        <Plus color={colors.signal} size={17} />
        <Text style={styles.addButtonText}>添加动作</Text>
      </Pressable>
      {open ? (
        <View style={styles.addList}>
          {candidates.map((item) => (
            <Pressable
              accessibilityRole="button"
              key={item.id}
              onPress={() => { onAdd(item.id); setOpen(false); }}
              style={styles.addItem}
            >
              <Text style={styles.addItemName}>{item.chineseName}</Text>
              <Text style={styles.addItemMeta}>{item.name} · {equipmentLabel(item.equipment)} · {targetLabel(item.target)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function exercisesByMuscleSlice(session: PlanSession) {
  const excluded = new Set(session.exercises.map((exercise) => exercise.exerciseId));
  return exerciseByIdList.filter((exercise) => !excluded.has(exercise.id)).slice(0, 24);
}

const exerciseByIdList = [...exerciseById.values()].filter((exercise) => exercise !== undefined);

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  screen: { paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 28, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm, maxWidth: 520 },
  field: { marginTop: spacing.xl },
  label: { ...typography.label, color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  input: { height: 50, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, paddingHorizontal: spacing.lg, fontSize: 15 },
  inlineSave: { alignSelf: 'flex-start', marginTop: spacing.sm },
  inlineSaveText: { ...typography.label, color: colors.signal, fontSize: 12 },
  activateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.lg, paddingVertical: spacing.md, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border },
  activateLabel: { ...typography.body, color: colors.textMuted, fontSize: 13 },
  activeButton: { height: 34, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
  activeButtonOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  activeText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  activeTextOn: { color: colors.ink },
  sessionCard: { marginTop: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.md },
  sessionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sessionTitle: { ...typography.title, color: colors.text, fontSize: 15, flex: 1 },
  sessionCount: { ...typography.body, color: colors.textDim, fontSize: 11 },
  sessionNameInput: { height: 44, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, color: colors.text, paddingHorizontal: spacing.md, marginTop: spacing.sm, fontSize: 13 },
  exerciseRow: { marginTop: spacing.sm, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, padding: spacing.md },
  exerciseHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  exerciseName: { ...typography.label, color: colors.text, fontSize: 14, flex: 1 },
  prescriptionRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md, flexWrap: 'wrap' },
  numberField: { gap: spacing.xs },
  numberLabel: { ...typography.body, color: colors.textDim, fontSize: 10 },
  numberStepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  stepButton: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  stepText: { ...typography.data, color: colors.text, fontSize: 16 },
  numberValue: { ...typography.data, color: colors.signal, fontSize: 15, minWidth: 28, textAlign: 'center' },
  error: { ...typography.body, color: colors.danger, fontSize: 12, marginTop: spacing.lg },
  actionRow: { marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  actionLabel: { ...typography.label, color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  actionChips: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  actionChip: { height: 34, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  actionChipOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  actionChipText: { ...typography.label, color: colors.textMuted, fontSize: 11 },
  actionChipTextOn: { color: colors.ink },
  actionHint: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: spacing.sm, lineHeight: 15 },
  nextRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  nextChip: { minWidth: 56, height: 34, paddingHorizontal: spacing.sm, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  nextChipOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  nextChipText: { ...typography.label, color: colors.textMuted, fontSize: 11 },
  nextChipTextOn: { color: colors.ink },
  deloadBadge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: colors.cyan, ...typography.label, color: colors.ink, fontSize: 9 },
  deloadToggle: { alignSelf: 'flex-start', marginTop: spacing.sm },
  deloadToggleText: { ...typography.label, color: colors.cyan, fontSize: 11 },
  deloadToggleTextOn: { color: colors.cyan },
  addWrap: { marginTop: spacing.sm },
  addButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, height: 42, borderRadius: radii.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border },
  addButtonText: { ...typography.label, color: colors.signal, fontSize: 12 },
  addList: { marginTop: spacing.sm, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, overflow: 'hidden' },
  addItem: { padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  addItemName: { ...typography.label, color: colors.text, fontSize: 13 },
  addItemMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
});
