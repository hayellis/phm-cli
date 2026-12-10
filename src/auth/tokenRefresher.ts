import type { HttpClient } from "../http.js";
import type { TokenResponse } from "./models.js";
import { PhmAuthError } from "./errors.js";
import { type TokenStore, jwtExpiresAt, parseJwtMetadata } from "./tokenStore.js";

const REFRESH_PATH = "/api/token/refresh";
/** Refresh this long before the access token actually expires. */
const EXPIRY_BUFFER_MS = 60_000;

export interface GetTokenOptions {
  /** Refresh even if the cached token looks valid (the API answered 401). */
  forceRefresh?: boolean;
  /** The token that just failed; if the cache already holds a newer one, that is returned instead. */
  failedAccessToken?: string;
}

/** Hands out a valid access token, refreshing it with the refresh token when it is (nearly) expired. */
export class TokenRefresher {
  private inFlight: Promise<string> | null = null;

  constructor(
    private readonly http: HttpClient,
    private readonly store: TokenStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns null when no login is cached. */
  async getValidAccessToken(options: GetTokenOptions = {}): Promise<string | null> {
    const tokens = await this.store.getTokens();
    if (!tokens) return null;
    if (options.forceRefresh && options.failedAccessToken && tokens.accessToken !== options.failedAccessToken) {
      return tokens.accessToken;
    }
    if (!options.forceRefresh && !this.isExpired(tokens.accessToken, EXPIRY_BUFFER_MS)) return tokens.accessToken;
    if (!tokens.refreshToken) return tokens.accessToken;

    // Concurrent callers share one refresh request.
    this.inFlight ??= this.refresh(tokens.refreshToken, tokens.condominiumId ?? null).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async refresh(refreshToken: string, condominiumId: number | null): Promise<string> {
    const refreshExpires = jwtExpiresAt(parseJwtMetadata(refreshToken));
    if (refreshExpires && refreshExpires.getTime() <= this.now()) {
      throw new PhmAuthError(`Your login expired at ${refreshExpires.toISOString()}. Run 'phm-cli login'.`);
    }

    const response = await this.http.request(REFRESH_PATH, {
      body: { refreshToken },
      bearerToken: refreshToken,
      timeoutMs: 30_000,
    });
    if (!response.ok) {
      throw new PhmAuthError(
        `Refreshing the login failed with HTTP ${response.status}. Run 'phm-cli login'.`,
        response.status,
      );
    }
    const tokens = (await response.json()) as TokenResponse | null;
    if (!tokens?.accessToken) throw new PhmAuthError("Empty response when refreshing the login. Run 'phm-cli login'.");
    await this.store.saveTokens(tokens, condominiumId);
    return tokens.accessToken;
  }

  /** Opaque (non-JWT) tokens are treated as valid; the API's 401 triggers a refresh for them. */
  private isExpired(token: string, bufferMs: number): boolean {
    const expires = jwtExpiresAt(parseJwtMetadata(token));
    return expires !== null && this.now() + bufferMs >= expires.getTime();
  }
}
