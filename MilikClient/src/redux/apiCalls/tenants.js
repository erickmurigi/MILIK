import { adminRequests } from "../../utils/requestMethods";

import {
  getTenantsStart,
  getTenantsSuccess,
  getTenantsFailure,
  createTenantStart,
  createTenantSuccess,
  createTenantFailure,
  updateTenantStart,
  updateTenantSuccess,
  updateTenantFailure,
  deleteTenantStart,
  deleteTenantSuccess,
  deleteTenantFailure,
  updateTenantStatusStart,
  updateTenantStatusSuccess,
  updateTenantStatusFailure
} from "../tenantsRedux";

// Get all tenants
export const getTenants = async (dispatch, business, status = null, unit = null) => {
  dispatch(getTenantsStart());
  try {
    let url = `/tenants?business=${business}`;
    if (status) url += `&status=${status}`;
    if (unit) url += `&unit=${unit}`;

    const res = await adminRequests.get(url);
    dispatch(getTenantsSuccess(res.data));
  } catch {
    dispatch(getTenantsFailure());
  }
};

// Get single tenant
export const getTenant = async (dispatch, id) => {
  dispatch(getTenantsStart());
  try {
    const res = await adminRequests.get(`/tenants/${id}`);
    dispatch(getTenantsSuccess([res.data]));
  } catch {
    dispatch(getTenantsFailure());
  }
};

// Create tenant
export const createTenant = async (dispatch, tenantData) => {
  dispatch(createTenantStart());
  try {
    const res = await adminRequests.post("/tenants", tenantData);
    dispatch(createTenantSuccess(res.data));
    return res.data;
  } catch (err) {
    dispatch(createTenantFailure());
    throw err;
  }
};

// Update tenant
export const updateTenant = async (dispatch, id, tenantData) => {
  dispatch(updateTenantStart());
  try {
    const res = await adminRequests.put(`/tenants/${id}`, tenantData);
    dispatch(updateTenantSuccess(res.data));
    return res.data;
  } catch (err) {
    dispatch(updateTenantFailure());
    throw err;
  }
};

// Charge one or more tenants a utility ONCE, right now — creates a real UTILITY_CHARGE invoice
// immediately for each tenant. The "recurring" counterpart is just a plain updateTenant(utilities)
// call (unchanged) — tenant.utilities is read every billing cycle by autoRentInvoicingService.js.
export const chargeTenantUtilitiesNow = async ({ tenantIds, utility, utilityLabel, unitCharge, note }) => {
  const res = await adminRequests.post(`/tenants/utilities/charge-now`, { tenantIds, utility, utilityLabel, unitCharge, note });
  return res.data;
};

// Delete tenant
export const deleteTenant = async (dispatch, id) => {
  dispatch(deleteTenantStart());
  try {
    await adminRequests.delete(`/tenants/${id}`);
    dispatch(deleteTenantSuccess(id));
    return true;
  } catch (err) {
    dispatch(deleteTenantFailure());
    throw err;
  }
};

// Update tenant status
export const updateTenantStatus = async (dispatch, id, statusData) => {
  dispatch(updateTenantStatusStart());
  try {
    const res = await adminRequests.put(`/tenants/status/${id}`, statusData);
    dispatch(updateTenantStatusSuccess(res.data));
    return res.data;
  } catch (err) {
    dispatch(updateTenantStatusFailure());
    throw err;
  }
};

// Get tenant payments
export const getTenantPayments = async (id) => {
  const res = await adminRequests.get(`/tenants/payments/${id}`);
  return res.data;
};

// Get tenant balance
export const getTenantBalance = async (id) => {
  const res = await adminRequests.get(`/tenants/balance/${id}`);
  return res.data;
};

export const getTenantTotalDue = async (tenantId) => {
  const res = await adminRequests.get(`/tenants/${tenantId}/total-due`);
  return res.data;
};

export const getTenantStatementBundle = async (tenantId) => {
  const res = await adminRequests.get(`/tenants/${tenantId}/statement-bundle`);
  return res.data;
};

// Move-out deposit settlement: the tenant's deposit position, its history, and landlord-direct refunds
export const getDepositSettlement = async (tenantId) => {
  const res = await adminRequests.get(`/tenants/${tenantId}/deposit-settlement`);
  return res.data?.data;
};

export const recordLandlordDepositRefund = async (tenantId, payload) => {
  const res = await adminRequests.post(`/tenants/${tenantId}/deposit-settlement/landlord-refunds`, payload);
  return res.data?.data;
};

export const reverseLandlordDepositRefund = async (tenantId, entryId) => {
  const res = await adminRequests.post(`/tenants/${tenantId}/deposit-settlement/landlord-refunds/${entryId}/reverse`);
  return res.data?.data;
};
