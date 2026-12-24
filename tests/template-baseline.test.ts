import { describe, expect, it } from 'vitest';
import { exercises } from '@/data';
import {
  filterTemplatesByGoal,
  generateFromTemplate,
  PLAN_TEMPLATES,
  type PlanTemplate,
  type TemplateGenerationResult,
  type TemplateGoal,
} from '@/services/template-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { NormalizedExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import { scarcityFixture, secondaryOnlyCandidate } from './fixtures/correctness-baseline';

const violationKinds = [
  ['duplicate', '重复项'],
  ['equipment', '器械越界'],
  ['location', '场地冲突'],
  ['primaryTarget', '主目标不符'],
  ['secondaryOnly', '仅次要肌群命中'],
  ['stretchName', '英文名含 stretch'],
  ['exerciseType', '类型冲突'],
] as const;

type Violation = (typeof violationKinds)[number][0];

function exerciseViolations(
  exercise: NormalizedExercise,
  regions: string[],
  profile: UserProfile,
  duplicate: boolean,
): Violation[] {
  const matchesPrimaryTarget = regions.includes(exercise.target);
  const fails: Record<Violation, boolean> = {
    duplicate,
    equipment: !profile.availableEquipment.includes(exercise.equipment),
    location: !exercise.environment.includes(profile.location),
    primaryTarget: !matchesPrimaryTarget,
    secondaryOnly: !matchesPrimaryTarget && !regions.includes(exercise.muscleGroup)
      && exercise.secondaryMuscles.some((muscle) => regions.includes(muscle)),
    stretchName: /stretch/i.test(exercise.name),
    exerciseType: exercise.exerciseType === 'mobility' || exercise.exerciseType === 'cardio',
  };
  return violationKinds.flatMap(([name]) => fails[name] ? [name] : []);
}

function auditTemplate(template: PlanTemplate, result: TemplateGenerationResult, profile: UserProfile) {
  expect(result.sessions, template.id).toHaveLength(template.sessions.length);
  const expectedPositions = template.sessions.flatMap((session, sessionIndex) =>
    session.slots.map((_, slotIndex) => `${sessionIndex}/${slotIndex}`),
  );
  const reportedPositions = result.sessions.flatMap((session, sessionIndex) =>
    session.exercises.map(({ slotIndex }) => `${sessionIndex}/${slotIndex}`),
  );
  reportedPositions.push(...result.excludedSlots.map(({ sessionIndex, slotIndex }) => `${sessionIndex}/${slotIndex}`));
  // 每个原槽必须恰有一条推荐或缺项记录，槽位索引始终以模板为准。
  expect(reportedPositions.sort(), template.id).toEqual(expectedPositions.sort());

  return template.sessions.flatMap((session, sessionIndex) => {
    const choices = result.sessions[sessionIndex]!.exercises;
    const seen = new Set<string>();
    return session.slots.map((slot, slotIndex) => {
      const exercise = choices.find((choice) => choice.slotIndex === slotIndex)?.exercise;
      const targets = slot.requirements.map(({ target }) => target);
      const violations = exercise ? exerciseViolations(exercise, targets, profile, seen.has(exercise.id)) : [];
      if (exercise) seen.add(exercise.id);
      return {
        templateId: template.id,
        sessionIndex,
        sessionName: session.name,
        slotIndex,
        slotLabel: slot.label,
        candidateId: exercise?.id ?? null,
        candidateName: exercise?.name ?? null,
        violations,
      };
    });
  });
}

type AuditedSlot = ReturnType<typeof auditTemplate>[number];

function summarizeSlots(slots: AuditedSlot[]) {
  const candidateIds = slots.flatMap(({ candidateId }) => candidateId === null ? [] : [candidateId]);
  const missing = slots.length - candidateIds.length;
  const violating = slots.filter(({ violations }) => violations.length > 0).length;
  const duplicates = slots.filter(({ violations }) => violations.includes('duplicate'));
  const counts = Object.fromEntries(violationKinds.map(([name, label]) => [
    label, slots.filter(({ violations }) => violations.includes(name)).length,
  ]));
  return {
    槽位: slots.length,
    有效填充: slots.length - missing - violating,
    违规槽: violating,
    缺项: missing,
    不同动作: new Set(candidateIds).size,
    重复单元: new Set(duplicates.map(({ templateId, sessionIndex }) => `${templateId}/${sessionIndex}`)).size,
    ...counts,
  };
}

function firstEvidence(slots: AuditedSlot[]) {
  const evidence = violationKinds.map(([name, label]) => [
    label, slots.find(({ violations }) => violations.includes(name)),
  ] as const);
  const missing = ['缺项', slots.find(({ candidateId }) => candidateId === null)] as const;
  return Object.fromEntries([...evidence, missing].map(([label, slot]) => {
    if (!slot) return [label, '无'];
    const { templateId, sessionIndex, sessionName, slotIndex, slotLabel, candidateId, candidateName } = slot;
    const candidate = candidateId ? `${candidateId} ${candidateName}` : '空';
    return [label, `${templateId}/${sessionIndex} ${sessionName}/${slotIndex} ${slotLabel}/${candidate}`];
  }));
}

