export interface SystemCertificationLifecycleState {
  editionContentStatus: unknown;
  ingestionStatus: unknown;
  ingestionStage: unknown;
}

export function isSystemCertificationLifecycleEligible(state: SystemCertificationLifecycleState): boolean {
  return (state.editionContentStatus === "processing"
      && state.ingestionStatus === "review"
      && state.ingestionStage === "structure_review")
    || (state.editionContentStatus === "review"
      && state.ingestionStatus === "completed"
      && state.ingestionStage === "completed");
}
