import { describe, expect, it } from 'vitest';
import { parseBackup } from '@/services/backup-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import {
  exportPlanFile, parsePlanFile, PLAN_FILE_MAX_BYTES, PLAN_FILE_VERSION, preparePlanFileImport, previewPlanFile,
  type PlanFileDocument, type PlanFileResolutions,
} from '@/services/plan-file-service';
import type { CustomExercise } from '@/types/exercise';
import type { TrainingPlan } from '@/types/training';

const now = '2026-12-20T09:01:00.000Z';
const custom: CustomExercise = {
  id: 'custom-secret-personal-id', chineseName: '自定义推胸', englishName: 'My press', exerciseType: 'compound',
  muscleId: 'pectoralis-major', equipment: 'dumbbell', laterality: 'bilateral', note: '我的私人动作备注',
  createdAt: now, updatedAt: now,
};
const original: TrainingPlan = {
  id: 'my-personal-plan-id', name: '三练示例', splitCount: 3,
  cycleNumber: 4, currentSessionIndex: 2, createdAt: now, updatedAt: now,
  archivedAt: now, reminderEnabled: true,
  sessions: [0, 1, 2].map((order) => ({
    id: `personal-session-${order}`, name: `第 ${order + 1} 练`, order,
    ...(order === 2 ? { isDeload: true } : {}),
    exercises: [
      { id: `personal-row-${order}-a`, exerciseId: '0025', order: 1, prescription: { sets: 2, repMin: 21, repMax: 201, restSeconds: 0, note: '我的处方备注' } },
      { id: `personal-row-${order}-b`, exerciseId: custom.id, order: 0, prescription: { sets: 1, durationSeconds: 201, restSeconds: 45 } },
    ],
  })),
};

function file(): PlanFileDocument {
  return parsePlanFile(exportPlanFile(original, exerciseCatalog([custom])));
}

function prepare(document: PlanFileDocument, resolutions: PlanFileResolutions, local: CustomExercise[] = [], planId = 'new-plan') {
  const catalog = exerciseCatalog(local);
  return preparePlanFileImport(previewPlanFile(document, catalog), resolutions, { catalog, planId, now, createCustomExerciseId: () => `custom-${planId}` });
}

