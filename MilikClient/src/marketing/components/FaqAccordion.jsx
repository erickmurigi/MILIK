import React from "react";
import { FaChevronDown } from "react-icons/fa";

/** Shared single-open-at-a-time FAQ accordion used on every marketing page. */
export default function FaqAccordion({ items, defaultOpenIndex = 0 }) {
  const [openIndex, setOpenIndex] = React.useState(defaultOpenIndex);

  return (
    <div className="divide-y divide-slate-200 border border-slate-200 bg-white">
      {items.map((faq, index) => {
        const isOpen = openIndex === index;
        return (
          <div key={faq.question}>
            <button
              type="button"
              className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
              onClick={() => setOpenIndex(isOpen ? null : index)}
              aria-expanded={isOpen}
            >
              <span className="text-sm font-bold text-slate-900">{faq.question}</span>
              <FaChevronDown className={`flex-shrink-0 text-xs text-[#0B3B2E] transition-transform ${isOpen ? "rotate-180" : ""}`} />
            </button>
            {isOpen && <div className="border-t border-slate-100 px-5 pb-4 text-sm leading-6 text-slate-600">{faq.answer}</div>}
          </div>
        );
      })}
    </div>
  );
}
