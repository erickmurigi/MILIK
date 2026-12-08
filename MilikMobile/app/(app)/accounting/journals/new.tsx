import { useEffect, useState } from 'react';
import { View, Text, ScrollView, Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { DateField } from '../../../../components/ui/DateField';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import {
  Screen, Section, TextField, FieldRow, FormFooter, Button, Notice, IconButton, theme, tones,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { apiError, fmtMoney } from '../../../../utils/pmsFormat';

type Line = { id: string; accountId: string; accountName: string; description: string; debit: string; credit: string };

const mkLine = (): Line => ({ id: String(Date.now() + Math.random()), accountId: '', accountName: '', description: '', debit: '', credit: '' });

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function NewJournalScreen() {
  const router = useRouter();
  const { can, requireJournalApproval } = useApprovals();

  const [date, setDate] = useState(todayStr());
  const [reference, setReference] = useState('');
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState<Line[]>([mkLine(), mkLine()]);
  const [submitting, setSubmitting] = useState<'draft' | 'second' | null>(null);

  const [accounts, setAccounts] = useState<DropdownItem[]>([]);
  const [acctLoading, setAcctLoading] = useState(false);
  const [openLineId, setOpenLineId] = useState<string | null>(null);

  useEffect(() => {
    setAcctLoading(true);
    api.get('/chart-of-accounts', { params: { limit: 500 } })
      .then(res => {
        const raw = res.data?.data ?? res.data;
        const rows = Array.isArray(raw) ? raw : (raw?.accounts ?? []);
        setAccounts(rows.map((a: any) => ({ _id: a._id, label: a.name, sublabel: a.code })));
      })
      .catch(() => {})
      .finally(() => setAcctLoading(false));
  }, []);

  const updateLine = (id: string, patch: Partial<Line>) => setLines(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));
  const removeLine = (id: string) => { if (lines.length > 2) setLines(prev => prev.filter(l => l.id !== id)); };

  const totalDebit = lines.reduce((s, l) => s + (parseFloat(l.debit) || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0);
  const balanced = Math.abs(totalDebit - totalCredit) < 0.01 && totalDebit > 0;

  // The second button posts straight away only when the company allows it and the user may post;
  // otherwise it sends the journal for review — never a post the server will refuse.
  const canPost = can('journals', 'process', 'accounts') && !requireJournalApproval;
  const secondLabel = canPost ? 'Save & post' : 'Save & submit';

  const handleSubmit = async (second: boolean) => {
    if (!narration.trim()) { Alert.alert('Narration needed', 'Describe what this journal is for.'); return; }
    if (lines.some(l => !l.accountId && (parseFloat(l.debit) > 0 || parseFloat(l.credit) > 0))) {
      Alert.alert('Account needed', 'Choose an account for every line that has an amount.'); return;
    }
    if (!balanced) {
      Alert.alert('Not balanced', `Debits ${fmtMoney(totalDebit)} and credits ${fmtMoney(totalCredit)} must be equal.`); return;
    }

    const validLines = lines.filter(l => l.accountId && (parseFloat(l.debit) > 0 || parseFloat(l.credit) > 0));
    setSubmitting(second ? 'second' : 'draft');
    let createdId: string | null = null;
    try {
      const res = await api.post('/journals', {
        date,
        reference: reference.trim() || undefined,
        narration: narration.trim(),
        lines: validLines.map(l => ({
          account: l.accountId,
          description: l.description.trim() || undefined,
          debit: parseFloat(l.debit) || 0,
          credit: parseFloat(l.credit) || 0,
        })),
      });
      createdId = res.data?.data?._id ?? res.data?._id ?? null;
    } catch (err) {
      setSubmitting(null);
      Alert.alert('Not saved', apiError(err, 'Could not save this journal.'));
      return;
    }

    if (!second || !createdId) { setSubmitting(null); router.back(); return; }

    try {
      await api.post(`/journals/${createdId}/${canPost ? 'post' : 'submit'}`);
      setSubmitting(null);
      router.back();
    } catch (err) {
      // The journal is saved; open it instead of leaving the form up (a second tap would duplicate it).
      setSubmitting(null);
      Alert.alert(
        'Saved as draft',
        `${apiError(err, canPost ? 'It could not be posted.' : 'It could not be submitted.')}\n\nThe journal is saved as a draft.`,
      );
      router.replace(`/accounting/journals/${createdId}` as any);
    }
  };

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {requireJournalApproval ? (
            <Notice tone="info" text="Your company requires approval before journals are posted. This one will be sent for review." />
          ) : null}

          <Section title="Journal details">
            <View style={styles.body}>
              <FieldRow>
                <View style={{ flex: 1 }}><DateField label="Date" value={date} onChange={setDate} required /></View>
                <TextField label="Reference" value={reference} onChangeText={setReference} placeholder="Optional" autoCapitalize="characters" />
              </FieldRow>
              <TextField label="Narration" required value={narration} onChangeText={setNarration} placeholder="What is this journal for?" multiline />
            </View>
          </Section>

          <Section title={`Lines · ${lines.length}`}>
            <View style={styles.body}>
              {lines.map((line, i) => (
                <View key={line.id} style={[styles.line, i > 0 && styles.lineDivider]}>
                  <View style={styles.lineHead}>
                    <Text style={styles.lineNum}>Line {i + 1}</Text>
                    {lines.length > 2 ? <IconButton icon="trash-outline" tone="danger" label={`Remove line ${i + 1}`} onPress={() => removeLine(line.id)} /> : null}
                  </View>
                  <Dropdown
                    label="Account"
                    placeholder="Select account"
                    selectedId={line.accountId}
                    selectedLabel={line.accountName}
                    items={accounts}
                    loading={acctLoading}
                    open={openLineId === line.id}
                    onToggle={() => setOpenLineId(openLineId === line.id ? null : line.id)}
                    onSelect={(item) => { updateLine(line.id, { accountId: item._id, accountName: item.label }); setOpenLineId(null); }}
                    onClear={() => updateLine(line.id, { accountId: '', accountName: '' })}
                  />
                  <TextField value={line.description} onChangeText={v => updateLine(line.id, { description: v })} placeholder="Line description (optional)" />
                  <FieldRow>
                    <TextField label="Debit" value={line.debit} keyboardType="decimal-pad" placeholder="0.00"
                      onChangeText={v => updateLine(line.id, { debit: v, credit: v ? '' : line.credit })} />
                    <TextField label="Credit" value={line.credit} keyboardType="decimal-pad" placeholder="0.00"
                      onChangeText={v => updateLine(line.id, { credit: v, debit: v ? '' : line.debit })} />
                  </FieldRow>
                </View>
              ))}

              <Pressable onPress={() => setLines(prev => [...prev, mkLine()])} style={({ pressed }) => [styles.addLine, pressed && { backgroundColor: theme.color.pressed }]}>
                <Ionicons name="add" size={16} color={theme.color.primary} />
                <Text style={styles.addLineTxt}>Add line</Text>
              </Pressable>
            </View>
          </Section>

          <View style={[styles.totals, { borderColor: balanced ? tones.success.border : tones.warning.border, backgroundColor: balanced ? tones.success.bg : tones.warning.bg }]}>
            <Ionicons name={balanced ? 'checkmark-circle' : 'alert-circle'} size={17} color={balanced ? tones.success.fg : tones.warning.fg} />
            <Text style={[styles.totalsTxt, { color: balanced ? tones.success.fg : tones.warning.fg }]}>
              {balanced ? 'Balanced' : 'Not balanced'}
            </Text>
            <Text style={styles.totalsNums}>Dr {fmtMoney(totalDebit)}  ·  Cr {fmtMoney(totalCredit)}</Text>
          </View>
        </ScrollView>

        <FormFooter>
          <Button title="Save draft" variant="outline" flex disabled={!!submitting} loading={submitting === 'draft'} onPress={() => handleSubmit(false)} />
          <Button title={secondLabel} icon={canPost ? 'checkmark-done' : 'send-outline'} flex disabled={!balanced || !!submitting} loading={submitting === 'second'} onPress={() => handleSubmit(true)} />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:      { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:        { paddingVertical: space.md, gap: space.md },
  line:        { gap: space.sm },
  lineDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, paddingTop: space.md },
  lineHead:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28 },
  lineNum:     { ...theme.type.overline },
  addLine:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 40, borderWidth: 1, borderStyle: 'dashed', borderColor: '#C9DDD3', borderRadius: theme.radius.sm },
  addLineTxt:  { fontSize: 13, fontWeight: '700', color: color.primary },
  totals:      { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: theme.radius.sm, borderWidth: StyleSheet.hairlineWidth },
  totalsTxt:   { fontSize: 13, fontWeight: '800' },
  totalsNums:  { marginLeft: 'auto', fontSize: 12.5, fontWeight: '600', color: color.textSecondary, fontVariant: ['tabular-nums'] },
});
