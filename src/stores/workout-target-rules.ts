import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { DEFAULT_REST_TARGET_SECONDS } from '@/services/training-cycle-service';
import type { WorkoutReferencePrescription, WorkoutTargetOrigin, WorkoutTargetRule } from '@/services/workout-target-service';
import type { TrainingPlan } from '@/types/training';

export const WORKOUT_TARGET_RULES_STORAGE_KEY = 'kinetic-atlas-workout-target-rules-v1';
type StorageAdapter = Pick<typeof AsyncStorage, 'getItem' | 'setItem'>;
type Source = WorkoutTargetOrigin & { prescription: WorkoutReferencePrescription | undefined };
type WebStorage = { storage: Pick<Storage, 'getItem' | 'setItem'>; locks?: LockManager | undefined };

export interface WorkoutTargetRuleMemory extends WorkoutTargetOrigin {
  readonly prescription: Readonly<WorkoutReferencePrescription>;
  readonly rule: Readonly<WorkoutTargetRule>;
}

type RuleMap = Readonly<Record<string, WorkoutTargetRuleMemory | undefined>>;
type RuleResult = { status: 'saved' } | { status: 'blocked'; message: string };

export interface WorkoutTargetRulesState {
  rules: RuleMap;
  remembered: RuleMap;
  status: 'idle' | 'loading' | 'ready' | 'stale' | 'error';
  error: string | null;
  saving: boolean;
  load: () => Promise<void>;
  markStale: () => void;
  isRememberedCurrent: () => boolean;
  setRule: (basis: Source, rule: WorkoutTargetRule) => RuleResult;
  remember: (basis: Source, rule: WorkoutTargetRule, expected: WorkoutTargetRuleMemory | undefined) => Promise<RuleResult>;
  disable: (expected: WorkoutTargetRuleMemory) => Promise<RuleResult>;
  clear: (expected: WorkoutTargetRuleMemory) => Promise<RuleResult>;
}

const staleMessage = '另一标签页已修改进阶记忆。请重新读取后再操作。';
const invalidMessage = '进阶记忆格式无效，原数据已保留。仍可使用临时规则。';
const positiveInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const readObject = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const onlyKeys = (object: object, allowed: readonly string[]) => Object.keys(object).every((key) => allowed.includes(key));

function browser() {
  return typeof window === 'undefined' || typeof document === 'undefined' ? undefined : window;
}

function webStorage(): WebStorage | undefined {
  const web = browser();
  return web && { storage: web.localStorage, locks: web.navigator.locks };
}

export function workoutTargetRuleKey({ planId, planSessionId, planExerciseId, exerciseId }: WorkoutTargetOrigin) {
  return JSON.stringify([planId, planSessionId, planExerciseId, exerciseId]);
}

function samePrescription(original: WorkoutReferencePrescription, prescription: WorkoutReferencePrescription | undefined) {
  return !!prescription && original.sets === prescription.sets && original.repMin === prescription.repMin
    && original.repMax === prescription.repMax && original.durationSeconds === prescription.durationSeconds
    && (original.restSeconds ?? DEFAULT_REST_TARGET_SECONDS) === (prescription.restSeconds ?? DEFAULT_REST_TARGET_SECONDS);
}

export function matchesWorkoutTargetRulePrescription(memory: WorkoutTargetRuleMemory, prescription: WorkoutReferencePrescription | undefined) {
  return samePrescription(memory.prescription, prescription);
}

/** 草稿和调整后的预览仍须能对应当前计划的原动作及原处方。 */
export function workoutTargetRuleSource(plans: readonly TrainingPlan[], basis: Source | undefined): Source | undefined {
  if (!basis?.prescription) return;
  const plan = plans.find(({ id, archivedAt }) => id === basis.planId && !archivedAt);
  const session = plan?.sessions.find(({ id }) => id === basis.planSessionId);
  const row = session?.exercises.find(({ id }) => id === basis.planExerciseId);
  if (!session?.isDeload && row?.exerciseId === basis.exerciseId && samePrescription(row.prescription, basis.prescription)) {
    return { ...basis, prescription: row.prescription };
  }
}

