import { describe, expect, it, vi } from 'vitest';
import { floatingTabBarHeight, focusClearanceDelta, screenBottomPadding } from '@/components/screen-layout';
import { pillRailHeight } from '@/components/navigation/pill-geometry';
import { pillPageForRoute, pressPillTab } from '@/components/navigation/pill-tab-routing';

const routes = [
  { key: 'home-key', name: 'index' },
  { key: 'library-key', name: 'library', params: { q: '卧推', equipment: 'barbell' } },
  { key: 'muscles-key', name: 'muscles' },
  { key: 'diary-key', name: 'diary', params: { date: '2026-12-17' } },
  { key: 'training-key', name: 'training' },
  { key: 'profile-key', name: 'profile' },
] as const;

function tabs(index: number, history: string[] = []) {
  return { key: 'tab-stack', routes, index, history: history.map((key) => ({ key, type: 'route' })) };
}

describe('悬浮底栏的路由事件', () => {
  it('肌群深链借用动作库的高亮，仍保留实际路由', () => {
    expect(pillPageForRoute('muscles')).toBe('library');
    expect(pillPageForRoute('diary')).toBe('diary');
    expect(pillPageForRoute('training')).toBe('training');
  });

  it('被拦截及重按当前页都发事件，不派发路由动作', () => {
    const emit = vi.fn((_target: string) => false);
    const dispatch = vi.fn();
    expect(pressPillTab(() => tabs(0), 'diary', emit, dispatch)).toBe('index');
    expect(emit).toHaveBeenCalledWith('diary-key');
    expect(dispatch).not.toHaveBeenCalled();

    emit.mockReturnValue(true);
    expect(pressPillTab(() => tabs(0), 'index', emit, dispatch)).toBe('index');
    expect(emit).toHaveBeenCalledWith('home-key');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('日历点击保留日期参数，并返回实际导航到的页签', () => {
    let state = tabs(0);
    const dispatch = vi.fn(() => { state = tabs(3); });
    expect(pressPillTab(() => state, 'diary', () => true, dispatch)).toBe('diary');
    expect(dispatch.mock.calls).toEqual([[
      { type: 'NAVIGATE', target: 'tab-stack', payload: { name: 'diary', params: routes[3].params } },
    ]]);
  });

  it('导航器未切换时返回实际停留的页签', () => {
    const dispatch = vi.fn();
    expect(pressPillTab(() => tabs(4), 'diary', () => true, dispatch)).toBe('training');
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it('通过图谱进入详情返回后，点击动作库退回有原参数的上一页', () => {
    const emit = vi.fn((_target: string) => true);
    const dispatch = vi.fn();
    pressPillTab(() => tabs(2, ['home-key', 'library-key', 'muscles-key']), 'library', emit, dispatch);
    expect(emit).toHaveBeenCalledWith('library-key');
    expect(dispatch.mock.calls).toEqual([[{ type: 'GO_BACK', target: 'tab-stack' }]]);
  });

  it('从独立图谱深链选动作库时沿用当前路由已有参数', () => {
    const dispatch = vi.fn();
    pressPillTab(() => tabs(2, ['muscles-key']), 'library', () => true, dispatch);
    expect(dispatch.mock.calls).toEqual([[
      { type: 'NAVIGATE', target: 'tab-stack', payload: { name: 'library', params: routes[1].params } },
    ]]);
  });

  it.each([undefined, [null, { type: 'route', key: 'muscles-key' }], [{ type: 'route' }, { type: 'route', key: 'muscles-key' }]].map(
    (history) => ({ history }),
  ))('图谱历史缺失或无有效上一页时正常导航到动作库', ({ history }) => {
    const dispatch = vi.fn();
    pressPillTab(() => ({ ...tabs(2), history }), 'library', () => true, dispatch);
    expect(dispatch.mock.calls).toEqual([[
      { type: 'NAVIGATE', target: 'tab-stack', payload: { name: 'library', params: routes[1].params } },
    ]]);
  });
});

describe('内容底部空间', () => {
  it('键盘焦点在底栏后时揭示整个控件，过高控件优先露出开头', () => {
    expect(focusClearanceDelta({ top: 430, bottom: 478 }, 0, 484)).toBe(0);
    expect(focusClearanceDelta({ top: 466, bottom: 514 }, 0, 484)).toBe(30);
    expect(focusClearanceDelta({ top: 104, bottom: 650 }, 40, 484)).toBe(64);
    expect(focusClearanceDelta({ top: 104, bottom: 650 }, 120, 80)).toBe(0);
  });

  it.each([
    { fontScale: 1, bottomInset: 0, railHeight: 54, overlayHeight: 76 },
    { fontScale: 1, bottomInset: 34, railHeight: 54, overlayHeight: 110 },
    { fontScale: 2, bottomInset: 80, railHeight: 64, overlayHeight: 166 },
  ])('字号 $fontScale、底部安全区 $bottomInset 时栏位和滚动留白同步上移', ({ fontScale, bottomInset, railHeight, overlayHeight }) => {
    expect(pillRailHeight(fontScale)).toBe(railHeight);
    const floating = floatingTabBarHeight(railHeight, bottomInset);
    expect(floating).toBe(overlayHeight);
    expect(screenBottomPadding(floating) - floating).toBe(16);
  });

  it('比较条叠加在浮栏上，零占位时只保留常规末项余量和比较条', () => {
    const compareOverlay = 58 + 14;
    const floating = floatingTabBarHeight(pillRailHeight(1), 34);
    expect(screenBottomPadding(floating + compareOverlay)).toBe(198);
    expect(screenBottomPadding(compareOverlay)).toBe(88);
    expect(screenBottomPadding()).toBe(16);
  });
});
