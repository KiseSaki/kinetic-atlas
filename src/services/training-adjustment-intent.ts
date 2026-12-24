import { exercises } from '@/data';
import { exerciseFacilityLabels, type ExerciseFacility, type ExerciseFacilityAvailability } from '@/services/exercise-facility-service';
import type { TrainingAdjustmentPreview } from '@/services/training-adjustment-service';
import type { ShortStrategy } from '@/services/training-time-service';
import { parseTrainingIntegerText } from '@/services/workout-number-input';
import type { PlanSession, WorkoutConditions } from '@/types/training';
import { equipmentLabel, equipmentTaxonomy } from '@/utils/labels';

export const TRAINING_INTENT_MAX_LENGTH = 240;
export type TrainingIntentField = 'minutes' | 'strategy' | 'equipment' | 'facilities' | 'locks' | 'keepCount';
export interface TrainingIntentIssue {
  phrase: string;
  reason: string;
  field?: TrainingIntentField;
  minutes?: readonly number[];
  allowAI?: true;
}
export interface TrainingIntentChange {
  field: TrainingIntentField;
  label: string;
  before: string;
  after: string;
}
export interface TrainingIntentForm {
  minutesText: string;
  conditions: WorkoutConditions;
  strategy: ShortStrategy;
  lockedRowIds: readonly string[];
  keepCount?: number;
}
export interface TrainingAdjustmentIntent {
  minutes?: number;
  strategy?: ShortStrategy;
  equipment?: { only?: readonly string[]; add?: readonly string[]; remove?: readonly string[] };
  facilities?: Partial<Record<'available' | 'unavailable' | 'unknown', readonly ExerciseFacility[]>>;
  lockPositions?: readonly number[];
  keepCount?: number;
}

const strategies: Record<ShortStrategy, string> = { priority: '保留主项', balanced: '兼顾前几项', coverage: '尽量保留动作' };
const equipmentIds = [...new Set([...Object.keys(equipmentTaxonomy), ...exercises.map(({ equipment }) => equipment)])];
const equipment = Object.fromEntries(equipmentIds.map((id) => [id, equipmentLabel(id)]));
const facilityIds = Object.keys(exerciseFacilityLabels) as ExerciseFacility[];
export const trainingIntentAliases: Readonly<Record<string, string>> = {
  自重: 'body weight', 史密斯: 'smith machine', 龙门架: 'cable', 奥林匹克杠铃: 'olympic barbell',
  凳: 'bench', 凳子: 'bench', 训练凳子: 'bench', 卧推凳: 'bench', 深蹲架: 'rack', 单杠: 'pull-up-bar',
  引体向上杆: 'pull-up-bar', 对握把手: 'neutral-grip-handles', 对握杆: 'neutral-grip-handles',
  支撑面: 'stable-support', 稳固支撑: 'stable-support', 墙: 'wall', 墙面: 'wall', 踏台: 'step-platform',
  跳箱: 'box', 吊环: 'rings', 吊带: 'suspension-trainer', 腿弯举机: 'leg-curl-machine',
};

/** 只提供公开枚举和本练序号，不传动作、计划或场地对象。 */
export function trainingAdjustmentIntentOptions(rowCount: number) {
  return { equipment: { ...equipment }, facilities: { ...exerciseFacilityLabels }, strategies: { ...strategies },
    positions: Array.from({ length: rowCount }, (_, index) => index + 1) };
}

function validObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([key, item]) => keys.includes(key) && item !== undefined);
}

function validLists(value: unknown, fields: readonly string[], labels: Record<string, string>): value is Record<string, readonly string[]> {
  if (!validObject(value, fields)) return false;
  const seen = new Set<string>();
  for (const list of Object.values(value)) {
    if (!Array.isArray(list) || !list.length) return false;
    for (const id of list) {
      if (typeof id !== 'string' || !Object.hasOwn(labels, id) || seen.has(id)) return false;
      seen.add(id);
    }
  }
  return true;
}

function inRange(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= maximum;
}

