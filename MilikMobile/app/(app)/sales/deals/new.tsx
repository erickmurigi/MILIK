import { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { cleanDecimal, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import { PAYMENT_PLANS, SBG, SC, humanize, saleError } from '../../../../utils/sales';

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
    if (!Number.isFinite(price) || price <= 0) { Alert.alert('Price needed', 'Enter the agreed price.'); return; }
    if (!offerId) {
      if (!listingId) { Alert.alert(`${T.saleListing} needed`, `Choose the ${T.saleListing.toLowerCase()} being sold.`); return; }
      if (!buyerId)   { Alert.alert(`${T.saleBuyer} needed`, `Choose the ${T.saleBuyer.toLowerCase()}.`); return; }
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
      Alert.alert('Not saved', saleError(err, `Failed to create the ${T.saleDeal.toLowerCase()}.`));
    } finally { savingRef.current = false; setSaving(false); }
  };

  if (offerId && offerLoading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.centerWrap}><ActivityIndicator color={SC} /></View>
      </SafeAreaView>
    );
  }
  if (offerId && (offerError || !offer)) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.centerWrap}><Text style={styles.errTxt}>{offerError || 'Offer not found.'}</Text></View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          {offer ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>CONVERTING {T.saleOffer.toUpperCase()}</Text>
              <View style={styles.offerCard}>
                <Text style={styles.offerTitle}>{offer.offerNumber || offer._id}</Text>
                <Text style={styles.offerSub}>{offer.listing?.title || offer.listing?.listingNumber || '—'}</Text>
                <Text style={styles.offerSub}>{offer.buyer?.fullName || '—'}</Text>
              </View>
            </View>
          ) : (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{T.saleModule.toUpperCase()}</Text>
              <Dropdown
                label={T.saleListing}
                placeholder={`Choose the ${T.saleListing.toLowerCase()}...`}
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
              <View style={{ height: 10 }} />
              <Dropdown
                label={T.saleBuyer}
                placeholder={`Choose the ${T.saleBuyer.toLowerCase()}...`}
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
          )}

          {!offer && agents.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>ASSIGNED {T.saleAgent.toUpperCase()}</Text>
              <View style={styles.chipRow}>
                <TouchableOpacity style={[styles.chip, !agentId && styles.chipActive]} onPress={() => setAgentId('')}>
                  <Text style={[styles.chipTxt, !agentId && styles.chipTxtActive]}>Unassigned</Text>
                </TouchableOpacity>
                {agents.map(a => (
                  <TouchableOpacity key={a._id} style={[styles.chip, agentId === a._id && styles.chipActive]} onPress={() => setAgentId(a._id)}>
                    <Text style={[styles.chipTxt, agentId === a._id && styles.chipTxtActive]}>{a.fullName}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>AGREED PRICE (KES) *</Text>
            <TextInput style={styles.input} value={agreedPrice} onChangeText={t => setAgreedPrice(cleanDecimal(t))}
              placeholder="0.00" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" />
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>PAYMENT PLAN</Text>
            <View style={styles.chipRow}>
              {PAYMENT_PLANS.map(p => (
                <TouchableOpacity key={p} style={[styles.chip, paymentPlan === p && styles.chipActive]} onPress={() => setPaymentPlan(p)}>
                  <Text style={[styles.chipTxt, paymentPlan === p && styles.chipTxtActive]}>{humanize(p)}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <DateField label="DEAL DATE" value={dealDate} onChange={setDealDate} required />
              </View>
              {paymentPlan !== 'cash' ? (
                <View style={{ flex: 1 }}>
                  <DateField label="EXPECTED CLOSING" value={expectedClosingDate} onChange={setExpectedClosingDate} optional />
                </View>
              ) : null}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>PROGRAMME REFERENCE</Text>
            <Text style={styles.hint}>Only relevant for a deposit-only {T.saleDeal.toLowerCase()} (the programme's own allocation / application number).</Text>
            <TextInput style={styles.input} value={programmeReference} onChangeText={setProgrammeReference}
              placeholder="Optional" placeholderTextColor="#94A3B8" />
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>NOTES</Text>
            <TextInput
              style={[styles.input, styles.textarea]}
              value={notes} onChangeText={setNotes}
              placeholder="Optional notes..."
              placeholderTextColor="#94A3B8"
              multiline numberOfLines={3} textAlignVertical="top"
            />
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={[styles.submitBtn, saving && { opacity: 0.6 }]} onPress={handleSubmit} disabled={saving} activeOpacity={0.85}>
            {saving ? <ActivityIndicator color="#fff" size="small" /> : (
              <>
                <Ionicons name="briefcase-outline" size={18} color="#fff" />
                <Text style={styles.submitTxt}>Create {T.saleDeal}{agreedPrice ? ` · ${fmtKES(parseFloat(agreedPrice) || 0)}` : ''}</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 20, paddingBottom: 16 },
  centerWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errTxt: { fontSize: 14, color: '#B91C1C', textAlign: 'center' },

  section:      { gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  hint:         { fontSize: 11, color: '#94A3B8', marginTop: -4 },
  row2:         { flexDirection: 'row', gap: 10 },

  input: {
    backgroundColor: '#fff', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A',
  },
  textarea: { minHeight: 80, paddingTop: 11 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20,
    backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0',
  },
  chipActive:   { backgroundColor: SC + '15', borderColor: SC },
  chipTxt:      { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTxtActive:{ color: SC, fontWeight: '700' },

  offerCard: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1.5, borderColor: '#E2E8F0', padding: 14, gap: 2 },
  offerTitle:{ fontSize: 13, fontWeight: '800', color: '#0F172A' },
  offerSub:  { fontSize: 12, color: '#64748B' },

  footer: { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16 },
  submitBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: SC, borderRadius: 14, paddingVertical: 15,
  },
  submitTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },
});
