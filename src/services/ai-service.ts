import {
  aiBodyFields, buildAIContext, buildAIPlanChangePrompt, buildAnalysisPrompt, buildChatSystemPrompt, buildPlanGenerationPrompt,
  buildTrainingIntentPrompt, formatProfileSummary, type AIBodyField, type AIBodyFieldId, type AIContext,
} from '@/services/ai-prompt-builder';
import {
  AI_REPLY_REFERENCE_MARKER, AI_REPLY_REFERENCE_MAX_LENGTH, isAIReplyReferenceCurrent, readAIReplyReference,
  type AIReplyReference, type AIReplyReferenceSelection,
} from '@/services/ai-chat-privacy';
import { AI_PLAN_CHANGE_MARKER, aiPlanChangeRequestData, validateAIPlanChangeReply, type AIPlanChangeIntent, type AIPlanChangeProposal } from '@/services/ai-plan-change-service';
import { redactAISecret } from '@/services/ai-secret';
import { aiEndpoint, aiEndpointScope, aiRecipient, DEEPSEEK_ENDPOINT, redactAIEndpoint, type AIEndpoint } from '@/services/ai-endpoint';
import { readTrainingIntentReply, staleTrainingIntent, trainingIntentData, type AITrainingIntentInput } from '@/services/ai-training-intent';
import { AI_WORKOUT_DATA_MARKER, buildAITrainingContext } from '@/services/ai-workout-context-service';
import {
  isWorkoutPeriodExplanationCurrent, prepareWorkoutPeriodExplanation, readWorkoutPeriodInterpretations,
  staleWorkoutPeriodExplanation, workoutPeriodExplanationInstruction,
  type PreparedWorkoutPeriodExplanation, type WorkoutPeriodExplanationSelection, type WorkoutPeriodInterpretation,
} from '@/services/ai-workout-period-explanation';
import { prepareWorkoutQuestionEvidence, staleWorkoutQuestion, type AIWorkoutQuestionSelection } from '@/services/ai-workout-question';
import { callAIChatCompletions, canceledAIRequest, type AIFetchLike, type AIMessage } from '@/services/deepseek-transport';
import { trainingAdjustmentModelInput, validateTrainingAdjustmentReply, type TrainingAdjustmentPreview } from '@/services/training-adjustment-service';
import type { TrainingAdjustmentIntent } from '@/services/training-adjustment-intent';
import { isWorkoutAssistantCurrent, workoutAssistantRequestData, WORKOUT_ASSISTANT_DATA_MARKER, type WorkoutAssistantScope } from '@/services/workout-assistant-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { WorkoutQuestionData } from '@/services/workout-question-service';
import type { AIRequestScenario, AISettings, AIWorkoutPreviewRange, AIWorkoutReviewCycles, ChatSession } from '@/types/ai';
import type { WorkoutDraft, WorkoutLog } from '@/types/training';
import { equipmentLabel } from '@/utils/labels';

export { buildAIContext, buildAnalysisPrompt, buildChatSystemPrompt, buildPlanGenerationPrompt, redactAISecret };
export { listDeepSeekModels, testAIConnection } from '@/services/deepseek-transport';
export { getAIWorkoutChoices } from '@/services/ai-workout-context-service';
export type { AIContext, AIFetchLike };

type RequestSettings = AISettings & { credentialRevision?: number; origin?: AISettings; endpoint?: AIEndpoint };
type AIWorkoutHistory = Pick<WorkoutLogHistory, 'logs' | 'byLog'>;
export type AIWorkoutSelection = readonly Readonly<{ log: WorkoutLog; headId: string | null | undefined }>[];
export type AIPersonalData = Pick<AIContext, 'profile' | 'latestWeight'>;
export interface AIPersonalSelection {
  readonly bodyFields: readonly AIBodyField[];
  readonly preferences?: string;
}

export interface AIRequestAuthority {
  getSettings: () => RequestSettings;
  getWorkoutLogHistory?: () => AIWorkoutHistory;
  getWorkoutQuestionData?: () => WorkoutQuestionData;
  getWorkoutPeriod?: () => WorkoutPeriodExplanationSelection | undefined;
  getPersonalData?: () => AIPersonalData;
  isTrainingAdjustmentCurrent?: (preview: TrainingAdjustmentPreview) => boolean;
  isPlanChangeCurrent?: (intent: AIPlanChangeIntent) => boolean;
  getActiveWorkout?: () => WorkoutDraft | null | undefined;
  getActiveChatSession?: () => ChatSession | null | undefined;
  subscribe?: (listener: () => void) => () => void;
}

