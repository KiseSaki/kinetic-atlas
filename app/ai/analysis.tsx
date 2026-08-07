import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  BarChart3,
  Bot,
  ChevronRight,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { AIConsentModal } from '@/components/ai/AIConsentModal';
import { SimpleMarkdown } from '@/components/ai/SimpleMarkdown';
import { exercises as allExercises } from '@/data';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { latestWeight } from '@/services/body-weight-service';
import { analyzeTrainingWithAI } from '@/services/ai-service';
import {
  computeCycleStats,
  computeTrainingVolume,
  countWorkoutFrequency,
} from '@/services/statistics-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

/** 快捷分析模板 */
const ANALYSIS_TEMPLATES = [
  '分析我的训练频率和容量趋势',
  '我的训练动作选择是否合理？',
  '给我一些渐进超负荷的建议',
];

export default function AIAnalysisScreen() {
  const router = useRouter();
  const profile = useUserStore((s) => s.profile);
  const workoutLogs = useUserStore((s) => s.workoutLogs);
  const bodyWeightRecords = useUserStore((s) => s.bodyWeightRecords);
  const aiSettings = useUserStore((s) => s.aiSettings);
  const setAIConsent = useUserStore((s) => s.setAIConsent);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [consentVisible, setConsentVisible] = useState(false);
  const [pendingAction, setPendingAction] = useState(false);

  const weight = useMemo(() => latestWeight(bodyWeightRecords), [bodyWeightRecords]);

  const apiKeyReady = aiSettings.apiKey.trim().length > 0;
  const aiEnabled = aiSettings.enabled;
  const consentAccepted = aiSettings.consentAccepted;

  // 训练数据摘要
  const frequency = useMemo(() => countWorkoutFrequency(workoutLogs, new Date()), [workoutLogs]);
  const cycleStats = useMemo(() => computeCycleStats(workoutLogs), [workoutLogs]);
  const volume = useMemo(() => computeTrainingVolume(workoutLogs), [workoutLogs]);

  /** 生成分析报告 */
  const handleAnalyze = async () => {
    if (!apiKeyReady || !aiEnabled) return;

    if (!consentAccepted) {
      setPendingAction(true);
      setConsentVisible(true);
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const context = buildAIContext(profile, weight, workoutLogs, allExercises);
      const report = await analyzeTrainingWithAI(aiSettings.apiKey, aiSettings.selectedModelId, context);
      setResult(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成分析报告时出错，请重试');
    } finally {
      setLoading(false);
    }
  };

  /** 同意隐私条款后继续分析 */
  const handleConsentAccept = () => {
    setAIConsent(true);
    setConsentVisible(false);
    if (pendingAction) {
      setPendingAction(false);
      setLoading(true);
      setError(null);
      setResult(null);
      (async () => {
        try {
          const context = buildAIContext(profile, weight, workoutLogs, allExercises);
          const report = await analyzeTrainingWithAI(aiSettings.apiKey, aiSettings.selectedModelId, context);
          setResult(report);
        } catch (err) {
          setError(err instanceof Error ? err.message : '生成分析报告时出错，请重试');
        } finally {
          setLoading(false);
        }
      })();
    }
  };

  // AI 功能不可用时的引导
  if (!apiKeyReady || !aiEnabled) {
    return (
      <Screen scroll contentStyle={styles.screen}>
        <NavRow title="训练数据分析" onBack={() => router.back()} />
        <View style={styles.body}>
          <StatePanel
            kind="empty"
            title="AI 功能未启用"
            message={
              !apiKeyReady
                ? '请先在设置中填写 DeepSeek API Key，才能使用 AI 分析。'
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
      <NavRow title="训练数据分析" onBack={() => router.back()} />

      <Text style={styles.eyebrow}>AI ANALYSIS</Text>
      <Text style={styles.title}>训练数据分析</Text>
      <Text style={styles.intro}>
        AI 将分析你的历史训练数据，给出周期调整、动作替换和渐进超负荷建议。分析报告不持久化，每次重新生成。
      </Text>

      {/* 训练数据摘要 */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryHeader}>
          <BarChart3 color={colors.cyan} size={16} />
          <Text style={styles.summaryTitle}>训练数据摘要</Text>
        </View>
        <View style={styles.summaryGrid}>
          <SummaryItem label="累计训练" value={String(frequency.total)} />
          <SummaryItem label="本周打卡" value={String(frequency.week)} />
          <SummaryItem label="本月打卡" value={String(frequency.month)} />
          <SummaryItem label="完成周期" value={String(cycleStats.completedCycles)} />
          <SummaryItem label="总组数" value={String(volume.totalSets)} />
          <SummaryItem label="训练容量" value={formatVolume(volume.totalVolumeKg)} />
        </View>
        {frequency.total === 0 && (
          <Text style={styles.summaryHint}>暂无训练记录，AI 分析将基于你的偏好和身体数据进行通用建议。</Text>
        )}
      </View>

      {/* 快捷模板 */}
      <View style={styles.templatesSection}>
        <Text style={styles.templatesTitle}>快捷分析</Text>
        <View style={styles.templates}>
          {ANALYSIS_TEMPLATES.map((template) => (
            <Pressable
              accessibilityRole="button"
              key={template}
              disabled={loading}
              onPress={handleAnalyze}
              style={[styles.templateChip, loading && styles.buttonDisabled]}
            >
              <Text style={styles.templateText}>{template}</Text>
              <ChevronRight color={colors.textDim} size={13} />
            </Pressable>
          ))}
        </View>
      </View>

      {/* 生成按钮 */}
      {!result && (
        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={handleAnalyze}
          style={[styles.generateButton, loading && styles.buttonDisabled]}
        >
          {loading ? <ActivityIndicator color={colors.ink} size="small" /> : <Bot color={colors.ink} size={18} />}
          <Text style={styles.generateButtonText}>
            {loading ? 'AI 正在分析...' : '生成分析报告'}
          </Text>
        </Pressable>
      )}

      {/* 加载提示 */}
      {loading && (
        <View style={styles.loadingHint}>
          <Bot color={colors.cyan} size={20} />
          <Text style={styles.loadingHintText}>
            AI 正在分析你的训练数据，通常需要 20-60 秒，请耐心等待...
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

      {/* 分析结果 */}
      {result && (
        <View style={styles.resultSection}>
          <View style={styles.resultHeader}>
            <View style={styles.resultHeaderLeft}>
              <Text style={styles.resultEyebrow}>分析报告</Text>
              <Text style={styles.resultMeta}>由 DeepSeek 生成 · 仅供参考</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={loading}
              onPress={() => {
                setResult(null);
                setError(null);
                handleAnalyze();
              }}
              style={[styles.regenerateButton, loading && styles.buttonDisabled]}
            >
              <RefreshCw color={colors.cyan} size={15} />
              <Text style={styles.regenerateText}>重新生成</Text>
            </Pressable>
          </View>
          <View style={styles.resultCard}>
            <SimpleMarkdown content={result} />
          </View>
          <Text style={styles.disclaimer}>
            AI 回答仅供参考，不涉及医疗诊断或治疗承诺。如有伤病建议咨询专业医生。
          </Text>
        </View>
      )}

      <AIConsentModal
        visible={consentVisible}
        onAccept={handleConsentAccept}
        onDecline={() => { setConsentVisible(false); setPendingAction(false); }}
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

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryItem}>
      <Text style={styles.summaryValue}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

function formatVolume(kg: number): string {
  if (kg >= 1000) return `${Math.round(kg / 100) / 10}k`;
  return String(kg);
}

const styles = StyleSheet.create({
  screen: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  body: { flex: 1 },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  navButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 28, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, maxWidth: 520 },
  // 摘要卡片
  summaryCard: { marginTop: spacing.xl, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg },
  summaryHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  summaryTitle: { ...typography.label, color: colors.text, fontSize: 14 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  summaryItem: { minWidth: '30%', flexBasis: '30%' },
  summaryValue: { ...typography.data, color: colors.signal, fontSize: 20 },
  summaryLabel: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  summaryHint: { ...typography.body, color: colors.textDim, fontSize: 11, marginTop: spacing.md, lineHeight: 16 },
  // 快捷模板
  templatesSection: { marginTop: spacing.xl },
  templatesTitle: { ...typography.label, color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  templates: { gap: spacing.sm },
  templateChip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  templateText: { ...typography.body, color: colors.text, fontSize: 13, flex: 1 },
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
  // 结果
  resultSection: { marginTop: spacing.xxl, paddingBottom: spacing.xxl },
  resultHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: spacing.md },
  resultHeaderLeft: { flex: 1 },
  resultEyebrow: { ...typography.data, color: colors.cyan, fontSize: 10 },
  resultMeta: { ...typography.body, color: colors.textMuted, fontSize: 11, marginTop: 4 },
  regenerateButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 34, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.cyan },
  regenerateText: { ...typography.label, color: colors.cyan, fontSize: 12 },
  resultCard: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, lineHeight: 15, marginTop: spacing.md },
});
