import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export function WorkoutSaveNotice({ onWorkoutPage }: { onWorkoutPage: boolean }) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const failed = useUserStore((state) => state.dataWriteFailed);
  const pendingWorkoutSave = useUserStore((state) => state.pendingWorkoutSave !== null);
  const pendingPause = useUserStore((state) => !!state.pendingWorkoutPauseSaveId);
  const retryDataWrite = useUserStore((state) => state.retryDataWrite);
  const [retrying, setRetrying] = useState(false);

  const openDraft = pendingWorkoutSave || pendingPause;
  if ((!failed && !pendingPause) || (openDraft && onWorkoutPage)) return null;
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ backgroundColor: colors.surfaceRaised }}>
      <View style={[styles.notice, { borderBottomColor: colors.divider }]}>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.message, { color: colors.danger }]}>
          {pendingWorkoutSave ? '打卡等待保存' : pendingPause ? '训练计时状态尚未保存到设备' : '训练数据尚未保存到设备'}
        </Text>
        <Pressable accessibilityRole="button" disabled={retrying} style={[styles.action, { backgroundColor: colors.surfaceInset }]}
          onPress={() => {
            if (openDraft) router.navigate('/workout/active');
            else {
              setRetrying(true);
              void retryDataWrite().finally(() => setRetrying(false));
            }
          }}>
          <Text style={[styles.label, { color: colors.actionPrimary }]}>
            {retrying ? '正在保存' : pendingWorkoutSave ? '继续保存打卡' : pendingPause ? '返回草稿重试' : '重试保存'}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTargets.minimum,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  message: { ...typography.supporting, flex: 1, minWidth: 0 },
  action: { minHeight: touchTargets.minimum, maxWidth: '52%', justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radii.control },
  label: { ...typography.supporting, fontWeight: '600', textAlign: 'center' },
});
