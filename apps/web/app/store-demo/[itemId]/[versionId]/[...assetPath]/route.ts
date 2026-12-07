import { isStoreStorageBaseUrl, storeLocalAppOrigin, storePublicObjectUrl } from "../../../../../lib/store/urls.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"], [".htm", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"], [".js", "text/javascript; charset=utf-8"], [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"], [".txt", "text/plain; charset=utf-8"],
  [".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".gif", "image/gif"], [".webp", "image/webp"], [".avif", "image/avif"], [".svg", "image/svg+xml"],
  [".woff", "font/woff"], [".woff2", "font/woff2"], [".mp3", "audio/mpeg"], [".mp4", "video/mp4"], [".webm", "video/webm"], [".ogg", "application/ogg"],
]);

export async function GET(request: Request, context: { params: Promise<{ itemId: string; versionId: string; assetPath: string[] }> }): Promise<Response> {
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const { itemId, versionId, assetPath } = await context.params;
  if (!storeLocalAppOrigin(request) || !isStoreStorageBaseUrl(baseUrl) || new URL(baseUrl).protocol !== "http:"
    || !UUID.test(itemId) || !UUID.test(versionId) || !safeSegments(assetPath)) {
    return new Response(null, { status: 404 });
  }
  const filename = assetPath.at(-1)!;
  const extension = filename.slice(filename.lastIndexOf(".")).toLocaleLowerCase("en-US");
  const contentType = CONTENT_TYPES.get(extension);
  if (!contentType) return new Response(null, { status: 404 });
  const upstream = await fetch(storePublicObjectUrl(baseUrl, "store-demo-bundles", `${itemId}/${versionId}/${assetPath.join("/")}`), { cache: "force-cache", redirect: "manual" });
  if (upstream.status < 200 || upstream.status >= 300 || !upstream.body) return new Response(null, { status: upstream.status === 404 ? 404 : 502 });
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "none",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "sandbox allow-scripts",
    },
  });
}

function safeSegments(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 16 && value.every((segment) => typeof segment === "string" && segment.length > 0 && segment.length <= 255
    && segment !== "." && segment !== ".." && !/[\\\u0000-\u001f\u007f]/u.test(segment));
}
