import type { SharedValue } from 'react-native-reanimated';
import type { AppearanceTheme } from '@/theme/appearance';
import { pillCenter, PILL_INSET, PILL_PAGES, PILL_SLOT, type PillGeometry, type PillPage } from './pill-geometry';
import { PILL_RAIL_MARGIN, PILL_RAIL_PEAK_SCALE } from './pill-rail-motion';

export const PILL_LABELS = { index: '首页', library: '动作库', diary: '日历', training: '训练', profile: '我的' };
export const PILL_ICON_SIZE = 20;
export const PILL_LABEL_SIZE = 11;
export const GLASS_GUTTER = { x: 21, y: 19 } as const;
export const PILL_LENS_RIM = 5.5;

// SkSL 和 GLSL 共用一套着色公式，透明图文纹理按预乘透明度合成。
export const PILL_OPTICS = `
  vec4 over(vec4 top, vec4 bottom) {
    return top + bottom * (1.0 - top.a);
  }

  vec4 layer(vec3 rgb, float alpha) {
    return vec4(rgb * alpha, alpha);
  }

  float inkSlot(vec2 point) {
    return floor((point.x - ${GLASS_GUTTER.x + PILL_INSET}.0) / slotWidth);
  }

  float inkCenter(float slot) {
    return ${GLASS_GUTTER.x + PILL_INSET}.0 + (slot + 0.5) * slotWidth;
  }

  vec4 sampleInk(vec2 point) {
    float slot = inkSlot(point);
    float selected = 1.0 - step(0.5, abs(slot - selectedSlot));
    // 整组图标与标签按槽中心进入镜片的程度一起显色。
    float anchorDepth = radii.x - abs(inkCenter(slot) - midpoint.x);
    float accent = mix(selected, smoothstep(-6.0, 9.0, anchorDepth), pressure);
    if (accent >= 1.0) return readAccent(point);
    if (accent <= 0.0) return readNormal(point);
    return mix(readNormal(point), readAccent(point), accent);
  }

  vec4 renderGlass(vec2 point) {
    if (pressure <= 0.001 || min(radii.x, radii.y) <= 0.0) {
      return abs(inkSlot(point) - selectedSlot) < 0.5 ? readAccent(point) : readNormal(point);
    }

    float radius = min(radii.x, radii.y);
    vec2 delta = point - midpoint;
    vec2 straight = radii - radius;
    vec2 edgeVector = delta - clamp(delta, -straight, straight);
    float edgeLength = length(edgeVector);
    float depth = radius - edgeLength;
    if (depth < -${PILL_LENS_RIM}) return sampleInk(point);

    float coverage = smoothstep(-0.55, 0.55, depth);
    vec2 outward = edgeVector / max(edgeLength, 0.01);
    float ends = smoothstep(0.16, 0.94, abs(outward.x));
    float bend = bendEnabled * pressure;
    float labelSide = smoothstep(1.0, 6.0, delta.y);
    vec2 anchor = vec2(inkCenter(inkSlot(point)), midpoint.y + mix(-7.5, 11.0, labelSide));
    vec2 anchorDelta = anchor - midpoint;
    float anchorDepth = radius - length(anchorDelta - clamp(anchorDelta, -straight, straight));
    // 弧边扫过图标或标签中心时收住偏折，整组进入镜片后再逐渐放开。
    float anchorBend = mix(0.12, 1.0, smoothstep(4.0, 17.0, anchorDepth));
    // 沿弧面法线向内取样。回落斜率小于 1，笔画能拉开而不会折回成重影。
    float bevel = smoothstep(-3.0, 2.5, depth) * (1.0 - smoothstep(2.5, 16.5, depth));
    float strength = mix(2.3, 7.5, ends) * mix(1.0, 0.64, labelSide) * anchorBend;
    vec2 warped = point - outward * (strength * bevel * bend);
    float zoom = smoothstep(4.0, 16.0, anchorDepth) * smoothstep(-2.5, 9.0, depth) * bend;
    vec2 zoomAmount = mix(vec2(0.102, 0.133), vec2(0.090, 0.096), labelSide) * zoom;
    vec2 source = clamp(warped - (warped - anchor) * zoomAmount, vec2(0.5), size - 0.5);
    vec4 ink = sampleInk(source);

    // 色散只随笔画出现。用局部底色补足各通道覆盖率的差，避免透明边产生黑晕。
    float spread = ends * bend * smoothstep(0.1, 3.2, depth) * (1.0 - smoothstep(7.5, 12.5, depth))
      * mix(0.53, 0.40, dark) * mix(1.0, 0.72, labelSide) * anchorBend;
    if (spread > 0.01) {
      vec2 split = outward * spread;
      vec4 red = sampleInk(clamp(source - split, vec2(0.5), size - 0.5));
      vec4 blue = sampleInk(clamp(source + 0.81 * split, vec2(0.5), size - 0.5));
      vec3 channelAlpha = vec3(red.a, ink.a, blue.a);
      float opacity = max(max(red.a, ink.a), blue.a);
      vec3 transmitted = mix(vec3(0.98, 0.99, 1.0), vec3(0.13, 0.095, 0.19), dark);
      vec3 spectral = vec3(red.r, ink.g, blue.b) + (opacity - channelAlpha) * transmitted;
      ink = mix(ink, vec4(spectral, opacity), 0.76);
    }

    // 上侧的灰光和下侧的窄白弧沿法线渐隐，镜面中央仅罩一层薄光。
    float roof = smoothstep(0.08, 0.92, dot(outward, vec2(-0.40, -0.92)))
      * (1.0 - 0.73 * smoothstep(-0.40, 0.88, delta.x / radii.x));
    float floorLight = smoothstep(0.13, 0.96, dot(outward, vec2(0.10, 0.995)));
    float rim = coverage * (1.0 - smoothstep(0.65, 2.20, depth));
    float innerRoof = smoothstep(0.65, 2.8, depth) * (1.0 - smoothstep(3.4, 7.7, depth));
    float softContact = (1.0 - coverage) * smoothstep(-4.3, -0.7, depth) * floorLight;
    vec3 whiteLight = mix(vec3(1.0, 0.998, 0.99), vec3(0.85, 0.79, 0.96), dark);
    vec3 grayLight = mix(vec3(0.48, 0.50, 0.52), vec3(0.60, 0.53, 0.70), dark);
    vec3 shadow = mix(vec3(0.35, 0.38, 0.42), vec3(0.08, 0.05, 0.13), dark);
    float glint = rim * (0.07 + floorLight * mix(0.81, 0.50, dark) + 0.35 * roof);
    float veil = (1.0 - dark) * pressure * labelSide * ends * bevel * 0.09;
    ink.rgb = mix(ink.rgb, ink.a * whiteLight, veil);
    vec4 material = layer(shadow, pressure * softContact * 0.060);
    material = over(layer(whiteLight, pressure * coverage * mix(0.31, 0.054, dark)), material);
    material = over(layer(grayLight, pressure * innerRoof * roof * mix(0.20, 0.15, dark)), material);
    material = over(layer(whiteLight, pressure * glint), material);
    return over(ink, material);
  }
`;

