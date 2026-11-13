import { describe, it, expect } from "vitest";
import { normalizePhoneForStorage, resolvePhone, toKenyanMobile } from "./phone.js";

describe("shared phone rule", () => {
  it("restores the 0 Excel drops and converts 254 / +254", () => {
    for (const typed of ["712345678", "0712345678", "0712 345 678", "254712345678", "+254 712 345 678", "0712-345-678", 712345678]) {
      expect(toKenyanMobile(typed)).toBe("0712345678");
    }
    expect(toKenyanMobile("110345678")).toBe("0110345678"); // 01x numbers too
    expect(toKenyanMobile("12345")).toBeNull();
  });

  it("treats placeholders as no number and rejects junk with a clear message", () => {
    expect(resolvePhone("-")).toEqual({ value: "" });
    expect(resolvePhone("  ")).toEqual({ value: "" });
    expect(resolvePhone("N/A")).toEqual({ value: "" });
    expect(resolvePhone("0712 345 678 / 0722 000 000").error).toMatch(/one valid mobile number/);
    expect(resolvePhone("+44 7700 900123").error).toMatch(/0712 345 678, or -/); // Kenyan-only by default
  });

  it("accepts international numbers only when asked", () => {
    expect(resolvePhone("+44 7700 900123", { allowInternational: true })).toEqual({ value: "+447700900123" });
    expect(resolvePhone("0044 7700 900123", { allowInternational: true })).toEqual({ value: "+447700900123" });
    expect(resolvePhone("712345678", { allowInternational: true })).toEqual({ value: "0712345678" });
    expect(resolvePhone("+1 23", { allowInternational: true }).error).toMatch(/\+44/);
  });

  it("the storage setter normalises what it can and never rejects", () => {
    expect(normalizePhoneForStorage("712345678")).toBe("0712345678");
    expect(normalizePhoneForStorage("+1 (415) 555-0100")).toBe("+14155550100");
    expect(normalizePhoneForStorage("-")).toBe("");
    expect(normalizePhoneForStorage("020 222 2222")).toBe("020 222 2222"); // landline kept as typed
  });
});
