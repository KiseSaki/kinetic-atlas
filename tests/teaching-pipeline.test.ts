import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exercises, getExerciseSourceConflict } from '@/data';
import { normalizeRawRecord } from '@/services/normalization-service';
import type { ExerciseEnrichmentPatch } from '@/types/exercise';
import { buildTeachingPriority } from '../scripts/teaching-priority';
import { buildTeachingQuality, teachingValueDigest } from '../scripts/teaching-quality';
import publishedPriority from '../docs/v2/teaching-priority.json';
import activePriorityIds from '../docs/v2.1/teaching-priority-ids.json';

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value), 'utf8');

describe('教学数据流水线', () => {
  it('同一原始库生成和导入两次，保持人工修订并列出新增和非活动条目', ({ onTestFinished }) => {
    const tempRoot = realpathSync(tmpdir());
    const workspace = mkdtempSync(path.join(tempRoot, 'kinetic-teaching-'));
    onTestFinished(() => {
      const resolved = realpathSync(workspace);
      if (resolved !== workspace || path.dirname(resolved) !== tempRoot || !path.basename(resolved).startsWith('kinetic-teaching-')) {
        throw new Error('夹具目录不在指定的临时位置。');
      }
      rmSync(resolved, { recursive: true });
    });

    const dataset = path.join(workspace, 'dataset');
    const catalog = path.join(workspace, 'catalog.json');
    const first = path.join(workspace, 'first');
    const second = path.join(workspace, 'second');
    const firstCatalog = path.join(first, 'catalog.json');
    const secondCatalog = path.join(second, 'catalog.json');
    for (const directory of ['data', 'images', 'videos']) mkdirSync(path.join(dataset, directory), { recursive: true });

    const edited = {
      exerciseId: '0100', chineseName: '本地校正卧推名称', confidence: 'curated',
      coachingCues: ['本地已存的专项提示'], cautions: [], regressions: ['0101'],
    };
    const inactive = { exerciseId: '0102', chineseName: '仍需保留的历史修订', confidence: 'unverified' };
    const raw = {
      id: '0100', name: 'dumbbell bench press', equipment: 'dumbbell', category: 'chest', target: 'pectorals',
      instructions: { en: 'Lower the dumbbells.', zh: '下放哑铃。' },
      instruction_steps: { en: ['Lower the dumbbells.'], zh: ['下放哑铃。'] },
      image: 'images/fixture.jpg', gif_url: 'videos/fixture.gif', attribution: '本地测试署名',
    };
    writeJson(catalog, [edited, inactive]);
    writeJson(path.join(dataset, 'data/exercises.json'), [raw, { ...raw, id: '0101', name: 'push-up', equipment: 'body weight' }]);
    writeJson(path.join(dataset, 'data/exercises.schema.json'), { type: 'array' });
    writeFileSync(path.join(dataset, raw.image), '');
    writeFileSync(path.join(dataset, raw.gif_url), '');

    const run = (script: string, args: string[]) => execFileSync(process.execPath, [script, '--dataset-dir', dataset, ...args], { encoding: 'utf8' });
    expect(JSON.parse(run('scripts/generate-chinese-enrichment.mjs', ['--enrichment', catalog, '--output', firstCatalog]))).toMatchObject({
      addedIds: ['0101'], inactiveIds: ['0102'],
    });
    expect(JSON.parse(run('scripts/generate-chinese-enrichment.mjs', ['--enrichment', firstCatalog, '--output', secondCatalog]))).toMatchObject({
      addedIds: [], inactiveIds: ['0102'],
    });
    expect(readFileSync(firstCatalog)).toEqual(readFileSync(secondCatalog));
    expect(readJson(secondCatalog)).toEqual([
      edited, expect.objectContaining({ exerciseId: '0101', confidence: 'rule-derived', nameOrigin: 'rule-derived' }), inactive,
    ]);
    run('scripts/import-dataset.mjs', ['--enrichment', firstCatalog, '--output-dir', first]);
    run('scripts/import-dataset.mjs', ['--enrichment', secondCatalog, '--output-dir', second]);
    for (const file of ['exercises.normalized.json', 'dataset-audit.json']) {
      expect(readFileSync(path.join(first, file))).toEqual(readFileSync(path.join(second, file)));
    }
    expect(readJson(path.join(second, 'exercises.normalized.json'))).toEqual([
      expect.objectContaining({
        id: '0100', name: raw.name, chineseName: edited.chineseName, instructionSteps: raw.instruction_steps,
        attribution: raw.attribution, imagePath: raw.image, gifPath: raw.gif_url,
      }),
      expect.objectContaining({ id: '0101', confidence: 'rule-derived' }),
    ]);
  });

  it('审计生效关系、备用表、通用重复和字段复核的可核对证据', () => {
    const a = normalizeRawRecord({ id: 'fixture-a', name: 'Fixture A', instruction_steps: { en: ['Test A'] } });
    const b = normalizeRawRecord({ id: 'fixture-b', name: 'Fixture B', instruction_steps: { en: ['Test B'] } });
    const catalog: ExerciseEnrichmentPatch[] = [
      { exerciseId: a.id, chineseName: a.chineseName, confidence: 'curated', progressions: [b.id, b.id], alternatives: [a.id, 'missing'] },
      { exerciseId: b.id, chineseName: b.chineseName, confidence: 'curated', progressions: [a.id] },
    ];
    const review = { status: 'confirmed' as const, source: { reference: '本地测试夹具', locator: 'fixture-a/name' }, reviewer: '测试夹具', reviewedOn: '2026-12-18' };
    const report = buildTeachingQuality({
      exercises: [a, b], catalog, inactiveRelations: { [a.id]: { regressions: [b.id] } },
      ledger: {
        version: 1,
        drafts: [{ exerciseId: b.id, field: 'coachingCues', value: ['草稿内容'], status: 'pending', origin: '测试夹具' }],
        reviews: [
          { ...review, exerciseId: a.id, field: 'chineseName', valueSha256: teachingValueDigest(a.chineseName) },
          { ...review, exerciseId: b.id, field: 'steps', valueSha256: teachingValueDigest('旧内容') },
        ],
      },
    });
    expect(report.activeRelations.invalid.map(({ reason }) => reason)).toEqual(['duplicate', 'self', 'unknown-id']);
    expect(report.activeRelations.cycles).toEqual([[a.id, b.id, a.id]]);
    expect(report.inactiveRelations.differences).toContainEqual({ exerciseId: a.id, field: 'regressions', active: [], inactive: [b.id] });
    expect(report.repeatedFields).toContainEqual({ field: 'coachingCues', sources: ['generic'], count: 2, exerciseIds: [a.id, b.id] });
    expect(report.fieldCoverage.find(({ field }) => field === 'coachingCues')?.coverage.generic).toBe(2);
    expect(report.review).toMatchObject({ confirmedFields: 1, exercisesWithConfirmedField: 1, fullyConfirmedExercises: 0 });
    expect(report.review.issues).toMatchObject([{ exerciseId: b.id, field: 'steps' }]);
  });

  it('真实库百项顺序可重放，优先层包含已知基础动作，且覆盖可用模板槽', () => {
    const priority = buildTeachingPriority(exercises);
    const ids = priority.entries.map(({ id }) => id);
    // 历史人工分包顺序由 teaching-pack 校验。当前排序随推荐资格变化，另存精确基线。
    expect(ids).toEqual(activePriorityIds);
    const existing = (entries: { id: string; phase: string }[]) =>
      entries.filter(({ phase }) => phase === 'existing-teaching').map(({ id }) => id).sort();
    expect(existing(priority.entries)).toEqual(existing(publishedPriority.entries));
    expect(priority.entries.filter(({ id, firstChoiceCount }) => firstChoiceCount > 0 && getExerciseSourceConflict(id))).toEqual([]);
    expect(new Set(ids).size).toBe(100);
    expect(ids.slice(0, 20)).toEqual(expect.arrayContaining(['0662', '0043', '0334', '0652', '0405', '0025']));
    expect(priority.reachableSlots).toBeGreaterThan(0);
    expect(priority.uncoveredReachableSlots).toEqual([]);
    expect(priority.entries.filter(({ phase }) => phase === 'existing-teaching')).toHaveLength(18);
    expect(priority.entries.filter(({ firstChoiceCount }) => firstChoiceCount > 0).length).toBeGreaterThan(20);
  });
});