export interface PillLensFrame {
  center: number;
  halfWidth: number;
  halfHeight: number;
  pressure: number;
  selectedSlot: number;
}

export interface PillGlassProps {
  layout: PillGeometry;
  theme: AppearanceTheme;
  fontScale: number;
  lens: SharedValue<PillLensFrame>;
  refractionEnabled: boolean;
  onInkReady: (ready: boolean) => void;
}

export function pillLens(
  layout: PillGeometry, position: number, pressure: number, reduceMotion: boolean, selectedPage: PillPage,
): PillLensFrame {
  'worklet';
  const push = reduceMotion ? 0 : Math.min(1, Math.max(0, pressure));
  const restWidth = layout.slotWidth * 1.03;
  const heldWidth = layout.slotWidth * 1.59;
  const halfWidth = (restWidth + (heldWidth - restWidth) * push) / 2;
  const restHeight = Math.max(0, layout.height - 12);
  const heldHeight = Math.max(layout.height + 4, heldWidth / 1.57);
  const halfHeight = (restHeight + (heldHeight - restHeight) * push) / 2;

  // 屏边和纹理边各自保留阴影与抗锯齿余量，靠边时只限制位置。
  const halfRail = layout.width / 2;
  const screenOverhang = (halfRail + PILL_RAIL_MARGIN) / PILL_RAIL_PEAK_SCALE - halfRail;
  const overhang = Math.max(0, Math.min(GLASS_GUTTER.x, screenOverhang) - PILL_LENS_RIM - 0.5);
  const minCenter = Math.max(0, halfWidth - overhang);
  return {
    center: Math.max(minCenter, Math.min(position, layout.width - minCenter)),
    halfWidth,
    halfHeight,
    pressure: push,
    selectedSlot: PILL_SLOT[selectedPage],
  };
}

