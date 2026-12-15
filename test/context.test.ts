import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhmAuthError } from "../src/auth/errors.js";
import { loadOptions } from "../src/config.js";
import { createContext, resolveCondominiumId } from "../src/context.js";
import { tempDir } from "./helpers.js";

describe("resolveCondominiumId", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  const context = (env: NodeJS.ProcessEnv = {}) => createContext({ ...loadOptions(env), configDir: dir });

  it("prefers the flag, then $PHM_CONDOMINIUM_ID, then the login choice", async () => {
    const ctx = context({ PHM_CONDOMINIUM_ID: "20" });
    await ctx.store.saveTokens({ accessToken: "a", refreshToken: "r" }, 30);
    expect(await resolveCondominiumId(ctx, 10)).toBe(10);
    expect(await resolveCondominiumId(ctx)).toBe(20);
    expect(await resolveCondominiumId(context())).toBe(30);
  });

  it("has no built-in default", async () => {
    expect(loadOptions({})).not.toHaveProperty("defaultCondominiumId");
    await expect(resolveCondominiumId(context())).rejects.toBeInstanceOf(PhmAuthError);
  });
});
