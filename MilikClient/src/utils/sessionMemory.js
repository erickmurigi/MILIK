// Remembers whether this page load has had a signed-in session.
//
// Many pages keep small in-memory caches outside React (lists, dropdown data, report results) to
// make tab revisits instant. They live as long as the JavaScript page does — so if a user signs out
// and someone else signs in WITHOUT a page reload, the next user could briefly see the previous
// user's cached rows. Rather than wiring every cache (and every future one) to a logout hook, the
// login route reloads the page once when it is reached after a session in the same page load
// (see PublicOnlyRoute in App.jsx): a fresh page starts with empty memory.
let signedIn = false;

export const noteSignedInSession = () => {
  signedIn = true;
};

export const hadSignedInSessionThisPageLoad = () => signedIn;
