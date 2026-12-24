import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';
import { appearanceThemes } from '@/theme/appearance';

const startupAppearance = `
  :root { color-scheme: light; background: ${appearanceThemes.light.colors.page}; }
  @media (prefers-color-scheme: dark) {
    :root { color-scheme: dark; background: ${appearanceThemes.dark.colors.page}; }
  }
  body { margin: 0; }
`;

// Expo 会先监听 popstate。页面头部同步转发原事件，让正在编辑的页面能拦截后退。
const historyPopBridge = `
window.addEventListener('popstate', function (event) {
  window.dispatchEvent(new CustomEvent('kinetic:history-pop', { detail: event }));
});
`;

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <meta name="theme-color" content={appearanceThemes.light.colors.page} />
        <style>{startupAppearance}</style>
        <script dangerouslySetInnerHTML={{ __html: historyPopBridge }} />
        <ScrollViewStyleReset />
      </head>
      <body>{children}</body>
    </html>
  );
}
