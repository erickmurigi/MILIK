// Whether a user may open a page from the page index (utils/pageIndex.generated.js) — the same checks
// the page's route makes in App.jsx (Guard / SuperAdminRoute), so the Start menu's search never offers
// a page that would only bounce the user back.
import { checkUserModuleAccess, hasCompanyPermission } from "./permissions";
import {
  hasAnyCompanyModule, hasCompanyModule, isPropertyManagerCompany, isSelfManagingLandlordCompany,
} from "./companyModules";

export const canOpenPage = (page, user, company) => {
  if (!page || !user) return false;
  const isSystemAdmin = Boolean(user.isSystemAdmin || user.superAdminAccess);
  if (page.superAdmin) return isSystemAdmin;

  const { moduleKey, resource, action = "view", companyMode } = page;
  // System admins skip user permissions, never the company's modules (same as App.jsx Guard).
  const moduleOn = () => !moduleKey
    || (Array.isArray(moduleKey) ? hasAnyCompanyModule(company, moduleKey) : hasCompanyModule(company, moduleKey));
  if (isSystemAdmin) return moduleOn();
  if (companyMode) {
    const isLandlord = isSelfManagingLandlordCompany(company);
    const isManager = isPropertyManagerCompany(company);
    if ((isLandlord && companyMode.allowLandlord === false)
      || (isManager && companyMode.allowManager === false)
      || (!isLandlord && !isManager && companyMode.allowOther === false)) return false;
  }
  if (!moduleOn()) return false;
  if (resource) return hasCompanyPermission(user, company, resource, action, moduleKey);
  if (moduleKey) return checkUserModuleAccess(user, company, Array.isArray(moduleKey) ? moduleKey[0] : moduleKey);
  return true;
};
