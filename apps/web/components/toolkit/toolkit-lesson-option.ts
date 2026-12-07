/** A lesson plan (version) the teacher can pick as the source of a toolkit output. */
export interface ToolkitLessonOption {
  id: string;
  title: string;
  current_version_id: string | null;
  version_number?: number;
}
