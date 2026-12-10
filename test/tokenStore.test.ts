import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { TokenStore, jwtExpiresAt, parseJwtMetadata } from "../src/auth/tokenStore.js";
import { defaultConfigDir } from "../src/config.js";
import { fakeJwt, tempDir } from "./helpers.js";

describe("TokenStore", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  it("returns null when nothing is cached", async () => {
    const store = new TokenStore(path.join(dir, "missing"));
    expect(await store.getTokens()).toBeNull();
    expect(await store.getTrustedDevice()).toBeNull();
  });

  it("writes owner-only files in the C# StoredTokens format", async () => {
    const store = new TokenStore(path.join(dir, "phm-digital"));
    await store.saveTokens({ accessToken: "a", refreshToken: "r" }, 1234);
    await store.saveTrustedDevice("dev");
    if (process.platform !== "win32") {
      expect((await stat(store.tokenFile)).mode & 0o777).toBe(0o600);
      expect((await stat(store.trustedDeviceFile)).mode & 0o777).toBe(0o600);
    }
    const stored = await store.getTokens();
    expect(Object.keys(stored!)).toEqual(["accessToken", "refreshToken", "condominiumId", "updatedAt"]);
    expect(stored).toMatchObject({ accessToken: "a", refreshToken: "r", condominiumId: 1234 });
  });

  it("reads a tokens.json written by the C# tool", async () => {
    const store = new TokenStore(dir);
    await writeFile(
      store.tokenFile,
      JSON.stringify({ accessToken: "a", refreshToken: null, condominiumId: 5, updatedAt: "2026-01-01T00:00:00+00:00" }),
    );
    expect(await store.getTokens()).toEqual({
      accessToken: "a",
      refreshToken: null,
      condominiumId: 5,
      updatedAt: "2026-01-01T00:00:00+00:00",
    });
  });
});

describe("parseJwtMetadata", () => {
  it("decodes the payload of a JWT", () => {
    const meta = parseJwtMetadata(fakeJwt({ exp: 1_800_000_000, type: "access" }));
    expect(meta).toMatchObject({ exp: 1_800_000_000, type: "access" });
    expect(jwtExpiresAt(meta)?.toISOString()).toBe("2027-01-15T08:00:00.000Z");
  });

  it("returns null for opaque tokens", () => {
    expect(parseJwtMetadata("opaque-token")).toBeNull();
    expect(parseJwtMetadata("a.!!!.c")).toBeNull();
    expect(parseJwtMetadata(undefined)).toBeNull();
  });
});

describe("defaultConfigDir", () => {
  it("honours XDG_CONFIG_HOME", () => {
    expect(defaultConfigDir({ XDG_CONFIG_HOME: "/x" })).toBe("/x/phm-digital");
  });
});
