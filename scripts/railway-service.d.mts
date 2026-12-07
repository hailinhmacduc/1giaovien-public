export type RailwayWorkerProfile = "all" | "fast" | "authoring" | "media" | "render" | "textbook";

export const WORKER_PROFILES: RailwayWorkerProfile[];
export function normalizeRailwayServiceName(value: unknown): string;
export function isRailwayWorkerService(value: unknown): boolean;
export function parseRailwayWorkerProfile(value: string | undefined): RailwayWorkerProfile;
export function resolveRailwayWorkerProfile(serviceName: unknown, value: string | undefined): RailwayWorkerProfile;
export function shouldBootstrapTextbookOcr(profile: RailwayWorkerProfile): boolean;
