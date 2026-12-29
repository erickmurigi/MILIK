import { Fragment, memo, Suspense, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useSelector } from "react-redux";
import ErrorBoundary from "../common/ErrorBoundary";
import { AreaLoader } from "../common/MilikLoader";
import { selectCurrentCompany } from "../../redux/selectors";
import { DashboardChrome } from "./DashboardLayout";
import { setPrintUser } from "../../utils/printKit";

const selectPrintUserName = (state) => {
  const u = state.auth?.currentUser;
  return u ? [u.otherNames, u.surname].filter(Boolean).join(" ") || u.email || "" : "";
};

const selectCompanyKey = (state) => String(selectCurrentCompany(state)?._id || "none");

const ContentLoader = () => <AreaLoader size="lg" className="h-full min-h-[50vh] bg-white" />;

// Shown when a page crashes outside its own layout's boundary; clears itself once the user navigates away.
const PageCrash = ({ reset }) => {
  const { pathname } = useLocation();
  const [crashedAt] = useState(pathname);
  useEffect(() => {
    if (pathname !== crashedAt) reset();
  }, [pathname, crashedAt, reset]);
  return (
    <div className="m-4 flex flex-col items-center gap-3 border border-red-200 bg-red-50 p-8 text-center">
      <p className="text-sm font-medium text-red-700">Something went wrong on this page.</p>
      <button
        type="button"
        onClick={reset}
        className="bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
      >
        Try again
      </button>
    </div>
  );
};

const renderCrash = ({ reset }) => <PageCrash reset={reset} />;

// Layout route for every in-app page: the chrome mounts once and stays alive across navigations
// (and company switches); only the routed page underneath swaps. Pages still wrap themselves in
// DashboardLayout, which detects this shell and renders just their content.
// A company switch updates redux at once but navigates in a transition, so for a moment the new
// company would render the previous company's page — whose guard can redirect (e.g. the module isn't
// in the new company) and beat the switch's own navigation to the company's saved tab. Hold the page
// until the switch navigates (or briefly, if it stays on the same address).
const SWITCH_SETTLE_MS = 1500;
const useSwitchSettled = (companyKey) => {
  const { key: locationKey } = useLocation();
  const [hold, setHold] = useState({ companyKey, locationKey, waiting: false });
  let current = hold;
  if (hold.companyKey !== companyKey) current = { companyKey, locationKey, waiting: true };
  else if (hold.waiting && hold.locationKey !== locationKey) current = { ...hold, waiting: false };
  if (current !== hold) setHold(current);
  useEffect(() => {
    if (!current.waiting) return undefined;
    const id = setTimeout(() => setHold((h) => (h.companyKey === companyKey ? { ...h, waiting: false } : h)), SWITCH_SETTLE_MS);
    return () => clearTimeout(id);
  }, [current.waiting, companyKey]);
  return !current.waiting;
};

const AppShell = () => {
  // Pages report their scroll mode on mount; most lock it, so start there to avoid a relayout.
  const [lockContentScroll, setLockContentScroll] = useState(true);
  const companyKey = useSelector(selectCompanyKey);
  const settled = useSwitchSettled(companyKey);
  // every list printout says who printed it; a string selector so the shell only re-renders on a real change
  const printUser = useSelector(selectPrintUserName);
  useEffect(() => { setPrintUser(printUser); }, [printUser]);

  return (
    <DashboardChrome lockContentScroll={lockContentScroll} setLockContentScroll={setLockContentScroll}>
      {/* keyed by company: switching company remounts the open page, so nothing loaded for the
          previous company (local state, refs, one-off fetches) survives the switch */}
      <Fragment key={companyKey}>
        <ErrorBoundary fallback={renderCrash}>
          <Suspense fallback={<ContentLoader />}>
            {settled ? <Outlet /> : <ContentLoader />}
          </Suspense>
        </ErrorBoundary>
      </Fragment>
    </DashboardChrome>
  );
};

export default memo(AppShell);
