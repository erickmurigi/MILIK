import { useState } from 'react';
import { ScrollView, View, Text, StyleSheet, Pressable, Linking, LayoutAnimation } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSelector } from 'react-redux';
import { RootState } from '../../redux/store';
import { MenuGroup, MenuRow, theme } from '../../components/milik';
import {
  SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY, SUPPORT_WHATSAPP,
  appVersionLabel, deviceLabel,
} from '../../utils/appInfo';
import { milikAlert } from '../../components/milik/dialog';

const FAQ: { q: string; a: string }[] = [
  {
    q: 'How do I switch between companies?',
    a: 'Open Profile and tap Switch company. You only see the companies your account has access to.',
  },
  {
    q: 'Is the app showing the same figures as the web system?',
    a: 'Yes. The app and the web system read the same live records, so an invoice, receipt or payment entered on one shows on the other straight away. Pull down on a list to refresh it.',
  },
  {
    q: 'Why are some reversed or cancelled documents missing from lists?',
    a: 'Reversed and cancelled documents are kept for the audit trail but hidden from working lists, so they never count as overdue or outstanding. Open a tenant statement to see the full history.',
  },
  {
    q: 'I am not getting payment notifications.',
    a: 'Go to Settings and tap Send test notification. If it says notifications are off, allow them for Milik in the phone settings and make sure the phone is not on Do Not Disturb.',
  },
  {
    q: 'Why can\'t I see a module or a button?',
    a: 'What you see depends on the modules your company uses and the permissions on your user account. Ask your Milik administrator to update your access.',
  },
  {
    q: 'I forgot my password.',
    a: 'Contact your company administrator or Milik support and we will reset it for you.',
  },
  {
    q: 'How do I lock the app with my fingerprint?',
    a: 'Go to Settings, then turn on Unlock with Face ID / fingerprint. The phone must already have a fingerprint or face set up.',
  },
];

function openUrl(url: string, fallback: string) {
  Linking.openURL(url).catch(() => milikAlert('Could not open', fallback));
}

function FaqItem({ q, a, open, onToggle }: { q: string; a: string; open: boolean; onToggle: () => void }) {
  return (
    <Pressable
      onPress={onToggle}
      style={({ pressed }) => [styles.faq, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
    >
      <View style={styles.faqHead}>
        <Text style={styles.faqQ}>{q}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={theme.color.textFaint} />
      </View>
      {open ? <Text style={styles.faqA}>{a}</Text> : null}
    </Pressable>
  );
}

export default function HelpScreen() {
  const { user, company } = useSelector((s: RootState) => s.auth);
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  const toggle = (i: number) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpenIdx(prev => (prev === i ? null : i));
  };

  // Pre-fills the details support always asks for first, so the user only has to describe the problem.
  const reportProblem = () => {
    const subject = `Milik app problem${company?.companyName ? ` – ${company.companyName}` : ''}`;
    const body = [
      'What happened:',
      '',
      '',
      'What I expected:',
      '',
      '',
      '----',
      `App version: ${appVersionLabel()}`,
      `Phone: ${deviceLabel()}`,
      company?.companyName ? `Company: ${company.companyName}${company.companyCode ? ` (${company.companyCode})` : ''}` : null,
      user?.email ? `User: ${user.email}` : null,
    ].filter(l => l !== null).join('\n');
    openUrl(
      `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
      `No email app was found. Please write to ${SUPPORT_EMAIL}.`,
    );
  };

  const whatsappText = encodeURIComponent(`Hello Milik support${company?.companyName ? `, this is ${company.companyName}` : ''}. `);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
      <MenuGroup title="Contact support" footer="WhatsApp is the fastest way to reach us.">
        <MenuRow
          icon="logo-whatsapp"
          label="Chat on WhatsApp"
          sub={SUPPORT_PHONE_DISPLAY}
          onPress={() => openUrl(`https://wa.me/${SUPPORT_WHATSAPP}?text=${whatsappText}`, 'WhatsApp could not be opened on this phone.')}
          external
        />
        <MenuRow
          icon="call-outline"
          label="Call us"
          sub={SUPPORT_PHONE_DISPLAY}
          onPress={() => openUrl(`tel:${SUPPORT_PHONE}`, `Please call ${SUPPORT_PHONE_DISPLAY}.`)}
          external
        />
        <MenuRow
          icon="mail-outline"
          label="Email us"
          sub={SUPPORT_EMAIL}
          onPress={() => openUrl(`mailto:${SUPPORT_EMAIL}`, `Please write to ${SUPPORT_EMAIL}.`)}
          external
        />
      </MenuGroup>

      <MenuGroup title="Something not working?">
        <MenuRow
          icon="bug-outline"
          label="Report a problem"
          sub="Opens an email with your app and phone details filled in"
          onPress={reportProblem}
          external
        />
      </MenuGroup>

      <MenuGroup title="Common questions">
        {FAQ.map((f, i) => (
          <FaqItem key={f.q} q={f.q} a={f.a} open={openIdx === i} onToggle={() => toggle(i)} />
        ))}
      </MenuGroup>

      <Text style={styles.version}>Milik {appVersionLabel()}</Text>
    </ScrollView>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  screen:  { flex: 1, backgroundColor: color.background },
  body:    { padding: space.lg, gap: space.sm, paddingBottom: space.xxl },
  pressed: { backgroundColor: color.pressed },
  faq:     { paddingHorizontal: space.lg, paddingVertical: 12, gap: 6 },
  faqHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  faqQ:    { flex: 1, fontSize: 14.5, fontWeight: '600', color: color.text },
  faqA:    { fontSize: 13.5, lineHeight: 19, color: color.textSecondary },
  version: { textAlign: 'center', fontSize: 12, color: color.textFaint, marginTop: space.md },
});
