import { localDateKeyDistance } from '@/services/calendar-service';
import type { WorkoutPeriodFact, WorkoutPeriodReport } from '@/services/workout-period-service';

const metricFields = {
  training: ['days', 'sessions', 'planSessions', 'freeSessions', 'manualSessions'],
  coverage: ['planSessions', 'knownSessions', 'originalSets', 'targetSets', 'completedSets'],
  effort: ['knownSets', 'volumeKg', 'groupCountsComplete', 'volumeComplete'],
  timed: ['seconds', 'sessions'],
  missing: ['volumeFields', 'volumeSessions', 'groupSessions', 'planSessions', 'timedSets'],
  comparison: ['sessionsChangePercent', 'setsChangePercent', 'volumeChangePercent'],
  distribution: ['knownSets', 'totalKnownSets', 'sessions'],
  'repeat-high': ['sessions', 'days', 'weightKg', 'reps'],
  'performance-gap': ['weightKg', 'bestReps', 'comparisonReps', 'sessions'],
} as const;

const periodKinds = ['this-week', 'last-week', 'this-month', 'last-month'] as const;
type ExplainableFactKind = keyof typeof metricFields;
type Metrics = Readonly<Record<string, number | undefined>>;

export const workoutPeriodMeaning = {
  'read-frequency': '训练天看有记录的日期，训练场看独立场次。核对频率时可打开场次列表，并保留同日多练。',
  'check-same-day': '场次多于训练天。先核对同日各场，比较时同时看训练天和场次。',
  'check-session-mix': '先核对计划训练、自由训练和补录的构成。查计划执行时继续看有开练目标的计划场次。',
  'check-target-basis': '核对场次的开练目标，分别看原定组、当次目标组与完成组，再判断计划覆盖。',
  'check-covered-sessions': '先看有目标依据的计划场次占多少，再决定能用这些完成组回答多大范围的计划执行问题。',
  'check-target-gap': '打开当次目标与完成组存在差额的场次，区分主动调整目标与剩余未完成组。',
  'check-missing-targets': '先打开计划场次核对缺少开练目标的记录，再用有目标的场次解释计划覆盖。',
  'compare-same-basis': '比较有效组和容量前，核对窗口长度、动作、组型及负重口径是否一致。容量用于汇总本期实做。',
  'check-group-types': '先打开原组明细核对正式、分侧和递减组各自怎样计入。组量变化时，可先看组型构成再回看总数。',
  'read-known-portion': '这是能从记录核实的部分。先查缺项，再用完整记录对照其他时段。',
  'check-timed-sets': '按计时组累计已记录的秒数。想看整场用了多久，可打开原场次核对训练用时。',
  'check-timing-coverage': '先核对哪些场次有计时明细，再打开相应组看每场如何贡献总秒数。',
  'check-unrecorded': '先打开有缺项的场次。只补记实际知道的重量、次数、时长或目标，未知项可留空。',
  'check-volume-gaps': '优先打开重量或次数未记全的组。补齐确知的值后，再核对本期已知容量。',
  'check-group-gaps': '优先核对组数证据缺失的场次。旧汇总要保留其原有口径，可确认的实做组从详情补记。',
  'check-timed-gaps': '优先核对缺少实际秒数的计时组。可确认的时长补记后，再看计时汇总。',
  'compare-equal-windows': '先核对参与对照的两段窗口，再分别看场次、有效组和容量的同口径变化。',
  'compare-frequency-first': '先看两段的场次变化，再打开各期场次核对是否有同日多练或记录来源构成变化。',
  'compare-workload-first': '优先核对有证据的组量或容量指标，打开场次检查动作、组型与负重口径能否对齐。',
  'check-comparison-gap': '优先查看能对照的指标。要解释其余指标，先核对两段窗口的记录缺项和参照值。',
  'check-distribution': '打开对应场次核对组数集中在哪里，结合该动作和组型的实际安排再决定下期分布。',
  'check-distribution-coverage': '先核对这个组数来自几场训练，再看集中是出现在单场还是多场。结合场次来源决定该观察多少数据。',
  'check-repeat-high': '打开提示的高点组，核对各场重量、次数、单位与组型一致，再判断能否用作下一练参考。',
  'check-repeat-days': '回查高点所在的日期。想看能否反复做到，优先看不同训练日中条件一致的组。',
  'check-matched-sets': '在同动作、同重量和相近组型条件下回查对应组的次数，再判断这段差距是否值得继续观察。',
  'check-other-matched-sets': '先检查已引用场次的其他同条件组，再看类似次数差是否反复出现。保留本机尚缺的证据。',
} as const;

