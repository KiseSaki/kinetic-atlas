import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';
import { colors, radii, spacing, typography } from '@/theme/tokens';

type MuscleMapSide = 'front' | 'back';

interface MuscleMapProps {
  side: MuscleMapSide;
  onSideChange?: (side: MuscleMapSide) => void;
  onRegionPress?: (muscleId: string) => void;
  primary?: string[];
  secondary?: string[];
  stabilizers?: string[];
  compact?: boolean;
}

interface RegionProps {
  id: string;
  path: string;
}

const frontRegions: RegionProps[] = [
  { id: 'front-deltoid', path: 'M72 86 C58 87 50 97 48 111 L66 116 L78 97 Z M168 86 C182 87 190 97 192 111 L174 116 L162 97 Z' },
  { id: 'pectoralis-major', path: 'M80 93 C94 87 108 88 118 97 L116 130 C97 131 83 126 72 116 Z M160 93 C146 87 132 88 122 97 L124 130 C143 131 157 126 168 116 Z' },
  { id: 'biceps', path: 'M49 119 C43 133 42 151 47 163 L62 158 L66 120 Z M191 119 C197 133 198 151 193 163 L178 158 L174 120 Z' },
  { id: 'forearms', path: 'M46 166 L35 217 L48 221 L62 164 Z M194 166 L205 217 L192 221 L178 164 Z' },
  { id: 'rectus-abdominis', path: 'M99 136 L116 135 L116 213 L100 217 C94 188 94 160 99 136 Z M141 136 L124 135 L124 213 L140 217 C146 188 146 160 141 136 Z' },
  { id: 'obliques', path: 'M77 133 L97 136 C92 164 92 192 98 219 L79 210 C72 182 72 156 77 133 Z M163 133 L143 136 C148 164 148 192 142 219 L161 210 C168 182 168 156 163 133 Z' },
  { id: 'quadriceps', path: 'M83 229 C96 223 108 225 116 235 L111 315 L85 315 C77 282 76 252 83 229 Z M157 229 C144 223 132 225 124 235 L129 315 L155 315 C163 282 164 252 157 229 Z' },
  { id: 'adductors', path: 'M116 235 L105 302 L118 315 Z M124 235 L135 302 L122 315 Z' },
  { id: 'gastrocnemius', path: 'M88 322 C98 318 106 319 111 328 L107 382 L91 382 C86 362 84 339 88 322 Z M152 322 C142 318 134 319 129 328 L133 382 L149 382 C154 362 156 339 152 322 Z' },
];

const backRegions: RegionProps[] = [
  { id: 'trapezius', path: 'M96 76 L120 92 L144 76 L158 119 L122 143 L82 119 Z' },
  { id: 'rear-deltoid', path: 'M72 88 C59 91 51 100 49 113 L67 117 L80 99 Z M168 88 C181 91 189 100 191 113 L173 117 L160 99 Z' },
  { id: 'triceps', path: 'M49 119 C43 137 43 153 48 165 L64 159 L66 121 Z M191 119 C197 137 197 153 192 165 L176 159 L174 121 Z' },
  { id: 'latissimus', path: 'M78 121 C89 135 99 141 117 145 L113 205 L87 213 C77 179 73 145 78 121 Z M162 121 C151 135 141 141 123 145 L127 205 L153 213 C163 179 167 145 162 121 Z' },
  { id: 'erector-spinae', path: 'M109 145 L118 143 L117 219 L106 226 C103 193 104 165 109 145 Z M131 145 L122 143 L123 219 L134 226 C137 193 136 165 131 145 Z' },
  { id: 'glute-max', path: 'M82 224 C98 214 112 218 119 231 L116 269 C99 276 84 269 77 254 Z M158 224 C142 214 128 218 121 231 L124 269 C141 276 156 269 163 254 Z' },
  { id: 'hamstrings', path: 'M83 271 C96 275 106 276 115 271 L111 321 L87 321 C80 303 79 286 83 271 Z M157 271 C144 275 134 276 125 271 L129 321 L153 321 C160 303 161 286 157 271 Z' },
  { id: 'gastrocnemius', path: 'M88 325 C98 319 106 320 111 331 L107 382 L91 382 C84 361 84 341 88 325 Z M152 325 C142 319 134 320 129 331 L133 382 L149 382 C156 361 156 341 152 325 Z' },
];

