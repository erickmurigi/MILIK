// Ledger Activity must show the number people know for every kind of document, so every lookup has to name a real
// model and field: a typo would quietly show a dash.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { addDocumentNumbers } from "./ledgerReferences.js";
import { glob } from "node:fs/promises";

describe("ledger document numbers", () => {
  it("looks up only fields that exist, and falls back to the number on the entry", async () => {
    for await (const file of glob(["models/*.js", "modules/*/models/*.js"])) if (!file.endsWith(".test.js")) await import(`../${file.replaceAll("\\", "/")}`);
    const source = readFileSync("services/ledgerReferences.js", "utf8");
    const lookups = [...source.matchAll(/^ {2}(\w+): \["(\w+)", "([\w.]+)"\]/gm)];
    expect(lookups.length).toBeGreaterThan(20);
    const wrong = lookups.filter(([, , model, path]) => !mongoose.models[model]?.schema.path(path.split(".")[0])).map(([, type, model, path]) => `${type}: ${model}.${path}`);
    expect(wrong).toEqual([]);
    const id = String(new mongoose.Types.ObjectId());
    const [journal, part] = await addDocumentNumbers([
      { sourceTransactionType: "manual_adjustment", sourceTransactionId: id, metadata: { journalNo: "JV0007" } },
      { sourceTransactionType: "advance", sourceTransactionId: `${id}:2026-11`, metadata: { referenceNo: "ADV3" } },
    ]);
    expect([journal.documentNumber, part.documentNumber]).toEqual(["JV0007", "ADV3"]);
  });
}, 120000);
