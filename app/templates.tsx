import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { filterTemplatesByGoal, PLAN_TEMPLATES, type TemplateGoal } from '@/services/template-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;
const goals = [{ id: 'hypertrophy', label: '增肌' }, { id: 'strength', label: '力量' }, { id: 'beginner', label: '新手' }] as const;

export default function TemplatesScreen() {
  const router = useRouter();
  const { goal, templateId } = useLocalSearchParams<{ goal?: string; templateId?: string }>();
  const { theme: { colors } } = useAppearance();
  const profile = useUserStore((state) => state.profile);
  const [selectedGoal, setSelectedGoal] = useState<TemplateGoal>(() => {
    if (goal === 'hypertrophy' || goal === 'strength' || goal === 'beginner') return goal;
    return profile.goal === 'strength' || profile.goal === 'beginner' ? profile.goal : 'hypertrophy';
  });
  const [selectedTemplate, setSelectedTemplate] = useState<string | undefined>(templateId);
  const selectedCard = useRef<View>(null);
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'web') return;
    const frame = requestAnimationFrame(() => selectedCard.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []));

  const templates = useMemo(() => filterTemplatesByGoal(PLAN_TEMPLATES, selectedGoal).sort((left, right) =>
    Number(right.splitCount === profile.preferredSplitCount) - Number(left.splitCount === profile.preferredSplitCount)),
  [profile.preferredSplitCount, selectedGoal]);

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title="计划模板" onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/plans'); }} style={styles.heading} />
      <View style={styles.goalPicker}>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>训练目标 · 偏好每轮 {profile.preferredSplitCount} 练</Text>
        <View style={styles.chips}>
          {goals.map(({ id, label }) => {
            const selected = selectedGoal === id;
            return <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked: selected }} aria-checked={selected} onPress={() => {
              if (selected) return;
              setSelectedGoal(id);
              setSelectedTemplate(undefined);
            }} style={[styles.chip, { backgroundColor: selected ? colors.actionPrimary : colors.surfaceRaised }]}>
              <Text style={[typography.label, { color: selected ? colors.onActionPrimary : colors.textSecondary }]}>{label}</Text>
            </Pressable>;
          })}
        </View>
      </View>
      <SurfaceGroup>
        {templates.map((template, index) => {
          const selected = selectedTemplate === template.id;
          return <Pressable ref={selected ? selectedCard : undefined} key={template.id} accessibilityRole="button" accessibilityState={{ selected }}
            onPress={() => {
              setSelectedTemplate(template.id);
              router.push({ pathname: '/templates/preview', params: { templateId: template.id, goal: selectedGoal, from: 'templates' } });
            }} style={({ pressed }) => [styles.row, index > 0 && styles.divided, { borderColor: colors.divider },
              (selected || pressed) && { backgroundColor: colors.surfaceInset }]}>
            <View style={styles.copy}>
              <Text style={[typography.body, styles.name, { color: colors.textPrimary }]}>{template.name}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{template.splitCount} 分化 · {template.sessions.map(({ name }) => name).join(' · ')}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>{template.description}</Text>
            </View>
            <ChevronRight size={18} color={colors.textTertiary} accessible={false} />
          </Pressable>;
        })}
      </SurfaceGroup>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  heading: { marginBottom: 0 },
  goalPicker: { gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { minHeight: touchTargets.android, borderRadius: radii.control, paddingHorizontal: spacing.lg, justifyContent: 'center' },
  row: { minHeight: layout.menuRowHeight, padding: spacing.lg, gap: spacing.md, flexDirection: 'row', alignItems: 'center' },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  name: { fontWeight: '600' },
});
