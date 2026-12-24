import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop, Text, Use } from 'react-native-svg';
import type { AppearanceTheme } from '@/theme/appearance';
import { mountainPaths } from './home-mountain-paths';

const ridgeColors = [
  [112, 190, '#94B7CA', '#E3EFF4'],
  [118, 210, '#6897B4', '#DBEAF1'],
  [137, 218, '#467796', '#C8DFEB'],
  [151, 243, '#315B7C', '#C3DDEA'],
  [180, 260, '#1F4767', '#B9D6E7'],
  [215, 291, '#1C3B50', '#AECFE2'],
] as const;

function MountainDawn({ page, compact }: { page: string; compact: boolean }) {
  const prefix = useId();
  const fill = (name: string) => `url(#${prefix}-${name})`;
  return (
    <Svg width="100%" height="100%" viewBox="0 0 400 310" preserveAspectRatio="none">
      <Defs>
        {ridgeColors.map(([top, bottom, color, mist], index) => (
          <LinearGradient id={`${prefix}-ridge-${index}`} key={top} x1={0} y1={top} x2={0} y2={bottom} gradientUnits="userSpaceOnUse">
            <Stop offset={0} stopColor={color} />
            <Stop offset={1} stopColor={mist} />
          </LinearGradient>
        ))}
        <LinearGradient id={`${prefix}-sky`} x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset={0} stopColor="#C1DDF1" />
          <Stop offset={0.44} stopColor="#E5F0F7" />
          <Stop offset={0.62} stopColor="#F7F4E7" />
          <Stop offset={1} stopColor="#CBDDEA" />
        </LinearGradient>
        <RadialGradient id={`${prefix}-sunlight`} cx="69.5%" cy="37%" r="40%">
          <Stop offset={0} stopColor="#FFF0CA" stopOpacity={0.98} />
          <Stop offset={0.5} stopColor="#FFF4E3" stopOpacity={0.43} />
          <Stop offset={1} stopColor="#FAF7F4" stopOpacity={0} />
        </RadialGradient>
        <LinearGradient id={`${prefix}-veil`} x1="0%" y1="30%" x2={compact ? '100%' : '88%'} y2="20%">
          <Stop offset={0} stopColor="#E3F0F8" stopOpacity={0.96} />
          <Stop offset={compact ? 0.58 : 0.42} stopColor="#E6F2F8" stopOpacity={0.88} />
          <Stop offset={0.83} stopColor="#E3F0F8" stopOpacity={compact ? 0.73 : 0.14} />
          <Stop offset={1} stopColor="#E3F0F8" stopOpacity={compact ? 0.28 : 0} />
        </LinearGradient>
        <LinearGradient id={`${prefix}-mist`} x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset={0.58} stopColor={page} stopOpacity={0} />
          <Stop offset={0.79} stopColor={page} stopOpacity={0.39} />
          <Stop offset={0.99} stopColor={page} />
        </LinearGradient>
        <LinearGradient id={`${prefix}-cloud`} x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset={0} stopColor="#FFFDF4" stopOpacity={0} />
          <Stop offset={0.55} stopColor="#FFFDF4" stopOpacity={0.75} />
          <Stop offset={1} stopColor="#FFFDF4" stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect width={400} height={310} fill={fill('sky')} />
      <Rect width={400} height={310} fill={fill('sunlight')} />
      <Circle cx={289} cy={111} r={22} fill="#FFFFF3" opacity={0.98} />
      <Path fill={fill('cloud')} d="M186 124l123-9 54 6-124 6ZM234 89L350 82 331 86Z" />
      {mountainPaths.map((path, index) => (
        <Path key={index} d={path} fill={fill(`ridge-${index}`)} />
      ))}
      <G fill="#F1F7F9">
        <Path opacity={0.27} d="M0 185Q218 221 368 178Q210 215 0 223Z" />
        <Path opacity={0.24} d="M370 151l-123 24-39 11 66-12z" />
        <Path opacity={0.39} d="M141 224 Q282 220 353 197 Q284 223 246 228Z" />
        <Path opacity={0.3} d="M308 240l88-30-77 29-75 12-78 8z" />
      </G>
      <Rect width={400} height={310} fill={fill('veil')} />
      <Path fill="none" stroke="#4C6A7D" strokeWidth={1.1} strokeLinecap="round" d="M208 106q3-.6 6 2 2-4 6-4m10-9q2.5.3 4 2 3-3 5-3m-5 20q1.8 0 3 2 1.3-2.5 4-3" />
      <Rect width={400} height={310} fill={fill('mist')} />
    </Svg>
  );
}

