import { View, Text, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { theme } from '../../constants/theme';
import { fmtMoney, fmtDate } from '../../utils/pmsFormat';

const TRIAL_WARN_DAYS = 5;

type Licence = { status?: string; suspendsOn?: string | null; overdueAmount?: number } | null | undefined;

/** Same warnings as the web app's LicenceNotice (DashboardLayout.jsx): payment overdue, or a trial about to
 *  end. Once suspended everyone is signed out with the reason (services/api.ts), so nothing shows here. */
export const licenceWarning = (licence: Licence, now = Date.now()): string | null => {
  const on = licence?.suspendsOn ? new Date(licence.suspendsOn) : null;
  if (licence?.status === 'grace') {
    const amount = fmtMoney(Number(licence.overdueAmount || 0));
    // No date means a perpetual licence late on support fees, which is never suspended.
    if (!on) return `Your Milik support payment of KES ${amount} is overdue.`;
    return `Your Milik subscription payment of KES ${amount} is overdue. Access will be suspended on ${fmtDate(on)} unless it is paid.`;
  }
  if (licence?.status === 'trial' && on && on.getTime() - now < TRIAL_WARN_DAYS * 864e5) {
    return `Your free trial ends on ${fmtDate(on)}. Contact Milik to keep using it.`;
  }
  return null;
};

export default function LicenceNotice({ licence }: { licence: Licence }) {
  const text = licenceWarning(licence);
  if (!text) return null;
  return (
    <View style={styles.card} accessibilityRole="alert">
      <Ionicons name="alert-circle" size={18} color={theme.color.accent} />
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

const { color, radius, space } = theme;

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.md, paddingVertical: 10,
    backgroundColor: color.accentTint, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: color.accent,
  },
  text: { flex: 1, fontSize: 13, fontWeight: '600', lineHeight: 18, color: color.text },
});
