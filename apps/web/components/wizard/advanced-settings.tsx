"use client";

import type { LucideIcon } from "../ui/icons.js";
import { Gamepad2, Laptop, MonitorPlay, Settings2, SlidersHorizontal, Users } from "../ui/icons.js";
import { CARD_CLASS, CARD_TITLE_CLASS, ICON_BADGE_CLASS } from "./field-styles.js";
import { DEFAULT_ADVANCED_SETTINGS, type AdvancedSettingsState } from "./types.js";

interface AdvancedOption {
  key: keyof AdvancedSettingsState;
  label: string;
  icon: LucideIcon;
}

const OPTIONS: AdvancedOption[] = [
  { key: "projector", label: "Có máy chiếu", icon: MonitorPlay },
  { key: "group", label: "Hoạt động nhóm", icon: Users },
  { key: "warmup", label: "Trò chơi khởi động", icon: Gamepad2 },
  { key: "differentiation", label: "Phân hóa HS", icon: SlidersHorizontal },
  { key: "digital", label: "Tích hợp năng lực số", icon: Laptop },
];

/**
 * "Thiết lập nâng cao" — persisted in the lesson input config. The server
 * applies a billing entitlement check when the paid differentiation option is
 * explicitly enabled.
 */
export function AdvancedSettings({ value = DEFAULT_ADVANCED_SETTINGS, onChange }: { value?: AdvancedSettingsState; onChange: (value: AdvancedSettingsState) => void }) {
  return (
    <section className={CARD_CLASS}>
      <h2 className={CARD_TITLE_CLASS}>
        <span className={ICON_BADGE_CLASS}>
          <Settings2 className="h-5 w-5" aria-hidden="true" />
        </span>
        Thiết lập nâng cao
      </h2>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {OPTIONS.map(({ key, label, icon: Icon }) => {
          const on = value[key];
          return (
            <button
              key={key}
              type="button"
              role="switch"
              aria-checked={on}
              onClick={() => onChange({ ...value, [key]: !value[key] })}
              className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-100 ${
                on ? "border-brand-200 bg-brand-50 text-ink-900" : "border-canvas-300 bg-canvas-50 text-ink-700"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Icon className={`h-4 w-4 shrink-0 ${on ? "text-brand-600" : "text-ink-500"}`} aria-hidden="true" />
                <span className="truncate">{label}</span>
              </span>
              <span
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                  on ? "bg-brand-500" : "bg-ink-300"
                }`}
                aria-hidden="true"
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                    on ? "translate-x-4" : "translate-x-0.5"
                  }`}
                />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
