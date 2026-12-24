import { ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react-native';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { ActionButton } from '@/components/shared/ActionButton';
import { formatEffectiveSets, formatWorkoutVolume } from '@/components/training/workout-log-display';
import { formatAIPlanPrescription } from '@/services/ai-plan-change-service';
import type { AIBodyFieldId } from '@/services/ai-prompt-builder';
import type { getAIWorkoutChoices, AIRequestPreview } from '@/services/ai-service';
import { WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { AIRequestScenario, AIWorkoutChoice, AIWorkoutContext, AIWorkoutGroup, AIWorkoutSnapshot, AIWorkoutTotals } from '@/types/ai';
import { AIWorkoutComparison, choiceDate, choiceTitle, scopeCounts } from './AIWorkoutEvidence';

export const aiScenarioDescriptions = {
  chat: {
    title: '健身问答',
    scope: '发送本次问题。可选附上一条指定回答、训练偏好、选中的训练记录或身体信息。',
  },
  plan: {
    title: '计划生成',
    scope: '发送本次本地计划的分化、动作与处方、锁定状态及已核实的候选。计划变更须另行确认。',
  },
  analysis: {
    title: '训练分析',
    scope: '按本次选择发送已生效训练记录。可选附上身体信息。',
  },
} satisfies Record<AIRequestScenario, { title: string; scope: string }>;

export type AIRequestOption = AIBodyFieldId | 'includePreferences';

export interface AIRequestPreviewOption {
  id: AIRequestOption;
  label: string;
  checked: boolean;
}

interface TrainingRecordSelection {
  choices: ReturnType<typeof getAIWorkoutChoices>;
  selectedIds: readonly string[];
  history?: AIRequestPreview['history'];
  workoutData?: string;
  onToggle: (id: string, checked: boolean) => void;
}

interface ReplyReferencePreview {
  content: string;
  onRemove: () => void;
}

type PlanChangePreview = NonNullable<AIRequestPreview['planChange']>;

interface AIConsentModalProps {
  scenario: AIRequestScenario;
  onAccept: () => void;
  onDecline: () => void;
  recipient?: string;
  request?: {
    alreadyAuthorized: boolean;
    model: string;
    recipient: string;
    fields: readonly { label: string; detail: string }[];
    options: readonly AIRequestPreviewOption[];
    onToggleOption: (option: AIRequestOption, checked: boolean) => void;
    trainingRecords?: TrainingRecordSelection;
    questionEvidenceCount?: number;
    periodEvidenceCount?: number;
    periodEvidenceLabels?: readonly string[];
    question?: string;
    temporary?: boolean;
    intentText?: string;
    replyReference?: ReplyReferencePreview;
    planChange?: PlanChangePreview;
    error: string | null;
  };
}

function ReplyReference({ content, onRemove }: ReplyReferencePreview) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const collapsible = content.length > 60 || content.split('\n').length > 3;
  return (
    <View style={[styles.scope, styles.scopeRow, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }]}>
      <View style={styles.inlineHeading}>
        <Text style={[typography.body, styles.headingText, { color: colors.textPrimary }]}>引用的 AI 回答</Text>
        <Pressable accessibilityRole="button" onPress={onRemove} style={styles.textAction}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>移除引用</Text>
        </Pressable>
      </View>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>仅发送选中的这条回答。</Text>
      <Text selectable numberOfLines={collapsible && !expanded ? 4 : undefined}
        style={[typography.supporting, { color: colors.textPrimary }]}>{content}</Text>
      {collapsible ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => setExpanded(!expanded)} style={styles.textAction}>
        <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{expanded ? '收起引用全文' : '查看引用全文'}</Text>
      </Pressable> : null}
    </View>
  );
}

function candidateNames(items: PlanChangePreview['units'][number]['additions']) {
  const notice = items[0]?.notice;
  const shared = items.length > 1 && notice && items.every((item) => item.notice === notice);
  const names = items.map((item) => {
    const repeated = items.some((other) => other.id !== item.id && other.name === item.name);
    const label = repeated ? `${item.name}（${item.id}）` : item.name;
    return !shared && item.notice ? `${label}（${item.notice}）` : label;
  });
  return names.join('、') + (shared ? `\n共同限制 · ${notice}` : '');
}

