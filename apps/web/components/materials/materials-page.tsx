"use client";

import React, { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "../ui/card.js";
import { PageLoadingSkeleton } from "../ui/page-loading-skeleton.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { MaterialLibrary, type MaterialGradeOption, type MaterialListItem, type MaterialStorageInfo, type MaterialSubjectOption } from "./material-library.js";

type MaterialsResponse = { items: MaterialListItem[]; grades: MaterialGradeOption[]; subjects: MaterialSubjectOption[]; storage?: MaterialStorageInfo };

async function fetchMaterials(): Promise<MaterialsResponse> {
  const response = await fetch("/api/materials", { cache: "no-store" });
  if (!response.ok) throw new Error("materials_load_failed");
  return response.json() as Promise<MaterialsResponse>;
}

export function MaterialsPage() {
  const queryClient = useQueryClient();
  const { data, error, isPending } = useQuery({ queryKey: queryKeys.materials, queryFn: fetchMaterials, staleTime: 60_000 });
  const onItemsChanged = useCallback((items: MaterialListItem[]) => {
    queryClient.setQueryData<MaterialsResponse>(queryKeys.materials, (current) => current ? { ...current, items } : current);
  }, [queryClient]);
  const onStorageChanged = useCallback((storage: MaterialStorageInfo) => {
    queryClient.setQueryData<MaterialsResponse>(queryKeys.materials, (current) => current ? { ...current, storage } : current);
  }, [queryClient]);
  return <div className="flex flex-col gap-6">
    <div><h1 className="text-2xl font-semibold text-ink-900">Kho học liệu</h1><p className="mt-1 text-sm text-ink-500">Lưu trữ tài liệu riêng tư và xem bản gốc trực tiếp.</p></div>
    {isPending ? <PageLoadingSkeleton layout="list" label="Đang tải kho học liệu" /> : null}
    {error ? <Card><p role="alert" className="py-6 text-center text-sm text-red-600">Không tải được kho học liệu. Vui lòng tải lại trang.</p></Card> : null}
    {data ? <MaterialLibrary initialItems={data.items} grades={data.grades} subjects={data.subjects} storage={data.storage ?? null} onItemsChanged={onItemsChanged} onStorageChanged={onStorageChanged} /> : null}
  </div>;
}
