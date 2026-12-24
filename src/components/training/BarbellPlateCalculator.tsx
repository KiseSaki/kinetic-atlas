import { Check, Circle, Plus, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View, type ScrollView } from 'react-native';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { solveBarbellPlates, type BarbellLoad, type BarbellLoadChoice, type BarbellPlateInput } from '@/services/barbell-plate-service';
import { parseWorkoutNumberInput } from '@/services/workout-number-input';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { useWorkoutKeyboardInset } from './use-workout-position';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;
const displayWeight = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 10, useGrouping: false });
const loadLabels: Record<BarbellLoadChoice, string> = { exact: '精确达到目标', lower: '较轻可达', upper: '较重可达' };
type PlateFields = { id: number; weight: string; count: string };
type SolvedPlates = Extract<ReturnType<typeof solveBarbellPlates>, { status: 'ready' }>;
type ApplyLoad = (input: BarbellPlateInput, choice: BarbellLoadChoice) => string | undefined;

export function BarbellPlateCalculator({ targetText = '', onApply, onResultLayout }: {
  targetText?: string;
  onApply?: ApplyLoad;
  onResultLayout?: (y: number) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [target, setTarget] = useState(targetText);
  const [bar, setBar] = useState('');
  const [stock, setStock] = useState<PlateFields[]>([{ id: 0, weight: '', count: '' }]);
  const [solution, setSolution] = useState<{ input: BarbellPlateInput; result: SolvedPlates } | null>(null);
  const [selected, setSelected] = useState<BarbellLoadChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newId = useRef(1);
  const reveal = useRef(false);

  const resetResult = () => {
    setSolution(null);
    setSelected(null);
    setError(null);
  };
  const updatePlate = (id: number, field: 'weight' | 'count', value: string) => {
    setStock((prior) => prior.map((item) => item.id === id ? { ...item, [field]: value } : item));
    resetResult();
  };
  const calculate = () => {
    const targetKg = parseWorkoutNumberInput(target, 'weightKg');
    const barKg = parseWorkoutNumberInput(bar, 'weightKg');
    if (targetKg.kind !== 'value' || barKg.kind !== 'value') {
      setError(targetKg.kind !== 'value' ? '请用公斤填写有效的目标总重量。' : '请用公斤填写有效的杠铃杆重量。');
      return;
    }
    const plates: BarbellPlateInput['plates'][number][] = [];
    for (const [index, item] of stock.entries()) {
      if (!item.weight.trim() && !item.count.trim()) continue;
      const weightKg = parseWorkoutNumberInput(item.weight, 'weightKg');
      const count = parseWorkoutNumberInput(item.count, 'weightKg');
      if (weightKg.kind !== 'value' || weightKg.value <= 0 || count.kind !== 'value' || !Number.isSafeInteger(count.value)) {
        setError(`第 ${index + 1} 项需填写大于 0 的单片重量（kg）和非负整数的可用总片数。`);
        return;
      }
      plates.push({ weightKg: weightKg.value, count: count.value });
    }
    const input = { targetKg: targetKg.value, barKg: barKg.value, plates };
    const result = solveBarbellPlates(input);
    if (result.status === 'blocked') {
      setError(result.message);
      return;
    }
    Keyboard.dismiss();
    setError(null);
    setSelected(null);
    reveal.current = true;
    setSolution({ input, result });
  };

  const apply = () => {
    if (!onApply || !solution || !selected) return;
    const message = onApply(solution.input, selected);
    if (message) setError(message);
  };

  return (
    <View style={styles.form}>
      <View style={styles.fields}>
        <PlateField label="目标总重量（kg）" value={target} onChange={(value) => { setTarget(value); resetResult(); }} />
        <PlateField label="杠铃杆重量（kg）" value={bar} onChange={(value) => { setBar(value); resetResult(); }} />
      </View>
      <SurfaceGroup style={styles.stockList}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>杠铃片</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>总片数为左右两侧合计。</Text>
        {stock.map((item, index) => (
          <View key={item.id} style={[styles.stock, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider }]}>
            {stock.length > 1 && (
              <View style={styles.stockHeading}>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>第 {index + 1} 项</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`移除第 ${index + 1} 项杠铃片`} onPress={() => {
                  setStock((prior) => prior.filter(({ id }) => id !== item.id));
                  resetResult();
                }} style={styles.touch}>
                  <X size={18} color={colors.textSecondary} accessible={false} />
                </Pressable>
              </View>
            )}
            <View style={styles.fields}>
              <PlateField label="单片重量（kg）" accessibilityLabel={`第 ${index + 1} 项单片重量（kg）`}
                value={item.weight} onChange={(value) => updatePlate(item.id, 'weight', value)} />
              <PlateField label="可用总片数" accessibilityLabel={`第 ${index + 1} 项可用总片数`}
                value={item.count} onChange={(value) => updatePlate(item.id, 'count', value)} integer />
            </View>
          </View>
        ))}
        <Pressable accessibilityRole="button" style={styles.addPlate} onPress={() => {
          const id = newId.current++;
          setStock((prior) => [...prior, { id, weight: '', count: '' }]);
          resetResult();
        }}><Plus size={18} color={colors.actionPrimary} accessible={false} />
          <Text style={[styles.link, { color: colors.actionPrimary }]}>添加杠铃片规格</Text>
        </Pressable>
      </SurfaceGroup>
      <ActionButton tone={solution ? 'secondary' : 'primary'} onPress={calculate}>计算配重</ActionButton>
      {error && !solution ? <PlanFeedback error message={error} /> : null}
      {solution ? (
        <View style={styles.form} onLayout={(event) => {
          if (reveal.current) {
            reveal.current = false;
            onResultLayout?.(event.nativeEvent.layout.y);
          }
        }}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>配重结果</Text>
          {solution.result.notices.map((notice) => <Text key={notice} style={[typography.supporting, { color: colors.textSecondary }]}>{notice}</Text>)}
          {onApply ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>选择一个可达重量，再确认填入此组。</Text> : null}
          <View accessibilityRole={onApply ? 'radiogroup' : undefined} style={styles.form}>
            {(solution.result.exact ? ['exact'] as const : ['lower', 'upper'] as const).map((choice) => {
              const load = solution.result[choice];
              if (!load) return <Text key={choice} style={[typography.supporting, { color: colors.textSecondary }]}>
                {choice === 'lower' ? '库存内没有更轻的对称配重。' : '库存内没有更重的对称配重。'}
              </Text>;
              return <LoadOption key={choice} choice={choice} load={load} barKg={solution.input.barKg}
                selected={selected === choice} {...(onApply ? { onPress: () => { setSelected(choice); setError(null); } } : {})}
              />;
            })}
          </View>
          {error ? <PlanFeedback error message={error} /> : null}
          {onApply ? <ActionButton tone="primary" disabled={!selected} onPress={apply}>确认填入此组重量</ActionButton> : null}
        </View>
      ) : null}
    </View>
  );
}

