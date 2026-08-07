import { useRouter } from 'expo-router';
import { ArrowLeft, Check, ChevronDown, Plus, Search, Sparkles, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { exerciseById, exercises } from '@/data';
import { SPLIT_COUNTS, isDuplicateExercise, isSplitCount, validatePrescription } from '@/services/training-cycle-service';
import { matchesSearch } from '@/services/filter-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { ExercisePrescription } from '@/types/training';
import { equipmentLabel, targetLabel } from '@/utils/labels';

interface DraftExercise {
  id: string;
  exerciseId: string;
  prescription: ExercisePrescription;
}

interface DraftSession {
  id: string;
  name: string;
  exercises: DraftExercise[];
}

function makeDraftSessions(count: number): DraftSession[] {
  return Array.from({ length: count }, (_, index) => ({ id: `ds-${index}`, name: `第 ${index + 1} 练`, exercises: [] }));
}

export default function CreatePlanScreen() {
  const router = useRouter();
  const createPlan = useUserStore((state) => state.createPlan);
  const activatePlan = useUserStore((state) => state.activatePlan);
  const [name, setName] = useState('');
  const [splitCount, setSplitCount] = useState(4);
  const [sessions, setSessions] = useState<DraftSession[]>(() => makeDraftSessions(4));
  const [activeSession, setActiveSession] = useState(0);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const updateSession = (sessionId: string, patch: Partial<DraftSession>) => {
    setSessions((items) => items.map((item) => (item.id === sessionId ? { ...item, ...patch } : item)));
  };

  const updateExercise = (sessionId: string, exerciseId: string, prescription: ExercisePrescription) => {
    setSessions((items) =>
      items.map((item) =>
        item.id === sessionId
          ? { ...item, exercises: item.exercises.map((exercise) => (exercise.id === exerciseId ? { ...exercise, prescription } : exercise)) }
          : item,
      ),
    );
  };

  const removeExercise = (sessionId: string, exerciseId: string) => {
    setSessions((items) => items.map((item) => (item.id === sessionId ? { ...item, exercises: item.exercises.filter((exercise) => exercise.id !== exerciseId) } : item)));
  };

  const candidates = useMemo(() => {
    if (!picking) return [];
    return exercises.filter((exercise) => matchesSearch(exercise, query)).slice(0, 60);
  }, [picking, query]);

  const pickExercise = (exerciseId: string) => {
    const current = sessions[activeSession];
    if (!current) return;
    if (isDuplicateExercise({ id: current.id, name: current.name, order: activeSession, exercises: current.exercises.map((exercise) => ({ id: exercise.id, exerciseId: exercise.exerciseId, order: 0, prescription: exercise.prescription })) }, exerciseId)) return;
    updateSession(current.id, { exercises: [...current.exercises, { id: `dx-${activeSession}-${current.exercises.length}`, exerciseId, prescription: { sets: 3, repMin: 8, repMax: 12 } }] });
  };

  const save = () => {
    if (!name.trim()) {
      setError('请输入计划名称');
      return;
    }
    if (!isSplitCount(splitCount)) {
      setError('请选择有效的分化数量');
      return;
    }
    for (const session of sessions) {
      if (!session.exercises.length) {
        setError(`“${session.name}”至少需要一个动作`);
        return;
      }
      for (const exercise of session.exercises) {
        const result = validatePrescription(exercise.prescription);
        if (!result.valid) {
          setError(`${session.name}：${result.message}`);
          return;
        }
      }
    }
    const plan = createPlan({
      name,
      splitCount,
      sessions: sessions.map((session) => ({ name: session.name, exercises: session.exercises.map((exercise, index) => ({ id: exercise.id, exerciseId: exercise.exerciseId, order: index, prescription: exercise.prescription })) })),
    });
    activatePlan(plan.id);
    router.replace('/plans');
  };

  const active = sessions[activeSession];

  if (picking) {
    return (
      <Screen contentStyle={styles.pickScreen}>
        <View style={styles.pickNav}>
          <Pressable accessibilityLabel="关闭选择动作" onPress={() => { setPicking(false); setQuery(''); }} style={styles.navButton}><X color={colors.text} size={21} /></Pressable>
          <Text style={styles.navTitle}>为“{active?.name}”选择动作</Text>
          <View style={styles.navSpace} />
        </View>
        <View style={styles.searchWrap}>
          <Search color={colors.textMuted} size={20} strokeWidth={2.2} />
          <TextInput
            accessibilityLabel="搜索动作"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setQuery}
            placeholder="搜索动作名称或器械"
            placeholderTextColor={colors.textDim}
            style={styles.searchInput}
            value={query}
          />
        </View>
        <FlatList
          contentContainerStyle={styles.pickList}
          data={candidates}
          keyExtractor={(item) => item.id}
          ListEmptyComponent={<StatePanel message="换个关键词试试。" title="没有匹配动作" />}
          renderItem={({ item }) => {
            const picked = active?.exercises.some((exercise) => exercise.exerciseId === item.id);
            return (
              <Pressable
                accessibilityRole="button"
                disabled={picked}
                onPress={() => pickExercise(item.id)}
                style={[styles.pickRow, picked && styles.pickRowDisabled]}
              >
                <View style={styles.pickCopy}>
                  <Text style={styles.pickName}>{item.chineseName}</Text>
                  <Text style={styles.pickMeta}>{item.name} · {targetLabel(item.target)} · {equipmentLabel(item.equipment)}</Text>
                </View>
                {picked ? <Check color={colors.signal} size={18} /> : <Plus color={colors.textMuted} size={18} />}
              </Pressable>
            );
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>创建计划</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>BUILD A CYCLE</Text>
      <Text style={styles.title}>创建循环训练计划</Text>
      <Text style={styles.intro}>三至七分化代表一个周期内的训练单元数量，不绑定自然周。</Text>

      <Pressable accessibilityRole="button" onPress={() => router.push('/plans/ai-generate')} style={styles.aiEntryButton}>
        <Sparkles color={colors.signal} size={18} />
        <View style={styles.aiEntryCopy}>
          <Text style={styles.aiEntryTitle}>AI 智能生成</Text>
          <Text style={styles.aiEntryDesc}>根据你的偏好和动作库自动生成计划</Text>
        </View>
        <ChevronDown color={colors.textDim} size={16} style={{ transform: [{ rotate: '-90deg' }] }} />
      </Pressable>

      <View style={styles.field}>
        <Text style={styles.label}>计划名称</Text>
        <TextInput accessibilityLabel="计划名称" onChangeText={setName} placeholder="例如：推拉腿四分化" placeholderTextColor={colors.textDim} style={styles.input} value={name} />
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>分化数量</Text>
        <View style={styles.chips}>
          {SPLIT_COUNTS.map((count) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: splitCount === count }}
              key={count}
              onPress={() => {
                setSplitCount(count);
                setSessions(makeDraftSessions(count));
                setActiveSession(0);
              }}
              style={[styles.splitChip, splitCount === count && styles.splitChipOn]}
            >
              <Text style={[styles.splitNumber, splitCount === count && styles.splitNumberOn]}>{count}</Text>
              <Text style={[styles.splitLabel, splitCount === count && styles.splitLabelOn]}>分化</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {sessions.map((session, index) => (
        <View key={session.id} style={styles.sessionCard}>
          <View style={styles.sessionHeader}>
            <Pressable accessibilityLabel="展开或收起训练单元" onPress={() => setActiveSession(activeSession === index ? -1 : index)} style={styles.sessionHeaderMain}>
              <ChevronDown color={colors.textMuted} size={16} />
              <Text style={styles.sessionTitle}>{session.name}</Text>
              <Text style={styles.sessionCount}>{session.exercises.length} 个动作</Text>
            </Pressable>
          </View>
          <TextInput
            accessibilityLabel={`${session.name}名称`}
            onChangeText={(value) => updateSession(session.id, { name: value })}
            placeholder="修改训练单元名称"
            placeholderTextColor={colors.textDim}
            style={styles.sessionNameInput}
            value={session.name}
          />
          {activeSession === index ? (
            <View>
              {session.exercises.map((exercise) => (
                <ExerciseRow
                  exercise={exercise}
                  exerciseName={exerciseById.get(exercise.exerciseId)?.chineseName ?? '未知动作'}
                  key={exercise.id}
                  onRemove={() => removeExercise(session.id, exercise.id)}
                  onUpdate={(prescription) => updateExercise(session.id, exercise.id, prescription)}
                />
              ))}
              <Pressable onPress={() => { setActiveSession(index); setPicking(true); }} style={styles.addButton}>
                <Plus color={colors.signal} size={17} />
                <Text style={styles.addButtonText}>添加动作</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ))}

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable accessibilityRole="button" onPress={save} style={styles.saveButton}>
        <Text style={styles.saveButtonText}>保存并启用计划</Text>
      </Pressable>
    </Screen>
  );
}

function ExerciseRow({ exercise, exerciseName, onRemove, onUpdate }: { exercise: DraftExercise; exerciseName: string; onRemove: () => void; onUpdate: (prescription: ExercisePrescription) => void }) {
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

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  pickScreen: { paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  pickNav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13, flex: 1, textAlign: 'center' },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  aiEntryButton: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.signal, backgroundColor: colors.signalSoft },
  aiEntryCopy: { flex: 1 },
  aiEntryTitle: { ...typography.label, color: colors.signal, fontSize: 15 },
  aiEntryDesc: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 2 },
  field: { marginTop: spacing.xl },
  label: { ...typography.label, color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  input: { height: 50, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, paddingHorizontal: spacing.lg, fontSize: 15 },
  chips: { flexDirection: 'row', gap: spacing.sm },
  splitChip: { flex: 1, minWidth: 56, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingVertical: spacing.md, alignItems: 'center' },
  splitChipOn: { borderColor: colors.signal, backgroundColor: colors.signalSoft },
  splitNumber: { ...typography.data, color: colors.text, fontSize: 20 },
  splitNumberOn: { color: colors.signal },
  splitLabel: { ...typography.label, color: colors.textDim, fontSize: 10, marginTop: 2 },
  splitLabelOn: { color: colors.signal },
  sessionCard: { marginTop: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.md },
  sessionHeader: { flexDirection: 'row', alignItems: 'center' },
  sessionHeaderMain: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 },
  sessionTitle: { ...typography.title, color: colors.text, fontSize: 15, flexShrink: 1 },
  sessionCount: { ...typography.body, color: colors.textDim, fontSize: 11, marginLeft: 'auto' },
  sessionNameInput: { height: 44, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, color: colors.text, paddingHorizontal: spacing.md, marginTop: spacing.sm, fontSize: 13 },
  addButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, height: 42, borderRadius: radii.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, marginTop: spacing.sm },
  addButtonText: { ...typography.label, color: colors.signal, fontSize: 12 },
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
  saveButton: { marginTop: spacing.xxl, height: 50, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  saveButtonText: { ...typography.label, color: colors.ink, fontSize: 14 },
  searchWrap: { marginHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 50, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingLeft: spacing.lg, paddingRight: spacing.sm },
  searchInput: { ...typography.body, flex: 1, color: colors.text, fontSize: 15, minWidth: 0 },
  pickList: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xxl },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickRowDisabled: { opacity: 0.45 },
  pickCopy: { flex: 1 },
  pickName: { ...typography.label, color: colors.text, fontSize: 14 },
  pickMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
