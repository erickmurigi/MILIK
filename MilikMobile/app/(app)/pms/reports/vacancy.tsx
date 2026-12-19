import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, FlatList } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../redux/store';
import api from '../../../../services/api';
import { listMemory } from '../../../../services/memory';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, Section, StatStrip, ListRow, RowSeparator, KeyValue, Button, EmptyState, ErrorState, Segmented, listStyles, longList, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { milikAlert } from '../../../../components/milik/dialog';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { apiError, fmtDate, fmtKES, fmtMoney } from '../../../../utils/pmsFormat';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { useTerms, lower } from '../../../../utils/terms';
import { shareHtmlPdf, printHtml } from '../../../../utils/pdfActions';
import { buildPmsReportHtml } from '../../../../utils/pmsReportHtml';
import { companyLogoUri } from '../../../../utils/companyLogo';

// Same source as the web "Zone Vacancy Report" (ZoneVacancyReport.jsx): GET /zones/reports/vacancy.
type VacantUnit = {
  unitId: string; unitNumber?: string; unitType?: string; rent: number; vacantSince?: string | null; daysVacant: number;
  propertyName?: string; propertyId?: string; zoneName: string; zoneCode?: string;
};
type ZoneSummary = {
  zoneId?: string | null; zoneName: string; zoneCode?: string; totalUnits: number; vacantUnits: number;
  potentialRent: number; vacancyRate: number;
};
type Report = { rows: VacantUnit[]; zoneSummary: ZoneSummary[]; totalVacant: number; totalUnits: number; totalPotentialRent: number };
type VacancyView = 'zones' | 'units';
const VIEWS = [{ key: 'zones', label: 'By zone' }, { key: 'units', label: 'Vacant units' }] as const;
const daysTone = (d: number): Tone | undefined => (d > 60 ? 'danger' : d > 30 ? 'warning' : undefined);

type PropertyVacancy = { id: string; name: string; vacant: number; lostRent: number; maxDays: number };

const UNIT_TYPE_LABELS: Record<string, string> = {
  studio: 'Studio', '1bed': '1 Bed', '2bed': '2 Bed', '3bed': '3 Bed', '4bed': '4 Bed', commercial: 'Commercial',
};
const pct = (v: number) => `${Number(v || 0).toFixed(1)}%`;
// Web colours: 30%+ red, 15%+ amber, else green.
const vacancyTone = (rate: number): Tone => (rate >= 30 ? 'danger' : rate >= 15 ? 'warning' : 'success');
const zoneKey = (z: { zoneId?: string | null; zoneName: string }) => String(z.zoneId || z.zoneName);

