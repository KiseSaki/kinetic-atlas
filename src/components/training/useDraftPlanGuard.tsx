import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WorkoutDraftConflictError } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, typography } = appearanceTokens;

type PlanChange = (discardDraftId?: string) => void;

export function useDraftPlanGuard(onError: (message: string | null) => void, onConflict?: () => void) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const [blocked, setBlocked] = useState<{ action: PlanChange; draftId: string } | null>(null);
  const secondaryButton = [styles.button, { borderColor: colors.controlBorder }];

  const changePlan = (action: PlanChange, discardDraftId?: string) => {
    onError(null);
    try {
      action(discardDraftId);
    } catch (error) {
      if (error instanceof WorkoutDraftConflictError) {
        onConflict?.();
        setBlocked({ action, draftId: error.draftId });
      } else {
        onError(error instanceof Error ? error.message : '无法修改计划，请重试。');
      }
    }
  };

  const draftConflictDialog = (
    <Modal transparent visible={blocked !== null} animationType="fade" onRequestClose={() => setBlocked(null)}>
      <View style={[styles.backdrop, { backgroundColor: colors.scrim }]}>
        <View accessibilityViewIsModal style={[styles.dialog, { backgroundColor: colors.surfaceRaised }]}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>有一份训练草稿</Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>这项操作会影响当前草稿。你可以继续原训练，或放弃草稿后执行。</Text>
          <Pressable accessibilityRole="button" style={secondaryButton} onPress={() => {
            setBlocked(null);
            router.push('/workout/active');
          }}><Text style={[typography.body, { color: colors.actionPrimary }]}>继续原训练</Text></Pressable>
          <Pressable accessibilityRole="button" style={[styles.button, { borderColor: colors.danger }]} onPress={() => {
            if (!blocked) return;
            setBlocked(null);
            changePlan(blocked.action, blocked.draftId);
          }}><Text style={[typography.body, { color: colors.danger }]}>放弃草稿并继续</Text></Pressable>
          <Pressable accessibilityRole="button" style={secondaryButton} onPress={() => setBlocked(null)}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>取消</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );

  return { changePlan, draftConflictDialog };
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  dialog: { width: '100%', maxWidth: 440, gap: spacing.md, padding: spacing.xl, borderRadius: radii.modal },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', padding: spacing.sm, borderRadius: radii.control, borderWidth: 1 },
});
