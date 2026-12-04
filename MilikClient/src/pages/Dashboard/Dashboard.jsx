import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { selectCurrentUser, selectCurrentCompany } from '../../redux/selectors';
import DashboardLayout from '../../components/Layout/DashboardLayout';
import MetricsGrid from '../../components/Dashboard/MetricsGrid';
import PropertiesOverview from '../../components/Dashboard/PropertiesOverview';
import FinancialOverview from '../../components/Dashboard/FinancialOverview';
import QuickActions from '../../components/Dashboard/QuickActions';
import RecentActivity from '../../components/Dashboard/RecentActivity';
import { useTabState } from '../../hooks/useTabState';
import { adminRequests } from '../../utils/requestMethods';
import { getDataVersion } from '../../utils/dataVersion';
import { isSelfManagingLandlordCompany } from '../../utils/companyModules';
import './dashboard.css';

// Last summary per business + user + year, kept across unmounts so a revisit paints at once and
// refreshes silently. Per user because the server tailors it to each person's access.
const summaryCache = new Map(); // key -> { data, version }

const Dashboard = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const businessId = currentCompany?._id || currentUser?.company?._id || currentUser?.company;
  const isLandlord = isSelfManagingLandlordCompany(currentCompany || currentUser?.company || null);

  // null = the current year / month
  const [year, setYear] = useTabState('/dashboard:year', null);
  const [pickedMonth, setMonth] = useTabState('/dashboard:month', null);

  const scope = `${businessId}:${currentUser?._id || ''}`;
  const cacheKey = `${scope}:${year || ''}`;
  const [loaded, setLoaded] = useState({ scope: null, data: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  const load = useCallback(async (force = false) => {
    if (!businessId) return;
    const requestId = ++requestRef.current;
    const cached = summaryCache.get(cacheKey);
    if (cached) setLoaded({ scope, data: cached.data });
    setLoading(true);
    setError('');
    const version = getDataVersion();
    try {
      // After this user saves something, ask for fresh figures instead of the server's short-lived copy
      const refresh = force || (cached ? cached.version !== version : version > 0);
      const { data } = await adminRequests.get('/dashboard/summary', {
        params: { business: businessId, ...(year ? { year } : {}), ...(refresh ? { refresh: 1 } : {}) },
      });
      summaryCache.set(cacheKey, { data, version });
      if (requestId === requestRef.current) setLoaded({ scope, data });
    } catch (err) {
      if (requestId === requestRef.current) setError(err?.response?.data?.message || err?.message || 'Failed to load the dashboard');
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [businessId, cacheKey, scope, year]);

  useEffect(() => {
    load();
    return () => { requestRef.current += 1; };
  }, [load]);

  const summary = loaded.scope === scope ? loaded.data : null; // never another company's figures
  const month = pickedMonth ?? summary?.currentMonth ?? new Date().getMonth();
  const refresh = useCallback(() => load(true), [load]);

  return (
    <DashboardLayout lockContentScroll>
      {/* Fits one screen on desktop: long lists scroll inside their own panel. Smaller screens scroll the page. */}
      <div className="flex h-full flex-col gap-1.5 overflow-y-auto overflow-x-hidden bg-[#EEF3F0] p-2 xl:overflow-hidden">
        {error && (
          <div role="alert" className="flex shrink-0 items-center justify-between border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700">
            {error}
            <button type="button" onClick={refresh} className="underline">Try again</button>
          </div>
        )}
        <MetricsGrid summary={summary} month={month} isLandlord={isLandlord} />
        <div className="grid gap-1.5 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
            <FinancialOverview summary={summary} month={month} onMonthChange={setMonth} onYearChange={setYear} onRefresh={refresh} refreshing={loading} />
            <PropertiesOverview summary={summary} month={month} />
          </div>
          <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
            <QuickActions summary={summary} isLandlord={isLandlord} />
            <RecentActivity summary={summary} />
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
};

export default Dashboard;
