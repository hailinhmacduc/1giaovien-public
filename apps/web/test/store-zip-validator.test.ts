import { Buffer } from "node:buffer";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { injectDemoCsp } from "../lib/store/demo-csp.js";
import { validateMiniAppZip } from "../lib/store/zip-validator.js";

const offline = { allowedConnectOrigins: [] };

async function zip(files: Record<string, string | Uint8Array>): Promise<Buffer> {
  const archive = new JSZip();
  for (const [path, contents] of Object.entries(files)) archive.file(path, contents);
  return archive.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function unixZip(path: string, contents: string, unixPermissions: number): Promise<Buffer> {
  const archive = new JSZip();
  archive.file("index.html", "<html><head></head><body></body></html>");
  archive.file(path, contents, { unixPermissions });
  return archive.generateAsync({ type: "nodebuffer", platform: "UNIX" });
}

function patchZipFlags(input: Buffer, flag: number): Buffer {
  const output = Buffer.from(input);
  for (let offset = 0; offset <= output.length - 10; offset += 1) {
    const signature = output.readUInt32LE(offset);
    if (signature === 0x04034b50) output.writeUInt16LE(output.readUInt16LE(offset + 6) | flag, offset + 6);
    if (signature === 0x02014b50) output.writeUInt16LE(output.readUInt16LE(offset + 8) | flag, offset + 8);
  }
  return output;
}

function patchDeclaredExpandedSize(input: Buffer, byteSize: number): Buffer {
  const output = Buffer.from(input);
  for (let offset = 0; offset <= output.length - 28; offset += 1) {
    const signature = output.readUInt32LE(offset);
    if (signature === 0x04034b50) output.writeUInt32LE(byteSize, offset + 22);
    if (signature === 0x02014b50) output.writeUInt32LE(byteSize, offset + 24);
  }
  return output;
}

function patchZipCrc(input: Buffer): Buffer {
  const output = Buffer.from(input);
  for (let offset = 0; offset <= output.length - 20; offset += 1) {
    const signature = output.readUInt32LE(offset);
    if (signature === 0x04034b50) output.writeUInt32LE((output.readUInt32LE(offset + 14) ^ 0xffffffff) >>> 0, offset + 14);
    if (signature === 0x02014b50) output.writeUInt32LE((output.readUInt32LE(offset + 16) ^ 0xffffffff) >>> 0, offset + 16);
  }
  return output;
}

function renameZipEntry(input: Buffer, from: string, to: string): Buffer {
  if (Buffer.byteLength(from) !== Buffer.byteLength(to)) throw new Error("test rename must preserve byte length");
  const output = Buffer.from(input);
  for (let offset = 0; offset <= output.length - 30; offset += 1) {
    const signature = output.readUInt32LE(offset);
    const nameOffset = signature === 0x04034b50 ? offset + 30 : signature === 0x02014b50 ? offset + 46 : null;
    const nameLength = signature === 0x04034b50 ? output.readUInt16LE(offset + 26) : signature === 0x02014b50 ? output.readUInt16LE(offset + 28) : 0;
    if (nameOffset !== null && output.subarray(nameOffset, nameOffset + nameLength).toString("utf8") === from) {
      output.write(to, nameOffset, nameLength, "utf8");
    }
  }
  return output;
}

describe("Mini App ZIP validation", () => {
  it.each([
    ["zip-slip source name", "../escape.js"],
    ["absolute path", "/escape.js"],
    ["drive-letter path", "C:/escape.js"],
    ["backslash path", "folder\\escape.js"],
    ["null byte", "folder/escape\0.js"],
    ["dot segment", "folder/./escape.js"],
  ])("rejects an unsafe original %s before JSZip normalization", async (_label, unsafePath) => {
    // Break caught: checking only JSZip's sanitized key would make an unsafe original name look safe.
    await expect(validateMiniAppZip(await zip({ [unsafePath]: "alert(1)", "index.html": "ok" }), offline))
      .rejects.toMatchObject({ code: "STORE_ZIP_UNSAFE_PATH" });
  });

  it("rejects duplicate NFC-normalized names", async () => {
    // Break caught: omitting Unicode normalization lets two archive entries target the same object key.
    await expect(validateMiniAppZip(await zip({
      "index.html": "ok",
      "cafe\u0301.js": "first",
      "café.js": "second",
    }), offline)).rejects.toMatchObject({ code: "STORE_ZIP_UNSAFE_PATH" });
  });

  it("rejects exact duplicate central-directory names that JSZip would collapse", async () => {
    // Break caught: iterating only archive.files loses an earlier duplicate when JSZip overwrites the same key.
    const archive = renameZipEntry(await zip({ "index.html": "ok", "a.js": "first", "b.js": "second" }), "b.js", "a.js");
    await expect(validateMiniAppZip(archive, offline)).rejects.toMatchObject({ code: "STORE_ZIP_UNSAFE_PATH" });
  });

  it("rejects symlinks from Unix mode bits", async () => {
    // Break caught: treating a symlink as an ordinary file permits an extraction target outside the bundle.
    await expect(validateMiniAppZip(await unixZip("linked.js", "index.html", 0o120777), offline))
      .rejects.toMatchObject({ code: "STORE_ZIP_UNSAFE_PATH" });
  });

  it.each(["game.exe", "tool.dll", "run.sh", "install.ps1"])("rejects executable extension %s", async (path) => {
    // Break caught: widening the extension allowlist could publish native or command executables.
    await expect(validateMiniAppZip(await zip({ [path]: "MZ", "index.html": "ok" }), offline))
      .rejects.toMatchObject({ code: "STORE_ZIP_EXECUTABLE" });
  });

  it("rejects SVG because it is an active document format", async () => {
    // Break caught: allowing SVG lets a secondary public document execute script without the injected HTML CSP.
    await expect(validateMiniAppZip(await zip({
      "index.html": "<html><head></head><body></body></html>",
      "assets/illustration.svg": "<svg xmlns='http://www.w3.org/2000/svg'><script>void 0</script></svg>",
    }), offline)).rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
  });

  it("rejects executable magic disguised with a browser extension", async () => {
    // Break caught: extension-only checks allow an ELF/native payload renamed to an allowed extension.
    await expect(validateMiniAppZip(await zip({
      "index.html": "<html><head></head></html>",
      "payload.js": new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]),
    }), offline)).rejects.toMatchObject({ code: "STORE_ZIP_EXECUTABLE" });
  });

  it.each([
    ["FAT_CIGAM", 0xbebafeca],
    ["FAT_MAGIC_64", 0xcafebabf],
    ["FAT_CIGAM_64", 0xbfbafeca],
  ])("rejects %s Mach-O universal magic disguised with an allowed extension", async (_label, magic) => {
    // Break caught: checking only the original universal-binary magic misses byte-swapped and 64-bit variants.
    const payload = Buffer.alloc(4);
    payload.writeUInt32BE(magic);
    await expect(validateMiniAppZip(await zip({
      "index.html": "<html><head></head></html>",
      "payload.js": payload,
    }), offline)).rejects.toMatchObject({ code: "STORE_ZIP_EXECUTABLE" });
  });

  it("rejects a missing root entrypoint", async () => {
    // Break caught: accepting an archive without an entrypoint creates a public but unusable demo.
    await expect(validateMiniAppZip(await zip({ "readme.txt": "missing" }), offline))
      .rejects.toMatchObject({ code: "STORE_ZIP_ENTRYPOINT_MISSING" });
  });

  it("removes exactly one common wrapper and returns deterministic files", async () => {
    // Break caught: failing to strip one packaging directory makes a normal exported Mini App unusable.
    const valid = await validateMiniAppZip(await zip({
      "game/index.html": "<html><head></head><body>Chơi</body></html>",
      "game/app.js": "document.body.dataset.ready='1'",
    }), offline);

    expect(valid.entrypoint).toBe("index.html");
    expect(valid.files.map((file) => file.path)).toEqual(["app.js", "index.html"]);
    expect(valid.files.map((file) => file.contentType)).toEqual(["text/javascript; charset=utf-8", "text/html; charset=utf-8"]);
    expect(valid.files.every((file) => /^[a-f0-9]{64}$/u.test(file.sha256))).toBe(true);
    expect(valid.sha256).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("rejects more than one enclosing wrapper", async () => {
    // Break caught: repeatedly stripping wrappers would accept an ambiguous archive layout forbidden by contract.
    await expect(validateMiniAppZip(await zip({
      "outer/inner/index.html": "<html><head></head></html>",
      "outer/inner/app.js": "void 0",
    }), offline)).rejects.toMatchObject({ code: "STORE_ZIP_ENTRYPOINT_MISSING" });
  });

  it("rejects unsupported browser extensions", async () => {
    // Break caught: an unreviewed browser/native format must not become publicly executable content.
    await expect(validateMiniAppZip(await zip({ "index.html": "ok", "module.wasm": "wasm" }), offline))
      .rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
  });

  it("rejects encrypted and malformed archives with a stable redacted code", async () => {
    // Break caught: passing raw parser errors upstream can leak archive names/details and accept encrypted content.
    const encrypted = patchZipFlags(await zip({ "index.html": "ok" }), 0x0001);
    await expect(validateMiniAppZip(encrypted, offline)).rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
    await expect(validateMiniAppZip(Buffer.from("not a zip"), offline)).rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
  });

  it("rejects a structurally valid archive whose declared CRC does not match extracted bytes", async () => {
    // Break caught: disabling CRC validation accepts tampered content that still has valid ZIP structure and sizes.
    const corrupted = patchZipCrc(await zip({ "index.html": "<html><head></head></html>" }));
    await expect(validateMiniAppZip(corrupted, offline)).rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
  });

  it("does not mistake a ZIP signature inside ordinary file bytes for an encrypted entry header", async () => {
    // Break caught: scanning arbitrary payload bytes for header signatures creates false encryption positives.
    const signatureLikePayload = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 1, 0, 0, 0, 0, 0]);
    await expect(validateMiniAppZip(await zip({ "index.html": "ok", "asset.png": signatureLikePayload }), offline))
      .resolves.toMatchObject({ entrypoint: "index.html" });
  });

  it("rejects the compressed-size boundary before parsing", async () => {
    // Break caught: a greater-than instead of greater-than-or-equal boundary would admit 50 MiB + 1 byte.
    await expect(validateMiniAppZip(Buffer.alloc(50 * 1024 * 1024 + 1), offline))
      .rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
  });

  it("preflights declared expanded sizes before extracting entries", async () => {
    // Break caught: extracting before the declared-size gate enables a zip bomb to allocate its full payload.
    const small = await zip({ "index.html": "ok" });
    const bomb = patchDeclaredExpandedSize(small, 150 * 1024 * 1024 + 1);
    await expect(validateMiniAppZip(bomb, offline)).rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
  });

  it("rejects more than 500 archive entries", async () => {
    // Break caught: an unbounded entry count enables metadata and upload fan-out abuse.
    const files: Record<string, string> = { "index.html": "ok" };
    for (let index = 0; index < 500; index += 1) files[`asset-${index}.txt`] = "x";
    await expect(validateMiniAppZip(await zip(files), offline)).rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
  });

  it("accepts only exact declared HTTPS connect origins", async () => {
    // Break caught: accepting paths, credentials, HTTP, or URL fragments widens the demo's network authority.
    const valid = await zip({ "index.html": "<html><head></head></html>" });
    await expect(validateMiniAppZip(valid, { allowedConnectOrigins: ["https://api.example.test", "https://cdn.example.test:8443"] }))
      .resolves.toMatchObject({ entrypoint: "index.html" });

    for (const origin of ["http://api.example.test", "https://api.example.test/path", "https://user@example.test", "//api.example.test"]) {
      await expect(validateMiniAppZip(valid, { allowedConnectOrigins: [origin] }))
        .rejects.toMatchObject({ code: "STORE_UPLOAD_INVALID" });
    }
  });
});

