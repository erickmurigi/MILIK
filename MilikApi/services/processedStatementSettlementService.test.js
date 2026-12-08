import { describe, it, expect } from "vitest";
import ProcessedStatement from "../models/ProcessedStatement.js";
import { toStatementPaymentMethod } from "./processedStatementSettlementService.js";

describe("toStatementPaymentMethod", () => {
  it("turns a voucher's mobile_money back into the statement's mpesa", () => {
    expect(toStatementPaymentMethod("mobile_money")).toBe("mpesa");
  });
  it("keeps methods both sides share and drops ones the statement can't hold", () => {
    expect(toStatementPaymentMethod("bank_transfer")).toBe("bank_transfer");
    expect(toStatementPaymentMethod("cheque")).toBe("cheque");
    expect(toStatementPaymentMethod("other")).toBe(null);
    expect(toStatementPaymentMethod(undefined)).toBe(null);
  });
  it("always gives a value the statement schema accepts", () => {
    const allowed = ProcessedStatement.schema.path("paymentMethod").enumValues;
    for (const m of ["mobile_money", "mpesa", "bank_transfer", "cash", "cheque", "other", "card", "", null]) {
      const v = toStatementPaymentMethod(m);
      expect(v === null || allowed.includes(v)).toBe(true);
    }
  });
});
