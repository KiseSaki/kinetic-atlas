import { useRouter } from 'expo-router';
import { ArrowLeft, Check, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert as RNAlert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { exercises } from '@/data';
import { useUserStore } from '@/stores/user-store';
import { generateFromTemplate, PLAN_TEMPLATES, type PlanTemplate, type TemplateGenerationResult, type TemplateGoal } from '@/services/template-service';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { TrainingGoal } from '@/types/exercise';

function confirmWeb(title: string, message: string, onConfirm: () => void): void {  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  RNAlert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: '确认', onPress: onConfirm },
  ]);
}

export default function TemplatesScreen() {
  const router = useRouter();
  const profile = useUserStore((state) => state.profile);
  const createPlan = useUserStore((state) => state.createPlan);
  const activatePlan = useUserStore((state) => state.activatePlan);
  const [selectedGoal, setSelectedGoal] = useState<TemplateGoal>(() => mapGoal(profile.goal));
  const [selectedTemplate, setSelectedTemplate] = useState<PlanTemplate | null>(null);
  const [result, setResult] = useState<TemplateGenerationResult | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // 根据用户经验，模板列表按目标匹配度排序；新手优先显示全身与上肢分化
  const sortedTemplates = useMemo(() => {
    const rank = (template: PlanTemplate) => {
      if (template.goals.includes(profile.experience === 'beginner' ? 'beginner' : selectedGoal)) return 0;
      return 1;
    };
    return [...PLAN_TEMPLATES].sort((a, b) => rank(a) - rank(b));
  }, [profile.experience, selectedGoal]);

  const generate = (template: PlanTemplate) => {
    setSelectedTemplate(template);
    setSaveError(null);
    setResult(generateFromTemplate(template, exercises, profile, selectedGoal));
  };

  const confirmSave = () => {
    if (!result || !selectedTemplate) return;
    const sessionsWithExercises = result.sessions
      .map((session) => ({
        name: session.name,
        exercises: session.exercises.map((choice, index) => ({
          id: `pe-${selectedTemplate.id}-${session.name}-${index}`,
          exerciseId: choice.exercise.id,
          order: index,
          prescription: choice.prescription,
        })),
      }))
      .filter((session) => session.exercises.length > 0);
    if (!sessionsWithExercises.length) {
      setSaveError('当前筛选条件下没有可保存的动作，请调整偏好后重试。');
      return;
    }
    const onConfirm = () => {
      const plan = createPlan({
        name: `${selectedTemplate.name}计划`,
        splitCount: selectedTemplate.splitCount as 3 | 4 | 5 | 6 | 7,
        sessions: sessionsWithExercises,
      });
      activatePlan(plan.id);
      router.replace('/plans');
    };
    confirmWeb(
      '保存模板计划',
      '将按当前推荐生成并启用一份新计划。已完成的训练历史不受影响，确定保存吗？',
      onConfirm,
    );
  };

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.navButton}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>计划模板</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>SMART TEMPLATES</Text>
      <Text style={styles.title}>从模板开始</Text>
      <Text style={styles.intro}>模板只提供训练骨架，动作会按你的目标、经验、地点与器械自动推荐，并说明理由与限制。生成结果需你确认后才保存。</Text>

      <View style={styles.field}>
        <Text style={styles.label}>训练目标</Text>
        <View style={styles.chips}>
          {(['hypertrophy', 'strength', 'beginner'] as TemplateGoal[]).map((goal) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selectedGoal === goal }}
              key={goal}
              onPress={() => setSelectedGoal(goal)}
              style={[styles.goalChip, selectedGoal === goal && styles.goalChipOn]}
            >
              <Text style={[styles.goalChipText, selectedGoal === goal && styles.goalChipTextOn]}>{goalLabel(goal)}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.list}>
        {sortedTemplates.map((template) => (
          <Pressable
            accessibilityRole="button"
            key={template.id}
            onPress={() => generate(template)}
            style={[styles.templateCard, selectedTemplate?.id === template.id && styles.templateCardOn]}
          >
            <View style={styles.templateHeader}>
              <Text style={styles.templateName}>{template.name}</Text>
              <Text style={styles.templateBadge}>{template.splitCount} 分化</Text>
            </View>
            <Text style={styles.templateDesc}>{template.description}</Text>
            <Text style={styles.templateUnits}>{template.sessions.map((session) => session.name).join(' · ')}</Text>
          </Pressable>
        ))}
      </View>

      {result ? (
        <View style={styles.resultWrap}>
          <View style={styles.resultHeader}>
            <Sparkles color={colors.signal} size={16} />
            <Text style={styles.resultTitle}>推荐结果</Text>
            <Pressable accessibilityLabel="重新生成" onPress={() => generate(result.template)} style={styles.regenerate}><RefreshCw color={colors.textMuted} size={16} /></Pressable>
          </View>
          {result.note ? (
            <View style={styles.notice}><ShieldAlert color={colors.signal} size={15} /><Text style={styles.noticeText}>{result.note}</Text></View>
          ) : null}
          {result.sessions.map((session, sessionIndex) => (
            <View key={session.name} style={styles.sessionCard}>
              <Text style={styles.sessionName}>第 {sessionIndex + 1} 练 · {session.name}</Text>
              {session.exercises.length ? session.exercises.map((choice) => (
                <View key={choice.exercise.id} style={styles.choiceRow}>
                  <View style={styles.choiceIcon}><Check color={colors.ink} size={14} /></View>
                  <View style={styles.choiceCopy}>
                    <Text style={styles.choiceName}>{choice.exercise.chineseName}</Text>
                    <Text style={styles.choiceMeta}>{choice.exercise.name} · {equipmentLabel(choice.exercise.equipment)} · {choice.prescription.sets} 组 × {choice.prescription.repMin ?? '—'}–{choice.prescription.repMax ?? '—'} 次</Text>
                    <Text style={styles.choiceReason}>推荐：{choice.reason}</Text>
                    {choice.limitation ? <Text style={styles.choiceLimit}>限制：{choice.limitation}</Text> : null}
                  </View>
                </View>
              )) : <Text style={styles.choiceEmpty}>该训练单元暂无可用动作。</Text>}
            </View>
          ))}
          {saveError ? <Text style={styles.error}>{saveError}</Text> : null}
          <Pressable accessibilityRole="button" onPress={confirmSave} style={styles.saveButton}>
            <Text style={styles.saveButtonText}>保存并启用计划</Text>
          </Pressable>
          <Text style={styles.disclaimer}>模板与推荐不针对伤病设计，无法保证适合所有人；训练中出现疼痛请停止并寻求专业帮助。</Text>
        </View>
      ) : (
        <Text style={styles.hint}>选择一个模板生成推荐。</Text>
      )}
    </Screen>
  );
}

