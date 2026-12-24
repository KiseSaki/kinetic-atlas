import { exercisePurpose } from '@/services/exercise-service';
import { createTemplatePreview, getTemplateCandidates, PLAN_TEMPLATES } from '@/services/template-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { NormalizedExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';

const targetCount = 100;
const packSize = 20;
const packs = ['B34a', 'B34b', 'B34c', 'B34d', 'B34e'];

// B19 审计时已有专项提示的基线；新写教学或新登记复核不会改变这组优先项。
const baselineTeachingIds = [
  '0025', '0027', '0032', '0043', '0241', '0267', '0294', '0334', '0405',
  '0464', '0585', '0586', '0652', '0662', '0739', '1372', '2330', '3236',
];

const scenarios = [
  { id: 'home', location: 'home', availableEquipment: ['body weight', 'dumbbell'] },
  { id: 'gym', location: 'gym', availableEquipment: ['body weight', 'dumbbell', 'barbell', 'cable', 'leverage machine', 'sled machine', 'smith machine', 'band', 'kettlebell', 'ez barbell', 'trap bar'] },
  { id: 'outdoor', location: 'outdoor', availableEquipment: ['body weight'] },
] satisfies (Pick<UserProfile, 'location' | 'availableEquipment'> & { id: string })[];

const equipmentGroups = new Map(Object.entries({
  'body weight': '徒手', dumbbell: '哑铃', barbell: '杠铃', 'ez barbell': '杠铃', 'trap bar': '杠铃', cable: '绳索',
  'leverage machine': '固定器械', 'sled machine': '固定器械', 'smith machine': '固定器械', assisted: '固定器械',
  band: '弹力带', 'resistance band': '弹力带', kettlebell: '壶铃',
}));

const byText = (left: string, right: string) => left < right ? -1 : left === right ? 0 : 1;

interface Candidate {
  exercise: NormalizedExercise;
  slots: Set<string>;
  scenarios: Set<string>;
  firstChoices: string[];
  topThreeCount: number;
  movement: string;
  equipmentGroup: string;
}

