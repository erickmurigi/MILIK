import { createSlice } from "@reduxjs/toolkit";

export const userSlice = createSlice({
  name: "user",
  initialState: {
    users: [],
    isFetching: false,
    error: false,
    currentUser: null,
    // Bumped on every create/update/delete/lock-toggle so components fetching users through their
    // own server-paginated query (e.g. the System Admin Users list) know to refetch, without having
    // to consume this slice's own bulk `users` array.
    mutationVersion: 0,
  },
  reducers: {
    // Get all users
    getUsersStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    getUsersSuccess: (state, action) => {
      state.isFetching = false;
      state.users = action.payload;
    },
    getUsersFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Get single user
    getUserStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    getUserSuccess: (state, action) => {
      state.isFetching = false;
      state.currentUser = action.payload;
    },
    getUserFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Create user
    createUserStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    createUserSuccess: (state, action) => {
      state.isFetching = false;
      state.users.push(action.payload);
      state.mutationVersion += 1;
    },
    createUserFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Update user
    updateUserStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    updateUserSuccess: (state, action) => {
      state.isFetching = false;
      const { id, user } = action.payload;
      const index = state.users.findIndex((item) => item._id === id);
      if (index !== -1) {
        state.users[index] = { ...state.users[index], ...user };
      }
      state.mutationVersion += 1;
    },
    updateUserFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Delete user
    deleteUserStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    deleteUserSuccess: (state, action) => {
      state.isFetching = false;
      state.users = state.users.filter((item) => item._id !== action.payload);
      state.mutationVersion += 1;
    },
    deleteUserFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },

    // Toggle lock status
    toggleUserLockStart: (state) => {
      state.isFetching = true;
      state.error = false;
    },
    toggleUserLockSuccess: (state, action) => {
      state.isFetching = false;
      const { id, locked } = action.payload;
      const index = state.users.findIndex((item) => item._id === id);
      if (index !== -1) {
        state.users[index].locked = locked;
      }
      state.mutationVersion += 1;
    },
    toggleUserLockFailure: (state) => {
      state.isFetching = false;
      state.error = true;
    },
  },
});

export const {
  getUsersStart,
  getUsersSuccess,
  getUsersFailure,
  getUserStart,
  getUserSuccess,
  getUserFailure,
  createUserStart,
  createUserSuccess,
  createUserFailure,
  updateUserStart,
  updateUserSuccess,
  updateUserFailure,
  deleteUserStart,
  deleteUserSuccess,
  deleteUserFailure,
  toggleUserLockStart,
  toggleUserLockSuccess,
  toggleUserLockFailure,
} = userSlice.actions;

export default userSlice.reducer;