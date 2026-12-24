import { useRouter } from 'expo-router';
import { Bell, BookOpen, Bot, Check, Cloud, Database, HardDrive, MapPin, Monitor, Moon, Stethoscope, Sun } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { TrainingVenueDialog } from '@/components/ai/TrainingVenueDialog';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { isPersonalMediaBuild } from '@/services/personal-media';
import { appearanceThemes } from '@/theme/appearance';
import { useAppearance, useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { iconSizes, radii, spacing, typography } = appearanceTokens;
const appearanceChoices = [
  { mode: 'system', label: '跟随系统', icon: Monitor },
  { mode: 'light', label: '日间', icon: Sun },
  { mode: 'dark', label: '夜间', icon: Moon },
] as const;

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useScreenTheme();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.groupTitle, { color: colors.textSecondary }]}>{title}</Text>
      <View style={[styles.group, { backgroundColor: colors.surfaceRaised }]}>{children}</View>
    </View>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [manageVenues, setManageVenues] = useState(false);
  const { mode, theme, setMode, saveFailed } = useAppearance();
  const { colors } = theme;

  return (
    <Screen scroll contentStyle={{ ...styles.content, paddingHorizontal: width <= 344 ? spacing.lg : spacing.page }}>
      <PageHeader title="设置" onBack={() => router.canGoBack() ? router.back() : router.replace('/profile')} style={styles.heading} />

      <SettingsGroup title="训练">
        <SimpleMenuRow icon={MapPin} label="管理场地" onPress={() => setManageVenues(true)} />
        <SimpleMenuRow icon={Bell} label="训练提醒" onPress={() => router.push('/settings/reminders')} />
        <SimpleMenuRow icon={Bot} label="AI 设置" onPress={() => router.push('/settings/ai')} last />
      </SettingsGroup>

      <SettingsGroup title="数据管理">
        <SimpleMenuRow icon={Database} label="数据备份" onPress={() => router.push('/settings/backup')} />
        <SimpleMenuRow icon={Cloud} label="远程同步" onPress={() => router.push('/settings/sync')} />
        <SimpleMenuRow icon={HardDrive} label={isPersonalMediaBuild ? '动作媒体' : '离线媒体存储'}
          onPress={() => router.push('/settings/offline-media')} last />
      </SettingsGroup>

      <View style={styles.section}>
        <SettingsGroup title="外观">
          <View accessibilityRole="radiogroup" accessibilityLabel="外观">
            {appearanceChoices.map(({ mode: choice, label, icon: Icon }, index) => {
              const checked = mode === choice;
              const detail = choice === 'system' ? (checked ? `当前为${theme.name}` : undefined) : appearanceThemes[choice].name;
              return (
                <Pressable
                  key={choice}
                  accessibilityRole="radio"
                  accessibilityState={{ checked }}
                  aria-checked={checked}
                  accessibilityLabel={detail ? `${label}，${detail}` : label}
                  onPress={() => { void setMode(choice); }}
                  style={({ pressed }) => [styles.choice, pressed && { backgroundColor: colors.surfaceInset }]}
                >
                  <Icon color={colors.textSecondary} size={iconSizes.navigation} strokeWidth={1.7} accessible={false} />
                  <Text style={[styles.choiceLabel, { color: colors.textPrimary }]}>{label}</Text>
                  {detail ? <Text style={[styles.choiceValue, { color: colors.textSecondary }]}>{detail}</Text> : null}
                  <View style={[styles.radio, checked
                    ? { backgroundColor: colors.actionPrimary, borderColor: colors.actionPrimary }
                    : { borderColor: colors.controlBorder }]}
                  >
                    {checked ? <Check color={colors.onActionPrimary} size={13} strokeWidth={2.5} accessible={false} /> : null}
                  </View>
                  {index < appearanceChoices.length - 1
                    ? <View style={[styles.divider, { backgroundColor: colors.divider }]} /> : null}
                </Pressable>
              );
            })}
          </View>
        </SettingsGroup>
        {saveFailed ? (
          <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.danger }]}>
            外观未能保存，请再次选择以重试。
          </Text>
        ) : null}
      </View>

      <SettingsGroup title="帮助">
        <SimpleMenuRow icon={BookOpen} label="数据来源与版权" onPress={() => router.push('/settings/license')} />
        <SimpleMenuRow icon={Stethoscope} label="健康与安全说明" onPress={() => router.push('/settings/health-safety')} last />
      </SettingsGroup>

      {manageVenues ? <TrainingVenueDialog onClose={() => setManageVenues(false)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 640, paddingTop: spacing.lg, gap: spacing.lg },
  heading: { marginBottom: 0 },
  section: { gap: spacing.xs },
  groupTitle: { ...typography.supporting, fontWeight: '600', paddingHorizontal: spacing.sm },
  group: { borderRadius: radii.panel, overflow: 'hidden' },
  choice: {
    minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
  },
  choiceLabel: { ...typography.body, fontWeight: '500', flex: 1, minWidth: 0 },
  choiceValue: { ...typography.supporting, flexShrink: 1, maxWidth: '45%', textAlign: 'right' },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  divider: {
    position: 'absolute', bottom: 0, left: spacing.lg + iconSizes.navigation + spacing.md,
    right: spacing.lg, height: StyleSheet.hairlineWidth,
  },
});
