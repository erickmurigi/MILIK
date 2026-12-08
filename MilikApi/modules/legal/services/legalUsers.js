import mongoose from "mongoose";
import User from "../../../models/User.js";
import { createError } from "../../../utils/error.js";

export const userDisplayName = (u) => [u?.otherNames, u?.surname].filter(Boolean).join(" ").trim() || u?.email || "";

// Throws unless every id is a user who works in this company. Returns the de-duplicated id list.
export const assertCompanyUsers = async (business, ids = [], label = "User") => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return [];
  if (unique.some((id) => !mongoose.Types.ObjectId.isValid(id))) throw createError(400, `${label} is not a valid user`);
  const count = await User.countDocuments({
    _id: { $in: unique },
    $or: [{ company: business }, { "companyAssignments.company": business }],
  });
  if (count !== unique.length) throw createError(400, `${label} must be someone in this company`);
  return unique;
};
