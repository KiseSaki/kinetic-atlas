import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { StyleSheet, type ViewProps } from 'react-native';
import Animated, { useAnimatedProps } from 'react-native-reanimated';
import type { PillGlassScreenLayout, PillLiveBackdropProps } from './PillLiveGlass';

interface SourceProps extends ViewProps {
  sourceKey: string;
}

interface LensProps {
  lensX: number;
  lensWidth: number;
  lensHeight: number;
  pressure: number;
}

function loadGlassViews() {
  // 旧客户端和 Expo Go 不注册自定义视图，直接保留普通页面和静态后景。
  if (!requireOptionalNativeModule('LijiGlassSource') || !requireOptionalNativeModule('LijiGlassBackdrop')) return null;

  return {
    Source: requireNativeView<SourceProps>('LijiGlassSource'),
    Backdrop: Animated.createAnimatedComponent(requireNativeView<SourceProps & Partial<LensProps>>('LijiGlassBackdrop')),
  };
}

const views = loadGlassViews();
const Source = views?.Source;
const Backdrop = views?.Backdrop;

export const pillGlassScreenLayout: PillGlassScreenLayout | undefined = Source
  ? ({ route, children }) => <Source sourceKey={route.key} style={styles.source}>{children}</Source>
  : undefined;

export const PillLiveBackdrop = Backdrop ? function LiveBackdrop({ sourceKey, lens, refractionEnabled }: PillLiveBackdropProps) {
  const animatedProps = useAnimatedProps<LensProps>(() => {
    const { center, halfWidth, halfHeight, pressure } = lens.value;
    return {
      lensX: center,
      lensWidth: halfWidth * 2,
      lensHeight: halfHeight * 2,
      pressure: refractionEnabled ? pressure : 0,
    };
  });

  return <Backdrop sourceKey={sourceKey} animatedProps={animatedProps} style={StyleSheet.absoluteFill} />;
} : null;

const styles = StyleSheet.create({ source: { flex: 1 } });
