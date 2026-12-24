import { describe, expect, it } from 'vitest';
import rawExercises from '@/../dataset/data/exercises.json';
import audit from '@/data/normalized/dataset-audit.json';
import { exerciseById, exercises, getExerciseTeaching } from '@/data';
import { normalizeRawRecord } from '@/services/normalization-service';
import type { ExerciseEnrichmentPatch } from '@/types/exercise';

describe('原始数据标准化', () => {
  it('使用真实数据数量和字段，而不是 README 硬编码', () => {
    expect(exercises).toHaveLength(rawExercises.length);
    expect(audit.recordCount).toBe(rawExercises.length);
    expect(audit.missingImages).toBe(0);
    expect(audit.missingGifs).toBe(0);
  });

  it('保留真实样本的中文步骤、媒体路径和署名', () => {
    const raw = rawExercises[0]!;
    const normalized = exercises[0]!;
    expect(normalized.id).toBe(raw.id);
    expect(normalized.instructionSteps.zh).toEqual(raw.instruction_steps.zh);
    expect(normalized.imagePath).toBe(raw.image);
    expect(normalized.gifPath).toBe(raw.gif_url);
    expect(normalized.attribution).toContain('Gym visual');
  });

  it('字段缺失时提供安全默认值且不抛错', () => {
    const normalized = normalizeRawRecord({ id: 'missing-case', instructions: { en: 'Move slowly.' } });
    expect(normalized.name).toBe('Exercise missing-case');
    expect(normalized.bodyPart).toBe('unknown');
    expect(normalized.instructions.zh).toBe('Move slowly.');
    expect(normalized.secondaryMuscles).toEqual([]);
    expect(normalized.confidence).toBe('unverified');
  });
});

describe('动作教学的字段来源', () => {
  it('专项卧推保留原始步骤及动作专属的提示、错误和进退阶', () => {
    const exercise = exerciseById.get('0025')!;
    const teaching = getExerciseTeaching(exercise);
    expect(teaching.nameSource).toBe('naming-catalog');
    expect(teaching.steps).toEqual({ source: 'original', language: 'zh', values: rawExercises.find(({ id }) => id === exercise.id)!.instruction_steps.zh });
    expect(teaching.coachingCues[0]).toEqual({ value: '肩胛骨向后下方收紧并稳定在凳面', source: 'exercise-specific' });
    expect(teaching.commonMistakes[0]).toMatchObject({ value: { mistake: '肩膀向耳朵耸起' }, source: 'exercise-specific' });
    expect(teaching.breathing?.source).toBe('exercise-specific');
    expect(teaching.tempo?.source).toBe('exercise-specific');
    expect(teaching.regressions).toContain('0289');
    expect(teaching.progressions).toContain('0047');
  });

  it('仅有中文名称的真实记录不提升提示来源，专项记录的空进阶不补齐', () => {
    const sitUp = getExerciseTeaching(exerciseById.get('0001')!);
    expect(sitUp.nameSource).toBe('naming-catalog');
    expect(sitUp.steps.source).toBe('original');
    expect(sitUp.coachingCues.map(({ source }) => source)).toEqual(['generic', 'generic', 'generic']);
    expect(sitUp.commonMistakes[0]?.source).toBe('generic');
    expect(sitUp.breathing?.source).toBe('generic');
    expect(sitUp.regressions).toEqual([]);
    expect(sitUp.progressions).toEqual([]);

    const legExtension = getExerciseTeaching(exerciseById.get('0585')!);
    expect(legExtension.coachingCues[0]?.source).toBe('exercise-specific');
    expect(legExtension.regressions).toEqual(['3007']);
    expect(legExtension.progressions).toEqual([]);
  });

  it('原始 patch 中复制的通用文本仍标通用，明确留空的字段不补提示', () => {
    const exercise = normalizeRawRecord({ id: 'source-fixture', name: 'Fixture', instruction_steps: { en: ['Start at the top.'] } });
    const patch: ExerciseEnrichmentPatch = {
      exerciseId: exercise.id,
      chineseName: exercise.chineseName,
      confidence: 'curated',
      coachingCues: ['保持躯干稳定， 使用可控重量。', '让肘关节对齐滚筒轴'],
      commonMistakes: [{
        mistake: '重量超过当前控制能力。',
        reason: '容易出现惯性和关节位置偏移，降低目标肌群的有效参与。',
        correction: '降低重量或选择更稳定的版本，确保每次重复的轨迹一致。',
      }],
      breathing: '保持顺畅呼吸：通常在发力阶段呼气，在回程阶段吸气。',
      tempoSuggestion: '',
      cautions: [],
    };
    const teaching = getExerciseTeaching(exercise, patch);
    expect(teaching.steps).toEqual({ source: 'original', language: 'en', values: ['Start at the top.'] });
    expect(teaching.coachingCues.map(({ source }) => source)).toEqual(['generic', 'exercise-specific']);
    expect(teaching.commonMistakes[0]?.source).toBe('generic');
    expect(teaching.breathing?.source).toBe('generic');
    expect(teaching.tempo).toBeUndefined();
    expect(teaching.cautions).toEqual([]);
    const empty = getExerciseTeaching(exercise, { ...patch, coachingCues: [], commonMistakes: [], breathing: ' ' });
    expect(empty).toMatchObject({ coachingCues: [], commonMistakes: [] });
    expect(empty.breathing).toBeUndefined();
  });

  it('按字段审计真实库的专项、通用和缺失覆盖', () => {
    const entries = exercises.map((exercise) => getExerciseTeaching(exercise));
    const fields = ['coachingCues', 'commonMistakes', 'breathing', 'tempo', 'cautions'] as const;
    const rows = fields.map((field) => {
      const values = entries.map((entry) => {
        const item = entry[field];
        return Array.isArray(item) ? item : item ? [item] : [];
      });
      return {
        field,
        专项: values.filter((items) => items.some(({ source }) => source === 'exercise-specific')).length,
        通用: values.filter((items) => items.some(({ source }) => source === 'generic')).length,
        缺失: values.filter((items) => !items.length).length,
      };
    });
    const relationshipRows = (['regressions', 'progressions'] as const).map((field) => ({
      field,
      专项: entries.filter((entry) => entry[field].length > 0).length,
      通用: 0,
      缺失: entries.filter((entry) => !entry[field].length).length,
    }));
    const names = entries.filter(({ nameSource }) => nameSource === 'naming-catalog').length;
    const steps = entries.filter((entry) => entry.steps.source === 'original' && entry.steps.values.length).length;
    console.table([
      { field: 'name', 中文命名库: names, 缺失: entries.length - names },
      { field: 'steps', 原始数据: steps, 缺失: entries.length - steps },
      ...rows,
      ...relationshipRows,
    ]);
    expect([names, steps]).toEqual([rawExercises.length, rawExercises.length]);
    expect(rows).toEqual([
      { field: 'coachingCues', 专项: 18, 通用: 1306, 缺失: 0 },
      { field: 'commonMistakes', 专项: 18, 通用: 1306, 缺失: 0 },
      { field: 'breathing', 专项: 18, 通用: 1306, 缺失: 0 },
      { field: 'tempo', 专项: 6, 通用: 0, 缺失: 1318 },
      { field: 'cautions', 专项: 18, 通用: 1306, 缺失: 0 },
    ]);
    expect(relationshipRows).toEqual([
      { field: 'regressions', 专项: 15, 通用: 0, 缺失: 1309 },
      { field: 'progressions', 专项: 16, 通用: 0, 缺失: 1308 },
    ]);
  });
});
