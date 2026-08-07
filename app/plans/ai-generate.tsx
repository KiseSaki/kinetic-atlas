import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronDown,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert as RNAlert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { exercises as allExercises, exerciseById } from '@/data';
import { generateAndMatchPlan, aiPlanToCreateInput } from '@/services/ai-service';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { latestWeight } from '@/services/body-weight-service';
import { matchesSearch } from '@/services/filter-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { AIGeneratedPlanPreview, ExerciseMatchResult } from '@/types/ai';
import type { SplitCount } from '@/types/training';
import { equipmentLabel, goalLabels, targetLabel } from '@/utils/labels';

type SplitChoice = SplitCount | 'auto';

const SPLIT_OPTIONS: SplitChoice[] = ['auto', 3, 4, 5, 6, 7];

function confirmWeb(title: string, message: string, onConfirm: () => void): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  RNAlert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: '确认', onPress: onConfirm },
  ]);
}

export default function AIGeneratePlanScreen() {
  const router = useRouter();
  const profile = useUserStore((s) => s.profile);
  const workoutLogs = useUserStore((s) => s.workoutLogs);
  const bodyWeightRecords = useUserStore((s) => s.bodyWeightRecords);
  const aiSettings = useUserStore((s) => s.aiSettings);
  const setAIConsent = useUserStore((s) => s.setAIConsent);
  const createPlan = useUserStore((s) => s.createPlan);
  const activatePlan = useUserStore((s) => s.activatePlan);

  const [splitChoice, setSplitChoice] = useState<SplitChoice>('auto');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AIGeneratedPlanPreview | null>(null);
  const [consentVisible, setConsentVisible] = useState(false);
  const [picker, setPicker] = useState<{ sessionIndex: number; exerciseIndex: number } | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [creating, setCreating] = useState(false);

  const weight = useMemo(() => latestWeight(bodyWeightRecords), [bodyWeightRecords]);

  // 检查 AI 功能是否可用
  const apiKeyReady = aiSettings.apiKey.trim().length > 0;
  const aiEnabled = aiSettings.enabled;
  const consentAccepted = aiSettings.consentAccepted;

  /** 生成计划 */
  const handleGenerate = async () => {
    if (!apiKeyReady || !aiEnabled) return;

    // 首次使用需弹窗同意
    if (!consentAccepted) {
      setConsentVisible(true);
      return;
    }

    setLoading(true);
    setError(null);
    setPreview(null);

    try {
      const context = buildAIContext(profile, weight, workoutLogs, allExercises);
      const splitCount = splitChoice === 'auto' ? undefined : splitChoice;
      const result = await generateAndMatchPlan(aiSettings.apiKey, aiSettings.selectedModelId, context, allExercises, splitCount);
      setPreview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成计划时出错，请重试');
    } finally {
      setLoading(false);
    }
  };

  /** 同意隐私条款后继续生成 */
  const handleConsentAccept = () => {
    setAIConsent(true);
    setConsentVisible(false);
    // 同意后自动触发生成
    setLoading(true);
    setError(null);
    setPreview(null);
    (async () => {
      try {
        const context = buildAIContext(profile, weight, workoutLogs, allExercises);
        const splitCount = splitChoice === 'auto' ? undefined : splitChoice;
        const result = await generateAndMatchPlan(aiSettings.apiKey, aiSettings.selectedModelId, context, allExercises, splitCount);
        setPreview(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : '生成计划时出错，请重试');
      } finally {
        setLoading(false);
      }
    })();
  };

  /** 替换动作 */
  const handleReplaceExercise = (exerciseId: string) => {
    if (!picker || !preview) return;
    const { sessionIndex, exerciseIndex } = picker;
    const exercise = exerciseById.get(exerciseId);
    if (!exercise) return;

    const newMatch: ExerciseMatchResult = {
      exerciseId,
      exerciseName: exercise.chineseName,
      matched: true,
      confidence: 'exact',
      normalizedName: exercise,
    };

    const newMatches = preview.matches.map((session, si) =>
      si === sessionIndex
        ? session.map((m, ei) => (ei === exerciseIndex ? newMatch : m))
        : session,
    );

    const unmatchedCount = newMatches.flat().filter((m) => !m.matched).length;
    const warnings: string[] = [];
    newMatches.forEach((session, si) => {
      session.forEach((m, ei) => {
        if (!m.matched) {
          warnings.push(`「${preview.plan.sessions[si]!.name}」中的「${preview.plan.sessions[si]!.exercises[ei]!.exerciseName}」未匹配到动作库`);
        }
      });
    });

    setPreview({ ...preview, matches: newMatches, unmatchedCount, warnings });
    setPicker(null);
    setPickerQuery('');
  };

  /** 删除未匹配动作 */
  const handleDeleteExercise = (sessionIndex: number, exerciseIndex: number) => {
    if (!preview) return;
    confirmWeb(
      '删除动作',
      '确定从训练单元中删除此动作？',
      () => {
        const newPlan = {
          ...preview.plan,
          sessions: preview.plan.sessions.map((s, si) =>
            si === sessionIndex
              ? { ...s, exercises: s.exercises.filter((_, ei) => ei !== exerciseIndex) }
              : s,
          ),
        };
        const newMatches = preview.matches.map((s, si) =>
          si === sessionIndex
            ? s.filter((_, ei) => ei !== exerciseIndex)
            : s,
        );
        const unmatchedCount = newMatches.flat().filter((m) => !m.matched).length;
        const warnings: string[] = [];
        newMatches.forEach((session, si) => {
          session.forEach((m, ei) => {
            if (!m.matched) {
              warnings.push(`「${newPlan.sessions[si]!.name}」中的「${newPlan.sessions[si]!.exercises[ei]!.exerciseName}」未匹配到动作库`);
            }
          });
        });
        setPreview({ ...preview, plan: newPlan, matches: newMatches, unmatchedCount, warnings });
      },
    );
  };

  /** 确认创建计划 */
  const handleConfirmCreate = () => {
    if (!preview) return;
    const input = aiPlanToCreateInput(preview);
    if (!input) {
      setError('没有可创建的动作，请替换未匹配动作或重新生成');
      return;
    }
    // 检查是否有空训练单元
    for (const session of input.sessions) {
      if (session.exercises.length === 0) {
        setError(`训练单元「${session.name}」没有有效动作，请替换或删除未匹配动作`);
        return;
      }
    }
    setCreating(true);
    try {
      const plan = createPlan(input);
      activatePlan(plan.id);
      router.replace('/plans');
    } catch {
      setError('创建计划时出错，请重试');
    } finally {
      setCreating(false);
    }
  };

  const pickerCandidates = useMemo(() => {
    if (!picker) return [];
    return allExercises
      .filter((ex) => matchesSearch(ex, pickerQuery))
      .slice(0, 60);
  }, [picker, pickerQuery]);

  // AI 功能不可用时的引导
  if (!apiKeyReady || !aiEnabled) {
    return (
      <Screen contentStyle={styles.screen}>
        <NavRow title="AI 智能生成" onBack={() => router.back()} />
        <View style={styles.body}>
          <StatePanel
            kind="empty"
            title="AI 功能未启用"
            message={
              !apiKeyReady
                ? '请先在设置中填写 DeepSeek API Key，才能使用 AI 生成计划。'
                : 'AI 功能已关闭，请在设置中开启后再使用。'
            }
            actionLabel="前往 AI 设置"
            onAction={() => router.push('/settings/ai')}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll contentStyle={styles.screen}>
      <NavRow title="AI 智能生成" onBack={() => router.back()} />

      <Text style={styles.eyebrow}>AI PLAN GENERATOR</Text>
      <Text style={styles.title}>AI 智能生成计划</Text>
      <Text style={styles.intro}>
        根据你的训练偏好、身体数据和动作库，AI 自动生成一份完整的循环训练计划。生成后可预览和调整，确认后自动创建。
      </Text>

      {/* 当前条件摘要 */}
      <View style={styles.conditionsCard}>
        <Text style={styles.conditionsTitle}>当前条件</Text>
        <View style={styles.conditionsGrid}>
          <ConditionItem label="训练目标" value={goalLabels[profile.goal]} />
          <ConditionItem label="训练经验" value={profile.experience === 'beginner' ? '初级' : profile.experience === 'intermediate' ? '中级' : '高级'} />
          <ConditionItem label="训练地点" value={profile.location === 'home' ? '居家' : profile.location === 'gym' ? '健身房' : '户外'} />
          <ConditionItem label="可用器械" value={profile.availableEquipment.map((e) => equipmentLabel(e)).join('、') || '无'} />
          {profile.preferredSplitCount ? <ConditionItem label="偏好每轮" value={`${profile.preferredSplitCount} 练`} /> : null}
          {profile.preferredSessionDurationMin ? <ConditionItem label="每次时长" value={`${profile.preferredSessionDurationMin} 分钟`} /> : null}
          {weight ? <ConditionItem label="最近体重" value={`${weight.weightKg} kg`} /> : null}
        </View>
        <Pressable accessibilityRole="button" onPress={() => router.push('/personalization')} style={styles.adjustButton}>
          <Text style={styles.adjustText}>调整条件</Text>
        </Pressable>
      </View>

      {/* 分化数选择 */}
      <View style={styles.field}>
        <Text style={styles.label}>分化数</Text>
        <View style={styles.chips}>
          {SPLIT_OPTIONS.map((option) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: splitChoice === option }}
              key={String(option)}
              onPress={() => setSplitChoice(option)}
              style={[styles.splitChip, splitChoice === option && styles.splitChipOn]}
            >
              <Text style={[styles.splitNumber, splitChoice === option && styles.splitNumberOn]}>
                {option === 'auto' ? 'AI 推荐' : option}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* 生成按钮 */}
      {!preview && (
        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={handleGenerate}
          style={[styles.generateButton, loading && styles.buttonDisabled]}
        >
          {loading ? (
            <ActivityIndicator color={colors.ink} size="small" />
          ) : (
            <Sparkles color={colors.ink} size={18} />
          )}
          <Text style={styles.generateButtonText}>
            {loading ? 'AI 正在生成...' : '生成计划'}
          </Text>
        </Pressable>
      )}

      {/* 加载状态提示 */}
      {loading && (
        <View style={styles.loadingHint}>
          <Bot color={colors.cyan} size={20} />
          <Text style={styles.loadingHintText}>
            AI 正在根据你的信息设计训练计划，通常需要 10-30 秒，请耐心等待...
          </Text>
        </View>
      )}

      {/* 错误提示 */}
      {error && (
        <View style={styles.errorCard}>
          <TriangleAlert color={colors.danger} size={16} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {/* 计划预览 */}
      {preview && (
        <View style={styles.previewSection}>
          <View style={styles.previewHeader}>
            <View style={styles.previewHeaderLeft}>
              <Text style={styles.previewEyebrow}>生成结果</Text>
              <Text style={styles.previewName}>{preview.plan.name}</Text>
              <Text style={styles.previewMeta}>
                {preview.plan.splitCount} 分化 · {preview.plan.sessions.length} 个训练单元
                {preview.unmatchedCount > 0 ? ` · ${preview.unmatchedCount} 个未匹配` : ' · 全部匹配'}
              </Text>
            </View>
          </View>

          {/* 未匹配警告 */}
          {preview.warnings.length > 0 && (
            <View style={styles.warningsCard}>
              <View style={styles.warningsHeader}>
                <TriangleAlert color={colors.danger} size={15} />
                <Text style={styles.warningsTitle}>{preview.unmatchedCount} 个动作未匹配到动作库</Text>
              </View>
              <Text style={styles.warningsDesc}>点击未匹配动作手动选择替换，或删除不需要的动作。</Text>
            </View>
          )}

          {/* 训练单元列表 */}
          {preview.plan.sessions.map((session, sessionIndex) => {
            const sessionMatches = preview.matches[sessionIndex] ?? [];
            return (
              <View key={sessionIndex} style={styles.sessionCard}>
                <View style={styles.sessionHeader}>
                  <ChevronDown color={colors.textMuted} size={16} />
                  <Text style={styles.sessionTitle}>{session.name}</Text>
                  <Text style={styles.sessionCount}>{session.exercises.length} 个动作</Text>
                </View>
                {session.exercises.map((exercise, exerciseIndex) => {
                  const match = sessionMatches[exerciseIndex];
                  return (
                    <ExercisePreviewRow
                      key={exerciseIndex}
                      exercise={exercise}
                      match={match}
                      onReplace={() => setPicker({ sessionIndex, exerciseIndex })}
                      onDelete={() => handleDeleteExercise(sessionIndex, exerciseIndex)}
                    />
                  );
                })}
              </View>
            );
          })}

          {/* 确认/重新生成按钮 */}
          <View style={styles.actionsRow}>
            <Pressable
              accessibilityRole="button"
              disabled={creating || loading}
              onPress={() => {
                setPreview(null);
                setError(null);
                handleGenerate();
              }}
              style={[styles.secondaryAction, (creating || loading) && styles.buttonDisabled]}
            >
              <RefreshCw color={colors.cyan} size={16} />
              <Text style={styles.secondaryActionText}>重新生成</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={creating}
              onPress={handleConfirmCreate}
              style={[styles.confirmButton, creating && styles.buttonDisabled]}
            >
              {creating ? <ActivityIndicator color={colors.ink} size="small" /> : <Check color={colors.ink} size={16} />}
              <Text style={styles.confirmButtonText}>确认创建</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* 动作选择弹窗 */}
      <Modal visible={picker !== null} transparent animationType="fade" onRequestClose={() => { setPicker(null); setPickerQuery(''); }}>
        <View style={styles.pickerOverlay}>
          <View style={styles.pickerCard}>
            <View style={styles.pickerNav}>
              <Text style={styles.pickerTitle}>选择替换动作</Text>
              <Pressable accessibilityLabel="关闭" onPress={() => { setPicker(null); setPickerQuery(''); }} style={styles.pickerClose}>
                <X color={colors.textMuted} size={18} />
              </Pressable>
            </View>
            <View style={styles.pickerSearchWrap}>
              <Search color={colors.textMuted} size={18} strokeWidth={2.2} />
              <TextInput
                accessibilityLabel="搜索动作"
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setPickerQuery}
                placeholder="搜索动作名称或器械"
                placeholderTextColor={colors.textDim}
                style={styles.pickerSearchInput}
                value={pickerQuery}
              />
            </View>
            <FlatList
              contentContainerStyle={styles.pickerList}
              data={pickerCandidates}
              keyExtractor={(item) => item.id}
              ListEmptyComponent={<Text style={styles.pickerEmpty}>没有匹配动作</Text>}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleReplaceExercise(item.id)}
                  style={styles.pickerRow}
                >
                  <View style={styles.pickerCopy}>
                    <Text style={styles.pickerName}>{item.chineseName}</Text>
                    <Text style={styles.pickerMeta}>{item.name} · {targetLabel(item.target)} · {equipmentLabel(item.equipment)}</Text>
                  </View>
                  <Plus color={colors.signal} size={16} />
                </Pressable>
              )}
            />
          </View>
        </View>
      </Modal>

      {/* 隐私同意弹窗 */}
      <AIConsentModal
        visible={consentVisible}
        onAccept={handleConsentAccept}
        onDecline={() => setConsentVisible(false)}
      />
    </Screen>
  );
}