export type AIRequestInput = { scenario: 'plan'; intent: AITrainingIntentInput; adjustment?: never; planChange?: never; context?: never }
  | {
    scenario: 'analysis'; context: WorkoutQuestionData; workoutQuestion: AIWorkoutQuestionSelection; intent?: never;
    selectedLogIds?: never; reviewLogIds?: never; bodyFieldIds?: never; reviewCycles?: never;
  }
  | ({ context: AIContext; intent?: never; workoutHistory?: AIWorkoutHistory } & (
  | { scenario: 'plan'; adjustment: TrainingAdjustmentPreview; planChange?: never }
  | { scenario: 'plan'; planChange: AIPlanChangeIntent; adjustment?: never }
  | {
    scenario: 'analysis'; selectedLogIds?: readonly string[]; reviewLogIds?: readonly string[];
    reviewCycles?: AIWorkoutReviewCycles; bodyFieldIds?: readonly AIBodyFieldId[]; workoutQuestion?: never;
  }
  | {
    scenario: 'chat'; message: string; selectedLogIds?: readonly string[];
    includePreferences?: boolean; bodyFieldIds?: readonly AIBodyFieldId[]; workoutAssistant?: WorkoutAssistantScope;
    replyReference?: AIReplyReferenceSelection;
  }
));

interface AIRequestField {
  label: string;
  detail: string;
}

export interface AIRequestPreview {
  readonly scenario: AIRequestScenario;
  readonly model: string;
  readonly recipient: string;
  readonly fields: readonly Readonly<AIRequestField>[];
  readonly messages: readonly Readonly<AIMessage>[];
  readonly question?: string;
  readonly intentText?: string;
  readonly replyReference?: string;
  readonly planChange?: Pick<NonNullable<ReturnType<typeof aiPlanChangeRequestData>>, 'purpose' | 'units'>;
  readonly history?: Readonly<AIWorkoutPreviewRange>;
  readonly workoutData?: string;
  readonly bodyFields?: readonly AIBodyField[];
  readonly questionEvidenceCount?: number;
}

export interface AIWorkoutPeriodPreview extends AIRequestPreview {
  readonly scenario: 'analysis';
  readonly periodEvidenceCount: number;
}

interface AIWorkoutPeriodResult {
  scenario: 'analysis';
  interpretations: readonly WorkoutPeriodInterpretation[];
}

export type AIRequestResult =
  | { scenario: 'plan'; mode: 'intent'; intent: TrainingAdjustmentIntent }
  | { scenario: 'plan'; mode: 'adjustment'; base: TrainingAdjustmentPreview; preview: TrainingAdjustmentPreview; explanation: string }
  | { scenario: 'plan'; mode: 'change'; proposal: AIPlanChangeProposal }
  | { scenario: 'analysis'; text: string }
  | { scenario: 'chat'; text: string };

interface AIRequestSnapshot {
  credentialRevision: number | undefined;
  origin: AISettings | undefined;
  consent: AISettings['sceneConsent'];
  authorized: boolean;
  key: string;
  model: string;
  endpoint: AIEndpoint;
  adjustment?: TrainingAdjustmentPreview;
  intent?: Pick<AITrainingIntentInput, 'rowCount' | 'isCurrent'>;
  planChange?: AIPlanChangeIntent;
  workoutAssistant?: WorkoutAssistantScope;
  replyReference?: AIReplyReference;
  chatSessionId?: string;
  workoutSelection: AIWorkoutSelection;
  personalSelection?: AIPersonalSelection;
  workoutQuestion?: { choice: AIWorkoutQuestionSelection; body: string; version: string };
  workoutPeriod?: PreparedWorkoutPeriodExplanation;
}

const pending = new WeakMap<AIRequestPreview, AIRequestSnapshot>();

export function isAIScenarioAuthorized(settings: AISettings, scenario: AIRequestScenario): boolean {
  return settings.enabled && !!settings.sceneConsent && Object.hasOwn(settings.sceneConsent, scenario) && settings.sceneConsent[scenario] === true;
}

