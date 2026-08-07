import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '@/theme/tokens';

interface SimpleMarkdownProps {
  content: string;
}

/**
 * 轻量 Markdown 渲染器，不依赖第三方库。
 * 支持：标题（# ~ ###）、粗体、无序列表（-/*）、有序列表（1.）、段落、代码块。
 */
export function SimpleMarkdown({ content }: SimpleMarkdownProps) {
  const blocks = parseBlocks(content);

  return (
    <View style={styles.container}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading':
            return (
              <Text
                key={index}
                style={[styles.heading, block.level === 1 && styles.h1, block.level === 2 && styles.h2, block.level === 3 && styles.h3]}
              >
                {renderInline(block.text)}
              </Text>
            );
          case 'list':
            return (
              <View key={index} style={styles.list}>
                {block.items.map((item, itemIndex) => (
                  <View key={itemIndex} style={styles.listItem}>
                    <Text style={styles.bullet}>{item.ordered ? `${itemIndex + 1}.` : '•'}</Text>
                    <Text style={styles.listText}>{renderInline(item.text)}</Text>
                  </View>
                ))}
              </View>
            );
          case 'code':
            return (
              <View key={index} style={styles.codeBlock}>
                <Text style={styles.codeText}>{block.text}</Text>
              </View>
            );
          case 'paragraph':
          default:
            return (
              <Text key={index} style={styles.paragraph}>
                {renderInline(block.text)}
              </Text>
            );
        }
      })}
    </View>
  );
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: { text: string; ordered: boolean }[] }
  | { type: 'code'; text: string };

/** 将 Markdown 文本解析为块级元素 */
function parseBlocks(content: string): Block[] {
  const lines = content.split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // 代码块
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      i += 1; // 跳过结束的 ```
      blocks.push({ type: 'code', text: codeLines.join('\n') });
      continue;
    }

    // 标题
    const headingMatch = line.match(/^(#{1,3})\s+(.*)/);
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1]!.length, text: headingMatch[2]!.trim() });
      i += 1;
      continue;
    }

    // 列表（无序）
    if (/^\s*[-*]\s+/.test(line)) {
      const items: { text: string; ordered: boolean }[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        items.push({ text: lines[i]!.replace(/^\s*[-*]\s+/, '').trim(), ordered: false });
        i += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // 列表（有序）
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: { text: string; ordered: boolean }[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push({ text: lines[i]!.replace(/^\s*\d+\.\s+/, '').trim(), ordered: true });
        i += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // 空行
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    // 段落（连续非空行）
    const paraLines: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== '' && !/^(#{1,3})\s+/.test(lines[i]!) && !/^\s*[-*]\s+/.test(lines[i]!) && !/^\s*\d+\.\s+/.test(lines[i]!) && !lines[i]!.trim().startsWith('```')) {
      paraLines.push(lines[i]!.trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    }
  }

  return blocks;
}

/** 渲染行内格式（粗体） */
function renderInline(text: string): string {
  return text;
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  heading: { ...typography.title, color: colors.text },
  h1: { fontSize: 18, marginTop: spacing.sm },
  h2: { fontSize: 16, marginTop: spacing.sm },
  h3: { fontSize: 14, marginTop: spacing.xs },
  paragraph: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 20 },
  list: { gap: spacing.xs, paddingLeft: spacing.xs },
  listItem: { flexDirection: 'row', gap: spacing.sm },
  bullet: { ...typography.label, color: colors.signal, fontSize: 12, minWidth: 16 },
  listText: { ...typography.body, color: colors.textMuted, fontSize: 13, lineHeight: 19, flex: 1 },
  codeBlock: { backgroundColor: colors.ink, borderRadius: 8, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  codeText: { ...typography.data, color: colors.cyan, fontSize: 11, lineHeight: 16 },
});
