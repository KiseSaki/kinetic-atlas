import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import type { WorkoutEntryDialogState, WorkoutEntryRequest } from '@/services/workout-entry-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft } from '@/types/training';

const { spacing, radii, typography, touchTargets } = appearanceTokens;

interface WorkoutEntryDialogProps {
  state: WorkoutEntryDialogState | null;
  onBegin: (request: WorkoutEntryRequest, discardDraft?: WorkoutDraft) => void;
  onClose: () => void;
  error: string | null;
}

export function WorkoutEntryDialog({ state, error, onClose, onBegin }: WorkoutEntryDialogProps) {
  const { theme: { colors } } = useAppearance();
  const reduceMotion = useReducedMotionPreference();
  if (!state) return null;
  const paused = !!state.draft.pausedAt;
  const title = '有一份训练草稿';
  const draftName = state.draft.source === 'free' ? '自由训练' : state.draft.planSnapshot?.sessionName ?? '计划训练';
  const destination = state.request === 'free' ? '自由训练' : '计划训练';
  return (
    <Modal visible transparent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: colors.scrim }]}>
        <View accessibilityViewIsModal role="dialog" aria-modal accessibilityLabel={title} style={[styles.panel, { backgroundColor: colors.surfaceRaised }]}>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
            <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{title}</Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>{paused ? '查看已暂停的' : '继续'}「{draftName}」，或放弃草稿后开始{destination}。</Text>
            {error && <Text accessibilityRole="alert" style={[typography.supporting, { color: colors.danger }]}>{error}</Text>}
            <Pressable accessibilityRole="button" onPress={() => onBegin('primary')}
              style={({ pressed }) => [styles.action, { backgroundColor: colors.actionPrimary }, pressed && styles.pressed]}>
              <Text style={[styles.label, { color: colors.onActionPrimary }]}>{paused ? '查看已暂停的训练' : '继续原训练'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => onBegin(state.request, state.draft)}
              style={({ pressed }) => [styles.action, { backgroundColor: colors.surfaceInset }, pressed && styles.pressed]}>
              <Text style={[styles.label, { color: colors.danger }]}>
                放弃草稿并开始{destination}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text style={[styles.label, { color: colors.actionPrimary }]}>取消</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  panel: { maxHeight: '100%', width: '100%', maxWidth: 420, borderRadius: radii.modal },
  scroll: { flexGrow: 0 },
  content: { padding: spacing.lg, gap: spacing.sm },
  action: { minHeight: touchTargets.android, alignItems: 'center', justifyContent: 'center', padding: spacing.sm, borderRadius: radii.control },
  label: { ...typography.body, textAlign: 'center', fontWeight: '600' },
  pressed: { opacity: 0.78 },
});
