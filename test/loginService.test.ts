import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { HttpClient } from "../src/http.js";
import { LoginService, PhmLoginError, parseVerificationCode } from "../src/auth/loginService.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { IDENTITY_CLIENT_ID } from "../src/config.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("LoginService", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let mock: ReturnType<typeof mockFetch>;
  let store: TokenStore;
  let service: LoginService;

  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir());
    mock = mockFetch();
    store = new TokenStore(dir);
    const http = new HttpClient({ baseUrl: "https://phmdigital.se", fetch: mock.fetch });
    service = new LoginService(http, store, { identityClientId: IDENTITY_CLIENT_ID, defaultCondominiumId: 1234 });
  });
  afterEach(() => cleanup());

  it("skips the OTP step with a trusted device and exchanges the authorization code", async () => {
    await store.saveTrustedDevice("device-123");
    mock.reply(201, {
      id: "session-1",
      status: "AUTHORIZATION_CODE_CREATED",
      otpData: { otpDeliveryChannel: "SMS", authorizationCode: "auth-code", identityToken: "identity-token" },
      authorizationCode: "auth-code",
      identityToken: "identity-token",
    });
    mock.reply(200, [
      { type: "CONDOMINIUM", id: 1234, name: "Brf Example" },
      { type: "MEMBER", id: 1234, name: "Brf Example" },
    ]);
    mock.reply(201, { accessToken: "access", refreshToken: "refresh" });
    const getOtp = vi.fn();

    const result = await service.login({ email: "user@example.com", password: "secret", getOtp });

    expect(getOtp).not.toHaveBeenCalled();
    expect(result.condominiumId).toBe(1234);
    expect(mock.captured.map((r) => r.path)).toEqual([
      "/identity/v1/otp/session",
      "/identity/v1/users/me/organizations",
      "/api/token",
    ]);
    const [session, orgs, token] = mock.captured;
    expect(session!.headers.get("cookie")).toBe("trusted_device=device-123");
    expect(session!.headers.get("accept-language")).toBe("se");
    expect(session!.body).toEqual({ email: "user@example.com", password: "secret", client_id: IDENTITY_CLIENT_ID });
    expect(orgs!.headers.get("authorization")).toBe("Bearer identity-token");
    expect(token!.body).toEqual({ code: "auth-code" });

    const stored = await store.getTokens();
    expect(stored).toMatchObject({ accessToken: "access", refreshToken: "refresh", condominiumId: 1234 });
  });

  it("prompts for the OTP, forwards session cookies and persists the trusted_device cookie", async () => {
    mock.reply(
      201,
      { id: "session-2", status: "OTP_SENT", otpData: { otpDeliveryChannel: "SMS" } },
      { "Set-Cookie": "AWSALB=lb-1; Path=/" },
    );
    mock.reply(
      201,
      { id: "session-2", status: "AUTHORIZATION_CODE_CREATED", authorizationCode: "code-2" },
      { "Set-Cookie": "trusted_device=new-device; Path=/; HttpOnly" },
    );
    mock.reply(201, { accessToken: "access-2", refreshToken: "refresh-2" });
    const getOtp = vi.fn().mockResolvedValue(" 123456 ");

    const result = await service.login({ email: "u@x.se", password: "pw", condominiumId: 42, getOtp, rememberDevice: true });

    expect(getOtp).toHaveBeenCalledWith({ deliveryChannel: "SMS" });
    expect(result.condominiumId).toBe(42);
    const verify = mock.captured[1]!;
    expect(verify.path).toBe("/identity/v1/otp/session/session-2/authorization-code");
    expect(verify.headers.get("cookie")).toBe("AWSALB=lb-1");
    expect(verify.body).toEqual({ email: "u@x.se", password: "pw", otp: "123456", rememberDevice: true, client_id: IDENTITY_CLIENT_ID });
    expect(await store.getTrustedDevice()).toBe("new-device");
    expect((await store.getTokens())?.condominiumId).toBe(42);
  });

  it("falls back to the first condominium when the default isn't available", async () => {
    mock.reply(201, { id: "s", authorizationCode: "c", identityToken: "idt" });
    mock.reply(200, [{ type: "CONDOMINIUM", id: 7, name: "Brf Other" }]);
    mock.reply(201, { accessToken: "a", refreshToken: "r" });

    const result = await service.login({ email: "e", password: "p", getOtp: vi.fn() });
    expect(result.condominiumId).toBe(7);
  });

  it.each([
    [401, "incorrect email or password"],
    [403, "user not found or inactive"],
    [410, "OTP code has expired"],
    [500, "HTTP 500"],
  ])("maps HTTP %i to a readable error", async (status, message) => {
    mock.reply(status, { message: "nope" });
    const err = await service.login({ email: "e", password: "p", getOtp: vi.fn() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhmLoginError);
    expect((err as PhmLoginError).message).toContain(message);
    expect((err as PhmLoginError).message).toContain("nope");
    expect((err as PhmLoginError).status).toBe(status);
  });

  it("errors when OTP verification returns no authorization code", async () => {
    mock.reply(201, { id: "s", status: "OTP_SENT" });
    mock.reply(201, { id: "s", status: "OTP_SENT" });
    await expect(service.login({ email: "e", password: "p", getOtp: async () => "1" })).rejects.toThrow(
      /did not return an authorization code \(status: OTP_SENT\)/,
    );
  });

  it("exchangeCode keeps the previous refresh token when the response has none", async () => {
    await store.saveTokens({ accessToken: "old", refreshToken: "keep-me" }, 1);
    mock.reply(201, { accessToken: "new" });
    await service.exchangeCode("abc");
    const stored = JSON.parse(await readFile(store.tokenFile, "utf8"));
    expect(stored).toMatchObject({ accessToken: "new", refreshToken: "keep-me", condominiumId: 1 });
  });
});

describe("parseVerificationCode", () => {
  it("returns a bare code unchanged", () => {
    expect(parseVerificationCode(" abc123 ")).toEqual({ code: "abc123", condominiumId: null });
  });

  it("extracts the last path segment and organization from a URL", () => {
    expect(parseVerificationCode("https://phmdigital.se/verify/xyz789/?organization=1234")).toEqual({
      code: "xyz789",
      condominiumId: 1234,
    });
  });
});