/** AI 回包和本机解析共用同一取值范围。只接受非空局部变更，不能借序号解锁。 */
export function validateTrainingAdjustmentIntent(value: unknown, rowCount: number): TrainingAdjustmentIntent | null {
  if (!validObject(value, ['minutes', 'strategy', 'equipment', 'facilities', 'lockPositions', 'keepCount'])) return null;
  const { minutes, strategy, equipment: gear, facilities, lockPositions, keepCount } = value;
  if (minutes !== undefined && !inRange(minutes, 240)) return null;
  if (strategy !== undefined && (typeof strategy !== 'string' || !Object.hasOwn(strategies, strategy))) return null;
  if (keepCount !== undefined && (!inRange(keepCount, rowCount) || strategy !== 'coverage')) return null;
  if (lockPositions !== undefined && (!Array.isArray(lockPositions) || !lockPositions.length
    || !lockPositions.every((position) => inRange(position, rowCount)) || new Set(lockPositions).size !== lockPositions.length)) return null;
  if (gear !== undefined && (!validLists(gear, ['only', 'add', 'remove'], equipment)
    || (Object.hasOwn(gear, 'only') && Object.keys(gear).length !== 1))) return null;
  if (facilities !== undefined && !validLists(facilities, ['available', 'unavailable', 'unknown'], exerciseFacilityLabels)) return null;
  return value as TrainingAdjustmentIntent;
}

const numberPattern = '[0-9零〇一二两三四五六七八九十百]+';

const timePattern = new RegExp('^(?:只有|仅有|只剩|最多|还剩|就剩|剩下|还有|有|能练|只能练|练|训练|用时|改为|改成|时间|时长)?('
  + numberPattern + ')(?:分钟|分)?(?:(?:或者|还是|或|/|到|至|~|～|—|-)(' + numberPattern + ')(?:分钟|分)?)?$');
const coveragePattern = new RegExp('^(?:尽量)?(?:保留|留住|留下|留|练到|练完)(' + numberPattern + ')(?:项|个动作)$'
  + '|^(' + numberPattern + ')(?:项|个动作)(?:尽量)?(?:全部|都|全)(?:保留|留下|留|练到|练|做|要|不落)$');
const lockPattern = new RegExp('^(?:锁定|锁住|锁死)第(' + numberPattern + ')(?:项|个动作|个)(?:的?原?组数)?$'
  + '|^第(' + numberPattern + ')(?:项|个动作|个)(?:锁定|锁住|原组数不变|组数不变|保留原组数)$'
  + '|^保留第(' + numberPattern + ')(?:项|个动作|个)的?原组数$');

function namesFor(label: string) {
  const alias = Object.hasOwn(trainingIntentAliases, label) ? trainingIntentAliases[label] : undefined;
  if (alias) return [alias];
  const gear = equipmentIds.filter((key) => equipment[key] === label);
  return gear.length ? gear : facilityIds.filter((key) => exerciseFacilityLabels[key] === label);
}

function itemField(text: string): 'equipment' | 'facilities' | undefined {
  const alias = Object.keys(trainingIntentAliases).find((word) => text.includes(word));
  if (alias) return Object.hasOwn(exerciseFacilityLabels, trainingIntentAliases[alias]!) ? 'facilities' : 'equipment';
  if (Object.values(exerciseFacilityLabels).some((name) => text.includes(name))) return 'facilities';
  if (Object.values(equipment).some((name) => text.includes(name))) return 'equipment';
}

type GearChange = 'only' | 'add' | 'remove';
type FacilityChange = 'available' | 'unavailable' | 'unknown';

function readItems(text: string) {
  const unknown = /^(?:不确定有没有|不知道有没有|未确认|不确定)(.+)$|^(.+?)(?:未确认|不确定|还?没确认|不知道有没有|有没有还不确定)$/;
  const absent = /^(?:没有|没带|没|无|不用|不带|不能用|不使用|不要|缺少)(.+)$|^(.+?)(?:没有|没了|已?被占用?了?|不可用|不能用|坏了|用不了)$/;
  const only = /^(?:只用|只带|只能用|仅用|只有|只使用|仅有)(.+)$/;
  const present = /^(?:可以用|可用|能用|加上|有|带了|带|用)(.+)$|^(.+?)(?:可用|可以用|能用|有)$/;
  const match = unknown.exec(text) ?? absent.exec(text) ?? only.exec(text) ?? present.exec(text);
  if (!match) return;
  const names = (match[1] ?? match[2]!).split(/、|和|及|跟|还有|\+/);
  const entries = names.map(namesFor);
  if (entries.some((ids) => !ids.length)) return;
  const values = entries.flat();
  const devices = values.filter((id) => Object.hasOwn(equipment, id));
  const facts = values.filter((id): id is ExerciseFacility => Object.hasOwn(exerciseFacilityLabels, id));
  const gear: GearChange = only.test(text) ? 'only' : absent.test(text) ? 'remove' : 'add';
  const state: FacilityChange = unknown.test(text) ? 'unknown' : absent.test(text) ? 'unavailable' : 'available';
  if ((state === 'unknown' && devices.length) || (gear === 'only' && !devices.length)) return;
  return { gear, state, devices, facts };
}

