import { useRouter } from 'expo-router';
import { Pencil, Plus, Trash2 } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import { Chip } from '@/components/Chip';
import { PageHeader } from '@/components/PageHeader';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { WeightLineChart } from '@/components/shared/WeightCharts';
import { BODY_WEIGHT_SOURCE_LABELS, calculateBMI, compareBodyWeightRecordedAt, formatBMI, latestWeight, weightTrend } from '@/services/body-weight-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { BodyWeightRecord } from '@/types/body-weight';
import type { UserProfile } from '@/types/profile';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const rangeOptions = [30, 90] as const;
type BodyDetails = Pick<UserProfile, 'heightCm' | 'age' | 'gender'>;
type WeightEditor = { kind: 'new' } | { kind: 'edit'; record: BodyWeightRecord };

function parseOptional(text: string, minimum: number, maximum: number, allowDecimal = false) {
  const value = text.normalize('NFKC').trim().replace(',', '.');
  if (!value) return undefined;
  const parsed = Number(value);
  return (allowDecimal ? /^\d+(?:\.\d)?$/ : /^\d+$/).test(value) && parsed >= minimum && parsed <= maximum ? parsed : NaN;
}

function BodyInput({ label, unit, value, onChangeText, decimal = false }: {
  label: string; unit: string; value: string; onChangeText: (text: string) => void; decimal?: boolean;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  return (
    <View style={styles.field}>
      <Text style={[typography.body, { color: colors.textPrimary }]}>{label}</Text>
      <View style={styles.inputRow}>
        <TextInput accessibilityLabel={`${label}（${unit}）`} value={value} onChangeText={onChangeText}
          inputMode={decimal ? 'decimal' : 'numeric'} keyboardAppearance={scheme} placeholder="未填写" placeholderTextColor={colors.textTertiary}
          style={[styles.input, { backgroundColor: colors.page, borderColor: colors.controlBorder, color: colors.textPrimary }]} />
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{unit}</Text>
      </View>
    </View>
  );
}

function BodyEditor({ editor, profile, onClose }: { editor: WeightEditor; profile: BodyDetails; onClose: () => void }) {
  const { theme: { colors } } = useAppearance();
  const [weightText, setWeightText] = useState(editor.kind === 'edit' ? String(editor.record.weightKg) : '');
  const [heightText, setHeightText] = useState(profile.heightCm?.toString() ?? '');
  const [ageText, setAgeText] = useState(profile.age?.toString() ?? '');
  const [gender, setGender] = useState(profile.gender);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    const weight = parseOptional(weightText, 20, 300, true);
    if (Number.isNaN(weight) || (editor.kind === 'edit' && weight === undefined)) {
      setError('体重请输入 20–300 kg，最多一位小数。');
      return;
    }
    const store = useUserStore.getState();
    if (editor.kind === 'edit') {
      setSaving(true);
      const saved = weight !== undefined && await store.updateBodyWeight(editor.record, weight);
      setSaving(false);
      if (saved) onClose();
      else if (!useUserStore.getState().bodyWeightRecords.includes(editor.record)) setError('体重记录已变化，请重新打开这条记录。');
      else setError('体重修改尚未保存，请重试。');
      return;
    }
    const heightCm = parseOptional(heightText, 100, 250, true);
    const age = parseOptional(ageText, 10, 100);
    if (Number.isNaN(heightCm) || Number.isNaN(age)) {
      setError(Number.isNaN(heightCm) ? '身高请输入 100–250 cm，最多一位小数。' : '年龄请输入 10–100 的整数。');
      return;
    }
    store.updateBodyDetails({
      ...(heightCm === undefined ? {} : { heightCm }),
      ...(age === undefined ? {} : { age }),
      ...(gender === undefined ? {} : { gender }),
    });
    if (weight !== undefined) store.addBodyWeight(weight, 'manual');
    onClose();
  };
  return (
    <SurfaceGroup style={styles.panel}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>
        {editor.kind === 'edit' ? `修改 ${editor.record.localDate} 的体重` : '录入身体数据'}
      </Text>
      <BodyInput label="体重" unit="kg" value={weightText} onChangeText={setWeightText} decimal />
      {editor.kind === 'new' ? (
        <>
          <BodyInput label="身高" unit="cm" value={heightText} onChangeText={setHeightText} decimal />
          <BodyInput label="年龄" unit="岁" value={ageText} onChangeText={setAgeText} />
          <Text style={[typography.body, { color: colors.textPrimary }]}>性别</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="性别" style={styles.choices}>
            <Chip selectionRole="radio" label="未设置" selected={!gender} onPress={() => setGender(undefined)} />
            <Chip selectionRole="radio" label="男" selected={gender === 'male'} onPress={() => setGender('male')} />
            <Chip selectionRole="radio" label="女" selected={gender === 'female'} onPress={() => setGender('female')} />
          </View>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>各项均可留空。发送给 AI 的身体信息由每次发送预览决定。</Text>
        </>
      ) : null}
      {error ? <PlanFeedback error message={error} /> : null}
      <View style={styles.choices}>
        <ActionButton tone="primary" disabled={saving} onPress={() => void save()}>{saving ? '正在保存…' : editor.kind === 'edit' ? '保存体重修改' : '保存身体数据'}</ActionButton>
        <ActionButton disabled={saving} onPress={onClose}>取消</ActionButton>
      </View>
    </SurfaceGroup>
  );
}

