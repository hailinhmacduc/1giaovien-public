import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "./query-keys.js";

export function invalidateHomeroomClasses(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: queryKeys.homeroomClasses });
}

export function invalidateToolkitLessons(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: queryKeys.toolkitLessonsRoot });
}
