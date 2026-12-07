export type Severity = "error" | "warning" | "info";
export interface QualityIssue {
  ruleKey: string; severity: Severity; targetPath: string;
  messageVi: string; rationaleVi: string; suggestedAction?: string;
}
export interface QualityResult {
  score: number; breakdown: Record<string, number>; issues: QualityIssue[];
}
