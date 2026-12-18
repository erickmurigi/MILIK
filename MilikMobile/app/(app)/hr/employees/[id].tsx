import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Linking } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, ErrorState, theme,
} from '../../../../components/milik';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { EMPLOYEE_STATUS_TONE, grossSalary, hrError, personName, refLabel, type HrEmployee } from '../../../../utils/hr';
import { milikAlert } from '../../../../components/milik/dialog';

const dateOrUndef = (d?: string | null) => (d ? fmtDate(d) : undefined);

export default function EmployeeProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  const [emp,        setEmp]        = useState<HrEmployee | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    const req = ++reqRef.current;
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const { data } = await api.get(`/hr/employees/${id}`);
      if (req !== reqRef.current) return;
      setEmp(data && typeof data === 'object' && data._id ? (data as HrEmployee) : null);
      setError(data?._id ? null : 'Employee not found.');
    } catch (err) {
      if (req !== reqRef.current) return;
      setError(hrError(err, 'Could not load this employee.'));
    } finally {
      if (req === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const dial = (url: string) => Linking.openURL(url).catch(() => milikAlert('Not available', 'This device cannot open that link.'));

  if (loading) return <MilikLoader fullscreen />;
  if (!emp) return <Screen><ErrorState message={error ?? 'Employee not found.'} onRetry={() => load()} /></Screen>;

  const desig      = refLabel(emp.designation);
  const phone      = emp.phoneNumber?.replace(/\s+/g, '');
  const components = emp.salaryComponents ?? [];
  const basic      = Number(emp.basicSalary) || 0;
  const hasPay     = basic > 0 || components.length > 0;
  const reportsTo  = emp.reportsTo ? personName(emp.reportsTo) : '';
  const dept       = refLabel(emp.department);

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load()} /></View> : null}

        <SummaryHeader
          overline={emp.employeeNumber}
          title={personName(emp)}
          subtitle={[desig, dept].filter(Boolean).join(' · ') || undefined}
          status={emp.status}
          statusTone={EMPLOYEE_STATUS_TONE[emp.status] ?? 'neutral'}
          meta={[
            { icon: 'briefcase-outline', text: emp.employmentType || null },
            { icon: 'calendar-outline', text: emp.dateJoined ? `Joined ${fmtDate(emp.dateJoined)}` : null },
          ]}
        />

        <Section title="Personal details">
          <KeyValue label="National ID" value={emp.nationalId} />
          <KeyValue label="Gender" value={emp.gender ?? undefined} />
          <KeyValue label="Date of birth" value={dateOrUndef(emp.dateOfBirth)} />
          <KeyValue label="Phone" value={emp.phoneNumber} onPress={phone ? () => dial(`tel:${phone}`) : undefined} />
          <KeyValue label="Email" value={emp.email} onPress={emp.email ? () => dial(`mailto:${emp.email}`) : undefined} />
          <KeyValue label="Address" value={emp.physicalAddress} />
          <KeyValue label="Postal" value={emp.postalAddress} last />
        </Section>

        <Section title="Employment">
          <KeyValue label="Department" value={dept} />
          <KeyValue label="Designation" value={desig} />
          <KeyValue label="Type" value={emp.employmentType} />
          <KeyValue label="Reports to" value={reportsTo === '—' ? '' : reportsTo} />
          <KeyValue label="Date joined" value={dateOrUndef(emp.dateJoined)} />
          <KeyValue label="Probation ends" value={dateOrUndef(emp.probationEndDate)} />
          <KeyValue label="Contract start" value={dateOrUndef(emp.contractStartDate)} />
          <KeyValue label="Contract end" value={dateOrUndef(emp.contractEndDate)} last={emp.status !== 'Terminated'} />
          {emp.status === 'Terminated' ? (
            <>
              <KeyValue label="Terminated" value={dateOrUndef(emp.terminationDate)} tone="danger" />
              <KeyValue label="Reason" value={emp.terminationReason} last />
            </>
          ) : null}
        </Section>

        {(emp.kraPin || emp.nhifNo || emp.nssfNo || emp.helbNo) ? (
          <Section title="Statutory">
            <KeyValue label="KRA PIN" value={emp.kraPin} />
            <KeyValue label="NHIF / SHA" value={emp.nhifNo} />
            <KeyValue label="NSSF no." value={emp.nssfNo} />
            <KeyValue label="HELB no." value={emp.helbNo} last />
          </Section>
        ) : null}

        {hasPay ? (
          <Section title="Pay">
            <KeyValue label="Basic salary" value={fmtKES(basic)} />
            {components.map((c, i) => {
              const amt = c.isPercentage ? (basic * Number(c.amount)) / 100 : Number(c.amount);
              const sign = c.type === 'Deduction' ? '−' : '+';
              return (
                <KeyValue
                  key={`${c.name}-${i}`}
                  label={c.isPercentage ? `${c.name} (${c.amount}%)` : c.name}
                  value={`${sign}${fmtKES(amt || 0)}`}
                  tone={c.type === 'Deduction' ? 'danger' : undefined}
                />
              );
            })}
            <KeyValue label="Gross salary" value={fmtKES(grossSalary(emp))} strong />
            <KeyValue label="Payment method" value={emp.paymentMethod} />
            {emp.paymentMethod === 'M-Pesa' ? <KeyValue label="M-Pesa no." value={emp.mpesaNumber} /> : null}
            {emp.paymentMethod === 'Bank Transfer' ? (
              <>
                <KeyValue label="Bank" value={emp.bankName} />
                <KeyValue label="Account" value={emp.bankAccountNumber} />
                <KeyValue label="Branch" value={emp.bankBranch} />
              </>
            ) : null}
          </Section>
        ) : null}

        {(emp.nextOfKinName || emp.nextOfKinPhone) ? (
          <Section title="Next of kin">
            <KeyValue label="Name" value={emp.nextOfKinName} />
            <KeyValue label="Relationship" value={emp.nextOfKinRelationship} />
            <KeyValue
              label="Phone"
              value={emp.nextOfKinPhone}
              onPress={emp.nextOfKinPhone ? () => dial(`tel:${emp.nextOfKinPhone!.replace(/\s+/g, '')}`) : undefined}
              last
            />
          </Section>
        ) : null}
      </ScrollView>

      {phone || emp.email ? (
        <ActionBar>
          {emp.email ? <Button title="Email" icon="mail-outline" variant="outline" flex onPress={() => dial(`mailto:${emp.email}`)} /> : null}
          {phone ? <Button title="Call" icon="call-outline" flex onPress={() => dial(`tel:${phone}`)} /> : null}
        </ActionBar>
      ) : null}
    </Screen>
  );
}

const { space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
});