/** 只解释能完整匹配的短语。多种读法或同字段互相冲突时保留原文，交由用户确认。 */
export function parseTrainingAdjustmentIntent(text: string, rowCount: number) {
  const unresolved: TrainingIntentIssue[] = [];
  const intent: TrainingAdjustmentIntent = {};
  if (!text.trim() || text.length > TRAINING_INTENT_MAX_LENGTH) {
    unresolved.push({ phrase: '', reason: text.trim() ? '请将本次变化缩短至 240 字以内。' : '请先填写今天的变化。' });
    return { intent, unresolved };
  }
  const times = new Set<number>();
  const timePhrases: string[] = [];
  const choices = new Set<ShortStrategy>();
  const counts = new Set<number>();
  const strategyPhrases: string[] = [];
  const locks = new Set<number>();
  const gear: Record<GearChange, Set<string>> = { only: new Set(), add: new Set(), remove: new Set() };
  const facts: Record<FacilityChange, Set<ExerciseFacility>> = { available: new Set(), unavailable: new Set(), unknown: new Set() };
  const gearPhrases: string[] = [];
  const facilityPhrases: string[] = [];
  let multipleOnly = false;
  // 仅在明确的条件边界切分连续短句，保留「十五 或 三十」和「每组休息 2 分钟」的整段语义。
  const phrases = text.normalize('NFKC')
    .replace(/(钟|项|动作|留|数|铃|凳子?|架|把手|徒手|杠|可用|确认)[ \t]+(?=今天|今晚|这次|本次|锁住|锁定|只用|仅用|有|没|无|保留|兼顾|尽量)/g, '$1,')
    .replace(/[ \t]+/g, '')
    .replace(new RegExp('分钟(?=' + numberPattern + '(?:项|个动作)|今天|今晚|这次|本次|锁住|锁定|只用|仅用|没|无|有|留|保留|兼顾|尽量)', 'g'), '分钟,')
    .replace(/(都留|保留|练到|练完|原组数|动作|项)(?=今天|今晚|这次|本次|只用|仅用|没|无|有)/g, '$1,')
    .replace(/(分钟|铃|凳子?|架|把手|徒手|杠|可用|确认)(?=但是?|不过|同时|而且|并且)/g, '$1,')
    .split(/[,。;!·\n]+/);
  for (const raw of phrases) {
    const phrase = raw.trim();
    if (!phrase) continue;
    const part = phrase.replace(/^(?:但是?|不过|同时|虽然|而且|并且|另外)(?:也|还)?/, '')
      .replace(/^(?:今天|今晚|今日|本次|这次|这回|现在)/, '');
    const time = timePattern.exec(part);
    const coverage = coveragePattern.exec(part);
    const lock = lockPattern.exec(part);
    if (/以后|今后|每次|长期|永久|默认|改计划|修改计划/.test(part)) {
      unresolved.push({ phrase, reason: '这里只调整今天。长期变化请到训练偏好或计划中修改。' });
    } else if (time && (part.includes('分') || time[2])) {
      const values = [time[1]!, ...(time[2] ? [time[2]] : [])].map(parseTrainingIntegerText);
      if (values.every((n) => inRange(n, 240))) {
        values.forEach((n) => times.add(n));
        timePhrases.push(phrase);
      } else unresolved.push({ phrase, field: 'minutes', reason: '请填写 1–240 的整数分钟。' });
    } else if (/休息|每组|组间|每项计时|热身/.test(part)) {
      unresolved.push({ phrase, reason: '此处只设置整场用时，不改休息或单组处方。' });
    } else if (part.includes('分钟')) {
      const ambiguous = /或|还是|到|至|~|-|\/|\./.test(part) || (part.match(new RegExp(numberPattern, 'g'))?.length ?? 0) !== 1;
      unresolved.push({ phrase, field: 'minutes', reason: '请手选一个明确的整场分钟数。', ...(!ambiguous ? { allowAI: true } : {}) });
    } else if (lock) {
      const n = parseTrainingIntegerText(lock[1] ?? lock[2] ?? lock[3]!);
      if (inRange(n, rowCount)) locks.add(n);
      else unresolved.push({ phrase, field: 'locks', reason: '原动作序号超出本练范围，请重新选择。' });
    } else if (/锁|换|第.+(?:个|项)|原组数/.test(part)) {
      unresolved.push({ phrase, field: 'locks', reason: '请按本练原位置手选要锁定的动作，替换请在预览里核对。' });
    } else if (coverage || /^(?:尽量)?(?:保留所有动作|保留动作|都练到|都留|全部保留|每项都练到|每项都留|全部都练到|动作都保留|每项先做一组)$/.test(part)) {
      const n = coverage ? parseTrainingIntegerText(coverage[1] ?? coverage[2]!) : rowCount;
      if (inRange(n, rowCount)) {
        choices.add('coverage');
        counts.add(n);
        strategyPhrases.push(phrase);
      } else unresolved.push({ phrase, field: 'keepCount', reason: '希望保留的动作数超出本练范围，请核对。' });
    } else if (/^(?:优先主项|主项优先|保留主项|主项不减组|不减组|按原组数)$/.test(part)) {
      choices.add('priority');
      strategyPhrases.push(phrase);
    } else if (/^(?:兼顾前几项|前几项适当减组|均衡|适当减组|兼顾更多动作)$/.test(part)) {
      choices.add('balanced');
      strategyPhrases.push(phrase);
    } else {
      const items = readItems(part);
      if (!items) {
        const field = itemField(part);
        const ambiguous = /(?:不|没|无|别).*(?:不|没|无)|或|还是|到底|[?？]/.test(part);
        unresolved.push({ phrase, ...(field ? { field } : {}), ...(!ambiguous ? { allowAI: true } : {}),
          reason: '未能确定这项变化，请手动核对或换一个说法。' });
        continue;
      }
      if (items.devices.length) {
        if (items.gear === 'only' && gear.only.size) multipleOnly = true;
        items.devices.forEach((id) => gear[items.gear].add(id));
        gearPhrases.push(phrase);
      }
      if (items.facts.length) {
        items.facts.forEach((id) => facts[items.state].add(id));
        facilityPhrases.push(phrase);
      }
    }
  }
  if (times.size === 1) intent.minutes = [...times][0]!;
  else if (times.size > 1) unresolved.push({ field: 'minutes', phrase: timePhrases.join('，'), minutes: [...times], reason: '识别到多个时长，请选择本次可用时间。' });
  if (locks.size) intent.lockPositions = [...locks];
  if (choices.size > 1 || counts.size > 1) {
    unresolved.push({ field: choices.size > 1 ? 'strategy' : 'keepCount', phrase: strategyPhrases.join('，'), reason: '取舍或保留数量不一致，请手选。' });
  } else if (choices.size) {
    intent.strategy = [...choices][0]!;
    if (counts.size) intent.keepCount = [...counts][0]!;
  }
  if (gearPhrases.length) {
    const candidate = {
      ...(gear.only.size ? { only: [...gear.only] } : {}),
      ...(gear.add.size ? { add: [...gear.add] } : {}),
      ...(gear.remove.size ? { remove: [...gear.remove] } : {}),
    };
    if (!multipleOnly && validateTrainingAdjustmentIntent({ equipment: candidate }, rowCount)) intent.equipment = candidate;
    else unresolved.push({ field: 'equipment', phrase: gearPhrases.join('，'), reason: '可用器械前后冲突，请手选。' });
  }
  if (facilityPhrases.length) {
    const candidate = {
      ...(facts.available.size ? { available: [...facts.available] } : {}),
      ...(facts.unavailable.size ? { unavailable: [...facts.unavailable] } : {}),
      ...(facts.unknown.size ? { unknown: [...facts.unknown] } : {}),
    };
    if (validateTrainingAdjustmentIntent({ facilities: candidate }, rowCount)) intent.facilities = candidate;
    else unresolved.push({ field: 'facilities', phrase: facilityPhrases.join('，'), reason: '同一设施有多种状态，请手选确认。' });
  }
  // 同一字段还有未读清的限定时，不可只采用已认出的半句，也不授权模型代替用户裁决。
  for (const issue of unresolved) {
    const field = issue.field;
    if (field && field !== 'locks' && intent[field] !== undefined) {
      delete intent[field];
      if (field === 'keepCount' || field === 'strategy') {
        delete intent.keepCount;
        delete intent.strategy;
      }
      delete issue.allowAI;
      issue.reason = '同一项还有其他说法，请手动确认。';
    }
  }
  return { intent, unresolved };
}

