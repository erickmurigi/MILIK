// redux/tenantSlice.js
import { createSlice, createAsyncThunk } from "@reduxjs/toolkit"
import { adminRequests } from "../utils/requestMethods";
import { fetchAllPages } from "../utils/fetchAllPages";

const normalizeTenantCollection = (payload) => {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.tenants)) return payload.tenants;
    return [];
};

const normalizeTenantRecord = (payload) => {
    if (payload?.data && !Array.isArray(payload.data)) return payload.data;
    if (payload?.tenant && !Array.isArray(payload.tenant)) return payload.tenant;
    return payload && typeof payload === "object" ? payload : null;
};


// Async thunks for API calls
export const createTenant = createAsyncThunk(
  'tenant/create',
  async (tenantData, { rejectWithValue }) => {
    try {
      const response = await adminRequests.post("/tenants", tenantData);
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  }
);

const isPlainBusinessOnlyQuery = (params) => {
  const keys = Object.keys(params || {}).filter(
    (key) => params[key] !== undefined && params[key] !== null && params[key] !== ''
  );
  return keys.length === 1 && keys[0] === 'business';
};

const LIST_CACHE_TTL_MS = 5000;

export const getTenants = createAsyncThunk(
  'tenant/getAll',
  async (params, { rejectWithValue }) => {
    try {
      // A call without an explicit page loads the whole list. The server returns one page of
      // 100 by default, so pickers (batch booking, agreements, take-on, notes) were working from
      // a partial list.
      if (params?.page !== undefined) {
        const queryString = new URLSearchParams(params).toString();
        const response = await adminRequests.get(`/tenants?${queryString}`);
        return response.data;
      }
      const bodies = await fetchAllPages(
        (page, limit) =>
          adminRequests
            .get(`/tenants?${new URLSearchParams({ ...params, page, limit })}`)
            .then((res) => res.data),
        500
      );
      const data = bodies.flatMap((body) => normalizeTenantCollection(body));
      return { data, total: data.length, page: 1, pages: 1, limit: data.length };
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  },
  {
    condition: (params, { getState }) => {
      if (!isPlainBusinessOnlyQuery(params)) return true;
      const business = String(params.business || '');
      if (!business) return true;
      const slice = getState().tenant;
      const isFresh = slice.loadedFor === business && Date.now() - slice.loadedAt < LIST_CACHE_TTL_MS;
      return !isFresh;
    },
  }
);

export const updateTenant = createAsyncThunk(
  'tenant/update',
  async ({ id, tenantData }, { rejectWithValue }) => {
    try {
      const response = await adminRequests.put(`/tenants/${id}`, tenantData);
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  }
);

export const deleteTenant = createAsyncThunk(
  'tenant/delete',
  async (id, { rejectWithValue }) => {
    try {
      await adminRequests.delete(`/tenants/${id}`);
      return id;
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  }
);

export const batchDeleteTenants = createAsyncThunk(
  'tenant/batchDelete',
  async (ids, { rejectWithValue }) => {
    try {
      const response = await adminRequests.post("/tenants/batch-delete", { ids });
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  }
);

export const tenantSlice = createSlice({
    name: "tenant",
    initialState: {
        tenants: [],
        pagination: { total: 0, page: 1, pages: 1, limit: 50 },
        loadedFor: null,
        loadedAt: 0,
        isFetching: false,
        error: false
    },
    reducers: {
        // Get all tenants
        getTenantsStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        getTenantsSuccess: (state, action) => {
            state.isFetching = false
            state.tenants = normalizeTenantCollection(action.payload)
            // Legacy apiCalls fetch = server's first page only; never let it pass as the full list.
            state.loadedFor = null
            state.loadedAt = 0
        },
        getTenantsFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Create tenant
        createTenantStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        createTenantSuccess: (state, action) => {
            state.isFetching = false
            const tenant = normalizeTenantRecord(action.payload)
            if (tenant) state.tenants.push(tenant)
        },
        createTenantFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Update tenant
        updateTenantStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        updateTenantSuccess: (state, action) => {
            state.isFetching = false
            const tenant = normalizeTenantRecord(action.payload)
            if (!tenant) return
            const index = state.tenants.findIndex((item) => item._id === tenant._id)
            if (index !== -1) {
                state.tenants[index] = tenant
            }
        },
        updateTenantFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Delete tenant
        deleteTenantStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        deleteTenantSuccess: (state, action) => {
            state.isFetching = false
            state.tenants.splice(
                state.tenants.findIndex((item) => item._id === action.payload),
                1
            )
        },
        deleteTenantFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Update tenant status
        updateTenantStatusStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        updateTenantStatusSuccess: (state, action) => {
            state.isFetching = false
            const index = state.tenants.findIndex((item) => item._id === action.payload._id)
            if (index !== -1) {
                state.tenants[index] = action.payload
            }
        },
        updateTenantStatusFailure: (state) => {
            state.isFetching = false
            state.error = true
        }
    },
    extraReducers: (builder) => {
        // Get tenants
        builder
            .addCase(getTenants.pending, (state) => {
                state.isFetching = true;
                state.error = false;
            })
            .addCase(getTenants.fulfilled, (state, action) => {
                state.isFetching = false;
                state.tenants = normalizeTenantCollection(action.payload);
                const p = action.payload;
                if (p && typeof p === "object" && !Array.isArray(p)) {
                    const total = p.total ?? p.count ?? state.tenants.length;
                    const page = p.page ?? 1;
                    const limit = p.limit ?? 50;
                    state.pagination = { total, page, pages: p.pages ?? Math.max(1, Math.ceil(total / limit)), limit };
                }
                state.loadedFor = String(action.meta.arg?.business || '');
                state.loadedAt  = Date.now();
            })
            .addCase(getTenants.rejected, (state) => {
                state.isFetching = false;
                state.error = true;
            });

        // Create tenant
        builder
            .addCase(createTenant.pending, (state) => {
                state.isFetching = true;
                state.error = false;
            })
            .addCase(createTenant.fulfilled, (state, action) => {
                state.isFetching = false;
                const tenant = normalizeTenantRecord(action.payload);
                if (tenant) state.tenants.push(tenant);
                state.loadedFor = null;
                state.loadedAt = 0;
            })
            .addCase(createTenant.rejected, (state) => {
                state.isFetching = false;
                state.error = true;
            });

        // Update tenant
        builder
            .addCase(updateTenant.pending, (state) => {
                state.isFetching = true;
                state.error = false;
            })
            .addCase(updateTenant.fulfilled, (state, action) => {
                state.isFetching = false;
                const tenant = normalizeTenantRecord(action.payload);
                if (!tenant) return;
                const index = state.tenants.findIndex((item) => item._id === tenant._id);
                if (index !== -1) {
                    state.tenants[index] = tenant;
                }
                state.loadedFor = null;
                state.loadedAt = 0;
            })
            .addCase(updateTenant.rejected, (state) => {
                state.isFetching = false;
                state.error = true;
            });

        // Delete tenant
        builder
            .addCase(deleteTenant.pending, (state) => {
                state.isFetching = true;
                state.error = false;
            })
            .addCase(deleteTenant.fulfilled, (state, action) => {
                state.isFetching = false;
                state.tenants = state.tenants.filter((item) => item._id !== action.payload);
                state.loadedFor = null;
                state.loadedAt = 0;
            })
            .addCase(deleteTenant.rejected, (state) => {
                state.isFetching = false;
                state.error = true;
            });

        // Batch delete tenants
        builder
            .addCase(batchDeleteTenants.pending, (state) => {
                state.isFetching = true;
                state.error = false;
            })
            .addCase(batchDeleteTenants.fulfilled, (state, action) => {
                state.isFetching = false;
                const succeededIds = new Set(
                    (action.payload?.succeeded || []).map((row) => String(row.id))
                );
                state.tenants = state.tenants.filter((item) => !succeededIds.has(String(item._id)));
                state.loadedFor = null;
                state.loadedAt = 0;
            })
            .addCase(batchDeleteTenants.rejected, (state) => {
                state.isFetching = false;
                state.error = true;
            });
    }
})

export const {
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
} = tenantSlice.actions

export default tenantSlice.reducer