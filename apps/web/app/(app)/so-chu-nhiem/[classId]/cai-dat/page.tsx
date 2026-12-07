import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getEffectiveSettings } from "../../../../../lib/homeroom/settings.js";
import { getHomeroomClass } from "../../../../../lib/homeroom/classes.js";
import { SettingsEditor } from "../../../../../components/homeroom/settings-editor.js";
import { ClassThemePicker } from "../../../../../components/homeroom/class-theme-picker.js";
import { ScreenHeader } from "../../../../../components/homeroom/screen-header.js";

export const dynamic = "force-dynamic";

/** Module settings (docs/04 Screen 16). Server-fetch effective config, edit client-side. */
export default async function SettingsPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const [data, cls] = await Promise.all([
    getEffectiveSettings(supabase, classId),
    getHomeroomClass(supabase, classId),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <ScreenHeader spot="spot-settings" title="Cài đặt lớp" description="Chỉ giáo viên chủ nhiệm và ban giám hiệu sửa được" />
      <section className="rounded-2xl border border-canvas-300 bg-canvas-50 p-4">
        <h2 className="text-base font-semibold text-ink-900">Màu chủ đạo của lớp</h2>
        <p className="mb-3 mt-1 text-sm text-ink-500">
          Chủ nhiệm nhiều lớp thì nhìn màu là biết đang ở lớp nào.
        </p>
        <ClassThemePicker classId={classId} initialAccent={cls.theme_accent} />
      </section>

      <SettingsEditor
        classId={classId}
        className={cls.name}
        initialSettings={data.settings}
        initialRules={data.competitionRules.map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          allowed_scope: r.allowed_scope,
          default_points: r.default_points,
          enabled: r.enabled,
          class_id: r.class_id,
        }))}
      />
    </div>
  );
}
