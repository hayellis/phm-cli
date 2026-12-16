import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function readIfExists(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Writes a file readable only by the owner (0600), creating its directory as 0700. */
export async function writePrivate(
  file: string,
  content: string | Uint8Array,
  opts?: { exclusive?: boolean },
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, content, { mode: 0o600, flag: opts?.exclusive ? "wx" : "w" });
  if (process.platform !== "win32") await chmod(file, 0o600);
}
