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
import { SBG, SC, saleError } from '../../../../utils/sales';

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
    if (!listingId) { Alert.alert(`${T.saleListing} needed`, `Choose the ${T.saleListing.toLowerCase()} being offered on.`); return; }
    if (!buyerId)   { Alert.alert(`${T.saleBuyer} needed`, `Choose the ${T.saleBuyer.toLowerCase()}.`); return; }
    const amount = parseFloat(offerAmount);
    if (!Number.isFinite(amount) || amount <= 0) { Alert.alert('Amount needed', 'Enter the offer amount.'); return; }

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
      Alert.alert('Not saved', saleError(err, `Failed to create the ${T.saleOffer.toLowerCase()}.`));
    } finally { savingRef.current = false; setSaving(false); }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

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

          {agents.length > 0 ? (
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
            <Text style={styles.sectionLabel}>OFFER AMOUNT (KES) *</Text>
            <TextInput style={styles.input} value={offerAmount} onChangeText={t => setOfferAmount(cleanDecimal(t))}
              placeholder="0.00" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" />
          </View>

          <View style={styles.section}>
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <DateField label="OFFER DATE" value={offerDate} onChange={setOfferDate} required />
              </View>
              <View style={{ flex: 1 }}>
                <DateField label="VALID UNTIL" value={validityDate} onChange={setValidityDate} optional />
              </View>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>SPECIAL CONDITIONS</Text>
            <TextInput
              style={[styles.input, styles.textarea]}
              value={specialConditions} onChangeText={setSpecialConditions}
              placeholder="Optional..."
              placeholderTextColor="#94A3B8"
              multiline numberOfLines={3} textAlignVertical="top"
            />
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={[styles.submitBtn, saving && { opacity: 0.6 }]} onPress={handleSubmit} disabled={saving} activeOpacity={0.85}>
            {saving ? <ActivityIndicator color="#fff" size="small" /> : (
              <>
                <Ionicons name="pricetag-outline" size={18} color="#fff" />
                <Text style={styles.submitTxt}>Create {T.saleOffer}{offerAmount ? ` · ${fmtKES(parseFloat(offerAmount) || 0)}` : ''}</Text>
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

  section:      { gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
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

  footer: { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16 },
  submitBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: SC, borderRadius: 14, paddingVertical: 15,
  },
  submitTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },
});
