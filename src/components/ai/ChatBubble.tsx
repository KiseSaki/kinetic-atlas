import { Bot, Reply, User } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ChatMessage } from '@/types/ai';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

interface ChatBubbleProps {
  message: ChatMessage;
  onReference?: (message: ChatMessage) => void;
  referenced?: boolean;
}

/** 聊天消息气泡，区分用户和 AI */
export function ChatBubble({ message, onReference, referenced = false }: ChatBubbleProps) {
  const isUser = message.role === 'user';
  const { theme: { colors } } = useAppearance();
  const foreground = isUser ? colors.onActionPrimary : colors.textPrimary;
  const background = isUser ? colors.actionPrimary : colors.surfaceRaised;

  return (
    <View style={[styles.row, isUser && styles.rowUser]}>
      <View style={[styles.avatar, { backgroundColor: isUser ? colors.actionPrimary : colors.surfaceInset }]}>
        {isUser ? <User color={foreground} size={14} /> : <Bot color={colors.actionPrimary} size={14} />}
      </View>
      <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAI, { backgroundColor: background }]}>
        <Text style={[typography.body, { color: foreground }]}>
          {message.content}
        </Text>
        {message.role === 'assistant' && onReference ? (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: referenced }}
            accessibilityLabel={referenced ? '移除此回答的引用' : '引用此回答'}
            onPress={() => onReference(message)} style={styles.referenceAction}>
            <Reply color={colors.actionPrimary} size={16} accessible={false} />
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{referenced ? '已引用' : '引用回答'}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  rowUser: { flexDirection: 'row-reverse' },
  avatar: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  bubble: { maxWidth: '82%', minWidth: 0, borderRadius: radii.control, padding: spacing.md },
  bubbleUser: { borderBottomRightRadius: radii.small },
  bubbleAI: { borderBottomLeftRadius: radii.small },
  referenceAction: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs },
});