function NavRow({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={styles.nav}>
      <Pressable accessibilityLabel="返回" onPress={onBack} style={styles.navButton}>
        <ArrowLeft color={colors.text} size={21} />
      </Pressable>
      <Text style={styles.navTitle}>{title}</Text>
      <View style={styles.navSpace} />
    </View>
  );
}

function ConditionItem({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.conditionItem}>
      <Text style={styles.conditionLabel}>{label}</Text>
      <Text style={styles.conditionValue}>{value}</Text>
    </View>
  );
}

function ExercisePreviewRow({
  exercise,
  match,
  onReplace,
  onDelete,
}: {
  exercise: { exerciseName: string; sets: number; repMin?: number; repMax?: number; restSeconds?: number; note?: string };
  match: ExerciseMatchResult | undefined;
  onReplace: () => void;
  onDelete: () => void;
}) {
  const matched = match?.matched ?? false;
  const exerciseName = match?.normalizedName?.chineseName ?? exercise.exerciseName;
  const repsText = exercise.repMin && exercise.repMax
    ? `${exercise.repMin}-${exercise.repMax} 次`
    : exercise.repMin
      ? `${exercise.repMin} 次`
      : '';
  const restText = exercise.restSeconds ? `休息 ${exercise.restSeconds}s` : '';

  return (
    <View style={[styles.exRow, !matched && styles.exRowUnmatched]}>
      <View style={styles.exHeader}>
        <View style={styles.exNameWrap}>
          {matched ? (
            <Check color={colors.signal} size={14} />
          ) : (
            <TriangleAlert color={colors.danger} size={14} />
          )}
          <Text style={styles.exName}>{exerciseName}</Text>
        </View>
        <View style={styles.exActions}>
          <Pressable accessibilityLabel="替换动作" hitSlop={8} onPress={onReplace}>
            <RefreshCw color={colors.textMuted} size={14} />
          </Pressable>
          <Pressable accessibilityLabel="删除动作" hitSlop={8} onPress={onDelete}>
            <X color={colors.textDim} size={14} />
          </Pressable>
        </View>
      </View>
      <View style={styles.exMeta}>
        <Text style={styles.exMetaText}>{exercise.sets} 组</Text>
        {repsText ? <Text style={styles.exMetaText}>· {repsText}</Text> : null}
        {restText ? <Text style={styles.exMetaText}>· {restText}</Text> : null}
        {!matched ? <Text style={styles.exMetaWarn}>· 未匹配</Text> : null}
      </View>
      {exercise.note ? <Text style={styles.exNote}>{exercise.note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 28, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  body: { flex: 1 },
  // 条件卡片
  conditionsCard: { marginTop: spacing.xl, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg },
  conditionsTitle: { ...typography.label, color: colors.text, fontSize: 14, marginBottom: spacing.md },
  conditionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  conditionItem: { minWidth: '45%', flexBasis: '45%' },
  conditionLabel: { ...typography.body, color: colors.textDim, fontSize: 10 },
  conditionValue: { ...typography.label, color: colors.text, fontSize: 13, marginTop: 2 },
  adjustButton: { marginTop: spacing.md, alignSelf: 'flex-start', height: 34, paddingHorizontal: spacing.lg, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  adjustText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  // 分化数
  field: { marginTop: spacing.xl },
  label: { ...typography.label, color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  splitChip: { minWidth: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.md, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center' },
  splitChipOn: { borderColor: colors.signal, backgroundColor: colors.signalSoft },
  splitNumber: { ...typography.data, color: colors.text, fontSize: 16 },
  splitNumberOn: { color: colors.signal },
  // 生成按钮
  generateButton: { marginTop: spacing.xxl, height: 52, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.sm },
  generateButtonText: { ...typography.label, color: colors.ink, fontSize: 15 },
  buttonDisabled: { opacity: 0.5 },
  // 加载提示
  loadingHint: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  loadingHintText: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18, flex: 1 },
  // 错误提示
  errorCard: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.danger },
  errorText: { ...typography.body, color: colors.danger, fontSize: 12, lineHeight: 18, flex: 1 },
  // 预览
  previewSection: { marginTop: spacing.xxl },
  previewHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: spacing.md },
  previewHeaderLeft: { flex: 1 },
  previewEyebrow: { ...typography.data, color: colors.cyan, fontSize: 10 },
  previewName: { ...typography.title, color: colors.text, fontSize: 20, marginTop: 4 },
  previewMeta: { ...typography.body, color: colors.textMuted, fontSize: 12, marginTop: 4 },
  // 警告
  warningsCard: { padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.danger, marginBottom: spacing.md },
  warningsHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  warningsTitle: { ...typography.label, color: colors.danger, fontSize: 13 },
  warningsDesc: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: spacing.xs, lineHeight: 16 },
  // 训练单元
  sessionCard: { marginTop: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.md },
  sessionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  sessionTitle: { ...typography.title, color: colors.text, fontSize: 15, flexShrink: 1 },
  sessionCount: { ...typography.body, color: colors.textDim, fontSize: 11, marginLeft: 'auto' },
  // 动作行
  exRow: { marginTop: spacing.xs, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, padding: spacing.md },
  exRowUnmatched: { borderColor: colors.danger, backgroundColor: colors.surface },
  exHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  exNameWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flex: 1 },
  exName: { ...typography.label, color: colors.text, fontSize: 13, flexShrink: 1 },
  exActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  exMeta: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs, flexWrap: 'wrap' },
  exMetaText: { ...typography.body, color: colors.textDim, fontSize: 10 },
  exMetaWarn: { ...typography.body, color: colors.danger, fontSize: 10 },
  exNote: { ...typography.body, color: colors.textMuted, fontSize: 10, marginTop: spacing.xs, lineHeight: 15 },
  // 操作按钮
  actionsRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl, paddingBottom: spacing.xxl },
  secondaryAction: { flex: 1, height: 48, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.sm },
  secondaryActionText: { ...typography.label, color: colors.cyan, fontSize: 13 },
  confirmButton: { flex: 1, height: 48, borderRadius: radii.pill, backgroundColor: colors.signal, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.sm },
  confirmButtonText: { ...typography.label, color: colors.ink, fontSize: 14 },
  // 动作选择弹窗
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  pickerCard: { width: '100%', maxWidth: 460, maxHeight: '85%', borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  pickerNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickerTitle: { ...typography.title, color: colors.text, fontSize: 15 },
  pickerClose: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  pickerSearchWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, margin: spacing.lg, minHeight: 46, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.ink, paddingHorizontal: spacing.md },
  pickerSearchInput: { ...typography.body, flex: 1, color: colors.text, fontSize: 14, minWidth: 0 },
  pickerList: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  pickerEmpty: { ...typography.body, color: colors.textDim, fontSize: 12, textAlign: 'center', paddingVertical: spacing.xl },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickerCopy: { flex: 1 },
  pickerName: { ...typography.label, color: colors.text, fontSize: 13 },
  pickerMeta: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
});
