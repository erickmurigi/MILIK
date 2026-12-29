// Toolbar "Actions" bulk menu shared by the Inventory list pages (selection lives in useInvSelection.js).
import React, { useCallback, useRef, useState } from "react";
import { FaChevronDown } from "react-icons/fa";
import ListToolbar from "../../components/common/ListToolbar";

/** Toolbar "Actions" button + menu. items: [{ label, icon, onClick, danger }] */
export function BulkActions({ items, disabled }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <ListToolbar.Button ref={ref} onClick={() => setOpen((o) => !o)} icon={FaChevronDown} variant="outline" disabled={disabled}>Actions</ListToolbar.Button>
      <ListToolbar.Menu open={open} onClose={close} anchorRef={ref}>
        {items.map((it) => (
          <ListToolbar.MenuItem key={it.label} icon={it.icon} className={it.danger ? "text-red-700" : ""} onClick={() => { setOpen(false); it.onClick(); }}>
            {it.label}
          </ListToolbar.MenuItem>
        ))}
      </ListToolbar.Menu>
    </>
  );
}
