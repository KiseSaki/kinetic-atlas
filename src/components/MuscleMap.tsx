import { useId, type ComponentProps, type Ref } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import Svg, { Defs, Ellipse, G, LinearGradient, Path, Stop } from 'react-native-svg';
import {
  figureDetails, figureFacets, figureHeight, figureHits, figureOutline, figureRegions, figureWidth, type MuscleMapSide,
} from '@/data/muscle-figure';
import { muscleMapProjection, visualMuscleRegions } from '@/services/muscle-map-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { useReducedMotionPreference } from './navigation/use-pill-motion';

const { radii, spacing, typography, touchTargets } = appearanceTokens;
const sides = ['front', 'back'] as const;
const halves = ['left', 'right'] as const;
const sideFade = FadeIn.duration(160);
const figureColors = {
  light: {
    edge: '#7896A6', mid: '#B0C5D0', light: '#DCE8EE', line: '#537386',
    regionEdge: '#688A9D', regionLight: '#AEC4D1', regionLow: '#87A7BA', highlight: '#F6FBFE',
  },
  dark: {
    edge: '#574C6C', mid: '#746684', light: '#A197B0', line: '#B2A5C6',
    regionEdge: '#A498B9', regionLight: '#837498', regionLow: '#65567D', highlight: '#DCD2ED',
  },
};

interface MuscleMapProps {
  side: MuscleMapSide;
  onSideChange?: (side: MuscleMapSide) => void;
  onRegionPress?: (muscleId: string) => void;
  primary?: readonly string[];
  secondary?: readonly string[];
  stabilizers?: readonly string[];
  compact?: boolean;
  canvasRef?: Ref<View>;
  trainingVolume?: { fills: Readonly<Record<string, string>>; selectedRegions: readonly string[] };
}

function hitHandlers(region: string, onRegionPress: (id: string) => void): ComponentProps<typeof Path> {
  return Platform.OS === 'web'
    ? ({ onPress: null, onClick: () => onRegionPress(region) } as unknown as ComponentProps<typeof Path>)
    : { onPress: () => onRegionPress(region) };
}

