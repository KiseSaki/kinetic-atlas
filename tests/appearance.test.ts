import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appearanceThemes, resolveTheme, type AppearanceColors } from '@/theme/appearance';
import { appearanceTokens } from '@/theme/tokens';
import appConfig from '../app.json';

function linearChannel(hex: string): number {
  const value = Number.parseInt(hex, 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * linearChannel(hex.slice(1, 3))
    + 0.7152 * linearChannel(hex.slice(3, 5))
    + 0.0722 * linearChannel(hex.slice(5, 7));
}

function contrast(foreground: string, background: string): number {
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

type ColorRole = keyof AppearanceColors;

describe('外观解析', () => {
  const splashImage = './assets/splash-icon.png';

  it.each([
    ['system', 'light', 'light'],
    ['system', 'dark', 'dark'],
    ['system', null, 'light'],
    ['system', undefined, 'light'],
    ['system', 'unknown', 'light'],
    ['light', 'dark', 'light'],
    ['dark', 'light', 'dark'],
    ['dark', undefined, 'dark'],
  ] as const)('选择 %s，系统为 %s 时使用 %s', (mode, systemScheme, expected) => {
    expect(resolveTheme(mode, systemScheme)).toBe(appearanceThemes[expected]);
  });

  it('两套主题都有相同的颜色角色', () => {
    expect(Object.keys(appearanceThemes.light.colors).sort())
      .toEqual(Object.keys(appearanceThemes.dark.colors).sort());
    expect(luminance(appearanceThemes.dark.colors.onActionPrimary)).toBeLessThan(0.05);
  });

  it('原生启动屏共用启动图，并使用各自主题的页面底色', () => {
    const splash = appConfig.expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen');
    expect(appConfig.expo.backgroundColor).toBe(appearanceThemes.light.colors.page);
    expect(splash?.[1]).toMatchObject({
      backgroundColor: appearanceThemes.light.colors.page,
      image: splashImage,
      dark: { backgroundColor: appearanceThemes.dark.colors.page, image: splashImage },
    });
  });

  it('桌面图标、Android 自适应各层、网页标签和启动屏各用独立的 PNG 资源', () => {
    const { icon, android, web } = appConfig.expo;
    const { foregroundImage, backgroundImage, monochromeImage } = android.adaptiveIcon;
    const images = [icon, foregroundImage, backgroundImage, monochromeImage, web.favicon, splashImage];

    expect(new Set(images).size).toBe(images.length);
    for (const image of images) {
      const bytes = readFileSync(new URL(`../${image}`, import.meta.url));
      expect(bytes.toString('hex', 0, 8), image).toBe('89504e470d0a1a0a');
    }
  });
});

describe('纯色表面对比度', () => {
  it.each(Object.values(appearanceThemes))('$name 的文字及控件达到对比目标', ({ colors }) => {
    function check(foreground: ColorRole, background: ColorRole, minimum: number) {
      expect(contrast(colors[foreground], colors[background]), `${foreground} / ${background}`)
        .toBeGreaterThanOrEqual(minimum);
    }

    const contentSurfaces = ['page', 'surfaceInset', 'surfaceRaised'] as const;
    const contentText = ['textPrimary', 'textSecondary', 'textTertiary', 'success', 'danger'] as const;
    const contentGraphics = [
      'actionPrimary', 'controlBorder', 'focusRing', 'musclePrimary', 'muscleSecondary', 'muscleStabilizer',
    ] as const;
    for (const surface of contentSurfaces) {
      for (const text of contentText) check(text, surface, 4.5);
      for (const graphic of contentGraphics) check(graphic, surface, 3);
    }
    check('onActionPrimary', 'actionPrimary', 4.5);
    check('progress', 'surfaceInset', 3);
    check('navigationLabel', 'navigationSurface', 4.5);
    for (const surface of ['navigationSurface', 'navigationSelectedSurface'] as const) {
      check('navigationSelectedLabel', surface, 4.5);
      check('navigationSelectedIcon', surface, 3);
    }
  });
});

describe('排版和布局令牌', () => {
  it('默认字号、行高和操作区符合 V2', () => {
    const { spacing, typography, touchTargets } = appearanceTokens;
    expect(typography.body).toMatchObject({ fontSize: 16, lineHeight: 24 });
    expect(typography.title).toMatchObject({ fontSize: 28, lineHeight: 36 });
    expect(typography.nextWorkout).toMatchObject({ fontSize: 40, lineHeight: 48 });
    expect(typography.metric.fontVariant).toContain('tabular-nums');
    expect(Object.values(spacing).sort((left, right) => left - right)).toEqual([4, 8, 12, 16, 20, 24, 32, 48]);
    expect(touchTargets).toEqual({ minimum: 44, android: 48 });
  });
});
