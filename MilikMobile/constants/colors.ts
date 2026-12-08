// Legacy colour names, now pointing at the Milik theme (constants/theme.ts). New code should use
// `theme` / `tones` from there; these stay so older screens pick up the same palette.
import { palette, theme, tones } from './theme';

export const Colors = {
  primary:       palette.green,
  primaryLight:  palette.greenMid,
  primaryFaded:  palette.greenTint,
  accent:        palette.orange,
  accentLight:   palette.orangeTint,

  success:       tones.success.fg,
  successLight:  tones.success.bg,
  warning:       tones.warning.fg,
  warningLight:  tones.warning.bg,
  danger:        tones.danger.fg,
  dangerLight:   tones.danger.bg,

  white:         palette.white,
  background:    theme.color.background,
  card:          palette.white,
  border:        palette.slate200,
  borderLight:   palette.slate100,

  text:          palette.slate900,
  textSecondary: palette.slate600,
  textMuted:     palette.slate400,
  textInverse:   palette.white,

  // Dark mode
  dark: {
    background:    '#0A0F0D',
    card:          '#111916',
    border:        '#1E2D25',
    text:          '#F1F5F9',
    textSecondary: '#94A3B8',
    textMuted:     '#475569',
  },
};
