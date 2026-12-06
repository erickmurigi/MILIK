import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const focusItem = (menu, step) => {
  const items = [...menu.querySelectorAll('button:not(:disabled)')];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  items[(i + step + items.length) % items.length].focus();
};

/** Context menu at (x, y): items are { label, hint?, onSelect, disabled? } or 'separator'. */
const TabContextMenu = ({ x, y, items, onClose, darkMode }) => {
  const ref = useRef(null);
  const openerRef = useRef(null);

  useLayoutEffect(() => {
    const menu = ref.current;
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
    menu.style.visibility = 'visible';
    openerRef.current = document.activeElement;
    focusItem(menu, 1);
  }, [x, y]);

  useEffect(() => {
    const outside = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const close = () => onClose();
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [onClose]);

  const closeAndRefocus = () => { onClose(); openerRef.current?.focus?.(); };
  const onKeyDown = (e) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeAndRefocus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(ref.current, 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(ref.current, -1); }
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{ visibility: 'hidden' }}
      className={`fixed z-[1000] min-w-[200px] py-1 border shadow-lg text-[11px] ${
        darkMode ? 'bg-gray-800 border-gray-600 text-gray-200' : 'bg-white border-gray-300 text-gray-800'
      }`}
    >
      {items.map((item, i) => (item === 'separator' ? (
        <div key={i} className={`my-1 border-t ${darkMode ? 'border-gray-600' : 'border-gray-200'}`} />
      ) : (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => { closeAndRefocus(); item.onSelect(); }}
          className={`flex w-full items-center justify-between gap-4 px-3 py-1 text-left outline-none disabled:opacity-40 disabled:cursor-default ${
            darkMode ? 'enabled:hover:bg-gray-700 focus-visible:bg-gray-700' : 'enabled:hover:bg-[#0B3B2E] enabled:hover:text-white focus-visible:bg-[#0B3B2E] focus-visible:text-white'
          }`}
        >
          <span>{item.label}</span>
          {item.hint && <span className="opacity-60">{item.hint}</span>}
        </button>
      )))}
    </div>,
    document.body
  );
};

export default TabContextMenu;
