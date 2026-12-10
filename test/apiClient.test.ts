import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhmApiError, PhmClient, withQuery } from "../src/api/client.js";
import { PhmAuthError } from "../src/auth/errors.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { HttpClient } from "../src/http.js";
import { fakeJwt, mockFetch, tempDir } from "./helpers.js";

const NOW = Date.parse("2026-12-11T00:00:00Z");
const jwt = (type: string, expIso: string) => fakeJwt({ type, exp: Date.parse(expIso) / 1000 });
const VALID_ACCESS = jwt("access", "2026-12-11T00:10:00Z");
const NEARLY_EXPIRED_ACCESS = jwt("access", "2026-12-11T00:00:30Z");
const VALID_REFRESH = jwt("refresh", "2026-12-11T12:00:00Z");

describe("PhmClient + TokenRefresher", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let mock: ReturnType<typeof mockFetch>;
  let store: TokenStore;
  let client: PhmClient;

  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir());
    mock = mockFetch();
    store = new TokenStore(dir);
    const http = new HttpClient({ baseUrl: "https://phmdigital.se", fetch: mock.fetch });
    client = new PhmClient(http, new TokenRefresher(http, store, () => NOW));
  });
  afterEach(() => cleanup());

  it("sends the cached access token when it is still valid", async () => {
    await store.saveTokens({ accessToken: VALID_ACCESS, refreshToken: VALID_REFRESH }, 1234);
    mock.reply(200, { name: "Brf" });

    expect(await client.get("/api/condominium/1234")).toEqual({ name: "Brf" });
    expect(mock.captured).toHaveLength(1);
    expect(mock.captured[0]!.headers.get("authorization")).toBe(`Bearer ${VALID_ACCESS}`);
    expect(mock.captured[0]!.headers.get("accept-language")).toBe("se");
  });

  it("refreshes a token that expires within a minute before calling the API", async () => {
    await store.saveTokens({ accessToken: NEARLY_EXPIRED_ACCESS, refreshToken: VALID_REFRESH }, 1234);
    mock.reply(201, { accessToken: "new-access" });
    mock.reply(200, []);

    await client.get("/api/me/condominiums");

    const [refresh, call] = mock.captured;
    expect(refresh!.path).toBe("/api/token/refresh");
    expect(refresh!.headers.get("authorization")).toBe(`Bearer ${VALID_REFRESH}`);
    expect(refresh!.body).toEqual({ refreshToken: VALID_REFRESH });
    expect(call!.headers.get("authorization")).toBe("Bearer new-access");
    expect(await store.getTokens()).toMatchObject({ accessToken: "new-access", refreshToken: VALID_REFRESH, condominiumId: 1234 });
  });

  it("on 401 forces one refresh and retries the request once", async () => {
    await store.saveTokens({ accessToken: VALID_ACCESS, refreshToken: VALID_REFRESH });
    mock.reply(401);
    mock.reply(201, { accessToken: "new-access", refreshToken: "new-refresh" });
    mock.reply(200, { ok: true });

    const res = await client.request("/api/x", { method: "POST", body: { a: 1 } });

    expect(res.status).toBe(200);
    expect(mock.captured.map((r) => r.path)).toEqual(["/api/x", "/api/token/refresh", "/api/x"]);
    expect(mock.captured[2]!.headers.get("authorization")).toBe("Bearer new-access");
    expect(mock.captured[2]!.body).toEqual({ a: 1 });
  });

  it("returns the second 401 instead of looping", async () => {
    await store.saveTokens({ accessToken: VALID_ACCESS, refreshToken: VALID_REFRESH });
    mock.reply(401);
    mock.reply(201, { accessToken: "new-access" });
    mock.reply(401, { message: "denied" });

    await expect(client.get("/api/x")).rejects.toThrow(PhmApiError);
    expect(mock.captured).toHaveLength(3);
  });

  it("shares one refresh between concurrent requests", async () => {
    await store.saveTokens({ accessToken: NEARLY_EXPIRED_ACCESS, refreshToken: VALID_REFRESH });
    mock.reply(201, { accessToken: "new-access" });
    mock.reply(200, 1);
    mock.reply(200, 2);

    await Promise.all([client.get("/api/a"), client.get("/api/b")]);
    expect(mock.captured.filter((r) => r.path === "/api/token/refresh")).toHaveLength(1);
  });

  it("asks for a new login when the refresh token has expired", async () => {
    await store.saveTokens({ accessToken: NEARLY_EXPIRED_ACCESS, refreshToken: jwt("refresh", "2026-12-10T00:00:00Z") });
    await expect(client.get("/api/x")).rejects.toThrow(/Run 'phm-cli login'/);
    expect(mock.captured).toHaveLength(0);
  });

  it("errors when not logged in", async () => {
    await expect(client.get("/api/x")).rejects.toBeInstanceOf(PhmAuthError);
  });

  it("uses seed tokens from the environment when nothing is cached", async () => {
    const seeded = new TokenStore(dir, { accessToken: VALID_ACCESS, refreshToken: null, condominiumId: 1 });
    const http = new HttpClient({ baseUrl: "https://phmdigital.se", fetch: mock.fetch });
    mock.reply(200, {});
    await new PhmClient(http, new TokenRefresher(http, seeded, () => NOW)).get("/api/x");
    expect(mock.captured[0]!.headers.get("authorization")).toBe(`Bearer ${VALID_ACCESS}`);
  });

  it("refuses to send credentials to another host", async () => {
    await store.saveTokens({ accessToken: VALID_ACCESS, refreshToken: VALID_REFRESH });
    await expect(client.get("https://evil.example/steal")).rejects.toThrow(/Refusing to call/);
    expect(mock.captured).toHaveLength(0);
  });
});

describe("withQuery", () => {
  it("encodes repeated keys and skips undefined", () => {
    expect(withQuery("/api/e", { filter: ["type eq NEWS", "status eq PUBLISHED"], limit: 5, x: undefined })).toBe(
      "/api/e?filter=type+eq+NEWS&filter=status+eq+PUBLISHED&limit=5",
    );
    expect(withQuery("/api/e?a=1", [["b", "2"]])).toBe("/api/e?a=1&b=2");
    expect(withQuery("/api/e", [])).toBe("/api/e");
  });
});
