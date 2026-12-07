import { lstat, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  extractVerifiedPdfPageLabels,
  parsePdfPageLabelNumberTree,
  parseQpdfPageLabelsJson,
  probeQpdfPageLabelsReadiness,
} from "../src/textbooks/catalog-pdf-page-labels.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("PDF PageLabels metadata", () => {
  it("maps decimal labels with start indices through nested Kids", () => {
    const result = parsePdfPageLabelNumberTree({ kids: [
      { nums: [{ index: 0, label: { S: "D", St: 1 } }] },
      { kids: [{ nums: [{ index: 3, label: { S: "/D", St: 10 } }] }] },
    ] }, 6);
    expect(result).toMatchObject({ status: "usable", coverage: "complete", labels: [
      { physicalPageNumber: 1, printedPage: 1 },
      { physicalPageNumber: 2, printedPage: 2 },
      { physicalPageNumber: 3, printedPage: 3 },
      { physicalPageNumber: 4, printedPage: 10 },
      { physicalPageNumber: 5, printedPage: 11 },
      { physicalPageNumber: 6, printedPage: 12 },
    ] });
  });

  it("keeps only unique unprefixed decimal intervals and reports partial coverage", () => {
    expect(parsePdfPageLabelNumberTree({ nums: [
      { index: 0, label: { S: "r" } },
      { index: 2, label: { S: "D", P: "u:Chapter-", St: 1 } },
      { index: 4, label: { S: "D", St: 7 } },
    ] }, 7)).toMatchObject({ status: "usable", coverage: "partial", labels: [
      { physicalPageNumber: 5, printedPage: 7 },
      { physicalPageNumber: 6, printedPage: 8 },
      { physicalPageNumber: 7, printedPage: 9 },
    ] });
  });

  it("rejects malformed trees, duplicate indices or labels and out-of-range values", () => {
    for (const tree of [
      { nums: [{ index: 0, label: { S: "D" } }], kids: [] },
      { nums: [{ index: 0, label: { S: "D" } }, { index: 0, label: { S: "D", St: 2 } }] },
      { nums: [{ index: 0, label: { S: "D", St: 1 } }, { index: 2, label: { S: "D", St: 1 } }] },
      { nums: [{ index: 3, label: { S: "D" } }] },
      { nums: [{ index: 0, label: { S: "D", St: 601 } }] },
      { kids: [{ bad: true }] },
    ]) {
      expect(parsePdfPageLabelNumberTree(tree, 3)).toMatchObject({ status: "invalid" });
    }
  });

  it("normalizes qpdf pagelabels without retaining prefixes", () => {
    const result = parseQpdfPageLabelsJson({ pagelabels: [
      { index: 0, label: { "/S": "/r" } },
      { index: 2, label: { "/S": "/D", "/St": 5 } },
    ] }, 4);
    expect(result).toMatchObject({ status: "usable", coverage: "partial", labelCount: 2 });
    expect(JSON.stringify(result)).not.toMatch(/prefix|Chapter|pagelabels/u);
    expect(parseQpdfPageLabelsJson({ pagelabels: [] }, 4)).toMatchObject({ status: "absent", labelCount: 0 });
  });

  it("pins qpdf and cleans exact 0600 source/metadata temporaries", async () => {
    const privateRoot = await realpath(await mkdtemp(join(tmpdir(), "catalog-qpdf-test-")));
    roots.push(privateRoot);
    await (await import("node:fs/promises")).chmod(privateRoot, 0o700);
    const sourcePdf = Buffer.from("verified-pdf");
    const expectedSha256 = (await import("node:crypto")).createHash("sha256").update(sourcePdf).digest("hex");
    const calls: string[][] = [];
    const execFile = async (command: string, args: string[]) => {
      calls.push([command, ...args]);
      if (command === "which") return { stdout: "/opt/qpdf\n", stderr: "" };
      if (args[0] === "--version") return { stdout: "qpdf version 12.4.0\n", stderr: "" };
      const sourcePath = args.at(-1)!;
      expect((await lstat(sourcePath)).mode & 0o077).toBe(0);
      if (args.includes("--show-npages")) return { stdout: "3\n", stderr: "" };
      return { stdout: JSON.stringify({ pagelabels: [{ index: 0, label: { "/S": "/D" } }] }), stderr: "" };
    };
    const readiness = await probeQpdfPageLabelsReadiness({
      execFile, resolveBinaryPath: async (value) => value, readBinary: async () => Buffer.from("qpdf-binary"),
    });
    const result = await extractVerifiedPdfPageLabels(sourcePdf, {
      expectedBytes: sourcePdf.byteLength, expectedSha256, pageCount: 3, privateRoot,
      expectedQpdfVersionHash: readiness.qpdfVersionHash, readiness, execFile,
    });
    expect(result).toMatchObject({ status: "usable", coverage: "complete", labelCount: 3,
      qpdfVersion: "12.4.0", qpdfVersionHash: readiness.qpdfVersionHash });
    expect(calls.some((call) => call.includes("--json-key=pagelabels"))).toBe(true);
    expect(await readdir(privateRoot)).toEqual([]);
  });

  it("fails closed on source, page-count and pinned-tool drift", async () => {
    const privateRoot = await realpath(await mkdtemp(join(tmpdir(), "catalog-qpdf-drift-")));
    roots.push(privateRoot);
    await (await import("node:fs/promises")).chmod(privateRoot, 0o700);
    const sourcePdf = Buffer.from("verified-pdf");
    const hash = (await import("node:crypto")).createHash("sha256").update(sourcePdf).digest("hex");
    const readiness = {
      qpdfVersion: "12.4.0", qpdfBinarySha256: "a".repeat(64), qpdfVersionHash: "b".repeat(64), qpdfCommand: "/qpdf",
    };
    await expect(extractVerifiedPdfPageLabels(sourcePdf, {
      expectedBytes: sourcePdf.byteLength, expectedSha256: "c".repeat(64), pageCount: 3,
      privateRoot, expectedQpdfVersionHash: readiness.qpdfVersionHash, readiness,
    })).rejects.toThrow("catalog_source_pdf_identity_mismatch");
    await expect(extractVerifiedPdfPageLabels(sourcePdf, {
      expectedBytes: sourcePdf.byteLength, expectedSha256: hash, pageCount: 3, privateRoot,
      expectedQpdfVersionHash: "d".repeat(64), readiness,
    })).rejects.toThrow("catalog_qpdf_version_changed");
    await expect(extractVerifiedPdfPageLabels(sourcePdf, {
      expectedBytes: sourcePdf.byteLength, expectedSha256: hash, pageCount: 3, privateRoot,
      expectedQpdfVersionHash: readiness.qpdfVersionHash, readiness,
      execFile: async (_command, args) => args.includes("--show-npages")
        ? { stdout: "2\n", stderr: "" } : { stdout: "{}", stderr: "" },
    })).rejects.toThrow("catalog_source_page_count_mismatch");
    expect(await readdir(privateRoot)).toEqual([]);
  });
});
