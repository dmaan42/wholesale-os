/**
 * Server-side switches, all OFF unless the operator turns one on.
 * Users never see or set these. Example: WHOLESALEOS_FEATURE_DATA=true
 */
export type Feature =
  | "data"
  | "dialer"
  | "email"
  | "sms"
  | "mail"
  | "drive"
  | "followups"
  | "dispo";

export const ALL_FEATURES: Feature[] = [
  "data",
  "dialer",
  "email",
  "sms",
  "mail",
  "drive",
  "followups",
  "dispo",
];

export function featureEnabled(feature: Feature): boolean {
  return process.env[`WHOLESALEOS_FEATURE_${feature.toUpperCase()}`] === "true";
}

export function requireFeature(feature: Feature): void {
  if (featureEnabled(feature)) return;
  const err = new Error("This tool isn't turned on yet.") as Error & {
    status?: number;
  };
  err.status = 503;
  throw err;
}
