"use client";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  availableWorkspaces,
  workspaceHome,
  type TeachingWorkspace,
} from "../../lib/preschool/workspace.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
export function WorkspaceSwitcher({
  workspace,
  levels,
  userName,
  onNavigate,
}: {
  workspace: TeachingWorkspace;
  levels: string[];
  userName: string;
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function change(next: TeachingWorkspace) {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          profile: { displayName: userName, defaultWorkspace: next },
        }),
      });
      if (!response.ok) throw new Error("workspace_save_failed");
      cache.setQueryData(queryKeys.settings, await response.json());
      onNavigate?.();
      router.push(workspaceHome(next));
      router.refresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-3 mb-5 rounded-xl border border-canvas-300 bg-canvas-100 p-3">
      <label className="text-xs text-ink-600">
        Không gian giảng dạy
        <select
          aria-label="Chuyển không gian giảng dạy"
          disabled={busy || availableWorkspaces(levels).length < 2}
          className="mt-1 block w-full bg-transparent text-sm font-semibold text-ink-900"
          value={workspace}
          onChange={(event) =>
            void change(event.target.value as TeachingWorkspace)
          }
        >
          {availableWorkspaces(levels).map((item) => (
            <option key={item} value={item}>
              {item === "preschool" ? "Mầm non" : "Phổ thông"}
            </option>
          ))}
        </select>
      </label>
      {busy ? (
        <p role="status" className="mt-2 text-xs">
          Đang chuyển không gian…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-700">
          Chưa chuyển được. Vui lòng thử lại.
        </p>
      ) : null}
    </div>
  );
}
