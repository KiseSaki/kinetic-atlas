import { describe, expect, it } from 'vitest';
import { formatSessionLabel } from '@/utils/training-labels';

describe('训练单元标签', () => {
  it('默认训练单元名称不重复显示序号', () => {
    expect(formatSessionLabel(1, '第 2 练')).toBe('第 2 练');
    expect(formatSessionLabel(1, '第2练')).toBe('第 2 练');
  });

  it('自定义名称保留在序号后', () => {
    expect(formatSessionLabel(1, '上肢推')).toBe('第 2 练 · 上肢推');
  });
});
