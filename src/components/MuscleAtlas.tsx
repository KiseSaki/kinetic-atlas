import { useScrollToTop } from 'expo-router';
import { ArrowLeft, ChevronRight } from 'lucide-react-native';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { muscleTaxonomy, type MuscleTaxonomyItem } from '@/data';
import { figureHeight, type MuscleMapSide } from '@/data/muscle-figure';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { MuscleMap } from './MuscleMap';
import { MuscleTrainingPanel } from './MuscleTrainingPanel';
import { Screen } from './Screen';
import { SurfaceGroup } from './shared/SurfaceGroup';
import { FloatingTabBarContext, screenBottomPadding } from './screen-layout';

const { layout, radii, spacing, typography, touchTargets } = appearanceTokens;

type VerticalBounds = readonly [top: number, bottom: number];

// 按图形的 viewBox 计入分区和描边的完整范围，正背面和左右两侧使用相同坐标系。
const regionBounds = new Map<string, VerticalBounds>(Object.entries({
  'pectoralis-major': [105, 155], 'upper-chest': [105, 125], 'mid-chest': [119, 141], 'lower-chest': [134, 155],
  latissimus: [125, 221], trapezius: [87, 169], 'erector-spinae': [158, 228], 'front-deltoid': [111, 149],
  'side-deltoid': [110, 146], 'rear-deltoid': [110, 146], biceps: [141, 182], triceps: [141, 180],
  forearms: [176, 232], 'rectus-abdominis': [147, 233], obliques: [149, 230],
  'glute-max': [225, 278], 'glute-med': [213, 245], quadriceps: [225, 327],
  hamstrings: [269, 331], adductors: [232, 311], gastrocnemius: [332, 394],
}));

interface MuscleAtlasProps {
  active: boolean;
  selected?: MuscleTaxonomyItem | undefined;
  onBack: () => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  onBrowse: () => void;
}

function focus(control: View | null | undefined) {
  if (!control) return;
  if (Platform.OS === 'web') {
    if (control instanceof HTMLElement) control.focus({ preventScroll: true });
    else control.focus();
  } else AccessibilityInfo.sendAccessibilityEvent(control, 'focus');
}