function VioletPlate({ page, compact }: { page: string; compact: boolean }) {
  const prefix = useId();
  const id = (name: string) => `${prefix}-${name}`;
  const fill = (name: string) => `url(#${id(name)})`;
  const link = (name: string) => `#${id(name)}`;
  const low = '#16121F';
  const iron = '#342E43';
  const high = '#786D8A';
  const metal = '#A9A4BC';
  const slot = '#100C1A';
  return (
    <Svg width="100%" height="100%" viewBox="0 0 296 286">
      <Defs>
        <LinearGradient id={id('edge')} x1="40%" y1="0%" x2="60%" y2="100%">
          <Stop offset={0} stopColor={low} /><Stop offset={0.09} stopColor={metal} />
          <Stop offset={0.21} stopColor={iron} /><Stop offset={0.48} stopColor={low} />
          <Stop offset={0.86} stopColor="#09070F" /><Stop offset={1} stopColor={iron} />
        </LinearGradient>
        <LinearGradient id={id('steel')} x1="0%" y1="0%" x2="70%" y2="100%">
          <Stop offset={0} stopColor="#C0BCC9" /><Stop offset={0.21} stopColor="#6B6379" />
          <Stop offset={0.41} stopColor="#181321" /><Stop offset={0.53} stopColor="#514961" />
          <Stop offset={0.72} stopColor="#D3CCDE" /><Stop offset={0.85} stopColor="#7C7389" />
          <Stop offset={1} stopColor="#2A2631" />
        </LinearGradient>
        <LinearGradient id={id('highlight')} x1="80%" y1="0%" x2="18%" y2="100%">
          <Stop offset={0} stopColor={metal} /><Stop offset={0.21} stopColor={iron} />
          <Stop offset={0.65} stopColor={low} /><Stop offset={1} stopColor={iron} />
        </LinearGradient>
        <LinearGradient id={id('rim')} x1="0%" y1="0%" x2="64%" y2="100%">
          <Stop offset={0} stopColor="#F7E5FF" /><Stop offset={0.6} stopColor="#C2A1FF" /><Stop offset={1} stopColor="#8663DB" />
        </LinearGradient>
        <RadialGradient id={id('matte')} cx="65%" cy="9%" r="89%">
          <Stop offset={0} stopColor={high} /><Stop offset={0.62} stopColor={iron} /><Stop offset={1} stopColor={low} />
        </RadialGradient>
        <RadialGradient id={id('shadow')} cx="50%" cy="50%" r="50%">
          <Stop offset={0} stopColor="#0D0914" stopOpacity={0.7} /><Stop offset={1} stopColor="#0D0914" stopOpacity={0} />
        </RadialGradient>
        <LinearGradient id={id('veil')} x1="0%" y1="0%" x2="100%" y2="0%">
          <Stop offset={0} stopColor={page} />
          <Stop offset={compact ? 0.52 : 0.37} stopColor={page} stopOpacity={compact ? 0.86 : 0.28} />
          <Stop offset={compact ? 0.89 : 0.7} stopColor={page} stopOpacity={0} />
        </LinearGradient>
        <Path id={id('slot')} d="M-54-72 Q0-109 54-72 Q62-64 52-53 L40-41 Q33-35 22-40 Q0-50-22-40 Q-33-35-40-41 L-52-53 Q-62-64-54-72Z" />
        <G id={id('grip')}>
          <Use href={link('slot')} y={2} fill={high} /><Use href={link('slot')} fill={slot} />
          <Path d="M-54-70 Q-18-84 12-66 Q25-60 17-45 L23-41 Q34-36 40-42 L53-55 Q62-66 53-71 Q0-108-54-70" fill={fill('edge')} />
        </G>
        <G id={id('plate')}>
          <Circle r={128} fill={fill('edge')} />
          <Path d="M0-128H-31V128H0A128 128 0 0 0 0-128Z" fill={fill('edge')} />
          <Circle cx={-31} r={128} fill={fill('highlight')} />
          <Circle cx={-31} r={125} fill={fill('matte')} />
          <Circle cx={-31} r={116} stroke={low} strokeWidth={4} fill="none" />
          <Circle cx={-31} r={114} stroke={fill('rim')} strokeWidth={2.6} fill="none" />
          <Circle cx={-31} r={102} fill={slot} />
          <Circle cx={-31} cy={2} r={100} fill={fill('matte')} />
        </G>
      </Defs>
      <Ellipse cx={173} cy={257} rx={120} ry={19} fill={fill('shadow')} />
      <G transform="translate(177 146) rotate(24) scale(.77 1)">
        <Use href={link('plate')} x={38} opacity={0.93} />
        <Use href={link('plate')} />
        <G transform="translate(-31 0) rotate(-14)">
          {[42, 162, 282].map((angle) => <Use key={angle} href={link('grip')} transform={`rotate(${angle})`} />)}
          <Circle r={39} fill={low} stroke={fill('highlight')} strokeWidth={3} />
          <Circle r={31} fill={fill('steel')} />
          <Circle r={23} stroke="#D2CDDF" strokeWidth={1} fill={slot} />
          <Path d="M-14-18A23 23 0 1 1 14 18 Q24-7-14-18Z" fill={fill('steel')} opacity={0.5} />
          <G transform="rotate(-18)" fill="#E5D4FF" textAnchor="middle" fontWeight="900">
            <Text y={-64} fontSize={29}>20</Text>
            <Text y={-50} fontSize={12} letterSpacing={2}>KG</Text>
            <Text transform="rotate(120)" y={-62} fontSize={20} letterSpacing={1.5}>ATLAS</Text>
            <Text transform="rotate(240)" y={-62} fontSize={20} letterSpacing={1}>力迹</Text>
          </G>
        </G>
      </G>
      <Rect width={296} height={286} fill={fill('veil')} />
    </Svg>
  );
}

