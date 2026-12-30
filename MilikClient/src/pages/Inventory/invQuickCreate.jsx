// "+ Add new …" for the Inventory dropdowns: which normal form each kind opens and which lists to
// refresh after it saves (components/common/QuickCreate.jsx does the rest).
//   const quick = useInvQuickCreate();
//   <AppSelect … onCreate={() => quick.open("supplier", { onCreated: (s) => pick(s._id) })} createLabel="Add new supplier" />
//   {quick.element}
// Forms load lazily (and the product form can itself open a supplier / category / unit).
import React, { lazy } from "react";
import { toast } from "react-toastify";
import { useQuickCreate } from "../../components/common/QuickCreate";
import { inventoryApi } from "../../services/inventoryApi";
import { apiError } from "./invHelpers";

const InvSupplierForm = lazy(() => import("./InvSupplierForm"));
const InvProductForm = lazy(() => import("./InvProductForm"));
const CategoryModal = lazy(() => import("./InvCategories").then((m) => ({ default: m.CategoryModal })));
const UnitModal = lazy(() => import("./InvUnitsOfMeasure").then((m) => ({ default: m.UnitModal })));
const LocationModal = lazy(() => import("./InvLocations").then((m) => ({ default: m.LocationModal })));
const CostTypeModal = lazy(() => import("./InvCostTypes").then((m) => ({ default: m.CostTypeModal })));

// small setup forms bring their own Modal and an onSave(body) → ok
const saveWith = (create, okText, failText, onSaved) => async (body) => {
  try {
    const rec = await create(body);
    toast.success(okText);
    await onSaved(rec);
    return true;
  } catch (err) {
    toast.error(apiError(err, failText));
    return false;
  }
};

const INV_KINDS = {
  supplier: {
    title: "New supplier",
    page: true,
    invalidate: [["inv-suppliers-ref"], ["inv-suppliers"]],
    render: (p) => <InvSupplierForm embedded={p} />,
  },
  product: {
    title: "New product",
    page: true,
    invalidate: [["inv-products-ref"], ["inv-stock-at"]],
    render: (p) => <InvProductForm embedded={p} />,
  },
  category: {
    title: "New category",
    invalidate: [["inv-categories-ref"], ["inv-categories"]],
    render: ({ onSaved, onCancel }) => (
      <CategoryModal onClose={onCancel}
        onSave={saveWith(inventoryApi.createCategory, "Category created", "Could not save the category", onSaved)} />
    ),
  },
  unit: {
    title: "New unit",
    invalidate: [["inv-units"]],
    render: ({ onSaved, onCancel }) => (
      <UnitModal onClose={onCancel}
        onSave={saveWith(inventoryApi.createUnit, "Unit created", "Could not save the unit", onSaved)} />
    ),
  },
  costType: {
    title: "New extra cost type",
    invalidate: [["inv-cost-types"]],
    render: ({ onSaved, onCancel }) => (
      <CostTypeModal onClose={onCancel}
        onSave={saveWith(inventoryApi.createCostType, "Cost type created", "Could not save the cost type", onSaved)} />
    ),
  },
  location: {
    title: "New location",
    invalidate: [["inv-locations-ref"], ["inv-locations"]],
    render: ({ onSaved, onCancel }) => (
      <LocationModal onClose={onCancel}
        onSave={saveWith(inventoryApi.createLocation, "Location created", "Could not save the location", onSaved)} />
    ),
  },
  // a selling branch (a till's location): same form without the warehouse type
  branch: {
    title: "New branch",
    invalidate: [["inv-locations-ref"], ["inv-locations"]],
    render: ({ onSaved, onCancel }) => (
      <LocationModal sellingOnly onClose={onCancel}
        onSave={saveWith(inventoryApi.createLocation, "Branch created", "Could not save the branch", onSaved)} />
    ),
  },
};

export const useInvQuickCreate = () => useQuickCreate(INV_KINDS);
