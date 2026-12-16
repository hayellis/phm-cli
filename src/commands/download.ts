import { Command } from "commander";
import { stat } from "node:fs/promises";
import path from "node:path";
import { styleText } from "node:util";
import { downloadFile } from "../api/condominium.js";
import { writePrivate } from "../fs.js";
import { formatBytes } from "./meetings.js";
import { type DataFlags, dataContext, parsePositiveInt } from "./shared.js";

interface DownloadFlags extends Omit<DataFlags, "json"> {
  output?: string;
  force?: boolean;
}

export function fallbackFilename(target: string): string {
  const trimmed = target.trim();
  if (/^\d+$/.test(trimmed)) return `file-${trimmed}`;
  const seg = trimmed.split("?")[0]!.split("/").filter(Boolean).at(-1);
  return seg && seg !== "." && seg !== ".." ? seg : "file";
}

export function resolveOutputPath(
  output: string | undefined,
  filename: string | null,
  fallbackName: string,
  isExistingDir: boolean,
): string {
  const name = filename || fallbackName;
  if (!output) return path.resolve(name);
  if (isExistingDir || output.endsWith("/") || output.endsWith(path.sep)) {
    return path.resolve(output, name);
  }
  return path.resolve(output);
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

export function downloadCommand(): Command {
  return new Command("download")
    .description("Download a file by ID (or condominium-relative API path).")
    .argument(
      "<file>",
      "file ID (e.g. from 'phm-cli meeting <id>') or condominium-relative path (e.g. 'so/service-orders/123/files/456')",
    )
    .option("-o, --output <path>", "output file path, directory, or '-' for stdout (default: server filename in current directory)")
    .option("-f, --force", "overwrite the output file if it already exists")
    .option("-c, --condo <id>", "condominium ID (default: $PHM_CONDOMINIUM_ID, then the one chosen at login)", parsePositiveInt)
    .addHelpText(
      "after",
      `
Examples:
  $ phm-cli download 4854325
  $ phm-cli download 4854325 -o ./protocols/
  $ phm-cli download 4854325 -o protocol.pdf --force
  $ phm-cli download so/service-orders/123/files/456 -o - > photo.jpg`,
    )
    .action(async (target: string, flags: DownloadFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const file = await downloadFile(client, condominiumId, target);

      if (flags.output === "-") {
        await new Promise<void>((resolve, reject) => {
          process.stdout.write(file.data, (err) => (err ? reject(err) : resolve()));
        });
        return;
      }

      const dir = flags.output ? await isDirectory(flags.output) : false;
      const dest = resolveOutputPath(flags.output, file.filename, fallbackFilename(target), dir);
      try {
        await writePrivate(dest, file.data, { exclusive: !flags.force });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") {
          throw new Error(`${dest} already exists. Pass --force to overwrite.`);
        }
        throw err;
      }

      console.log(styleText("green", `Saved ${dest}`) + styleText("gray", ` (${formatBytes(file.data.byteLength)})`));
    });
}
