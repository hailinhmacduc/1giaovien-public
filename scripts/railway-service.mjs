export const WORKER_PROFILES = ["all", "fast", "authoring", "media", "render", "textbook"];

export function normalizeRailwayServiceName(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function isRailwayWorkerService(value) {
  const serviceName = normalizeRailwayServiceName(value);
  return serviceName === "worker" || serviceName.endsWith("-worker");
}

export function parseRailwayWorkerProfile(value) {
  if (value === undefined || value === "") return "all";
  if (WORKER_PROFILES.includes(value)) return value;
  throw new Error(`invalid WORKER_PROFILE '${value}'`);
}

export function resolveRailwayWorkerProfile(serviceName, value) {
  const normalizedServiceName = normalizeRailwayServiceName(serviceName);
  if (normalizedServiceName !== "worker" && (value === undefined || value === "")) {
    throw new Error(`WORKER_PROFILE is required for dedicated worker service '${normalizedServiceName}'`);
  }
  return parseRailwayWorkerProfile(value);
}

export function shouldBootstrapTextbookOcr(profile) {
  return profile === "all" || profile === "textbook";
}
