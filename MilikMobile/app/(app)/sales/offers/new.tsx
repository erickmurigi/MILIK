import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import { Screen, Section, TextField, FieldRow, FormFooter, Button, formStyles, theme } from '../../../../components/milik';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { cleanDecimal, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import { saleError } from '../../../../utils/sales';
import { milikAlert } from '../../../../components/milik/dialog';

type AgentOpt = { _id: string; fullName: string };

export default function NewOfferScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  const params = useLocalSearchParams<{ listing?: string; buyer?: string }>();
  const prefillListingId = params.listing ? String(params.listing) : '';
  const prefillBuyerId   = params.buyer   ? String(params.buyer)   : '';

  const [listingId, setListingId] = useState(prefillListingId);
  const [buyerId,   setBuyerId]   = useState(prefillBuyerId);
  const [agentId,   setAgentId]   = useState('');
  const [offerAmount, setOfferAmount] = useState('');
  const [offerDate,    setOfferDate]    = useState(todayISO());
  const [validityDate, setValidityDate] = useState('');
  const [specialConditions, setSpecialConditions] = useState('');

  const [listings, setListings] = useState<DropdownItem[]>([]);
  const [buyers,   setBuyers]   = useState<DropdownItem[]>([]);
  const [agents,   setAgents]   = useState<AgentOpt[]>([]);
  const [listingsLoading, setListingsLoading] = useState(false);
  const [buyersLoading,   setBuyersLoading]   = useState(false);
  const [openPicker, setOpenPicker] = useState<'listing' | 'buyer' | null>(null);

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    let alive = true;
    setListingsLoading(true);
    // A listing must be available/reserved to accept a new offer — the server re-checks this
    // too, but there's no reason to show a listing that would just 400 on submit.
    api.get('/sale/listings', { params: { statuses: 'available,reserved', limit: 200 } })
      .then(({ data }) => {
        if (!alive) return;
        const rows = Array.isArray(data?.data) ? data.data : [];
        setListings(rows.map((l: any) => ({ _id: l._id, label: l.title, sublabel: l.listingNumber })));
      })
      .catch(() => {})
      .finally(() => { if (alive) setListingsLoading(false); });
    setBuyersLoading(true);
    api.get('/sale/buyers', { params: { limit: 200 } })
      .then(({ data }) => {
        if (!alive) return;
        const rows = Array.isArray(data?.data) ? data.data : [];
        setBuyers(rows.map((b: any) => ({ _id: b._id, label: b.fullName, sublabel: b.buyerNumber })));
      })
      .catch(() => {})
      .finally(() => { if (alive) setBuyersLoading(false); });
    // A scoped agent's own offers are always attributed to themselves server-side (createOffer
    // forces body.agent = req.saleAgentId) — the agents list naturally comes back empty for them,
    // same convention already used in deals/new.tsx, so the picker just doesn't render.
    api.get('/sale/agents', { params: { limit: 200, status: 'active' } })
      .then(({ data }) => { if (alive) setAgents(Array.isArray(data?.data) ? data.data : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const listingSel = listings.find(l => l._id === listingId);
  const buyerSel   = buyers.find(b => b._id === buyerId);

  const handleSubmit = async () => {
    if (savingRef.current) return;
    if (!listingId) { milikAlert(`${T.saleListing} needed`, `Choose the ${T.saleListing.toLowerCase()} being offered on.`); return; }
    if (!buyerId)   { milikAlert(`${T.saleBuyer} needed`, `Choose the ${T.saleBuyer.toLowerCase()}.`); return; }
    const amount = parseFloat(offerAmount);
    if (!Number.isFinite(amount) || amount <= 0) { milikAlert('Amount needed', 'Enter the offer amount.'); return; }

    savingRef.current = true; setSaving(true);
    try {
      const { data } = await api.post('/sale/offers', {
        listing: listingId,
        buyer:   buyerId,
        agent:   agentId || undefined,
        offerAmount: amount,
        offerDate:    offerDate || undefined,
        validityDate: validityDate || undefined,
        specialConditions: specialConditions.trim() || undefined,
      });
      router.replace(`/sales/offers/${data._id}` as any);
    } catch (err) {
      milikAlert('Not saved', saleError(err, `Failed to create the ${T.saleOffer.toLowerCase()}.`));
    } finally { savingRef.current = false; setSaving(false); }
  };

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Section title={T.saleModule}>
            <View style={styles.body}>
              <Dropdown
                label={T.saleListing}
                placeholder={`Choose the ${T.saleListing.toLowerCase()}`}
                selectedId={listingId}
                selectedLabel={listingSel?.label}
                items={listings}
                loading={listingsLoading}
                open={openPicker === 'listing'}
                onToggle={() => setOpenPicker(openPicker === 'listing' ? null : 'listing')}
                onSelect={(it) => { setListingId(it._id); setOpenPicker(null); }}
                required
                emptyText={`No available ${T.saleListings.toLowerCase()} found`}
              />
              <Dropdown
                label={T.saleBuyer}
                placeholder={`Choose the ${T.saleBuyer.toLowerCase()}`}
                selectedId={buyerId}
                selectedLabel={buyerSel?.label}
                items={buyers}
                loading={buyersLoading}
                open={openPicker === 'buyer'}
                onToggle={() => setOpenPicker(openPicker === 'buyer' ? null : 'buyer')}
                onSelect={(it) => { setBuyerId(it._id); setOpenPicker(null); }}
                required
                emptyText={`No ${T.saleBuyers.toLowerCase()} found`}
              />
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

          <Section title={`${T.saleOffer} terms`}>
            <View style={styles.body}>
              <TextField label={`${T.saleOffer} amount`} required prefix="KES" value={offerAmount} onChangeText={t => setOfferAmount(cleanDecimal(t))}
                placeholder="0.00" keyboardType="decimal-pad" />
              <FieldRow>
                <View style={{ flex: 1 }}><DateField label={`${T.saleOffer} date`} value={offerDate} onChange={setOfferDate} required /></View>
                <View style={{ flex: 1 }}><DateField label="Valid until" value={validityDate} onChange={setValidityDate} optional /></View>
              </FieldRow>
              <TextField label="Special conditions" value={specialConditions} onChangeText={setSpecialConditions} placeholder="Optional" multiline />
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button
            title={`Create ${T.saleOffer.toLowerCase()}${offerAmount ? ` · ${fmtKES(parseFloat(offerAmount) || 0)}` : ''}`}
            icon="pricetag-outline"
            flex
            style={{ flex: 2 }}
            loading={saving}
            onPress={handleSubmit}
          />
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
  body: { paddingVertical: space.md, gap: space.md },
  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface, maxWidth: 240 },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },
});
