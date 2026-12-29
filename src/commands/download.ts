import { Command, InvalidArgumentError } from "commander";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { styleText } from "node:util";
import type { PhmClient } from "../api/client.js";
import { downloadFile } from "../api/condominium.js";
import { type DataFlags, dataContext, formatBytes, parsePositiveInt, writeStream } from "./shared.js";

interface DownloadFlags extends Omit<DataFlags, "json"> {
  output?: string;
  force?: boolean;
}

export interface RunDownloadOptions {
  output?: string;
  force?: boolean;
  cwd?: string;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
}

export interface DownloadResult {
  saved: { id: number; path: string; bytes: number }[];
  failed: { id: number; message: string }[];
}

const EXT_BY_TYPE: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/zip": ".zip",
  "application/json": ".json",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "text/plain": ".txt",
  "text/csv": ".csv",
};

function defaultFilename(id: number, contentType: string | null): string {
  const mime = (contentType ?? "").split(";", 1)[0]!.trim().toLowerCase();
  return `file-${id}${EXT_BY_TYPE[mime] ?? ""}`;
}

function collectFileId(value: string, previous: number[] = []): number[] {
  return [...previous, parsePositiveInt(value)];
}

type Target = { mode: "stdout" } | { mode: "file"; filePath: string } | { mode: "dir"; dirPath: string };

async function resolveTarget(output: string | undefined, count: number, cwd: string): Promise<Target> {
  if (output === "-") {
    if (count > 1) throw new InvalidArgumentError("Cannot write multiple files to stdout ('-o -').");
    return { mode: "stdout" };
  }
  if (!output) return { mode: "dir", dirPath: cwd };

  const resolved = path.resolve(cwd, output);
  try {
    const info = await stat(resolved);
    if (info.isDirectory()) return { mode: "dir", dirPath: resolved };
    if (count > 1) throw new InvalidArgumentError(`'${output}' is a file, not a directory (multiple file IDs given).`);
    return { mode: "file", filePath: resolved };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  if (count > 1 || output.endsWith("/") || output.endsWith(path.sep)) {
    return { mode: "dir", dirPath: resolved };
  }
  return { mode: "file", filePath: resolved };
}

function displayPath(dest: string, cwd: string): string {
  const rel = path.relative(cwd, dest);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : dest;
}

export async function runDownload(
  client: PhmClient,
  condominiumId: number,
  fileIds: number[],
  opts: RunDownloadOptions = {},
): Promise<DownloadResult> {
  const cwd = opts.cwd ?? process.cwd();
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;
  const target = await resolveTarget(opts.output, fileIds.length, cwd);

  const saved: DownloadResult["saved"] = [];
  const failed: DownloadResult["failed"] = [];
  let createdDir = false;

  for (const id of fileIds) {
    try {
      const file = await downloadFile(client, condominiumId, id);
      if (target.mode === "stdout") {
        await writeStream(stdout, file.data);
        saved.push({ id, path: "-", bytes: file.data.length });
        continue;
      }

      let dest: string;
      if (target.mode === "file") {
        dest = target.filePath;
      } else {
        if (!createdDir) {
          await mkdir(target.dirPath, { recursive: true });
          createdDir = true;
        }
        const filename = file.filename ?? defaultFilename(file.id, file.contentType);
        dest = path.join(target.dirPath, filename);
      }

      const shown = displayPath(dest, cwd);
      try {
        await writeFile(dest, file.data, { flag: opts.force ? "w" : "wx" });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") {
          throw new Error(`${shown} already exists. Pass --force to overwrite.`);
        }
        throw err;
      }

      await writeStream(stdout, `Saved ${shown} (${formatBytes(file.data.length)})\n`);
      saved.push({ id, path: dest, bytes: file.data.length });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failed.push({ id, message });
      await writeStream(stderr, `${styleText("red", message)}\n`);
    }
  }

  return { saved, failed };
}

export function downloadCommand(): Command {
  return new Command("download")
    .description("Download one or more files by ID (e.g. meeting attachments from 'phm-cli meeting <id>').")
    .argument("<fileId...>", "file IDs (from 'phm-cli meeting <id>')", collectFileId)
    .option("-c, --condo <id>", "condominium ID (default: $PHM_CONDOMINIUM_ID, then the one chosen at login)", parsePositiveInt)
    .option("-o, --output <path>", "output file or directory (default: current directory using server filename; '-' for stdout)")
    .option("-f, --force", "overwrite existing files")
    .addHelpText(
      "after",
      `
Examples:
  $ phm-cli download 4316481
  $ phm-cli download 4316481 -o protocol.docx
  $ phm-cli download 4316480 4316481 -o ./protocols/
  $ phm-cli download 3559528 -o - | pdftotext - -`,
    )
    .action(async (fileIds: number[], flags: DownloadFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const { failed } = await runDownload(client, condominiumId, fileIds, {
        output: flags.output,
        force: flags.force,
      });
      if (failed.length > 0) process.exitCode = 1;
    });
}
