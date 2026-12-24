import type { ComponentType, ReactElement } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import type { PillLensFrame } from './pill-glass';

export interface PillLiveBackdropProps {
  sourceKey: string;
  lens: SharedValue<PillLensFrame>;
  refractionEnabled: boolean;
}

export type PillGlassScreenLayout = (props: { route: { key: string }; children: ReactElement }) => ReactElement;

export const pillGlassScreenLayout: PillGlassScreenLayout | undefined = undefined;
export const PillLiveBackdrop: ComponentType<PillLiveBackdropProps> | null = null;
