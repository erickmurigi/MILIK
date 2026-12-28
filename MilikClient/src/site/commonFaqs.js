// The doubts almost every visitor has before booking a demo, whatever app they came for: cost, moving their
// records in, training and help, data safety, seeing it first. One list, so every page gives the same answer
// in the same words. Pages add these after their own questions with withCommonFaqs (repeats are skipped).
export const COMMON_FAQS = [
  { question: "How is Milik priced?", answer: "A monthly subscription. Property Management is priced by the number of units you manage; the other apps are priced per business. Book a demo and we will quote for your size." },
  { question: "How do I move my existing records into Milik?", answer: "Send us what you have, in any spreadsheet. We load your records and opening balances for you, so you start with your real numbers, not an empty system." },
  { question: "Will you train my team?", answer: "Yes. We train each person on the part of Milik they use, and we stay close while you settle in. After that, help is a WhatsApp message or a phone call away." },
  { question: "Is my data safe?", answer: "Each business's records are kept separate, every user has their own login with only the permissions you give them, and every change is recorded in the audit log." },
  { question: "Can I see it before I decide?", answer: "Yes. Book a free demo and we show you Milik working on a setup like your business, and answer every question. There is no commitment." },
];

const key = (q) => q.question.trim().toLowerCase();

/** A page's own questions first, then the common ones it doesn't already ask. */
export const withCommonFaqs = (own = []) => {
  const asked = new Set(own.map(key));
  return [...own, ...COMMON_FAQS.filter((q) => !asked.has(key(q)))];
};
