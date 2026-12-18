import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, Section, KeyValue, TextField, FieldRow, FieldLabel, FormFooter, Button, ErrorState, formStyles, theme,
} from '../../../../components/milik';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { cleanDecimal, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import { PAYMENT_PLANS, humanize, saleError } from '../../../../utils/sales';
import { milikAlert } from '../../../../components/milik/dialog';

type AgentOpt = { _id: string; fullName: string };

type OfferPreview = {
  _id: string;
  offerNumber?: string;
  offerAmount: number;
  counterOfferAmount?: number | null;
  status: string;
  listing?: { title?: string; listingNumber?: string } | null;
  buyer?: { fullName?: string } | null;
};

export default function NewDealScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  // Arriving from an accepted Offer (Phase 2) converts via a different endpoint; arriving from a
  // Listing's "Create Deal" action just pre-fills the listing picker.
  const params = useLocalSearchParams<{ offerId?: string; listing?: string }>();
  const offerId = params.offerId ? String(params.offerId) : '';
  const prefillListingId = params.listing ? String(params.listing) : '';

  const [listingId, setListingId] = useState(prefillListingId);
  const [buyerId,   setBuyerId]   = useState('');
  const [agentId,   setAgentId]   = useState('');
  const [agreedPrice, setAgreedPrice] = useState('');
  const [paymentPlan, setPaymentPlan] = useState<string>('installment');
  const [dealDate,    setDealDate]    = useState(todayISO());
  const [expectedClosingDate, setExpectedClosingDate] = useState('');
  const [programmeReference,  setProgrammeReference]  = useState('');
  const [notes, setNotes] = useState('');

  const [listings, setListings] = useState<DropdownItem[]>([]);
  const [buyers,   setBuyers]   = useState<DropdownItem[]>([]);
  const [agents,   setAgents]   = useState<AgentOpt[]>([]);
  const [listingsLoading, setListingsLoading] = useState(false);
  const [buyersLoading,   setBuyersLoading]   = useState(false);
  const [openPicker, setOpenPicker] = useState<'listing' | 'buyer' | null>(null);

  const [offer, setOffer] = useState<OfferPreview | null>(null);
  const [offerLoading, setOfferLoading] = useState(!!offerId);
  const [offerError, setOfferError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Only shown when there's no accepted offer driving this deal — an offer already fixes the listing/buyer.
  useEffect(() => {
    if (offerId) return;
    let alive = true;
    setListingsLoading(true);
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
    api.get('/sale/agents', { params: { limit: 200, status: 'active' } })
      .then(({ data }) => { if (alive) setAgents(Array.isArray(data?.data) ? data.data : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [offerId]);

  // Pre-fill agreedPrice from a listing passed in via query param (e.g. from the Listing detail's "Create Deal").
  useEffect(() => {
    if (offerId || !prefillListingId) return;
    let alive = true;
    api.get(`/sale/listings/${prefillListingId}`)
      .then(({ data }) => { if (alive && data?.askingPrice != null) setAgreedPrice(String(data.askingPrice)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [offerId, prefillListingId]);

  // Offer-driven create: fetch the offer to preview + pre-fill, then convert via its own endpoint on submit.
  useEffect(() => {
    if (!offerId) return;
    let alive = true;
    api.get(`/sale/offers/${offerId}`)
      .then(({ data }) => {
        if (!alive) return;
        setOffer(data);
        setAgreedPrice(String(data?.counterOfferAmount ?? data?.offerAmount ?? ''));
        setOfferError(null);
      })
      .catch((e) => { if (alive) setOfferError(saleError(e, `Could not load this ${T.saleOffer.toLowerCase()}.`)); })
      .finally(() => { if (alive) setOfferLoading(false); });
    return () => { alive = false; };
  }, [offerId, T.saleOffer]);

  const listingSel = listings.find(l => l._id === listingId);
  const buyerSel   = buyers.find(b => b._id === buyerId);

  const handleSubmit = async () => {
    if (savingRef.current) return;
    const price = parseFloat(agreedPrice);
    if (!Number.isFinite(price) || price <= 0) { milikAlert('Price needed', 'Enter the agreed price.'); return; }
    if (!offerId) {
      if (!listingId) { milikAlert(`${T.saleListing} needed`, `Choose the ${T.saleListing.toLowerCase()} being sold.`); return; }
      if (!buyerId)   { milikAlert(`${T.saleBuyer} needed`, `Choose the ${T.saleBuyer.toLowerCase()}.`); return; }
    }

    savingRef.current = true; setSaving(true);
    try {
      const body: Record<string, unknown> = {
        agreedPrice:  price,
        paymentPlan,
        dealDate:            dealDate || undefined,
        expectedClosingDate: paymentPlan === 'cash' ? undefined : (expectedClosingDate || undefined),
        programmeReference:  programmeReference.trim() || undefined,
        notes: notes.trim() || undefined,
      };
      let res;
      if (offerId) {
        res = await api.post(`/sale/deals/from-offer/${offerId}`, body);
      } else {
        res = await api.post('/sale/deals', {
          ...body,
          listing: listingId,
          buyer:   buyerId,
          agent:   agentId || undefined,
        });
      }
      router.replace(`/sales/deals/${res.data._id}` as any);
    } catch (err) {
      milikAlert('Not saved', saleError(err, `Failed to create the ${T.saleDeal.toLowerCase()}.`));
    } finally { savingRef.current = false; setSaving(false); }
  };

  if (offerId && offerLoading) return <MilikLoader fullscreen />;
  if (offerId && (offerError || !offer)) {
    return <Screen><ErrorState message={offerError || 'Offer not found.'} /></Screen>;
  }

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {offer ? (
            <Section title={`Converting ${T.saleOffer.toLowerCase()}`}>
              <KeyValue label={T.saleOffer} value={offer.offerNumber || offer._id} />
              <KeyValue label={T.saleListing} value={offer.listing?.title || offer.listing?.listingNumber || '—'} />
              <KeyValue label={T.saleBuyer} value={offer.buyer?.fullName || '—'} last />
            </Section>
          ) : (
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
          )}

          {!offer && agents.length > 0 ? (
            <Section title={`Assigned ${T.saleAgent.toLowerCase()}`}>
              <View style={[styles.body, styles.chipWrap]}>
                <Chip label="Unassigned" active={!agentId} onPress={() => setAgentId('')} />
                {agents.map(a => <Chip key={a._id} label={a.fullName} active={agentId === a._id} onPress={() => setAgentId(a._id)} />)}
              </View>
            </Section>
          ) : null}

          <Section title="Terms">
            <View style={styles.body}>
              <TextField label="Agreed price" required prefix="KES" value={agreedPrice} onChangeText={t => setAgreedPrice(cleanDecimal(t))}
                placeholder="0.00" keyboardType="decimal-pad" />
              <View style={{ gap: 6 }}>
                <FieldLabel label="Payment plan" />
                <View style={styles.chipWrap}>
                  {PAYMENT_PLANS.map(p => <Chip key={p} label={humanize(p)} active={paymentPlan === p} onPress={() => setPaymentPlan(p)} />)}
                </View>
              </View>
              <FieldRow>
                <View style={{ flex: 1 }}><DateField label={`${T.saleDeal} date`} value={dealDate} onChange={setDealDate} required /></View>
                {paymentPlan !== 'cash' ? (
                  <View style={{ flex: 1 }}><DateField label="Expected closing" value={expectedClosingDate} onChange={setExpectedClosingDate} optional /></View>
                ) : null}
              </FieldRow>
            </View>
          </Section>

          <Section title="Other">
            <View style={styles.body}>
              <TextField
                label="Programme reference"
                value={programmeReference}
                onChangeText={setProgrammeReference}
                placeholder="Optional"
                hint={`Only for a deposit-only ${T.saleDeal.toLowerCase()} (the programme's own allocation or application number).`}
              />
              <TextField label="Notes" value={notes} onChangeText={setNotes} placeholder="Optional" multiline />
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button
            title={`Create ${T.saleDeal.toLowerCase()}${agreedPrice ? ` · ${fmtKES(parseFloat(agreedPrice) || 0)}` : ''}`}
            icon="briefcase-outline"
            flex
            loading={saving}
            onPress={handleSubmit}
            style={{ flex: 2 }}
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
