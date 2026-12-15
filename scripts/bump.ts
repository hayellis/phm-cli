// mise run bump -- <patch|minor|major|X.Y.Z> [--push] [--dry-run]
// Bumps package.json and src/version.ts, commits "Release vX.Y.Z" and creates an annotated tag.
// Pushing the tag (with --push, or by hand) starts the release workflow.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { nextVersion, setPackageVersion, setSourceVersion } from "./version.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRANCH = "master";

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
const fail = (msg: string): never => {
  console.error(`bump: ${msg}`);
  process.exit(1);
};

const args = process.argv.slice(2);
const push = args.includes("--push");
const dryRun = args.includes("--dry-run");
const positional = args.filter((a) => !a.startsWith("--"));
const unknown = args.filter((a) => a.startsWith("--") && a !== "--push" && a !== "--dry-run");
if (positional.length !== 1 || unknown.length) {
  fail("usage: mise run bump -- <patch|minor|major|X.Y.Z> [--push] [--dry-run]");
}

const pkgFile = path.join(root, "package.json");
const srcFile = path.join(root, "src/version.ts");
const pkgText = readFileSync(pkgFile, "utf8");
const current: string = JSON.parse(pkgText).version;
let version = "";
try {
  version = nextVersion(current, positional[0]!);
} catch (err) {
  fail((err as Error).message);
}
const tag = `v${version}`;

if (git("rev-parse", "--abbrev-ref", "HEAD") !== BRANCH) fail(`check out ${BRANCH} first`);
if (git("status", "--porcelain")) fail("the working tree has uncommitted changes");
git("fetch", "--quiet", "--tags", "origin", BRANCH);
if (git("rev-parse", "HEAD") !== git("rev-parse", `origin/${BRANCH}`)) {
  fail(`${BRANCH} is not in sync with origin/${BRANCH}; pull or push first`);
}
if (git("tag", "--list", tag)) fail(`tag ${tag} already exists`);

console.log(`Bumping ${current} → ${version}`);
if (dryRun) {
  console.log(`Dry run: would update package.json and src/version.ts, commit "Release ${tag}", tag ${tag}${push ? " and push" : ""}.`);
  process.exit(0);
}

run("tsc", ["-p", "tsconfig.test.json"]);
run("vitest", ["run"]);

const head = git("rev-parse", "HEAD");
try {
  writeFileSync(pkgFile, setPackageVersion(pkgText, version));
  writeFileSync(srcFile, setSourceVersion(readFileSync(srcFile, "utf8"), version));
  git("add", "package.json", "src/version.ts");
  git("commit", "--quiet", "-m", `Release ${tag}`);
  git("tag", "-a", tag, "-m", tag);
} catch (err) {
  // Leave the repo as it was: no half-bumped files, no release commit without its tag.
  git("reset", "--quiet", "--hard", head);
  if (git("tag", "--list", tag)) git("tag", "-d", tag);
  const stderr = (err as { stderr?: string }).stderr?.trim();
  fail(`${stderr || (err as Error).message}\nNothing was changed.`);
}
console.log(`Committed and tagged ${tag}.`);

if (push) {
  run("git", ["push", "--atomic", "origin", BRANCH, tag]);
  console.log(`Pushed; the release workflow is building ${tag}.`);
} else {
  console.log(`Push to release:  git push --atomic origin ${BRANCH} ${tag}`);
}
