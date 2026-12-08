import { useLocation } from 'react-router-dom';

// The client screens are shared by Contract Management (/clients) and Milik Legal (/legal/clients).
// Links inside them use this base so a Legal user stays in the Legal workspace.
export const useClientsBase = () => {
  const { pathname } = useLocation();
  return pathname === '/legal' || pathname.startsWith('/legal/') ? '/legal/clients' : '/clients';
};

export default useClientsBase;
