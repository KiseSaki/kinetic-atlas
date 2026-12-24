import {
  Canvas, FillType, FilterMode, FontWeight, ImageShader, MipmapMode, Rect as SkRect, Shader, Skia, TextAlign,
} from '@shopify/react-native-skia';
import { useEffect, useId, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useDerivedValue } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import {
  GLASS_GUTTER, PILL_ICON_SIZE, PILL_OPTICS, PILL_RAIL_OPTICS, pillGlassPalette, pillInk, type PillGlassProps,
} from './pill-glass';
import { pillIconArt } from './pill-icon-art';
import { PillLiveBackdrop } from './PillLiveGlass';

const effect = Skia.RuntimeEffect.Make(`
  uniform shader normalInk;
  uniform shader accentInk;
  uniform float2 midpoint;
  uniform float2 radii;
  uniform float2 size;
  uniform float selectedSlot;
  uniform float slotWidth;
  uniform float pressure;
  uniform float bendEnabled;
  uniform float dark;

  float4 readNormal(float2 point) {
    return normalInk.eval(point);
  }

  float4 readAccent(float2 point) {
    return accentInk.eval(point);
  }

  ${(PILL_OPTICS + PILL_RAIL_OPTICS).replace(/\bvec([234])\b/g, 'float$1')}

  half4 main(float2 point) {
    return half4(over(renderGlass(point), paintRail(point)));
  }
`);

// 原生 SVG 用 stopOpacity 重建透明度，调色板的 #RRGGBBAA 需拆开传入。
function glassStop(color: string) {
  return { stopColor: color.slice(0, 7), stopOpacity: Number.parseInt(color.slice(7), 16) / 255 };
}

export function PillGlassBackdrop({ dark, sourceKey, lens, refractionEnabled, inkReady }: Pick<PillGlassProps, 'lens' | 'refractionEnabled'> & {
  dark: boolean;
  sourceKey: string | undefined;
  inkReady: boolean;
}) {
  const id = useId();
  const backdrop = PillLiveBackdrop && sourceKey
    ? <PillLiveBackdrop sourceKey={sourceKey} lens={lens} refractionEnabled={refractionEnabled} />
    : null;
  // 图文着色器不可用时，由静态薄色和反光保持底栏可读性。
  const glass = pillGlassPalette(dark);
  return (
    <>
      {backdrop}
      {!inkReady && (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.clipped, {
            backgroundColor: glass.shell,
            borderColor: glass.fringe,
            borderWidth: StyleSheet.hairlineWidth,
          }]}
        >
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={id} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" {...glassStop(glass.shine)} />
                <Stop offset="32%" {...glassStop(glass.nativeBody)} />
                <Stop offset="100%" {...glassStop(glass.base)} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${id})`} />
          </Svg>
        </View>
      )}
    </>
  );
}

function rasterize(
  props: Pick<PillGlassProps, 'layout' | 'theme' | 'fontScale'>,
  scale: number, width: number, height: number, highlighted: boolean,
) {
  const { layout, theme, fontScale } = props;
  // 使用 CPU 离屏表面生成一次静态位图，Native UI 线程的镜片只读取这张图。
  const pixelWidth = Math.ceil(width * scale);
  const pixelHeight = Math.ceil(height * scale);
  const surface = Skia.Surface.Make(pixelWidth, pixelHeight);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color('transparent'));
  canvas.scale(pixelWidth / width, pixelHeight / height);
  const paint = Skia.Paint();
  paint.setAntiAlias(true);

  for (const ink of pillInk(layout, fontScale, theme, highlighted)) {
    const art = pillIconArt[ink.page];
    const path = Skia.Path.MakeFromSVGString(art.path);
    if (!path) return null;
    path.setFillType(art.fillRule === 'evenodd' ? FillType.EvenOdd : FillType.Winding);
    paint.setColor(Skia.Color(ink.iconColor));
    canvas.save();
    canvas.translate(ink.x - PILL_ICON_SIZE / 2, ink.iconY - PILL_ICON_SIZE / 2);
    canvas.scale(PILL_ICON_SIZE / 24, PILL_ICON_SIZE / 24);
    if (art.rotation) {
      canvas.translate(12, 12);
      canvas.rotate(art.rotation, 0, 0);
    }
    canvas.drawPath(path, paint);
    canvas.restore();

    // 默认排版使用 Android / iOS 自带的字库与中文回退，不捕捉 React Native SVG。
    const paragraph = Skia.ParagraphBuilder.Make({ textAlign: TextAlign.Center, maxLines: 1 })
      .pushStyle({
        color: Skia.Color(ink.labelColor),
        fontSize: ink.size,
        fontStyle: { weight: FontWeight.SemiBold },
        locale: 'zh-Hans',
      })
      .addText(ink.label)
      .build();
    paragraph.layout(layout.slotWidth);
    if (paragraph.getLongestLine() <= 0) return null;
    paragraph.paint(canvas, ink.x - layout.slotWidth / 2, ink.labelY - paragraph.getHeight() / 2);
  }

  return surface.makeImageSnapshot();
}

export function PillGlassInk({ layout, theme, fontScale, lens, refractionEnabled, onInkReady }: PillGlassProps) {
  const { scale: deviceScale } = useWindowDimensions();
  const scale = Math.max(2, Math.min(3, deviceScale));
  const width = layout.width + GLASS_GUTTER.x * 2;
  const height = layout.height + GLASS_GUTTER.y * 2;
  const cy = layout.height / 2 + GLASS_GUTTER.y;
  const dark = theme.scheme === 'dark' ? 1 : 0;
  const bitmaps = useMemo(() => {
    if (!effect || !layout.slotWidth || !layout.height) return null;
    try {
      const props = { layout, theme, fontScale };
      const normal = rasterize(props, scale, width, height, false);
      const accent = rasterize(props, scale, width, height, true);
      return normal && accent ? { normal, accent } : null;
    } catch {
      return null;
    }
  }, [layout, theme, fontScale, scale, width, height]);

  useEffect(() => { onInkReady(bitmaps !== null); }, [bitmaps, onInkReady]);

  const uniforms = useDerivedValue(() => {
    const frame = lens.value;
    return {
      midpoint: [frame.center + GLASS_GUTTER.x, cy],
      radii: [frame.halfWidth, frame.halfHeight],
      size: [width, height],
      slotWidth: layout.slotWidth,
      selectedSlot: frame.selectedSlot,
      pressure: frame.pressure,
      bendEnabled: refractionEnabled ? 1 : 0,
      dark,
    };
  }, [lens, cy, width, height, layout.slotWidth, refractionEnabled, dark]);

  if (!bitmaps || !effect) return null;
  const imageRect = { x: 0, y: 0, width, height };
  const sampling = { filter: FilterMode.Linear, mipmap: MipmapMode.None };
  return (
    <Canvas
      testID="pill-navigation-raster"
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.canvas, { width, height }]}
    >
      <SkRect {...imageRect}>
        <Shader source={effect} uniforms={uniforms}>
          <ImageShader image={bitmaps.normal} rect={imageRect} fit="fill" tx="decal" ty="decal" sampling={sampling} />
          <ImageShader image={bitmaps.accent} rect={imageRect} fit="fill" tx="decal" ty="decal" sampling={sampling} />
        </Shader>
      </SkRect>
    </Canvas>
  );
}

const styles = StyleSheet.create({
  clipped: { ...StyleSheet.absoluteFill, borderRadius: 999, overflow: 'hidden' },
  canvas: { position: 'absolute', left: -GLASS_GUTTER.x, top: -GLASS_GUTTER.y },
});