type Meaning = keyof typeof workoutPeriodMeaning;

interface PeriodEvidence {
  readonly evidence: number;
  readonly factId: string;
  readonly meanings: readonly Meaning[];
}

export interface WorkoutPeriodExplanationSelection {
  readonly report: WorkoutPeriodReport;
  readonly selectedIds: readonly string[];
}

export interface PreparedWorkoutPeriodExplanation {
  readonly body: string;
  readonly revision: string;
  readonly evidence: readonly PeriodEvidence[];
}

export interface WorkoutPeriodInterpretation {
  readonly evidence: number;
  readonly factId: string;
  readonly meaning: Meaning;
}

export const workoutPeriodExplanationLimit = 5;
export const staleWorkoutPeriodExplanation = '复盘日期、范围或所选事实已变化，请重新选择和预览。';
export const workoutPeriodExplanationInstruction =
  '为选中的匿名训练汇总选择阅读提示。结合各条匿名指标，逐条从 meanings 中选一个最能帮助核对的代码，并按核对先后排序。'
  + '每个 evidence 使用一次，返回 JSON 对象 {"explanations":[{"evidence":1,"meaning":"代码"}]}。'
  + '优先指出影响其他已选事实的证据缺口。单选也请依据指标选择最具体的核对角度。'
  + '只使用提供的证据序号与该条代码。禁止输出其他字段、自由文本、数值结论或写操作。';

function availableMeanings(kind: ExplainableFactKind, metrics: Metrics): Meaning[] {
  switch (kind) {
    case 'training': {
      const meanings: Meaning[] = ['read-frequency', 'check-session-mix'];
      if ((metrics.sessions ?? 0) > (metrics.days ?? Infinity)) meanings.push('check-same-day');
      return meanings;
    }
    case 'coverage': {
      const meanings: Meaning[] = ['check-covered-sessions'];
      const complete = metrics.originalSets !== undefined && metrics.targetSets !== undefined && metrics.completedSets !== undefined;
      if ((metrics.knownSessions ?? -1) < (metrics.planSessions ?? Infinity)) meanings.push('check-missing-targets');
      if (complete) meanings.push('check-target-basis');
      if ((metrics.completedSets ?? Infinity) < (metrics.targetSets ?? 0)) meanings.push('check-target-gap');
      return meanings;
    }
    case 'effort':
      return metrics.groupCountsComplete === 1 && metrics.volumeComplete === 1
        ? ['compare-same-basis', 'check-group-types'] : ['read-known-portion', 'check-group-types'];
    case 'timed':
      return ['check-timed-sets', 'check-timing-coverage'];
    case 'missing': {
      const meanings: Meaning[] = ['check-unrecorded'];
      if ((metrics.volumeFields ?? 0) + (metrics.volumeSessions ?? 0) > 0) meanings.push('check-volume-gaps');
      if ((metrics.groupSessions ?? 0) > 0) meanings.push('check-group-gaps');
      if ((metrics.planSessions ?? 0) > 0) meanings.push('check-missing-targets');
      if ((metrics.timedSets ?? 0) > 0) meanings.push('check-timed-gaps');
      return meanings;
    }
    case 'comparison': {
      const meanings: Meaning[] = ['compare-equal-windows'];
      if (metrics.sessionsChangePercent !== undefined) meanings.push('compare-frequency-first');
      if (metrics.setsChangePercent !== undefined || metrics.volumeChangePercent !== undefined) meanings.push('compare-workload-first');
      if (Object.keys(metrics).length < metricFields.comparison.length) meanings.push('check-comparison-gap');
      return meanings;
    }
    case 'distribution':
      return ['check-distribution', 'check-distribution-coverage'];
    case 'repeat-high':
      return ['check-repeat-high', 'check-repeat-days'];
    case 'performance-gap':
      return ['check-matched-sets', 'check-other-matched-sets'];
  }
}

