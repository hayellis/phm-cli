// mise run bundle [-- <outfile>]: bundles the CLI and its dependencies into one executable ESM file
// (default out/phm-cli.mjs). Attached to each GitHub Release for mise's github backend; needs node 24+.
import { build } from "esbuild";
import { chmod } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outfile = path.resolve(root, process.argv[2] ?? "out/phm-cli.mjs");

await build({
  entryPoints: [path.join(root, "src/cli.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  legalComments: "none",
  // src/cli.ts starts with a shebang, which esbuild keeps. CommonJS dependencies (commander) call
  // require() for Node built-ins, which an ESM bundle doesn't have, so provide one.
  banner: { js: 'import { createRequire as __phmCreateRequire } from "node:module"; const require = __phmCreateRequire(import.meta.url);' },
});
await chmod(outfile, 0o755);
console.log(`Bundled ${path.relative(root, outfile)}`);
