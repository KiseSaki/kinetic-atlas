import { Bot, User } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import type { ChatMessage } from '@/types/ai';
import { colors, radii, spacing, typography } from '@/theme/tokens';

interface ChatBubbleProps {
  message: ChatMessage;
}

/** 聊天消息气泡，区分用户和 AI */
export function ChatBubble({ message }: ChatBubbleProps) {
  const isUser = message.role === 'user';

  return (
    <View style={[styles.row, isUser && styles.rowUser]}>
      <View style={[styles.avatar, isUser && styles.avatarUser]}>
        {isUser ? <User color={colors.ink} size={14} /> : <Bot color={colors.cyan} size={14} />}
      </View>
      <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAI]}>
        <Text style={[styles.text, isUser ? styles.textUser : styles.textAI]}>
          {message.content}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  rowUser: { flexDirection: 'row-reverse' },
  avatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  avatarUser: { backgroundColor: colors.signal },
  bubble: { maxWidth: '78%', borderRadius: radii.md, padding: spacing.md },
  bubbleUser: { backgroundColor: colors.signal, borderBottomRightRadius: radii.sm },
  bubbleAI: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: radii.sm },
  text: { ...typography.body, fontSize: 13, lineHeight: 19 },
  textUser: { color: colors.ink },
  textAI: { color: colors.text },
});
