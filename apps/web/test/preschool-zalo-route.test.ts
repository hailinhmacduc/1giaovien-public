import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ access: vi.fn(), status: vi.fn(), update: vi.fn(), chat: vi.fn(), text: vi.fn(), token: vi.fn(), send: vi.fn() }));
vi.mock("../lib/preschool/api.js", async (original) => ({ ...(await original<typeof import("../lib/preschool/api.js")>()), preschoolAccess: mocks.access }));
vi.mock("../lib/preschool/zalo.js", async (original) => ({ ...(await original<typeof import("../lib/preschool/zalo.js")>()), loadPreschoolZaloStatus: mocks.status, updatePreschoolZaloPrefs: mocks.update, loadZaloChatId: mocks.chat, buildPreschoolTestDigestText: mocks.text }));
vi.mock("../lib/timetable/zalo-send.js", () => ({ ZALO_BOT_NAME: "Bot 1Giaovien", ZALO_BOT_CHAT_URL: "https://zalo.me/bot", zaloBotToken: mocks.token, sendZaloMessage: mocks.send }));

import { GET } from "../app/api/preschool/zalo/status/route.js";
import { PATCH } from "../app/api/preschool/zalo/prefs/route.js";
import { POST } from "../app/api/preschool/zalo/test-send/route.js";

const patch = (body: unknown) => new Request("http://localhost/api/preschool/zalo/prefs", { method: "PATCH", body: JSON.stringify(body) });

describe("preschool Zalo routes", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.access.mockResolvedValue({ db: {}, user: { id: "teacher-1" } });
  });
  it("keeps the preschool workspace access boundary", async () => {
    mocks.access.mockResolvedValue({ response: NextResponse.json({ error: "preschool_setup_required" }, { status: 403 }) });
    expect((await GET()).status).toBe(403);
    expect((await PATCH(patch({ digestEnabled: true }))).status).toBe(403);
    expect((await POST()).status).toBe(403);
  });
  it("returns shared link state with preschool-specific preferences", async () => {
    mocks.status.mockResolvedValue({ linked: true, botName: "Bot 1Giaovien", botChatUrl: "https://zalo.me/bot", digestEnabled: false, digestSendAt: "06:30" });
    expect(await (await GET()).json()).toMatchObject({ linked: true, digestEnabled: false, digestSendAt: "06:30" });
    expect(mocks.status).toHaveBeenCalledWith({}, "teacher-1", "Bot 1Giaovien", "https://zalo.me/bot");
  });
  it("validates and stores only the preschool digest schedule", async () => {
    expect((await PATCH(patch({ digestSendAt: "25:00" }))).status).toBe(400);
    mocks.update.mockResolvedValue({ digestEnabled: true, digestSendAt: "06:45" });
    expect((await PATCH(patch({ digestSendAt: "06:45" }))).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({}, "teacher-1", { digestSendAt: "06:45" });
  });
  it("does not attempt a test send before Zalo is linked", async () => {
    mocks.chat.mockResolvedValue(null);
    expect(await (await POST()).json()).toEqual({ sent: false, reason: "chua_ket_noi" });
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
