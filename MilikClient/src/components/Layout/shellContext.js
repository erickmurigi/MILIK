import { createContext } from "react";

// Provided by the app chrome: { darkMode, setLockContentScroll }. setLockContentScroll is only
// present under the persistent AppShell, where the page's DashboardLayout renders just its content.
export const ShellContext = createContext(null);

// True inside a page's content, so a DashboardLayout nested in another renders only its children.
export const PageBodyContext = createContext(false);
