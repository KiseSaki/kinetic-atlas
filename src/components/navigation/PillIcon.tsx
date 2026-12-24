import Svg, { Path } from 'react-native-svg';
import { pillIconArt } from './pill-icon-art';
import type { PillPage } from './pill-geometry';

export function PillIcon({ page, color, size }: { page: PillPage; color: string; size: number }) {
  const art = pillIconArt[page];
  return (
    <Svg height={size} width={size} viewBox="0 0 24 24">
      <Path d={art.path} transform={art.rotation === -45 ? 'translate(12 12) rotate(-45)' : undefined} fill={color} fillRule={art.fillRule} />
    </Svg>
  );
}
