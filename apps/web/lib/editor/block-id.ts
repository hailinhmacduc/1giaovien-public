/**
 * DOM id for the canvas block that renders activity `index`. Shared between
 * `components/editor/canvas.tsx` (which sets the id) and
 * `components/editor/lesson-editor.tsx` (which scrolls to it from the
 * outline / quality inspector).
 */
export function activityBlockId(index: number): string {
  return `block-activity-${index}`;
}

/**
 * Maps a `quality_issues.target_path` (JSON-Pointer-style, e.g.
 * "/activities/2" or "/activities") to the DOM id of the canvas block it
 * refers to. Returns null when this editor slice doesn't render a block for
 * that path yet (e.g. "/citations/0" — citations aren't on the canvas in
 * this task), so the caller can no-op instead of crashing.
 */
export function resolveBlockId(targetPath: string): string | null {
  if (targetPath === "/activities") return "block-activities-heading";
  const match = /^\/activities\/(\d+)(?:\/|$)/.exec(targetPath);
  if (match) return activityBlockId(Number(match[1]));
  return null;
}
