import { ReactNode, Children, Fragment } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { theme, tones, Tone } from '../../constants/theme';
import { RowSeparator } from './list';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * A titled white group of menu rows (Profile, Settings, Help). Separators are added between
 * children automatically, so callers just list rows.
 */
export function MenuGroup({ title, children, footer }: { title?: string; children: ReactNode; footer?: string }) {
  const items = Children.toArray(children).filter(Boolean);
  return (
    <View style={s.wrap}>
      {title ? <Text style={s.overline}>{title}</Text> : null}
      <View style={s.card}>
        {items.map((child, i) => (
          <Fragment key={i}>
            {i > 0 ? <RowSeparator /> : null}
            {child}
          </Fragment>
        ))}
      </View>
      {footer ? <Text style={s.footer}>{footer}</Text> : null}
    </View>
  );
}

/**
 * One tappable row: tinted icon, label, optional sub-line, and a right side that is either a
 * custom element (switch, value), a spinner while busy, or a chevron when tappable.
 */
export function MenuRow({ icon, label, sub, onPress, right, busy, tone, external }: {
  icon: IconName;
  label: string;
  sub?: string;
  onPress?: () => void;
  right?: ReactNode;
  busy?: boolean;
  tone?: Tone;
  /** Opens something outside the app (browser, phone, mail): shows an outward arrow instead of a chevron. */
  external?: boolean;
}) {
  const t = tone ? tones[tone] : null;
  const body = (
    <>
      <View style={[s.icon, t && { backgroundColor: t.bg }]}>
        <Ionicons name={icon} size={17} color={t ? t.fg : theme.color.primary} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.label, t && { color: t.fg }]} numberOfLines={1}>{label}</Text>
        {sub ? <Text style={s.sub} numberOfLines={2}>{sub}</Text> : null}
      </View>
      {busy
        ? <ActivityIndicator color={theme.color.primary} />
        : right ?? (onPress
          ? <Ionicons name={external ? 'open-outline' : 'chevron-forward'} size={15} color={theme.color.textFaint} />
          : null)}
    </>
  );
  if (!onPress) return <View style={s.row}>{body}</View>;
  return (
    <Pressable
      style={({ pressed }) => [s.row, pressed && s.pressed]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!busy }}
    >
      {body}
    </Pressable>
  );
}

const { color, radius, space } = theme;
const s = StyleSheet.create({
  wrap:     { gap: space.sm },
  overline: { ...theme.type.overline, marginTop: space.sm },
  card: {
    backgroundColor: color.surface, borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, overflow: 'hidden',
  },
  footer:  { fontSize: 12, color: color.textMuted, paddingHorizontal: space.xs },
  row:     { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 10, minHeight: 52 },
  pressed: { backgroundColor: color.pressed },
  icon:    { width: 32, height: 32, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  label:   { fontSize: 15, fontWeight: '600', color: color.text },
  sub:     { fontSize: 12, color: color.textMuted, marginTop: 2 },
});
