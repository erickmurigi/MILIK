// redux/unitSlice.js
import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import { adminRequests } from "../utils/requestMethods";
import { fetchAllPages } from "../utils/fetchAllPages";

// Async thunks for API calls
export const createUnit = createAsyncThunk(
  'unit/create',
  async (unitData, { rejectWithValue }) => {
    try {
      const response = await adminRequests.post("/units", unitData);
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

// True when the request loads the company's WHOLE unit list (no page, no filters) — the only
// shape whose result may mark the slice "loaded" for useEntityCache. A paged/filtered fetch
// (e.g. the Units page's 50-row page) used to stamp loadedFor too, so other pages' pickers
// skipped their own full fetch and silently worked from a partial list.
const isFullListQuery = (params) => {
  const keys = Object.keys(params || {}).filter(
    (key) => params[key] !== undefined && params[key] !== null && params[key] !== ''
  );
  return keys.every((key) => key === 'business' || key === 'limit');
};

export const getUnits = createAsyncThunk(
  'unit/getAll',
  async (params, { rejectWithValue }) => {
    try {
      // No explicit page = "give me every unit": walk all pages (the server returns at most
      // `limit`, default 500, per request), mirroring getTenants.
      if (params?.page === undefined) {
        const bodies = await fetchAllPages(
          (page, limit) =>
            adminRequests
              .get(`/units?${new URLSearchParams({ ...params, page, limit })}`)
              .then((res) => res.data),
          Number(params?.limit) || 500
        );
        const data = bodies.flatMap((body) => (Array.isArray(body) ? body : body?.data ?? []));
        return { data, total: data.length, page: 1, pages: 1, limit: data.length };
      }
      const queryString = new URLSearchParams(params).toString();
      const response = await adminRequests.get(`/units?${queryString}`);
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  },
  {
    condition: (params, { getState }) => {
      if (!isPlainBusinessOnlyQuery(params)) return true;
      const business = String(params.business || '');
      if (!business) return true;
      const slice = getState().unit;
      const isFresh = slice.loadedFor === business && Date.now() - slice.loadedAt < LIST_CACHE_TTL_MS;
      return !isFresh;
    },
  }
);

export const updateUnit = createAsyncThunk(
  'unit/update',
  async ({ id, unitData }, { rejectWithValue }) => {
    try {
      const response = await adminRequests.put(`/units/${id}`, unitData);
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  }
);

export const deleteUnit = createAsyncThunk(
  'unit/delete',
  async (id, { rejectWithValue }) => {
    try {
      await adminRequests.delete(`/units/${id}`);
      return id;
    } catch (error) {
      return rejectWithValue(error.response?.data || { message: error.message });
    }
  }
);

const initialState = {
  units: [],
  pagination: { total: 0, page: 1, pages: 1, limit: 500 },
  loadedFor: null,
  loadedAt: 0,
  isFetching: false,
  error: false,
};

export const unitSlice = createSlice({
  name: "unit",
  initialState,
  reducers: {
    // Get all units
    getUnitsStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    getUnitsSuccess: (state, action) => {
      state.isFetching = false;
      const p = action.payload;
      state.units = Array.isArray(p) ? p : (p?.data ?? []);
      if (p && typeof p === "object" && !Array.isArray(p)) {
        state.pagination = {
          total: p.total ?? state.pagination.total,
          page: p.page ?? state.pagination.page,
          pages: p.pages ?? state.pagination.pages,
          limit: p.limit ?? state.pagination.limit,
        };
      }
    },
    getUnitsFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Create unit
    createUnitStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    createUnitSuccess: (state, action) => {
      state.isFetching = false;
      state.units.push(action.payload);
    },
    createUnitFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Update unit
    updateUnitStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    updateUnitSuccess: (state, action) => {
      state.isFetching = false;
      const index = state.units.findIndex((item) => item._id === action.payload?._id);
      if (index !== -1) state.units[index] = action.payload;
    },
    updateUnitFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Delete unit
    deleteUnitStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    deleteUnitSuccess: (state, action) => {
      state.isFetching = false;
      const idx = state.units.findIndex((item) => item._id === action.payload);
      if (idx !== -1) state.units.splice(idx, 1);
    },
    deleteUnitFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Update unit status (single)
    updateUnitStatusStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    updateUnitStatusSuccess: (state, action) => {
      state.isFetching = false;
      const index = state.units.findIndex((item) => item._id === action.payload?._id);
      if (index !== -1) state.units[index] = action.payload;
    },
    updateUnitStatusFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // ✅ Archive units (bulk)
    archiveUnitsStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    archiveUnitsSuccess: (state, action) => {
      state.isFetching = false;
      const ids = Array.isArray(action.payload) ? action.payload : [];
      state.units = state.units.map((u) =>
        ids.includes(u._id) ? { ...u, status: "Archived" } : u
      );
    },
    archiveUnitsFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // ✅ Restore units (bulk)
    restoreUnitsStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    restoreUnitsSuccess: (state, action) => {
      state.isFetching = false;
      const ids = Array.isArray(action.payload) ? action.payload : [];
      state.units = state.units.map((u) =>
        ids.includes(u._id) ? { ...u, status: "Active" } : u
      );
    },
    restoreUnitsFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },
  },
  extraReducers: (builder) => {
    builder
      // Create unit
      .addCase(createUnit.pending, (state) => {
        state.isFetching = true;
        state.error = false;
      })
      .addCase(createUnit.fulfilled, (state, action) => {
        state.isFetching = false;
        state.units.push(action.payload);
        state.loadedFor = null;
        state.loadedAt = 0;
      })
      .addCase(createUnit.rejected, (state) => {
        state.isFetching = false;
        state.error = true;
      })
      // Get units
      .addCase(getUnits.pending, (state) => {
        state.isFetching = true;
        state.error = false;
      })
      .addCase(getUnits.fulfilled, (state, action) => {
        state.isFetching = false;
        const p = action.payload;
        state.units = Array.isArray(p) ? p : (p?.data ?? []);
        if (p && typeof p === "object" && !Array.isArray(p)) {
          state.pagination = {
            total: p.total ?? state.pagination.total,
            page: p.page ?? state.pagination.page,
            pages: p.pages ?? state.pagination.pages,
            limit: p.limit ?? state.pagination.limit,
          };
        }
        if (isFullListQuery(action.meta.arg)) {
          state.loadedFor = String(action.meta.arg?.business || '');
          state.loadedAt  = Date.now();
        } else {
          state.loadedFor = null;
          state.loadedAt  = 0;
        }
      })
      .addCase(getUnits.rejected, (state) => {
        state.isFetching = false;
        state.error = true;
      })
      // Update unit
      .addCase(updateUnit.pending, (state) => {
        state.isFetching = true;
        state.error = false;
      })
      .addCase(updateUnit.fulfilled, (state, action) => {
        state.isFetching = false;
        const index = state.units.findIndex((item) => item._id === action.payload?._id);
        if (index !== -1) state.units[index] = action.payload;
        state.loadedFor = null;
        state.loadedAt = 0;
      })
      .addCase(updateUnit.rejected, (state) => {
        state.isFetching = false;
        state.error = true;
      })
      // Delete unit
      .addCase(deleteUnit.pending, (state) => {
        state.isFetching = true;
        state.error = false;
      })
      .addCase(deleteUnit.fulfilled, (state, action) => {
        state.isFetching = false;
        state.units = state.units.filter((item) => item._id !== action.payload);
        state.loadedFor = null;
        state.loadedAt = 0;
      })
      .addCase(deleteUnit.rejected, (state) => {
        state.isFetching = false;
        state.error = true;
      });
  },
});

export const {
  getUnitsStart,
  getUnitsSuccess,
  getUnitsFailure,

  createUnitStart,
  createUnitSuccess,
  createUnitFailure,

  updateUnitStart,
  updateUnitSuccess,
  updateUnitFailure,

  deleteUnitStart,
  deleteUnitSuccess,
  deleteUnitFailure,

  updateUnitStatusStart,
  updateUnitStatusSuccess,
  updateUnitStatusFailure,

  archiveUnitsStart,
  archiveUnitsSuccess,
  archiveUnitsFailure,

  restoreUnitsStart,
  restoreUnitsSuccess,
  restoreUnitsFailure,
} = unitSlice.actions;

export default unitSlice.reducer;