function PlanChangeUnit({ unit }: { unit: PlanChangePreview['units'][number] }) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const Chevron = expanded ? ChevronUp : ChevronDown;
  const locked = unit.rows.filter((row) => row.locked).length;
  return (
    <View style={[styles.scope, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => setExpanded(!expanded)} style={[styles.scopeRow, styles.disclosure]}>
        <View style={styles.headingText}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>第 {unit.number} 练</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            {unit.editable ? `锁定 ${locked} 项 · 新增候选 ${unit.additions.length} 项` : '锁定整练'}
          </Text>
        </View>
        <Chevron size={18} color={colors.textSecondary} accessible={false} />
      </Pressable>
      {expanded && <View style={styles.scopeRow}>
        {unit.rows.map((row, index) => {
          const detail = [formatAIPlanPrescription(row.prescription), row.exercise?.notice].filter(Boolean).join(' · ');
          return <View key={row.key} style={styles.copy}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              第 {index + 1} 项 · {row.exercise?.name ?? '本地动作'}{row.locked ? ' · 已锁定' : ''}
            </Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>{detail}</Text>
            {row.replacements.length ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              替换候选 · {candidateNames(row.replacements)}
            </Text> : null}
          </View>;
        })}
        {unit.additions.length ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          新增候选 · {candidateNames(unit.additions)}
        </Text> : null}
      </View>}
    </View>
  );
}

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;
export function PreviewCheckbox({ checked, label, onToggle, children }: {
  checked: boolean;
  label: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { theme: { colors } } = useAppearance();
  const [focused, setFocused] = useState(false);
  // 网页端 Pressable 已处理回车，复选框只补空格，并阻止页面跟着滚动。
  const webKeys = Platform.OS === 'web' ? {
    onKeyDown: (event: { key: string; repeat: boolean; preventDefault: () => void }) => {
      if (event.key !== ' ' && event.key !== 'Spacebar') return;
      event.preventDefault();
      if (!event.repeat) onToggle();
    },
  } : {};
  return (
    <Pressable {...webKeys} accessibilityRole="checkbox" accessibilityState={{ checked }} aria-checked={checked} tabIndex={0}
      accessibilityLabel={label} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onToggle}
      style={[styles.option, { borderColor: focused ? colors.focusRing : 'transparent' }]}>
      <View accessibilityElementsHidden importantForAccessibility="no"
        style={[styles.checkbox, { borderColor: checked ? colors.actionPrimary : colors.controlBorder,
          backgroundColor: checked ? colors.actionPrimary : colors.page }]}>
        {checked ? <Text style={{ color: colors.onActionPrimary }}>✓</Text> : null}
      </View>
      {children}
    </Pressable>
  );
}

function sentTotals({ effectiveSets, knownEffectiveSets, volumeKg, volumeComplete, timedSeconds }: AIWorkoutTotals) {
  const groups = effectiveSets ?? knownEffectiveSets ?? null;
  return [formatEffectiveSets(groups, effectiveSets !== null, groups !== null),
    `容量 ${formatWorkoutVolume(volumeKg, volumeComplete)}`, timedSeconds === undefined ? '' : `计时 ${timedSeconds} 秒`].filter(Boolean).join(' · ');
}

function sentGroup(group: AIWorkoutGroup) {
  const weight = (value: number | undefined) => value === undefined ? '重量未记' : `${value} kg`;
  const reps = (value: number | undefined) => value === undefined ? '次数未记' : `${value} 次`;
  const value = group.sides ? group.sides.map((item) => `${item.side === 'left' ? '左' : '右'}侧 ${weight(item.weightKg)} × ${reps(item.reps)}`).join(' · ')
    : group.type === 'timed' ? group.durationSeconds === undefined ? '时长未记' : `${group.durationSeconds} 秒`
      : `${weight(group.weightKg)} × ${reps(group.reps)}`;
  return [WORKOUT_SET_TYPE_LABELS[group.type], value, group.endedWith && `仅完成${group.endedWith === 'left' ? '左' : '右'}侧`].filter(Boolean).join(' · ');
}

