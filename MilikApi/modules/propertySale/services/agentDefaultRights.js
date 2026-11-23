// Rights every sales-agent login gets by default: creating projects and adding units to them (generate, add
// existing listings, add a single unit). Granted on server start and whenever a login is linked to an agent, so nobody has to tick
// them by hand. Only a right that was never set is granted — one a manager deliberately unticked (stored as
// false) is left alone. The agent picks the new rights up on their next login (permissions ride in the token).
import mongoose from "mongoose";
import User from "../../../models/User.js";
import SaleAgent from "../models/SaleAgent.js";
import { PROJECT_UNITS_RESOURCE } from "../middleware/agentScope.js";

export const DEFAULT_AGENT_RIGHTS = [
  [PROJECT_UNITS_RESOURCE, "generate"],
  [PROJECT_UNITS_RESOURCE, "assign"],
  [PROJECT_UNITS_RESOURCE, "add"],
  [PROJECT_UNITS_RESOURCE, "createProject"],
];

const isSet = (perms, resource, action) =>
  perms?.[resource]?.[action] !== undefined || perms?.[`${resource}.${action}`] !== undefined;

// The $set paths that grant the missing default rights on one user for one company
const pathsFor = (user, business) => {
  const set = {};
  const assignments = Array.isArray(user.companyAssignments) ? user.companyAssignments : [];
  const idx = assignments.findIndex((a) => String(a?.company) === String(business));
  // Same lookup as getScopedPermissions: the company's assignment when it has one, else the user-level map
  const useAssignment = idx >= 0 && assignments[idx]?.permissions && typeof assignments[idx].permissions === "object";
  const perms = useAssignment ? assignments[idx].permissions : user.permissions || {};
  const base = useAssignment ? `companyAssignments.${idx}.permissions` : "permissions";
  for (const [resource, action] of DEFAULT_AGENT_RIGHTS) {
    if (!isSet(perms, resource, action)) set[`${base}.${resource}.${action}`] = true;
  }
  return set;
};

/**
 * Grants the default rights to agent-linked logins. With no arguments: every linked agent in every company
 * (server start). With { business, userId }: just that login (an agent was linked). Returns how many users changed.
 */
export const grantDefaultAgentRights = async ({ business = null, userId = null } = {}) => {
  const filter = { userId: userId ? new mongoose.Types.ObjectId(String(userId)) : { $ne: null } };
  if (business) filter.business = business;
  const agents = await SaleAgent.find(filter).select("business userId").lean();
  if (!agents.length) return 0;

  const users = await User.find({ _id: { $in: [...new Set(agents.map((a) => String(a.userId)))] } })
    .select("permissions companyAssignments").lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));

  // One user can be an agent in several companies — collect every path before writing
  const setsByUser = new Map();
  for (const agent of agents) {
    const user = byId.get(String(agent.userId));
    if (!user) continue;
    const set = pathsFor(user, agent.business);
    if (Object.keys(set).length) setsByUser.set(String(user._id), { ...(setsByUser.get(String(user._id)) || {}), ...set });
  }
  if (!setsByUser.size) return 0;
  await User.bulkWrite([...setsByUser].map(([id, $set]) => ({ updateOne: { filter: { _id: id }, update: { $set } } })));
  return setsByUser.size;
};
