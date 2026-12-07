/**
 * Pexels client shared by the preschool web routes and worker. Network access
 * is injected so callers and tests control it; every failure degrades to an
 * empty result instead of throwing, because photos are optional decoration.
 */
export const PRESCHOOL_PHOTO_BUCKET = "preschool-photos";

const API_BASE = "https://api.pexels.com/v1";
const IMAGE_HOST = "images.pexels.com";
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 2_000_000;

type Fetch = typeof fetch;

export interface PexelsPhoto {
  id: number;
  alt: string;
  photographer: string;
  photographerUrl: string;
  pexelsUrl: string;
  thumbUrl: string;
  mediumUrl: string;
}

export interface PexelsPhotoRefShape {
  kind: "pexels";
  path: string;
  alt: string;
  photographer: string;
  photographerUrl: string;
  pexelsUrl: string;
}

interface ApiPhoto {
  id?: unknown;
  alt?: unknown;
  url?: unknown;
  photographer?: unknown;
  photographer_url?: unknown;
  src?: { tiny?: unknown; medium?: unknown };
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function mapPhoto(raw: ApiPhoto): PexelsPhoto | null {
  const id = typeof raw.id === "number" && Number.isInteger(raw.id) && raw.id > 0 ? raw.id : null;
  const thumbUrl = text(raw.src?.tiny, 500);
  const mediumUrl = text(raw.src?.medium, 500);
  const photographer = text(raw.photographer, 120);
  const pexelsUrl = text(raw.url, 300);
  const photographerUrl = text(raw.photographer_url, 300);
  if (!id || !thumbUrl || !mediumUrl || !photographer || !pexelsUrl || !photographerUrl) return null;
  return { id, alt: text(raw.alt, 200), photographer, photographerUrl, pexelsUrl, thumbUrl, mediumUrl };
}

async function getJson(url: string, apiKey: string, doFetch: Fetch): Promise<unknown> {
  try {
    const response = await doFetch(url, { headers: { Authorization: apiKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export async function searchPexelsPhotos(
  query: string,
  apiKey: string,
  options: { perPage?: number; fetch?: Fetch } = {},
): Promise<PexelsPhoto[]> {
  const perPage = Math.min(Math.max(options.perPage ?? 15, 1), 40);
  const url = `${API_BASE}/search?query=${encodeURIComponent(query)}&per_page=${perPage}`;
  const body = await getJson(url, apiKey, options.fetch ?? fetch) as { photos?: ApiPhoto[] } | null;
  return (body?.photos ?? []).map(mapPhoto).filter((photo): photo is PexelsPhoto => photo !== null);
}

export async function getPexelsPhoto(id: number, apiKey: string, options: { fetch?: Fetch } = {}): Promise<PexelsPhoto | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const body = await getJson(`${API_BASE}/photos/${id}`, apiKey, options.fetch ?? fetch) as ApiPhoto | null;
  return body ? mapPhoto(body) : null;
}

/** Downloads a Pexels JPEG; refuses other hosts, non-JPEG bodies and anything over 2 MB. */
export async function downloadPexelsJpeg(url: string, options: { fetch?: Fetch } = {}): Promise<Uint8Array | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== IMAGE_HOST) return null;
  try {
    const response = await (options.fetch ?? fetch)(parsed.toString(), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok || !(response.headers.get("content-type") ?? "").startsWith("image/jpeg")) return null;
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > MAX_BYTES) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > 0 && bytes.byteLength <= MAX_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

export function pexelsPhotoPath(userId: string, photoId: number): string {
  return `${userId}/pexels-${photoId}.jpg`;
}

export function toPexelsPhotoRef(userId: string, photo: PexelsPhoto): PexelsPhotoRefShape {
  return {
    kind: "pexels",
    path: pexelsPhotoPath(userId, photo.id),
    alt: photo.alt,
    photographer: photo.photographer,
    photographerUrl: photo.photographerUrl,
    pexelsUrl: photo.pexelsUrl,
  };
}