export function pillInk(layout: PillGeometry, fontScale: number, theme: AppearanceTheme, highlighted: boolean) {
  const size = Math.min(PILL_LABEL_SIZE * fontScale, Math.max(1, (layout.slotWidth - 4) / 3));
  const labelHeight = 1.18 * size;
  const y = layout.height / 2 + GLASS_GUTTER.y;
  const { colors } = theme;
  return PILL_PAGES.map((page) => {
    return {
      page,
      label: PILL_LABELS[page],
      x: GLASS_GUTTER.x + pillCenter(layout, PILL_SLOT[page]),
      iconY: y - (labelHeight + 2) / 2,
      labelY: y + (PILL_ICON_SIZE + 2) / 2,
      size,
      iconColor: highlighted ? colors.navigationSelectedIcon : colors.textPrimary,
      labelColor: highlighted ? colors.navigationSelectedLabel : colors.textPrimary,
    };
  });
}

export function pillGlassPalette(dark: boolean) {
  return dark ? {
    shell: 'rgba(43, 33, 60, 0.30)', shine: '#E9D7FF40', fringe: '#CAAFE24A',
    nativeBody: '#2B213C51', base: '#190F2A24', rest: '#D7BCF62D', restUnderRail: '#D7BCF652', lensTint: '#E8D6FF23',
  } : {
    shell: 'rgba(255, 255, 255, 0.32)', shine: '#FFFFFFCE', fringe: '#FFFFFFA3',
    nativeBody: '#FFFFFF87', base: '#FFFFFF46', rest: '#759CAC32', restUnderRail: '#759CAC72', lensTint: '#EDF9FF33',
  };
}

// 底托和活动镜片使用同一坐标系，交叠处将底托的亮边过渡为更宽、更淡的透光带。
export const PILL_RAIL_OPTICS = `
  vec2 capsuleContour(vec2 point, vec2 halfSize) {
    vec2 straight = halfSize - min(halfSize.x, halfSize.y);
    return point - clamp(point, -straight, straight);
  }

  vec4 paintRail(vec2 point) {
    vec2 halfSize = size * 0.5 - vec2(${GLASS_GUTTER.x}.0, ${GLASS_GUTTER.y}.0);
    vec2 delta = point - size * 0.5;
    vec2 edge = capsuleContour(delta, halfSize);
    float edgeLength = length(edge);
    float depth = min(halfSize.x, halfSize.y) - edgeLength;
    if (depth < -8.0) return vec4(0.0);

    float overlap = 0.0;
    if (pressure > 0.001 && min(radii.x, radii.y) > 0.0 && depth < 12.0) {
      float lensDepth = min(radii.x, radii.y) - length(capsuleContour(point - midpoint, radii));
      overlap = pressure * smoothstep(-2.0, 4.0, lensDepth);
    }

    float coverage = smoothstep(mix(-0.55, -4.0, overlap), mix(0.65, 7.0, overlap), depth);
    float heightFraction = clamp(0.5 + delta.y / (2.0 * halfSize.y), 0.0, 1.0);
    float bodyOpacity = mix(mix(0.68, 0.44, heightFraction), mix(0.50, 0.40, heightFraction), dark);
    vec3 body = mix(vec3(1.0), vec3(0.165, 0.125, 0.235), dark);
    vec2 outward = edge / max(edgeLength, 0.01);
    float topLight = smoothstep(0.0, 1.0, dot(outward, vec2(-0.40, -0.92)));
    float rim = 1.0 - smoothstep(0.25, 2.1, depth);
    float sheen = rim * (0.12 + 0.55 * topLight) * (1.0 - 0.96 * overlap) * mix(1.0, 0.59, dark);
    vec3 light = mix(vec3(1.0), vec3(0.91, 0.84, 1.0), dark);
    float shadow = (1.0 - coverage) * (1.0 - overlap) * mix(0.085, 0.15, dark)
      * smoothstep(-6.0, 1.0, depth + 1.6 * outward.y);
    vec3 shade = mix(vec3(0.26, 0.34, 0.44), vec3(0.055, 0.029, 0.10), dark);
    vec4 material = over(layer(body, coverage * bodyOpacity), layer(shade, shadow));
    return over(layer(light, coverage * sheen), material);
  }
`;
