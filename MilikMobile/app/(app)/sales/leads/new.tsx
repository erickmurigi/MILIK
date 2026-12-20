import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { DateField } from '../../../../components/ui/DateField';
import { Screen, Section, TextField, FieldRow, FormFooter, Button, formStyles, theme } from '../../../../components/milik';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { cleanDecimal } from '../../../../utils/pmsFormat';
import { saleError } from '../../../../utils/sales';
import { milikAlert } from '../../../../components/milik/dialog';

type AgentOpt = { _id: string; fullName: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function NewLeadScreen() {
  const router = useRouter();
  const { stages, sources, terms: T } = useSaleSettings();

  const [fullName,  setFullName]  = useState('');
  const [phone,     setPhone]     = useState('');
  const [email,     setEmail]     = useState('');
  const [source,    setSource]    = useState('');
  const [agentId,   setAgentId]   = useState('');
  const [followUp,  setFollowUp]  = useState('');
  const [budgetMin, setBudgetMin] = useState('');
  const [budgetMax, setBudgetMax] = useState('');
  const [notes,     setNotes]     = useState('');
  const [agents,    setAgents]    = useState<AgentOpt[]>([]);
  const [saving,    setSaving]    = useState(false);
  const savingRef = useRef(false);

  // Lead sources are configured per company (Sale Settings); start on the first one
  const sourceValue = source && sources.some(s => s.value === source) ? source : (sources[0]?.value ?? 'walk_in');
  // New leads start at the first open stage of the company's pipeline
  const startStatus = stages.find(s => s.value !== 'converted' && s.value !== 'lost')?.value ?? 'new';

  // Optional: who follows this lead up. Agent-restricted users are assigned to themselves by the server anyway.
  useEffect(() => {
    let alive = true;
    api.get('/sale/agents', { params: { limit: 200, status: 'active' } })
      .then(({ data }) => { if (alive) setAgents(Array.isArray(data?.data) ? data.data : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const handleSubmit = async () => {
    if (savingRef.current) return;
    const name = fullName.trim();
    if (!name) { milikAlert('Name needed', `Enter the ${T.saleLead.toLowerCase()}'s full name.`); return; }
    if (phone.trim() && phone.replace(/\D/g, '').length < 7) { milikAlert('Check the phone number', 'That phone number looks too short.'); return; }
    if (email.trim() && !EMAIL_RE.test(email.trim())) { milikAlert('Check the email', 'That email address does not look right.'); return; }
    const min = budgetMin ? parseFloat(budgetMin) : 0;
    const max = budgetMax ? parseFloat(budgetMax) : 0;
    if (min && max && min > max) { milikAlert('Check the budget', 'The minimum budget is more than the maximum.'); return; }

    const body = {
      fullName:  name,
      phone:     phone.trim(),
      email:     email.trim(),
      source:    sourceValue,
      status:    startStatus,
      assignedAgent:    agentId || undefined,
      nextFollowUpDate: followUp || undefined,
      budgetMin: min || undefined,
      budgetMax: max || undefined,
      notes:     notes.trim() || undefined,
    };
    const save = async (allowDuplicate = false) => {
      savingRef.current = true; setSaving(true);
      try {
        await api.post('/sale/leads', allowDuplicate ? { ...body, allowDuplicate: true } : body);
        router.back();
      } catch (err: any) {
        const data = err?.response?.data;
        // Same phone as an existing customer: the user decides whether this is someone new
        if (err?.response?.status === 409 && data?.code === 'DUPLICATE_PHONE') {
          milikAlert('Possible duplicate customer', `${data.message} Save this one anyway?`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Save anyway', onPress: () => { void save(true); } },
          ]);
        } else {
          milikAlert('Not saved', saleError(err, `Failed to create the ${T.saleLead.toLowerCase()}.`));
        }
      } finally { savingRef.current = false; setSaving(false); }
    };
    await save();
  };

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Section title="Contact details">
            <View style={styles.body}>
              <TextField label="Full name" required value={fullName} onChangeText={setFullName} placeholder="e.g. James Kamau" autoCapitalize="words" />
              <FieldRow>
                <TextField label="Phone" value={phone} onChangeText={setPhone} placeholder="07XX XXX XXX" keyboardType="phone-pad" />
                <TextField label="Email" value={email} onChangeText={setEmail} placeholder="Optional" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              </FieldRow>
            </View>
          </Section>

          <Section title={`${T.saleLead} source`}>
            <View style={[styles.body, styles.chipWrap]}>
              {sources.map(s => <Chip key={s.value} label={s.label} active={sourceValue === s.value} onPress={() => setSource(s.value)} />)}
            </View>
          </Section>

          {agents.length > 0 ? (
            <Section title={`Assigned ${T.saleAgent.toLowerCase()}`}>
              <View style={[styles.body, styles.chipWrap]}>
                <Chip label="Unassigned" active={!agentId} onPress={() => setAgentId('')} />
                {agents.map(a => <Chip key={a._id} label={a.fullName} active={agentId === a._id} onPress={() => setAgentId(a._id)} />)}
              </View>
            </Section>
          ) : null}

          <Section title="Follow-up and budget">
            <View style={styles.body}>
              <DateField label="Next follow-up" value={followUp} onChange={setFollowUp} optional />
              <FieldRow>
                <TextField label="Budget from" prefix="KES" value={budgetMin} onChangeText={t => setBudgetMin(cleanDecimal(t))} placeholder="0" keyboardType="decimal-pad" />
                <TextField label="Budget to" prefix="KES" value={budgetMax} onChangeText={t => setBudgetMax(cleanDecimal(t))} placeholder="0" keyboardType="decimal-pad" />
              </FieldRow>
            </View>
          </Section>

          <Section title="Notes">
            <View style={styles.body}>
              <TextField value={notes} onChangeText={setNotes} placeholder={`Anything else about this ${T.saleLead.toLowerCase()}`} multiline />
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button title={`Save ${T.saleLead.toLowerCase()}`} icon="person-add-outline" flex loading={saving} onPress={handleSubmit} />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

/** Square selectable chip. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && { backgroundColor: theme.color.pressed }]}
    >
      <Text style={[styles.chipTxt, active && styles.chipTxtActive]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  body:          { paddingVertical: space.md, gap: space.md },
  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },
});
