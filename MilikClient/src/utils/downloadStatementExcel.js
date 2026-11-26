// Downloads a landlord statement as an Excel workbook (GET /statements/:id/excel) — used by the live
// Statements page and by Processed Statements (which pass the processed record's source statement).
import { adminRequests } from "./requestMethods";

// prefer the UTF-8 name (filename*=UTF-8''…), then the plain one, then the caller's fallback
export const filenameFrom = (disposition = "", fallback) => {
  const text = String(disposition);
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(text);
  if (utf8) {
    try { return decodeURIComponent(utf8[1].trim()); } catch { /* malformed: use the plain name */ }
  }
  const plain = /filename="?([^";]+)"?/i.exec(text);
  return plain?.[1] || fallback;
};

export const downloadStatementExcel = async (statementId, fallbackName = "Statement.xlsx") => {
  const res = await adminRequests.get(`/statements/${statementId}/excel`, { responseType: "blob", timeout: 90000 });
  const url = window.URL.createObjectURL(
    new Blob([res.data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filenameFrom(res.headers?.["content-disposition"], fallbackName);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
};

// An error response arrives as a Blob (responseType "blob"): read its JSON message out.
export const excelErrorMessage = async (error, fallback = "Failed to export statement to Excel") => {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      return parsed?.message || fallback;
    } catch {
      return fallback;
    }
  }
  return data?.message || fallback;
};