export function MuscleMap({
  side, onSideChange, onRegionPress, primary = [], secondary = [], stabilizers = [], compact = false, canvasRef, trainingVolume,
}: MuscleMapProps) {
  const { theme } = useAppearance();
  const { colors } = theme;
  const figure = figureColors[theme.scheme];
  const reduceMotion = useReducedMotionPreference();
  const id = useId();
  const bodyId = `${id}-body`;
  const surfaceId = `${id}-surface`;
  const mainAreas = visualMuscleRegions(primary, side);
  const secondaryAreas = visualMuscleRegions(secondary, side);
  const stabilizerAreas = visualMuscleRegions(stabilizers, side);
  const deepPrimary = primary.flatMap((item) => {
    const projection = muscleMapProjection(item);
    return projection?.muscle.side === side && projection.regions.length === 0 ? [projection.muscle.zh] : [];
  });
  const sideLabel = side === 'front' ? '正面' : '背面';
  // 训练量模式中的胸束可以分别查看，原图谱仍用现有的胸大肌总区域。
  const hits = trainingVolume && side === 'front'
    ? [...figureHits.front, ...figureRegions.front.filter(({ id }) => id.endsWith('-chest'))]
    : figureHits[side];

  return (
    <View style={[styles.wrapper, { backgroundColor: colors.surfaceRaised }, compact && styles.compactWrapper]}>
      {onSideChange && (
        <View style={[styles.segment, { backgroundColor: colors.surfaceInset }]}>
          {sides.map((item) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: side === item }}
              aria-pressed={side === item}
              key={item}
              onPress={() => onSideChange(item)}
              style={[styles.segmentItem, side === item && { backgroundColor: colors.actionPrimary }]}
            >
              <Text style={[styles.segmentText, { color: side === item ? colors.onActionPrimary : colors.textSecondary }]}>
                {item === 'front' ? '正面' : '背面'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <View
        ref={canvasRef}
        collapsable={false}
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.canvas, compact && styles.compactCanvas]}
      >
        <Animated.View key={side} {...(reduceMotion || compact ? {} : { entering: sideFade })} style={StyleSheet.absoluteFill}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${figureWidth} ${figureHeight}`} preserveAspectRatio="xMidYMid meet">
          <Defs>
            <LinearGradient id={bodyId} x1="0%" y1="15%" x2="100%" y2="55%">
              <Stop offset={0} stopColor={figure.edge} />
              <Stop offset={0.4} stopColor={figure.mid} />
              <Stop offset={1} stopColor={figure.light} />
            </LinearGradient>
            <LinearGradient id={surfaceId} x1="8%" y1="2%" x2="91%" y2="82%">
              <Stop offset={0} stopColor={figure.regionLight} />
              <Stop offset={1} stopColor={figure.regionLow} />
            </LinearGradient>
          </Defs>
          <Ellipse cx={140} cy={447} rx={61} ry={5} fill={colors.textPrimary} opacity={0.13} />
          {halves.map((half) => (
            <G key={half} transform={half === 'right' ? `translate(${figureWidth} 0) scale(-1 1)` : undefined}>
              <G pointerEvents="none">
                <Path d={figureOutline} fill={`url(#${bodyId})`} stroke={figure.line} strokeWidth={1.15} strokeLinecap="round" />
                {figureFacets[side].map((shape) => <Path key={shape} d={shape} fill={figure.highlight} opacity={0.24} />)}
                {figureRegions[side].map((region) => {
                  const main = mainAreas.has(region.id);
                  const helper = secondaryAreas.has(region.id);
                  const stabilizer = stabilizerAreas.has(region.id);
                  const active = main || helper || stabilizer;
                  const heatFill = trainingVolume?.fills[region.id];
                  const selected = trainingVolume?.selectedRegions.includes(region.id);
                  const fill = heatFill ?? (main ? colors.musclePrimary : helper ? colors.muscleSecondary
                    : stabilizer ? colors.muscleStabilizer : `url(#${surfaceId})`);
                  return (
                    <G key={region.id}>
                      <Path
                        d={region.shape} fill={fill}
                        stroke={selected || active ? colors.textPrimary : figure.regionEdge}
                        strokeWidth={selected ? 2.4 : main ? 1.65 : 0.78}
                        {...(helper && !main ? { strokeDasharray: [2.4, 1.6] } : {})}
                        opacity={active && !main ? 0.86 : 1}
                      />
                      <Path
                        d={region.fibers} fill="none"
                        stroke={main ? colors.onActionPrimary : figure.highlight}
                        opacity={main ? 0.54 : 0.57} strokeWidth={0.85} strokeLinecap="round"
                      />
                    </G>
                  );
                })}
                <Path d={figureDetails[side]} fill="none" stroke={figure.line} opacity={0.74} strokeWidth={0.85} strokeLinecap="round" />
              </G>
              {onRegionPress && hits.map(({ id: region, shape }) => (
                <Path
                  key={region}
                  d={shape}
                  fill="rgba(0,0,0,0.001)"
                  testID={`muscle-hit-${side}-${region}-${half}`}
                  {...hitHandlers(region, onRegionPress)}
                />
              ))}
            </G>
          ))}
        </Svg>
        </Animated.View>
      </View>
      <Text style={[styles.caption, { color: colors.textSecondary }]}>
        {sideLabel}{trainingVolume ? ' · 主练有效组' : `训练区域示意${compact ? '' : ' · 非医学解剖图'}`}
      </Text>
      {deepPrimary.length > 0 && (
        <Text style={[styles.caption, { color: colors.textSecondary }]}>{deepPrimary.join('、')}位于深层，见文字说明</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { alignItems: 'center', borderRadius: radii.panel, padding: spacing.md },
  compactWrapper: { padding: spacing.xs },
  canvas: { width: '100%', maxWidth: 310, aspectRatio: figureWidth / figureHeight },
  compactCanvas: { maxWidth: 178 },
  segment: { flexDirection: 'row', gap: spacing.xs, borderRadius: radii.control, padding: spacing.xs },
  segmentItem: { minWidth: 72, minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.small, alignItems: 'center', justifyContent: 'center' },
  segmentText: { ...typography.supporting, fontWeight: '600' },
  caption: { ...typography.label, textAlign: 'center', marginTop: spacing.xs },
});