function historyField(range: AIWorkoutPreviewRange): AIRequestField {
  const { selectedCount, includedCount, detailCount, summaryCount, omittedCount, from, to, truncated } = range;
  return {
    label: '已选训练数据',
    detail: includedCount
      ? `${from} 至 ${to}，发送 ${includedCount} 场（${detailCount} 场含动作明细，${summaryCount} 场仅摘要）。${omittedCount ? `另有 ${omittedCount} 场未发送。` : ''}${truncated ? '已按发送限制裁剪。' : ''}`
      : selectedCount ? '所选记录不在发送范围内。' : '本次未选择训练记录。',
  };
}

/** 报告范围只决定可勾选场次，仍须用户逐场选择。 */
export function aiWorkoutReviewScope(logs: readonly WorkoutLog[], reviewLogIds?: readonly string[]) {
  if (!reviewLogIds) return logs;
  const allowed = new Set(reviewLogIds);
  return logs.filter(({ id }) => allowed.has(id));
}

/** 仅核对实际发送的场次。未选记录进入最近窗口时，不能改变已确认的样本。 */
export function aiWorkoutSelectionError(selection: AIWorkoutSelection, history: AIWorkoutHistory | undefined): string | null {
  if (selection.length && !history) return '无法核对所选训练，请重新查看发送预览。';
  for (const { log, headId } of selection) {
    const view = history?.byLog.get(log.id);
    if (view?.duplicateLogId || (view && view.branches.length > 1)) {
      return '所选训练记录有重复标识或修订分歧，请先核对。';
    }
    if (!view || headId !== view.headId || (view.effective !== log && JSON.stringify(view.effective) !== JSON.stringify(log))) {
      return '所选训练记录已变化，请重新查看发送预览。';
    }
  }
  return null;
}

function workoutSelectionError(
  preview: AIRequestPreview, snapshot: AIRequestSnapshot, getHistory: AIRequestAuthority['getWorkoutLogHistory'],
  getQuestionData?: AIRequestAuthority['getWorkoutQuestionData'],
  getPeriod?: AIRequestAuthority['getWorkoutPeriod'],
): string | null {
  if (snapshot.workoutPeriod) {
    try {
      return isWorkoutPeriodExplanationCurrent(snapshot.workoutPeriod, getPeriod?.()) ? null : staleWorkoutPeriodExplanation;
    } catch {
      return staleWorkoutPeriodExplanation;
    }
  }
  if (snapshot.workoutQuestion) {
    const { choice, version, body } = snapshot.workoutQuestion;
    if (!getQuestionData || !preview.questionEvidenceCount) return staleWorkoutQuestion;
    try {
      const current = prepareWorkoutQuestionEvidence(getQuestionData(), choice);
      return current.body === body && current.version === version ? null : staleWorkoutQuestion;
    } catch {
      return staleWorkoutQuestion;
    }
  }
  if (preview.scenario === 'analysis' && !preview.history?.includedCount) return '请至少选择一场可发送的训练。';
  return snapshot.workoutSelection.length ? aiWorkoutSelectionError(snapshot.workoutSelection, getHistory?.()) : null;
}

/** 首次授权前与发送时使用相同的实际样本校验。 */
export function aiRequestWorkoutError(
  preview: AIRequestPreview, getHistory?: AIRequestAuthority['getWorkoutLogHistory'], getQuestionData?: AIRequestAuthority['getWorkoutQuestionData'],
  getPeriod?: AIRequestAuthority['getWorkoutPeriod'],
): string | null {
  const snapshot = pending.get(preview);
  return snapshot ? workoutSelectionError(preview, snapshot, getHistory, getQuestionData, getPeriod) : '发送预览已取消或使用，请重新查看。';
}

/** 回包保留本机样本凭据，交给复盘页面继续核对。 */
export function aiRequestWorkoutSelection(preview: AIRequestPreview): AIWorkoutSelection | undefined {
  return pending.get(preview)?.workoutSelection;
}

export function aiRequestPersonalSelection(preview: AIRequestPreview): AIPersonalSelection | undefined {
  return pending.get(preview)?.personalSelection;
}

/** 以实际发送的字段为准。未勾选的资料变化不影响已经核对的请求。 */
export function aiPersonalSelectionError(selection: AIPersonalSelection, live: AIPersonalData | undefined): string | null {
  if (!live) return '无法核对所选个人资料，请重新查看发送预览。';
  const available = aiBodyFields(live);
  if (selection.bodyFields.some(({ id, value }) => !available.some((field) => field.id === id && field.value === value))
    || (selection.preferences !== undefined && selection.preferences !== formatProfileSummary(live.profile))) {
    return '所选个人资料已变化，请重新查看发送预览。';
  }
  return null;
}

