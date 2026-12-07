import { describe, expect, it } from "vitest";

import { createTextbookResourceAdmission } from "../src/textbooks/resource-admission.js";

describe("textbook process resource admission", () => {
  it("admits one textbook job at a time and aborts active work for bounded shutdown", async () => {
    const admission = createTextbookResourceAdmission();
    const order: string[] = [];
    const first = admission.run(async (signal) => {
      order.push("first-start");
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const second = admission.run(async () => { order.push("second-start"); });
    await Promise.resolve();

    expect(order).toEqual(["first-start"]);
    admission.abortActive(new Error("bounded shutdown"));
    await expect(first).rejects.toThrow("bounded shutdown");
    await expect(second).resolves.toBeUndefined();
    expect(order).toEqual(["first-start", "second-start"]);
  });
});
