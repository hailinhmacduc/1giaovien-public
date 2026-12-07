import { handleModerationAction } from "../action.js";

export async function POST(request: Request, { params }: { params: Promise<{ revisionId: string }> }) {
  const { revisionId } = await params;
  return handleModerationAction(request, revisionId, "NEEDS_CHANGES");
}
