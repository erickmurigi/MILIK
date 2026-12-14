import { describe, it, expect } from "vitest";
import { redactSecrets, REDACTED } from "./redactSecrets.js";

describe("redactSecrets", () => {
  it("masks Co-op's connection password and keeps everything else", () => {
    const body = {
      header: { connectionID: "MLK-1", connectionPassword: "s3cret", messageID: "CB1" },
      request: { TotalAmount: 1, AccountName: "AGNES WAIRIMU", DocumentReferenceNumber: "TT0005", PaymentCode: null },
    };
    const out = redactSecrets(body);
    expect(out.header.connectionPassword).toBe(REDACTED);
    expect(out.header.connectionID).toBe("MLK-1");
    expect(out.request).toEqual(body.request);
    expect(body.header.connectionPassword).toBe("s3cret"); // input untouched
  });

  it("masks nested tokens/keys and leaves PaymentReferenceCode-like fields alone", () => {
    const out = redactSecrets({ a: [{ access_token: "x", apiKey: "y" }], PaymentReferenceCode: "1.0", Signature: "z" });
    expect(out.a[0]).toEqual({ access_token: REDACTED, apiKey: REDACTED });
    expect(out.PaymentReferenceCode).toBe("1.0");
    expect(out.Signature).toBe(REDACTED);
  });
});
