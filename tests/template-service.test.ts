import { describe, expect, it } from 'vitest';
import { discardTemplateTimeHandoff, readTemplateTimeHandoff, stageTemplateTimeHandoff } from '@/components/ai/template-time-handoff';
import { exerciseById, exercises } from '@/data';
import { createTemplatePreview, filterTemplatesByGoal, generateFromTemplate, getTemplateCandidates, matchesRegions, PLAN_TEMPLATES, regenerateTemplatePreview, replaceTemplateSlot, templateInputFromSelection, templateResultToCreateInput, templateSlotAlternatives, toggleTemplateSlotLock } from '@/services/template-service';
import { validatePlanInput } from '@/services/training-cycle-service';
import { buildTrainingAdjustment } from '@/services/training-adjustment-service';
import type { NormalizedExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import { scarcityFixture, secondaryOnlyCandidate } from './fixtures/correctness-baseline';

const HOME_PROFILE: UserProfile = {
  goal: 'hypertrophy',
  experience: 'beginner',
  availableEquipment: ['body weight', 'dumbbell'],
  location: 'home',
  preferredSplitCount: 3,
  preferredBodyParts: ['chest', 'back', 'upper legs'],
  excludedEquipment: [],
  avoidedPatterns: [],
};

it('按时间调整只接收本模板本批次的手选与锁定，退出后旧令牌失效', () => {
  const template = PLAN_TEMPLATES.find(({ id }) => id === 'ppl-3')!;
  const pool = getTemplateCandidates(template, exercises, HOME_PROFILE, 'hypertrophy');
  const locked = toggleTemplateSlotLock(pool, createTemplatePreview(pool), 0);
  const next = regenerateTemplatePreview(pool, locked);
  const alternate = templateSlotAlternatives(pool, next, 1)[0]!;
  const picked = replaceTemplateSlot(pool, next, 1, alternate.id);
  const token = stageTemplateTimeHandoff(pool, picked, 'hypertrophy');
  expect(readTemplateTimeHandoff(token, 'upper-lower-4')).toBeUndefined();
  const handoff = readTemplateTimeHandoff(token, template.id)!;
  const preview = buildTrainingAdjustment({
    scope: 'template', template, profile: HOME_PROFILE, equipment: HOME_PROFILE.availableEquipment, minutes: 30, ...handoff,
  });
  expect(preview.sessions[0]!.rows).toMatchObject([
    { locked: true, exerciseId: locked.selection[0] }, { locked: false, exerciseId: alternate.id }, { exerciseId: picked.selection[2] },
  ]);
  expect(preview.sessions[1]!.rows[0]?.exerciseId).toBe(picked.selection[3]);
  discardTemplateTimeHandoff(token);
  expect(readTemplateTimeHandoff(token, template.id)).toBeUndefined();
});

describe('计划模板结构', () => {
  it('内置模板覆盖三至七分化且训练单元数与分化数一致', () => {
    expect(PLAN_TEMPLATES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(PLAN_TEMPLATES.map((template) => template.splitCount))).toEqual(new Set([3, 4, 5, 6, 7]));
    for (const template of PLAN_TEMPLATES) {
      expect(template.sessions).toHaveLength(template.splitCount);
      // 每个槽位必须有明确的主目标、允许类型和模式及目标组次。
      for (const session of template.sessions) {
        expect(session.slots.length).toBeGreaterThan(0);
        for (const slot of session.slots) {
          expect(slot.requirements.length).toBeGreaterThan(0);
          for (const requirement of slot.requirements) {
            expect(requirement.target).toBeTruthy();
            expect(requirement.exerciseTypes.length).toBeGreaterThan(0);
            expect(requirement.movementPatterns.length).toBeGreaterThan(0);
          }
          expect(slot.prescription.sets).toBeGreaterThan(0);
        }
      }
    }
  });

  it('每个模板的单元名各不相同', () => {
    for (const template of PLAN_TEMPLATES) {
      const names = new Set(template.sessions.map((session) => session.name));
      expect(names.size).toBe(template.sessions.length);
    }
  });

  it('模板说明中的动作槽位数与实际最少及最多槽位一致', () => {
    const withSlotCounts = PLAN_TEMPLATES.filter(({ description }) => description.includes('动作槽位'));
    expect(withSlotCounts).toHaveLength(5);
    for (const { description, sessions } of withSlotCounts) {
      const counts = sessions.map(({ slots }) => slots.length);
      const min = Math.min(...counts);
      const max = Math.max(...counts);
      expect(description).toContain(`每单元 ${min === max ? min : `${min}–${max}`} 个动作槽位`);
    }
  });

  it('按训练目标严格筛选，并为每个目标提供多个模板', () => {
    for (const goal of ['hypertrophy', 'strength', 'beginner'] as const) {
      const filtered = filterTemplatesByGoal(PLAN_TEMPLATES, goal);
      expect(filtered.length).toBeGreaterThanOrEqual(4);
      expect(filtered.every((template) => template.goals.includes(goal))).toBe(true);
    }
  });
});

describe('模板预览换动作', () => {
  const [chestPress, shoulderPress] = scarcityFixture.exercises;
  const chest = scarcityFixture.template.sessions[0]!.slots[1]!;
  const shoulder = scarcityFixture.template.sessions[2]!.slots[0]!;
  const template = {
    ...scarcityFixture.template,
    sessions: [{ name: '胸肩', slots: [
      { ...chest, prescription: { ...chest.prescription, restSeconds: 0 } },
      { ...shoulder, prescription: { ...shoulder.prescription, restSeconds: 45 } },
    ] }],
  };
  const library = [chestPress!, shoulderPress!, { ...chestPress!, id: 'fixture-chest-alt' }, { ...shoulderPress!, id: 'fixture-shoulder-alt' }];

  it('首选已适配的动作，换一批显示设施限制且始终排除资料分歧', () => {
    const single = { ...template, sessions: [{ name: '胸部', slots: [chest] }] };
    const pushUp = exerciseById.get('0662')!;
    const bench = exerciseById.get('0340')!;
    const library = [bench, pushUp, { ...pushUp, id: '1328' }, { ...pushUp, id: 'fixture-advanced', difficulty: 'advanced' as const }];
    const pool = getTemplateCandidates(single, library, HOME_PROFILE, 'hypertrophy');
    const first = createTemplatePreview(pool);
    expect(first.selection).toEqual([pushUp.id]);
    expect(templateSlotAlternatives(pool, first, 0).map(({ id }) => id)).toEqual([bench.id, 'fixture-advanced']);
    const next = regenerateTemplatePreview(pool, first);
    expect(next.selection).toEqual([bench.id]);
    expect(next.result.sessions[0]?.exercises[0]).toMatchObject({ limitation: '需确认训练凳' });
    expect(next.result.sessions[0]?.exercises[0]?.reason).not.toContain('器械条件与当前场景匹配');

    const noBench = getTemplateCandidates(single, library, HOME_PROFILE, 'hypertrophy', { unavailable: ['bench'] });
    expect(templateSlotAlternatives(noBench, createTemplatePreview(noBench), 0).map(({ id }) => id)).toEqual(['fixture-advanced']);
  });

  it('重新生成遍历四套组合后才轮换', () => {
    const pool = getTemplateCandidates(template, library, HOME_PROFILE, 'hypertrophy');
    let preview = createTemplatePreview(pool);
    const visited = new Set([JSON.stringify(preview.selection)]);
    for (let i = 0; i < 3; i += 1) {
      preview = regenerateTemplatePreview(pool, preview);
      expect(preview.message).toBeNull();
      visited.add(JSON.stringify(preview.selection));
    }
    expect(visited.size).toBe(4);
    const rotated = regenerateTemplatePreview(pool, preview);
    expect(visited.has(JSON.stringify(rotated.selection))).toBe(true);
    expect(rotated.selection).not.toEqual(preview.selection);
  });

  it('锁定首项后，仅替换第二项并保留原组次和明确的休息秒数', () => {
    const pool = getTemplateCandidates(template, library, HOME_PROFILE, 'hypertrophy');
    const locked = toggleTemplateSlotLock(pool, createTemplatePreview(pool), 0);
    const swapped = replaceTemplateSlot(pool, locked, 1);
    expect(swapped.selection[0]).toBe(locked.selection[0]);
    expect(swapped.selection[1]).not.toBe(locked.selection[1]);
    expect(swapped.result.sessions[0]!.exercises.map(({ prescription }) => prescription)).toEqual([
      { ...chest.prescription, restSeconds: 0 }, { ...shoulder.prescription, restSeconds: 45 },
    ]);
    expect(replaceTemplateSlot(pool, locked, 0).selection).toEqual(locked.selection);
    expect(regenerateTemplatePreview(pool, locked).selection[0]).toBe(locked.selection[0]);
  });

  it('唯一解提示原因，手选排除同练占用项和不合格动作', () => {
    const pool = getTemplateCandidates(scarcityFixture.template, [...scarcityFixture.exercises, secondaryOnlyCandidate], HOME_PROFILE, 'hypertrophy');
    const preview = createTemplatePreview(pool);
    expect(regenerateTemplatePreview(pool, preview)).toMatchObject({ selection: preview.selection, message: expect.stringContaining('没有其他可用组合') });
    expect(templateSlotAlternatives(pool, preview, 0)).toEqual([]);
    expect(replaceTemplateSlot(pool, preview, 0, chestPress!.id)).toMatchObject({ selection: preview.selection, message: expect.stringContaining('同一练') });
    expect(replaceTemplateSlot(pool, preview, 1, secondaryOnlyCandidate.id).selection).toEqual(preview.selection);
  });

  it('条件变化后标记失效的锁定项，解锁可重新填入合法动作', () => {
    const alternate = { ...chestPress!, equipment: 'body weight', id: 'fixture-bodyweight-chest', difficulty: 'advanced' as const };
    const pool = getTemplateCandidates(template, [chestPress!, shoulderPress!, alternate], HOME_PROFILE, 'hypertrophy');
    const locked = toggleTemplateSlotLock(pool, createTemplatePreview(pool), 0);
    expect(locked.locks[0]).toBe(chestPress!.id);
    const restricted = getTemplateCandidates(template, [chestPress!, shoulderPress!, alternate], { ...HOME_PROFILE, excludedEquipment: ['dumbbell'] }, 'hypertrophy');
    const conflicted = createTemplatePreview(restricted, locked);
    expect(conflicted.result.excludedSlots[0]?.reason).toContain('请先解锁');
    expect(conflicted.conflicts).toEqual([0]);
    expect(conflicted.history).toEqual([conflicted.selection]);
    expect(toggleTemplateSlotLock(restricted, conflicted, 0)).toMatchObject({ selection: [alternate.id, shoulderPress!.id], conflicts: [] });
  });

  it('手选与转到手动补齐使用当前选择，空槽与处方保留', () => {
    const addAnotherSlot = {
      ...template,
      sessions: [...template.sessions, { name: '缺项', slots: [{ ...chest, requirements: [{ ...chest.requirements[0]!, target: 'calves' }] }] }],
    };
    const partialPool = getTemplateCandidates(addAnotherSlot, library, HOME_PROFILE, 'hypertrophy');
    const preview = createTemplatePreview(partialPool);
    const nextId = templateSlotAlternatives(partialPool, preview, 0)[0]!.id;
    const changed = replaceTemplateSlot(partialPool, preview, 0, nextId);
    expect(changed.selection[0]).toBe(nextId);
    const restored = templateInputFromSelection(partialPool, JSON.stringify(changed.selection));
    expect(restored).toEqual(templateResultToCreateInput(changed.result));
    expect(restored?.sessions[1]?.exercises).toEqual([]);
    expect(templateInputFromSelection(partialPool, '{}')).toBeNull();
  });
});

describe('肌群匹配', () => {
  it('目标肌群、肌群或次要肌群命中即匹配', () => {
    const bench = exercises.find((item) => item.id === '0025')!; // 卧推 target=pectorals
    const deadlift = exercises.find((item) => item.id === '0032')!; // 硬拉 target=glutes
    expect(matchesRegions(bench, ['pectorals'])).toBe(true);
    expect(matchesRegions(bench, ['lats'])).toBe(false);
    expect(matchesRegions(deadlift, ['glutes'])).toBe(true);
    expect(matchesRegions(deadlift, ['quads'])).toBe(false);
  });
});

describe('按模板生成计划', () => {
  const template = PLAN_TEMPLATES.find(({ id }) => id === 'ppl-3')!;
  const chestPress = scarcityFixture.exercises[0]!;

  it.each(['hypertrophy', 'strength'] as const)('默认居家生成 %s 推拉腿的所有槽位', (goal) => {
    const result = generateFromTemplate(template, exercises, { ...HOME_PROFILE, goal }, goal);
    expect(result.sessions.map(({ exercises }) => exercises.length)).toEqual([3, 3, 3]);
    for (const { exercises: choices } of result.sessions) {
      for (const choice of choices) {
        expect(choice.reason).toBeTruthy();
        expect(choice.prescription.sets).toBeGreaterThan(0);
        expect(HOME_PROFILE.availableEquipment).toContain(choice.exercise.equipment);
      }
    }
    expect(result.excludedSlots).toHaveLength(0);
  });

  it('排除器械后对应候选被过滤，只出现未被排除的器械', () => {
    const profile: UserProfile = {
      ...HOME_PROFILE,
      availableEquipment: ['barbell', 'dumbbell', 'body weight'],
      location: 'gym',
      excludedEquipment: ['cable', 'leverage machine', 'assisted', 'band'],
    };
    const result = generateFromTemplate(template, exercises, profile, 'hypertrophy');
    for (const session of result.sessions) {
      for (const choice of session.exercises) {
        expect(profile.excludedEquipment.includes(choice.exercise.equipment)).toBe(false);
      }
    }
  });

  it('回避动作模式过滤动作', () => {
    const profile: UserProfile = {
      ...HOME_PROFILE,
      avoidedPatterns: ['蹲'],
    };
    const result = generateFromTemplate(template, exercises, profile, 'hypertrophy');
    const legSession = result.sessions[2]!;
    for (const choice of legSession.exercises) {
      expect(choice.exercise.movementPatterns.includes('蹲')).toBe(false);
    }
  });

  it('器械同时勾选和排除时以排除为准，徒手也受此规则约束', () => {
    const pushUp = exerciseById.get('0662')!;
    const profile = { ...HOME_PROFILE, excludedEquipment: ['body weight'] };
    const result = generateFromTemplate(template, [pushUp, chestPress], profile, 'hypertrophy');
    expect(result.sessions[0]!.exercises.map(({ exercise }) => exercise.id)).toEqual([chestPress.id]);
  });

  it.each([{ availableEquipment: [] }, { availableEquipment: ['dumbbell'] }])(
    '器械没有交集时徒手不自动进候选（勾选 $availableEquipment）', ({ availableEquipment }) => {
      const pushUp = exerciseById.get('0662')!;
      const profile = { ...HOME_PROFILE, availableEquipment };
      const result = generateFromTemplate(template, [pushUp], profile, 'hypertrophy');
      expect(result.sessions.map(({ exercises }) => exercises.length)).toEqual([0, 0, 0]);
      expect(result.excludedSlots).toHaveLength(9);
      expect(result.excludedSlots[0]).toMatchObject({ sessionIndex: 0, slotIndex: 0, reason: expect.stringContaining('可用器械') });
    },
  );

  it('器械符合时仍须匹配场地', () => {
    const gymOnly: NormalizedExercise = { ...chestPress, environment: ['gym'] };
    const result = generateFromTemplate(template, [gymOnly], HOME_PROFILE, 'hypertrophy');
    expect(result.sessions[0]!.exercises).toHaveLength(0);
  });

  it('混合模式命中槽位时可选，其中任一模式被回避就排除', () => {
    const pushUp = exerciseById.get('0662')!;
    expect(pushUp.movementPatterns).toEqual(['水平推', '核心抗伸展']);
    const allowed = generateFromTemplate(template, [pushUp], HOME_PROFILE, 'hypertrophy');
    expect(allowed.sessions[0]!.exercises[0]?.exercise).toBe(pushUp);
    const avoidCoreExtension = { ...HOME_PROFILE, avoidedPatterns: ['核心抗伸展'] };
    const blocked = generateFromTemplate(template, [pushUp], avoidCoreExtension, 'hypertrophy');
    expect(blocked.sessions[0]!.exercises).toHaveLength(0);
  });

  it('次要肌群或肌群字段单独命中时仅保留宽匹配', () => {
    const muscleGroupOnly = { ...secondaryOnlyCandidate, muscleGroup: 'pectorals', secondaryMuscles: [] };
    expect(matchesRegions(secondaryOnlyCandidate, ['pectorals'])).toBe(true);
    expect(matchesRegions(muscleGroupOnly, ['pectorals'])).toBe(true);
    const result = generateFromTemplate(template, [secondaryOnlyCandidate, muscleGroupOnly], HOME_PROFILE, 'hypertrophy');
    expect(result.sessions[0]!.exercises.map(({ slotIndex }) => slotIndex)).toEqual([2]);
    expect(result.excludedSlots[0]).toMatchObject({ sessionIndex: 0, slotIndex: 0, reason: expect.stringContaining('主练部位') });
  });

  it('英文动作名为拉伸时不得用作胸推，即使类型和模式误标', () => {
    const stretch = exerciseById.get('1259')!;
    const profile: UserProfile = { ...HOME_PROFILE, availableEquipment: [stretch.equipment], location: 'gym' };
    const mislabeled = { ...stretch, exerciseType: 'compound' as const, movementPatterns: ['水平推'] };
    for (const candidate of [stretch, mislabeled]) {
      const result = generateFromTemplate(template, [candidate], profile, 'hypertrophy');
      expect(result.sessions[0]!.exercises).toHaveLength(0);
    }
  });

  it('正确的主目标仍需匹配类型和动作模式', () => {
    const wrongType = { ...chestPress, exerciseType: 'cardio' as const };
    const unknownMode = { ...chestPress, movementPatterns: ['其他'] };
    const result = generateFromTemplate(template, [wrongType, unknownMode], HOME_PROFILE, 'hypertrophy');
    expect(result.sessions[0]!.exercises).toHaveLength(0);
  });

  it('复合槽位不混用不同主目标的模式要求', () => {
    const mismatched = { ...chestPress, movementPatterns: ['垂直推'] };
    const result = generateFromTemplate(scarcityFixture.template, [mismatched], HOME_PROFILE, 'hypertrophy');
    expect(result.sessions[0]!.exercises).toHaveLength(0);
  });

  it('优先填满稀缺槽，保留槽位顺序和处方，排除唯一动作后报告原位缺项', () => {
    const { template, exercises, validChoices, excludedEquipment } = scarcityFixture;
    const filled = generateFromTemplate(template, exercises, HOME_PROFILE, 'hypertrophy');
    expect(filled.sessions[0]!.exercises.map(({ slotIndex, exercise, prescription }) => ({ slotIndex, exercise, prescription }))).toEqual(
      validChoices[0]!.map((exercise, slotIndex) => ({ slotIndex, exercise, prescription: template.sessions[0]!.slots[slotIndex]!.prescription })),
    );

    const scarce = generateFromTemplate(template, exercises, { ...HOME_PROFILE, excludedEquipment }, 'hypertrophy');
    expect(scarce.excludedSlots).toMatchObject([{ sessionIndex: 0, slotIndex: 1 }, { sessionIndex: 1, slotIndex: 0 }]);
    const input = templateResultToCreateInput(scarce);
    expect(input.splitCount).toBe(3);
    expect(input.sessions.map(({ exercises }) => exercises.length)).toEqual([1, 0, 1]);
    expect(validatePlanInput(input, (id) => exercises.some((exercise) => exercise.id === id))).toContain('第 2 练');
  });

  it('同分时选不同模式，输入顺序变更也得到相同分配', () => {
    const chestSlot = scarcityFixture.template.sessions[0]!.slots[1]!;
    const template = { ...scarcityFixture.template, sessions: [{ name: '两项', slots: [chestSlot, chestSlot] }] };
    const candidates = [
      { ...chestPress, id: 'fixture-a' },
      { ...chestPress, id: 'fixture-b' },
      { ...chestPress, id: 'fixture-c', movementPatterns: ['水平推', '核心抗伸展'] },
    ];
    const generate = (items: NormalizedExercise[]) => generateFromTemplate(template, items, HOME_PROFILE, 'hypertrophy');
    const forward = generate(candidates);
    expect(forward.sessions[0]!.exercises.map(({ exercise }) => exercise.id).sort()).toEqual(['fixture-a', 'fixture-c']);
    expect(generate(candidates.slice().reverse())).toEqual(forward);
  });

  it('候选数量相同的槽位发生冲突时仍能交换并填满', () => {
    const chestSlot = scarcityFixture.template.sessions[0]!.slots[1]!;
    const slotWithPatterns = (movementPatterns: string[]) => ({
      ...chestSlot,
      requirements: [{ ...chestSlot.requirements[0]!, movementPatterns }],
    });
    const slots = [slotWithPatterns(['水平推', '垂直推']), slotWithPatterns(['水平推', '水平拉']), slotWithPatterns(['水平推', '水平拉'])];
    const template = { ...scarcityFixture.template, sessions: [{ name: '等长候选', slots }] };
    const candidates = ['水平推', '垂直推', '水平拉'].map((mode, index) => ({ ...chestPress, id: `fixture-${index}`, movementPatterns: [mode] }));
    const result = generateFromTemplate(template, candidates, HOME_PROFILE, 'hypertrophy');
    const assignments = result.sessions[0]!.exercises;
    expect(assignments[0]?.exercise.id).toBe('fixture-1');
    expect(new Set(assignments.map(({ exercise }) => exercise.id))).toEqual(new Set(candidates.map(({ id }) => id)));
    expect(result.excludedSlots).toHaveLength(0);
  });

  it('候选不足时跳过槽位并给出提示', () => {
    const profile: UserProfile = {
      ...HOME_PROFILE,
      excludedEquipment: ['body weight', 'dumbbell', 'barbell', 'cable', 'band', 'leverage machine', 'assisted', 'kettlebell', 'stability ball'],
    };
    // 只保留一个背阔肌动作，推力单元（胸/肩/肱三头肌）全部无候选
    const limitedExercises = exercises.filter((item) => item.target === 'lats');
    const result = generateFromTemplate(template, limitedExercises, profile, 'hypertrophy');
    expect(result.excludedSlots.length).toBeGreaterThan(0);
    expect(result.note).not.toBeNull();
    // 未被跳过的槽位仍给出可解释原因
    for (const session of result.sessions) {
      for (const choice of session.exercises) {
        expect(choice.reason).toBeTruthy();
      }
    }
  });
});
