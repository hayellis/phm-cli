import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFile, stat, writeFile } from "node:fs/promises";
import { VERSION } from "../src/version.js";
import {
  CHECK_INTERVAL_MS,
  PACKAGE_NAME,
  cacheFile,
  checkForUpdates,
  compareVersions,
  fetchLatestVersion,
  installKind,
  updateCommandFor,
  LATEST_RELEASE_API,
  isStale,
  readCache,
  refreshCache,
  updateChecksEnabled,
  updateNotice,
} from "../src/update.js";
import { tempDir } from "./helpers.js";

const now = new Date("2026-12-15T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

describe("VERSION", () => {
  it("matches package.json, which the release workflow checks against the tag", async () => {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
    expect(PACKAGE_NAME).toBe(pkg.name);
  });
});

describe("compareVersions", () => {
  it.each([
    ["0.1.0", "0.1.0", 0],
    ["0.2.0", "0.1.9", 1],
    ["0.10.0", "0.9.0", 1],
    ["1.0.0", "1.0.1", -1],
    ["1.0.0-rc.1", "1.0.0", -1],
    ["1.0.0", "1.0.0-rc.1", 1],
    ["1.0.0-rc.1", "1.0.0-rc.2", -1],
  ])("%s vs %s", (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
  });
});

describe("fetchLatestVersion", () => {
  const fetchReturning = (status: number, body: unknown) => {
    const urls: string[] = [];
    const fn = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    return Object.assign(fn, { urls });
  };

  it("reads the latest release tag from GitHub's public API", async () => {
    const f = fetchReturning(200, { tag_name: "v0.3.0" });
    await expect(fetchLatestVersion(f)).resolves.toBe("0.3.0");
    expect(f.urls).toEqual([LATEST_RELEASE_API]);
  });

  it("rejects HTTP errors and tags that aren't plain versions, so they never reach npm or mise", async () => {
    await expect(fetchLatestVersion(fetchReturning(403, { message: "rate limited" }))).rejects.toThrow(/HTTP 403/);
    await expect(fetchLatestVersion(fetchReturning(200, { tag_name: "v1.0.0 && rm -rf ~" }))).rejects.toThrow(/Unexpected/);
    await expect(fetchLatestVersion(fetchReturning(200, {}))).rejects.toThrow(/Unexpected/);
  });
});

describe("update cache", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  it("records the latest version privately", async () => {
    await refreshCache(dir, (async () => new Response(JSON.stringify({ tag_name: "v0.3.0" }))) as typeof fetch, now);
    expect(await readCache(dir)).toEqual({ checkedAt: now.toISOString(), latest: "0.3.0" });
    if (process.platform !== "win32") expect((await stat(cacheFile(dir))).mode & 0o777).toBe(0o600);
  });

  it("records a failed check so it isn't retried on every run", async () => {
    await refreshCache(dir, (async () => { throw new Error("offline"); }) as typeof fetch, now);
    expect(await readCache(dir)).toEqual({ checkedAt: now.toISOString(), latest: null });
  });

  it("ignores a corrupt or tampered cache", async () => {
    await writeFile(cacheFile(dir), "not json");
    expect(await readCache(dir)).toBeNull();
    await writeFile(cacheFile(dir), JSON.stringify({ checkedAt: now.toISOString(), latest: "9.9.9; evil" }));
    expect(await readCache(dir)).toEqual({ checkedAt: now.toISOString(), latest: null });
  });
});

describe("isStale", () => {
  it("is stale without a cache, after the interval, or with a future timestamp", () => {
    expect(isStale(null, now)).toBe(true);
    expect(isStale({ checkedAt: hoursAgo(1), latest: null }, now)).toBe(false);
    expect(isStale({ checkedAt: hoursAgo(CHECK_INTERVAL_MS / 3_600_000), latest: null }, now)).toBe(true);
    expect(isStale({ checkedAt: hoursAgo(-48), latest: null }, now)).toBe(true);
    expect(isStale({ checkedAt: "garbage", latest: null }, now)).toBe(true);
  });
});

