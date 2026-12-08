import React from 'react';
import DashboardLayout from '../../components/Layout/DashboardLayout';

// No title strip (house rule): the first thing under the tab strip is the page's own toolbar or form.
const LegalShell = ({ children }) => (
  <DashboardLayout lockContentScroll>
    <div className="flex h-full min-h-0 flex-col bg-white text-slate-900">{children}</div>
  </DashboardLayout>
);

export default LegalShell;
