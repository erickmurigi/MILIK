import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaBuilding, FaChartLine, FaChartPie, FaHandHoldingUsd, FaHome, FaMoneyBillWave, FaReceipt } from 'react-icons/fa';
import { DashboardStatCard } from './DashboardCard';
import { MONTHS, fmtKES, fullKES } from './dashboardUtils';
import { useTerms } from '../../hooks/useTerm';

const Money = ({ value }) => <span title={fullKES(value)}>{fmtKES(value)}</span>;

const MetricsGrid = ({ summary, month, isLandlord }) => {
  const navigate = useNavigate();
  const { properties: termProperties, units: termUnits, landlords: termLandlords } = useTerms('properties', 'units', 'landlords');
  const open = (route, tabTitle, listFilters) => () => navigate(route, { state: { tabTitle, listFilters } });
  const period = `${MONTHS[month]} ${summary?.year ?? ''}`;
  const collected = summary?.collectedByMonth?.[month];
  const expenses = summary?.expensesByMonth?.[month];

  const cards = [
    { label: `Total ${termProperties}`, value: summary?.totalProperties, sub: 'Active', icon: FaBuilding, onClick: open('/properties', termProperties) },
    { label: `Total ${termUnits}`, value: summary?.totalUnits, sub: 'Excludes archived', icon: FaHome, onClick: open('/units', termUnits) },
    {
      label: 'Occupancy Rate',
      value: summary && `${summary.occupancyRate.toFixed(1)}%`,
      sub: summary && `${summary.occupiedUnits} occupied · ${summary.vacantUnits} vacant`,
      icon: FaChartPie,
      onClick: open('/vacants', 'Availability', {}),
    },
  ];
  // Figures the user may not see are left out of the summary altogether
  if (!summary || collected !== undefined) {
    cards.push({ label: `Collected · ${period}`, value: summary && <Money value={collected} />, sub: 'Excludes deposits', icon: FaMoneyBillWave, tone: 'orange' });
  }
  if (isLandlord && expenses !== undefined) {
    cards.push(
      { label: `Expenses · ${period}`, value: <Money value={expenses} />, icon: FaReceipt, tone: 'slate' },
      { label: `Net Income · ${period}`, value: <Money value={collected - expenses} />, icon: FaChartLine, tone: collected >= expenses ? 'green' : 'red' },
    );
  }
  if (!isLandlord && summary?.totalLandlordPayable !== undefined) {
    cards.push({
      label: `Owed to ${termLandlords}`,
      value: <Money value={summary.totalLandlordPayable} />,
      sub: 'From processed statements',
      icon: FaHandHoldingUsd,
      tone: 'orange',
      onClick: open('/landlord/processed-statements', 'Processed Statements', { tab: 'outstanding' }),
    });
  }

  return (
    <div className="grid shrink-0 grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
      {cards.map((card) => <DashboardStatCard key={card.label} compact {...card} value={card.value ?? '…'} />)}
    </div>
  );
};

export default React.memo(MetricsGrid);
