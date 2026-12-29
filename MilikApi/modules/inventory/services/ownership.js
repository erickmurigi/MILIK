import mongoose from "mongoose";
import InvLocation from "../models/InvLocation.js";
import InvProduct from "../models/InvProduct.js";
import { createError } from "../../../utils/error.js";

// Every location / product id a request names must belong to the active company — an id copied from
// another company must never land in this company's stock records.
export const assertOwnedRefs = async (business, { locations = [], products = [] } = {}) => {
  const locIds = [...new Set(locations.filter(Boolean).map(String))];
  const prodIds = [...new Set(products.filter(Boolean).map(String))];
  for (const id of [...locIds, ...prodIds]) {
    if (!mongoose.Types.ObjectId.isValid(id)) throw createError(400, "Invalid id");
  }
  const [locCount, prodCount] = await Promise.all([
    locIds.length ? InvLocation.countDocuments({ _id: { $in: locIds }, business }) : 0,
    prodIds.length ? InvProduct.countDocuments({ _id: { $in: prodIds }, business }) : 0,
  ]);
  if (locCount !== locIds.length) throw createError(404, "Location not found");
  if (prodCount !== prodIds.length) throw createError(404, "Product not found");
};