// 仅比较字符串无法识别切号后切回，或短时间切走又切回同一个模型。
function matchesSettings(snapshot: AIRequestSnapshot, settings: RequestSettings) {
  return settings.enabled && snapshot.consent === settings.sceneConsent && settings.apiKey.trim() === snapshot.key
    && settings.selectedModelId.trim() === snapshot.model && settings.credentialRevision === snapshot.credentialRevision
    && aiEndpointScope(settings.endpoint ?? DEEPSEEK_ENDPOINT) === aiEndpointScope(snapshot.endpoint)
    && settings.origin === snapshot.origin;
}

/** 首次授权、重新选择附带资料和实际发送前，复查账号、模型与本次输入。 */
export function aiRequestIntentError(
  preview: AIRequestPreview, settings: RequestSettings, isAdjustmentCurrent?: AIRequestAuthority['isTrainingAdjustmentCurrent'],
): string | null {
  const snapshot = pending.get(preview);
  if (!snapshot) return '发送预览已取消或使用，请重新查看。';
  if (snapshot.intent && !snapshot.intent.isCurrent()) return staleTrainingIntent;
  if (snapshot.adjustment && !isAdjustmentCurrent?.(snapshot.adjustment)) return '本地训练方案已变化，请重新预览。';
  return matchesSettings(snapshot, settings) ? null : '本机凭据、授权或模型设置已变化，请重新查看发送预览。';
}

/** 周月解释沿用训练分析授权；预览只包含本次白名单生成的消息。 */
export function prepareAIWorkoutPeriodRequest(selection: WorkoutPeriodExplanationSelection, settings: RequestSettings): AIWorkoutPeriodPreview {
  const key = settings.apiKey.trim();
  const endpoint = settings.endpoint ? aiEndpoint(settings.endpoint.provider, settings.endpoint.baseUrl, key) : DEEPSEEK_ENDPOINT;
  const model = settings.selectedModelId.trim();
  if (!settings.enabled || !key || !model) throw new Error('请先启用 AI 并配置凭据和模型。');
  const workoutPeriod = prepareWorkoutPeriodExplanation(selection);
  const instructions = workoutPeriodExplanationInstruction;
  if ([workoutPeriod.body, instructions, model].some((value) => redactAIEndpoint(redactAISecret(value, key), endpoint) !== value)) {
    throw new Error('当前凭据与复盘发送字段重合，请检查 AI 设置。');
  }
  const preview: AIWorkoutPeriodPreview = Object.freeze({
    scenario: 'analysis', model, recipient: aiRecipient(endpoint), periodEvidenceCount: workoutPeriod.evidence.length,
    fields: Object.freeze([
      Object.freeze({ label: '匿名事实原文（JSON）', detail: workoutPeriod.body }),
      Object.freeze({ label: '模型解释规则', detail: instructions }),
    ]),
    messages: Object.freeze([
      Object.freeze({ role: 'system' as const, content: instructions }),
      Object.freeze({ role: 'user' as const, content: workoutPeriod.body }),
    ]),
  });
  pending.set(preview, {
    consent: settings.sceneConsent, authorized: isAIScenarioAuthorized(settings, 'analysis'),
    model, key, endpoint, credentialRevision: settings.credentialRevision, origin: settings.origin, workoutSelection: [], workoutPeriod,
  });
  return preview;
}

