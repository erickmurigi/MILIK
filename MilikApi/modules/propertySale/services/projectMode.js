// How a project sells and who takes the buyer's money — the two settings every money posting on the
// project hangs off. Shared by projectsController (validation + lock), paymentsController (default and
// guard on each payment) and the web/mobile forms (via the project payload's own fields).
//
// salesMode
//   own          — the company's own development: buyer money is the company's revenue (4410)
//   agency       — selling for an owner: buyer money is the owner's (2185), commissions come out of it
//   deposit_only — programme/financier deals (Boma Yangu): only a deposit is confirmed, no buyer money
// moneyCollectedBy (own / agency only)
//   company      — buyers pay into the company's bank/M-Pesa
//   advocate     — buyers pay into the project advocate's client (trust) account
//
// Projects saved before these fields existed have them null: the mode is derived from what drove the
// books until now (deposit-only flag, owner present), and the collector stays unset — payments keep
// the old free choice (default "company") until someone saves the project on the new page.

export const SALES_MODES = ["own", "agency", "deposit_only"];
export const MONEY_COLLECTORS = ["company", "advocate"];

export const effectiveSalesMode = (project) => {
  if (!project) return "own";
  if (SALES_MODES.includes(project.salesMode)) return project.salesMode;
  if (project.collectionMode === "deposit_only") return "deposit_only";
  return project.owner ? "agency" : "own";
};

export const effectiveCollector = (project) =>
  project && effectiveSalesMode(project) !== "deposit_only" && MONEY_COLLECTORS.includes(project.moneyCollectedBy)
    ? project.moneyCollectedBy
    : null;

// SalePayment.collectionMethod the project expects (null = no rule: legacy project or standalone listing)
export const expectedCollectionMethod = (project) => {
  const collector = effectiveCollector(project);
  if (!collector) return null;
  return collector === "advocate" ? "advocate_trust" : "direct";
};

// Every rule a project's settings must satisfy together. Returns an error message or null.
export const projectModeProblem = (p) => {
  const mode = effectiveSalesMode(p);
  if ((mode === "agency" || mode === "deposit_only") && !p.owner) {
    return mode === "agency"
      ? "Selling for an owner needs the owner — pick who you're selling for"
      : "A deposit-only project needs an owner — the programme or developer that pays the company's commission";
  }
  if (mode === "own" && p.owner) return "A project the company owns can't have an owner — choose \"Selling for an owner\" instead";
  if (effectiveCollector(p) === "advocate" && !p.assignedAdvocate) return "Pick the advocate who collects the buyers' money";
  return null;
};