export default function BodyDataScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const profile = useUserStore((state) => state.profile);
  const records = useUserStore((state) => state.bodyWeightRecords);
  const latest = latestWeight(records);
  const bmi = calculateBMI(latest?.weightKg ?? 0, profile.heightCm);
  const [editor, setEditor] = useState<WeightEditor | null>(() => latest || profile.heightCm || profile.age || profile.gender ? null : { kind: 'new' });
  const [range, setRange] = useState<30 | 90>(30);
  const [shown, setShown] = useState(20);
  const [deleteError, setDeleteError] = useState<string>();
  const scrollRef = useRef<ScrollView>(null);
  const points = weightTrend(records, range, new Date());
  const sorted = [...records].sort((a, b) => compareBodyWeightRecordedAt(b, a));
  const overview = [
    ...(latest ? [{ label: '最新体重', value: `${latest.weightKg.toFixed(1)} kg` }] : []),
    ...(profile.heightCm ? [{ label: '身高', value: `${profile.heightCm} cm` }] : []),
    ...(bmi !== null ? [{ label: 'BMI', value: formatBMI(bmi) }] : []),
  ];
  const openEditor = (next: WeightEditor) => {
    setEditor(next);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const deleteRecord = (record: BodyWeightRecord) => {
    const title = '删除体重记录';
    const message = `将删除 ${record.localDate} 记录的 ${record.weightKg.toFixed(1)} kg。合并或同步后，旧副本中的该条记录也会被移除。`;
    const remove = () => {
      setDeleteError(undefined);
      void useUserStore.getState().deleteBodyWeight(record.id, record).then((removed) => {
        if (!removed) setDeleteError('体重记录尚未删除，请重新查看后重试。');
      });
    };
    if (Platform.OS === 'web') {
      if (window.confirm(`${title}\n\n${message}`)) remove();
    } else Alert.alert(title, message, [{ text: '取消', style: 'cancel' }, { text: '删除记录', style: 'destructive', onPress: remove }]);
  };

  return (
    <Screen scroll layout="standard" scrollRef={scrollRef} contentStyle={styles.content}>
      <PageHeader title="身体数据" style={styles.heading} onBack={() => router.canGoBack() ? router.back() : router.replace('/profile')} />
      {overview.length ? (
        <SurfaceGroup style={styles.panel}>
          <View style={styles.metrics}>
            {overview.map(({ label, value }) => (
              <View key={label} style={styles.metric}>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>{label}</Text>
                <Text style={[typography.metric, { color: colors.textPrimary }]}>{value}</Text>
              </View>
            ))}
          </View>
          {bmi !== null ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>BMI 供体重与身高比例参考。如有健康疑问，请咨询专业人员。</Text> : null}
        </SurfaceGroup>
      ) : null}
      {editor ? <BodyEditor key={editor.kind === 'edit' ? editor.record.id : 'new'} editor={editor} profile={profile} onClose={() => setEditor(null)} />
        : <ActionButton icon={Plus} tone="primary" onPress={() => openEditor({ kind: 'new' })}>录入身体数据</ActionButton>}
      {records.length ? (
        <>
          <SurfaceGroup style={styles.panel}>
            <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>体重趋势</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>同一天取最后录入的一条，来源见下方历史。缺记录的日期留空。</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="体重趋势范围" style={styles.choices}>
              {rangeOptions.map((days) => <Chip key={days} selectionRole="radio" label={`近 ${days} 天`} selected={range === days} onPress={() => setRange(days)} />)}
            </View>
            <WeightLineChart points={points} />
          </SurfaceGroup>
          <SurfaceGroup style={styles.panel}>
            <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>历史记录</Text>
            {deleteError && <PlanFeedback error message={deleteError} />}
            {sorted.slice(0, shown).map((record, index) => (
              <View key={record.id} style={[styles.historyRow, index > 0 && styles.historyDivider, { borderTopColor: colors.divider }]}>
                <View style={styles.recordCopy}>
                  <Text style={[typography.body, { color: colors.textPrimary }]}>{record.weightKg.toFixed(1)} kg</Text>
                  <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                    {record.localDate}{record.dateFromTimestamp ? '（按旧时间戳）' : ''} · {BODY_WEIGHT_SOURCE_LABELS[record.source]}{record.revision ? ' · 已更正' : ''}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`修改 ${record.localDate} 的体重记录`}
                  onPress={() => openEditor({ kind: 'edit', record })} style={styles.rowAction}>
                  <Pencil size={18} color={colors.actionPrimary} accessible={false} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`删除 ${record.localDate} 的体重记录`}
                  onPress={() => deleteRecord(record)} style={styles.rowAction}>
                  <Trash2 size={18} color={colors.danger} accessible={false} />
                </Pressable>
              </View>
            ))}
            {shown < sorted.length ? <ActionButton onPress={() => setShown((value) => value + 20)}>显示更多记录</ActionButton> : null}
          </SurfaceGroup>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  heading: { marginBottom: 0 },
  panel: { padding: spacing.lg, gap: spacing.sm },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  metric: { minWidth: 80, flexGrow: 1, gap: spacing.xs },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  field: { gap: spacing.xs },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: { ...typography.body, borderWidth: 1, minHeight: touchTargets.android, borderRadius: radii.control, flexGrow: 1, flexBasis: 120, paddingHorizontal: spacing.sm },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
  historyDivider: { borderTopWidth: StyleSheet.hairlineWidth },
  recordCopy: { flex: 1, minWidth: 0 },
  rowAction: { minWidth: touchTargets.android, minHeight: touchTargets.android, alignItems: 'center', justifyContent: 'center' },
});
