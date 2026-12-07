import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolveGroundingPack: vi.fn(async (_db, args) => args) }));
vi.mock("@soanday/db", () => ({ resolveGroundingPack: mocks.resolveGroundingPack }));

import { retrieveTextbookContext } from "../src/rag/retrieve-textbook-context.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const scope = { gradeId: 12, subjectId: ORG, editionId: ORG, textbookLessonId: ORG };

describe("worker system-grounding runtime policy", () => {
  afterEach(() => {
    delete process.env.SGK_SYSTEM_GROUNDING_MODE;
    delete process.env.SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS;
    mocks.resolveGroundingPack.mockClear();
  });

  it("passes a default-off decision to the repository", async () => {
    await retrieveTextbookContext({} as never, { scope, query: "bài học", organizationId: ORG });
    expect(mocks.resolveGroundingPack).toHaveBeenCalledWith({}, expect.objectContaining({ allowSystemGrounding: false }));
  });

  it("passes true only for the exact canary tenant", async () => {
    process.env.SGK_SYSTEM_GROUNDING_MODE = "canary";
    process.env.SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS = ORG;
    await retrieveTextbookContext({} as never, { scope, query: "bài học", organizationId: ORG });
    expect(mocks.resolveGroundingPack).toHaveBeenCalledWith({}, expect.objectContaining({ allowSystemGrounding: true }));
  });
});