function SentWorkout({ snapshot }: { snapshot: AIWorkoutSnapshot }) {
  const { theme: { colors } } = useAppearance();
  const primary = [typography.supporting, { color: colors.textPrimary }];
  const muted = [typography.supporting, { color: colors.textSecondary }];
  const source = { plan: '计划训练', free: '自由训练', manual: '补录训练' }[snapshot.source];
  return (
    <>
      <Text style={primary}>发送场次 {snapshot.session} · {snapshot.localDate} · {source}</Text>
      <Text style={muted}>{snapshot.completedActions} 个实做动作 · {sentTotals(snapshot)}</Text>
      {snapshot.exercises?.map((exercise, index) => <View key={`${exercise.action}-${index}`} style={styles.copy}>
        <Text style={primary}>{exercise.name} · {exercise.action}</Text>
        <Text style={muted}>{sentTotals(exercise)}</Text>
        {exercise.groups?.map((group, number) => <Text key={number} style={muted}>第 {number + 1} 个发送组 · {sentGroup(group)}</Text>)}
        {exercise.legacy && <Text style={muted}>旧汇总 · {exercise.legacy.weightKg ?? '未记重量'}{exercise.legacy.weightKg === undefined ? '' : ' kg'}
          {' · '}{exercise.legacy.reps ?? '未记次数'}{exercise.legacy.reps === undefined ? '' : ' 次'}</Text>}
        {exercise.omittedGroups ? <Text style={muted}>另有 {exercise.omittedGroups} 组未发送</Text> : null}
      </View>)}
      {snapshot.omittedActions ? <Text style={muted}>另有 {snapshot.omittedActions} 个动作明细未发送</Text> : null}
    </>
  );
}

