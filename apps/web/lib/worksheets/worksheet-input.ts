import {
  parseWorksheetCreationSettings,
  type WorksheetCreationSettings,
  type ParseResult,
} from "@soanday/domain";

export function parseWorksheetPlanRequest(input: unknown): ParseResult<WorksheetCreationSettings> {
  return parseWorksheetCreationSettings(input);
}
