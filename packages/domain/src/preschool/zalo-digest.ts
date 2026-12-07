import { ZALO_MESSAGE_LIMIT } from "../timetable/digest.js";

export interface PreschoolDigestItem {
  kind: "event" | "plan";
  title: string;
  startTime: string | null;
  endTime: string | null;
  label: string;
  location: string | null;
}

export interface PreschoolDailyDigestInput {
  date: string;
  dayLabel: string;
  items: PreschoolDigestItem[];
}

const formatDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

function renderItem(item: PreschoolDigestItem): string {
  const icon = item.kind === "plan" ? "📘" : "🎈";
  const time = item.startTime ? `${item.startTime}${item.endTime ? `–${item.endTime}` : ""}` : "Cả ngày";
  const detail = [item.label, item.location?.trim() || null].filter((part): part is string => Boolean(part)).join(" · ");
  return `${icon} ${time} · ${item.title}${detail ? `\n${detail}` : ""}`;
}

export function buildPreschoolDailyDigest(input: PreschoolDailyDigestInput): string | null {
  if (input.items.length === 0) return null;
  const ordered = [...input.items].sort((a, b) => (a.startTime ?? "99:99").localeCompare(b.startTime ?? "99:99") || a.title.localeCompare(b.title, "vi"));
  const eventCount = ordered.filter((item) => item.kind === "event").length;
  const planCount = ordered.length - eventCount;
  const header = `🌈 Lịch Mầm non hôm nay — ${input.dayLabel}, ${formatDate(input.date)}`;
  const total = `Tổng: ${eventCount} sự kiện · ${planCount} giáo án`;
  const blocks = ordered.map(renderItem);
  const assemble = (shown: number) => `${[header, ...blocks.slice(0, shown), ...(shown < blocks.length ? [`… và ${blocks.length - shown} mục nữa.`] : [])].join("\n\n")}\n---------\n${total}`;
  let shown = blocks.length;
  let text = assemble(shown);
  while (text.length > ZALO_MESSAGE_LIMIT && shown > 0) text = assemble(--shown);
  return text.length <= ZALO_MESSAGE_LIMIT ? text : text.slice(0, ZALO_MESSAGE_LIMIT);
}
