// Move a tenant out — the mobile twin of the web's "Terminate tenant" dialog (Tenants.jsx). One
// PUT /tenants/status/:id with the move-out date as both termination and move-out date; the server
// ends the lease, frees the unit and stops billing. A deposit still held is settled next.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import { DateField } from '../../../../../components/ui/DateField';
import {
  Screen, Section, KeyValue, TextField, FormFooter, Button, Notice, ErrorState, theme,
} from '../../../../../components/milik';
import { milikAlert } from '../../../../../components/milik/dialog';
import { apiError, fmtDate, fmtKES, todayISO } from '../../../../../utils/pmsFormat';
import { hasCompanyPermission } from '../../../../../utils/permissions';
import { useTerms } from '../../../../../utils/terms';
import type { RootState } from '../../../../../redux/store';

type TenantInfo = {
  _id: string;
  name?: string;
  tenantCode?: string;
  status?: string;
  moveInDate?: string;
  unit?: { unitNumber?: string; property?: { propertyName?: string } | null } | null;
};

type DepositInfo = { currentBalance: number; depositAvailable: number; depositHeldBy?: string };

export default function TenantMoveOutScreen() {
  const T = useTerms();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, company } = useSelector((st: RootState) => st.auth);
  // The server asks for the separate "terminate" right on a move-out (tenantStatusAction).
  const canMoveOut = hasCompanyPermission(user, company, 'tenants', 'terminate', 'propertyManagement');

  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [money, setMoney] = useState<DepositInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [date, setDate] = useState(todayISO());
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const load = useCallback(async () => {
    const [tRes, bRes] = await Promise.allSettled([
      api.get(`/tenants/${id}`),
      api.get(`/tenants/balance/${id}`),
    ]);
    if (tRes.status === 'fulfilled') {
      const d = tRes.value.data;
      setTenant((d?.data ?? d) as TenantInfo);
      setLoadError(null);
    } else {
      setLoadError(apiError(tRes.reason, `Could not load this ${T.tenant.toLowerCase()}.`));
    }
    if (bRes.status === 'fulfilled') {
      const b = bRes.value.data?.data ?? bRes.value.data;
      setMoney({
        currentBalance: Number(b?.currentBalance ?? 0),
        depositAvailable: Number(b?.depositAvailable ?? 0),
        depositHeldBy: b?.depositHeldBy,
      });
    }
    setLoading(false);
  }, [id, T.tenant]);

  useEffect(() => { load(); }, [load]);

  const depositHeld = money?.depositAvailable ?? 0;
  const status = String(tenant?.status || 'active').toLowerCase();
  const isActive = !['terminated', 'moved_out', 'inactive', 'evicted'].includes(status);

  const submit = () => {
    if (savingRef.current || !tenant) return;
    if (!canMoveOut) { milikAlert('No permission', `You do not have permission to move ${T.tenants.toLowerCase()} out.`); return; }
    if (!date) { milikAlert('Move-out date', 'Choose the move-out date.'); return; }
    if (date > todayISO()) { milikAlert('Move-out date', 'The move-out date cannot be in the future.'); return; }

    const name = tenant.name || T.tenant;
    milikAlert(
      `Move ${name} out?`,
      `Billing stops and the ${T.unit.toLowerCase()} is freed from ${fmtDate(date)}. You can restore the ${T.tenant.toLowerCase()} later if this was a mistake.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move out',
          style: 'destructive',
          onPress: async () => {
            savingRef.current = true;
            setSaving(true);
            try {
              await api.put(`/tenants/status/${id}`, {
                business: company?._id,
                status: 'terminated',
                terminationDate: date,
                moveOutDate: date,
                terminationReason: reason.trim(),
              });
              // A held deposit is the next thing to deal with at move-out (same as the web).
              if (depositHeld > 0.009) {
                router.replace(`/pms/tenants/${id}/deposit` as any);
              } else {
                milikAlert('Moved out', `${name} has been moved out.`);
                router.back();
              }
            } catch (err) {
              milikAlert('Not moved out', apiError(err, `Failed to move the ${T.tenant.toLowerCase()} out.`));
            } finally {
              savingRef.current = false;
              setSaving(false);
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Move Out' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!tenant) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Move Out' }} />
        <ErrorState message={loadError ?? `${T.tenant} not found`} onRetry={() => { setLoading(true); load(); }} />
      </Screen>
    );
  }

  const unitLabel = [tenant.unit?.unitNumber && `${T.unit} ${tenant.unit.unitNumber}`, tenant.unit?.property?.propertyName].filter(Boolean).join(' · ');
  const bal = money?.currentBalance ?? 0;

  return (
    <>
      <Stack.Screen options={{ title: 'Move Out' }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Section title={T.tenant}>
              <KeyValue label="Name" value={[tenant.name, tenant.tenantCode].filter(Boolean).join(' · ') || '—'} strong />
              <KeyValue label={T.unit} value={unitLabel || '—'} />
              <KeyValue label="Moved in" value={fmtDate(tenant.moveInDate)} />
              <KeyValue
                label={bal < -0.009 ? 'Credit' : 'Balance due'}
                value={Math.abs(bal) > 0.009 ? fmtKES(Math.abs(bal)) : 'Settled'}
                tone={bal > 0.009 ? 'danger' : 'success'}
              />
              <KeyValue
                label="Deposit held"
                value={depositHeld > 0.009 ? `${fmtKES(depositHeld)}${money?.depositHeldBy === 'Landlord' ? ' · Landlord' : ''}` : 'None'}
                last
              />
            </Section>

            {!isActive ? (
              <Notice tone="warning" text={`This ${T.tenant.toLowerCase()} is already ${status.replace(/_/g, ' ')}.`} />
            ) : (
              <Section title="Move-out">
                <View style={styles.body}>
                  <DateField label="Move-out date" value={date} onChange={setDate} required />
                  <TextField
                    label="Reason"
                    placeholder="Optional — e.g. end of lease, relocation"
                    value={reason}
                    onChangeText={setReason}
                    multiline
                  />
                </View>
              </Section>
            )}

            {isActive ? (
              <Notice
                tone="info"
                text={depositHeld > 0.009
                  ? `Next you will settle the ${fmtKES(depositHeld)} deposit: apply it to what is owed, add move-out charges and refund the rest.`
                  : 'Rent stops from the move-out date. Any balance stays collectible on the statement.'}
              />
            ) : null}
            {!canMoveOut ? <Notice tone="danger" text={`You do not have permission to move ${T.tenants.toLowerCase()} out.`} /> : null}
          </ScrollView>

          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
            <Button
              title="Move out"
              icon="exit-outline"
              flex
              loading={saving}
              disabled={!isActive || !canMoveOut}
              onPress={submit}
            />
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.md },
});