function TrainingChoice({ choice, checked, status, onToggle, snapshot }: {
  choice: AIWorkoutChoice; checked: boolean; status: string; onToggle: () => void; snapshot: AIWorkoutSnapshot | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const title = choiceTitle(choice);
  const time = choiceDate(choice);
  const summaryLabel = snapshot ? expanded ? '收起实际发送明细' : '查看实际发送明细' : expanded ? '收起本机动作摘要' : '展开本机动作摘要';
  const supporting = [typography.supporting, { color: colors.textSecondary }];
  return (
    <View style={[styles.recordRow, { borderTopColor: colors.divider }]}>
      <PreviewCheckbox checked={checked} onToggle={onToggle}
        label={[title, time, choice.totalsLabel, status].filter(Boolean).join('，')}>
        <View style={[styles.headingText, styles.copy]}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{title}</Text>
          <Text style={supporting}>{time}</Text>
          <Text style={supporting}>{choice.totalsLabel}</Text>
          {status ? <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{status}</Text> : null}
        </View>
      </PreviewCheckbox>
      {snapshot || choice.actionSummaries.length ? (
        <View style={styles.details}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${summaryLabel}，${title}，${time}`}
            accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => setExpanded(!expanded)} style={styles.textAction}>
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{summaryLabel}</Text>
          </Pressable>
          {expanded ? <View style={[styles.summary, { backgroundColor: colors.surfaceInset }]}>
            {snapshot ? <SentWorkout snapshot={snapshot} /> : choice.actionSummaries.map((line, index) => (
              <Text key={index} style={[typography.supporting, { color: colors.textPrimary }]}>{line}</Text>
            ))}
          </View> : null}
        </View>
      ) : null}
    </View>
  );
}

function TrainingRecords({ choices, selectedIds, history, workoutData, onToggle }: TrainingRecordSelection) {
  const { theme: { colors } } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const [showPayload, setShowPayload] = useState(false);
  // 使用同一份冻结的发送正文。勾选列表中的本机摘要不会替代实际载荷。
  const payload = useMemo(() => workoutData ? JSON.parse(workoutData) as AIWorkoutContext : undefined, [workoutData]);
  const Chevron = expanded ? ChevronUp : ChevronDown;
  const summary = selectedIds.length
    ? `已选 ${selectedIds.length} 场 · 本次发送 ${history?.includedCount ?? 0} 场`
    : '本次未选择训练记录';
  return (
    <View style={[styles.scope, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }]}>
      {choices.length ? (
        <Pressable accessibilityRole="button" accessibilityLabel="选择训练记录" accessibilityState={{ expanded }} aria-expanded={expanded} accessibilityValue={{ text: summary }}
          onPress={() => setExpanded(!expanded)} style={[styles.scopeRow, styles.disclosure]}>
          <View style={styles.headingText}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>选择训练记录</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>{summary}</Text>
          </View>
          <Chevron color={colors.textSecondary} size={18} />
        </Pressable>
      ) : (
        <View style={styles.scopeRow}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>训练记录</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>暂无可选的已生效训练记录</Text>
        </View>
      )}
      {expanded ? (
        <View style={styles.recordList}>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>训练标题与完成钟点仅供本机核对。发送明细列出实际附带的日期、编号和数据。</Text>
          {choices.map((choice) => {
            const checked = selectedIds.includes(choice.id);
            const sentIndex = history?.includedLogIds.indexOf(choice.id) ?? -1;
            const sent = sentIndex >= 0;
            const detailed = history?.detailedLogIds.includes(choice.id);
            const status = checked ? sent ? detailed ? '含动作明细' : '仅发送摘要' : '受发送限制，本次省略' : '';
            return (
              <TrainingChoice key={choice.id} choice={choice} checked={checked} status={status} snapshot={payload?.workouts[sentIndex]}
                onToggle={() => onToggle(choice.id, !checked)} />
            );
          })}
          {payload && <View style={styles.details}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showPayload }} aria-expanded={showPayload}
              onPress={() => setShowPayload(!showPayload)} style={styles.textAction}>
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{showPayload ? '收起完整训练发送正文' : '查看完整训练发送正文'}</Text>
            </Pressable>
            {showPayload && <Text selectable style={[typography.supporting, { color: colors.textPrimary }]}>{JSON.stringify(payload, null, 2)}</Text>}
          </View>}
        </View>
      ) : null}
    </View>
  );
}

/** 设置页只管理本机场景权限，实际发送始终从逐次预览开始。 */
export function AIConsentModal({ scenario, onAccept, onDecline, request, recipient }: AIConsentModalProps) {
  const headingRef = useRef<View>(null);
  const [showIntentFields, setShowIntentFields] = useState(false);
  const fields = request?.fields.filter(({ label }) => !(label === '已选训练数据' && request.trainingRecords?.selectedIds.length === 0)
    && !(label === '仅提取本次条件' && request.intentText)
    && !(label === '本次问题' && request.question)
    && !(label === '已选答复引用' && request.replyReference)) ?? [];
  const { theme: { colors } } = useAppearance();
  const { title, scope } = aiScenarioDescriptions[scenario];
  const { width } = useWindowDimensions();
  const heading = request ? '发送预览' : `授权${title}`;
  const action = request ? request.alreadyAuthorized ? '确认发送' : '授权并发送' : '授权此场景';
  const analysis = request && scenario === 'analysis';
  const history = analysis ? request.trainingRecords?.history : undefined;
  const disabled = !!request?.error || (!!analysis && !(request.periodEvidenceCount ?? request.questionEvidenceCount ?? history?.includedCount));
  const footer = (
    <View style={[styles.footer, { backgroundColor: colors.page, borderTopColor: colors.divider,
      paddingHorizontal: width <= layout.compactWidth ? spacing.lg : spacing.page }]}>
      {analysis ? (
        <View style={styles.footerSummary} accessibilityLiveRegion="polite" aria-live="polite">
          {request.error ? <Text style={[typography.supporting, { color: colors.danger }]}>{request.error}</Text>
            : request.periodEvidenceCount ? <Text style={[typography.supporting, { color: colors.textPrimary }]}>
              本次发送 {request.periodEvidenceCount} 条所选匿名事实和范围类型
            </Text> : request.questionEvidenceCount ? <Text style={[typography.supporting, { color: colors.textPrimary }]}>
              本次只发送问题类别和所选 {request.questionEvidenceCount} 条匿名证据
            </Text> : history ? <>
              <Text style={[typography.supporting, { color: colors.textPrimary }]}>已选 {history.selectedCount} 场 · 本次发送 {history.includedCount} 场</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{scopeCounts(history)}</Text>
            </> : null}
        </View>
      ) : null}
      <View style={styles.actions}>
        <ActionButton style={styles.button} onPress={onDecline}>取消</ActionButton>
        <ActionButton style={styles.button} tone="primary" disabled={disabled} onPress={onAccept}>{action}</ActionButton>
      </View>
    </View>
  );

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" onRequestClose={onDecline}
      onShow={() => { if (Platform.OS === 'web') headingRef.current?.focus(); }}>
      <Screen modal scroll layout="standard" footer={footer} contentStyle={styles.content}>
        <View ref={headingRef} tabIndex={Platform.OS === 'web' ? -1 : undefined} accessibilityLabel={heading} style={styles.heading}>
          <ShieldCheck size={24} color={colors.actionPrimary} />
          <Text accessibilityRole="header" style={[typography.title, styles.headingText, { color: colors.textPrimary }]}>{heading}</Text>
        </View>
        {request ? (
          <>
            <View style={styles.copy}>
              <Text style={[typography.section, { color: colors.textPrimary }]}>{request.periodEvidenceCount ? '周月复盘解释' : request.intentText ? '仅提取本次条件' : request.planChange ? '计划变更' : title}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>接收方 {request.recipient} · {request.model}</Text>
              {request.questionEvidenceCount ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                仅解释下列证据。不发送原问句、名称、日期、备注、身体信息或其他训练记录。
              </Text> : null}
              {request.temporary ? <Text style={[typography.supporting, { color: colors.actionPrimary }]}>
                临时提问 · 本机不保存这次问答。服务商仍会收到下方确认的内容。
              </Text> : null}
              {!request.alreadyAuthorized ? (
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>确认时仅授权本机的{title}。可在 AI 设置撤回。</Text>
              ) : null}
            </View>
            <View style={styles.section}>
              <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>本次发送范围</Text>
              {request.intentText ? <>
                <View style={[styles.scope, styles.scopeRow, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }]}>
                  <Text style={[typography.body, { color: colors.textPrimary }]}>本次发送文本</Text>
                  <Text selectable style={[typography.body, { color: colors.textPrimary }]}>{request.intentText}</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>取消可改写。另附可选条件和动作序号，不附历史、身体数据或场地档案。</Text>
                </View>
                {fields.length ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: showIntentFields }} aria-expanded={showIntentFields} style={styles.textAction}
                  onPress={() => setShowIntentFields(!showIntentFields)}>
                  <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{showIntentFields ? '收起附带条件' : '查看附带条件和动作序号'}</Text>
                </Pressable> : null}
              </> : null}
              {request.question ? (
                <View style={[styles.scope, styles.scopeRow, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }]}>
                  <Text style={[typography.body, { color: colors.textPrimary }]}>本次问题</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>{request.question}</Text>
                </View>
              ) : null}
              {request.replyReference ? <ReplyReference {...request.replyReference} /> : null}
              {request.trainingRecords ? <TrainingRecords {...request.trainingRecords} /> : null}
              {!!request.periodEvidenceLabels?.length && <View style={styles.copy}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>本机证据对照</Text>
                {request.periodEvidenceLabels.map((label, index) => (
                  <Text key={index} style={[typography.supporting, { color: colors.textSecondary }]}>证据 {index + 1} · {label}</Text>
                ))}
              </View>}
              {history?.includedCount === 1
                ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{history.evidence.rows[0]?.totalsLabel}</Text>
                : history?.includedCount ? <AIWorkoutComparison history={history} /> : null}
              {fields.length && (!request.intentText || showIntentFields) ? (
                <View style={[styles.scope, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }]}>
                  {fields.map((field, index) => (
                    <View key={field.label} style={[styles.scopeRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider }]}>
                      <Text style={[typography.body, { color: colors.textPrimary }]}>{field.label}</Text>
                      <Text selectable={!!request.periodEvidenceCount} style={[typography.supporting, { color: colors.textSecondary }]}>{field.detail}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              {request.planChange ? <>
                <View style={[styles.scope, styles.scopeRow, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }]}>
                  <Text style={[typography.body, { color: colors.textPrimary }]}>本次变更目的</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>{request.planChange.purpose}</Text>
                </View>
                {request.planChange.units.map((unit) => <PlanChangeUnit key={unit.key} unit={unit} />)}
              </> : null}
            </View>
            {request.options.length ? (
              <View style={styles.section}>
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>可选附加资料</Text>
                {request.options.map((option) => (
                  <PreviewCheckbox key={option.id} checked={option.checked} label={option.label}
                    onToggle={() => request.onToggleOption(option.id, !option.checked)}>
                    <Text style={[typography.body, styles.headingText, { color: colors.textPrimary }]}>{option.label}</Text>
                  </PreviewCheckbox>
                ))}
              </View>
            ) : null}
            {request.error && !analysis ? (
              <Text accessibilityRole="alert" style={[typography.supporting, { color: colors.danger }]}>{request.error}</Text>
            ) : null}
          </>
        ) : (
          <View style={styles.copy}>
            {recipient ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>接收方 {recipient}</Text> : null}
            <Text style={[typography.body, { color: colors.textPrimary }]}>{scope}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>本机授权。每次发送前仍需核对范围并确认。</Text>
          </View>
        )}
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  inlineHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  headingText: { flex: 1, minWidth: 0 },
  section: { gap: spacing.sm },
  copy: { gap: spacing.xs },
  scope: { borderRadius: radii.panel },
  scopeRow: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, gap: spacing.xs },
  disclosure: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  recordList: { paddingHorizontal: spacing.md },
  hint: { ...typography.supporting, paddingBottom: spacing.sm },
  recordRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.xs },
  option: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: spacing.xs, borderWidth: 1, borderRadius: radii.small },
  details: { marginLeft: 30 },
  summary: { gap: spacing.sm, borderRadius: radii.small, padding: spacing.sm, marginBottom: spacing.xs },
  textAction: { minHeight: touchTargets.android, justifyContent: 'center', alignSelf: 'flex-start' },
  checkbox: { width: 22, height: 22, borderRadius: radii.small, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  footer: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  footerSummary: { paddingBottom: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { flex: 1, minWidth: 110 },
});
