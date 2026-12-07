"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { RefreshCw } from "./ui/icons.js";

/** Forces mounted data surfaces to refetch without making background polling global. */
export function RefreshDataButton() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try {
      await queryClient.invalidateQueries({ refetchType: "active" });
      router.refresh();
    } finally {
      setRefreshing(false);
    }
  }

  return <button
    type="button"
    onClick={() => void refresh()}
    disabled={refreshing}
    aria-label="Làm mới dữ liệu"
    title="Làm mới dữ liệu"
    className="flex h-10 w-10 items-center justify-center rounded-full text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-60"
  >
    <RefreshCw className={`h-5 w-5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
  </button>;
}
