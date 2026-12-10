// Payment allocation across a deal's purchase price + additional charges (Phileo/Sabaki Green Estate
// developer-sale feature). The one thing this must prove above all else: a payment that covers a
// non-price charge (e.g. a Water Deposit) must NEVER count toward sale-price progress — commission
// tiers and the deal's own "price paid" figures are keyed off the purchase_price slice only.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleCommission from "../models/SaleCommission.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { createDeal, getDeal, listDeals } from "./dealsController.js";
import { createPayment, updatePayment, voidPayment } from "./paymentsController.js";
import { addChargeType, updateCommissionReleaseSchedule } from "./settingsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });

  const chargeRes = await call(addChargeType, { body: { code: "water_deposit", name: "Water Deposit", treatment: "deposit_liability" } });
  expect(chargeRes.statusCode).toBe(201);

  const agent = await SaleAgent.create({ business, agentNumber: "AG-ALLOC-1", fullName: "Jane Agent", phone: "0711000333", commissionRate: 2 });
  await call(updateCommissionReleaseSchedule, {
    body: { enabled: true, ownerCommissionTiers: [], brokerCommissionTiers: [{ thresholdPct: 50, releasePct: 100 }] },
  });

  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-ALLOC-${n}`, title: `Plot ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-ALLOC-${n}`, fullName: `Buyer ${n}`, phone: `0700${n}`, email: `balloc${n}@example.com` });
  const dealRes = await call(createDeal, {
    body: {
      listing: String(listing._id), buyer: String(buyer._id), agent: String(agent._id), agreedPrice: 1_000_000,
      additionalCharges: [{ chargeType: "water_deposit", label: "Water Deposit", amount: 50_000 }],
    },
  });
  const deal = dealRes.payload;

  const dealTotals = async () => (await call(getDeal, { params: { id: String(deal._id) } })).payload;
  const brokerCommission = () => SaleCommission.findOne({ business, deal: deal._id }).lean();
  const ledgerFor = (sourceTransactionId) => FinancialLedgerEntry.find({ business, sourceTransactionType: "property_sale_payment", sourceTransactionId }).lean();

  return { business, call, deal, dealTotals, brokerCommission, ledgerFor };
};

describe("payment allocation — purchase price + additional charges", () => {
  it("splits one payment across the price and a charge, posting one balanced leg pair per allocation", async () => {
    const { call, deal, dealTotals, ledgerFor } = await setup();

    const payRes = await call(createPayment, {
      body: {
        deal: String(deal._id), amount: 500_000, paymentType: "installment",
        allocations: [{ chargeType: "purchase_price", amount: 450_000 }, { chargeType: "water_deposit", amount: 50_000 }],
      },
    });
    expect(payRes.statusCode).toBe(201);
    const payment = payRes.payload;

    const entries = await ledgerFor(String(payment._id));
    expect(entries.length).toBe(4); // 2 debit + 2 credit legs
    const priceCredit = entries.find((e) => e.direction === "credit" && e.dimensions?.saleChargeType === "purchase_price");
    const chargeCredit = entries.find((e) => e.direction === "credit" && e.dimensions?.saleChargeType === "water_deposit");
    expect(priceCredit.amount).toBe(450_000);
    expect(chargeCredit.amount).toBe(50_000);
    const priceAcc = await ChartOfAccount.findById(priceCredit.accountId).lean();
    const chargeAcc = await ChartOfAccount.findById(chargeCredit.accountId).lean();
    expect(priceAcc.code).toBe("4410"); // Property Sale Revenue — installment, not "deposit" paymentType
    expect(chargeAcc.code).toBe("2163"); // Other Customer Charges Held (deposit_liability treatment)

    // The critical correctness check: totalPaid/balance (and anything derived from them, like
    // commission tiers) reflect ONLY the purchase_price slice — the water deposit is invisible to them.
    const deal2 = await dealTotals();
    expect(deal2.totalPaid).toBe(450_000);
    expect(deal2.balance).toBe(550_000);
    expect(deal2.chargesPaid.water_deposit).toBe(50_000);

    // The deals LIST endpoint must agree with getDeal's figures exactly — it must NOT fold the water
    // deposit slice into totalPaid/balance just because it sums from a different aggregate.
    const listRes = await call(listDeals, { query: {} });
    const row = listRes.payload.data.find((d) => String(d._id) === String(deal._id));
    expect(row.totalPaid).toBe(450_000);
    expect(row.balance).toBe(550_000);
  });

  it("a split payment advances commission tiers by only its purchase-price portion", async () => {
    const { call, deal, brokerCommission } = await setup();

    // 490,000 of the 1,000,000 price (49%) plus the whole 50,000 water deposit — total 540,000, but the
    // 50% broker tier must NOT have fired yet, because only 49% of the PRICE has actually been paid.
    await call(createPayment, {
      body: {
        deal: String(deal._id), amount: 540_000, paymentType: "installment",
        allocations: [{ chargeType: "purchase_price", amount: 490_000 }, { chargeType: "water_deposit", amount: 50_000 }],
      },
    });
    expect((await brokerCommission()).tierReleases).toEqual([]);

    // One more payment pushes the PRICE itself (not the grand total) past 50% — now it must fire.
    await call(createPayment, { body: { deal: String(deal._id), amount: 20_000, paymentType: "installment" } });
    const bc = await brokerCommission();
    expect(bc.tierReleases.length).toBe(1);
    expect(bc.tierReleases[0]).toMatchObject({ thresholdPct: 50 });
  });

  it("rejects overpaying one charge type while the purchase price still has room", async () => {
    const { call, deal } = await setup();
    await expect(
      call(createPayment, {
        body: {
          deal: String(deal._id), amount: 460_000, paymentType: "installment",
          allocations: [{ chargeType: "purchase_price", amount: 400_000 }, { chargeType: "water_deposit", amount: 60_000 }],
        },
      })
    ).rejects.toThrow(/water deposit/i);
  });

  it("rejects allocations that don't sum to the payment amount", async () => {
    const { call, deal } = await setup();
    await expect(
      call(createPayment, {
        body: {
          deal: String(deal._id), amount: 500_000, paymentType: "installment",
          allocations: [{ chargeType: "purchase_price", amount: 100_000 }, { chargeType: "water_deposit", amount: 50_000 }],
        },
      })
    ).rejects.toThrow(/add up to the payment amount/i);
  });

  it("re-splitting an existing payment reverses and reposts the GL, and voiding reverses every leg", async () => {
    const { call, deal, dealTotals, ledgerFor } = await setup();
    const payRes = await call(createPayment, {
      body: {
        deal: String(deal._id), amount: 500_000, paymentType: "installment",
        allocations: [{ chargeType: "purchase_price", amount: 450_000 }, { chargeType: "water_deposit", amount: 50_000 }],
      },
    });
    const payment = payRes.payload;

    // Re-split the same total differently: now the price gets more, the deposit less.
    await call(updatePayment, {
      params: { id: String(payment._id) },
      body: { allocations: [{ chargeType: "purchase_price", amount: 470_000 }, { chargeType: "water_deposit", amount: 30_000 }] },
    });
    const afterResplit = await dealTotals();
    expect(afterResplit.totalPaid).toBe(470_000);
    expect(afterResplit.chargesPaid.water_deposit).toBe(30_000);
    // "Live" = still represents current reality: excludes both the original legs (now flipped to
    // status "reversed") AND the offsetting REVERSAL entries postReversal creates for them — same
    // combined filter this file's own idempotency guards use everywhere else.
    const liveEntries = (await ledgerFor(String(payment._id))).filter((e) => e.status !== "reversed" && e.category !== "REVERSAL");
    expect(liveEntries.length).toBe(4);

    await call(voidPayment, { params: { id: String(payment._id) } });
    const afterVoid = await dealTotals();
    expect(afterVoid.totalPaid).toBe(0);
    expect(afterVoid.chargesPaid.water_deposit).toBe(0);
    // Every leg that was still live (the re-split's 4) must now be reversed — none left outstanding.
    const liveAfterVoid = (await ledgerFor(String(payment._id))).filter((e) => e.status !== "reversed" && e.category !== "REVERSAL");
    expect(liveAfterVoid.length).toBe(0);
  });
});

describe("overpayment -> unapplied credit (instead of being rejected)", () => {
  // A bare `amount` with NO `allocations` key at all must keep rejecting any overpayment beyond the 1
  // cent rounding tolerance — unchanged, exactly as mobileContract.test.js's "record payment failures
  // the sheet relies on" test already locks in (a bulk/mobile import flow has no way to express
  // "this is a deliberate overpayment," so a mismatched amount there is far more likely a data-entry
  // error than a real advance payment). "Unapplied" credit is only ever reached via an EXPLICIT
  // allocations array — the Property Sales UI builds one once the typed amount exceeds the balance.
  it("a bare overpayment with no allocations key is still rejected, not silently credited", async () => {
    const { call, deal } = await setup(); // agreedPrice 1,000,000
    await expect(
      call(createPayment, { body: { deal: String(deal._id), amount: 1_200_000, paymentType: "installment" } })
    ).rejects.toThrow(/exceeds remaining balance/);
  });

  it("explicit allocations split the price + overflow into 'unapplied' for a deal with no additional charges", async () => {
    const { call, deal, dealTotals, ledgerFor } = await setup(); // agreedPrice 1,000,000

    const payRes = await call(createPayment, {
      body: {
        deal: String(deal._id), amount: 1_200_000, paymentType: "installment",
        allocations: [{ chargeType: "purchase_price", amount: 1_000_000 }, { chargeType: "unapplied", amount: 200_000 }],
      },
    });
    expect(payRes.statusCode).toBe(201);

    const deal2 = await dealTotals();
    expect(deal2.totalPaid).toBe(1_000_000); // purchase-price-only — the credit never counts as sale-price progress
    expect(deal2.balance).toBe(0);
    expect(deal2.unappliedCredit).toBe(200_000);

    const entries = await ledgerFor(String(payRes.payload._id));
    const creditLeg = entries.find((e) => e.direction === "credit" && e.dimensions?.saleChargeType === "unapplied");
    expect(creditLeg.amount).toBe(200_000);
    const creditAcc = await ChartOfAccount.findById(creditLeg.accountId).lean();
    expect(creditAcc.code).toBe("2166");
  });

  it("explicit allocations may include 'unapplied' alongside the price and a real charge type", async () => {
    const { call, deal, dealTotals } = await setup();

    const payRes = await call(createPayment, {
      body: {
        deal: String(deal._id), amount: 1_250_000, paymentType: "installment",
        allocations: [
          { chargeType: "purchase_price", amount: 1_000_000 },
          { chargeType: "water_deposit", amount: 50_000 },
          { chargeType: "unapplied", amount: 200_000 },
        ],
      },
    });
    expect(payRes.statusCode).toBe(201);

    const deal2 = await dealTotals();
    expect(deal2.chargesPaid.water_deposit).toBe(50_000);
    expect(deal2.unappliedCredit).toBe(200_000);
  });

  it("a payment that overpays a single real charge type is still rejected — only the leftover beyond ALL obligations becomes unapplied", async () => {
    const { call, deal } = await setup();
    await expect(
      call(createPayment, {
        body: {
          deal: String(deal._id), amount: 1_070_000, paymentType: "installment",
          allocations: [{ chargeType: "purchase_price", amount: 1_000_000 }, { chargeType: "water_deposit", amount: 70_000 }],
        },
      })
    ).rejects.toThrow(/water deposit/i);
  });
});
