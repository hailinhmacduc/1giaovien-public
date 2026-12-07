import { describe, expect, it } from "vitest";

import { isTransientDbFault } from "../src/index.js";

describe("worker process database fault guard", () => {
  it("keeps running for Supavisor client termination faults seen in production", () => {
    expect(isTransientDbFault(new Error("{:shutdown, :client_termination}"))).toBe(true);
  });

  it("does not hide unrelated programming failures", () => {
    expect(isTransientDbFault(new Error("TypeError: cannot read property of undefined"))).toBe(false);
  });
});
