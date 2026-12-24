import { describe, expect, it } from 'vitest';
import { exerciseById, getExerciseEnrichment, getExerciseSourceConflict, getExerciseTeaching } from '@/data';
import pack from '@/data/enrichment/teaching-packs/b34a.json';
import nextPack from '@/data/enrichment/teaching-packs/b34b.json';
import thirdPack from '@/data/enrichment/teaching-packs/b34c.json';
import fourthPack from '@/data/enrichment/teaching-packs/b34d.json';
import finalPack from '@/data/enrichment/teaching-packs/b34e.json';
import publishedPriority from '../docs/v2/teaching-priority.json';
import { auditTeachingPacks } from '../scripts/teaching-pack-audit';

describe('B34 教学复核包', () => {
  it('各包保持固定顺序和待审状态，累计 ID 唯一且公开提示对应资料冲突', () => {
    const packs = [pack, nextPack, thirdPack, fourthPack, finalPack];
    const actions = packs.flatMap((batch) => batch.entries.map(({ exerciseId }) => ({ id: exerciseId, pack: batch.pack })));
    expect(actions).toEqual(publishedPriority.entries.map(({ id, pack }) => ({ id, pack })));
    expect(new Set(actions.map(({ id }) => id)).size).toBe(100);
    for (const batch of packs) {
      expect(batch.status).toBe('pending');
      for (const { exerciseId, contentCheck } of batch.entries) {
        expect(Boolean(getExerciseSourceConflict(exerciseId))).toBe(contentCheck.publicConflict);
      }
    }
  });

  it('区分名称结论、草稿、缺项和暂缓关系', () => {
    expect(pack.entries.find(({ exerciseId }) => exerciseId === '2330')).toMatchObject({
      nameCheck: { assessment: 'conflict' },
      contentCheck: { publicConflict: true },
      fields: { steps: { status: 'missing', reason: expect.any(String) } },
    });
    expect(pack.entries.find(({ exerciseId }) => exerciseId === '0294')?.relations.progressions.items).toContainEqual(
      expect.objectContaining({ id: '0361', status: 'hold', origin: 'catalog' }),
    );
  });

  it('仅提供明确文图差异，不移除原始资料或启用新关系和提示草稿', () => {
    const pullDown = exerciseById.get('2330')!;
    const pushUp = exerciseById.get('0662')!;
    const wristCurl = exerciseById.get('1426')!;
    expect(getExerciseSourceConflict(pullDown.id)?.summary).toContain('坐姿压腿');
    expect(getExerciseTeaching(pullDown).steps.values).toEqual(pullDown.instructionSteps.zh);
    expect(getExerciseSourceConflict(pushUp.id)).toBeUndefined();
    expect(getExerciseTeaching(pushUp).coachingCues[0]?.source).toBe('exercise-specific');
    expect(pack.entries.find(({ exerciseId }) => exerciseId === wristCurl.id)?.relations.alternatives.items).toContainEqual(
      expect.objectContaining({ id: '0401', status: 'candidate', origin: 'new' }),
    );
    expect(getExerciseEnrichment(wristCurl).alternatives).toEqual([]);
    expect(getExerciseTeaching(wristCurl).coachingCues.every(({ source }) => source === 'generic')).toBe(true);
  });

  it('报告累计重复、证据定位失效和漏核现有关系', () => {
    const raw = new Map([['0585', { name: 'lever leg extension', instruction_steps: { en: ['Adjust the seat.'] } }]]);
    const result = auditTeachingPacks({
      packs: [{ name: 'B34a', data: { ...pack, entries: [pack.entries[0], pack.entries[0]] } }],
      priority: publishedPriority.entries,
      raw,
      catalog: new Map([['0585', { exerciseId: '0585', chineseName: '固定器械腿屈伸', confidence: 'curated', alternatives: ['3007', 'unrecorded'] }]]),
      conflicts: {},
      mediaExists: () => false,
    });
    expect(result.processedActions).toBe(1);
    expect(result.issues).toEqual(expect.arrayContaining([
      'B34a 动作数、ID 或顺序不同于固定清单。',
      'B34a/0585/exerciseId 累计动作重复。',
      'B34a/0585/contentCheck 找不到出处 media:gif_url。',
      'B34a/0585/alternatives 未核对全部现有关系。',
    ]));
  });

  it('区分完整草稿和名称、体位冲突', () => {
    const press = nextPack.entries.find(({ exerciseId }) => exerciseId === '0091')!;
    expect(Object.values(press.fields).map(({ status }) => status)).toEqual(Array(4).fill('pending'));
    expect(getExerciseEnrichment(exerciseById.get(press.exerciseId)!).regressions).toEqual([]);
    expect(nextPack.entries.find(({ exerciseId }) => exerciseId === '1328')?.nameCheck.assessment).toBe('conflict');
    expect(getExerciseSourceConflict('1328')?.summary).toContain('俯卧');
    expect(nextPack.entries.find(({ exerciseId }) => exerciseId === '0696')?.fields.steps.status).toBe('missing');
    expect(getExerciseTeaching(exerciseById.get('0696')!).steps.values[0]).toContain('平躺');
  });
});