function LoadOption({ choice, load, barKg, selected, onPress }: {
  choice: BarbellLoadChoice; load: BarbellLoad; barKg: number; selected: boolean; onPress?: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const total = `${displayWeight.format(load.totalKg)} kg`;
  const perSide = load.platesPerSide.reduce((sum, { weightKg, count }) => sum + weightKg * count, 0);
  const lineup = load.platesPerSide.map(({ weightKg, count }) => `${displayWeight.format(weightKg)} kg × ${count} 片`);
  const delta = load.deltaKg === 0 ? '' : `比目标${load.deltaKg < 0 ? '轻' : '重'} ${displayWeight.format(Math.abs(load.deltaKg))} kg`;
  const style = [styles.load, { backgroundColor: selected ? colors.surfaceInset : colors.surfaceRaised,
    borderColor: selected ? colors.actionPrimary : 'transparent' }];
  const body = (
    <>
      <View style={styles.loadHeading}>
        <Text style={[styles.title, styles.flex, { color: colors.textPrimary }]}>{loadLabels[choice]} · {total}</Text>
        {onPress ? selected ? <Check color={colors.actionPrimary} size={18} /> : <Circle color={colors.controlBorder} size={18} /> : null}
      </View>
      {delta ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{delta}</Text> : null}
      <Text style={[typography.body, { color: colors.textPrimary }]}>每侧 · {lineup.length ? lineup.join('、') : '无需加片'}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        每侧 {displayWeight.format(perSide)} kg（{load.plateCountPerSide} 片） · 杆重 {displayWeight.format(barKg)} kg
      </Text>
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} aria-checked={selected} onPress={onPress}
      style={({ pressed }) => [style, pressed && styles.pressed]}>{body}</Pressable>
  ) : <View style={style}>{body}</View>;
}

function PlateField({ label, accessibilityLabel, value, onChange, integer = false }: {
  label: string; accessibilityLabel?: string; value: string; onChange: (value: string) => void; integer?: boolean;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  return (
    <View style={styles.field}>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
      <TextInput accessibilityLabel={accessibilityLabel ?? label} inputMode={integer ? 'numeric' : 'decimal'}
        keyboardAppearance={scheme} value={value} onChangeText={onChange}
        style={[styles.input, { backgroundColor: colors.page, borderColor: colors.controlBorder, color: colors.textPrimary }]}
      />
    </View>
  );
}

export function BarbellPlateCalculatorModal({ targetText, onApply, onClose, groupName }: {
  targetText: string; onApply: ApplyLoad; onClose: () => void; groupName: string;
}) {
  const { theme: { colors } } = useAppearance();
  const { width } = useWindowDimensions();
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const keyboardInset = useWorkoutKeyboardInset();
  const scroll = useRef<ScrollView>(null);
  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" onRequestClose={onClose}>
      <Screen modal scroll layout="standard" scrollRef={scroll} style={{ marginBottom: keyboardInset }} contentStyle={styles.dialog}
        scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardShouldPersistTaps: 'handled', keyboardDismissMode: 'on-drag' }}
        header={(
          <View style={[styles.header, { paddingHorizontal: gutter }]}>
            <Text accessibilityRole="header" style={[styles.title, styles.flex, { color: colors.textPrimary }]}>杠铃配重计算器</Text>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.touch}>
              <Text style={[styles.link, { color: colors.actionPrimary }]}>关闭</Text>
            </Pressable>
          </View>
        )}
      >
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{groupName}</Text>
        <BarbellPlateCalculator targetText={targetText} onApply={onApply}
          onResultLayout={(y) => scroll.current?.scrollTo({ y, animated: false })}
        />
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  title: typography.section,
  flex: { flex: 1, minWidth: 0 },
  touch: { minHeight: touchTargets.android, minWidth: touchTargets.minimum, alignItems: 'center', justifyContent: 'center' },
  link: { ...typography.supporting, fontWeight: '600' },
  stockList: { padding: spacing.lg, gap: spacing.xs },
  stock: { paddingVertical: spacing.sm, gap: spacing.xs },
  addPlate: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  stockHeading: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  field: { flexBasis: 108, flexGrow: 1, minWidth: 0, gap: spacing.xs },
  input: { ...typography.body, minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.sm },
  load: { borderWidth: 1, borderRadius: radii.panel, padding: spacing.md, gap: spacing.xs },
  loadHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pressed: { opacity: 0.72 },
  header: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', minHeight: touchTargets.android,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.lg },
  dialog: { gap: spacing.md },
});