describe("updateNotice", () => {
  it("only mentions a newer version", () => {
    expect(updateNotice("0.1.0", { checkedAt: hoursAgo(1), latest: "0.2.0" })).toMatch(/0\.2\.0 is available .*phm-cli update/);
    expect(updateNotice("0.2.0", { checkedAt: hoursAgo(1), latest: "0.2.0" })).toBeNull();
    expect(updateNotice("0.3.0", { checkedAt: hoursAgo(1), latest: "0.2.0" })).toBeNull();
    expect(updateNotice("0.1.0", { checkedAt: hoursAgo(1), latest: null })).toBeNull();
    expect(updateNotice("0.1.0", null)).toBeNull();
  });
});

describe("updateChecksEnabled", () => {
  it("is off outside a terminal, in CI and when opted out", () => {
    expect(updateChecksEnabled({}, true)).toBe(true);
    expect(updateChecksEnabled({}, false)).toBe(false);
    expect(updateChecksEnabled({ CI: "true" }, true)).toBe(false);
    expect(updateChecksEnabled({ PHM_NO_UPDATE_CHECK: "1" }, true)).toBe(false);
    expect(updateChecksEnabled({ PHM_NO_UPDATE_CHECK: "0" }, true)).toBe(true);
  });
});

describe("installKind / updateCommandFor", () => {
  const mise = "/home/me/.local/share/mise/installs";
  it.each([
    [`${mise}/npm-hayellis-phm-cli/0.2.0/node_modules/@hayellis/phm-cli/dist/update.js`, "mise-npm", ["mise", ["upgrade", "npm:@hayellis/phm-cli"]]],
    [`${mise}/github-hayellis-phm-cli/0.3.0/phm-cli`, "mise-github", ["mise", ["upgrade", "github:hayellis/phm-cli"]]],
    ["/usr/lib/node_modules/@hayellis/phm-cli/dist/update.js", "npm", [expect.stringMatching(/^npm/), ["install", "--global", "@hayellis/phm-cli@0.3.0"]]],
    [`${mise}/node/24.24.0/lib/node_modules/@hayellis/phm-cli/dist/update.js`, "npm", [expect.stringMatching(/^npm/), ["install", "--global", "@hayellis/phm-cli@0.3.0"]]],
    ["/home/me/Projects/phm-cli/dist/update.js", "other", null],
    ["/home/me/Downloads/phm-cli.mjs", "other", null],
  ])("%s is %s", (file, kind, command) => {
    expect(installKind(file)).toBe(kind);
    expect(updateCommandFor(installKind(file), "0.3.0")).toEqual(command);
  });
});

describe("checkForUpdates", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  const run = async (env: NodeJS.ProcessEnv = {}, isTTY = true) => {
    const printed: string[] = [];
    const started: string[] = [];
    await checkForUpdates({
      current: "0.1.0",
      configDir: dir,
      env,
      isTTY,
      now,
      print: (l) => printed.push(l),
      startCheck: (d) => started.push(d),
    });
    return { printed, started };
  };

  it("starts a background check when there is no cache", async () => {
    expect(await run()).toEqual({ printed: [], started: [dir] });
  });

  it("prints the cached notice without re-checking while fresh", async () => {
    await writeFile(cacheFile(dir), JSON.stringify({ checkedAt: hoursAgo(1), latest: "0.2.0" }));
    const { printed, started } = await run();
    expect(printed).toHaveLength(1);
    expect(started).toEqual([]);
  });

  it("prints the notice and re-checks once stale", async () => {
    await writeFile(cacheFile(dir), JSON.stringify({ checkedAt: hoursAgo(25), latest: "0.2.0" }));
    const { printed, started } = await run();
    expect(printed).toHaveLength(1);
    expect(started).toEqual([dir]);
  });

  it("does nothing when disabled", async () => {
    expect(await run({ PHM_NO_UPDATE_CHECK: "1" })).toEqual({ printed: [], started: [] });
    expect(await run({}, false)).toEqual({ printed: [], started: [] });
  });
});