function modelEvidence(fact: WorkoutPeriodFact) {
  if (!fact.modelEligible || !fact.sources.length || !Object.hasOwn(metricFields, fact.kind)) return;
  const kind = fact.kind as ExplainableFactKind;
  const metrics: Record<string, number> = {};
  for (const key of metricFields[kind]) {
    const value = fact.metrics[key];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || (!key.endsWith('Percent') && value < 0)
      || (key.endsWith('Complete') && value !== 0 && value !== 1)) return;
    metrics[key] = value;
  }
  if (!Object.keys(metrics).length) return;
  const meanings = availableMeanings(kind, metrics);
  return meanings.length ? { kind, metrics, meanings } : undefined;
}

export function canExplainWorkoutPeriodFact(fact: WorkoutPeriodFact) {
  return !!modelEvidence(fact);
}

/** 日期、名称、备注、本地身份与修订版本只用于本机校验。序号按本次选择重新分配。 */
export function prepareWorkoutPeriodExplanation({ report, selectedIds }: WorkoutPeriodExplanationSelection): PreparedWorkoutPeriodExplanation {
  if (!periodKinds.includes(report.period) || !report.revision || !selectedIds.length || selectedIds.length > workoutPeriodExplanationLimit
    || new Set(selectedIds).size !== selectedIds.length) throw new Error('请选择本期可核对的事实。');
  const selected = report.facts.filter((item) => selectedIds.includes(item.id));
  if (selected.length !== selectedIds.length || new Set(selected.map(({ id }) => id)).size !== selectedIds.length) throw new Error(staleWorkoutPeriodExplanation);
  const evidence: PeriodEvidence[] = [];
  const facts = selected.map((item, index) => {
    const data = modelEvidence(item);
    if (!data) throw new Error(staleWorkoutPeriodExplanation);
    const ordinal = index + 1;
    evidence.push(Object.freeze({ evidence: ordinal, factId: item.id, meanings: Object.freeze(data.meanings) }));
    return { evidence: ordinal, ...data };
  });
  const { startDate, endDate, isPartial } = report.range;
  const days = 1 + localDateKeyDistance(startDate, endDate);
  if (!Number.isSafeInteger(days) || days < 1 || days > 31 || typeof isPartial !== 'boolean') throw new Error(staleWorkoutPeriodExplanation);
  return Object.freeze({
    revision: report.revision,
    body: JSON.stringify({ range: { period: report.period, days, partial: isPartial }, facts }),
    evidence: Object.freeze(evidence),
  });
}

export function isWorkoutPeriodExplanationCurrent(prepared: PreparedWorkoutPeriodExplanation, selection?: WorkoutPeriodExplanationSelection) {
  if (!selection || prepared.revision !== selection.report.revision) return false;
  try {
    const current = prepareWorkoutPeriodExplanation(selection);
    return current.body === prepared.body && current.evidence.every(({ factId }, index) => prepared.evidence[index]?.factId === factId);
  } catch {
    return false;
  }
}

function exactRecord(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function readWorkoutPeriodInterpretations(prepared: PreparedWorkoutPeriodExplanation, text: string): readonly WorkoutPeriodInterpretation[] | undefined {
  if (text.length > 4096) return;
  let data: unknown;
  try { data = JSON.parse(text); } catch { return; }
  if (!exactRecord(data, ['explanations']) || !Array.isArray(data.explanations) || data.explanations.length !== prepared.evidence.length) return;
  const result: WorkoutPeriodInterpretation[] = [];
  const used = new Set<number>();
  for (const item of data.explanations as unknown[]) {
    if (!exactRecord(item, ['evidence', 'meaning']) || typeof item.evidence !== 'number' || typeof item.meaning !== 'string'
      || used.has(item.evidence)) return;
    const checked = prepared.evidence.find(({ evidence }) => evidence === item.evidence);
    const meaning = checked?.meanings.find((code) => code === item.meaning);
    if (!checked || !meaning) return;
    used.add(item.evidence);
    result.push(Object.freeze({ evidence: checked.evidence, factId: checked.factId, meaning }));
  }
  return Object.freeze(result);
}