export function HomeArtwork({ theme, width, compact }: { theme: AppearanceTheme; width: number; compact: boolean }) {
  const fadeId = `${useId()}-bottom`;
  const dark = theme.scheme === 'dark';
  const plateWidth = Math.min(280, width * (compact ? 0.53 : 0.65));
  return (
    <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.frame}>
      {dark ? (
        <View style={[styles.plate, { width: plateWidth, height: plateWidth * (286 / 296) }, compact && styles.compactPlate]}>
          <VioletPlate page={theme.colors.page} compact={compact} />
        </View>
      ) : (
        <View style={{ height: Math.min(320, width * 0.79), opacity: compact ? 0.88 : 1 }}>
          <MountainDawn page={theme.colors.page} compact={compact} />
        </View>
      )}
      <View style={styles.fade}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id={fadeId} x1="0%" y1="0%" x2="0%" y2="100%">
              <Stop offset={0} stopColor={theme.colors.page} stopOpacity={0} />
              <Stop offset={0.5} stopColor={theme.colors.page} stopOpacity={0.53} />
              <Stop offset={1} stopColor={theme.colors.page} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${fadeId})`} />
        </Svg>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  plate: { position: 'absolute', top: 38, right: -24, transform: [{ rotate: '-5deg' }] },
  compactPlate: { right: -36, opacity: 0.8 },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 66 },
});
