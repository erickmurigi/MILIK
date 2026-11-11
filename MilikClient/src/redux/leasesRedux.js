// redux/leaseSlice.js
import { createSlice } from "@reduxjs/toolkit"

export const leaseSlice = createSlice({
    name: "lease",
    initialState: {
        leases: [],
        // company whose COMPLETE lease list is in `leases` right now; null after any partial load
        // (status/tenant/unit-scoped list or a single lease). Edits keep it; only a full load sets it.
        fullFor: null,
        loadedFor: null,
        loadedAt: 0,
        isFetching: false,
        error: false
    },
    reducers: {
        // Track when a company-wide lease list was last successfully fetched.
        // Only set by getLeases in apiCalls when no tenant/unit filter is used.
        setLeaseLoadMeta: (state, action) => {
            state.loadedFor = action.payload.loadedFor;
            state.loadedAt  = action.payload.loadedAt;
            state.fullFor   = action.payload.loadedFor;
        },

        // Get all leases
        getLeasesStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        getLeasesSuccess: (state, action) => {
            state.isFetching = false
            state.leases = action.payload
            // partial until getLeases re-stamps a full company-wide load right after this
            // (getLease puts a single lease here, which used to keep the "full list fresh" stamp)
            state.fullFor = null
            state.loadedFor = null
            state.loadedAt = 0
        },
        getLeasesFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Create lease
        createLeaseStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        createLeaseSuccess: (state, action) => {
            state.isFetching = false
            state.leases.push(action.payload)
        },
        createLeaseFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Update lease
        updateLeaseStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        updateLeaseSuccess: (state, action) => {
            state.isFetching = false
            const index = state.leases.findIndex((item) => item._id === action.payload._id)
            if (index !== -1) {
                state.leases[index] = action.payload
            }
        },
        updateLeaseFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Delete lease
        deleteLeaseStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        deleteLeaseSuccess: (state, action) => {
            state.isFetching = false
            const idx = state.leases.findIndex((item) => item._id === action.payload)
            if (idx !== -1) state.leases.splice(idx, 1)
        },
        deleteLeaseFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Sign lease
        signLeaseStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        signLeaseSuccess: (state, action) => {
            state.isFetching = false
            const index = state.leases.findIndex((item) => item._id === action.payload._id)
            if (index !== -1) {
                state.leases[index] = action.payload
            }
        },
        signLeaseFailure: (state) => {
            state.isFetching = false
            state.error = true
        },

        // Renew lease
        renewLeaseStart: (state) => {
            state.isFetching = true
            state.error = false
        },
        renewLeaseSuccess: (state, action) => {
            state.isFetching = false
            state.leases.push(action.payload)
        },
        renewLeaseFailure: (state) => {
            state.isFetching = false
            state.error = true
        }
    }
})

export const {
    setLeaseLoadMeta,
    getLeasesStart,
    getLeasesSuccess,
    getLeasesFailure,
    createLeaseStart,
    createLeaseSuccess,
    createLeaseFailure,
    updateLeaseStart,
    updateLeaseSuccess,
    updateLeaseFailure,
    deleteLeaseStart,
    deleteLeaseSuccess,
    deleteLeaseFailure,
    signLeaseStart,
    signLeaseSuccess,
    signLeaseFailure,
    renewLeaseStart,
    renewLeaseSuccess,
    renewLeaseFailure
} = leaseSlice.actions

export default leaseSlice.reducer