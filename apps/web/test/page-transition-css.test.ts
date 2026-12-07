import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8");

function ruleBody(selector: string): string {
  const match = new RegExp(`(^|\\n)${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`${selector} rule not found`);
  return match[2]!;
}

describe(".page-transition", () => {
  it("does not keep its final transform once the enter animation ends", () => {
    // A retained `transform` (fill-mode both/forwards) turns the wrapper around
    // every teacher page into the containing block of all `position: fixed`
    // descendants: dialogs such as "Xóa giáo án?" in Kho giáo án then sit in
    // the middle of the whole page instead of the viewport — off-screen, so
    // the teacher can never confirm the deletion.
    const animation = /animation\s*:\s*([^;]+);/.exec(ruleBody(".page-transition"))?.[1] ?? "";
    expect(animation).toContain("page-enter");
    expect(animation).not.toMatch(/\b(both|forwards)\b/);
  });
});
