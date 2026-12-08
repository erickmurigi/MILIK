// Editing a unit with an empty "Unit code" box used to save unitCode "" — and since every "" in a
// property counts as the same code under the unique index, the next such edit failed with a
// misleading "A unit with this number already exists for this property".
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestProperty, createTestUnit, createTestUser } from "../../test/factories.js";
import Unit from "../../models/Unit.js";
import { updateUnit } from "./units.js";

describe("updateUnit with a blank unit code", () => {
  it("saves without a duplicate error and gives the unit a real code", async () => {
    const company = await createTestCompany();
    const { property } = await createTestProperty({ company });
    const user = await createTestUser({ company });
    const { unit: first } = await createTestUnit({ property, company, unitNumber: "B0" });
    const { unit: second } = await createTestUnit({ property, company, unitNumber: "B1" });
    // an older unit already carrying the bad "" value
    await Unit.collection.updateOne({ _id: first._id }, { $set: { unitCode: "" } });

    const { statusCode } = await callController(updateUnit, {
      user,
      params: { id: String(second._id) },
      body: { unitNumber: "B1", unitCode: "", rent: 16000, deposit: 16000, status: "vacant" },
    });
    expect(statusCode).toBe(200);
    const saved = await Unit.findById(second._id).lean();
    expect(saved.unitCode).toBeTruthy();

    // the older unit edits fine too, and keeps a code of its own
    const again = await callController(updateUnit, {
      user,
      params: { id: String(first._id) },
      body: { unitNumber: "B0", unitCode: "", rent: 15000, status: "vacant" },
    });
    expect(again.statusCode).toBe(200);
    const firstSaved = await Unit.findById(first._id).lean();
    expect(firstSaved.unitCode).toBeTruthy();
    expect(firstSaved.unitCode).not.toBe(saved.unitCode);
  });

  it("keeps an existing code when the box is left empty", async () => {
    const company = await createTestCompany();
    const { property } = await createTestProperty({ company });
    const user = await createTestUser({ company });
    const { unit } = await createTestUnit({ property, company, unitNumber: "C1", unitCode: "U019" });
    const { statusCode } = await callController(updateUnit, {
      user,
      params: { id: String(unit._id) },
      body: { unitNumber: "C1", unitCode: "", status: "vacant" },
    });
    expect(statusCode).toBe(200);
    expect((await Unit.findById(unit._id).lean()).unitCode).toBe("U019");
  });
});
