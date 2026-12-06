import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaTimes, FaThumbtack } from 'react-icons/fa';

const SHORTCUTS = [
  ['Alt + → / ←', 'Next / previous tab'],
  ['Alt + 1…8', 'Go to tab 1…8'],
  ['Alt + 9', 'Go to last tab'],
  ['Alt + W', 'Close tab'],
  ['Alt + Shift + W', 'Close other tabs'],
  ['Shift + F10', 'Tab menu (on a focused tab)'],
];
const SHORTCUTS_TITLE = `All open tabs\n\nShortcuts:\n${SHORTCUTS.map(([k, v]) => `${k}  ${v}`).join('\n')}`;

/** "▾ N" button listing every open tab of the workspace, with a filter. */
const TabOverflowMenu = ({ tabs, activeId, dirtyPaths, onSelect, onCloseTab, buttonCls, darkMode }) => {
  const [anchor, setAnchor] = useState(null);
  const close = useCallback(() => setAnchor(null), []);

  return (
    <>
      <button
        type="button"
        onClick={(e) => { const el = e.currentTarget; setAnchor((a) => (a ? null : el)); }}
        className={`${buttonCls} text-[11px] font-semibold whitespace-nowrap`}
        title={SHORTCUTS_TITLE}
        aria-haspopup="listbox"
        aria-expanded={Boolean(anchor)}
      >
        ▾ {tabs.length}
      </button>
      {anchor && (
        <TabList
          anchor={anchor}
          tabs={tabs}
          activeId={activeId}
          dirtyPaths={dirtyPaths}
          onSelect={onSelect}
          onCloseTab={onCloseTab}
          onClose={close}
          darkMode={darkMode}
        />
      )}
    </>
  );
};

const TabList = ({ anchor, tabs, activeId, dirtyPaths, onSelect, onCloseTab, onClose, darkMode }) => {
  const ref = useRef(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? tabs.filter(({ label, tab }) => label.toLowerCase().includes(q) || tab.route.toLowerCase().includes(q)) : tabs;
  }, [tabs, query]);
  const at = Math.min(cursor, shown.length - 1);

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    ref.current.style.top = `${r.bottom}px`;
    ref.current.style.right = `${Math.max(4, window.innerWidth - r.right)}px`;
  }, [anchor]);

  useEffect(() => {
    const outside = (e) => { if (!ref.current?.contains(e.target) && !anchor.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  useEffect(() => {
    ref.current?.querySelector(`[data-row="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const pick = (tab) => { onClose(); onSelect(tab); };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); anchor.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(Math.min(at + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(Math.max(at - 1, 0)); }
    else if (e.key === 'Enter' && shown[at]) { e.preventDefault(); pick(shown[at].tab); }
  };

  const muted = darkMode ? 'text-gray-400' : 'text-gray-500';
  return createPortal(
    <div
      ref={ref}
      onKeyDown={onKeyDown}
      className={`fixed z-[1000] w-[300px] border shadow-lg text-[11px] ${
        darkMode ? 'bg-gray-800 border-gray-600 text-gray-200' : 'bg-white border-gray-300 text-gray-800'
      }`}
    >
      <input
        autoFocus
        value={query}
        onChange={(e) => { setQuery(e.target.value); setCursor(0); }}
        placeholder="Filter tabs…"
        className={`h-7 w-full px-2 border-b outline-none ${
          darkMode ? 'bg-gray-900 border-gray-600 text-white' : 'bg-white border-gray-200 focus:border-[#0B3B2E]'
        }`}
      />
      <ul role="listbox" className="max-h-[320px] overflow-y-auto py-1">
        {shown.map(({ tab, label }, i) => {
          const isActive = tab.id === activeId;
          return (
            <li
              key={tab.id}
              data-row={i}
              role="option"
              aria-selected={isActive}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(tab)}
              onMouseMove={() => { if (i !== at) setCursor(i); }}
              className={`flex items-center gap-1.5 px-2 py-1 cursor-pointer ${
                i === at ? (darkMode ? 'bg-gray-700' : 'bg-[#0B3B2E]/10') : ''
              }`}
            >
              <span className={`h-3 w-0.5 flex-shrink-0 ${isActive ? 'bg-[#E85C0D]' : 'bg-transparent'}`} />
              {tab.pinned && <FaThumbtack className={`h-2.5 w-2.5 flex-shrink-0 ${muted}`} title="Pinned" />}
              <span className={`flex-1 truncate uppercase ${isActive ? 'font-semibold' : ''}`}>{label}</span>
              {dirtyPaths?.has(tab.route) && <span className="text-[#E85C0D]" title="Unsaved changes">●</span>}
              {tab.closable && !tab.pinned && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onCloseTab(tab); }}
                  className={`p-0.5 ${muted} hover:bg-red-600 hover:text-white`}
                  title="Close tab"
                >
                  <FaTimes className="h-2 w-2" />
                </button>
              )}
            </li>
          );
        })}
        {!shown.length && <li className={`px-2 py-2 ${muted}`}>No matching tabs</li>}
      </ul>
      <div className={`border-t px-2 py-1.5 ${darkMode ? 'border-gray-600' : 'border-gray-200'} ${muted}`}>
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="flex justify-between gap-3 leading-[16px]">
            <span className="font-mono">{keys}</span>
            <span>{what}</span>
          </div>
        ))}
      </div>
    </div>,
    document.body
  );
};

export default TabOverflowMenu;
