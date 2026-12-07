import { z } from "zod";
import { dateSchema } from "./plans.js";
import { ageGroupSchema, type AgeGroup } from "./workspace.js";

export const EVENT_TYPES = [
  { value: "teaching", label: "Dạy học" },
  { value: "activity", label: "Hoạt động" },
  { value: "meeting", label: "Họp / trao đổi" },
  { value: "birthday", label: "Sinh nhật" },
  { value: "field_trip", label: "Tham quan" },
  { value: "custom", label: "Khác" },
] as const;

export const EVENT_COLORS = [
  { value: "mint", label: "Xanh lá" },
  { value: "blue", label: "Xanh dương" },
  { value: "rose", label: "Hồng" },
  { value: "amber", label: "Vàng" },
  { value: "lavender", label: "Tím" },
] as const;

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
export const calendarEventInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  ageGroup: ageGroupSchema,
  type: z.enum(["teaching", "activity", "meeting", "birthday", "field_trip", "custom"]),
  eventDate: dateSchema,
  startTime: timeSchema,
  endTime: timeSchema,
  location: z.string().trim().max(200),
  notes: z.string().trim().max(2000),
  color: z.enum(["mint", "blue", "rose", "amber", "lavender"]),
}).strict().refine((event) => !event.endTime || Boolean(event.startTime), {
  message: "Chọn giờ bắt đầu trước giờ kết thúc.", path: ["startTime"],
}).refine((event) => !event.endTime || !event.startTime || event.endTime > event.startTime, {
  message: "Giờ kết thúc phải sau giờ bắt đầu.", path: ["endTime"],
});

export type CalendarEventInput = z.infer<typeof calendarEventInputSchema>;
export type PreschoolCalendarEvent = CalendarEventInput & {
  id: string;
  revision: number;
  updatedAt: string;
};

export function eventTypeLabel(type: CalendarEventInput["type"]) {
  return EVENT_TYPES.find((item) => item.value === type)?.label ?? "Sự kiện";
}

export function emptyCalendarEvent(ageGroup: AgeGroup, eventDate: string, startTime: string | null = null): CalendarEventInput {
  return { title: "", ageGroup, type: "activity", eventDate, startTime, endTime: null, location: "", notes: "", color: "mint" };
}
