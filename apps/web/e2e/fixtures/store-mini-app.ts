import JSZip from "jszip";

const FIXED_FILE_DATE = new Date("2024-01-01T00:00:00.000Z");
const FIXED_UNIX_PERMISSIONS = 0o100644;

const FILES = [
  ["HUONG-DAN.txt", "Mở index.html bằng trình duyệt để sử dụng Vòng quay gọi tên ngoại tuyến.\n"],
  ["app.js", "document.querySelector('[data-store-fixture]')?.setAttribute('data-ready', 'true');\n"],
  [
    "index.html",
    "<!doctype html><html lang=\"vi\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Vòng quay gọi tên</title><link rel=\"stylesheet\" href=\"style.css\"></head><body><main data-store-fixture><p class=\"eyebrow\">MINI APP 1GIAOVIEN</p><h1>Vòng quay gọi tên</h1><p>Sẵn sàng chọn một bạn thật may mắn!</p><button type=\"button\">Quay ngay</button></main><script src=\"app.js\"></script></body></html>\n",
  ],
  [
    "style.css",
    ":root{font-family:system-ui,sans-serif;color:#0b2a6f;background:#fffaf0}body{margin:0;min-height:100vh;display:grid;place-items:center}main{text-align:center;padding:2rem}.eyebrow{font-size:.75rem;font-weight:700;letter-spacing:.12em;color:#b7791f}button{border:0;border-radius:999px;background:#1254b8;color:white;font-weight:700;padding:.75rem 1.25rem}\n",
  ],
] as const;

// Regenerate only after intentionally reviewing every fixture byte and its
// browser behavior. The unit test makes accidental archive drift explicit.
export const STORE_MINI_APP_ZIP_SHA256 = "f05f697868776f3843835b37929e4480d23962985e71ed5ddf1d9d6a5602c8a8";

export async function createStoreMiniAppZip(): Promise<Buffer> {
  const archive = new JSZip();
  for (const [name, contents] of FILES) {
    archive.file(name, contents, {
      date: FIXED_FILE_DATE,
      createFolders: false,
      unixPermissions: FIXED_UNIX_PERMISSIONS,
    });
  }
  return archive.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
    platform: "UNIX",
  });
}