function regionColor(id: string, primary: string[], secondary: string[], stabilizers: string[]): string {
  if (primary.includes(id)) return colors.primaryMuscle;
  if (secondary.includes(id)) return colors.secondaryMuscle;
  if (stabilizers.includes(id)) return colors.stabilizerMuscle;
  return '#343B40';
}

export function MuscleMap({
  side,
  onSideChange,
  onRegionPress,
  primary = [],
  secondary = [],
  stabilizers = [],
  compact = false,
}: MuscleMapProps) {
  const regions = side === 'front' ? frontRegions : backRegions;
  return (
    <View style={[styles.wrapper, compact && styles.wrapperCompact]}>
      {onSideChange ? (
        <View style={styles.segment}>
          {(['front', 'back'] as const).map((item) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: side === item }}
              key={item}
              onPress={() => onSideChange(item)}
              style={[styles.segmentItem, side === item && styles.segmentActive]}
            >
              <Text style={[styles.segmentText, side === item && styles.segmentTextActive]}>
                {item === 'front' ? '正面' : '背面'}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={[styles.canvas, compact && styles.canvasCompact]}>
        <Svg accessibilityLabel={`人体${side === 'front' ? '正面' : '背面'}训练区域示意`} height="100%" viewBox="0 0 240 410" width="100%">
          <Circle cx="120" cy="40" fill="#2A3035" r="25" />
          <Rect fill="#2A3035" height="24" rx="8" width="28" x="106" y="62" />
          <Path d="M79 84 C94 76 106 76 120 86 C134 76 146 76 161 84 C174 115 169 178 161 221 C149 232 136 234 120 230 C104 234 91 232 79 221 C71 178 66 115 79 84 Z" fill="#242A2F" />
          <Path d="M78 90 C59 88 47 100 42 122 L29 215 C28 226 35 231 44 225 L67 158 Z" fill="#242A2F" />
          <Path d="M162 90 C181 88 193 100 198 122 L211 215 C212 226 205 231 196 225 L173 158 Z" fill="#242A2F" />
          <Path d="M82 218 C71 251 76 301 84 326 L86 388 C87 400 101 402 108 392 L116 316 L120 240 Z" fill="#242A2F" />
          <Path d="M158 218 C169 251 164 301 156 326 L154 388 C153 400 139 402 132 392 L124 316 L120 240 Z" fill="#242A2F" />
          {regions.map((region) => {
            const press = onRegionPress
              ? Platform.OS === 'web'
                ? ({ onPress: null, onClick: () => onRegionPress(region.id) } as unknown as React.ComponentProps<typeof Path>)
                : { onPress: () => onRegionPress(region.id) }
              : {};
            return (
              <Path
                key={region.id}
                d={region.path}
                fill={regionColor(region.id, primary, secondary, stabilizers)}
                opacity={onRegionPress ? 0.95 : 0.9}
                stroke={colors.ink}
                strokeWidth="2"
                {...press}
              />
            );
          })}
          <Ellipse cx="120" cy="405" fill={colors.black} opacity="0.26" rx="74" ry="4" />
        </Svg>
      </View>
      <Text style={styles.disclaimer}>训练区域示意 · 非医学解剖图</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, padding: spacing.md },
  wrapperCompact: { padding: spacing.sm },
  canvas: { width: '100%', maxWidth: 260, aspectRatio: 240 / 410 },
  canvasCompact: { maxWidth: 190 },
  segment: { flexDirection: 'row', backgroundColor: colors.ink, borderRadius: radii.pill, padding: 3, marginBottom: spacing.sm },
  segmentItem: { minWidth: 68, height: 30, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: colors.signal },
  segmentText: { ...typography.label, color: colors.textMuted, fontSize: 12 },
  segmentTextActive: { color: colors.ink },
  disclaimer: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: spacing.xs },
});
