// Shared filters for the PMS report screens. PeriodFilter mirrors the web report toolbars'
// Month / Year picker plus From / To dates: step a whole month at a time, or open a custom range.
import { memo, useEffect, useState, type ReactNode } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { DateField } from '../ui/DateField';
import { theme } from '../milik';
import { fmtDate, todayISO } from '../../utils/pmsFormat';
import { getPropertyChoices, getZoneChoices, getLandlordChoices } from '../../services/lookups';
import type { FilterOption } from '../ui/DropdownFilter';

export type DateRange = { startDate: string; endDate: string };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Whole calendar month (month0 is 0-based; out-of-range months roll over the year). */
export const fullMonth = (year: number, month0: number): DateRange => {
  const first = new Date(year, month0, 1);
  const y = first.getFullYear();
  const m = first.getMonth() + 1;
  const last = new Date(y, m, 0).getDate();
  return { startDate: `${y}-${pad2(m)}-01`, endDate: `${y}-${pad2(m)}-${pad2(last)}` };
};

/** The web reports' default: the 1st of this month to today. */
export const monthToDate = (): DateRange => {
  const d = new Date();
  return { startDate: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`, endDate: todayISO() };
};

const parts = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
};

/** "December 2026", "December 2026 · to date" or "01 Dec 2026 – 15 Dec 2026". */
export const periodLabel = ({ startDate, endDate }: DateRange): string => {
  if (!startDate || !endDate) return 'Select period';
  const s = parts(startDate);
  if (s.d === 1) {
    const month = `${MONTHS[s.m - 1]} ${s.y}`;
    if (fullMonth(s.y, s.m - 1).endDate === endDate) return month;
    if (endDate === todayISO() && endDate.startsWith(startDate.slice(0, 8))) return `${month} · to date`;
  }
  return `${fmtDate(`${startDate}T00:00:00`)} – ${fmtDate(`${endDate}T00:00:00`)}`;
};

export const PeriodFilter = memo(function PeriodFilter({ value, onChange }: {
  value: DateRange; onChange: (next: DateRange) => void;
}) {
  const [custom, setCustom] = useState(false);
  const s = parts(value.startDate || todayISO());
  const step = (delta: number) => onChange(fullMonth(s.y, s.m - 1 + delta));

  return (
    <View style={styles.wrap}>
      <View style={styles.bar}>
        <Ionicons name="calendar-outline" size={14} color={color.textFaint} />
        <Pressable onPress={() => step(-1)} hitSlop={8} style={styles.nav} accessibilityLabel="Previous month">
          <Ionicons name="chevron-back" size={16} color={color.primary} />
        </Pressable>
        <Text style={styles.label} numberOfLines={1}>{periodLabel(value)}</Text>
        <Pressable onPress={() => step(1)} hitSlop={8} style={styles.nav} accessibilityLabel="Next month">
          <Ionicons name="chevron-forward" size={16} color={color.primary} />
        </Pressable>
        <Pressable
          onPress={() => setCustom((v) => !v)}
          style={[styles.rangeBtn, custom && styles.rangeBtnOn]}
          accessibilityRole="button"
          accessibilityState={{ selected: custom }}
        >
          <Text style={[styles.rangeTxt, custom && styles.rangeTxtOn]}>Range</Text>
        </Pressable>
      </View>
      {custom ? (
        <View style={styles.range}>
          {/* keyed so each picker reopens on the current value after a month step */}
          <View style={styles.rangeCol}>
            <DateField key={`f${value.startDate}`} label="From" value={value.startDate} onChange={(v) => onChange({ ...value, startDate: v })} />
          </View>
          <View style={styles.rangeCol}>
            <DateField key={`t${value.endDate}`} label="To" value={value.endDate} onChange={(v) => onChange({ ...value, endDate: v })} />
          </View>
        </View>
      ) : null}
    </View>
  );
});

/** A row of dropdown filters, evenly spread. */
export function FilterRow({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}
export const filterCell = { flex: 1, height: 38 } as const;

type Named = { _id: string; propertyName?: string; landlordName?: string; name?: string };
const toOptions = (rows: Named[], label: (r: Named) => string, all: string): FilterOption[] => [
  { key: '', label: all },
  ...rows.map((r) => ({ key: String(r._id), label: label(r) })).filter((o) => o.label).sort((a, b) => a.label.localeCompare(b.label)),
];

/**
 * Property, landlord and zone choices for every report filter (shared lookups, fetched once per
 * session). All properties, not only active ones: old properties still have history to report on.
 */
export function useReportFilterOptions(T: { properties: string; landlords: string }) {
  const allProps = `All ${T.properties.toLowerCase()}`;
  const allLandlords = `All ${T.landlords.toLowerCase()}`;
  const [properties, setProperties] = useState<FilterOption[]>([{ key: '', label: allProps }]);
  const [landlords, setLandlords] = useState<FilterOption[]>([{ key: '', label: allLandlords }]);
  const [zones, setZones] = useState<FilterOption[]>([{ key: '', label: 'All zones' }]);
  useEffect(() => {
    let live = true;
    getPropertyChoices().then((rows) => { if (live) setProperties(toOptions(rows, (r) => r.propertyName || r.name || '', allProps)); }).catch(() => {});
    getLandlordChoices().then((rows) => { if (live) setLandlords(toOptions(rows, (r) => r.landlordName || r.name || '', allLandlords)); }).catch(() => {});
    getZoneChoices().then((rows) => {
      if (live) setZones([{ key: '', label: 'All zones' }, ...rows.map((z: { name: string }) => ({ key: z.name, label: z.name }))]);
    }).catch(() => {});
    return () => { live = false; };
  }, [allProps, allLandlords]);
  return { properties, landlords, zones };
}

/** Label of the chosen option, for PDF subtitles. */
export const optionLabel = (options: FilterOption[], key: string) => (key ? options.find((o) => o.key === key)?.label ?? '' : '');

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  wrap:       { backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  bar:        { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
  nav:        { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: color.border, borderRadius: radius.sm },
  label:      { flex: 1, textAlign: 'center', fontSize: 13, fontWeight: '700', color: color.text },
  rangeBtn:   { height: 30, paddingHorizontal: space.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: color.border, borderRadius: radius.sm },
  rangeBtnOn: { backgroundColor: color.primary, borderColor: color.primary },
  rangeTxt:   { fontSize: 12, fontWeight: '700', color: color.textSecondary },
  rangeTxtOn: { color: color.textInverse },
  range:      { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.md },
  rangeCol:   { flex: 1 },
  row:        { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.xs, backgroundColor: color.surface },
});