export function buildTeachingPriority(exercises: NormalizedExercise[]) {
  const candidates = new Map<string, Candidate>();
  const slots: { key: string; template: string; session: string; label: string; scenarios: string[] }[] = [];
  for (const exercise of exercises) {
    if (exercisePurpose(exercise) !== 'resistance') continue;
    candidates.set(exercise.id, {
      exercise, slots: new Set(), scenarios: new Set(), firstChoices: [], topThreeCount: 0,
      movement: exercise.movementPatterns.find((pattern) => pattern !== '其他') ?? '其他',
      equipmentGroup: equipmentGroups.get(exercise.equipment) ?? '其他器械',
    });
  }

  for (const template of PLAN_TEMPLATES) {
    const profilePools = scenarios.flatMap(({ id, location, availableEquipment }) => template.goals.map((goal) => ({
      id,
      goal,
      pool: getTemplateCandidates(template, exercises, { ...defaultProfile, location, availableEquipment }, goal),
    })));
    for (const { id, goal, pool } of profilePools) {
      createTemplatePreview(pool).result.sessions.forEach((session, index) => {
        for (const choice of session.exercises) {
          candidates.get(choice.exercise.id)?.firstChoices.push(`${template.id}/${index + 1}/${choice.slotIndex + 1}@${id}/${goal}`);
        }
      });
    }
    template.sessions.forEach((session, index) => session.slots.forEach((slot, position) => {
      const key = `${template.id}/${index + 1}/${position + 1}`;
      const available = new Set<string>();
      for (const { id, pool } of profilePools) {
        const matching = pool.sessions[index]?.[position]?.candidates ?? [];
        if (matching.length) available.add(id);
        matching.forEach(({ exercise }, rank) => {
          const candidate = candidates.get(exercise.id);
          if (!candidate) return;
          candidate.slots.add(key);
          candidate.scenarios.add(id);
          if (rank < 3) candidate.topThreeCount += 1;
        });
      }
      slots.push({ key, template: template.id, session: session.name, label: slot.label, scenarios: [...available] });
    }));
  }

  const compare = (left: Candidate, right: Candidate) => right.firstChoices.length - left.firstChoices.length
    || right.topThreeCount - left.topThreeCount || right.slots.size - left.slots.size
    || Number(right.scenarios.has('home')) - Number(left.scenarios.has('home'))
    || right.scenarios.size - left.scenarios.size || byText(left.exercise.id, right.exercise.id);
  const ranked = [...candidates.values()].sort(compare);
  const movementSlots = new Map<string, Set<string>>();
  for (const candidate of ranked) {
    const demand = movementSlots.get(candidate.movement) ?? new Set<string>();
    candidate.slots.forEach((slot) => demand.add(slot));
    movementSlots.set(candidate.movement, demand);
  }
  const selected = new Map<string, { candidate: Candidate; phase: 'existing-teaching' | 'template' | 'stratum'; addedSlots: string[] }>();
  const uncovered = new Set(slots.filter((slot) => slot.scenarios.length).map(({ key }) => key));
  const movementCounts = new Map<string, number>();
  const stratumCounts = new Map<string, number>();
  const stratumKey = (candidate: Candidate) =>
    JSON.stringify([candidate.movement, candidate.equipmentGroup, candidate.exercise.difficulty]);
  const countMovement = (candidate: Candidate) => movementCounts.get(candidate.movement) ?? 0;
  const countStratum = (candidate: Candidate) => stratumCounts.get(stratumKey(candidate)) ?? 0;
  const movementShare = (candidate: Candidate) => countMovement(candidate)
    / Math.sqrt(Math.max(1, movementSlots.get(candidate.movement)?.size ?? 0));

  function select(candidate: Candidate, phase: 'existing-teaching' | 'template' | 'stratum') {
    const addedSlots = [...candidate.slots].filter((key) => uncovered.has(key));
    selected.set(candidate.exercise.id, { candidate, phase, addedSlots });
    addedSlots.forEach((key) => uncovered.delete(key));
    movementCounts.set(candidate.movement, countMovement(candidate) + 1);
    stratumCounts.set(stratumKey(candidate), countStratum(candidate) + 1);
  }

  const baseline = new Set(baselineTeachingIds);
  for (const candidate of ranked) if (baseline.has(candidate.exercise.id)) select(candidate, 'existing-teaching');

  while (uncovered.size > 0 && selected.size < targetCount) {
    let best: Candidate | undefined;
    let bestCoverage: string[] = [];
    for (const candidate of ranked) {
      if (selected.has(candidate.exercise.id)) continue;
      const coverage = [...candidate.slots].filter((key) => uncovered.has(key));
      if (coverage.length > bestCoverage.length) {
        best = candidate;
        bestCoverage = coverage;
      }
    }
    if (!best) break;
    select(best, 'template');
  }

  // 按模式实际覆盖的槽位数开平方加权，再均衡该模式内的器械组和难度。
  // 平方根使广用模式得到更多名额，同时保留窄模式的代表动作。
  while (selected.size < targetCount) {
    const compareStrata = (left: Candidate, right: Candidate) =>
      Number(right.slots.size > 0) - Number(left.slots.size > 0)
      || movementShare(left) - movementShare(right) || countStratum(left) - countStratum(right) || compare(left, right);
    let best: Candidate | undefined;
    for (const candidate of ranked) {
      if (!selected.has(candidate.exercise.id) && (!best || compareStrata(candidate, best) < 0)) best = candidate;
    }
    if (!best) break;
    select(best, 'stratum');
  }

  const entries = [...selected.values()].map(({ candidate, phase, addedSlots }, index) => ({
    priority: index + 1,
    pack: packs[Math.floor(index / packSize)],
    id: candidate.exercise.id,
    name: candidate.exercise.chineseName,
    equipment: candidate.exercise.equipment,
    difficulty: candidate.exercise.difficulty,
    movement: candidate.movement,
    equipmentGroup: candidate.equipmentGroup,
    phase,
    firstChoiceCount: candidate.firstChoices.length,
    firstChoiceExamples: candidate.firstChoices.slice(0, 4),
    topThreeCount: candidate.topThreeCount,
    newlyCoveredSlots: addedSlots,
    eligibleSlots: [...candidate.slots],
    scenarios: [...candidate.scenarios],
  }));
  return {
    version: 1,
    rankingBasis: '现有专项教学基线、真实模板预览工程代理、分层轮转',
    baselineTeachingIds,
    denominator: exercises.length,
    resistanceCandidates: candidates.size,
    templateCount: PLAN_TEMPLATES.length,
    slotCount: slots.length,
    reachableSlots: slots.filter((slot) => slot.scenarios.length).length,
    uncoveredReachableSlots: [...uncovered],
    scenarios,
    slots,
    eligibleSlotsByMovement: Object.fromEntries([...movementSlots].sort(([left], [right]) => byText(left, right))
      .map(([movement, matching]) => [movement, matching.size])),
    entries,
  };
}
