import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceSupabase } from "../supabase/service.js";
import {
  INTAKE_COLUMNS,
  SlideIntakeServiceError,
  slideIntakeDto,
  type SlideIntakeDto,
  type SlideIntakeRow,
} from "./slide-intake-upload.js";

/**
 * Read side of an uploaded source file. AI Slide Canvas polls this while the
 * worker (`analyze-slide-intake`) extracts the file's text; the studio then
 * builds a deck from `slide_intakes.extracted_text`.
 */
export interface SlideIntakeLifecycleDependencies {
  loadOwned(intakeId: string, userId: string): Promise<SlideIntakeRow | null>;
}

function throwIfError(error: { message?: string } | null): void {
  if (error) throw new Error(error.message ?? "slide_intake_database_error");
}

function productionDependencies(serviceDb: SupabaseClient = createServiceSupabase()): SlideIntakeLifecycleDependencies {
  return {
    async loadOwned(intakeId, userId) {
      const result = await serviceDb.from("slide_intakes").select(INTAKE_COLUMNS)
        .eq("id", intakeId)
        .eq("owner_user_id", userId)
        .maybeSingle();
      throwIfError(result.error);
      return result.data as SlideIntakeRow | null;
    },
  };
}

export async function getSlideIntake(
  userId: string,
  intakeId: string,
  provided?: SlideIntakeLifecycleDependencies,
): Promise<SlideIntakeDto> {
  const dependencies = provided ?? productionDependencies();
  const row = await dependencies.loadOwned(intakeId, userId);
  if (!row) throw new SlideIntakeServiceError("not_found");
  return slideIntakeDto(row);
}
