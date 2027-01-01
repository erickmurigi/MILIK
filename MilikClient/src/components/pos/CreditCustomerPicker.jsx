// Credit customer search for the till's checkout (shown when a payment line is Credit). As the cashier
// types a name or phone it lists credit customers already known (GET /inventory/credit-customers/lookup)
// with what each owes, so picking one fills the name + phone exactly and debts never split over typos.
// The matched customer's position shows underneath: owed now, the oldest debt, the limit, and a warning
// when this sale takes them over it (the server then asks for a manager's PIN).
import React, { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import useDebounce from "../../hooks/useDebounce";
import { inventoryApi } from "../../services/inventoryApi";
import { normalizePhone } from "./posPinUtils";

const kes = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function CreditCustomerPicker({ name, phone, creditAmount = 0, onPick }) {
  const digits = String(phone || "").replace(/\D/g, "");
  const term = useDebounce(digits.length >= 3 ? phone.trim() : String(name || "").trim(), 300);
  const { data: found = [], isFetching } = useQuery({
    queryKey: ["pos-credit-lookup", term],
    queryFn: ({ signal }) => inventoryApi.lookupCreditCustomers(term, { signal }),
    enabled: term.length >= 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  const typed = normalizePhone(phone);
  const match = useMemo(() => (typed ? found.find((c) => normalizePhone(c.customerPhone) === typed) : null), [found, typed]);
  const others = match ? [] : found.slice(0, 5);
  const after = match ? Number(match.owes || 0) + Number(creditAmount || 0) : 0;
  const over = match && match.creditLimit !== null && after > match.creditLimit + 0.009;

  return (
    <div className="border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]">
      {match ? (
        <div className={over ? "font-semibold text-red-700" : "text-slate-700"}>
          <span className="font-bold text-slate-900">{match.customerName}</span>
          {" · owes "}{kes(match.owes)}
          {match.oldestDays > 0 && ` · oldest ${match.oldestDays} day${match.oldestDays === 1 ? "" : "s"}`}
          {match.creditLimit !== null && ` · limit ${kes(match.creditLimit)}`}
          {over && <div>This sale takes them to {kes(after)}, over the limit: a manager must approve.</div>}
        </div>
      ) : others.length ? (
        <>
          <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Credit customers</div>
          {others.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => onPick(c.customerName, c.customerPhone)}
              className="flex w-full items-center justify-between gap-2 px-1 py-0.5 text-left hover:bg-white"
            >
              <span className="truncate"><span className="font-semibold text-slate-900">{c.customerName}</span> <span className="text-slate-500">· {c.customerPhone || "no phone"}</span></span>
              <span className={`shrink-0 tabular-nums ${c.overLimit ? "font-bold text-red-700" : "text-slate-700"}`}>{c.owes > 0 ? kes(c.owes) : "Paid up"}</span>
            </button>
          ))}
        </>
      ) : (
        <span className="text-slate-500">
          {isFetching ? "Looking up…" : term.length >= 2 ? "New credit customer: enter their name and phone." : "Type the customer's name or phone to find them."}
        </span>
      )}
    </div>
  );
}