function auditHandmadeChoices(
  template: PlanTemplate,
  selections: (NormalizedExercise | null)[][],
  profile: UserProfile,
) {
  const excludedSlots: TemplateGenerationResult['excludedSlots'] = [];
  const sessions = template.sessions.map(({ name, slots }, sessionIndex) => ({
    name,
    exercises: slots.flatMap(({ label, prescription }, slotIndex) => {
      const exercise = selections[sessionIndex]![slotIndex];
      if (exercise) return [{ slotIndex, exercise, prescription, reason: '', limitation: null }];
      excludedSlots.push({ sessionIndex, slotIndex, label, reason: '审计样例缺项' });
      return [];
    }),
  }));
  return auditTemplate(template, { template, sessions, excludedSlots, note: null }, profile);
}

describe('B11 模板审计', () => {
  it('识别稀缺槽的合法分配，以及排除器械后的缺项和空单元', () => {
    const { template, validChoices, excludedEquipment, choicesAfterExclusion } = scarcityFixture;
    const regular = auditHandmadeChoices(template, validChoices, defaultProfile);
    const excluded = auditHandmadeChoices(template, choicesAfterExclusion, {
      ...defaultProfile, excludedEquipment, availableEquipment: ['body weight'],
    });

    expect(summarizeSlots(regular)).toMatchObject({ 槽位: 4, 有效填充: 4, 违规槽: 0, 缺项: 0, 不同动作: 2 });
    expect(summarizeSlots(excluded)).toMatchObject({ 槽位: 4, 有效填充: 2, 违规槽: 0, 缺项: 2, 不同动作: 1 });
    expect(excluded.filter(({ candidateId }) => candidateId === null)).toMatchObject([
      { sessionIndex: 0, slotIndex: 1, slotLabel: 'B 胸部' },
      { sessionIndex: 1, slotIndex: 0 },
    ]);
  });

  it('识别不同类别重叠的违规，并按原槽定位缺项之后的候选', () => {
    const { template, validChoices } = scarcityFixture;
    const chest = template.sessions[0]!.slots[1]!;
    const wideTemplate = {
      ...template,
      sessions: [
        { name: '审计样例', slots: [chest, chest, chest, chest, chest, chest] },
        ...template.sessions.slice(1),
      ],
    };
    const mixed: NormalizedExercise = {
      ...secondaryOnlyCandidate,
      name: 'Cable Chest Stretch',
      equipment: 'cable',
      environment: ['gym'],
      exerciseType: 'mobility',
    };
    const press = validChoices[0]![1]!;
    const cardio: NormalizedExercise = { ...press, id: 'fixture-cardio', exerciseType: 'cardio' };
    const selections = [[press, null, mixed, mixed, mixed, cardio], ...validChoices.slice(1)];
    const slots = auditHandmadeChoices(wideTemplate, selections, defaultProfile);

    expect(summarizeSlots(slots)).toEqual({
      槽位: 8, 有效填充: 3, 违规槽: 4, 缺项: 1, 不同动作: 4, 重复单元: 1, 重复项: 2,
      器械越界: 3, 场地冲突: 3, 主目标不符: 3, 仅次要肌群命中: 3, '英文名含 stretch': 3, 类型冲突: 4,
    });
    expect(slots.slice(1, 4)).toMatchObject([
      { slotIndex: 1, candidateId: null, violations: [] },
      { slotIndex: 2, candidateId: mixed.id, violations: ['equipment', 'location', 'primaryTarget', 'secondaryOnly', 'stretchName', 'exerciseType'] },
      { slotIndex: 3, candidateId: mixed.id, violations: ['duplicate', 'equipment', 'location', 'primaryTarget', 'secondaryOnly', 'stretchName', 'exerciseType'] },
    ]);
  });

  it('重复运行固定候选与偏好会得到相同槽位记录', () => {
    const { template, exercises: candidates, excludedEquipment } = scarcityFixture;
    const samples = [
      { name: '两候选争用', candidates, profile: defaultProfile },
      { name: '排除哑铃', candidates, profile: { ...defaultProfile, excludedEquipment } },
      { name: '仅次要肌群', candidates: [secondaryOnlyCandidate], profile: defaultProfile },
    ];
    for (const { name, candidates, profile } of samples) {
      const run = () => auditTemplate(template, generateFromTemplate(template, candidates, profile, profile.goal), profile);
      const first = run();
      expect(run(), name).toEqual(first);
      console.log(`[B11 ${name}]`, first.map(({ sessionIndex, slotIndex, candidateId }) => `${sessionIndex}/${slotIndex}=${candidateId ?? '空'}`).join('，'));
    }
  });

  it('审计三项目标下真实动作库的槽位资格并报告缺项与首条证据', () => {
    const goals: TemplateGoal[] = ['hypertrophy', 'strength', 'beginner'];
    const runs = goals.map((goal) => {
      const profile = { ...defaultProfile, goal };
      const templates = filterTemplatesByGoal(PLAN_TEMPLATES, goal);
      expect(templates.length).toBeGreaterThan(0);
      const slots = templates.flatMap((template) =>
        auditTemplate(template, generateFromTemplate(template, exercises, profile, goal), profile),
      );
      const row = {
        目标: goal,
        模板: templates.length,
        单元: templates.reduce((sum, template) => sum + template.sessions.length, 0),
        ...summarizeSlots(slots),
      };
      expect(row.槽位).toBeGreaterThan(0);
      expect(row, goal).toMatchObject({
        重复单元: 0, 重复项: 0, 器械越界: 0, 场地冲突: 0, 主目标不符: 0, 仅次要肌群命中: 0, '英文名含 stretch': 0, 类型冲突: 0,
      });
      return { row, evidence: firstEvidence(slots) };
    });

    console.table(runs.map(({ row }) => row));
    for (const { row, evidence } of runs) console.log(`[B11 ${row.目标} 首条证据，索引从 0 开始]`, evidence);
  });
});
