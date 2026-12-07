export const DEMO_SEED_MARKER: string;
export const DEMO_EMAIL: string;
export const ACTIVE_CLASS_ID: string;
export const ARCHIVED_CLASS_ID: string;
export const NURSERY_CLASS_ID: string;
export const YOUNG_CLASS_ID: string;
export const LEAF_CLASS_ID: string;

type DemoClass = { id: string; status: string; notes?: string };
type DemoChild = { id: string; classId: string; status: string };
type DemoAttendance = { id: string; status: string };
type DemoPlan = { id: string; ageGroup: string; kind: string; archived: boolean; content: { steps: unknown[] } };
type DemoEvent = { id: string; type: string };

export function buildPreschoolDemoSeed(today: string): {
  activeClassId: string;
  classes: DemoClass[];
  children: DemoChild[];
  attendance: DemoAttendance[];
  plans: DemoPlan[];
  events: DemoEvent[];
};
