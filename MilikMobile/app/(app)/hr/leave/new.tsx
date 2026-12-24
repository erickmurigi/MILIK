import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, FlatList, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { DateField } from '../../../../components/ui/DateField';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, IconButton, Notice, SearchBar, ListRow, RowSeparator,
  EmptyState, ErrorState, LoadingFooter, formStyles, listStyles, theme, tones,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList } from '../../../../hooks/usePmsList';
import { todayISO } from '../../../../utils/pmsFormat';
import {
  employeesOf, hrError, leaveRequestBody, leaveTypesOf, personName, refLabel, workingDays,
  type HrEmployee, type LeaveType,
} from '../../../../utils/hr';
import { milikAlert } from '../../../../components/milik/dialog';

type Balance = { entitlement: number; used: number; pending: number; remaining: number };

const dayLabel = (n: number) => `${n} day${n !== 1 ? 's' : ''}`;

export default function NewLeaveScreen() {
  const router = useRouter();

  const [employee,   setEmployee]   = useState<HrEmployee | null>(null);
  const [leaveType,  setLeaveType]  = useState<LeaveType | null>(null);
  const [startDate,  setStartDate]  = useState(todayISO());
  const [endDate,    setEndDate]    = useState(todayISO());
  const [reason,     setReason]     = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const [leaveTypes,   setLeaveTypes]   = useState<LeaveType[]>([]);
  const [typesLoading, setTypesLoading] = useState(true);
  const [typesError,   setTypesError]   = useState<string | null>(null);
  const [pickerMode,   setPickerMode]   = useState<'employee' | 'leaveType' | null>(null);
  const [balance,      setBalance]      = useState<Balance | null>(null);

  const days = workingDays(startDate, endDate);

  const loadTypes = async () => {
    setTypesLoading(true);
    setTypesError(null);
    try {
      const { data } = await api.get('/hr/leave-types');
      setLeaveTypes(leaveTypesOf(data));
    } catch (err) {
      setTypesError(hrError(err, 'Could not load leave types.'));
    } finally { setTypesLoading(false); }
  };
  useEffect(() => { loadTypes(); }, []);

  // Entitlement / used / remaining for the chosen person + type + year (informational; the server does not block overdrawn leave).
  const year = startDate.slice(0, 4);
  useEffect(() => {
    setBalance(null);
    if (!employee || !leaveType || !/^\d{4}$/.test(year)) return;
    let live = true;
    api.get('/hr/leave-balances', { params: { year, leaveTypeId: leaveType._id } })
      .then(({ data }) => {
        if (!live) return;
        const row = (Array.isArray(data) ? data : []).find((r: any) => String(r.employeeId) === String(employee._id));
        if (row) setBalance({ entitlement: row.entitlement, used: row.used, pending: row.pending, remaining: row.remaining });
      })
      .catch(() => { /* balance is a hint only */ });
    return () => { live = false; };
  }, [employee, leaveType, year]);

  const overdrawn = balance != null && days > balance.remaining;

  const onStart = (v: string) => {
    setStartDate(v);
    if (endDate < v) setEndDate(v);   // keep the range valid
  };

  const submit = async () => {
    if (submittingRef.current) return;
    if (!employee)        { milikAlert('Employee needed', 'Select an employee.'); return; }
    if (!leaveType)       { milikAlert('Leave type needed', 'Select a leave type.'); return; }
    if (!startDate || !endDate) { milikAlert('Dates needed', 'Choose the start and end dates.'); return; }
    if (days <= 0)        { milikAlert('Invalid dates', 'The end date must be on or after the start date.'); return; }

    const send = async () => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const { data } = await api.post('/hr/leave-applications', leaveRequestBody({
          employeeId: employee._id, leaveTypeId: leaveType._id, startDate, endDate, reason,
        }));
        const auto = data?.status === 'Approved';
        milikAlert(
          auto ? 'Leave recorded' : 'Application submitted',
          auto ? `${leaveType.name} does not need approval, so it is already approved.` : 'It is now pending approval.',
          [{ text: 'OK', onPress: () => router.back() }],
        );
      } catch (err) {
        milikAlert('Not saved', hrError(err, 'Failed to submit the leave application.'));
      } finally { submittingRef.current = false; setSubmitting(false); }
    };

    if (overdrawn && balance) {
      milikAlert(
        'Over the balance',
        `${personName(employee)} has ${dayLabel(balance.remaining)} of ${leaveType.name} left this year, and this request is for ${dayLabel(days)}. Submit anyway?`,
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Submit', onPress: send }],
      );
      return;
    }
    send();
  };

  return (
    <>
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Section title="Who and what">
              <View style={styles.body}>
                <View style={{ gap: space.xs }}>
                  <FieldLabel label="Employee" required />
                  <PickerButton
                    icon="person-outline"
                    filled={!!employee}
                    text={employee ? `${personName(employee)}${employee.employeeNumber ? ` · ${employee.employeeNumber}` : ''}` : 'Select employee'}
                    onPress={() => setPickerMode('employee')}
                  />
                </View>
                <View style={{ gap: space.xs }}>
                  <FieldLabel label="Leave type" required />
                  <PickerButton
                    icon="calendar-outline"
                    filled={!!leaveType}
                    text={leaveType ? leaveType.name : 'Select leave type'}
                    onPress={() => setPickerMode('leaveType')}
                  />
                </View>
                {balance ? (
                  <Notice
                    tone={overdrawn ? 'warning' : 'info'}
                    icon="information-circle-outline"
                    text={`${dayLabel(balance.remaining)} left of ${dayLabel(balance.entitlement)} this year${balance.pending > 0 ? ` (${dayLabel(balance.pending)} pending)` : ''}`}
                  />
                ) : null}
              </View>
            </Section>

            <Section title="Dates" right={days > 0 ? <Text style={styles.days}>{dayLabel(days)} · Mon–Fri</Text> : undefined}>
              <View style={styles.body}>
                <FieldRow>
                  <View style={{ flex: 1 }}><DateField key={`s-${startDate}`} label="Start date" value={startDate} onChange={onStart} required /></View>
                  <View style={{ flex: 1 }}><DateField key={`e-${endDate}`} label="End date" value={endDate} onChange={setEndDate} required /></View>
                </FieldRow>
                {days <= 0 ? <Text style={styles.invalid}>The end date must be on or after the start date.</Text> : null}
              </View>
            </Section>

            <Section title="Reason">
              <View style={styles.body}>
                <TextField value={reason} onChangeText={setReason} placeholder="Reason for leave (optional)" multiline maxLength={500} />
              </View>
            </Section>
          </ScrollView>

          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
            <Button
              title={days > 0 ? `Submit · ${dayLabel(days)}` : 'Submit'}
              icon="send-outline"
              flex
              loading={submitting}
              disabled={days <= 0}
              onPress={submit}
            />
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>

      <Modal visible={!!pickerMode} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setPickerMode(null)}>
        <SafeAreaView style={styles.modal} edges={['top', 'bottom']}>
          <View style={styles.modalHeader}>
            <Text style={[theme.type.title, { flex: 1 }]}>{pickerMode === 'employee' ? 'Select employee' : 'Select leave type'}</Text>
            <IconButton icon="close" label="Close" onPress={() => setPickerMode(null)} />
          </View>

          {pickerMode === 'employee' ? (
            <EmployeePicker onPick={e => { setEmployee(e); setPickerMode(null); }} />
          ) : pickerMode === 'leaveType' ? (
            <FlatList
              data={leaveTypes}
              keyExtractor={t => t._id}
              ItemSeparatorComponent={RowSeparator}
              contentContainerStyle={listStyles.contentNoFab}
              ListEmptyComponent={
                typesLoading ? <LoadingFooter visible /> : typesError ? (
                  <ErrorState message={typesError} onRetry={loadTypes} />
                ) : (
                  <EmptyState icon="calendar-outline" title="No leave types" message="Add them on the web under HR > Leave types." />
                )
              }
              renderItem={({ item: lt }) => (
                <ListRow
                  leadingIcon="calendar-outline"
                  title={lt.name}
                  subtitle={[
                    lt.daysPerYear ? `${lt.daysPerYear} days a year` : 'No yearly limit',
                    lt.isPaid === false ? 'Unpaid' : null,
                    lt.requiresApproval === false ? 'No approval needed' : null,
                  ].filter(Boolean).join(' · ')}
                  right={leaveType?._id === lt._id ? <Ionicons name="checkmark" size={16} color={theme.color.primary} /> : undefined}
                  onPress={() => { setLeaveType(lt); setPickerMode(null); }}
                />
              )}
            />
          ) : null}
        </SafeAreaView>
      </Modal>
    </>
  );
}

