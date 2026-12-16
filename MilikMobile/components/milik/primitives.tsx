// Core building blocks of the Milik mobile UI. Every screen is assembled from these so the app
// reads as one product: same corners, same type, same colours as the web app.
import { ReactNode } from 'react';
import {
  View, Text, Pressable, ActivityIndicator, StyleSheet, StyleProp, ViewStyle, TextStyle,
} from 'react-native';
import { SafeAreaView, Edge, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { theme, tones, Tone, toneForStatus, humanizeStatus } from '../../constants/theme';

const { color, radius, space, type } = theme;
type IconName = keyof typeof Ionicons.glyphMap;

/* ── Screen ─────────────────────────────────────────────────────────────── */

export function Screen({ children, edges = ['bottom'], style }: {
  children: ReactNode; edges?: Edge[]; style?: StyleProp<ViewStyle>;
}) {
  return <SafeAreaView style={[s.screen, style]} edges={edges}>{children}</SafeAreaView>;
}

/* ── Status pill ────────────────────────────────────────────────────────── */

export function StatusPill({ status, label, tone, size = 'md' }: {
  status?: string | null; label?: string; tone?: Tone; size?: 'sm' | 'md';
}) {
  const t = tones[tone ?? toneForStatus(status)];
  return (
    <View style={[s.pill, size === 'sm' && s.pillSm, { backgroundColor: t.bg, borderColor: t.border }]}>
      <Text style={[s.pillTxt, size === 'sm' && s.pillTxtSm, { color: t.fg }]} numberOfLines={1}>
        {label ?? humanizeStatus(status)}
      </Text>
    </View>
  );
}

/* ── Section (mirrors the web form Section: slate header bar + white body) ─ */

export function Section({ title, right, children, padded = true, style }: {
  title?: string; right?: ReactNode; children: ReactNode; padded?: boolean; style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.section, style]}>
      {title ? (
        <View style={s.sectionHead}>
          <Text style={s.sectionTitle} numberOfLines={1}>{title}</Text>
          {right}
        </View>
      ) : null}
      <View style={padded ? s.sectionBody : undefined}>{children}</View>
    </View>
  );
}

/* ── Key / value row ────────────────────────────────────────────────────── */

export function KeyValue({ label, value, strong, tone, onPress, last }: {
  label: string; value?: ReactNode; strong?: boolean; tone?: Tone; onPress?: () => void; last?: boolean;
}) {
  if (value === null || value === undefined || value === '') return null;
  const valueStyle: StyleProp<TextStyle> = [s.kvValue, strong && s.kvValueStrong, tone && { color: tones[tone].fg }];
  const body = (
    <>
      <Text style={s.kvLabel}>{label}</Text>
      <View style={s.kvRight}>
        {typeof value === 'string' || typeof value === 'number'
          ? <Text style={valueStyle} numberOfLines={2}>{value}</Text>
          : value}
        {onPress ? <Ionicons name="chevron-forward" size={14} color={color.textFaint} /> : null}
      </View>
    </>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [s.kv, !last && s.kvDivider, pressed && s.pressed]}>{body}</Pressable>
  ) : (
    <View style={[s.kv, !last && s.kvDivider]}>{body}</View>
  );
}

/* ── Buttons ────────────────────────────────────────────────────────────── */

export type ButtonVariant = 'primary' | 'accent' | 'outline' | 'approve' | 'danger' | 'ghost';

const BTN: Record<ButtonVariant, { bg: string; fg: string; border: string }> = {
  primary: { bg: color.primary, fg: color.textInverse, border: color.primary },
  accent:  { bg: color.accent, fg: color.textInverse, border: color.accent },
  outline: { bg: color.surface, fg: color.text, border: theme.color.border },
  approve: { bg: color.surface, fg: color.primary, border: color.primary },
  danger:  { bg: color.surface, fg: tones.danger.fg, border: tones.danger.border },
  ghost:   { bg: 'transparent', fg: color.primary, border: 'transparent' },
};

