import type { AdminKpi, AdminRange } from "./mock-data.js";

const ADMIN_REPORT_RANGE_LABELS: Record<AdminRange, string> = {
  today: "Hôm nay · GMT+7",
  "7d": "7 ngày qua",
  "30d": "30 ngày qua",
  quarter: "Quý này",
};

const csvCell = (value: string | number) => {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Builds a report from the KPI snapshot supplied by the server. */
export function buildAdminReportCsv(range: AdminRange, kpis: readonly AdminKpi[]): string {
  const rows: Array<Array<string | number>> = [
    ["Khoảng thời gian", ADMIN_REPORT_RANGE_LABELS[range]],
    [],
    ["Chỉ số", "Giá trị", "So sánh"],
    ...kpis.map((kpi) => [kpi.label, kpi.value, kpi.comparison]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}
