import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readIfExists, writePrivate } from "./fs.js";

/** The published package (GitHub Packages, see README "Releasing"). */
export const PACKAGE_NAME = "@hayellis/phm-cli";
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const STRICT_SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface UpdateCache {
  checkedAt: string;
  latest: string | null;
}

export const cacheFile = (configDir: string) => path.join(configDir, "update-check.json");

/** Runs a command and resolves with its stdout. Injected so tests never spawn npm. */
export type RunFn = (cmd: string, args: string[], timeoutMs: number) => Promise<string>;

export const REGISTRY = "https://npm.pkg.github.com";
export const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
/** Points npm at GitHub Packages for our scope, so users only need the token in ~/.npmrc. */
export const registryArgs = [`--${PACKAGE_NAME.split("/")[0]}:registry=${REGISTRY}`];

export const runCommand: RunFn = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, shell: process.platform === "win32" }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    );
  });

/**
 * Compares x.y.z[-pre] versions: negative if a < b, 0 if equal, positive if a > b.
 * A pre-release sorts before its release; pre-release tags compare as strings.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core = "", pre] = v.split("-", 2);
    return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === undefined) return 1;
  if (pb.pre === undefined) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/**
 * Asks npm for the latest published version. npm uses the user's ~/.npmrc, which already
 * holds the GitHub Packages registry and token needed to install, so no token handling here.
 */
export async function fetchLatestVersion(run: RunFn = runCommand, timeoutMs = 15_000): Promise<string> {
  const out = await run(npmBin, ["view", PACKAGE_NAME, "version", "--json", ...registryArgs], timeoutMs);
  const parsed: unknown = JSON.parse(out);
  const version = Array.isArray(parsed) ? parsed.at(-1) : parsed;
  if (typeof version !== "string" || !STRICT_SEMVER.test(version)) {
    throw new Error(`Unexpected version from the registry: ${out.trim().slice(0, 100)}`);
  }
  return version;
}

export async function readCache(configDir: string): Promise<UpdateCache | null> {
  try {
    const raw = await readIfExists(cacheFile(configDir));
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<UpdateCache>;
    if (typeof data.checkedAt !== "string") return null;
    const latest = typeof data.latest === "string" && STRICT_SEMVER.test(data.latest) ? data.latest : null;
    return { checkedAt: data.checkedAt, latest };
  } catch {
    return null;
  }
}

export async function writeCache(configDir: string, latest: string | null, now = new Date()): Promise<void> {
  await writePrivate(cacheFile(configDir), JSON.stringify({ checkedAt: now.toISOString(), latest }, null, 2) + "\n");
}

/** Checks the registry and records the result; a failed check is recorded too, so it isn't retried on every run. */
export async function refreshCache(configDir: string, run: RunFn = runCommand, now = new Date()): Promise<string | null> {
  let latest: string | null = null;
  try {
    latest = await fetchLatestVersion(run);
  } catch {
    // Offline, not logged in to the registry, or npm missing: try again after the interval.
  }
  await writeCache(configDir, latest, now);
  return latest;
}

export function isStale(cache: UpdateCache | null, now = new Date()): boolean {
  if (!cache) return true;
  const checked = Date.parse(cache.checkedAt);
  return !Number.isFinite(checked) || now.getTime() - checked >= CHECK_INTERVAL_MS || checked > now.getTime();
}

/** The one-line notice for a newer cached version, or null. */
export function updateNotice(current: string, cache: UpdateCache | null): string | null {
  if (!cache?.latest || compareVersions(cache.latest, current) <= 0) return null;
  return `phm-cli ${cache.latest} is available (you have ${current}). Run 'phm-cli update' to install it.`;
}

/** Update checks run only for an interactive user who hasn't opted out. */
export function updateChecksEnabled(env: NodeJS.ProcessEnv, isTTY: boolean): boolean {
  if (!isTTY) return false;
  if (env.CI) return false;
  return !["1", "true"].includes((env.PHM_NO_UPDATE_CHECK ?? "").toLowerCase());
}

export type InstallKind = "mise" | "npm" | "source";

/** The mise tool id for installing phm-cli with mise's npm backend. */
export const MISE_TOOL = `npm:${PACKAGE_NAME}`;
/** mise's install directory name for MISE_TOOL (…/mise/installs/<this>/<version>). */
const MISE_INSTALL_DIR = "npm-hayellis-phm-cli";

/**
 * How this copy was installed, from the path of a module inside it: mise's npm backend
 * (…/installs/npm-hayellis-phm-cli/<version>/…), npm install -g (…/node_modules/@hayellis/phm-cli/…),
 * or a source checkout. Decides how `phm-cli update` updates it.
 */
export function installKind(modulePath: string): InstallKind {
  const p = modulePath.split(path.sep).join("/");
  if (p.includes(`/installs/${MISE_INSTALL_DIR}/`)) return "mise";
  if (p.includes(`/node_modules/${PACKAGE_NAME}/`)) return "npm";
  return "source";
}

export const selfPath = () => fileURLToPath(import.meta.url);

/** Refreshes the cache in a detached process so the check never slows down or outlives the command. */
export function spawnBackgroundCheck(configDir: string): void {
  const worker = fileURLToPath(new URL("./updateWorker.js", import.meta.url));
  if (!existsSync(worker)) return; // running from source via tsx: no compiled worker
  try {
    spawn(process.execPath, [worker, configDir], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {
    // Never let the update check break a command.
  }
}

/**
 * Called once per run: prints a notice from the cached result and, if the cache is stale,
 * starts a background refresh whose result shows on a later run.
 */
export async function checkForUpdates(opts: {
  current: string;
  configDir: string;
  env?: NodeJS.ProcessEnv;
  isTTY?: boolean;
  now?: Date;
  print?: (line: string) => void;
  startCheck?: (configDir: string) => void;
}): Promise<void> {
  const env = opts.env ?? process.env;
  if (!updateChecksEnabled(env, opts.isTTY ?? Boolean(process.stderr.isTTY))) return;
  const cache = await readCache(opts.configDir);
  const notice = updateNotice(opts.current, cache);
  if (notice) (opts.print ?? ((l) => console.error(l)))(notice);
  if (isStale(cache, opts.now)) (opts.startCheck ?? spawnBackgroundCheck)(opts.configDir);
}
