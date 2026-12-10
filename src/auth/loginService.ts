import type { HttpClient } from "../http.js";
import type { PhmOptions } from "../config.js";
import type { OtpSession, TokenResponse, UserOrganizationRef } from "./models.js";
import type { TokenStore } from "./tokenStore.js";

const OTP_BASE_PATH = "/identity/v1/otp";
const TRUSTED_DEVICE_COOKIE = "trusted_device";

export class PhmLoginError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "PhmLoginError";
  }
}

export interface LoginResult {
  condominiumId: number | null;
  organizations: UserOrganizationRef[];
  tokens: TokenResponse;
}

export interface OtpChallenge {
  /** How the code was sent, e.g. "SMS". */
  deliveryChannel: string | null;
}

export interface LoginParams {
  email: string;
  password: string;
  condominiumId?: number;
  rememberDevice?: boolean;
  /** Called when the identity service requires a one-time code; returns the code the user entered. */
  getOtp: (challenge: OtpChallenge) => Promise<string>;
}

/**
 * Email/password login against the PHM identity service:
 * POST /identity/v1/otp/session -> (optional) POST /identity/v1/otp/session/{id}/authorization-code with OTP
 * -> POST /api/token with the authorization code.
 * A remembered device (`trusted_device` cookie) lets the identity service skip the OTP step.
 */
export class LoginService {
  constructor(
    private readonly http: HttpClient,
    private readonly store: TokenStore,
    private readonly options: Pick<PhmOptions, "identityClientId" | "defaultCondominiumId">,
  ) {}

  async login(params: LoginParams): Promise<LoginResult> {
    const { email, password } = params;
    const cookies = new Map<string, string>();
    const trustedDevice = await this.store.getTrustedDevice();
    if (trustedDevice) cookies.set(TRUSTED_DEVICE_COOKIE, trustedDevice);

    let session = await this.post<OtpSession>(
      `${OTP_BASE_PATH}/session`,
      { email, password, client_id: this.options.identityClientId },
      cookies,
    );

    if (!authorizationCode(session)) {
      const otp = (await params.getOtp({ deliveryChannel: session.otpData?.otpDeliveryChannel ?? null })).trim();
      session = await this.post<OtpSession>(
        `${OTP_BASE_PATH}/session/${encodeURIComponent(session.id)}/authorization-code`,
        { email, password, otp, rememberDevice: params.rememberDevice ?? true, client_id: this.options.identityClientId },
        cookies,
      );
      if (!authorizationCode(session)) {
        throw new PhmLoginError(
          `OTP verification did not return an authorization code (status: ${session.status ?? "unknown"}).`,
        );
      }
    }

    return this.complete(session, cookies, params.condominiumId);
  }

  /** Exchanges an authorization/verification code for API tokens and caches them. */
  async exchangeCode(code: string, condominiumId?: number | null): Promise<TokenResponse> {
    const response = await this.http.request("/api/token", { body: { code }, timeoutMs: 30_000 });
    if (!response.ok) throw new PhmLoginError(await describeFailure(response, true), response.status);
    const tokens = (await response.json()) as TokenResponse | null;
    if (!tokens?.accessToken) throw new PhmLoginError("Empty token response from /api/token.");
    await this.store.saveTokens(tokens, condominiumId);
    return tokens;
  }

  private async complete(session: OtpSession, cookies: Map<string, string>, condominiumId?: number): Promise<LoginResult> {
    const trustedDevice = cookies.get(TRUSTED_DEVICE_COOKIE);
    if (trustedDevice) await this.store.saveTrustedDevice(trustedDevice);

    let organizations: UserOrganizationRef[] = [];
    const identityToken = session.identityToken ?? session.otpData?.identityToken;
    if (identityToken) {
      organizations =
        (await this.get<UserOrganizationRef[]>("/identity/v1/users/me/organizations", cookies, identityToken)) ?? [];
    }

    const condominiums = organizations.filter((o) => o.type === "CONDOMINIUM");
    const selected =
      condominiumId ??
      (condominiums.some((c) => c.id === this.options.defaultCondominiumId)
        ? this.options.defaultCondominiumId
        : (condominiums[0]?.id ?? null));

    const tokens = await this.exchangeCode(authorizationCode(session)!, selected);
    return { condominiumId: selected, organizations, tokens };
  }

  private async post<T>(path: string, body: unknown, cookies: Map<string, string>): Promise<T> {
    const result = await this.send<T>(path, { body, cookies });
    if (result == null) throw new PhmLoginError(`Empty response from ${path}.`);
    return result;
  }

  private get<T>(path: string, cookies: Map<string, string>, bearerToken: string): Promise<T | null> {
    return this.send<T>(path, { cookies, bearerToken });
  }

  private async send<T>(
    path: string,
    options: { body?: unknown; cookies: Map<string, string>; bearerToken?: string },
  ): Promise<T | null> {
    const response = await this.http.request(path, options);
    if (!response.ok) throw new PhmLoginError(await describeFailure(response), response.status);
    const text = await response.text();
    return text ? (JSON.parse(text) as T) : null;
  }
}

function authorizationCode(session: OtpSession): string | null {
  return session.authorizationCode ?? session.otpData?.authorizationCode ?? null;
}

async function describeFailure(response: Response, tokenExchange = false): Promise<string> {
  const reason = tokenExchange
    ? `Token exchange failed with HTTP ${response.status}.`
    : (
        {
          400: "Login rejected: incorrect email, password or OTP code.",
          401: "Login rejected: incorrect email or password.",
          403: "Login rejected: user not found or inactive.",
          410: "The OTP code has expired (valid for 10 minutes). Start the login again.",
        } as Record<number, string>
      )[response.status] ?? `Login failed with HTTP ${response.status}.`;
  const detail = (await response.text().catch(() => "")).slice(0, 300).trim();
  return detail ? `${reason} (${detail})` : reason;
}

/** Accepts a bare code or a full verification URL; the URL's `organization` query param selects the condominium. */
export function parseVerificationCode(codeOrUrl: string): { code: string; condominiumId: number | null } {
  let url: URL;
  try {
    url = new URL(codeOrUrl);
  } catch {
    return { code: codeOrUrl.trim(), condominiumId: null };
  }
  const code = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!code) throw new PhmLoginError(`No verification code found in URL '${codeOrUrl}'.`);
  const org = Number.parseInt(url.searchParams.get("organization") ?? "", 10);
  return { code, condominiumId: Number.isFinite(org) ? org : null };
}