describe('单计划文件', () => {
  it('只分享训练编排和必要动作说明，重复导入各有身份并重置周期', () => {
    const text = exportPlanFile(original, exerciseCatalog([{ ...custom, archivedAt: now }]));
    for (const privateValue of [original.id, original.sessions[0]!.id, original.sessions[0]!.exercises[0]!.id, custom.id, custom.note, now, 'reminderEnabled', '我的处方备注']) {
      expect(text).not.toContain(privateValue);
    }
    const parsed = parsePlanFile(`\uFEFF${text}`);
    expect(parsed).toMatchObject({ format: 'kinetic-atlas-plan', version: 1, plan: { splitCount: 3 }, customExercises: [{ ref: 'custom:1', chineseName: custom.chineseName }] });
    expect(parsed.plan.sessions[0]!.exercises).toEqual([
      { ref: 'custom:1', prescription: { sets: 1, durationSeconds: 201, restSeconds: 45 } },
      { ref: 'builtin:0025', prescription: { sets: 2, repMin: 21, repMax: 201, restSeconds: 0 } },
    ]);
    expect(() => parseBackup(text)).toThrow();
    expect(() => parsePlanFile('{"app":"kinetic-atlas","backupVersion":1,"data":{}}')).toThrow('单计划文件');

    const first = prepare(parsed, { 'custom:1': { kind: 'create' } }, [], 'first-plan');
    if (first.status !== 'ready') throw new Error(first.message);
    const second = prepare(parsed, {}, first.customExercises, 'second-plan');
    if (second.status !== 'ready') throw new Error(second.message);
    expect(first.plan).toMatchObject({ cycleNumber: 1, currentSessionIndex: 0 });
    expect(first.plan).not.toHaveProperty('archivedAt');
    expect(first.plan.sessions[2]?.isDeload).toBe(true);
    expect(second.customExercises).toEqual([]);
    expect(second.plan.id).not.toBe(first.plan.id);
    expect(second.plan.sessions[0]!.id).not.toBe(first.plan.sessions[0]!.id);
    expect(second.plan.sessions[0]!.exercises[0]!.id).not.toBe(first.plan.sessions[0]!.exercises[0]!.id);
    expect(second.plan.sessions[0]!.exercises[0]!.exerciseId).toBe(first.plan.sessions[0]!.exercises[0]!.exerciseId);
  });

  it('拒绝未知版本、危险字段、重复键、过深或过大 JSON 和非法处方', () => {
    expect(parsePlanFile(exportPlanFile({ ...original, name: '力量 "A" · [恢复] {轮换}' }, exerciseCatalog([custom]))).plan.name)
      .toBe('力量 "A" · [恢复] {轮换}');
    const base = JSON.stringify(file());
    const change = (from: string, to: string) => base.replace(from, to);
    for (const [text, message] of [
      [change('"version":1', `"version":${PLAN_FILE_VERSION + 1}`), '版本'],
      [change('"version":1', '"version":1,"ver\\u0073ion":1'), '重复字段'],
      [change('"customExercises":', '"__proto__":{"isAdmin":true},"customExercises":'), '无法识别'],
      [change('"prescription":{"sets":1,', '"prescription":{"note":"隐藏的凭据","sets":1,'), '无法识别'],
      ['['.repeat(8) + ']'.repeat(8), '嵌套'],
      ['中'.repeat(Math.floor(PLAN_FILE_MAX_BYTES / 3) + 1), '256 KB'],
      [change('"splitCount":3', '"splitCount":2'), '分化'],
      [change('"sets":1', '"sets":1e309'), '整数'],
      [change('"sets":1', '"sets":21'), '组数'],
      [change('"sets":1', '"sets":"1"'), '整数'],
      [change('"repMin":21,"repMax":201', '"repMin":21,"repMax":20'), '次数'],
      [change('"restSeconds":0', '"restSeconds":-1'), '休息'],
      [change('"durationSeconds":201', '"durationSeconds":0'), '时长'],
      [change('"ref":"builtin:0025"', '"ref":"custom:1"'), '重复动作'],
    ] as const) expect(() => parsePlanFile(text), message).toThrow(message);

    const empty = file();
    empty.plan.sessions[0]!.exercises = [];
    expect(() => parsePlanFile(JSON.stringify(empty))).toThrow('1–64');
    const unused = file();
    unused.customExercises.push({ ...unused.customExercises[0]!, ref: 'custom:2' });
    expect(() => parsePlanFile(JSON.stringify(unused))).toThrow('未被计划使用');
  });

  it('普通文件仍为 v1，v2 以单元行号保留超级组顺序并映射两份新计划', () => {
    expect(file()).toMatchObject({ version: 1 });
    expect(file().plan.sessions[0]).not.toHaveProperty('supersets');
    const groups: NonNullable<TrainingPlan['sessions'][number]['supersets']> = [{
      exerciseIds: ['personal-row-0-a', 'personal-row-0-b'], restSeconds: 0,
    }];
    const plan = { ...original, sessions: original.sessions.map((unit, index) => index === 0 ? { ...unit, supersets: groups } : unit) };
    const exported = exportPlanFile(plan, exerciseCatalog([custom]));
    expect(exported).not.toContain('personal-row-0');
    expect(exported).not.toContain(custom.id);
    const parsed = parsePlanFile(exported);
    expect(parsed.version).toBe(2);
    expect(parsed.plan.sessions[0]?.supersets).toEqual([{ exerciseIndexes: [1, 0], roundRestSeconds: 0 }]);
    expect(parsed.plan.sessions[1]).not.toHaveProperty('supersets');
    const first = prepare(parsed, { 'custom:1': { kind: 'create' } }, [], 'first-v2-plan');
    if (first.status !== 'ready') throw new Error(first.message);
    const second = prepare(parsed, {}, first.customExercises, 'second-v2-plan');
    if (second.status !== 'ready') throw new Error(second.message);
    for (const result of [first.plan, second.plan]) {
      const unit = result.sessions[0]!;
      expect(unit.supersets).toEqual([{ exerciseIds: [unit.exercises[1]!.id, unit.exercises[0]!.id], restSeconds: 0 }]);
    }
    expect(first.plan.sessions[0]?.supersets).not.toEqual(second.plan.sessions[0]?.supersets);
  });

  it('v1 拒绝超级组字段，v2 拒绝本机行 ID、错误或交叉行号及非法轮休', () => {
    const v1 = file();
    const first = v1.plan.sessions[0]!;
    const exercises = [
      ...first.exercises, { ref: 'builtin:0026', prescription: { sets: 2, repMin: 8, repMax: 12 } },
      { ref: 'builtin:0027', prescription: { sets: 2, repMin: 8, repMax: 12 } },
    ];
    const grouped = (version: number, groups: unknown) => JSON.stringify({
      ...v1, version, plan: { ...v1.plan, sessions: [{ ...first, exercises, supersets: groups }, ...v1.plan.sessions.slice(1)] },
    });
    const group = { exerciseIndexes: [0, 1], roundRestSeconds: 45 };
    expect(() => parsePlanFile(grouped(1, [group]))).toThrow('训练单元含有无法识别');
    for (const groups of [
      [{ ...group, exerciseIndexes: ['personal-row-0-a', 0] }],
      [{ ...group, exerciseIndexes: [0, 4] }],
      [{ ...group, exerciseIndexes: [0, 0] }],
      [group, { ...group, exerciseIndexes: [1, 2] }],
      [{ ...group, roundRestSeconds: -1 }],
    ]) expect(() => parsePlanFile(grouped(2, groups))).toThrow('超级组');
  });

  it('缺失和同名不同定义只经明确处理，复验归档和映射后的同单元重复', () => {
    const missing = file();
    missing.plan.sessions[0]!.exercises[1]!.ref = 'builtin:9999';
    expect(previewPlanFile(missing).requirements).toContainEqual({ ref: 'builtin:9999', name: '未识别动作 9999', kind: 'missing', canCreate: false });
    expect(prepare(missing, { 'custom:1': { kind: 'create' } }).status).toBe('blocked');
    expect(prepare(missing, { 'custom:1': { kind: 'create' }, 'builtin:9999': { kind: 'use', exerciseId: '0025' } }).status).toBe('ready');

    const different = { ...custom, equipment: 'barbell' };
    const document = file();
    expect(prepare(document, {}, [different]).status).toBe('blocked');
    expect(prepare(document, { 'custom:1': { kind: 'create' } }, [different]).status).toBe('blocked');
    expect(prepare(document, { 'custom:1': { kind: 'use', exerciseId: different.id } }, [different]).status).toBe('ready');
    expect(prepare(document, { 'custom:1': { kind: 'use', exerciseId: '0025' } }).status).toBe('blocked');

    const preview = previewPlanFile(document, exerciseCatalog([custom]));
    const archived = exerciseCatalog([{ ...custom, archivedAt: now }]);
    expect(preparePlanFileImport(preview, {}, { catalog: archived, planId: 'new-plan', now, createCustomExerciseId: () => 'custom-other' }).status).toBe('blocked');
    expect(preparePlanFileImport(preview, { 'custom:1': { kind: 'use', exerciseId: custom.id } }, {
      catalog: exerciseCatalog([different]), planId: 'new-plan', now, createCustomExerciseId: () => 'custom-other',
    }).status).toBe('blocked');
  });
});