export default function VacancyReport() {
  const T = useTerms();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canViewUnits = hasCompanyPermission(user, company, 'units', 'view', 'propertyManagement');

  const memKey = listMemory.key('pms-vacancy', '');
  const [report, setReport] = useState<Report | null>(() => listMemory.read<Report>(memKey) ?? null);
  const [loading, setLoading] = useState(!report);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [pdfBusy, setPdfBusy] = useState<'share' | 'print' | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const id = ++reqRef.current;
    if (mode === 'refresh') setRefreshing(true);
    else if (mode === 'initial' && !listMemory.read(memKey)) setLoading(true);
    try {
      const { data } = await api.get('/zones/reports/vacancy');
      if (id !== reqRef.current) return;
      const next: Report = {
        rows: Array.isArray(data?.rows) ? data.rows : [],
        zoneSummary: Array.isArray(data?.zoneSummary) ? data.zoneSummary : [],
        totalVacant: Number(data?.totalVacant || 0),
        totalUnits: Number(data?.totalUnits || 0),
        totalPotentialRent: Number(data?.totalPotentialRent || 0),
      };
      listMemory.save(memKey, next);
      setReport(next);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(apiError(err, 'Could not load the vacancy report.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [memKey]);

  useEffect(() => { load(); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  // Vacant units grouped zone → property in one pass (rows arrive sorted by zone, then longest vacant).
  const byZone = useMemo(() => {
    const zones = new Map<string, Map<string, PropertyVacancy>>();
    for (const u of report?.rows ?? []) {
      let props = zones.get(u.zoneName);
      if (!props) { props = new Map(); zones.set(u.zoneName, props); }
      const pid = String(u.propertyId || u.propertyName || '');
      let p = props.get(pid);
      if (!p) { p = { id: String(u.propertyId || ''), name: u.propertyName || `Unknown ${lower(T.property)}`, vacant: 0, lostRent: 0, maxDays: 0 }; props.set(pid, p); }
      p.vacant += 1;
      p.lostRent += Number(u.rent || 0);
      p.maxDays = Math.max(p.maxDays, Number(u.daysVacant || 0));
    }
    const out = new Map<string, PropertyVacancy[]>();
    zones.forEach((props, zone) => out.set(zone, [...props.values()].sort((a, b) => b.vacant - a.vacant || b.lostRent - a.lostRent)));
    return out;
  }, [report, T.property]);

  const overall = report && report.totalUnits > 0 ? (report.totalVacant / report.totalUnits) * 100 : 0;
  const zones = useMemo(() => report?.zoneSummary ?? [], [report]);

  const toggle = useCallback((k: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  }), []);

  const openVacantUnits = useCallback((p: PropertyVacancy) => {
    router.push({ pathname: '/pms/units', params: { status: 'vacant', property: p.id, propertyName: p.name } } as any);
  }, [router]);

  // PDF: same content as the web printout (vacant units, then vacancy by zone).
  const reportHtml = useCallback(() => {
    const rows = report?.rows ?? [];
    return buildPmsReportHtml({
      companyName: company?.companyName || company?.name || 'Milik',
      logoUrl: companyLogoUri(company?.logo),
      title: 'Zone Vacancy Report',
      subtitle: `As at ${fmtDate(new Date())}`,
      summary: report ? [
        ['Vacant units', String(report.totalVacant)],
        ['Total units', String(report.totalUnits)],
        ['Overall vacancy', report.totalUnits > 0 ? pct(overall) : '0%'],
        ['Lost rent / mo.', fmtKES(report.totalPotentialRent)],
      ] : [],
      tables: [
        {
          heading: 'Vacancy by zone',
          columns: [{ label: 'Zone' }, { label: 'Total', align: 'right' }, { label: 'Occupied', align: 'right' }, { label: 'Vacant', align: 'right' },
            { label: 'Vacancy %', align: 'right' }, { label: 'Lost rent / mo. (KES)', align: 'right' }],
          rows: zones.map((z) => [
            { text: `${z.zoneName}${z.zoneCode && z.zoneCode !== '—' ? ` (${z.zoneCode})` : ''}`, bold: true },
            String(z.totalUnits), String(z.totalUnits - z.vacantUnits), String(z.vacantUnits),
            { text: pct(z.vacancyRate), tone: z.vacancyRate >= 30 ? 'neg' as const : undefined }, fmtMoney(z.potentialRent),
          ]),
        },
        {
          heading: 'Vacant units',
          columns: [{ label: T.unit }, { label: T.property }, { label: 'Zone' }, { label: 'Type' }, { label: 'Vacant since' },
            { label: 'Days', align: 'right' }, { label: 'Rent / mo. (KES)', align: 'right' }],
          rows: rows.map((r) => [
            { text: r.unitNumber || '—', bold: true }, r.propertyName || '—', r.zoneName, UNIT_TYPE_LABELS[r.unitType || ''] || r.unitType || '—',
            fmtDate(r.vacantSince), { text: String(r.daysVacant), tone: r.daysVacant > 60 ? 'neg' as const : undefined }, fmtMoney(r.rent),
          ]),
          totals: [`${rows.length} vacant ${rows.length === 1 ? lower(T.unit) : lower(T.units)}`, '', '', '', '', '', fmtMoney(report?.totalPotentialRent)],
          empty: `No vacant ${lower(T.units)}`,
        },
      ],
    });
  }, [company, report, zones, overall, T]);

  const runPdf = useCallback(async (kind: 'share' | 'print') => {
    if (pdfBusy) return;
    setPdfBusy(kind);
    try {
      const html = reportHtml();
      if (kind === 'share') await shareHtmlPdf(html, `Vacancy-Report_${fmtDate(new Date()).replace(/ /g, '-')}.pdf`);
      else await printHtml(html);
    } catch (err) {
      milikAlert(`Could not ${kind} the report`, apiError(err, 'Failed to prepare the report PDF.'));
    } finally { setPdfBusy(null); }
  }, [pdfBusy, reportHtml]);

  const [view, setView] = useState<VacancyView>('zones');
  // The web's main table: every vacant unit, longest vacant first.
  const vacantUnits = useMemo(
    () => [...(report?.rows ?? [])].sort((a, b) => Number(b.daysVacant || 0) - Number(a.daysVacant || 0)),
    [report],
  );
  const renderUnit = useCallback(({ item: u }: { item: VacantUnit }) => {
    const days = Number(u.daysVacant || 0);
    return (
      <ListRow
        title={`${T.unit} ${u.unitNumber || '—'}${u.propertyName ? ` · ${u.propertyName}` : ''}`}
        subtitle={[u.zoneName, u.vacantSince ? `since ${fmtDate(u.vacantSince)}` : null, fmtMoney(u.rent)].filter(Boolean).join(' · ')}
        amount={`${days} d`}
        amountTone={daysTone(days)}
        chevron={canViewUnits && !!u.unitId}
        onPress={canViewUnits && u.unitId ? () => router.push(`/pms/units/${u.unitId}` as any) : undefined}
      />
    );
  }, [T.unit, canViewUnits, router]);

  return (
    <Screen>
      <Segmented items={VIEWS} value={view} onChange={setView} />
      <StatStrip items={[
        { label: 'Vacant', value: String(report?.totalVacant ?? 0), tone: report?.totalVacant ? 'warning' : undefined },
        { label: T.units, value: String(report?.totalUnits ?? 0) },
        { label: 'Vacancy', value: pct(overall), tone: report ? vacancyTone(overall) : undefined },
        { label: 'Lost rent / mo.', value: fmtMoney(report?.totalPotentialRent), tone: report?.totalPotentialRent ? 'danger' : undefined },
      ]} />

      {loading && !report ? (
        <MilikLoader fullscreen />
      ) : error && !report ? (
        <ErrorState message={error} onRetry={() => load()} />
      ) : view === 'units' ? (
        <FlatList
          data={vacantUnits}
          keyExtractor={(u, i) => u.unitId || String(i)}
          renderItem={renderUnit}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
          ListHeaderComponent={error ? <ErrorBanner message={error} onRetry={() => load('refresh')} /> : null}
          ListEmptyComponent={<EmptyState icon="key-outline" title={`No vacant ${lower(T.units)}`} message={`Every ${lower(T.unit)} is let.`} />}
          {...longList}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        >
          {error ? <View style={styles.bleed}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

          {zones.length === 0 ? (
            <EmptyState icon="key-outline" title={`No ${lower(T.units)}`} message={`There are no ${lower(T.units)} to report on yet.`} />
          ) : (
            <Section title={`By zone · ${zones.length}`} right={<Text style={styles.caption}>As at {fmtDate(new Date())}</Text>} padded={false}>
              {zones.map((z, i) => {
                const k = zoneKey(z);
                const open = expanded.has(k);
                const props = byZone.get(z.zoneName) ?? [];
                return (
                  <View key={k}>
                    {i > 0 ? <RowSeparator /> : null}
                    <ListRow
                      overline={z.zoneCode && z.zoneCode !== '—' ? z.zoneCode : undefined}
                      title={z.zoneName}
                      subtitle={`${z.totalUnits} ${lower(z.totalUnits === 1 ? T.unit : T.units)} · ${z.totalUnits - z.vacantUnits} occupied · ${z.vacantUnits} vacant`}
                      amount={pct(z.vacancyRate)}
                      amountTone={vacancyTone(z.vacancyRate)}
                      right={props.length ? <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={theme.color.textFaint} /> : undefined}
                      onPress={props.length ? () => toggle(k) : undefined}
                    />
                    {open && props.length ? (
                      <View style={styles.detail}>
                        <View style={styles.detailHead}>
                          <KeyValue label="Lost rent / mo." value={fmtKES(z.potentialRent)} tone="danger" last />
                        </View>
                        {props.map((p, j) => (
                          <View key={p.id || p.name}>
                            {j > 0 ? <RowSeparator /> : null}
                            <ListRow
                              leadingIcon="business-outline"
                              title={p.name}
                              subtitle={`${p.vacant} vacant · longest ${p.maxDays} d`}
                              amount={fmtKES(p.lostRent)}
                              chevron={canViewUnits && !!p.id}
                              onPress={canViewUnits && p.id ? () => openVacantUnits(p) : undefined}
                            />
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Section>
          )}

          {report ? (
            <View style={styles.actions}>
              <Button title="Share PDF" icon="share-outline" variant="outline" compact flex loading={pdfBusy === 'share'} disabled={!!pdfBusy} onPress={() => runPdf('share')} />
              <Button title="Print" icon="print-outline" variant="outline" compact flex loading={pdfBusy === 'print'} disabled={!!pdfBusy} onPress={() => runPdf('print')} />
            </View>
          ) : null}
        </ScrollView>
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:     { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  bleed:      { marginHorizontal: -space.lg },
  caption:    { fontSize: 12, color: color.textMuted },
  detail:     { backgroundColor: color.surfaceAlt, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  detailHead: { paddingHorizontal: space.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  actions:    { flexDirection: 'row', gap: space.sm },
});