export function MuscleAtlas({ active, selected, onBack, onClose, onSelect, onBrowse }: MuscleAtlasProps) {
  const { width, height } = useWindowDimensions();
  const { theme: { colors } } = useAppearance();
  const [side, setSide] = useState<MuscleMapSide>(selected?.side ?? 'front');
  const tabBar = useContext(FloatingTabBarContext);
  const scroll = useRef<ScrollView>(null);
  const scrollContent = useRef<View>(null);
  const canvas = useRef<View>(null);
  const backControl = useRef<View>(null);
  const closeControl = useRef<View>(null);
  const rows = useRef(new Map<string, View>());
  const viewport = useRef(0);
  const yOffset = useRef(0);
  const origin = useRef<'map' | 'list'>('map');
  const previousSelection = useRef<string | undefined>(undefined);
  const wasActive = useRef(false);
  const visibleSide = selected?.side ?? side;
  const visible = muscleTaxonomy.filter((item) => item.side === visibleSide);
  const selectedId = selected?.id;
  const overlay = tabBar?.overlayHeight ?? 0;
  useScrollToTop(scroll);

  const revealTarget = useCallback((target: View | null | undefined, bounds?: VerticalBounds, reserved = 0) => {
    const content = scrollContent.current;
    if (!content) return;
    target?.measureLayout(content, (_x, y, _width, targetHeight) => {
      const visibleHeight = viewport.current - reserved;
      if (visibleHeight <= 0 || targetHeight <= 0) return;
      const margin = spacing.sm;
      const currentY = yOffset.current;
      const start = bounds ? y + targetHeight * bounds[0] / figureHeight : y;
      const end = bounds ? y + targetHeight * bounds[1] / figureHeight : y + targetHeight;
      let nextY = currentY;
      if (end - start + margin * 2 > visibleHeight) nextY = (start + end - visibleHeight) / 2;
      else if (end > currentY + visibleHeight - margin) nextY = end - visibleHeight + margin;
      else if (start < currentY + margin) nextY = start - margin;
      if (nextY !== currentY) scroll.current?.scrollTo({ y: Math.max(0, nextY), animated: false });
    }, () => undefined);
  }, []);

  const revealSelected = useCallback(() => {
    if (!active || !selectedId) return;
    const bounds = origin.current === 'map' ? regionBounds.get(selectedId) : undefined;
    revealTarget(bounds ? canvas.current : rows.current.get(selectedId), bounds);
  }, [active, revealTarget, selectedId]);

  useEffect(() => {
    const entering = active && !wasActive.current;
    wasActive.current = active;
    if (!active) return;
    const previous = previousSelection.current;
    previousSelection.current = selectedId;
    const frame = requestAnimationFrame(() => {
      if (selectedId) {
        focus(closeControl.current);
        revealSelected();
      } else if (previous) {
        const row = rows.current.get(previous);
        focus(row);
        revealTarget(row, undefined, overlay);
      } else if (entering && Platform.OS === 'web') {
        focus(backControl.current);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [active, overlay, revealSelected, revealTarget, selectedId]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !active || !selectedId) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [active, onClose, selectedId]);

  function changeSide(next: MuscleMapSide) {
    if (next === visibleSide) return;
    setSide(next);
    if (selected) {
      previousSelection.current = undefined;
      onClose();
    }
  }

  function choose(id: string, source: 'map' | 'list') {
    origin.current = source;
    onSelect(id);
  }

  const panel = selected && (
    <View style={[styles.panelDock, { backgroundColor: colors.page, paddingHorizontal: width <= layout.compactWidth ? spacing.lg : spacing.page, paddingBottom: overlay + spacing.xs }]}>
      <MuscleTrainingPanel
        muscle={selected}
        maxHeight={Math.max(146, Math.min(324, height * 0.44))}
        onClose={onClose}
        onBrowse={onBrowse}
        closeRef={closeControl}
      />
    </View>
  );

  return (
    <Screen footer={panel}>
      <ScrollView
        ref={scroll}
        automaticallyAdjustContentInsets={false}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(event) => { yOffset.current = event.nativeEvent.contentOffset.y; }}
        onLayout={(event) => {
          viewport.current = event.nativeEvent.layout.height;
          revealSelected();
        }}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: screenBottomPadding(selected ? 0 : overlay) }]}
      >
        <View ref={scrollContent} collapsable={false} style={[styles.content, { paddingHorizontal: width <= layout.compactWidth ? spacing.lg : spacing.page }]}>
          <View style={styles.header}>
            <Pressable ref={backControl} accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} style={styles.back}>
              <ArrowLeft color={colors.actionPrimary} size={21} />
            </Pressable>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>肌群图谱</Text>
          </View>
          <View style={[styles.grid, width >= 760 && styles.gridWide]}>
            <View style={styles.map}>
              <MuscleMap
                canvasRef={canvas}
                side={visibleSide}
                primary={selectedId ? [selectedId] : []}
                onSideChange={changeSide}
                onRegionPress={(id) => choose(id, 'map')}
              />
            </View>
            <View style={styles.list}>
              <Text accessibilityRole="header" style={[typography.section, styles.listTitle, { color: colors.textPrimary }]}>{visibleSide === 'front' ? '正面' : '背面'}肌群</Text>
              <SurfaceGroup>{visible.map((muscle, index) => {
                const chosen = muscle.id === selectedId;
                return (
                  <Pressable
                    accessibilityRole="button" accessibilityLabel={`查看${muscle.zh}肌群`}
                    accessibilityState={{ selected: chosen, expanded: chosen }}
                    aria-selected={chosen}
                    aria-expanded={chosen}
                    key={muscle.id}
                    ref={(node) => {
                      if (node) rows.current.set(muscle.id, node);
                      else rows.current.delete(muscle.id);
                    }}
                    onPress={() => choose(muscle.id, 'list')}
                    style={({ pressed }) => [
                      styles.row, index > 0 && { borderTopColor: colors.divider, borderTopWidth: StyleSheet.hairlineWidth },
                      (chosen || pressed) && { backgroundColor: colors.surfaceInset },
                    ]}
                  >
                    <View style={styles.copy}>
                      <Text style={[styles.name, { color: chosen ? colors.actionPrimary : colors.textPrimary }]}>{muscle.zh}</Text>
                      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{muscle.en}</Text>
                    </View>
                    <ChevronRight color={chosen ? colors.actionPrimary : colors.textSecondary} size={16} />
                  </Pressable>
                );
              })}</SurfaceGroup>
            </View>
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: { alignItems: 'center' },
  content: { width: '100%', maxWidth: 872, paddingTop: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  back: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control },
  title: { ...typography.title, fontWeight: '800', flex: 1, minWidth: 0 },
  grid: { marginTop: spacing.lg, gap: spacing.lg },
  gridWide: { flexDirection: 'row', alignItems: 'flex-start' },
  map: { flex: 1, minWidth: 0 },
  list: { flex: 1.14, minWidth: 0, gap: spacing.sm },
  listTitle: { paddingHorizontal: spacing.sm },
  row: { minHeight: 56, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  copy: { flex: 1, minWidth: 0 },
  name: { ...typography.body, fontWeight: '600' },
  panelDock: { paddingTop: spacing.xs },
});
