import { PILL_PAGES, type PillPage } from './pill-geometry';

interface TabRoute {
  key: string;
  name: string;
  params?: object | undefined;
}

interface TabSnapshot {
  key: string;
  index: number;
  routes: readonly TabRoute[];
  history?: readonly unknown[] | undefined;
}

type TabAction =
  | { type: 'GO_BACK'; target: string }
  | { type: 'NAVIGATE'; target: string; payload: { name: string; params: object | undefined } };

export function pillPageForRoute(name: string | undefined): PillPage {
  if (name === 'muscles') return 'library';
  return PILL_PAGES.find((page) => page === name) ?? 'index';
}

export function pressPillTab(
  readState: () => TabSnapshot,
  page: PillPage,
  canPress: (key: string) => boolean,
  dispatch: (action: TabAction) => void,
): PillPage {
  const state = readState();
  const current = state.routes[state.index];
  const target = state.routes.find((route) => route.name === page);
  // 重按也发出 tabPress，当前页的滚动控件自行处理回顶。
  if (target && canPress(target.key) && target.key !== current?.key) {
    const previous = state.history?.at(-2);
    const canReturnToLibrary = current?.name === 'muscles' && page === 'library'
      && typeof previous === 'object' && previous !== null
      && 'type' in previous && previous.type === 'route' && 'key' in previous && previous.key === target.key;
    if (canReturnToLibrary) {
      dispatch({ type: 'GO_BACK', target: state.key });
    } else {
      dispatch({ type: 'NAVIGATE', target: state.key, payload: { name: target.name, params: target.params } });
    }
  }
  // 事件或导航器可能拦截请求，镜片以派发后的实际路由为准。
  const settled = readState();
  return pillPageForRoute(settled.routes[settled.index]?.name);
}
