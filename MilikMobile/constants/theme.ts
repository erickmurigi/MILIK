// Milik mobile design tokens — the single source for colour, type, spacing and corners.
// Mirrors the web app: deep green #0B3B2E carries identity (headers, primary actions),
// orange #F85A00 is the accent (active tab indicator, highlights — used sparingly),
// everything else is neutral slate. Status colours mean status only, never decoration.
// Corners are tight (the web is square); nothing on screen is rounder than radius.lg.
import { Platform, TextStyle } from 'react-native';

export const palette = {
  green:      '#0B3B2E',
  greenDark:  '#082A21',
  greenMid:   '#145C47',
  greenTint:  '#EAF2EE',
  greenWash:  '#F3F8F5',
  orange:     '#F85A00',
  orangeDark: '#D94E00',
  orangeTint: '#FFF1E8',

  white:    '#FFFFFF',
  slate50:  '#F8FAFC',
  slate100: '#F1F5F9',
  slate200: '#E2E8F0',
  slate300: '#CBD5E1',
  slate400: '#94A3B8',
  slate500: '#64748B',
  slate600: '#475569',
  slate700: '#334155',
  slate900: '#0F172A',
} as const;

export const theme = {
  color: {
    primary:      palette.green,
    primaryDark:  palette.greenDark,
    primaryTint:  palette.greenTint,
    accent:       palette.orange,
    accentTint:   palette.orangeTint,

    background:   '#F4F6F5',   // app canvas behind cards and lists
    surface:      palette.white,
    surfaceAlt:   palette.slate50,
    border:       palette.slate200,
    divider:      '#EDF1EF',
    pressed:      palette.greenWash,

    text:         palette.slate900,
    textSecondary: palette.slate600,
    textMuted:    palette.slate500,
    textFaint:    palette.slate400,
    textInverse:  palette.white,
    placeholder:  palette.slate400,
  },

  radius: { none: 0, xs: 2, sm: 4, md: 6, lg: 8 },

  space: { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 },

  // One type scale for the whole app.
  type: {
    display:  { fontSize: 26, fontWeight: '800', letterSpacing: -0.4, color: palette.slate900 },
    amount:   { fontSize: 24, fontWeight: '800', letterSpacing: -0.3, color: palette.slate900, fontVariant: ['tabular-nums'] },
    title:    { fontSize: 17, fontWeight: '700', color: palette.slate900 },
    heading:  { fontSize: 15, fontWeight: '700', color: palette.slate900 },
    body:     { fontSize: 14, fontWeight: '400', color: palette.slate900 },
    bodyStrong: { fontSize: 14, fontWeight: '600', color: palette.slate900 },
    small:    { fontSize: 12, fontWeight: '400', color: palette.slate600 },
    label:    { fontSize: 12, fontWeight: '700', color: palette.slate900 },
    caption:  { fontSize: 11, fontWeight: '500', color: palette.slate500 },
    overline: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.9, textTransform: 'uppercase', color: palette.slate500 },
    number:   { fontVariant: ['tabular-nums'] },
  } satisfies Record<string, TextStyle>,

  control: { height: 44, compactHeight: 36 },

  // Only floating things (FAB, sticky action bar) get a shadow; cards use a hairline border.
  shadow: {
    float: Platform.select({
      ios:     { shadowColor: '#0B3B2E', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.18, shadowRadius: 12 },
      default: { elevation: 6 },
    }),
    bar: Platform.select({
      ios:     { shadowColor: '#0F172A', shadowOffset: { width: 0, height: -2 }, shadowOpacity: 0.06, shadowRadius: 6 },
      default: { elevation: 8 },
    }),
  },
} as const;

// Status tones — the only coloured fills in lists. fg on bg always passes contrast.
export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand' | 'accent';

export const tones: Record<Tone, { fg: string; bg: string; border: string }> = {
  neutral: { fg: '#475569', bg: '#F1F5F9', border: '#E2E8F0' },
  success: { fg: '#047857', bg: '#ECFDF5', border: '#A7F3D0' },
  warning: { fg: '#B45309', bg: '#FFFBEB', border: '#FDE68A' },
  danger:  { fg: '#B91C1C', bg: '#FEF2F2', border: '#FECACA' },
  info:    { fg: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' },
  brand:   { fg: palette.green, bg: palette.greenTint, border: '#C9DDD3' },
  accent:  { fg: palette.orangeDark, bg: palette.orangeTint, border: '#FED7BF' },
};

// Common record statuses → tone. Screens can pass a tone directly for anything unusual.
const STATUS_TONE: Record<string, Tone> = {
  draft: 'neutral', pending: 'warning', pending_review: 'warning', submitted: 'warning', reviewed: 'info',
  approved: 'brand', posted: 'success', paid: 'success', completed: 'success', closed: 'neutral',
  active: 'success', open: 'info', in_progress: 'info', 'in progress': 'info', partial: 'warning',
  partially_paid: 'warning', unpaid: 'warning', overdue: 'danger', rejected: 'danger', reversed: 'danger',
  cancelled: 'neutral', canceled: 'neutral', void: 'neutral', voided: 'neutral', inactive: 'neutral',
  vacant: 'info', occupied: 'success', terminated: 'neutral', expired: 'danger', failed: 'danger',
  won: 'success', lost: 'danger', new: 'info', urgent: 'danger', high: 'warning', medium: 'info', low: 'neutral',
};

export const toneForStatus = (status?: string | null): Tone =>
  STATUS_TONE[String(status ?? '').trim().toLowerCase()] ?? 'neutral';

export const humanizeStatus = (status?: string | null) =>
  String(status ?? '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());

// Every module's Stack uses the same header: deep green, white title, no shadow seam.
export const stackScreenOptions = {
  headerStyle:         { backgroundColor: palette.green },
  headerTintColor:     palette.white,
  headerTitleStyle:    { fontWeight: '700' as const, fontSize: 16 },
  headerShadowVisible: false,
  headerBackButtonDisplayMode: 'minimal' as const,
  contentStyle:        { backgroundColor: theme.color.background },
};

// Status config used by the module constants files: label + tone (+ resolved colours for older screens).
export type StatusCfg = { bg: string; color: string; label: string; tone: Tone };
export const statusCfg = (tone: Tone, label: string): StatusCfg => ({ tone, label, bg: tones[tone].bg, color: tones[tone].fg });
