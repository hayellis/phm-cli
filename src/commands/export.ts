import { Command, InvalidArgumentError } from "commander";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { styleText } from "node:util";
import { runExport } from "../export/export.js";
import { writePrivate } from "../fs.js";
import { type DataFlags, dataContext, parsePositiveInt } from "./shared.js";

interface ExportFlags extends Omit<DataFlags, "json"> {
  listsOnly?: boolean;
  includeSensitive?: boolean;
  concurrency: number;
}

function parseConcurrency(value: string): number {
  const n = parsePositiveInt(value);
  if (n > 8) throw new InvalidArgumentError("At most 8, to go easy on the API.");
  return n;
}

/** "phm-export-1234-20261211-0142". */
export function defaultExportDir(condominiumId: number, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
  return `phm-export-${condominiumId}-${stamp}`;
}

/** Creates `dir` (0700) or accepts an existing empty one; refuses anything else so nothing is overwritten. */
async function prepareDir(dir: string): Promise<void> {
  try {
    const entries = await readdir(dir);
    if (entries.length > 0) throw new InvalidArgumentError(`${dir} already exists and isn't empty.`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    await mkdir(dir, { recursive: true, mode: 0o700 });
  }
}

export function exportCommand(): Command {
  return new Command("export")
    .description("Export all of a condominium's data to a directory of JSON files.")
    .argument("[dir]", "output directory (default: phm-export-<condo>-<date>-<time>)")
    .option("-c, --condo <id>", "condominium ID (default: $PHM_CONDOMINIUM_ID, then the one chosen at login)", parsePositiveInt)
    .option("--lists-only", "only the list endpoints (seconds); skip per-record details such as invoice rows (minutes)")
    .option("--include-sensitive", "keep personal identity numbers and door codes (redacted by default)")
    .option("--concurrency <n>", "parallel detail requests (max 8)", parseConcurrency, 4)
    .action(async (dirArg: string | undefined, flags: ExportFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const dir = path.resolve(dirArg ?? defaultExportDir(condominiumId));
      await prepareDir(dir);
      if (flags.includeSensitive) {
        console.error(
          styleText("yellow", "Including personal identity numbers and door codes. Keep the export private and delete it when done."),
        );
      }

      const tty = process.stderr.isTTY;
      let lastLine = "";
      const progress = (label: string, done: number, total: number) => {
        const line = `${label} ${done}/${total}`;
        if (tty) process.stderr.write(`\r\x1b[K${line}`);
        else if (done === total && line !== lastLine) console.error(line);
        lastLine = line;
      };

      const manifest = await runExport(client, condominiumId, {
        listsOnly: flags.listsOnly,
        includeSensitive: flags.includeSensitive,
        concurrency: flags.concurrency,
        progress,
        write: (file, data) => writePrivate(path.join(dir, `${file}.json`), `${JSON.stringify(data, null, 2)}\n`),
      });
      if (tty) process.stderr.write("\r\x1b[K");

      const counts = Object.entries(manifest.files)
        .map(([file, f]) => `${file} ${f.count}`)
        .join(", ");
      console.log(styleText("green", `Exported ${manifest.condominium.name ?? `condominium ${condominiumId}`} to ${dir}`));
      console.log(counts);
      console.log(
        styleText(
          "gray",
          `${manifest.requests} requests in ${manifest.durationSeconds}s · ${manifest.redacted ? "identity numbers and door codes redacted" : "includes identity numbers and door codes"}`,
        ),
      );
      if (manifest.failures.length > 0) {
        console.error(styleText("yellow", `${manifest.failures.length} detail requests failed; see failures in manifest.json.`));
        process.exitCode = 1;
      }
    });
}
