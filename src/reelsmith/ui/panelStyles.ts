// The small text and quiet button of the Director box's panels (song model, taste rules, people).
import type { CSSProperties } from 'react';
import { theme } from '../../theme';

export const small: CSSProperties = { fontSize: 11.5, color: theme.textDim };
export const button: CSSProperties = {
  background: 'transparent', color: theme.textDim, border: `0.5px solid ${theme.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 11, cursor: 'pointer',
};
