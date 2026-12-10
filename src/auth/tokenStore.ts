import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TokenResponse } from "./models.js";

/** On-disk format of tokens.json — identical to the C# tool's `StoredTokens` so both can share it. */
export interface StoredTokens {
  accessToken: string;
  refreshToken?: string | null;
  condominiumId?: number | null;
  updatedAt?: string | null;
}

export interface JwtMetadata {
  iat?: number;
  exp?: number;
  type?: string;
  jti?: string;
}

export class TokenStore {
  readonly tokenFile: string;
  readonly trustedDeviceFile: string;

  /** `seed` is used when no tokens.json exists (e.g. $PHM_ACCESS_TOKEN / $PHM_REFRESH_TOKEN). */
  constructor(
    configDir: string,
    private readonly seed?: StoredTokens,
  ) {
    this.tokenFile = path.join(configDir, "tokens.json");
    this.trustedDeviceFile = path.join(configDir, "trusted-device");
  }

  async getTokens(): Promise<StoredTokens | null> {
    const text = await readIfExists(this.tokenFile);
    if (!text) return this.seed?.accessToken ? { ...this.seed } : null;
    // The C# store writes camelCase but reads case-insensitively; accept PascalCase too.
    const raw = JSON.parse(text) as Record<string, unknown>;
    const get = (key: string) => raw[key] ?? raw[key[0]!.toUpperCase() + key.slice(1)];
    const accessToken = get("accessToken");
    if (typeof accessToken !== "string") return null;
    return {
      accessToken,
      refreshToken: (get("refreshToken") as string | null | undefined) ?? null,
      condominiumId: (get("condominiumId") as number | null | undefined) ?? null,
      updatedAt: (get("updatedAt") as string | null | undefined) ?? null,
    };
  }

  async saveTokens(response: TokenResponse, condominiumId?: number | null): Promise<StoredTokens> {
    const current = await this.getTokens();
    const updated: StoredTokens = {
      accessToken: response.accessToken,
      refreshToken: response.refreshToken?.trim() ? response.refreshToken : (current?.refreshToken ?? null),
      condominiumId: condominiumId ?? current?.condominiumId ?? null,
      updatedAt: new Date().toISOString(),
    };
    await writePrivate(this.tokenFile, JSON.stringify(updated, null, 2));
    return updated;
  }

  /** The identity service's `trusted_device` cookie, which skips the SMS OTP step on later logins. */
  async getTrustedDevice(): Promise<string | null> {
    const value = (await readIfExists(this.trustedDeviceFile))?.trim();
    return value ? value : null;
  }

  async saveTrustedDevice(value: string): Promise<void> {
    await writePrivate(this.trustedDeviceFile, value);
  }
}

/** Decodes a JWT payload without verifying it. Returns null for opaque (non-JWT) tokens. */
export function parseJwtMetadata(token: string | null | undefined): JwtMetadata | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" ? (parsed as JwtMetadata) : null;
  } catch {
    return null;
  }
}

export function jwtExpiresAt(meta: JwtMetadata | null): Date | null {
  return typeof meta?.exp === "number" ? new Date(meta.exp * 1000) : null;
}

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function writePrivate(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, content, { mode: 0o600 });
  if (process.platform !== "win32") await chmod(file, 0o600);
}