export function Button({ title, onPress, variant = 'primary', icon, disabled, loading, compact, style, flex }: {
  title: string; onPress?: () => void; variant?: ButtonVariant; icon?: IconName; disabled?: boolean;
  loading?: boolean; compact?: boolean; style?: StyleProp<ViewStyle>; flex?: boolean;
}) {
  const v = BTN[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        s.btn, compact && s.btnCompact, flex && { flex: 1 },
        { backgroundColor: v.bg, borderColor: v.border },
        pressed && !off && { opacity: 0.85 },
        off && s.btnOff,
        style,
      ]}
    >
      {loading
        ? <ActivityIndicator size="small" color={v.fg} />
        : icon ? <Ionicons name={icon} size={compact ? 14 : 16} color={v.fg} /> : null}
      <Text style={[s.btnTxt, compact && s.btnTxtCompact, { color: v.fg }]} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, tone = 'neutral' }: {
  icon: IconName; onPress: () => void; label: string; tone?: Tone;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [s.iconBtn, pressed && s.pressed]}
    >
      <Ionicons name={icon} size={18} color={tone === 'neutral' ? color.textSecondary : tones[tone].fg} />
    </Pressable>
  );
}

/* ── Sticky bottom action bar ───────────────────────────────────────────── */

/** Bottom action area. `note` explains why an action is unavailable (e.g. maker-checker). */
export function ActionBar({ children, note }: { children?: ReactNode; note?: string }) {
  if (!children && !note) return null;
  return (
    <View style={s.actionBar}>
      {note ? (
        <View style={s.actionNote}>
          <Ionicons name="information-circle-outline" size={15} color={color.textMuted} />
          <Text style={s.actionNoteTxt}>{note}</Text>
        </View>
      ) : null}
      {children ? <View style={s.actionRow}>{children}</View> : null}
    </View>
  );
}

/* ── Floating action button ─────────────────────────────────────────────── */

export function Fab({ onPress, icon = 'add', label = 'New' }: { onPress: () => void; icon?: IconName; label?: string }) {
  // Screen's own bottom spacing doesn't move something floating, so clear the phone's buttons here
  const { bottom } = useSafeAreaInsets();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [s.fab, { bottom: space.xl + bottom }, pressed && { backgroundColor: color.primaryDark }]}
    >
      <Ionicons name={icon} size={24} color={color.textInverse} />
    </Pressable>
  );
}

/* ── Notice (inline banner) ─────────────────────────────────────────────── */

export function Notice({ text, tone = 'info', icon }: { text: string; tone?: Tone; icon?: IconName }) {
  const t = tones[tone];
  const fallback: IconName = tone === 'danger' ? 'alert-circle-outline' : tone === 'warning' ? 'warning-outline' : 'information-circle-outline';
  return (
    <View style={[s.notice, { backgroundColor: t.bg, borderColor: t.border }]}>
      <Ionicons name={icon ?? fallback} size={16} color={t.fg} />
      <Text style={[s.noticeTxt, { color: t.fg }]}>{text}</Text>
    </View>
  );
}

/* ── Empty / error / loading ────────────────────────────────────────────── */

