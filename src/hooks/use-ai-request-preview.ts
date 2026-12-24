import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { currentAIRequestSettings, currentAISettings, setCurrentAIScenarioConsent, subscribeAIAccess, useAICredential } from '@/hooks/use-ai-credential';
import type { AIRequestOption, AIRequestPreviewOption } from '@/components/ai/AIConsentModal';
import { isAIPlanChangeCurrent, type AIPlanChangeIntent } from '@/services/ai-plan-change-service';
import {
  aiPersonalSelectionError, aiRequestIntentError, aiRequestPersonalSelection, aiRequestWorkoutError, aiRequestWorkoutSelection, aiWorkoutReviewScope, aiWorkoutSelectionError,
  discardAIRequest, getAIWorkoutChoices, isAIRequestReplyReferenceCurrent,
  isAIScenarioAuthorized, prepareAIRequest, redactAISecret, sendAIRequest,
} from '@/services/ai-service';
import { staleTrainingIntent } from '@/services/ai-training-intent';
import { latestWeight } from '@/services/body-weight-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { isWorkoutAssistantCurrent } from '@/services/workout-assistant-service';
import { isTrainingVenueCurrent, useTrainingVenueStore } from '@/stores/training-venue-store';
import { isTrainingAdjustmentCurrent, selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import type { ChatSession } from '@/types/ai';
import type { PlanSession } from '@/types/training';

type RequestInput = Parameters<typeof prepareAIRequest>[0];
type RequestPreview = ReturnType<typeof prepareAIRequest>;
type TrainingRequest = Exclude<RequestInput, { scenario: 'plan' }>;
type TrainingChoices = ReturnType<typeof getAIWorkoutChoices>;
type IntentForm = { text: string; session: PlanSession; venue?: object | null; isCurrent: () => boolean };
type QuestionInput = Extract<RequestInput, { workoutQuestion: unknown }>;
type OpenInput = Exclude<RequestInput, { intent: unknown } | QuestionInput> | Omit<QuestionInput, 'context'> | { scenario: 'plan'; intent: IntentForm };

interface PendingRequest {
  input: RequestInput;
  preview: RequestPreview;
  alreadyAuthorized: boolean;
  trainingChoices: TrainingChoices;
  credentialRevision: number;
}

export function currentAIPersonalData(state: ReturnType<typeof useUserStore.getState> = useUserStore.getState()) {
  return { profile: state.profile, latestWeight: latestWeight(state.bodyWeightRecords) };
}

const authority = {
  getSettings: currentAIRequestSettings,
  getPersonalData: currentAIPersonalData,
  getWorkoutLogHistory: () => selectWorkoutLogHistory(useUserStore.getState()),
  getWorkoutQuestionData: () => {
    const state = useUserStore.getState();
    const { logs, byLog } = selectWorkoutLogHistory(state);
    return { logs, byLog, plans: state.plans, skips: state.workoutSkips, catalog: exerciseCatalog(state.customExercises) };
  },
  getActiveWorkout: () => {
    const state = useUserStore.getState();
    return state.pendingWorkoutSave ? null : state.activeWorkout;
  },
  isPlanChangeCurrent: (intent: AIPlanChangeIntent) => {
    const { plans, profile, activeWorkout, pendingWorkoutSave } = useUserStore.getState();
    return !pendingWorkoutSave && isAIPlanChangeCurrent(intent, plans, profile, activeWorkout);
  },
  isTrainingAdjustmentCurrent,
  subscribe: subscribeSettings,
};

/** 只在本机对照已保存的名称和备注。当前练和场地均以打开表单时的对象为准。 */
function intentInput({ text, session, venue, isCurrent }: IntentForm): RequestInput {
  const state = useUserStore.getState();
  const venues = useTrainingVenueStore.getState();
  if (venues.status !== 'ready') throw new Error('暂时无法核对本机场地名称，请读取场地档案后再试或手动填写。');
  const plan = state.plans.find((item) => item.id === state.activePlanId && !item.archivedAt);
  if (!plan || plan.sessions[plan.currentSessionIndex] !== session) throw new Error(staleTrainingIntent);
  const privateTerms = [
    ...venues.venues.flatMap(({ name, id }) => [name, id]),
    ...state.customExercises.flatMap(({ id, chineseName, englishName, note }) => [id, chineseName, englishName, note]),
    plan.id, plan.name, session.id, session.name, ...session.exercises.map(({ prescription }) => prescription.note),
  ];
  return { scenario: 'plan', intent: {
    text, rowCount: session.exercises.length, privateTerms,
    isCurrent: () => {
      const current = useUserStore.getState();
      const local = useTrainingVenueStore.getState();
      return isCurrent() && !current.activeWorkout && !current.pendingWorkoutSave && current.activePlanId === plan.id
        && current.plans.includes(plan) && plan.sessions[plan.currentSessionIndex] === session
        && current.profile === state.profile && current.customExercises === state.customExercises
        && local.status === 'ready' && local.venues === venues.venues && !local.saving && (!venue || isTrainingVenueCurrent(venue));
    },
  } };
}

function subscribeSettings(listener: () => void) {
  const stopUser = useUserStore.subscribe(listener);
  const stopCredential = subscribeAIAccess(listener);
  return () => { stopUser(); stopCredential(); };
}

function subscribeTrainingConditions(listener: () => void) {
  const stopUser = subscribeSettings(listener);
  const stopVenue = useTrainingVenueStore.subscribe(listener);
  return () => { stopUser(); stopVenue(); };
}

function getTrainingChoices(input: TrainingRequest, apiKey: string): TrainingChoices {
  if (input.scenario === 'analysis' && input.workoutQuestion) return [];
  const logs = aiWorkoutReviewScope(input.workoutHistory?.logs ?? [], input.scenario === 'analysis' ? input.reviewLogIds : undefined);
  return getAIWorkoutChoices(logs, input.scenario).map((choice) => ({
    ...choice, name: redactAISecret(choice.name, apiKey),
    actionSummaries: choice.actionSummaries.map((text) => redactAISecret(text, apiKey)),
  }));
}

function sameReviewedScope(before: RequestPreview, after: RequestPreview): boolean {
  return before.scenario === after.scenario && before.model === after.model && before.recipient === after.recipient && before.question === after.question
    && before.fields.length === after.fields.length && before.messages.length === after.messages.length
    && before.fields.every((field, index) => field.label === after.fields[index]?.label && field.detail === after.fields[index]?.detail)
    && before.messages.every((message, index) => message.role === after.messages[index]?.role && message.content === after.messages[index]?.content);
}

function personalDataError(preview: RequestPreview, state?: ReturnType<typeof useUserStore.getState>) {
  const selection = aiRequestPersonalSelection(preview);
  return selection ? aiPersonalSelectionError(selection, currentAIPersonalData(state)) : null;
}

/** 保留本次打开预览时的上下文，离开页面即丢弃。 */
export function useAIRequestPreview(onError: (message: string | null) => void, readChatSession?: () => ChatSession | null | undefined) {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [optionError, setOptionError] = useState<string | null>(null);
  const credential = useAICredential();
  const scopeError = useUserStore((state) => pending
    ? aiRequestIntentError(pending.preview, authority.getSettings(), isTrainingAdjustmentCurrent)
      ?? aiRequestWorkoutError(pending.preview, () => selectWorkoutLogHistory(state), authority.getWorkoutQuestionData)
      ?? personalDataError(pending.preview, state) : null);
  const venueError = useTrainingVenueStore(() => pending?.input.scenario === 'plan'
    ? aiRequestIntentError(pending.preview, authority.getSettings(), isTrainingAdjustmentCurrent) : null);
  const [loading, setLoading] = useState(false);
  const pendingRef = useRef<PendingRequest | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const getActiveChatSession = () => readChatSession?.();
  const prepare = (input: RequestInput) => prepareAIRequest(input, authority.getSettings(), getActiveChatSession());

  const clearPreview = useCallback(() => {
    if (pendingRef.current) discardAIRequest(pendingRef.current.preview);
    pendingRef.current = null;
    setPending(null);
    setOptionError(null);
  }, []);
  const cancelPending = useCallback(() => {
    clearPreview();
    controllerRef.current?.abort();
    controllerRef.current = null;
    setLoading(false);
  }, [clearPreview]);

  useFocusEffect(useCallback(() => cancelPending, [cancelPending]));

  const open = (request: OpenInput) => {
    if (pendingRef.current || controllerRef.current) return;
    const settings = authority.getSettings();
    if (!settings.enabled || !settings.apiKey) {
      onError('请先启用 AI 并保存本机凭据，或继续使用本地功能。');
      return;
    }
    try {
      const input: RequestInput = request.intent ? intentInput(request.intent)
        : request.scenario === 'analysis' && request.workoutQuestion ? { ...request, context: authority.getWorkoutQuestionData() } : request;
      const scoped = input.scenario === 'chat' && input.workoutAssistant;
      const frozen = input.scenario === 'plan' || scoped || (input.scenario === 'analysis' && input.workoutQuestion) ? { ...input }
        : { ...input, context: { ...input.context, ...currentAIPersonalData() }, workoutHistory: authority.getWorkoutLogHistory(), bodyFieldIds: [] };
      const preview = prepare(frozen);
      const trainingChoices = frozen.scenario === 'plan' || scoped ? [] : getTrainingChoices(frozen, settings.apiKey);
      const next = { input: frozen, preview, trainingChoices, credentialRevision: settings.credentialRevision, alreadyAuthorized: isAIScenarioAuthorized(settings, input.scenario) };
      pendingRef.current = next;
      setPending(next);
      setOptionError(null);
    } catch (error) {
      onError(error instanceof Error ? error.message : '暂时无法预览发送范围。');
    }
  };

  const refreshPreview = (current: PendingRequest, input: RequestInput) => {
    const expired = aiRequestIntentError(current.preview, authority.getSettings(), isTrainingAdjustmentCurrent);
    if (expired) { setOptionError(expired); return; }
    try {
      if (input.scenario === 'chat' && input.replyReference
        && !isAIRequestReplyReferenceCurrent(current.preview, getActiveChatSession())) {
        throw new Error('引用答复或会话已变化，请移除引用或重新选择。');
      }
      const preview = prepare(input);
      discardAIRequest(current.preview);
      const next = { ...current, input, preview };
      pendingRef.current = next;
      setPending(next);
      setOptionError(null);
    } catch (error) {
      setOptionError(error instanceof Error ? error.message : '暂时无法更新发送范围。');
    }
  };

  const removeReplyReference = () => {
    const current = pendingRef.current;
    if (current?.input.scenario !== 'chat' || !current.input.replyReference) return;
    const input = { ...current.input };
    delete input.replyReference;
    refreshPreview(current, input);
  };

  const changeOption = (option: AIRequestOption, checked: boolean) => {
    const current = pendingRef.current;
    if (!current || current.input.scenario === 'plan' || (current.input.scenario === 'analysis' && current.input.workoutQuestion)) return;
    const { input, preview } = current;
    if (option === 'includePreferences') {
      if (input.scenario === 'chat' && !input.workoutAssistant) refreshPreview(current, { ...input, includePreferences: checked });
      return;
    }
    if (!preview.bodyFields?.some((field) => field.id === option)) return;
    const bodyFieldIds = new Set(input.bodyFieldIds);
    if (checked) bodyFieldIds.add(option);
    else bodyFieldIds.delete(option);
    refreshPreview(current, { ...input, bodyFieldIds: [...bodyFieldIds] });
  };

  const changeWorkoutSelection = (id: string, checked: boolean) => {
    const current = pendingRef.current;
    if (!current || current.input.scenario === 'plan' || (current.input.scenario === 'analysis' && current.input.workoutQuestion)) return;
    // 保留打开时看到的场次，不能在切换另一项时悄悄换成更正后的记录。
    const { input, trainingChoices } = current;
    const selectedIds = new Set(input.selectedLogIds);
    if (checked) selectedIds.add(id);
    else selectedIds.delete(id);
    const selectedLogIds = trainingChoices.filter((choice) => selectedIds.has(choice.id)).map((choice) => choice.id);
    refreshPreview(current, { ...input, selectedLogIds });
  };

  const confirm = async () => {
    const current = pendingRef.current;
    if (!current || controllerRef.current || optionError) return null;
    const issue = aiRequestIntentError(current.preview, authority.getSettings(), isTrainingAdjustmentCurrent)
      ?? aiRequestWorkoutError(current.preview, authority.getWorkoutLogHistory, authority.getWorkoutQuestionData)
      ?? personalDataError(current.preview);
    if (issue) {
      setOptionError(issue);
      return null;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    pendingRef.current = null;
    setPending(null);
    setOptionError(null);
    setLoading(true);
    onError(null);

    let { preview } = current;
    try {
      if (!isAIRequestReplyReferenceCurrent(preview, getActiveChatSession())) {
        throw new Error('引用答复或会话已变化，请重新查看发送预览。');
      }
      if (!current.alreadyAuthorized) {
        const { input } = current;
        if (input.scenario === 'chat' && input.workoutAssistant && !isWorkoutAssistantCurrent(input.workoutAssistant, authority.getActiveWorkout())) {
          throw new Error('当前训练或动作已变化，请重新查看发送预览。');
        }
        if (!isAIScenarioAuthorized(authority.getSettings(), preview.scenario)) {
          if (!await setCurrentAIScenarioConsent(preview.scenario, true)) throw new Error('无法保存场景授权，请在 AI 设置中重试。');
        }
        // 首次授权后重新签发同一冻结范围，任何变化均留给用户重新预览。
        const authorizedPreview = prepare(current.input);
        if (!sameReviewedScope(preview, authorizedPreview)) {
          discardAIRequest(authorizedPreview);
          throw new Error('发送范围已变化，请重新查看预览。');
        }
        discardAIRequest(preview);
        preview = authorizedPreview;
      }
      const approved = currentAISettings();
      if (current.credentialRevision !== authority.getSettings().credentialRevision) throw new Error('本机凭据已变化，请重新预览。');
      const workoutSelection = aiRequestWorkoutSelection(preview);
      const personalSelection = aiRequestPersonalSelection(preview);
      const result = await sendAIRequest(preview, {
        ...authority, getActiveChatSession,
        ...(preview.scenario === 'plan' && !preview.planChange ? { subscribe: subscribeTrainingConditions } : {}),
      }, { signal: controller.signal });
      if (current.credentialRevision !== authority.getSettings().credentialRevision || approved !== currentAISettings()) {
        throw new Error('本机凭据、授权或模型设置已变化，请重新预览。');
      }
      if (workoutSelection?.length) {
        const changed = aiWorkoutSelectionError(workoutSelection, authority.getWorkoutLogHistory());
        if (changed) throw new Error(changed);
      }
      if (personalSelection) {
        const changed = aiPersonalSelectionError(personalSelection, currentAIPersonalData());
        if (changed) throw new Error(changed);
      }
      const replyReference = current.input.scenario === 'chat' ? current.input.replyReference : undefined;
      return controller.signal.aborted || (current.input.intent && !current.input.intent.isCurrent()) ? null : {
        result, credentialRevision: current.credentialRevision, question: preview.question, ...(preview.history ? { history: preview.history } : {}),
        ...(workoutSelection?.length ? { workoutSelection } : {}),
        ...(personalSelection ? { personalSelection } : {}),
        ...(replyReference ? { replyReference } : {}),
      };
    } catch (error) {
      if (!controller.signal.aborted) {
        onError(error instanceof Error && error.name === 'AbortError' ? '发送范围或本机授权已变化，请重新查看预览。'
          : error instanceof Error ? error.message : '发送失败，请重试。');
      }
      return null;
    } finally {
      discardAIRequest(preview);
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setLoading(false);
      }
    }
  };

  const options: AIRequestPreviewOption[] = [];
  const input = pending?.input;
  const scoped = input?.scenario === 'chat' && input.workoutAssistant;
  if (input?.scenario === 'chat' && !scoped) {
    options.push({ id: 'includePreferences', label: '训练偏好', checked: !!input.includePreferences });
  }
  if ((input?.scenario === 'analysis' && !input.workoutQuestion) || (input?.scenario === 'chat' && !scoped)) {
    options.push(...(pending?.preview.bodyFields ?? []).map(({ id, label, value }) => ({
      id, label: `${label} · ${value}`, checked: !!input.bodyFieldIds?.includes(id),
    })));
  }

  const review = pending ? {
    scenario: pending.preview.scenario,
    request: {
      alreadyAuthorized: pending.alreadyAuthorized,
      model: pending.preview.model,
      recipient: pending.preview.recipient,
      fields: pending.preview.fields,
      options,
      onToggleOption: changeOption,
      error: !credential.available || pending.credentialRevision !== credential.revision
        ? '本机凭据已变化，请重新预览。' : optionError ?? scopeError ?? venueError,
      ...(pending.preview.intentText ? { intentText: pending.preview.intentText } : {}),
      ...(pending.preview.question ? { question: pending.preview.question } : {}),
      ...(pending.preview.replyReference === undefined ? {} : {
        replyReference: { content: pending.preview.replyReference, onRemove: removeReplyReference },
      }),
      ...(pending.preview.planChange ? { planChange: pending.preview.planChange } : {}),
      ...(pending.preview.questionEvidenceCount ? { questionEvidenceCount: pending.preview.questionEvidenceCount } : {}),
      ...(pending.input.scenario === 'plan' || scoped || pending.preview.questionEvidenceCount ? {} : {
        trainingRecords: {
          choices: pending.trainingChoices,
          selectedIds: pending.input.selectedLogIds ?? [],
          history: pending.preview.history,
          ...(pending.preview.workoutData ? { workoutData: pending.preview.workoutData } : {}),
          onToggle: changeWorkoutSelection,
        },
      }),
    },
  } : null;

  return { open, confirm, cancel: clearPreview, cancelPending, review, loading, credential };
}
