import { NextResponse } from "next/server";
import type { ArtifactDownloadResult } from "./resolve-download.js";

/**
 * Maps an artifact status to either the polling JSON contract or a browser
 * download redirect. Keeping this pure makes the redirect behavior testable
 * without constructing an authenticated Next request.
 */
export function respondToArtifactDownload(
  result: ArtifactDownloadResult,
  wantsDownload: boolean,
): NextResponse {
  if (result.status === "not_found") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (wantsDownload) {
    if (result.status === "pending") {
      return NextResponse.json({ error: "not_ready" }, { status: 409 });
    }
    if (result.status === "failed") {
      return NextResponse.json({ error: "failed" }, { status: 422 });
    }

    return NextResponse.redirect(result.url);
  }

  return NextResponse.json(result);
}
