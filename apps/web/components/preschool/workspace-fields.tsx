"use client";
import React from "react";
import {
  AGE_GROUPS,
  EDUCATION_LEVELS,
  availableWorkspaces,
  resolveWorkspace,
  type AgeGroup,
  type TeachingLevel,
  type TeachingWorkspace,
} from "../../lib/preschool/workspace.js";

export type WorkspaceFieldsValue = {
  levels: TeachingLevel[];
  ageGroups: AgeGroup[];
  defaultWorkspace: TeachingWorkspace;
};
export function WorkspaceFields({
  value,
  onChange,
  disabled = false,
}: {
  value: WorkspaceFieldsValue;
  onChange: (value: WorkspaceFieldsValue) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-5">
      <fieldset disabled={disabled}>
        <legend className="mb-3 text-sm font-semibold text-ink-900">
          Cấp dạy học <span className="text-red-600">*</span>
        </legend>
        <div className="grid grid-cols-2 gap-3">
          {EDUCATION_LEVELS.map((level) => (
            <label
              key={level.code}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm font-medium ${value.levels.includes(level.code) ? "border-brand-400 bg-brand-50 text-brand-800" : "border-canvas-300 bg-white text-ink-700"}`}
            >
              <input
                type="checkbox"
                className="h-4 w-4 accent-blue-600"
                checked={value.levels.includes(level.code)}
                onChange={() => {
                  const levels = value.levels.includes(level.code)
                    ? value.levels.filter((code) => code !== level.code)
                    : [...value.levels, level.code];
                  onChange({
                    ...value,
                    levels,
                    defaultWorkspace: resolveWorkspace(
                      levels,
                      value.defaultWorkspace,
                    ),
                  });
                }}
              />
              {level.nameVi}
            </label>
          ))}
        </div>
      </fieldset>
      {value.levels.includes("preschool") ? (
        <fieldset disabled={disabled}>
          <legend className="mb-3 text-sm font-semibold text-ink-900">
            Độ tuổi đang dạy <span className="text-red-600">*</span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {AGE_GROUPS.map((age) => (
              <label
                key={age.code}
                className="flex items-center gap-2 text-sm text-ink-700"
              >
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-blue-600"
                  checked={value.ageGroups.includes(age.code)}
                  onChange={() =>
                    onChange({
                      ...value,
                      ageGroups: value.ageGroups.includes(age.code)
                        ? value.ageGroups.filter((code) => code !== age.code)
                        : [...value.ageGroups, age.code],
                    })
                  }
                />
                {age.label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink-500">
            Gợi ý nội dung sẽ ưu tiên đúng độ tuổi bạn chọn.
          </p>
        </fieldset>
      ) : null}
      {availableWorkspaces(value.levels).length > 1 ? (
        <label className="flex flex-col gap-2 text-sm font-medium text-ink-700">
          Không gian mặc định
          <select
            disabled={disabled}
            className="h-11 rounded-xl border border-canvas-300 bg-white px-3"
            value={value.defaultWorkspace}
            onChange={(event) =>
              onChange({
                ...value,
                defaultWorkspace: event.target.value as TeachingWorkspace,
              })
            }
          >
            <option value="preschool">Mầm non</option>
            <option value="general">Phổ thông</option>
          </select>
          <span className="text-xs font-normal text-ink-500">
            Bạn có thể chuyển không gian ở thanh bên. Dữ liệu đã lưu được giữ
            nguyên.
          </span>
        </label>
      ) : null}
    </div>
  );
}
