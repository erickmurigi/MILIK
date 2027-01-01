// Serial / IMEI helpers shared by the serial box, the receipt and the serial pages (same rules as the server,
// MilikApi/modules/inventory/services/stockSerials.js).

/** 15 digits whose last one is the Luhn check digit (every real IMEI). */
export const isImei = (code) => {
  const s = String(code || "");
  if (!/^\d{15}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let d = s.charCodeAt(i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};

/** "A/B" (a new dual-SIM phone: IMEI 1 / IMEI 2) → ["A", "B"]; a plain serial → [it]. */
export const pairParts = (entry) => String(entry || "").split("/");

/** How a unit shows: "IMEI1 · IMEI2" for a dual-SIM phone. */
export const unitLabel = (entry) => pairParts(entry).join(" · ");

/** A product's unit number, for labels. */
export const SERIAL_KIND_OPTIONS = [
  { value: "serial", label: "Serial number" },
  { value: "imei", label: "IMEI (single SIM)" },
  { value: "dual_imei", label: "Two IMEIs (dual SIM)" },
];
