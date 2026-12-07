import { createHash } from "node:crypto";
import { mkdtemp, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  assertVerifiedLocalRender,
  cropPrintedPageBands,
  extractPdfLayoutLines,
  probePdfPageRendererReadiness,
  probePdfTextLayoutReadiness,
  probePrintedPageCropperReadiness,
  preprocessVerifiedPdfPageForOcr,
  renderVerifiedPdfPages,
} from "../src/textbooks/catalog-remediation-source.js";

const roots: string[] = [];

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("catalog remediation PDF source", () => {
  it("pins a content-free Poppler extractor version hash", async () => {
    const readiness = await probePdfTextLayoutReadiness({
      execFile: async (command, args) => {
        expect([command, ...args]).toEqual(["pdftotext", "-v"]);
        return { stdout: "", stderr: "pdftotext version 26.08.0\nCopyright fixture" };
      },
    });
    expect(readiness).toEqual({
      engineVersion: "26.08.0",
      extractorVersionHash: createHash("sha256")
        .update("pdftotext-layout|26.08.0|-layout|-enc|UTF-8")
        .digest("hex"),
    });
  });

  it("runs pdftotext layout in a private exact temp and removes source bytes", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-source-test-")));
    roots.push(root);
    const pdf = Buffer.from("%PDF deterministic fixture");
    const result = await extractPdfLayoutLines(pdf, {
      expectedBytes: pdf.byteLength,
      expectedSha256: createHash("sha256").update(pdf).digest("hex"),
      pageCount: 2,
      privateRoot: root,
      execFile: async (command, args) => {
        expect(command).toBe("pdftotext");
        expect(args).toEqual(["-layout", "-enc", "UTF-8", expect.stringMatching(/source\.pdf$/u), "-"]);
        expect((await stat(args[3]!)).mode & 0o777).toBe(0o600);
        return { stdout: "Bài 1. Hàm số\fBài 2. Đạo hàm\f", stderr: "" };
      },
    });
    expect(result).toEqual({
      extractor: "pdftotext-layout",
      pageLines: [["Bài 1. Hàm số"], ["Bài 2. Đạo hàm"]],
    });
    expect(await readdir(root)).toEqual([]);
  });

  it("rejects source identity drift before executing Poppler", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-source-test-")));
    roots.push(root);
    let invoked = false;
    await expect(extractPdfLayoutLines(Buffer.from("pdf"), {
      expectedBytes: 3,
      expectedSha256: "0".repeat(64),
      pageCount: 1,
      privateRoot: root,
      execFile: async () => { invoked = true; return { stdout: "", stderr: "" }; },
    })).rejects.toThrow("catalog_source_pdf_identity_mismatch");
    expect(invoked).toBe(false);
    expect(await readdir(root)).toEqual([]);
  });

  it("fails closed on a page-count mismatch without leaking extractor output", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-source-test-")));
    roots.push(root);
    const pdf = Buffer.from("pdf");
    await expect(extractPdfLayoutLines(pdf, {
      expectedBytes: 3,
      expectedSha256: createHash("sha256").update(pdf).digest("hex"),
      pageCount: 2,
      privateRoot: root,
      execFile: async () => ({ stdout: "one page\f", stderr: "sensitive" }),
    })).rejects.toThrow("catalog_source_page_count_mismatch");
    expect(await readdir(root)).toEqual([]);
  });

  it("pins pdfinfo and pdftocairo and maps exact physical pages", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-render-test-")));
    roots.push(root);
    const pdf = Buffer.from("%PDF deterministic render fixture");
    const calls: Array<[string, string[]]> = [];
    const binary = (path: string) => Buffer.from(`binary:${path}`);
    const readiness = await probePdfPageRendererReadiness({
      execFile: async (command, args) => {
        calls.push([command, args]);
        if (command === "which") return { stdout: `/pinned/${args[0]}\n`, stderr: "" };
        if (command.endsWith("/pdfinfo")) return { stdout: "", stderr: "pdfinfo version 26.08.0" };
        return { stdout: "", stderr: "pdftocairo version 26.08.0" };
      },
      resolveBinaryPath: async (path) => path,
      readBinary: async (path) => binary(path),
    });
    const pdfInfoBinarySha256 = createHash("sha256").update(binary("/pinned/pdfinfo")).digest("hex");
    const rendererBinarySha256 = createHash("sha256").update(binary("/pinned/pdftocairo")).digest("hex");
    expect(readiness).toMatchObject({
      pdfInfoBinarySha256,
      rendererBinarySha256,
      rendererVersionHash: createHash("sha256").update(
        `pdf-page-render|pdfinfo:26.08.0:${pdfInfoBinarySha256}|pdftocairo:26.08.0:${rendererBinarySha256}|-png|-singlefile|-r:300`,
      ).digest("hex"),
    });
    const rendered = await renderVerifiedPdfPages(pdf, {
      expectedBytes: pdf.byteLength,
      expectedSha256: createHash("sha256").update(pdf).digest("hex"),
      pageCount: 5,
      pageNumbers: [2, 5],
      privateRoot: root,
      expectedRendererVersionHash: readiness.rendererVersionHash,
      resolveBinaryPath: async (path) => path,
      readBinary: async (path) => binary(path),
      execFile: async (command, args) => {
        calls.push([command, args]);
        if (command === "which") return { stdout: `/pinned/${args[0]}\n`, stderr: "" };
        if (command === "/pinned/pdfinfo" && args[0] !== "-v") {
          expect((await stat(args[0]!)).mode & 0o777).toBe(0o600);
          return { stdout: "Pages:           5\n", stderr: "" };
        }
        if (command === "/pinned/pdfinfo") return { stdout: "", stderr: "pdfinfo version 26.08.0" };
        if (args[0] === "-v") return { stdout: "", stderr: "pdftocairo version 26.08.0" };
        const page = Number(args[args.indexOf("-f") + 1]);
        expect(args[args.indexOf("-l") + 1]).toBe(String(page));
        expect(args).toContain("-singlefile");
        const outputBase = args.at(-1)!;
        const png = Buffer.alloc(24);
        Buffer.from("89504e470d0a1a0a", "hex").copy(png);
        png.write("IHDR", 12, "ascii");
        png.writeUInt32BE(page, 16);
        png.writeUInt32BE(page + 1, 20);
        await writeFile(`${outputBase}.png`, png, { mode: 0o600 });
        return { stdout: "", stderr: "" };
      },
    });
    expect(rendered.pages.map((page) => page.pageNumber)).toEqual([2, 5]);
    expect(rendered.pages.every((page) => /^[a-f0-9]{64}$/u.test(page.imageSha256))).toBe(true);
    expect(rendered.rendererVersionHash).toBe(readiness.rendererVersionHash);
    expect(calls.some(([command, args]) => command === "/pinned/pdftocairo" && args.includes("2"))).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });

  it("fails closed on renderer failure and removes exact raw temp files", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-render-test-")));
    roots.push(root);
    const pdf = Buffer.from("pdf");
    await expect(renderVerifiedPdfPages(pdf, {
      expectedBytes: pdf.byteLength,
      expectedSha256: createHash("sha256").update(pdf).digest("hex"),
      pageCount: 1,
      pageNumbers: [1],
      privateRoot: root,
      expectedRendererVersionHash: "a".repeat(64),
      resolveBinaryPath: async (path) => path,
      readBinary: async (path) => Buffer.from(path),
      execFile: async (command, args) => {
        if (command === "which") return { stdout: `/pinned/${args[0]}\n`, stderr: "" };
        if (command.endsWith("/pdfinfo") && args[0] === "-v") return { stdout: "", stderr: "pdfinfo version 26.08.0" };
        if (command.endsWith("/pdftocairo") && args[0] === "-v") return { stdout: "", stderr: "pdftocairo version 26.08.0" };
        throw new Error("fixture renderer failed with sensitive data");
      },
    })).rejects.toThrow(/catalog_pdf_(?:renderer_version_changed|page_render_failed)/u);
    expect(await readdir(root)).toEqual([]);
  });

  it("detects local render output tampering before OCR", () => {
    const png = Buffer.from("verified bytes");
    const render = {
      pageNumber: 1,
      png,
      imageSha256: createHash("sha256").update(png).digest("hex"),
    };
    expect(() => assertVerifiedLocalRender(render)).not.toThrow();
    png[0] = png[0]! ^ 1;
    expect(() => assertVerifiedLocalRender(render)).toThrow("catalog_local_render_identity_changed");
  });

  it("pins ImageMagick and crops exact header/odd/even footer bands in private temp", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-anchor-crop-test-")));
    roots.push(root);
    const binary = Buffer.from("pinned-magick");
    const readiness = await probePrintedPageCropperReadiness({
      execFile: async (command, args) => command === "which"
        ? { stdout: "/pinned/magick\n", stderr: "" }
        : { stdout: "Version: ImageMagick 7.1.2-13 Q16-HDRI", stderr: "" },
      resolveBinaryPath: async (path) => path,
      readBinary: async () => binary,
    });
    expect(readiness).toMatchObject({
      cropperVersion: "7.1.2-13",
      cropperBinarySha256: createHash("sha256").update(binary).digest("hex"),
      cropperVersionHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    const png = Buffer.alloc(24);
    Buffer.from("89504e470d0a1a0a", "hex").copy(png);
    png.write("IHDR", 12, "ascii");
    png.writeUInt32BE(1000, 16);
    png.writeUInt32BE(2000, 20);
    const calls: string[][] = [];
    const cropped = await cropPrintedPageBands({
      pageNumber: 2, png, imageSha256: createHash("sha256").update(png).digest("hex"),
    }, {
      privateRoot: root,
      expectedImageSha256: createHash("sha256").update(png).digest("hex"),
      expectedCropperVersionHash: readiness.cropperVersionHash,
      resolveBinaryPath: async (path) => path,
      readBinary: async () => binary,
      execFile: async (command, args) => {
        if (command === "which") return { stdout: "/pinned/magick\n", stderr: "" };
        if (args[0] === "-version") return { stdout: "Version: ImageMagick 7.1.2-13 Q16-HDRI", stderr: "" };
        calls.push(args);
        const outputPath = args.at(-1)!;
        const cropPng = Buffer.from(png);
        cropPng.writeUInt32BE(calls.length, 16);
        await writeFile(outputPath, cropPng, { mode: 0o644 });
        return { stdout: "", stderr: "" };
      },
    });
    expect(calls.map((args) => args[args.indexOf("-crop") + 1])).toEqual([
      "800x240+100+0", "800x240+100+0", "450x240+0+0", "450x240+0+0",
      "450x240+550+0", "450x240+550+0", "450x240+0+1760", "450x240+0+1760",
      "450x240+550+1760", "450x240+550+1760",
    ]);
    expect(cropped.map((crop) => `${crop.band}:${crop.variant}`)).toEqual([
      "header:raw", "header:gray_contrast_2x", "header_left:raw", "header_left:gray_contrast_2x",
      "header_right:raw", "header_right:gray_contrast_2x", "footer_left:raw", "footer_left:gray_contrast_2x",
      "footer_right:raw", "footer_right:gray_contrast_2x",
    ]);
    expect(calls.filter((args) => args.includes("gray_contrast_2x")).length).toBe(0);
    expect(calls.filter((args) => args.includes("-contrast-stretch") && args.includes("-resize")).length).toBe(5);
    expect(cropped.every((crop) => /^[a-f0-9]{64}$/u.test(crop.cropSha256))).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });

  it("creates a pinned grayscale/contrast/upscaled full-page OCR variant and cleans exact temp", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-ocr-page-preprocess-test-")));
    roots.push(root);
    const binary = Buffer.from("pinned-magick");
    const readiness = await probePrintedPageCropperReadiness({
      execFile: async (command) => command === "which"
        ? { stdout: "/pinned/magick\n", stderr: "" }
        : { stdout: "Version: ImageMagick 7.1.2-15 Q16-HDRI", stderr: "" },
      resolveBinaryPath: async (path) => path,
      readBinary: async () => binary,
    });
    const png = Buffer.from("verified-render");
    const imageSha256 = createHash("sha256").update(png).digest("hex");
    const output = await preprocessVerifiedPdfPageForOcr({ pageNumber: 2, png, imageSha256 }, {
      privateRoot: root, expectedImageSha256: imageSha256,
      expectedCropperVersionHash: readiness.cropperVersionHash, readiness,
      execFile: async (command, args) => {
        expect(command).toBe("/pinned/magick");
        expect(args.slice(1, -1)).toEqual(["-colorspace", "Gray", "-contrast-stretch", "2%x2%", "-resize", "200%"]);
        await writeFile(args.at(-1)!, Buffer.from("enhanced-render"), { mode: 0o600 });
        return { stdout: "", stderr: "" };
      },
    });
    expect(output).toMatchObject({ pageNumber: 2, variant: "gray_contrast_2x",
      imageSha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
      profileHash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(await readdir(root)).toEqual([]);
  });

  it("rejects render/cropper drift and cleans crop failure output", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-anchor-crop-test-")));
    roots.push(root);
    const png = Buffer.alloc(24);
    Buffer.from("89504e470d0a1a0a", "hex").copy(png);
    png.write("IHDR", 12, "ascii");
    png.writeUInt32BE(10, 16);
    png.writeUInt32BE(10, 20);
    const imageSha256 = createHash("sha256").update(png).digest("hex");
    await expect(cropPrintedPageBands({ pageNumber: 1, png, imageSha256 }, {
      privateRoot: root, expectedImageSha256: "f".repeat(64), expectedCropperVersionHash: "e".repeat(64),
    })).rejects.toThrow("catalog_printed_page_crop_identity_invalid");
    expect(await readdir(root)).toEqual([]);
  });

  it("rejects pdfinfo page-count drift without invoking the page renderer", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "sgk-catalog-render-test-")));
    roots.push(root);
    const pdf = Buffer.from("pdf");
    const pdfInfoBinarySha256 = createHash("sha256").update(Buffer.from("/pinned/pdfinfo")).digest("hex");
    const rendererBinarySha256 = createHash("sha256").update(Buffer.from("/pinned/pdftocairo")).digest("hex");
    let rendered = false;
    await expect(renderVerifiedPdfPages(pdf, {
      expectedBytes: pdf.byteLength,
      expectedSha256: createHash("sha256").update(pdf).digest("hex"),
      pageCount: 2,
      pageNumbers: [1],
      privateRoot: root,
      expectedRendererVersionHash: createHash("sha256")
        .update(`pdf-page-render|pdfinfo:26.08.0:${pdfInfoBinarySha256}|pdftocairo:26.08.0:${rendererBinarySha256}|-png|-singlefile|-r:300`)
        .digest("hex"),
      resolveBinaryPath: async (path) => path,
      readBinary: async (path) => Buffer.from(path),
      execFile: async (command, args) => {
        if (command === "which") return { stdout: `/pinned/${args[0]}\n`, stderr: "" };
        if (args[0] === "-v") return { stdout: "", stderr: `${command} version 26.08.0` };
        if (command.endsWith("/pdfinfo")) return { stdout: "Pages: 3\n", stderr: "" };
        rendered = true;
        return { stdout: "", stderr: "" };
      },
    })).rejects.toThrow("catalog_source_page_count_mismatch");
    expect(rendered).toBe(false);
    expect(await readdir(root)).toEqual([]);
  });
});
