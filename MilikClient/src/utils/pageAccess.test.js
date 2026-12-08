import { describe, it, expect } from 'vitest';
import PAGE_INDEX from './pageIndex.generated';
import { canOpenPage } from './pageAccess';
import { getPageTitle } from './tabRouteNames';
import { isForwardingRoute } from './workspaceTabsStore';
import names from './tabRouteNames.js?raw';

const page = (path) => PAGE_INDEX.find((p) => p.path === path);
const admin = { _id: 'a', isSystemAdmin: true };
const user = { _id: 'u', adminAccess: true };
const manager = { _id: 'c', companyMode: 'property_manager', modules: { propertyManagement: true, accounts: true } };
const landlord = { ...manager, companyMode: 'self_managing_landlord' };

describe('menu page index', () => {
  it('holds only real, openable pages', () => {
    expect(PAGE_INDEX.length).toBeGreaterThan(200);
    for (const p of PAGE_INDEX) {
      expect(p.path).not.toMatch(/[:*]/);
      expect(isForwardingRoute(p.path)).toBe(false);
    }
  });
  it('names every page properly (no name guessed from the address)', () => {
    const unnamed = PAGE_INDEX.filter((p) => !names.includes(`'${p.path}':`) && !/Details$/.test(getPageTitle(p.path)));
    expect(unnamed.map((p) => p.path)).toEqual([]);
  });
});

describe('canOpenPage mirrors the route guards', () => {
  it('keeps System Admin pages for system admins', () => {
    expect(canOpenPage(page('/system-setup/companies'), admin, manager)).toBe(true);
    expect(canOpenPage(page('/system-setup/companies'), user, manager)).toBe(false);
  });
  it('hides modules the company does not have', () => {
    expect(canOpenPage(page('/carwash/jobs'), user, manager)).toBe(false);
    expect(canOpenPage(page('/tenants'), user, manager)).toBe(true);
  });
  it('hides them from system admins too (they skip permissions, not company modules)', () => {
    expect(canOpenPage(page('/legal/dashboard'), admin, manager)).toBe(false);
    expect(canOpenPage(page('/carwash/jobs'), admin, manager)).toBe(false);
    expect(canOpenPage(page('/tenants'), admin, manager)).toBe(true);
    expect(canOpenPage(page('/legal/dashboard'), admin, { ...manager, modules: { ...manager.modules, legal: true } })).toBe(true);
  });
  it('honours the company operating mode', () => {
    expect(canOpenPage(page('/landlords'), user, manager)).toBe(true);
    expect(canOpenPage(page('/landlords'), user, landlord)).toBe(false);
  });
  it('offers nothing when signed out', () => {
    expect(canOpenPage(page('/tenants'), null, manager)).toBe(false);
  });
});