function facilityState(facts: ExerciseFacilityAvailability, id: ExerciseFacility) {
  return facts.available?.includes(id) ? '有' : facts.unavailable?.includes(id) ? '没有' : '未确认';
}

export function trainingIntentChanges(base: TrainingIntentForm, next: TrainingIntentForm, session: PlanSession): TrainingIntentChange[] {
  const changes: TrainingIntentChange[] = [];
  const compare = (field: TrainingIntentField, label: string, before: string, after: string) => {
    if (before !== after) changes.push({ field, label, before, after });
  };
  const duration = (value: string) => value ? value + ' 分钟' : '未填写';
  compare('minutes', '可用时间', duration(base.minutesText), duration(next.minutesText));
  compare('strategy', '时间不够时', strategies[base.strategy], strategies[next.strategy]);
  const count = (n?: number) => n ? n + ' 项' : '未指定';
  compare('keepCount', '希望保留', count(base.keepCount), count(next.keepCount));
  const devices = (form: TrainingIntentForm) => [...new Set(form.conditions.equipment.map(equipmentLabel))].join('、') || '未选器械';
  compare('equipment', '可用器械', devices(base), devices(next));
  const fields = facilityIds.filter((id) => facilityState(base.conditions.facilities, id) !== facilityState(next.conditions.facilities, id));
  const facts = (form: TrainingIntentForm) => fields.map((id) => exerciseFacilityLabels[id] + ' ' + facilityState(form.conditions.facilities, id)).join('、');
  compare('facilities', '附属设施', facts(base), facts(next));
  const locks = (form: TrainingIntentForm) => session.exercises.flatMap(({ id }, index) => form.lockedRowIds.includes(id) ? ['第 ' + (index + 1) + ' 项'] : []).join('、') || '未锁定';
  compare('locks', '锁定原组数', locks(base), locks(next));
  return changes;
}