/** 只生成本次将发送的字段并冻结快照。用户取消时释放，无持久化。 */
export function prepareAIRequest(input: AIRequestInput, settings: RequestSettings, activeChatSession?: ChatSession | null): AIRequestPreview {
  const { scenario } = input;
  const key = settings.apiKey.trim();
  const endpoint = settings.endpoint ? aiEndpoint(settings.endpoint.provider, settings.endpoint.baseUrl, key) : DEEPSEEK_ENDPOINT;
  const redact = (value: string) => redactAIEndpoint(redactAISecret(value, key), endpoint);
  const model = settings.selectedModelId.trim();
  const fields: AIRequestField[] = [];
  const messages: AIMessage[] = [];
  let question: string | undefined;
  let intentText: string | undefined;
  let replyReference: AIReplyReference | undefined;
  let publishedReference: string | undefined;
  let planChange: AIRequestPreview['planChange'];
  let history: AIWorkoutPreviewRange | undefined;
  let workoutData: string | undefined;
  let bodyFields: readonly AIBodyField[] | undefined;
  let personalSelection: AIPersonalSelection | undefined;
  let workoutQuestion: AIRequestSnapshot['workoutQuestion'];
  const workoutAssistant = input.scenario === 'chat' ? input.workoutAssistant : undefined;
  const reviewLogIds = input.scenario === 'analysis' && input.reviewLogIds ? [...input.reviewLogIds] : undefined;
  const requestedLogIds = input.scenario === 'plan' || workoutAssistant ? [] : [...(input.selectedLogIds ?? [])];
  let workoutSelection: AIWorkoutSelection = [];
  if (input.scenario === 'analysis' && 'workoutQuestion' in input) {
    if (!input.workoutQuestion) throw new Error(staleWorkoutQuestion);
    if (!settings.enabled || !key || !model) throw new Error('请先启用 AI 并配置凭据和模型。仍可查看本机记录。');
    const choice = { selection: { ...input.workoutQuestion.selection }, evidenceIds: [...input.workoutQuestion.evidenceIds] };
    const { title, evidence, body, version } = prepareWorkoutQuestionEvidence(input.context, choice);
    if (redact(body) !== body) throw new Error('当前凭据与所选内容重合，请检查 AI 设置后重新预览。');
    workoutQuestion = { choice, body, version };
    fields.push({ label: '问题类别', detail: title }, ...evidence.map((detail, index) => ({ label: `证据 ${index + 1}`, detail })));
    messages.push({
      role: 'system',
      content: `用简短中文解释“${title}”，可按所选证据的序号引用。`
        + '仅说明所给数字和缺口。未知不等于零。组数和容量是各场实绩，不能根据它们的变化判断单组或整场强弱。无从比较时明确说明。禁止把样本当作整轮、全部历史或个人纪录，禁止臆测原因、疲劳、疼痛、意愿或训练效果。',
    }, { role: 'user', content: body });
  } else if (input.scenario === 'plan' && input.intent) {
    if (!settings.enabled || !key || !model) throw new Error('请先启用 AI 并配置凭据和模型，或继续在本机识别。');
    const data = trainingIntentData(input.intent, key);
    const json = JSON.stringify(data);
    if (redact(json) !== json) throw new Error('当前凭据与可用条件重合，请检查 AI 设置后重新预览。');
    intentText = data.text;
    const labels = (names: Record<string, string>) => Object.entries(names).map(([id, label]) => `${label}（${id}）`).join('、');
    fields.push(
      { label: '仅提取本次条件', detail: '只发送下方短句和公开选项。结果需要逐项核对，不会开练或修改计划。' },
      { label: '取舍和位置', detail: `${labels(data.options.strategies)}。可用序号 ${data.options.positions.join('、')}。` },
      { label: '器械选项', detail: labels(data.options.equipment) },
      { label: '设施选项', detail: labels(data.options.facilities) },
    );
    messages.push({ role: 'system', content: buildTrainingIntentPrompt() }, { role: 'user', content: json });
  } else if (input.scenario === 'plan' && input.planChange) {
    const plan = aiPlanChangeRequestData(input.planChange);
    if (!plan) throw new Error('请先确认可审阅的本地计划。');
    const data = `${AI_PLAN_CHANGE_MARKER}\n${plan.json}`;
    if (redact(data) !== data) throw new Error('当前凭据与计划数据重合，请检查 AI 设置后重新预览。');
    planChange = Object.freeze({ purpose: plan.purpose, units: plan.units });
    fields.push({ label: '计划变更范围', detail: `${plan.sessions} 练，${plan.lockedRows} 个位置已锁定。` });
    messages.push({ role: 'system', content: buildAIPlanChangePrompt() }, { role: 'user', content: data });
  } else if (input.scenario === 'plan') {
    const candidateData = trainingAdjustmentModelInput(input.adjustment);
    if (!candidateData) throw new Error('请先生成可用的本地训练方案。');
    const rows = candidateData.sessions.flat();
    const data = `本机合格候选（JSON）\n${JSON.stringify(candidateData)}`;
    if (redact(data) !== data) throw new Error('当前凭据与动作候选重合，请检查 AI 设置后重新预览。');
    fields.push(
      { label: '训练条件', detail: `训练目标、${candidateData.minutes} 分钟、${candidateData.equipment.map(equipmentLabel).join('、')}。` },
      { label: '已核对的训练单元', detail: `${candidateData.sessions.length} 练、${rows.length} 个动作位置（${rows.filter(({ locked }) => locked).length} 个已锁定），含本地组次和休息处方。` },
      { label: '动作候选', detail: '仅发送内置动作的名称、ID、主练肌群、器械和动作模式。自定义动作留在本机。' },
    );
    messages.push(
      { role: 'system', content: buildPlanGenerationPrompt() },
      { role: 'user', content: data },
    );
  } else if (input.scenario === 'chat' && workoutAssistant) {
    if (input.replyReference) throw new Error('训练助手仅使用当前动作，请在健身问答中引用答复。');
    question = redact(input.message.trim());
    if (!question) throw new Error('请输入要发送的问题。');
    const workout = workoutAssistantRequestData(workoutAssistant);
    if (!workout) throw new Error('这次动作上下文已失效，请重新预览。');
    const data = `${WORKOUT_ASSISTANT_DATA_MARKER}\n${workout.json}`;
    if (redact(data) !== data) throw new Error('当前凭据与动作数据重合，请检查 AI 设置后重新预览。');
    fields.push(
      { label: '本次问题', detail: '只包含本次明确提交的提问文字。' },
      { label: '当前动作', detail: `发送动作和最近 ${workout.count} 个已确认组。${workout.omitted ? `省略较早的 ${workout.omitted} 组。` : ''}` },
    );
    messages.push({ role: 'system', content: buildChatSystemPrompt(input.context, { activeWorkout: true }) },
      { role: 'user', content: data }, { role: 'user', content: question });
  } else {
    const { context } = input;
    const workoutHistory = 'workoutHistory' in input ? input.workoutHistory : undefined;
    if (requestedLogIds.length && !workoutHistory) throw new Error('无法核对所选训练，请重新查看发送预览。');
    const available = aiBodyFields(context);
    const selected = available.filter(({ id }) => input.bodyFieldIds?.includes(id));
    const preferences = input.scenario === 'chat' && input.includePreferences ? formatProfileSummary(context.profile) : undefined;
    if (selected.length || preferences !== undefined) personalSelection = Object.freeze({
      bodyFields: Object.freeze(selected.map((field) => Object.freeze(field))), ...(preferences === undefined ? {} : { preferences }),
    });
    bodyFields = Object.freeze(available.map((field) => Object.freeze({ ...field, value: redact(field.value) })));
    const training = buildAITrainingContext(
      aiWorkoutReviewScope(workoutHistory?.logs ?? [], reviewLogIds), requestedLogIds, input.scenario, context.catalog,
      input.scenario === 'analysis' ? input.reviewCycles : undefined, (value) => redact(value),
    );
    history = training.range;
    workoutSelection = Object.freeze(training.selectedLogs.map((log) => {
      const view = workoutHistory?.byLog.get(log.id);
      const headId = view && !view.duplicateLogId && view.branches.length <= 1 ? view.headId : undefined;
      return Object.freeze({ log, headId });
    }));
    const data: AIMessage[] = [];
    if (history.includedCount) {
      workoutData = JSON.stringify(training.payload);
      const content = `${AI_WORKOUT_DATA_MARKER}\n${workoutData}`;
      if (redact(content) !== content) throw new Error('当前凭据与训练数据重合，请检查 AI 设置后重新预览。');
      data.push({ role: 'user', content });
    }
    if (input.scenario === 'analysis') {
      messages.push({ role: 'system', content: buildAnalysisPrompt(selected) }, ...data, {
        role: 'user', content: '请分析所选训练数据并给出建议。',
      });
    } else {
      question = redact(input.message.trim());
      if (!question) throw new Error('请输入要发送的问题。');
      fields.push({ label: '本次问题', detail: '只包含本次明确提交的提问文字。' });
      if (input.replyReference) {
        const { sessionId, messageId } = input.replyReference;
        const reference = activeChatSession?.id === sessionId ? readAIReplyReference(activeChatSession, messageId) : null;
        if (!reference) throw new Error(`所选答复不可引用，请选择当前会话内 1–${AI_REPLY_REFERENCE_MAX_LENGTH} 字符的 AI 答复。`);
        replyReference = reference;
        publishedReference = redact(reference.content);
        data.push({ role: 'user', content: `${AI_REPLY_REFERENCE_MARKER}\n${JSON.stringify({ content: publishedReference })}` });
        fields.push({ label: '已选答复引用', detail: '发送下方这条答复，并隐藏其中的凭据。' });
      }
      if (preferences !== undefined) fields.push({ label: '训练偏好', detail: preferences });
      messages.push({ role: 'system', content: buildChatSystemPrompt(context, {
        includePreferences: input.includePreferences === true,
        bodyFields: selected,
        replyReference: publishedReference !== undefined,
      }) }, ...data, { role: 'user', content: question });
    }
    fields.push(historyField(history));
  }
  const preview: AIRequestPreview = Object.freeze({
    scenario,
    recipient: aiRecipient(endpoint),
    model: redact(model),
    fields: Object.freeze(fields.map(({ label, detail }) => Object.freeze({ label, detail: redact(detail) }))),
    messages: Object.freeze(messages.map(({ role, content }) => Object.freeze({ role, content: redact(content) }))),
    ...(question === undefined ? {} : { question }),
    ...(intentText === undefined ? {} : { intentText }),
    ...(publishedReference === undefined ? {} : { replyReference: publishedReference }),
    ...(planChange ? { planChange } : {}),
    ...(workoutQuestion ? { questionEvidenceCount: workoutQuestion.choice.evidenceIds.length } : {}),
    ...(bodyFields?.length ? { bodyFields } : {}),
    ...(workoutData ? { workoutData } : {}),
    ...(history ? { history: Object.freeze({
      ...history, sources: Object.freeze(history.sources),
      includedLogIds: Object.freeze(history.includedLogIds), detailedLogIds: Object.freeze(history.detailedLogIds),
    }) } : {}),
  });
  pending.set(preview, {
    consent: settings.sceneConsent, authorized: isAIScenarioAuthorized(settings, scenario),
    model, key, endpoint, credentialRevision: settings.credentialRevision, origin: settings.origin, workoutSelection,
    ...(input.intent ? { intent: { rowCount: input.intent.rowCount, isCurrent: input.intent.isCurrent } } : {}),
    ...(input.scenario === 'plan' && input.adjustment ? { adjustment: input.adjustment } : {}),
    ...(input.scenario === 'plan' && input.planChange ? { planChange: input.planChange } : {}),
    ...(workoutAssistant ? { workoutAssistant } : {}),
    ...(workoutQuestion ? { workoutQuestion } : {}),
    ...(personalSelection ? { personalSelection } : {}),
    ...(replyReference ? { replyReference } : {}),
    ...(scenario === 'chat' && !workoutAssistant && activeChatSession ? { chatSessionId: activeChatSession.id } : {}),
  });
  return preview;
}