/** Field-height button that opens a picker. */
function PickerButton({ icon, text, filled, onPress }: { icon: string; text: string; filled: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={({ pressed }) => [styles.picker, pressed && { backgroundColor: theme.color.pressed }]}>
      <Ionicons name={icon as any} size={16} color={filled ? theme.color.primary : theme.color.textFaint} />
      <Text style={[styles.pickerTxt, filled && styles.pickerTxtFilled]} numberOfLines={1}>{text}</Text>
      <Ionicons name="chevron-down" size={16} color={theme.color.textFaint} />
    </Pressable>
  );
}

/** Server-side searched, paged list of the people who can take leave (terminated staff are hidden). */
function EmployeePicker({ onPick }: { onPick: (e: HrEmployee) => void }) {
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 350);
  const params = useMemo(() => ({ search: debounced || undefined }), [debounced]);
  const list = usePmsList<HrEmployee>({ path: '/hr/employees', params, limit: 30, parse: employeesOf });
  const rows = useMemo(() => list.items.filter(e => e.status !== 'Terminated'), [list.items]);

  return (
    <>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Name, number, phone, department" />
      <FlatList
        data={rows}
        keyExtractor={e => e._id}
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={listStyles.contentNoFab}
        keyboardShouldPersistTaps="handled"
        {...longList}
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.3}
        ListEmptyComponent={
          list.loading ? <LoadingFooter visible /> : list.error ? (
            <ErrorState message={list.error} onRetry={list.retry} />
          ) : (
            <EmptyState icon="search-outline" title="No employees found" />
          )
        }
        ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        renderItem={({ item: e }) => (
          <ListRow
            overline={e.employeeNumber}
            title={personName(e)}
            subtitle={refLabel(e.department) || null}
            onPress={() => onPick(e)}
          />
        )}
      />
    </>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  body:    { paddingVertical: space.md, gap: space.md },
  days:    { fontSize: 12, fontWeight: '700', color: color.primary, fontVariant: ['tabular-nums'] },
  invalid: { fontSize: 12, fontWeight: '600', color: tones.danger.fg },

  picker:          { flexDirection: 'row', alignItems: 'center', gap: space.sm, height: theme.control.height, paddingHorizontal: space.md, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, backgroundColor: color.surface },
  pickerTxt:       { flex: 1, fontSize: 14.5, color: color.placeholder },
  pickerTxtFilled: { color: color.text, fontWeight: '500' },

  modal:       { flex: 1, backgroundColor: color.background },
  modalHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm, minHeight: 52, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
});
