import { Bookmark, CalendarDays, Images, Trash2 } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { formatMediaBytes } from '@/components/OfflineTeachingMedia';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { SectionHeader } from '@/components/SectionHeader';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useNextMediaExercises, usePersonalMediaSnapshot } from '@/hooks/use-personal-media';
import { confirmPlanAction } from '@/hooks/use-plan-editor-navigation';
import { personalMedia } from '@/services/personal-media';
import { useUserStore } from '@/stores/user-store';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { PersonalMediaTask } from './PersonalMediaControls';
import { SettingsPage } from './SettingsPage';

const { spacing, touchTargets, typography } = appearanceTokens;
type Feedback = { action: 'check' | 'clear'; message: string; error: boolean };

export function PersonalMediaSettings() {
  const { colors } = useScreenTheme();
  const media = usePersonalMediaSnapshot();
  const nextIds = useNextMediaExercises();
  const favoriteIds = useUserStore((state) => state.favorites);
  const [feedback, setFeedback] = useState<Feedback>();
  const [prefError, setPrefError] = useState(false);
  const [writing, setWriting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const busy = clearing || media.task.status === 'running';
  const canCheck = media.ready && media.canUpdate && !busy;
  const canCheckNext = useMemo(() => personalMedia.estimate(nextIds).resourceCount > 0, [nextIds]);
  const canCheckFavorites = useMemo(() => personalMedia.estimate(favoriteIds).resourceCount > 0, [favoriteIds]);
  const allCount = useMemo(() => personalMedia.estimate('all').resourceCount, []);

  const runCheck = (scope: readonly string[] | 'all') => {
    setFeedback(undefined);
    const previous = personalMedia.getSnapshot().task;
    void personalMedia.start(scope).then((ok) => {
      if (!ok && personalMedia.getSnapshot().task === previous) {
        setFeedback({ action: 'check', message: '暂时无法检查媒体，请稍后再试。', error: true });
      }
    });
  };
  const savePreference = async (write: (value: boolean) => Promise<boolean>, value: boolean) => {
    setPrefError(false);
    setWriting(true);
    setPrefError(!await write(value));
    setWriting(false);
  };
  const clear = async () => {
    setFeedback(undefined);
    setClearing(true);
    const cleared = await personalMedia.clear();
    setFeedback(cleared ? { action: 'clear', message: '已清除更新缓存。', error: false }
      : { action: 'clear', message: '未能清除更新缓存，请稍后再试。', error: true });
    setClearing(false);
  };

  return (
    <SettingsPage title="动作媒体">
      <View style={styles.page}>
        <SurfaceGroup style={styles.group}>
          <View style={styles.storageRow}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>内置媒体</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {media.embeddedCount} 项 · {formatMediaBytes(media.embeddedBytes)}
            </Text>
          </View>
          <View style={[styles.storageRow, styles.divided, { borderColor: colors.divider }]}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>更新缓存</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {media.ready ? `${media.cachedCount} 项 · ${formatMediaBytes(media.cachedBytes)}` : '正在读取…'}
            </Text>
          </View>
        </SurfaceGroup>

        <PersonalMediaTask task={media.task} />

        <SurfaceGroup style={styles.group}>
          <SectionHeader title="检查更新" />
          {!media.canUpdate && media.ready ? (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>媒体更新暂不可用。内置媒体可离线查看。</Text>
          ) : null}
          <ActionButton icon={CalendarDays} tone="primary" disabled={!canCheck || !canCheckNext}
            onPress={() => runCheck(nextIds)}>检查下一练</ActionButton>
          {media.ready && media.canUpdate && !canCheckNext ? (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>当前下一练没有可检查的标准动作。</Text>
          ) : null}
          <ActionButton icon={Bookmark} disabled={!canCheck || !canCheckFavorites}
            onPress={() => runCheck(favoriteIds)}>检查收藏</ActionButton>
          {media.ready && media.canUpdate && !canCheckFavorites ? (
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>收藏中没有可检查的标准动作。</Text>
          ) : null}
          <ActionButton icon={Images} disabled={!canCheck || allCount === 0} onPress={() => {
            confirmPlanAction('检查全部动作？', `将核对 ${allCount} 项静态图和 GIF，下载可用的更新。检查可能用时较长，可随时取消。`,
              '开始检查', () => runCheck('all'));
          }}>检查全部动作</ActionButton>
          {feedback?.action === 'check' ? <PlanFeedback message={feedback.message} error={feedback.error} /> : null}
        </SurfaceGroup>

        <SurfaceGroup style={styles.group}>
          <SectionHeader title="更新设置" />
          <MediaSwitch label="仅 Wi‑Fi 时检查" description="手动和自动检查默认使用系统标记为未计费的 Wi‑Fi。"
            value={media.wifiOnly} disabled={!media.ready || !media.canUpdate || writing}
            onChange={(value) => void savePreference(personalMedia.setWifiOnly, value)} />
          <MediaSwitch label="自动检查下一练" description="启动或返回应用时检查下一练，每 24 小时最多一次。"
            value={media.autoNext} disabled={!media.ready || !media.canUpdate || writing}
            onChange={(value) => void savePreference(personalMedia.setAutoNext, value)} />
          {prefError ? <PlanFeedback message="未能保存更新设置，请重试。" error /> : null}
        </SurfaceGroup>

        <SurfaceGroup style={styles.group}>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>清除后将使用随应用安装的图片和 GIF。</Text>
          <ActionButton icon={Trash2} tone="danger" disabled={!media.ready || busy || !media.cachedCount} onPress={() => {
            confirmPlanAction('清除更新缓存？', '应用将移除已保存的媒体更新，已内置的静态图和 GIF 继续可用。', '清除更新缓存',
              () => void clear(), true);
          }}>{clearing ? '正在清除…' : '清除更新缓存'}</ActionButton>
          {feedback?.action === 'clear' ? <PlanFeedback message={feedback.message} error={feedback.error} /> : null}
        </SurfaceGroup>
      </View>
    </SettingsPage>
  );
}

function MediaSwitch({ label, description, value, disabled, onChange }: {
  label: string;
  description: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const { colors } = useScreenTheme();
  return (
    <View style={styles.preference}>
      <View style={styles.preferenceCopy}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>{label}</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={description}
        disabled={disabled}
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.controlBorder, true: colors.actionPrimary }}
        thumbColor={colors.surfaceRaised}
        style={styles.switch}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { marginTop: spacing.lg, gap: spacing.lg },
  group: { gap: spacing.sm, padding: spacing.lg },
  storageRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.xs },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm },
  preference: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  preferenceCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  switch: { minWidth: touchTargets.android, minHeight: touchTargets.android },
});
