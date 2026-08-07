import { useRouter } from 'expo-router';
import { ChevronRight, Info } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { MuscleMap } from '@/components/MuscleMap';
import { Screen } from '@/components/Screen';
import { muscleTaxonomy } from '@/data';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function MusclesScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [side, setSide] = useState<'front' | 'back'>('front');
  const visible = muscleTaxonomy.filter((item) => item.side === side);
  return (
    <Screen scroll contentStyle={styles.content}>
      <Text style={styles.eyebrow}>MUSCLE ATLAS</Text>
      <Text style={styles.title}>肌群图谱</Text>
      <Text style={styles.intro}>从训练区域进入，再根据目标、经验和器械条件选择更合适的动作。</Text>

      <View style={[styles.grid, width >= 760 && styles.gridWide]}>
        <View style={styles.map}><MuscleMap onRegionPress={(id) => router.push(`/muscle/${id}`)} onSideChange={setSide} side={side} /></View>
        <View style={styles.list}>
          <View style={styles.note}><Info color={colors.cyan} size={16} /><Text style={styles.noteText}>细分肌束来自独立的动作知识增强层，未覆盖原始数据字段。</Text></View>
          {visible.map((muscle) => (
            <Pressable accessibilityRole="button" accessibilityLabel={`查看${muscle.zh}肌群`} key={muscle.id} onPress={() => router.push(`/muscle/${muscle.id}`)} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              <View style={styles.index}><Text style={styles.indexText}>{String(visible.indexOf(muscle) + 1).padStart(2, '0')}</Text></View>
              <View style={styles.copy}><Text style={styles.name}>{muscle.zh}</Text><Text style={styles.en}>{muscle.en} · {muscle.location}</Text></View>
              <ChevronRight color={colors.textDim} size={18} />
            </Pressable>
          ))}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 32, marginTop: 4 },
  intro: { ...typography.body, color: colors.textMuted, fontSize: 14, lineHeight: 21, marginTop: spacing.sm, maxWidth: 520 },
  grid: { marginTop: spacing.xl, gap: spacing.md },
  gridWide: { flexDirection: 'row', alignItems: 'flex-start' },
  map: { minWidth: 280 },
  list: { flex: 1.14, minWidth: 300, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: spacing.lg },
  note: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  noteText: { ...typography.body, color: colors.textMuted, fontSize: 11, lineHeight: 16, flex: 1 },
  row: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  index: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  indexText: { ...typography.data, color: colors.signal, fontSize: 10 },
  copy: { flex: 1 },
  name: { ...typography.label, color: colors.text, fontSize: 14 },
  en: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 3 },
  pressed: { opacity: 0.68 },
});