describe("Mini App demo CSP", () => {
  it("inserts the fixed offline policy immediately after a real head tag", () => {
    // Break caught: adding the meta outside head or relaxing a base directive leaves the public demo unsandboxed.
    const result = injectDemoCsp("<!doctype html><html><head data-app=\"demo\"><title>Demo</title></head><body></body></html>", []);
    expect(result).toContain("<head data-app=\"demo\"><meta http-equiv=\"Content-Security-Policy\"");
    expect(result).toContain("default-src &#39;self&#39; data: blob:; base-uri &#39;none&#39;; object-src &#39;none&#39;; form-action &#39;none&#39;; frame-src &#39;none&#39;; connect-src &#39;none&#39;");
  });

  it("replaces an existing CSP meta and includes only validated origins", () => {
    // Break caught: retaining an Admin-authored CSP could weaken the fixed policy or permit undeclared origins.
    const result = injectDemoCsp(
      "<html><head><meta content=\"default-src *\" HTTP-EQUIV='Content-Security-Policy'><title>x</title></head></html>",
      ["https://cdn.example.test:8443", "https://api.example.test"],
    );
    expect(result.match(/Content-Security-Policy/giu)).toHaveLength(1);
    expect(result).not.toContain("default-src *");
    expect(result).toContain("connect-src https://api.example.test https://cdn.example.test:8443");
  });

  it.each([
    ["an arbitrary descendant", "<div><meta http-equiv='Content-Security-Policy' content='default-src *'></div>"],
    ["noscript content", "<noscript><meta http-equiv='Content-Security-Policy' content='default-src *'></noscript>"],
    ["template content", "<template><meta http-equiv='Content-Security-Policy' content='default-src *'></template>"],
  ])("does not mistake a CSP-shaped meta inside %s for an active head policy", (_label, inertMarkup) => {
    // Break caught: replacing an inert/nested meta leaves the actual document without a CSP at the head boundary.
    const result = injectDemoCsp(
      `<html><head>${inertMarkup}</head><body></body></html>`,
      [],
    );
    expect(result).toContain("<head><meta http-equiv=\"Content-Security-Policy\"");
    expect(result).toContain(inertMarkup);
  });

  it.each([
    "<html><body><headless>no</headless></body></html>",
    "<html><!-- <head></head> --><body></body></html>",
    "<html><script>const fake = '<head></head>'</script><body></body></html>",
    "visible text<html><head></head><body></body></html>",
    "<html><template><head></head></template><body></body></html>",
    "<html><head/></head><body></body></html>",
  ])("rejects HTML without a real head element", (html) => {
    // Break caught: regex-matching comments, script text, or head-like tags would inject inert policy markup.
    expect(() => injectDemoCsp(html, [])).toThrowError(expect.objectContaining({ code: "STORE_UPLOAD_INVALID" }));
  });
});
