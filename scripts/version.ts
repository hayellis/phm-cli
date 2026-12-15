// Pure helpers for scripts/bump.ts (kept separate so tests can import them without running the bump).

export type Bump = "patch" | "minor" | "major";
const RELEASE = /^(\d+)\.(\d+)\.(\d+)$/;

/** The next version for a bump keyword, or an explicit X.Y.Z that must be newer than `current`. */
export function nextVersion(current: string, bump: string): string {
  const cur = RELEASE.exec(current);
  if (!cur) throw new Error(`Current version ${current} is not X.Y.Z`);
  const [major, minor, patch] = cur.slice(1).map(Number) as [number, number, number];
  let next: string;
  switch (bump) {
    case "major":
      next = `${major + 1}.0.0`;
      break;
    case "minor":
      next = `${major}.${minor + 1}.0`;
      break;
    case "patch":
      next = `${major}.${minor}.${patch + 1}`;
      break;
    default: {
      const explicit = RELEASE.exec(bump);
      if (!explicit) throw new Error(`Expected patch, minor, major or X.Y.Z, got '${bump}'`);
      const [a, b, c] = explicit.slice(1).map(Number) as [number, number, number];
      const newer = a !== major ? a > major : b !== minor ? b > minor : c > patch;
      if (!newer) throw new Error(`${bump} is not newer than the current version ${current}`);
      next = `${a}.${b}.${c}`;
    }
  }
  return next;
}

/** Replaces the top-level "version" in package.json text, keeping its formatting. */
export function setPackageVersion(json: string, version: string): string {
  const re = /^(\s*"version":\s*")[^"]*(")/m;
  if (!re.test(json)) throw new Error('package.json has no "version" field');
  return json.replace(re, `$1${version}$2`);
}

/** Rewrites src/version.ts with the new version. */
export function setSourceVersion(ts: string, version: string): string {
  const re = /(export const VERSION = ")[^"]*(";)/;
  if (!re.test(ts)) throw new Error("src/version.ts has no VERSION constant");
  return ts.replace(re, `$1${version}$2`);
}
