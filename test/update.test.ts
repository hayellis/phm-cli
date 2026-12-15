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
  isStale,
  readCache,
  refreshCache,
  updateChecksEnabled,
  updateNotice,
  type RunFn,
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
  const runReturning = (out: string): RunFn & { calls: string[][] } => {
    const calls: string[][] = [];
    const run = async (_cmd: string, args: string[]) => {
      calls.push(args);
      return out;
    };
    return Object.assign(run, { calls });
  };

  it("asks npm for the package's version", async () => {
    const run = runReturning('"0.2.0"\n');
    await expect(fetchLatestVersion(run)).resolves.toBe("0.2.0");
    expect(run.calls).toEqual([["view", PACKAGE_NAME, "version", "--json", "--@hayellis:registry=https://npm.pkg.github.com"]]);
  });

  it("rejects output that isn't a plain version, so it never reaches npm install", async () => {
    await expect(fetchLatestVersion(runReturning('"1.0.0 && rm -rf ~"'))).rejects.toThrow(/Unexpected version/);
    await expect(fetchLatestVersion(runReturning("{}"))).rejects.toThrow(/Unexpected version/);
  });
});

describe("update cache", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  it("records the latest version privately", async () => {
    await refreshCache(dir, async () => '"0.3.0"', now);
    expect(await readCache(dir)).toEqual({ checkedAt: now.toISOString(), latest: "0.3.0" });
    if (process.platform !== "win32") expect((await stat(cacheFile(dir))).mode & 0o777).toBe(0o600);
  });

  it("records a failed check so it isn't retried on every run", async () => {
    await refreshCache(dir, async () => { throw new Error("E401"); }, now);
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

describe("installKind", () => {
  it("tells mise, npm and source installs apart", () => {
    expect(installKind("/home/me/.local/share/mise/installs/npm-hayellis-phm-cli/0.2.0/node_modules/@hayellis/phm-cli/dist/update.js")).toBe("mise");
    expect(installKind("/usr/lib/node_modules/@hayellis/phm-cli/dist/update.js")).toBe("npm");
    expect(installKind("/home/me/.local/share/mise/installs/node/24.24.0/lib/node_modules/@hayellis/phm-cli/dist/update.js")).toBe("npm");
    expect(installKind("/home/me/Projects/phm-cli/dist/update.js")).toBe("source");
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
