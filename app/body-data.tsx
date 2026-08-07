import { useRouter } from 'expo-router';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { NumericWheelPicker } from '@/components/NumericWheelPicker';
import { Screen } from '@/components/Screen';
import { SummaryStat } from '@/components/shared/SummaryStat';
import { WeightLineChart, WeightTrendCard } from '@/components/shared/WeightCharts';
import { calculateBMI, formatBMI, latestWeight, weightChange, weightTrend } from '@/services/body-weight-service';
import { useUserStore } from '@/stores/user-store';
import { colors, radii, spacing, typography } from '@/theme/tokens';

export default function BodyDataScreen() {
  const router = useRouter();
  const profile = useUserStore((state) => state.profile);
  const updateProfile = useUserStore((state) => state.updateProfile);
  const bodyWeightRecords = useUserStore((state) => state.bodyWeightRecords);
  const addBodyWeight = useUserStore((state) => state.addBodyWeight);
  const deleteBodyWeight = useUserStore((state) => state.deleteBodyWeight);
  const [weightValue, setWeightValue] = useState<number | undefined>(undefined);

  const now = new Date();
  const weightLatest = latestWeight(bodyWeightRecords);
  const recordWeight = weightValue ?? weightLatest?.weightKg;
  const bmi = calculateBMI(weightLatest?.weightKg ?? 0, profile.heightCm);
  const changeData = weightChange(bodyWeightRecords);
  const trend30 = weightTrend(bodyWeightRecords, 30, now);
  const trend90 = weightTrend(bodyWeightRecords, 90, now);
  const sortedRecords = [...bodyWeightRecords].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, 20);

  return (
    <Screen scroll contentStyle={styles.content}>
      <View style={styles.nav}>
        <Pressable accessibilityLabel="返回" onPress={() => router.back()} style={styles.back}><ArrowLeft color={colors.text} size={21} /></Pressable>
        <Text style={styles.navTitle}>身体数据</Text>
        <View style={styles.navSpace} />
      </View>

      <Text style={styles.eyebrow}>BODY DATA</Text>
      <Text style={styles.title}>身体数据</Text>

      {/* 摘要 */}
      <View style={{ marginTop: spacing.xl }}>
        <WeightTrendCard latest={weightLatest} bmi={bmi} change={changeData} trend={trend30} />
      </View>

      <View style={styles.summaryRow}>
        <SummaryStat label="最新体重" value={weightLatest ? `${weightLatest.weightKg} kg` : '-'} />
        <SummaryStat label="BMI" value={formatBMI(bmi)} />
        <SummaryStat label="体重变化" value={changeData ? `${changeData.change > 0 ? '+' : ''}${changeData.change} kg` : '-'} />
      </View>
      <Text style={styles.hint}>BMI 仅作参考，不构成医学诊断。</Text>

      {/* 记录体重 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>记录体重</Text>
        <NumericWheelPicker
          label="记录体重"
          unit="kg"
          value={weightValue}
          min={20}
          max={300}
          step={0.1}
          initialValue={weightLatest?.weightKg ?? 70}
          onChange={setWeightValue}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: recordWeight === undefined }}
          disabled={recordWeight === undefined}
          onPress={() => {
            if (recordWeight === undefined) return;
            addBodyWeight(recordWeight, 'manual');
          }}
          style={[styles.addButton, recordWeight === undefined && styles.buttonDisabled]}
        >
          <Plus color={colors.ink} size={16} />
          <Text style={styles.addText}>记录体重</Text>
        </Pressable>
      </View>

      {/* 身高与年龄快捷修改 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>身高与年龄</Text>
        <Text style={styles.sectionHint}>身高用于计算 BMI，年龄仅供 AI 计划生成参考。</Text>
        <View style={styles.wheelRow}>
          <NumericWheelPicker label="身高" unit="cm" value={profile.heightCm} min={100} max={250} initialValue={170} onChange={(value) => updateProfile({ heightCm: value })} />
          <NumericWheelPicker label="年龄" unit="岁" value={profile.age} min={10} max={100} initialValue={25} onChange={(value) => updateProfile({ age: value })} />
        </View>
      </View>

      {/* 90 天趋势 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>近 90 天体重趋势</Text>
        {trend90.some((point) => point.weightKg !== null) ? (
          <WeightLineChart points={trend90} />
        ) : (
          <Text style={styles.emptyText}>还没有体重记录，记录后这里会显示趋势。</Text>
        )}
      </View>

      {/* 历史记录 */}
      {sortedRecords.length ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>历史记录</Text>
          <View style={styles.historyList}>
            {sortedRecords.map((record) => (
              <View key={record.id} style={styles.historyRow}>
                <View>
                  <Text style={styles.historyWeight}>{record.weightKg} kg</Text>
                  <Text style={styles.historyDate}>{record.localDate} · {record.source === 'workout' ? '训练后' : record.source === 'onboarding' ? '引导' : '手动'}</Text>
                </View>
                <Pressable accessibilityLabel="删除记录" onPress={() => deleteBodyWeight(record.id)} style={styles.deleteButton}>
                  <Trash2 color={colors.danger} size={16} />
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  nav: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navTitle: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  navSpace: { width: 42 },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.display, color: colors.text, fontSize: 31, marginTop: 4 },
  summaryRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  hint: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: spacing.sm },
  section: { marginTop: spacing.xxl },
  sectionTitle: { ...typography.title, color: colors.text, fontSize: 18, marginBottom: spacing.md },
  sectionHint: { ...typography.body, color: colors.textDim, fontSize: 11, marginBottom: spacing.md },
  addButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, height: 40, marginTop: spacing.md, borderRadius: radii.sm, backgroundColor: colors.signal },
  addText: { ...typography.label, color: colors.ink, fontSize: 12 },
  buttonDisabled: { opacity: 0.45 },
  wheelRow: { flexDirection: 'row', gap: spacing.lg },
  emptyText: { ...typography.body, color: colors.textDim, fontSize: 13, lineHeight: 20 },
  historyList: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, overflow: 'hidden' },
  historyRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: colors.border },
  historyWeight: { ...typography.data, color: colors.text, fontSize: 15 },
  historyDate: { ...typography.body, color: colors.textDim, fontSize: 10, marginTop: 2 },
  deleteButton: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
});
