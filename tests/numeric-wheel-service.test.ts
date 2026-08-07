import { describe, expect, it } from 'vitest';
import {
  clampValue,
  formatValue,
  generateScaleRange,
  getScale,
  indexToValue,
  scaleToValue,
  snapToStep,
  stepValue,
  valueToIndex,
  valueToScale,
} from '@/services/numeric-wheel-service';

describe('getScale', () => {
  it('整数步长返回 1', () => {
    expect(getScale(1)).toBe(1);
    expect(getScale(5)).toBe(1);
  });

  it('0.1 步长返回 10', () => {
    expect(getScale(0.1)).toBe(10);
  });

  it('0.5 步长返回 10', () => {
    expect(getScale(0.5)).toBe(10);
  });

  it('0.01 步长返回 100', () => {
    expect(getScale(0.01)).toBe(100);
  });

  it('零或负步长返回 1', () => {
    expect(getScale(0)).toBe(1);
    expect(getScale(-1)).toBe(1);
  });
});

describe('valueToScale / scaleToValue', () => {
  it('整数刻度转换正确', () => {
    const scale = 1;
    expect(valueToScale(25, scale)).toBe(25);
    expect(scaleToValue(25, scale)).toBe(25);
  });

  it('0.1 刻度转换正确', () => {
    const scale = 10;
    expect(valueToScale(70.1, scale)).toBe(701);
    expect(scaleToValue(701, scale)).toBe(70.1);
  });

  it('0.1 刻度无浮点尾差', () => {
    const scale = 10;
    for (let i = 200; i <= 3000; i++) {
      const value = scaleToValue(i, scale);
      const back = valueToScale(value, scale);
      expect(back).toBe(i);
    }
  });
});

describe('clampValue', () => {
  it('值在范围内不变', () => {
    expect(clampValue(50, 10, 100)).toBe(50);
  });

  it('低于最小值钳制到最小值', () => {
    expect(clampValue(5, 10, 100)).toBe(10);
  });

  it('高于最大值钳制到最大值', () => {
    expect(clampValue(150, 10, 100)).toBe(100);
  });

  it('等于边界值不变', () => {
    expect(clampValue(10, 10, 100)).toBe(10);
    expect(clampValue(100, 10, 100)).toBe(100);
  });
});

describe('snapToStep', () => {
  it('整数步长吸附到最近值', () => {
    const scale = 1;
    expect(snapToStep(25, 10, 100, 1, scale)).toBe(25);
    expect(snapToStep(25.4, 10, 100, 1, scale)).toBe(25);
    expect(snapToStep(25.6, 10, 100, 1, scale)).toBe(26);
  });

  it('步长 5 吸附到最近 5 的倍数', () => {
    const scale = 1;
    expect(snapToStep(17, 15, 120, 5, scale)).toBe(15);
    expect(snapToStep(18, 15, 120, 5, scale)).toBe(20);
    expect(snapToStep(22, 15, 120, 5, scale)).toBe(20);
    expect(snapToStep(23, 15, 120, 5, scale)).toBe(25);
  });

  it('0.1 步长吸附无浮点尾差', () => {
    const scale = 10;
    expect(snapToStep(70.15, 20, 300, 0.1, scale)).toBe(70.2);
    expect(snapToStep(70.14, 20, 300, 0.1, scale)).toBe(70.1);
    expect(snapToStep(70.1, 20, 300, 0.1, scale)).toBe(70.1);
  });

  it('低于最小值吸附到最小值', () => {
    const scale = 1;
    expect(snapToStep(5, 10, 100, 1, scale)).toBe(10);
  });

  it('高于最大值吸附到最大值', () => {
    const scale = 1;
    expect(snapToStep(105, 10, 100, 1, scale)).toBe(100);
  });

  it('非对齐初始值吸附到最近合法值', () => {
    const scale = 1;
    expect(snapToStep(18, 15, 120, 5, scale)).toBe(20);
  });

  it('步长不能整除最大值时也不会超过最大边界', () => {
    const scale = 10;
    expect(snapToStep(1, 0, 1, 0.3, scale)).toBe(1);
  });
});

