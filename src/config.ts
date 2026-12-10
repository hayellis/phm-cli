import os from "node:os";
import path from "node:path";

export interface PhmOptions {
  baseUrl: string;
  identityClientId: string;
  /** $PHM_CONDOMINIUM_ID, falling back to 1234. */
  defaultCondominiumId: number;
  /** $PHM_CONDOMINIUM_ID only (undefined when unset), so callers can prefer the logged-in condominium. */
  envCondominiumId?: number;
  email?: string;
  password?: string;
  /** Seed tokens ($PHM_ACCESS_TOKEN / $PHM_REFRESH_TOKEN), used when no tokens.json is cached. */
  accessToken?: string;
  refreshToken?: string;
  /** Directory holding tokens.json and trusted-device (shared with the C# `phm` tool). */
  configDir: string;
  verbose: boolean;
}

/** Public OAuth client id of the PHM Digital web app's identity service. */
export const IDENTITY_CLIENT_ID = "8WYlTLAa7nDuHTyJG1saeDA59iCMyHNwd3eAR9cm";
export const DEFAULT_BASE_URL = "https://phmdigital.se";
export const DEFAULT_CONDOMINIUM_ID = 1234;

export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "phm-digital");
}

export function loadOptions(env: NodeJS.ProcessEnv = process.env): PhmOptions {
  const condo = Number.parseInt(env.PHM_CONDOMINIUM_ID ?? "", 10);
  return {
    baseUrl: env.PHM_BASE_URL || DEFAULT_BASE_URL,
    identityClientId: IDENTITY_CLIENT_ID,
    defaultCondominiumId: Number.isFinite(condo) ? condo : DEFAULT_CONDOMINIUM_ID,
    envCondominiumId: Number.isFinite(condo) ? condo : undefined,
    email: env.PHM_EMAIL || undefined,
    password: env.PHM_PASSWORD || undefined,
    accessToken: env.PHM_ACCESS_TOKEN || undefined,
    refreshToken: env.PHM_REFRESH_TOKEN || undefined,
    configDir: defaultConfigDir(env),
    verbose: env.PHM_VERBOSE === "1" || env.PHM_LOGIN_VERBOSE === "1",
  };
}