/** 临时规则优先。原计划处方变动后保留记录，重新核对前不提供该规则。 */
export function workoutTargetRuleMemory(state: WorkoutTargetRulesState, source: WorkoutTargetOrigin) {
  const key = workoutTargetRuleKey(source);
  const remembered = state.remembered[key];
  return state.rules[key] ?? (remembered && state.status === 'ready' && state.isRememberedCurrent() ? remembered : undefined);
}

export function selectWorkoutTargetRule(state: WorkoutTargetRulesState, basis: Source | undefined) {
  if (!basis) return;
  const memory = workoutTargetRuleMemory(state, basis);
  if (memory && matchesWorkoutTargetRulePrescription(memory, basis.prescription)) return memory.rule;
}

function copyMemory({ planId, planSessionId, planExerciseId, exerciseId, prescription }: Source, rule: WorkoutTargetRule) {
  if (![planId, planSessionId, planExerciseId, exerciseId].every((id) => typeof id === 'string' && id.trim())
    || !prescription || prescription.durationSeconds !== undefined || !positiveInteger(prescription.sets) || !positiveInteger(prescription.repMin)
    || !positiveInteger(prescription.repMax) || prescription.repMin > prescription.repMax
    || (prescription.restSeconds !== undefined && (!Number.isSafeInteger(prescription.restSeconds) || prescription.restSeconds < 0))
    || typeof rule.enabled !== 'boolean' || typeof rule.incrementKg !== 'number' || !Number.isFinite(rule.incrementKg) || rule.incrementKg <= 0
    || !positiveInteger(rule.repMin) || !positiveInteger(rule.repMax) || rule.repMin > rule.repMax) return;
  const { sets, repMin, repMax, restSeconds } = prescription;
  return Object.freeze({ planId, planSessionId, planExerciseId, exerciseId,
    prescription: Object.freeze({ sets, repMin, repMax, ...(restSeconds === undefined ? {} : { restSeconds }) }),
    rule: Object.freeze({ enabled: rule.enabled, incrementKg: rule.incrementKg, repMin: rule.repMin, repMax: rule.repMax }),
  });
}

function readMemories(raw: string | null): RuleMap {
  if (raw === null) return {};
  const data = readObject(JSON.parse(raw));
  if (!data || !onlyKeys(data, ['version', 'remembered']) || data.version !== 1 || !Array.isArray(data.remembered)) throw new Error(invalidMessage);
  const memories: Record<string, WorkoutTargetRuleMemory> = {};
  for (const value of data.remembered) {
    const entry = readObject(value);
    const prescription = readObject(entry?.prescription);
    const rule = readObject(entry?.rule);
    if (!entry || !onlyKeys(entry, ['planId', 'planSessionId', 'planExerciseId', 'exerciseId', 'prescription', 'rule'])
      || !prescription || !onlyKeys(prescription, ['sets', 'repMin', 'repMax', 'restSeconds'])
      || !rule || !onlyKeys(rule, ['enabled', 'incrementKg', 'repMin', 'repMax'])) throw new Error(invalidMessage);
    const memory = copyMemory(entry as unknown as Source, rule as unknown as WorkoutTargetRule);
    const key = memory && workoutTargetRuleKey(memory);
    if (!key || !memory || memories[key]) throw new Error(invalidMessage);
    memories[key] = memory;
  }
  return Object.freeze(memories);
}

const blocked = (message: string): RuleResult => ({ status: 'blocked', message });

