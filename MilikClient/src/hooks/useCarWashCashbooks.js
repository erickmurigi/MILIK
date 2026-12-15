import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { selectCurrentCompany } from "../redux/selectors";
import { carWashApi } from "../services/carWashApi";

const haystack = (cb) => `${cb?.name || ""} ${cb?.code || ""}`.toLowerCase();

// The cashbook that fits a payment method (M-Pesa → the M-Pesa cashbook, and so on); "" if none does.
export const preferredCashbook = (cashbooks = [], method = "cash") => {
  if (method === "mpesa") return cashbooks.find((cb) => /m-?pesa/.test(haystack(cb)))?._id || "";
  if (method === "bank" || method === "card") return cashbooks.find((cb) => /bank/.test(haystack(cb)))?._id || "";
  return cashbooks.find((cb) => /cash|hand|safe/.test(haystack(cb)))?._id || cashbooks[0]?._id || "";
};

export const cashbookLabel = (cb) => (cb ? `${cb.code || ""} - ${cb.name || ""}` : "-");

// The company's Car Wash cashbooks that can be posted to. One cached request shared by every Car Wash page.
export default function useCarWashCashbooks() {
  const company = useSelector(selectCurrentCompany);
  const { data } = useQuery({
    queryKey: ["cw-posting-cashbooks", company?._id],
    queryFn: async () => {
      const accounts = await carWashApi.listChartOfAccounts({ business: company._id, type: "asset", moduleScope: "carwash", search: "Cashbooks" });
      return (Array.isArray(accounts) ? accounts : []).filter((a) =>
        String(a?.subGroup || "").toLowerCase().includes("cashbook") && a.isPosting !== false);
    },
    enabled: !!company?._id,
    staleTime: 5 * 60_000,
  });
  const cashbooks = useMemo(() => data ?? [], [data]);
  const cashbookOptions = useMemo(() => cashbooks.map((a) => ({ value: a._id, label: cashbookLabel(a) })), [cashbooks]);
  return { cashbooks, cashbookOptions };
}
