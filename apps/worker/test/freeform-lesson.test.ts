import { describe, expect, it } from "vitest";

import {
  buildFreeformContextPack,
  buildFreeformSourceSnapshot,
  materializeFreeformPlan,
  type FreeformLessonInput,
} from "../src/jobs/freeform-lesson.js";

// A schema-valid grounded DRAFT (matches groundedLessonPlanV2DraftSchema). The
// `sourceRefs`/`citations`/`knowledge` overrides let each test exercise the
// freeform stripping: a draft carrying dangling T/V refs (which the GROUNDED
// path rejects because they are not hydrated to citations) must still
// materialize in freeform mode.
function makeDraft(overrides?: {
  sourceRefs?: string[];
  citations?: { ref: string }[];
  knowledge?: string[];
}): unknown {
  const phases = ["khoi_dong", "hinh_thanh", "luyen_tap", "van_dung"] as const;
  return {
    schemaVersion: "lesson-plan-v2",
    metadata: {
      title: "Phép cộng trong phạm vi 10",
      grade: 1,
      subject: "Toán",
      durationMinutes: 40,
    },
    objectives: {
      knowledge: overrides?.knowledge ?? ["Nêu được cách cộng hai số trong phạm vi 10."],
      competencies: {
        general: [{ name: "Tự chủ", text: "Chủ động thực hiện nhiệm vụ." }],
        specific: [{ name: "Tính toán", text: "Thực hiện phép cộng." }],
      },
      qualities: [{ name: "Chăm chỉ", text: "Kiên trì luyện tập." }],
    },
    materials: { teacher: ["Bảng"], students: ["Vở"] },
    activities: phases.map((phase, index) => ({
      id: `act-${index + 1}`,
      title: `Hoạt động ${index + 1}`,
      phase,
      durationMinutes: 10,
      objective: ["Mục tiêu"],
      content: ["Nội dung"],
      product: ["Sản phẩm"],
      organization: { transfer: ["a"], perform: ["b"], report: ["c"], conclude: ["d"] },
      // dangling refs by default — no matching citations → grounded would reject
      sourceRefs: overrides?.sourceRefs ?? (index === 1 ? ["T1"] : []),
    })),
    citations: overrides?.citations ?? [],
    assumptions: [],
  };
}

const INPUT: FreeformLessonInput = {
  title: "Phép cộng trong phạm vi 10",
  grade: 1,
  subject: "Toán",
  durationMinutes: 40,
  educationLevel: "primary",
  outcomes: [{ id: "oc-1", text: "Cộng được trong phạm vi 10." }],
  description: "Dạy học sinh cộng nhẩm qua trò chơi.",
  additionalRequirements: "Có trò chơi khởi động.",
  difficultyLevel: "basic",
};

describe("materializeFreeformPlan", () => {
  it("materializes a draft that carries dangling refs and empty citations (no grounding contract)", () => {
    const result = materializeFreeformPlan(makeDraft());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Freeform plans carry no sources: citations dropped, every activity's
    // sourceRefs stripped so no dangling reference survives.
    expect(result.value.citations).toEqual([]);
    expect(result.value.activities.every((a) => a.sourceRefs.length === 0)).toBe(true);
  });

  it("blanks metadata.textbookLabel so a freeform plan can never show a fabricated source", () => {
    const draft = makeDraft() as { metadata: Record<string, unknown> };
    draft.metadata.textbookLabel = "SGK Toán 1 · Kết nối tri thức";
    const result = materializeFreeformPlan(draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.metadata.textbookLabel ?? null).toBeNull();
  });

  it("rejects malformed output (missing required knowledge objective)", () => {
    const result = materializeFreeformPlan(makeDraft({ knowledge: [] }));
    expect(result.ok).toBe(false);
  });

  it("rejects a non-object payload", () => {
    expect(materializeFreeformPlan({}).ok).toBe(false);
    expect(materializeFreeformPlan(null).ok).toBe(false);
  });
});

describe("buildFreeformContextPack", () => {
  it("omits all grounding fields and carries the teacher brief", () => {
    const pack = buildFreeformContextPack(INPUT) as Record<string, unknown>;
    expect(pack).not.toHaveProperty("textbookEvidence");
    expect(pack).not.toHaveProperty("groundingInstruction");
    expect(pack).not.toHaveProperty("groundingRefPolicy");
    expect(pack.mode).toBe("freeform");
    expect(typeof pack.freeformInstruction).toBe("string");
    expect(pack).toHaveProperty("plannerInstruction");
    expect(pack.freeformBrief).toMatchObject({ description: INPUT.description });
    expect(pack.lesson).toMatchObject({ title: INPUT.title, durationMinutes: 40 });
  });
});

describe("buildFreeformSourceSnapshot", () => {
  it("records only curriculum outcome ids, marks freeform, and holds no grounding", () => {
    const snapshot = buildFreeformSourceSnapshot(["oc-1", "oc-2"]) as Record<string, unknown>;
    expect(snapshot.mode).toBe("freeform");
    expect(snapshot.outcomeIds).toEqual(["oc-1", "oc-2"]);
    expect(snapshot.textbookChunkIds).toEqual([]);
    expect(snapshot.grounding).toBeNull();
    expect(snapshot.sourceIds).toEqual(["oc-1", "oc-2"]);
  });
});