export function EmptyState({ icon = 'file-tray-outline', title, message, action }: {
  icon?: IconName; title: string; message?: string; action?: ReactNode;
}) {
  return (
    <View style={s.empty}>
      <View style={s.emptyIcon}><Ionicons name={icon} size={26} color={color.primary} /></View>
      <Text style={s.emptyTitle}>{title}</Text>
      {message ? <Text style={s.emptyMsg}>{message}</Text> : null}
      {action ? <View style={{ marginTop: space.sm }}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon="cloud-offline-outline"
      title="Couldn't load this"
      message={message}
      action={onRetry ? <Button title="Try again" icon="refresh" variant="outline" compact onPress={onRetry} /> : undefined}
    />
  );
}

export function LoadingFooter({ visible }: { visible: boolean }) {
  return visible ? <ActivityIndicator color={color.primary} style={{ paddingVertical: space.xl }} /> : null;
}

/* ── Detail-screen summary header ───────────────────────────────────────── */

/** White summary block at the top of a detail screen (no coloured hero banners, as on the web). */
export function SummaryHeader({ overline, title, subtitle, amount, amountCaption, status, statusTone, meta }: {
  overline?: string; title: string; subtitle?: string; amount?: string; amountCaption?: string;
  status?: string | null; statusTone?: Tone; meta?: { icon: IconName; text?: string | null }[];
}) {
  const metaItems = (meta ?? []).filter((m) => m.text);
  return (
    <View style={s.summary}>
      <View style={s.summaryTop}>
        <View style={{ flex: 1, gap: 2 }}>
          {overline ? <Text style={type.overline}>{overline}</Text> : null}
          <Text style={s.summaryTitle} numberOfLines={2}>{title}</Text>
          {subtitle ? <Text style={s.summarySub} numberOfLines={2}>{subtitle}</Text> : null}
        </View>
        {status ? <StatusPill status={status} tone={statusTone} /> : null}
      </View>
      {amount ? (
        <View style={s.summaryAmountRow}>
          <Text style={type.amount}>{amount}</Text>
          {amountCaption ? <Text style={s.summaryAmountCap}>{amountCaption}</Text> : null}
        </View>
      ) : null}
      {metaItems.length ? (
        <View style={s.summaryMeta}>
          {metaItems.map((m, i) => (
            <View key={i} style={s.summaryMetaItem}>
              <Ionicons name={m.icon} size={13} color={color.textMuted} />
              <Text style={s.summaryMetaTxt} numberOfLines={1}>{m.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/* ── Styles ─────────────────────────────────────────────────────────────── */

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.background },
  pressed: { backgroundColor: color.pressed },

  pill:      { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
  pillSm:    { paddingHorizontal: 6, paddingVertical: 2 },
  pillTxt:   { fontSize: 11, fontWeight: '700', letterSpacing: 0.2 },
  pillTxtSm: { fontSize: 10 },

  section:      { backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md, overflow: 'hidden' },
  sectionHead:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: 9, backgroundColor: color.surfaceAlt, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  sectionTitle: { ...type.overline, color: color.textSecondary, flexShrink: 1 },
  sectionBody:  { paddingHorizontal: space.lg },

  kv:            { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, paddingVertical: 11 },
  kvDivider:     { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  kvLabel:       { fontSize: 13, color: color.textMuted },
  kvRight:       { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, maxWidth: '65%' },
  kvValue:       { fontSize: 14, color: color.text, fontWeight: '500', textAlign: 'right', fontVariant: ['tabular-nums'] },
  kvValueStrong: { fontWeight: '800' },

  btn:           { height: theme.control.height, paddingHorizontal: space.lg, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  btnCompact:    { height: theme.control.compactHeight, paddingHorizontal: space.md },
  btnOff:        { opacity: 0.45 },
  btnTxt:        { fontSize: 14, fontWeight: '700', letterSpacing: 0.1 },
  btnTxtCompact: { fontSize: 13 },
  iconBtn:       { width: 34, height: 34, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },

  actionBar:     { backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md, gap: space.sm, ...theme.shadow.bar },
  actionRow:     { flexDirection: 'row', gap: space.sm },
  actionNote:    { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  actionNoteTxt: { flex: 1, fontSize: 12, lineHeight: 17, color: color.textMuted },

  fab: { position: 'absolute', right: space.xl, width: 54, height: 54, borderRadius: radius.lg, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center', ...theme.shadow.float },

  notice:    { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, padding: space.md, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
  noticeTxt: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '500' },

  empty:      { alignItems: 'center', paddingTop: 64, paddingHorizontal: 40, gap: 6 },
  emptyIcon:  { width: 52, height: 52, borderRadius: radius.lg, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  emptyTitle: { ...type.heading, textAlign: 'center' },
  emptyMsg:   { fontSize: 13, lineHeight: 19, color: color.textMuted, textAlign: 'center' },

  summary:          { backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md, padding: space.lg, gap: space.md, borderTopWidth: 3, borderTopColor: color.primary },
  summaryTop:       { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  summaryTitle:     { ...type.title, fontSize: 18 },
  summarySub:       { fontSize: 13, color: color.textMuted, lineHeight: 18 },
  summaryAmountRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, flexWrap: 'wrap' },
  summaryAmountCap: { fontSize: 12, color: color.textMuted, fontWeight: '600' },
  summaryMeta:      { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: 6, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  summaryMetaItem:  { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%' },
  summaryMetaTxt:   { fontSize: 12, color: color.textSecondary, fontWeight: '500' },
});
