import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable, Image } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import { Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, ErrorState, theme } from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { uploadImages } from '../../../../utils/uploadImages';
import { fmtDate, fmtKES, fmtNumber } from '../../../../utils/pmsFormat';
import { LISTING_STATUS_STYLE, humanize, refName, saleError } from '../../../../utils/sales';
import { API_BASE_URL } from '../../../../constants';
import type { RootState } from '../../../../redux/store';
import { milikAlert } from '../../../../components/milik/dialog';

type Listing = {
  _id:            string;
  listingNumber?: string;
  title:          string;
  propertyType?:  string;
  description?:   string;
  size?:          number | null;
  sizeUnit?:      string;
  location?:      string;
  town?:          string;
  county?:        string;
  askingPrice:    number;
  negotiable?:    boolean;
  status:         string;
  titleDeedAvailable?: boolean;
  titleDeedNumber?: string;
  amenities?:     string[];
  unitNumber?:    string;
  block?:         string;
  listedDate?:    string;
  notes?:         string;
  project?:       { name?: string; projectNumber?: string } | null;
  effectiveAgent?: { fullName?: string; phone?: string } | null;
  agentInherited?: boolean;
  images?:        string[];
};

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  const { can } = useApprovals();
  const authToken = useSelector((s: RootState) => s.auth.token);

  const [listing,    setListing]    = useState<Listing | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [photoBusy,  setPhotoBusy]  = useState(false);
  const reqRef = useRef(0);
  const termRef = useRef(T);
  termRef.current = T;

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true); else setRefreshing(true);
    try {
      const { data } = await api.get(`/sale/listings/${id}`);
      if (rid !== reqRef.current) return;
      setListing(data);
      setError(null);
    } catch (e) {
      if (rid !== reqRef.current) return;
      setError(saleError(e, `Could not load this ${termRef.current.saleListing.toLowerCase()}.`));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);

  const addPhotos = async (uris: string[]) => {
    setPhotoBusy(true);
    try {
      const images = await uploadImages(`/sale/listings/${id}/images`, uris);
      setListing(prev => (prev ? { ...prev, images } : prev));
    } catch (err) {
      milikAlert('Not uploaded', saleError(err, 'Failed to upload photos.'));
    } finally { setPhotoBusy(false); }
  };

  const removePhoto = async (url: string) => {
    setPhotoBusy(true);
    try {
      const { data } = await api.delete(`/sale/listings/${id}/images`, { data: { url } });
      setListing(prev => (prev ? { ...prev, images: Array.isArray(data?.images) ? data.images : prev.images } : prev));
    } catch (err) {
      milikAlert('Not removed', saleError(err, 'Failed to remove this photo.'));
    } finally { setPhotoBusy(false); }
  };

  if (loading && !listing) return <MilikLoader fullscreen />;
  if (!listing) {
    return <Screen><ErrorState message={error || `Could not load this ${T.saleListing.toLowerCase()}.`} onRetry={() => load('initial')} /></Screen>;
  }

  const sc    = LISTING_STATUS_STYLE[listing.status] ?? LISTING_STATUS_STYLE.available;
  const place = [listing.location, listing.town, listing.county].filter(Boolean).join(', ');
  const agent = refName(listing.effectiveAgent, 'fullName');
  const unit  = [listing.unitNumber ? `${T.saleUnit} ${listing.unitNumber}` : '', listing.block ? `Block ${listing.block}` : ''].filter(Boolean).join(' · ');
  const amenities = (listing.amenities ?? []).filter(Boolean);
  const images = listing.images ?? [];

  const canEditPhotos = can('sale-listings', 'update', 'propertySale');
  const canOffer = can('sale-offers', 'create', 'propertySale');
  const canDeal  = can('sale-deals', 'create', 'propertySale');
  const sellable = ['available', 'reserved'].includes(listing.status);

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {/* a refresh that failed keeps the old data on screen, so say so */}
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

        <SummaryHeader
          overline={listing.listingNumber}
          title={listing.title}
          subtitle={place || undefined}
          status={sc.label}
          statusTone={sc.tone}
          amount={fmtKES(listing.askingPrice)}
          amountCaption={listing.negotiable ? 'asking · negotiable' : 'asking'}
        />

        <Section title="Details">
          <KeyValue label="Type" value={listing.propertyType ? humanize(listing.propertyType) : ''} />
          <KeyValue label={T.saleProject} value={listing.project?.name} />
          <KeyValue label={T.saleUnit} value={unit} />
          <KeyValue label="Size" value={listing.size ? `${fmtNumber(listing.size)} ${listing.sizeUnit ?? 'sqm'}` : ''} />
          <KeyValue label="Title deed" value={listing.titleDeedAvailable ? (listing.titleDeedNumber || 'Available') : 'Not available'} />
          <KeyValue label={T.saleAgent} value={agent ? `${agent}${listing.agentInherited ? ` (from ${T.saleProject.toLowerCase()})` : ''}` : ''} />
          <KeyValue label="Listed" value={listing.listedDate ? fmtDate(listing.listedDate) : ''} last={!listing.description && !listing.notes} />
          {listing.description ? <Text style={styles.note}><Text style={styles.noteLabel}>Description  </Text>{listing.description}</Text> : null}
          {listing.notes ? <Text style={styles.note}><Text style={styles.noteLabel}>Notes  </Text>{listing.notes}</Text> : null}
        </Section>

        {amenities.length > 0 ? (
          <Section title="Amenities">
            <View style={styles.chipWrap}>
              {amenities.map(a => <View key={a} style={styles.chip}><Text style={styles.chipTxt}>{a}</Text></View>)}
            </View>
          </Section>
        ) : null}

        <Section title="Photos" right={<Text style={styles.count}>{images.length} of 10</Text>}>
          <View style={styles.body}>
            {images.length > 0 ? (
              <View style={styles.photoGrid}>
                {images.map(path => {
                  const uri = `${API_BASE_URL}${path}`;
                  return (
                    <View key={path} style={styles.photoWrap}>
                      <Image source={{ uri, headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined }} style={styles.photo} />
                      {!photoBusy && canEditPhotos ? (
                        <Pressable style={styles.photoRemove} onPress={() => removePhoto(path)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove photo">
                          <Ionicons name="close" size={14} color={theme.color.textInverse} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : !canEditPhotos ? <Text style={styles.muted}>No photos yet.</Text> : null}
            {canEditPhotos ? (
              <PhotoPicker images={[]} onAdd={addPhotos} max={Math.max(0, 10 - images.length)} label="" busy={photoBusy} />
            ) : null}
          </View>
        </Section>
      </ScrollView>

      {sellable && (canOffer || canDeal) ? (
        <ActionBar>
          {canOffer ? (
            <Button title={`Make ${T.saleOffer.toLowerCase()}`} icon="pricetag-outline" variant="outline" flex
              onPress={() => router.push(`/sales/offers/new?listing=${listing._id}` as any)} />
          ) : null}
          {canDeal ? (
            <Button title={`Create ${T.saleDeal.toLowerCase()}`} icon="briefcase-outline" flex
              onPress={() => router.push(`/sales/deals/new?listing=${listing._id}` as any)} />
          ) : null}
        </ActionBar>
      ) : null}
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:      { paddingVertical: space.md, gap: space.md },
  note:      { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  noteLabel: { fontSize: 13, color: color.textMuted },
  muted:     { fontSize: 13, color: color.textMuted },
  count:     { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },

  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingVertical: space.md },
  chip:     { backgroundColor: color.surfaceAlt, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, paddingHorizontal: space.sm, paddingVertical: 5 },
  chipTxt:  { fontSize: 12, fontWeight: '600', color: color.textSecondary },

  photoGrid:   { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  photoWrap:   { width: 76, height: 76 },
  photo:       { width: '100%', height: '100%', borderRadius: radius.md, backgroundColor: color.surfaceAlt },
  photoRemove: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(15,23,42,0.65)', alignItems: 'center', justifyContent: 'center' },
});
