export type StoreDemoReference = {
  prefix: string;
  entrypoint: "index.html";
};

/** A published demo may only point to its immutable finalized bundle. */
export function canonicalStoreDemo(
  itemId: string,
  versionId: string,
  candidate: { prefix: unknown; entrypoint: unknown } | null | undefined,
): StoreDemoReference | null {
  if (!itemId || !versionId || candidate?.prefix !== `${itemId}/${versionId}/` || candidate.entrypoint !== "index.html") return null;
  return { prefix: candidate.prefix, entrypoint: "index.html" };
}
