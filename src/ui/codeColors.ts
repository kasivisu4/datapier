// The colors of code in both editors (YAML and SQL). Named, so they follow the theme.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';

export const CODE_COLORS = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.propertyName, tags.definition(tags.propertyName), tags.typeName, tags.standard(tags.name)], color: 'var(--color-code-name)', fontWeight: '500' },
  { tag: [tags.keyword, tags.operatorKeyword], color: 'var(--color-code-word)', fontWeight: '500' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--color-code-text)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--color-code-value)' },
  { tag: tags.content, color: 'var(--color-ink)' },
  { tag: tags.comment, color: 'var(--color-code-note)', fontWeight: '600' },
  { tag: [tags.punctuation, tags.separator, tags.squareBracket, tags.brace], color: 'var(--color-muted)' },
]));
