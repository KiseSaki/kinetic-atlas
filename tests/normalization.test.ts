import { describe, expect, it } from 'vitest';
import rawExercises from '@/../dataset/data/exercises.json';
import audit from '@/data/normalized/dataset-audit.json';
import { exercises } from '@/data';
import { normalizeRawRecord } from '@/services/normalization-service';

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
