// What changed in a user's access, for the audit log: per company, which modules and rights were
// given or taken away, plus the account-wide flags (company admin, setup access, active). Compares the
// stored values (explicit allow / deny / not set), so the trail shows exactly what an admin changed.

const FLAG_LABELS = {
  adminAccess: 'Company admin',
  setupAccess: 'Setup access',
  companySetupAccess: 'Company setup access',
  isActive: 'Active',
};
const MAX_CHANGES = 300;

const idOf = (value) => (value && typeof value === 'object' && value._id ? String(value._id) : value ? String(value) : '');
const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc || {});
const humanize = (key = '') => {
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
};
const rightState = (value) => (value === true ? 'allowed' : value === false ? 'denied' : 'not set');
const levelState = (value) => (value === undefined || value === null || value === '' ? 'not set' : String(value));

const assignmentsOf = (user) => {
  const map = new Map();
  for (const a of Array.isArray(user.companyAssignments) ? user.companyAssignments : []) {
    const company = idOf(a?.company);
    if (company) map.set(company, plain(a));
  }
  return map;
};

const diffAssignment = (company, before = {}, after = {}, push) => {
  const modules = new Set([...Object.keys(before.moduleAccess || {}), ...Object.keys(after.moduleAccess || {})]);
  for (const key of modules) {
    const from = levelState(before.moduleAccess?.[key]);
    const to = levelState(after.moduleAccess?.[key]);
    if (from !== to) push({ company, kind: 'module', item: humanize(key), from, to });
  }
  const resources = new Set([...Object.keys(before.permissions || {}), ...Object.keys(after.permissions || {})]);
  for (const resource of resources) {
    const b = before.permissions?.[resource];
    const a = after.permissions?.[resource];
    const actions = new Set([
      ...(b && typeof b === 'object' ? Object.keys(b) : []),
      ...(a && typeof a === 'object' ? Object.keys(a) : []),
    ]);
    for (const action of actions) {
      const from = rightState(b?.[action]);
      const to = rightState(a?.[action]);
      if (from !== to) push({ company, kind: 'right', item: `${humanize(resource)}: ${action}`, from, to });
    }
  }
  if (idOf(before.carwashBranch) !== idOf(after.carwashBranch)) {
    push({ company, kind: 'scope', item: 'Car wash branch', from: idOf(before.carwashBranch) || 'all', to: idOf(after.carwashBranch) || 'all' });
  }
  const propsBefore = (before.properties || []).map(idOf).sort().join(',');
  const propsAfter = (after.properties || []).map(idOf).sort().join(',');
  if (propsBefore !== propsAfter) {
    const describe = (list) => (list.length ? `${list.length} selected` : 'all');
    push({ company, kind: 'scope', item: 'Property access', from: describe(before.properties || []), to: describe(after.properties || []) });
  }
};

/**
 * @returns {{ changes: Array<{company, kind, item, from, to}>, summary: string }}
 * `companyNames` (optional Map id → name) only makes the summary readable.
 */
export const describeAccessChanges = (beforeDoc, afterDoc, companyNames = new Map()) => {
  const before = plain(beforeDoc);
  const after = plain(afterDoc);
  const changes = [];
  const push = (change) => { if (changes.length < MAX_CHANGES) changes.push(change); };

  for (const [flag, label] of Object.entries(FLAG_LABELS)) {
    const from = flag === 'isActive' ? before[flag] !== false : Boolean(before[flag]);
    const to = flag === 'isActive' ? after[flag] !== false : Boolean(after[flag]);
    if (from !== to) push({ company: null, kind: 'flag', item: label, from: from ? 'yes' : 'no', to: to ? 'yes' : 'no' });
  }

  const b = assignmentsOf(before);
  const a = assignmentsOf(after);
  for (const company of new Set([...b.keys(), ...a.keys()])) {
    if (!b.has(company)) push({ company, kind: 'company', item: 'Company access', from: 'none', to: 'granted' });
    else if (!a.has(company)) push({ company, kind: 'company', item: 'Company access', from: 'granted', to: 'none' });
    diffAssignment(company, b.get(company) || {}, a.get(company) || {}, push);
  }

  const phrase = (c) => {
    const where = c.company && a.size + b.size > 2 ? ` (${companyNames.get(c.company) || 'company'})` : '';
    if (c.kind === 'right' && c.to === 'allowed') return `gave ${c.item}${where}`;
    if (c.kind === 'right' && c.from === 'allowed') return `removed ${c.item}${where}`;
    return `${c.item}${where}: ${c.from} → ${c.to}`;
  };
  const shown = changes.slice(0, 6).map(phrase);
  const more = changes.length > shown.length ? `, and ${changes.length - shown.length} more` : '';
  return { changes, summary: shown.length ? `${shown.join('; ')}${more}` : '' };
};

/** Company ids mentioned by a list of changes (to look their names up once). */
export const changedCompanyIds = (changes = []) => [...new Set(changes.map((c) => c.company).filter(Boolean))];
