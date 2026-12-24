import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, typography } = appearanceTokens;

export type ChatAction = { kind: 'temporary' } | { kind: 'delete'; id: string } | { kind: 'clear'; ids: readonly string[] };

export function ChatActionDialog({ action, onClose, onDone }: {
  action: ChatAction;
  onClose: () => void;
  onDone: (count: number) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const heading = useRef<View>(null);
  const focused = useRef(false);
  const temporary = action.kind === 'temporary';
  const single = action.kind === 'delete';
  const title = temporary ? '临时提问' : single ? '删除当前会话？' : '清空全部对话？';
  const button = temporary ? '进入临时提问' : single ? error ? '重试删除' : '确认删除' : error ? '重试清空' : '确认清空';

  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; };
  }, []));

  const close = () => { if (!pending.current) onClose(); };
  const confirm = async () => {
    if (pending.current || !focused.current) return;
    if (action.kind === 'temporary') { onDone(0); return; }
    pending.current = true;
    setSaving(true);
    const store = useUserStore.getState();
    try {
      const result = action.kind === 'delete' ? await store.deleteChatSession(action.id) : await store.clearAllChatSessions(action.ids);
      if (!focused.current) return;
      if (result.status === 'blocked') setError(result.message);
      else onDone(result.count);
    } catch {
      if (focused.current) setError('删除未完成，请重试。');
    } finally {
      pending.current = false;
      if (focused.current) setSaving(false);
    }
  };

  return (
    <Modal visible onRequestClose={close} onShow={() => { if (Platform.OS === 'web') heading.current?.focus(); }}>
      <Screen modal scroll contentStyle={styles.content} footer={<View style={[styles.footer, { borderColor: colors.divider }]}>
        <View style={styles.cancel}><PlanAction disabled={saving} onPress={close}>取消</PlanAction></View>
        <View style={styles.flex}><PlanAction tone={temporary ? 'primary' : 'danger'} disabled={saving} onPress={confirm}>
          {saving ? '正在删除…' : button}
        </PlanAction></View>
      </View>}>
        <View ref={heading} tabIndex={Platform.OS === 'web' ? -1 : undefined}>
          <Text accessibilityRole="header" style={[typography.title, { color: colors.textPrimary }]}>{title}</Text>
        </View>
        {action.kind === 'temporary' ? <>
          <Text style={[typography.body, { color: colors.textPrimary }]}>提问和回答只在当前页显示，不写入对话记录、备份或同步。</Text>
          <Text style={[typography.body, { color: colors.textPrimary }]}>退出本页、切换会话、切到其他{Platform.OS === 'web' ? '窗口或标签页' : '应用'}或进入后台，都会清除问答和未发出的输入。</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>每次仍需确认发送给所选 AI 服务 的内容。服务商按其规则处理收到的数据。</Text>
        </> : <>
          <Text style={[typography.body, { color: colors.textPrimary }]}>
            {action.kind === 'delete' ? '将从本机删除这段对话及其全部消息。'
              : `只删除本机已知的 ${action.ids.length} 段对话。未见过的远端会话不受影响。`}
          </Text>
          <Text style={[typography.body, { color: colors.textPrimary }]}>
            本机会记录删除的会话编号。下次成功合并或上传后，删除会传到远端，其他设备同步后生效。
          </Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            同步前远端和其他设备仍可能保留副本。已导出的文件和服务商保存的数据不会被删除。
          </Text>
        </>}
        {error ? <PlanFeedback error message={error} /> : null}
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 540, alignSelf: 'center', paddingHorizontal: spacing.page, paddingTop: spacing.xl, gap: spacing.lg },
  footer: { width: '100%', maxWidth: 540, alignSelf: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
    flexDirection: 'row', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  flex: { flex: 1 },
  cancel: { width: 88 },
});
