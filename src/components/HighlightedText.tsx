import { Fragment } from 'react';
import { Text, type TextProps } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';

interface HighlightedTextProps extends TextProps {
  value: string;
  query?: string | undefined;
}

export function HighlightedText({ value, query = '', ...props }: HighlightedTextProps) {
  const highlight = useScreenTheme().colors.actionPrimary;
  const normalized = query.trim();
  if (!normalized) return <Text {...props}>{value}</Text>;
  const index = value.toLowerCase().indexOf(normalized.toLowerCase());
  if (index < 0) return <Text {...props}>{value}</Text>;
  return (
    <Text {...props}>
      {value.slice(0, index)}
      <Text style={{ color: highlight }}>{value.slice(index, index + normalized.length)}</Text>
      <Fragment>{value.slice(index + normalized.length)}</Fragment>
    </Text>
  );
}
