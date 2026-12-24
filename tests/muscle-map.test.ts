import { describe, expect, it } from 'vitest';
import { exerciseById, muscleTaxonomy } from '@/data';
import { figureHits, figureRegions } from '@/data/muscle-figure';
import { exerciseMuscleMap, muscleMapProjection, resolveMuscleId, visualMuscleRegions } from '@/services/muscle-map-service';

describe('人体训练区域映射', () => {
  it('24 个原有条目保留双语名称、别名、面向与独立的深链 ID', () => {
    expect(new Set(muscleTaxonomy.map(({ id }) => id)).size).toBe(24);
    for (const muscle of muscleTaxonomy) {
      expect(muscle.aliases.length).toBeGreaterThan(0);
      expect(resolveMuscleId(muscle.id)).toBe(muscle.id);
      expect(resolveMuscleId(muscle.zh)).toBe(muscle.id);
      expect(resolveMuscleId(muscle.en)).toBe(muscle.id);
      expect(muscleMapProjection(muscle.id)?.muscle.side).toBe(muscle.side);
    }
    expect(resolveMuscleId('chest')).toBe('pectoralis-major');
    expect(resolveMuscleId(' upper BACK ')).toBe('trapezius');
    expect(resolveMuscleId('calves')).toBe('gastrocnemius');
    expect(resolveMuscleId('upper legs')).toBeUndefined();
  });

  it('可点区域均投向同侧的合法肌群，并覆盖所有表层图形', () => {
    for (const side of ['front', 'back'] as const) {
      const ids = figureHits[side].map(({ id }) => id);
      expect(ids.length).toBe(new Set(ids).size);
      expect(ids.every((id) => muscleMapProjection(id)?.muscle.side === side)).toBe(true);
      expect([...visualMuscleRegions(ids, side)].sort()).toEqual(figureRegions[side].map(({ id }) => id).sort());
      expect(visualMuscleRegions(ids, side === 'front' ? 'back' : 'front').size).toBe(0);
    }
  });

  it('可见细分独立高亮，深层条目保持文字说明而不冒用表层轮廓', () => {
    expect(visualMuscleRegions(['pectoralis-major'], 'front')).toEqual(new Set(['upper-chest', 'mid-chest', 'lower-chest']));
    expect(visualMuscleRegions(['upper-chest', 'side-deltoid'], 'front')).toEqual(new Set(['upper-chest', 'side-deltoid']));
    expect(visualMuscleRegions(['glute-med'], 'back')).toEqual(new Set(['glute-med']));
    expect(visualMuscleRegions(['soleus', 'rhomboids'], 'back').size).toBe(0);
    expect(visualMuscleRegions(['transverse-abdominis'], 'front').size).toBe(0);
  });

  it('动作教学按实际主目标决定面向，优先使用资料明示的精确肌束', () => {
    const calfRaise = exerciseById.get('0999')!;
    const detailedCalfRaise = exerciseById.get('1372')!;
    const bench = exerciseById.get('0025')!;

    expect(exerciseMuscleMap(calfRaise)).toMatchObject({ side: 'back', primary: ['gastrocnemius'] });
    expect(exerciseMuscleMap(detailedCalfRaise)).toMatchObject({ side: 'back', primary: ['gastrocnemius', 'soleus'] });
    expect(exerciseMuscleMap(bench)).toMatchObject({ side: 'front', primary: ['mid-chest'] });
  });
});
