import { ShieldCheck, X } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@/theme/tokens';

interface AIConsentModalProps {
  visible: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

/** 首次使用 AI 功能时的隐私同意弹窗 */
export function AIConsentModal({ visible, onAccept, onDecline }: AIConsentModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDecline}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <ShieldCheck color={colors.cyan} size={20} />
              <Text style={styles.title}>AI 功能隐私说明</Text>
            </View>
            <Pressable accessibilityLabel="关闭" onPress={onDecline} style={styles.closeButton}>
              <X color={colors.textMuted} size={18} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false}>
            <Text style={styles.intro}>
              使用 AI 功能时，以下数据将发送到 DeepSeek 服务器进行处理：
            </Text>
            <View style={styles.list}>
              <Text style={styles.listItem}>• 训练偏好（目标、经验、器械、地点、偏好部位）</Text>
              <Text style={styles.listItem}>• 身体数据（年龄、性别、身高、最近体重）</Text>
              <Text style={styles.listItem}>• 训练轮次偏好（每轮训练次数、每次时长）</Text>
              <Text style={styles.listItem}>• 最近 20 条打卡记录摘要（日期、动作数、组数）</Text>
              <Text style={styles.listItem}>• 按偏好筛选的动作库子集（名称、肌肉、器械、难度）</Text>
            </View>
            <Text style={styles.note}>
              数据仅用于本次请求。是否在 DeepSeek 侧持久化取决于其隐私政策，请自行了解。API Key 仅保存在本机，不会上传到除 DeepSeek 外的任何服务器。你可以在设置中随时关闭 AI 功能或撤回同意。
            </Text>
            <Text style={styles.disclaimer}>
              AI 回答仅供参考，不涉及医疗诊断或治疗承诺。
            </Text>
          </ScrollView>

          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={onDecline} style={styles.declineButton}>
              <Text style={styles.declineText}>暂不使用</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onAccept} style={styles.acceptButton}>
              <Text style={styles.acceptText}>同意并继续</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  card: { width: '100%', maxWidth: 440, maxHeight: '85%', borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 },
  title: { ...typography.title, color: colors.text, fontSize: 16 },
  closeButton: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  body: { padding: spacing.lg },
  intro: { ...typography.body, color: colors.text, fontSize: 13, lineHeight: 20 },
  list: { marginTop: spacing.md, gap: spacing.xs },
  listItem: { ...typography.body, color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  note: { ...typography.body, color: colors.textDim, fontSize: 11, lineHeight: 16, marginTop: spacing.md },
  disclaimer: { ...typography.body, color: colors.danger, fontSize: 10, lineHeight: 15, marginTop: spacing.sm },
  actions: { flexDirection: 'row', gap: spacing.md, padding: spacing.lg, borderTopWidth: 1, borderTopColor: colors.border },
  declineButton: { flex: 1, height: 44, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  declineText: { ...typography.label, color: colors.textMuted, fontSize: 13 },
  acceptButton: { flex: 1, height: 44, borderRadius: radii.pill, backgroundColor: colors.cyan, alignItems: 'center', justifyContent: 'center' },
  acceptText: { ...typography.label, color: colors.ink, fontSize: 13 },
});