export function createWorkoutTargetRules(storage: StorageAdapter, shared: () => WebStorage | undefined = webStorage) {
  let browserBytes: string | null | undefined;
  return create<WorkoutTargetRulesState>()((set, get) => {
    const isRememberedCurrent = () => {
      try {
        const web = shared();
        return !web || web.storage.getItem(WORKOUT_TARGET_RULES_STORAGE_KEY) === browserBytes;
      } catch { return false; }
    };
    const markStale = () => set({ status: 'stale', error: staleMessage });

    async function saveMemory(key: string, value: WorkoutTargetRuleMemory | undefined, expected: WorkoutTargetRuleMemory | undefined): Promise<RuleResult> {
      const state = get();
      if (state.saving) return blocked('进阶记忆正在保存，请稍候。');
      if (state.status !== 'ready') return blocked('请先读取进阶记忆，或暂用临时规则。');
      if (state.remembered[key] !== expected) return blocked('该规则已变化，请重新打开。');
      if (!isRememberedCurrent()) { markStale(); return blocked(staleMessage); }
      const remembered = { ...state.remembered };
      if (value) remembered[key] = value;
      else delete remembered[key];
      set({ saving: true });
      try {
        const raw = JSON.stringify({ version: 1, remembered: Object.values(remembered) });
        const web = shared();
        if (web) {
          const commit = () => {
            // 最终读取与写入在同一个同步回调内；支持 Web Locks 时，跨页也串行提交。
            if (!isRememberedCurrent()) { markStale(); return false; }
            web.storage.setItem(WORKOUT_TARGET_RULES_STORAGE_KEY, raw);
            browserBytes = raw;
            return true;
          };
          const saved = web.locks ? await web.locks.request(WORKOUT_TARGET_RULES_STORAGE_KEY, commit) : commit();
          if (!saved) return blocked(staleMessage);
        } else await storage.setItem(WORKOUT_TARGET_RULES_STORAGE_KEY, raw);
        const rules = { ...get().rules };
        delete rules[key];
        set({ remembered: Object.freeze(remembered), rules });
        return { status: 'saved' };
      } catch {
        return blocked('进阶记忆尚未保存，原规则已保留。请重试。');
      } finally {
        set({ saving: false });
      }
    }

    return {
      rules: {}, remembered: {}, status: 'idle', error: null, saving: false, isRememberedCurrent, markStale,
      load: async () => {
        const { status, saving } = get();
        if (saving || status === 'loading' || (status === 'ready' && isRememberedCurrent())) return;
        set({ status: 'loading', error: null });
        try {
          const web = shared();
          const raw = web ? web.storage.getItem(WORKOUT_TARGET_RULES_STORAGE_KEY) : await storage.getItem(WORKOUT_TARGET_RULES_STORAGE_KEY);
          const remembered = readMemories(raw);
          browserBytes = raw;
          set({ status: 'ready', remembered });
        } catch {
          set({ status: 'error', error: invalidMessage });
        }
      },
      setRule: (basis, rule) => {
        if (get().saving) return blocked('进阶记忆正在保存，请稍候。');
        const memory = copyMemory(basis, rule);
        if (!memory) return blocked('请核对原动作、次数范围和步进。');
        set((state) => ({ rules: { ...state.rules, [workoutTargetRuleKey(memory)]: memory } }));
        return { status: 'saved' };
      },
      remember: async (basis, rule, expected) => {
        const memory = copyMemory(basis, rule);
        if (!memory) return blocked('请核对原动作、次数范围和步进。');
        return saveMemory(workoutTargetRuleKey(memory), memory, expected);
      },
      disable: async (expected) => saveMemory(workoutTargetRuleKey(expected), Object.freeze({ ...expected,
        rule: Object.freeze({ ...expected.rule, enabled: false }) }), expected),
      clear: async (expected) => saveMemory(workoutTargetRuleKey(expected), undefined, expected),
    };
  });
}

export const useWorkoutTargetRules = createWorkoutTargetRules(AsyncStorage);

export function observeWorkoutTargetRules() {
  void useWorkoutTargetRules.getState().load();
  const web = browser();
  const check = ({ key }: StorageEvent) => {
    if ((key === WORKOUT_TARGET_RULES_STORAGE_KEY || key === null) && !useWorkoutTargetRules.getState().isRememberedCurrent()) {
      useWorkoutTargetRules.getState().markStale();
    }
  };
  web?.addEventListener('storage', check);
  return () => web?.removeEventListener('storage', check);
}