export function discardAIRequest(preview: AIRequestPreview): void {
  pending.delete(preview);
}

// 即使未引用回答，发起问题的会话被删除或切换后也不再接受回包。
function chatStillCurrent(snapshot: AIRequestSnapshot, session: ChatSession | null | undefined) {
  return (!snapshot.chatSessionId || snapshot.chatSessionId === session?.id)
    && (!snapshot.replyReference || isAIReplyReferenceCurrent(snapshot.replyReference, session));
}

export function isAIRequestReplyReferenceCurrent(preview: AIRequestPreview, session: ChatSession | null | undefined): boolean {
  const snapshot = pending.get(preview);
  return !!snapshot && chatStillCurrent(snapshot, session);
}

/** 请求只消费一次真实预览，并在发送、等待和返回三个阶段复验本机授权。 */
export function sendAIRequest(
  preview: AIWorkoutPeriodPreview, authority: AIRequestAuthority, options?: { signal?: AbortSignal; fetchImpl?: AIFetchLike },
): Promise<AIWorkoutPeriodResult>;
export function sendAIRequest(
  preview: AIRequestPreview, authority: AIRequestAuthority, options?: { signal?: AbortSignal; fetchImpl?: AIFetchLike },
): Promise<AIRequestResult>;
export async function sendAIRequest(
  preview: AIRequestPreview, authority: AIRequestAuthority, options: { signal?: AbortSignal; fetchImpl?: AIFetchLike } = {},
): Promise<AIRequestResult | AIWorkoutPeriodResult> {
  const authorized = pending.get(preview);
  pending.delete(preview);
  const current = authority.getSettings();
  if (!isAIScenarioAuthorized(current, preview.scenario) || (authorized && !authorized.authorized)) {
    throw new Error('请先在本机授权发送这类 AI 请求。');
  }
  if (!authorized) throw new Error('发送预览已取消或使用，请重新查看。');
  const stillAllowed = () => {
    const settings = authority.getSettings();
    return isAIScenarioAuthorized(settings, preview.scenario) && matchesSettings(authorized, settings);
  };
  if (!stillAllowed()) throw new Error('本机授权或模型设置已变化，请重新查看发送预览。');
  const adjustment = authorized.adjustment;
  const planChange = authorized.planChange;
  const intent = authorized.intent;
  const workoutStillCurrent = () => !authorized.workoutAssistant
    || isWorkoutAssistantCurrent(authorized.workoutAssistant, authority.getActiveWorkout?.());
  const referenceStillCurrent = () => chatStillCurrent(authorized, authority.getActiveChatSession?.());
  if (intent && !intent.isCurrent()) throw new Error(staleTrainingIntent);
  if (preview.scenario === 'plan' && !intent && (planChange ? authority.isPlanChangeCurrent?.(planChange) !== true
    : !adjustment || authority.isTrainingAdjustmentCurrent?.(adjustment) !== true)) {
    throw new Error('本地训练方案已变化，请重新查看发送预览。');
  }
  if (!workoutStillCurrent()) throw new Error('当前训练或动作已变化，请重新查看发送预览。');
  if (!referenceStillCurrent()) throw new Error('引用答复或会话已变化，请重新查看发送预览。');
  if (options.signal?.aborted) throw canceledAIRequest();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel, { once: true });
  let unsubscribe: (() => void) | undefined;
  try {
    const selectionError = () => workoutSelectionError(preview, authorized, authority.getWorkoutLogHistory, authority.getWorkoutQuestionData, authority.getWorkoutPeriod)
      ?? (authorized.personalSelection ? aiPersonalSelectionError(authorized.personalSelection, authority.getPersonalData?.()) : null);
    const isCurrent = () => !controller.signal.aborted && stillAllowed() && workoutStillCurrent() && referenceStillCurrent()
      && (!intent || intent.isCurrent());
    unsubscribe = authority.subscribe?.(() => {
      if (!isCurrent() || selectionError() || (adjustment && !authority.isTrainingAdjustmentCurrent?.(adjustment))) cancel();
    });
    if (!isCurrent()) throw canceledAIRequest();
    const issue = selectionError();
    if (issue) throw new Error(issue);
    const chat = preview.scenario === 'chat';
    const text = await callAIChatCompletions(authorized.endpoint, authorized.key, authorized.model, preview.messages, {
      thinking: chat ? 'disabled' : 'enabled', timeoutMs: chat ? 30_000 : 60_000,
      ...(preview.scenario === 'plan' || authorized.workoutPeriod ? { jsonMode: true } : {}), signal: controller.signal,
    }, options.fetchImpl);
    if (!isCurrent() || selectionError()) throw canceledAIRequest();
    if (authorized.workoutPeriod) {
      const interpretations = readWorkoutPeriodInterpretations(authorized.workoutPeriod, text);
      if (!interpretations) throw new Error('AI 解释的引用或格式无法核对，请重新预览后重试。');
      return { scenario: 'analysis', interpretations };
    }
    if (preview.scenario === 'analysis') return { scenario: 'analysis', text };
    if (chat) return { scenario: 'chat', text };
    if (intent && preview.intentText) {
      const accepted = readTrainingIntentReply(text, preview.intentText, intent.rowCount);
      if (!accepted) throw new Error('AI 未返回可核对的本次条件，请改写短句或手动选择。');
      return { scenario: 'plan', mode: 'intent', intent: accepted };
    }
    if (planChange) {
      if (authority.isPlanChangeCurrent?.(planChange) !== true) throw new Error('原计划、周期或训练草稿已变化，请重新预览。');
      const proposal = validateAIPlanChangeReply(planChange, text);
      if (!proposal) throw new Error('AI 变更不符合当前计划约束，可以继续使用本地计划编辑器。');
      return { scenario: 'plan', mode: 'change', proposal };
    }
    if (!adjustment || authority.isTrainingAdjustmentCurrent?.(adjustment) !== true) {
      throw new Error('本地训练方案已变化，请重新预览。');
    }
    const accepted = validateTrainingAdjustmentReply(adjustment, text);
    if (!accepted) throw new Error('AI 建议超出本地候选或格式异常。可以继续使用本地方案。');
    return { scenario: 'plan', mode: 'adjustment', base: adjustment, ...accepted };
  } finally {
    unsubscribe?.();
    options.signal?.removeEventListener('abort', cancel);
  }
}