export function mergeTrainingAdjustmentIntent(base: TrainingIntentForm, intent: TrainingAdjustmentIntent, session: PlanSession) {
  const patch: TrainingAdjustmentIntent = validateTrainingAdjustmentIntent(intent, session.exercises.length) ?? {};
  const gear = patch.equipment;
  const equipment = gear?.only ? [...gear.only] : [...new Set([...base.conditions.equipment, ...(gear?.add ?? [])])]
    .filter((id) => !gear?.remove?.includes(id));
  const edits = patch.facilities;
  const touched = new Set([...(edits?.available ?? []), ...(edits?.unavailable ?? []), ...(edits?.unknown ?? [])]);
  const old = base.conditions.facilities;
  const facilities = edits ? {
    available: [...(old.available ?? []).filter((id) => !touched.has(id)), ...(edits.available ?? [])],
    unavailable: [...(old.unavailable ?? []).filter((id) => !touched.has(id)), ...(edits.unavailable ?? [])],
  } : old;
  const lockedRowIds = [...new Set([...base.lockedRowIds, ...(patch.lockPositions ?? []).map((position) => session.exercises[position - 1]!.id)])];
  const keepCount = patch.keepCount ?? base.keepCount;
  const next = {
    minutesText: patch.minutes?.toString() ?? base.minutesText, strategy: patch.strategy ?? base.strategy,
    conditions: { location: base.conditions.location, equipment, facilities }, lockedRowIds, ...(keepCount ? { keepCount } : {}),
  };
  const changes = trainingIntentChanges(base, next, session);
  if (patch.keepCount && patch.keepCount === base.keepCount) {
    const same = patch.keepCount + ' 项';
    changes.push({ field: 'keepCount', label: '希望保留', before: same, after: same });
  }
  return { ...next, changes };
}

/** 保留意愿只对照当前练实际放进方案的动作数，不把目标数量当成已经实现。 */
export function trainingAdjustmentCoverage(preview: TrainingAdjustmentPreview, keepCount?: number) {
  if (preview.kind !== 'session' || !keepCount) return null;
  const unit = preview.sessions[0];
  const actual = unit?.rows.length ?? 0;
  const met = preview.canApply && actual >= keepCount;
  const reasons = met ? [] : unit?.omittedRows.map(({ label, reason }) => label + ' · ' + reason) ?? [];
  if (!met && !reasons.length) reasons.push(...preview.warnings);
  return { requested: keepCount, actual, met, reasons };
}