describe('stepValue', () => {
  it('整数步长递增', () => {
    expect(stepValue(25, 1, 10, 100, 1, 1)).toBe(26);
    expect(stepValue(25, -1, 10, 100, 1, 1)).toBe(24);
  });

  it('步长 5 递增', () => {
    expect(stepValue(20, 1, 15, 120, 5, 1)).toBe(25);
    expect(stepValue(20, -1, 15, 120, 5, 1)).toBe(15);
  });

  it('0.1 步长递增无浮点尾差', () => {
    const result = stepValue(70.1, 1, 20, 300, 0.1, 10);
    expect(result).toBe(70.2);
    expect(result.toFixed(1)).toBe('70.2');
  });

  it('到达最小值不再递减', () => {
    expect(stepValue(10, -1, 10, 100, 1, 1)).toBe(10);
  });

  it('到达最大值不再递增', () => {
    expect(stepValue(100, 1, 10, 100, 1, 1)).toBe(100);
  });

  it('非对齐当前值先吸附再步进', () => {
    expect(stepValue(18, 1, 15, 120, 5, 1)).toBe(25);
    expect(stepValue(18, -1, 15, 120, 5, 1)).toBe(15);
  });
});

describe('formatValue', () => {
  it('整数刻度不显示小数', () => {
    expect(formatValue(25, 1)).toBe('25');
    expect(formatValue(175, 1)).toBe('175');
  });

  it('0.1 刻度显示一位小数', () => {
    expect(formatValue(70.1, 10)).toBe('70.1');
    expect(formatValue(70, 10)).toBe('70.0');
  });

  it('0.01 刻度显示两位小数', () => {
    expect(formatValue(70.12, 100)).toBe('70.12');
  });
});

describe('generateScaleRange', () => {
  it('生成整数范围', () => {
    const range = generateScaleRange(10, 15, 1, 1);
    expect(range).toEqual([10, 11, 12, 13, 14, 15]);
  });

  it('步长 5 生成正确间隔', () => {
    const range = generateScaleRange(15, 30, 5, 1);
    expect(range).toEqual([15, 20, 25, 30]);
  });

  it('0.1 步长生成整数刻度', () => {
    const range = generateScaleRange(70, 70.3, 0.1, 10);
    expect(range).toEqual([700, 701, 702, 703]);
  });

  it('最小值等于最大值时返回单元素数组', () => {
    const range = generateScaleRange(50, 50, 1, 1);
    expect(range).toEqual([50]);
  });
});

describe('indexToValue', () => {
  it('索引转换为实际值', () => {
    const range = generateScaleRange(10, 15, 1, 1);
    expect(indexToValue(0, range, 1)).toBe(10);
    expect(indexToValue(5, range, 1)).toBe(15);
  });

  it('0.1 步长索引转换无浮点尾差', () => {
    const range = generateScaleRange(70, 70.3, 0.1, 10);
    expect(indexToValue(0, range, 10)).toBe(70);
    expect(indexToValue(1, range, 10)).toBe(70.1);
    expect(indexToValue(3, range, 10)).toBe(70.3);
  });

  it('越界索引返回首项', () => {
    const range = generateScaleRange(10, 15, 1, 1);
    expect(indexToValue(-1, range, 1)).toBe(10);
    expect(indexToValue(999, range, 1)).toBe(10);
  });
});

describe('valueToIndex', () => {
  it('精确值返回对应索引', () => {
    const range = generateScaleRange(10, 15, 1, 1);
    expect(valueToIndex(10, range, 1, 10)).toBe(0);
    expect(valueToIndex(15, range, 1, 10)).toBe(5);
  });

  it('未设置值返回初始值索引', () => {
    const range = generateScaleRange(10, 100, 1, 1);
    expect(valueToIndex(undefined, range, 1, 25)).toBe(15);
  });

  it('非精确值返回最近索引', () => {
    const range = generateScaleRange(10, 15, 1, 1);
    expect(valueToIndex(12.4, range, 1, 10)).toBe(2);
    expect(valueToIndex(12.6, range, 1, 10)).toBe(3);
  });

  it('0.1 步长精确匹配', () => {
    const range = generateScaleRange(70, 71, 0.1, 10);
    expect(valueToIndex(70.1, range, 10, 70)).toBe(1);
    expect(valueToIndex(70.5, range, 10, 70)).toBe(5);
  });

  it('初始值不在范围内时返回 0', () => {
    const range = generateScaleRange(10, 15, 1, 1);
    expect(valueToIndex(undefined, range, 1, 999)).toBe(0);
  });
});
