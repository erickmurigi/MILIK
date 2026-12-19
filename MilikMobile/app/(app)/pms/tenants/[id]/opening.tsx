// A new tenant's opening invoices: first month's rent (prorated from the move-in day), billed utilities,
// the deposit and other deposits. The server builds the list and posts the invoices
// (MilikApi/services/tenantOpeningInvoices.js), exactly as the web's Add Tenant checklist does.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useSelector } from 'react-redux';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../../../../services/api';
import {
  Screen, Section, TextField, FormFooter, Button, Notice, theme,
} from '../../../../../components/milik';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import { apiError, cleanDecimal, fmtKES, fmtMoney } from '../../../../../utils/pmsFormat';
import { milikAlert } from '../../../../../components/milik/dialog';
import { useTerms, lower } from '../../../../../utils/terms';
import { hasCompanyPermission } from '../../../../../utils/permissions';
import type { RootState } from '../../../../../redux/store';

type PlanItem = { key: string; title: string; amount: number; detail?: string; isProrated?: boolean };
type Plan = {
  tenant?: { _id: string; name?: string; tenantCode?: string };
  unitName?: string;
  prorated?: { daysInMonth: number; remainingDays: number; proratedAmount: number } | null;
  items: PlanItem[];
};

export default function OpeningInvoicesScreen() {
  const T = useTerms();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canPost = hasCompanyPermission(user, company, 'tenantInvoices', 'create', 'propertyManagement');

  const [plan,     setPlan]     = useState<Plan | null>(null);
  const [error,    setError]    = useState<string | null>(null);
  const [loading,  setLoading]  = useState(true);
  const [checked,  setChecked]  = useState<Set<string>>(new Set());
  const [override, setOverride] = useState('');
  const [posting,  setPosting]  = useState(false);

  const done = useCallback(() => router.replace(`/pms/tenants/${id}` as any), [router, id]);

  useEffect(() => {
    let cancelled = false;
    api.get(`/tenant-invoices/opening/${id}`)
      .then(({ data }) => {
        if (cancelled) return;
        const p: Plan = { ...(data?.data ?? {}), items: Array.isArray(data?.data?.items) ? data.data.items : [] };
        setPlan(p);
        setChecked(new Set(p.items.map((i) => i.key)));
      })
      .catch((err) => { if (!cancelled) setError(apiError(err, `Could not load the opening ${lower(T.invoices)}.`)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, T.invoices]);

  const toggle = useCallback((key: string) => setChecked((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  }), []);

  const overrideAmount = override === '' ? NaN : Number(override);
  const hasOverride = !!plan?.prorated && Number.isFinite(overrideAmount) && overrideAmount >= 0;
  const amountOf = useCallback(
    (item: PlanItem) => (item.key === 'rent' && hasOverride ? overrideAmount : Number(item.amount || 0)),
    [hasOverride, overrideAmount],
  );

  const items = useMemo(() => plan?.items ?? [], [plan]);
  const total = useMemo(
    () => items.reduce((sum, i) => sum + (checked.has(i.key) ? amountOf(i) : 0), 0),
    [items, checked, amountOf],
  );
  const count = items.filter((i) => checked.has(i.key)).length;

  const post = async () => {
    if (posting) return;
    const keys = items.filter((i) => checked.has(i.key)).map((i) => i.key);
    if (!keys.length) { milikAlert('Nothing chosen', `Tick at least one ${lower(T.invoice)} to post, or skip.`); return; }
    setPosting(true);
    try {
      const { data } = await api.post(`/tenant-invoices/opening/${id}`, {
        keys,
        ...(hasOverride ? { firstMonthRent: overrideAmount } : {}),
      });
      const failed = Number(data?.summary?.failed || 0);
      const created = Number(data?.summary?.created || 0);
      if (failed > 0) {
        const firstError = (Array.isArray(data?.results) ? data.results : []).find((r: any) => !r?.success);
        milikAlert(
          created ? 'Partly posted' : 'Not posted',
          `${created} posted, ${failed} failed.${firstError?.error || firstError?.message ? ` ${firstError.error || firstError.message}` : ''}`,
          [{ text: 'OK', onPress: created ? done : undefined }],
        );
        return;
      }
      done();
    } catch (err: any) {
      if (err?.response?.status === 409) {
        milikAlert('Already invoiced', apiError(err, `These opening ${lower(T.invoices)} were already posted.`), [{ text: 'OK', onPress: done }]);
      } else {
        milikAlert('Not posted', apiError(err, `Failed to post the opening ${lower(T.invoices)}.`));
      }
    } finally {
      setPosting(false);
    }
  };

  const title = `Opening ${T.invoices}`;

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  const prorated = plan?.prorated;
  const showPost = canPost && !error && items.length > 0;

  return (
    <>
      <Stack.Screen options={{ title }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {plan?.tenant?.name ? (
              <Text style={styles.who} numberOfLines={1}>
                {plan.tenant.name}
                <Text style={styles.whoMeta}>{[plan.tenant.tenantCode, plan.unitName].filter(Boolean).map((v) => ` · ${v}`).join('')}</Text>
              </Text>
            ) : null}

            {error ? <Notice tone="warning" text={error} /> : null}
            {!error && !items.length ? (
              <Notice tone="info" text={`Nothing to invoice for this ${lower(T.tenant)}.`} />
            ) : null}
            {!error && items.length > 0 && !canPost ? (
              <Notice tone="warning" text={`You do not have permission to create ${lower(T.invoices)}. Ask your administrator, or skip for now.`} />
            ) : null}

            {!error && items.length > 0 ? (
              <Section title="Post with the move-in" padded={false}>
                {items.map((item, idx) => {
                  const on = checked.has(item.key);
                  return (
                    <Pressable
                      key={item.key}
                      onPress={canPost ? () => toggle(item.key) : undefined}
                      style={({ pressed }) => [styles.row, idx > 0 && styles.rowBorder, pressed && canPost && styles.rowPressed]}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on, disabled: !canPost }}
                    >
                      <Ionicons
                        name={on ? 'checkbox' : 'square-outline'} size={20}
                        color={on ? color.primary : color.textFaint}
                      />
                      <Text style={styles.rowLabel} numberOfLines={1}>
                        {item.key === 'rent' ? T.rent : item.key === 'utility' ? T.utilities : item.title}
                        {item.detail ? <Text style={styles.rowDetail}>{` · ${item.detail}`}</Text> : null}
                      </Text>
                      <Text style={[styles.rowAmount, !on && styles.rowAmountOff]}>{fmtMoney(amountOf(item))}</Text>
                    </Pressable>
                  );
                })}
                <View style={[styles.row, styles.rowBorder, styles.totalRow]}>
                  <Text style={styles.totalLabel}>Total</Text>
                  <Text style={styles.totalAmount}>{fmtKES(total)}</Text>
                </View>
              </Section>
            ) : null}

            {!error && prorated && canPost && checked.has('rent') ? (
              <Section title={`First month's ${lower(T.rent)}`}>
                <View style={styles.body}>
                  <TextField
                    label="Amount to bill" prefix="KES"
                    placeholder={fmtMoney(prorated.proratedAmount)}
                    hint={`Prorated: ${prorated.remainingDays} of ${prorated.daysInMonth} days = ${fmtKES(prorated.proratedAmount)}. Leave blank to use it.`}
                    value={override} onChangeText={(v) => setOverride(cleanDecimal(v))}
                    keyboardType="decimal-pad"
                  />
                </View>
              </Section>
            ) : null}
          </ScrollView>

          <FormFooter>
            <Button title={showPost ? 'Skip' : 'Continue'} variant="outline" flex disabled={posting} onPress={done} />
            {showPost ? (
              <Button
                title={`Post ${count} ${count === 1 ? lower(T.invoice) : lower(T.invoices)}`}
                icon="checkmark" flex loading={posting} disabled={!count} onPress={post}
              />
            ) : null}
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:       { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:         { paddingVertical: space.md, gap: space.md },
  who:          { fontSize: 15, fontWeight: '800', color: color.text },
  whoMeta:      { fontSize: 13, fontWeight: '500', color: color.textMuted },
  row:          { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingHorizontal: space.md },
  rowBorder:    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
  rowPressed:   { backgroundColor: color.pressed },
  rowLabel:     { flex: 1, fontSize: 13.5, fontWeight: '600', color: color.text },
  rowDetail:    { fontSize: 12, fontWeight: '400', color: color.textMuted },
  rowAmount:    { fontSize: 13.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  rowAmountOff: { color: color.textFaint, textDecorationLine: 'line-through' },
  totalRow:     { backgroundColor: color.surfaceAlt },
  totalLabel:   { flex: 1, fontSize: 12, fontWeight: '800', color: color.text, textTransform: 'uppercase', letterSpacing: 0.4 },
  totalAmount:  { fontSize: 14, fontWeight: '800', color: color.accent, fontVariant: ['tabular-nums'] },
});
