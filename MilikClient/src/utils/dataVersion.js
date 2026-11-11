// Bumped after every completed write (POST/PUT/PATCH/DELETE) through adminRequests. Cached list
// views remember the version they were fetched at, so a tab can skip refetching on revisit only
// while nothing has been saved anywhere in the app since.
let version = 0;
export const bumpDataVersion = () => { version += 1; };
export const getDataVersion = () => version;
