import { useScrollToTop } from 'expo-router';
import { useContext, useImperativeHandle, useRef, type ComponentRef, type PropsWithChildren, type ReactNode, type Ref } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type ScrollViewProps, type ViewStyle } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useFloatingFocusClearance } from '@/hooks/use-floating-focus-clearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { FloatingTabBarContext, screenBottomPadding } from './screen-layout';

interface ScreenProps extends PropsWithChildren {
  scroll?: boolean;
  layout?: 'standard' | 'wide';
  style?: ViewStyle;
  contentStyle?: ViewStyle;
  header?: ReactNode;
  footer?: ReactNode;
  modal?: boolean;
  scrollProps?: Omit<ScrollViewProps, 'contentContainerStyle'>;
  scrollRef?: Ref<ScrollView>;
  rootRef?: Ref<ComponentRef<typeof SafeAreaView>>;
}

function TabScrollView({ ref: scrollRef, ...props }: ScrollViewProps & { ref?: Ref<ScrollView> | undefined }) {
  const ref = useRef<ScrollView>(null);
  const overlay = useContext(FloatingTabBarContext)?.overlayHeight ?? 0;
  useScrollToTop(ref);
  useFloatingFocusClearance(ref, overlay);
  useImperativeHandle(scrollRef, () => ref.current!, []);
  return <ScrollView {...props} ref={ref} />;
}

export function Screen({
  children, scroll = false, layout, style, contentStyle, header, footer, modal = false, scrollProps, scrollRef, rootRef,
}: ScreenProps) {
  const { theme } = useAppearance();
  const { width } = useWindowDimensions();
  const { spacing, layout: dimensions } = appearanceTokens;
  const horizontalPadding = width <= dimensions.compactWidth ? spacing.lg : spacing.page;
  const layoutStyle = layout && [
    styles.content,
    { maxWidth: layout === 'standard' ? dimensions.contentWidth : undefined, paddingHorizontal: horizontalPadding },
  ];
  const tabBar = useContext(FloatingTabBarContext);
  const overlay = modal ? 0 : tabBar?.overlayHeight ?? 0;
  const Scroller = tabBar && !modal ? TabScrollView : ScrollView;
  const content = (
    <SafeAreaView
      ref={rootRef}
      edges={overlay > 0 ? ['top', 'left', 'right'] : ['top', 'left', 'right', 'bottom']}
      style={[styles.flex, { backgroundColor: theme.colors.page }, style]}
    >
      {header}
      {scroll ? (
        <Scroller
          ref={scrollRef}
          automaticallyAdjustContentInsets={false}
          contentContainerStyle={[{ paddingBottom: screenBottomPadding(overlay) }, layoutStyle, contentStyle]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          {...scrollProps}
        >
          {children}
        </Scroller>
      ) : (
        <View style={[styles.flex, layoutStyle, contentStyle]}>{children}</View>
      )}
      {footer}
    </SafeAreaView>
  );
  return modal ? <SafeAreaProvider>{content}</SafeAreaProvider> : content;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { alignSelf: 'center', width: '100%', paddingTop: appearanceTokens.spacing.lg },
});
