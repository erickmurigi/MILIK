import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  selectCurrentUser, selectCurrentCompany,
  selectAllTenants, selectAllMaintenances,
} from '../../redux/selectors';
import DashboardLayout from '../../components/Layout/DashboardLayout';
import MetricsGrid from '../../components/Dashboard/MetricsGrid';
import PropertiesOverview from '../../components/Dashboard/PropertiesOverview';
import FinancialOverview from '../../components/Dashboard/FinancialOverview';
import QuickActions from '../../components/Dashboard/QuickActions';
import RecentActivity from '../../components/Dashboard/RecentActivity';
import { buildTenantsByUnit, buildMaintByUnit } from '../../components/Dashboard/dashboardUtils';
import useSocket from '../../utils/socketService';
import { getProperties } from '../../redux/propertyRedux';
import { getUnits } from '../../redux/unitRedux';
import { getTenants } from '../../redux/tenantsRedux';
import { getExpenseProperties, getMaintenances, getNotifications } from '../../redux/apiCalls';
import { adminRequests } from '../../utils/requestMethods';
import { useEntityCache } from '../../hooks/useEntityCache';
import './dashboard.css';

// Last /dashboard/summary per business, kept across unmount so a revisit paints the KPIs
// instantly and refreshes them silently instead of showing a loading state every time.
const _summaryCache = new Map();

const Dashboard = () => {
  const dispatch       = useDispatch();
  const socket         = useSocket();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser    = useSelector(selectCurrentUser);
  const tenants        = useSelector(selectAllTenants);
  const maintenances   = useSelector(selectAllMaintenances);

  const [summaryData,    setSummaryData]    = useState({});
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState(null);
  const phase2StartedRef = useRef(false);

  const businessId = useMemo(() => {
    const companyFromUser =
      typeof currentUser?.company === 'string' ? currentUser.company : currentUser?.company?._id;
    return currentCompany?._id || companyFromUser;
  }, [currentCompany?._id, currentUser?.company, currentUser?._id]);

  const { unitsLoaded, tenantsLoaded } = useEntityCache(businessId);

  useEffect(() => { window.scrollTo(0, 0); }, []);

  useEffect(() => {
    if (!businessId) return;

    let active = true;

    const load = async () => {
      // Keyed per user as well: the summary can be scoped by the user's property access, and
      // logout is an in-app navigation (no reload), so module state survives a user switch.
      const summaryKey = `${businessId}:${currentUser?._id || ''}`;
      const cachedSummary = _summaryCache.get(summaryKey);
      if (cachedSummary) setSummaryData(cachedSummary);
      else setSummaryLoading(true);
      setDashboardError(null);

      // ── Phase 1: summary only — renders KPIs, Action Centre, and Financial chart ──
      try {
        const res = await adminRequests.get('/dashboard/summary');
        if (!active) return;
        _summaryCache.set(summaryKey, res.data || {});
        setSummaryData(res.data || {});
      } catch (err) {
        if (active) setDashboardError(err?.response?.data?.message || err?.message || 'Failed to load dashboard');
      } finally {
        if (active) setSummaryLoading(false);
      }

      // ── Phase 2: entity data (deferred — Portfolio Pulse + Activity) ──
      // Use a ref so this runs exactly once per mount, not on every data arrival.
      if (!phase2StartedRef.current) {
        phase2StartedRef.current = true;
        // Active-only property list is a dashboard-specific view (drives the property count),
        // so it is always fetched; units/tenants reuse a fresh company-wide list if one exists.
        dispatch(getProperties({ business: businessId, status: 'active', limit: 1000 }));
        if (!unitsLoaded) dispatch(getUnits({ business: businessId }));
        if (!tenantsLoaded) dispatch(getTenants({ business: businessId }));
        Promise.allSettled([
          getMaintenances(dispatch, businessId),
          getNotifications(dispatch, businessId),
          getExpenseProperties(dispatch, businessId),
        ]);
      }
    };

    load();
    return () => { active = false; };
  }, [dispatch, businessId]);

  useEffect(() => {
    if (!socket || !businessId) return;
    socket.emit('joinCompany', { companyId: businessId, userId: currentUser?._id });
    const onNotif = () => getNotifications(dispatch, businessId);
    const onMaint = () => getMaintenances(dispatch, businessId);
    socket.on('notification:new', onNotif);
    socket.on('maintenance:new',  onMaint);
    return () => { socket.off('notification:new', onNotif); socket.off('maintenance:new', onMaint); };
  }, [socket, businessId, currentUser?._id, dispatch]);

  // ── Shared Maps — computed ONCE, passed as stable props to avoid duplicate O(n) builds ──
  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const tenantsByUnit = useMemo(() => buildTenantsByUnit(tenants), [tenants]);
  const maintByUnit   = useMemo(() => buildMaintByUnit(maintenances), [maintenances]);

  return (
    <DashboardLayout>
      <div className="flex min-h-0 flex-1 bg-white">
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-2 pt-2 pb-4 space-y-1.5">

          {dashboardError && (
            <div className="border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
              ⚠ {dashboardError}
            </div>
          )}

          {/* Row 1 — KPI stat cards (available after Phase 1) */}
          <MetricsGrid summaryData={summaryData} loading={summaryLoading} />

          {/* Row 2 — Financial chart + Portfolio Pulse (left) | Action Centre & Activity (right) */}
          <div className="grid grid-cols-1 items-start gap-1.5 xl:grid-cols-[1fr_320px]">
            <div className="flex min-w-0 flex-col gap-1.5">
              <FinancialOverview summaryData={summaryData} />
              <PropertiesOverview
                summaryData={summaryData}
                tenantsByUnit={tenantsByUnit}
                maintByUnit={maintByUnit}
                today={today}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <QuickActions summaryData={summaryData} loading={summaryLoading} />
              <RecentActivity />
            </div>
          </div>

        </div>
      </div>
    </DashboardLayout>
  );
};

export default Dashboard;
