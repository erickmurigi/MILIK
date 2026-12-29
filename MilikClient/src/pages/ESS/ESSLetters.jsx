import { useState, useEffect, useCallback, useRef } from 'react';
import DOMPurify from 'dompurify';
import { essRequests } from '../../utils/essRequests';
import { useTabState } from '../../hooks/useTabState';
import { useESS } from '../../context/ESSContext';
import { printLetterDocument } from '../../utils/printLetter';
import './ESS.css';
import { fmtDate } from '../../utils/dates';
import { useStaleRows, STALE_BODY_CLASS } from '../../hooks/useStaleRows';
import TableProgressBar from '../../components/common/TableProgressBar';
import MilikLoader from "../../components/common/MilikLoader";

export default function ESSLetters() {
  const { employee, company: essCompany } = useESS();
  const [letters,    setLetters]    = useState([]);
  const [total,      setTotal]      = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page,       setPage]       = useTabState("/ess/letters:page", 1);
  const [loading,    setLoading]    = useState(true);
  const [selected,   setSelected]   = useState(null);

  const loadReqRef = useRef(0);
  const load = useCallback(async () => {
    const requestId = ++loadReqRef.current;
    setLoading(true);
    try {
      const { data } = await essRequests.get(`hr/ess/my/letters?page=${page}&limit=15`);
      if (requestId !== loadReqRef.current) return; // superseded by a newer request
      setLetters(data.letters || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
    } catch {} finally { if (requestId === loadReqRef.current) setLoading(false); }
  }, [page]);

  useEffect(() => { load(); }, [load]);
  // loading without blanking: the last page stays faded while the next one loads
  const { displayRows, stale, showSpinner, spinnerVisible } = useStaleRows(letters, loading);

  const openLetter = useCallback(async (letter) => {
    if (letter.body) { setSelected(letter); return; }
    try {
      const { data } = await essRequests.get(`hr/ess/my/letters/${letter._id}`);
      setSelected(data);
    } catch {}
  }, []);

  const printLetter = useCallback(() => {
    if (!selected?.body) return;
    const printed = printLetterDocument({
      company: essCompany || {},
      kicker: selected.letterType?.replace(/_/g, ' ') || 'Letter',
      title: selected.subject,
      body: selected.body,
      issuedDate: selected.issuedDate,
      footerLeft: `${employee?.surname || ''} ${employee?.otherNames || ''}`.trim(),
    });
    if (!printed) window.alert('Pop-up blocked — allow pop-ups for this site to print');
  }, [selected, essCompany, employee]);

  return (
    <div>
      <h1 className="ess-page-title">My Letters</h1>

      <div className="ess-card">
        <div className="ess-card-header">
          <h2>Issued Letters ({total})</h2>
        </div>
        <div className="ess-table-wrap">
          {stale && <TableProgressBar />}
          {showSpinner
            ? <div className={`ess-loading${spinnerVisible ? '' : ' invisible'}`}><MilikLoader size="md" /></div>
            : displayRows.length === 0
              ? <div className="ess-empty">No letters issued to you yet</div>
              : (
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Subject</th>
                      <th>Type</th>
                      <th>Date Issued</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody className={stale ? STALE_BODY_CLASS : undefined}>
                    {displayRows.map((l) => (
                      <tr key={l._id}>
                        <td>{l.subject}</td>
                        <td style={{ textTransform: 'capitalize' }}>
                          {l.letterType?.replace(/_/g, ' ') || '—'}
                        </td>
                        <td>{fmtDate(l.issuedDate)}</td>
                        <td>
                          <button className="ess-btn ess-btn-outline" onClick={() => openLetter(l)}>
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
          }
        </div>
        {totalPages > 1 && (
          <div className="ess-pagination">
            <button onClick={() => setPage((p) => p - 1)} disabled={page === 1}>Prev</button>
            <span>Page {page} of {totalPages}</span>
            <button onClick={() => setPage((p) => p + 1)} disabled={page === totalPages}>Next</button>
          </div>
        )}
      </div>

      {/* Letter viewer modal */}
      {selected && (
        <div className="ess-modal-overlay" onClick={() => setSelected(null)}>
          <div
            className="ess-modal"
            style={{ maxWidth: 700 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ess-modal-header">
              <h3>{selected.subject}</h3>
              <button className="ess-modal-close" onClick={() => setSelected(null)}>✕</button>
            </div>
            <div className="ess-modal-body">
              {selected.body
                ? <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(selected.body) }} style={{ fontSize: '0.85rem' }} />
                : <div className="ess-empty">Letter content not available</div>
              }
            </div>
            <div className="ess-modal-footer">
              <button className="ess-btn ess-btn-outline" onClick={() => setSelected(null)}>Close</button>
              {selected.body && (
                <button className="ess-btn ess-btn-primary" onClick={printLetter}>Print</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