function goalLabel(goal: TemplateGoal): string {
  if (goal === 'hypertrophy') return '增肌';
  if (goal === 'strength') return '力量';
  return '新手';
}

function mapGoal(goal: TrainingGoal): TemplateGoal {
  if (goal === 'strength' || goal === 'beginner') return goal;
  return 'hypertrophy';
}

function equipmentLabel(value: string): string {
  const map: Record<string, string> = {
    'body weight': '徒手',
    dumbbell: '哑铃',
    barbell: '杠铃',
    cable: '绳索',
    band: '弹力带',
    'leverage machine': '固定器械',
    'medicine ball': '药球',
  };
  return map[value] ?? value;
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
  field: { marginTop: spacing.xl },
  label: { ...typography.label, color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  goalChip: { paddingHorizontal: spacing.lg, height: 36, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  goalChipOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  goalChipText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  goalChipTextOn: { color: colors.ink },
  list: { marginTop: spacing.lg, gap: spacing.md },
  templateCard: { padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  templateCardOn: { borderColor: colors.signal },
  templateHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  templateName: { ...typography.title, color: colors.text, fontSize: 16 },
  templateBadge: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radii.pill, backgroundColor: colors.signalSoft, ...typography.label, color: colors.signal, fontSize: 10 },
  templateDesc: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
  templateUnits: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: spacing.sm },
  resultWrap: { marginTop: spacing.xxl },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  resultTitle: { ...typography.title, color: colors.text, fontSize: 18, flex: 1 },
  regenerate: { width: 34, height: 34, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.signalSoft },
  noticeText: { ...typography.body, color: colors.textMuted, fontSize: 11, flex: 1 },
  sessionCard: { marginTop: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.md },
  sessionName: { ...typography.title, color: colors.text, fontSize: 15, marginBottom: spacing.md },
  choiceRow: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  choiceIcon: { width: 26, height: 26, borderRadius: 9, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  choiceCopy: { flex: 1, minWidth: 0 },
  choiceName: { ...typography.label, color: colors.text, fontSize: 14 },
  choiceMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  choiceReason: { ...typography.body, color: colors.signal, fontSize: 11, marginTop: spacing.sm },
  choiceLimit: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: 2 },
  choiceEmpty: { ...typography.body, color: colors.textDim, fontSize: 12 },
  error: { ...typography.body, color: colors.danger, fontSize: 12, marginTop: spacing.md },
  saveButton: { marginTop: spacing.lg, height: 50, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center' },
  saveButtonText: { ...typography.label, color: colors.ink, fontSize: 14 },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: spacing.md },
  hint: { ...typography.body, color: colors.textDim, fontSize: 12, marginTop: spacing.xl, textAlign: 'center' },
});
