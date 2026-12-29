import { Command, InvalidArgumentError, Option } from "commander";
import { readFile, writeFile } from "node:fs/promises";
import { styleText } from "node:util";
import { createContext, resolveCondominiumId } from "../context.js";
import type { HttpMethod } from "../http.js";
import { formatBytes, parsePositiveInt, writeStream } from "./shared.js";

const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];

const TEXT_MEDIA_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/ecmascript",
  "application/x-www-form-urlencoded",
]);

interface ApiFlags {
  method?: HttpMethod;
  query: [string, string][];
  field: [string, unknown][];
  input?: string;
  condo?: number;
  include?: boolean;
  raw?: boolean;
  output?: string;
}

export interface WriteApiResponseOptions {
  raw?: boolean;
  include?: boolean;
  output?: string;
  stdout?: NodeJS.WritableStream & { isTTY?: boolean };
  stderr?: NodeJS.WritableStream;
}

/** `key=value` -> [key, value]; the value may itself contain `=`. */
export function parseKeyValue(input: string): [string, string] {
  const sep = input.indexOf("=");
  if (sep <= 0) throw new InvalidArgumentError(`Expected key=value, got '${input}'.`);
  return [input.slice(0, sep), input.slice(sep + 1)];
}

/** Field values are typed like JSON when they parse as a number, boolean, null, array or object. */
export function parseFieldValue(value: string): unknown {
  if (/^(-?\d+(\.\d+)?|true|false|null)$/.test(value) || /^[[{]/.test(value)) {
    try {
      return JSON.parse(value);
    } catch {
      // fall through: keep the string
    }
  }
  return value;
}

/** `condominium/{condo}/board` -> `/api/condominium/{id}/board`; paths starting with `/` are kept as-is. */
export function expandPath(path: string, condominiumId: number): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
    throw new InvalidArgumentError(`Pass an API path, not a URL (e.g. 'condominium/{condo}/board'), got '${path}'.`);
  }
  const expanded = path.replaceAll("{condo}", String(condominiumId));
  return expanded.startsWith("/") ? expanded : `/api/${expanded}`;
}

const collect =
  <T>(parse: (v: string) => T) =>
  (value: string, previous: T[]) => [...previous, parse(value)];

export function apiCommand(): Command {
  return new Command("api")
    .description("Make an authenticated request to the PHM Digital API and print the response.")
    .argument(
      "<path>",
      "API path, e.g. 'condominium/{condo}/board' (relative paths get an /api/ prefix; {condo} is replaced with the condominium ID)",
    )
    .addOption(
      new Option("-X, --method <method>", "HTTP method (default: GET, or POST when a body is given)")
        .choices(METHODS)
        .argParser((v) => v.toUpperCase() as HttpMethod),
    )
    .option("-q, --query <key=value>", "query parameter; repeat for more (e.g. -q 'filter=type eq NEWS')", collect(parseKeyValue), [])
    .option(
      "-f, --field <key=value>",
      "JSON body field; numbers, booleans, null, arrays and objects are typed. Repeatable",
      collect((v) => {
        const [k, raw] = parseKeyValue(v);
        return [k, parseFieldValue(raw)] as [string, unknown];
      }),
      [],
    )
    .option("--input <file>", "read the JSON request body from a file ('-' for stdin)")
    .option("-c, --condo <id>", "condominium ID for {condo} (default: $PHM_CONDOMINIUM_ID, then the one chosen at login)", parsePositiveInt)
    .option("-i, --include", "print the HTTP status line and response headers")
    .option("--raw", "write exact response bytes as received, without pretty-printing JSON or adding a newline")
    .option("-o, --output <file>", "write the raw response body to a file ('-' for stdout)")
    .addHelpText(
      "after",
      `
Examples:
  $ phm-cli api condominium/{condo}/board
  $ phm-cli api me/condominiums
  $ phm-cli api condominium/{condo}/events -q 'filter=type eq NEWS' -q 'order=publishStartDate desc' -q limit=5
  $ phm-cli api condominium/{condo}/files/4316481 -o protocol.docx
  $ phm-cli api /identity/v1/users/me`,
    )
    .action(async (path: string, flags: ApiFlags) => {
      if (flags.input !== undefined && flags.field.length > 0) {
        throw new InvalidArgumentError("Use either --input or --field, not both.");
      }
      const ctx = createContext();
      const url = expandPath(path, await resolveCondominiumId(ctx, flags.condo));

      let body: unknown;
      if (flags.input !== undefined) {
        const text = flags.input === "-" ? await readStdin() : await readFile(flags.input, "utf8");
        try {
          body = JSON.parse(text);
        } catch (err) {
          throw new InvalidArgumentError(`--input is not valid JSON: ${(err as Error).message}`);
        }
      } else if (flags.field.length > 0) {
        body = Object.fromEntries(flags.field);
      }

      const response = await ctx.client.request(url, {
        method: flags.method ?? (body === undefined ? "GET" : "POST"),
        query: flags.query,
        body,
      });

      const { ok } = await writeApiResponse(response, {
        raw: flags.raw,
        include: flags.include,
        output: flags.output,
      });
      if (!ok) process.exitCode = 1;
    });
}

function mediaType(response: Response): string {
  return (response.headers.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
}

/** True when Content-Type isn't a text/JSON type or the body contains NUL / invalid UTF-8 bytes. */
export function isBinaryResponse(response: Response, bytes: Buffer): boolean {
  const type = mediaType(response);
  if (type) {
    const isTextType =
      type.startsWith("text/") ||
      TEXT_MEDIA_TYPES.has(type) ||
      type.endsWith("+json") ||
      type.endsWith("+xml");
    if (!isTextType) return true;
  }
  if (bytes.length === 0) return false;
  if (bytes.includes(0)) return true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return false;
  } catch {
    return true;
  }
}

function formatStatusAndHeaders(response: Response): string {
  const lines = [`HTTP ${response.status} ${response.statusText}`];
  for (const [name, value] of response.headers) lines.push(`${name}: ${value}`);
  return `${lines.join("\n")}\n\n`;
}

/**
 * Writes an API response to stdout or an output file without corrupting binary bytes.
 * With `-o <file>`, non-2xx responses are reported on stderr instead of writing an error payload into `<file>`.
 */
export async function writeApiResponse(
  response: Response,
  opts: WriteApiResponseOptions = {},
): Promise<{ ok: boolean }> {
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;
  const bytes = Buffer.from(await response.arrayBuffer());
  const outputFile = opts.output && opts.output !== "-" ? opts.output : undefined;
  const writeRaw = Boolean(opts.raw || opts.output === "-");

  if (opts.include) {
    await writeStream(stdout, formatStatusAndHeaders(response));
  }

  if (outputFile !== undefined) {
    if (!response.ok) {
      if (bytes.length > 0) {
        if (isBinaryResponse(response, bytes)) {
          await writeStream(stderr, `Binary error response (${mediaType(response) || "unknown type"}, ${formatBytes(bytes.length)})\n`);
        } else {
          await writeStream(stderr, `${prettyJson(bytes.toString("utf8"))}\n`);
        }
      }
      await writeStream(stderr, `${styleText("red", `HTTP ${response.status}`)}\n`);
      return { ok: false };
    }
    await writeFile(outputFile, bytes);
    return { ok: true };
  }

  if (bytes.length > 0) {
    if (writeRaw) {
      await writeStream(stdout, bytes);
    } else if (isBinaryResponse(response, bytes)) {
      if (stdout.isTTY) {
        await writeStream(
          stderr,
          `Binary response (${mediaType(response) || "unknown type"}, ${formatBytes(bytes.length)}). Pass --raw or -o <file> to write it.\n`,
        );
      } else {
        await writeStream(stdout, bytes);
      }
    } else {
      await writeStream(stdout, `${prettyJson(bytes.toString("utf8"))}\n`);
    }
  }

  if (!response.ok) {
    await writeStream(stderr, `${styleText("red", `HTTP ${response.status}`)}\n`);
    return { ok: false };
  }
  return { ok: true };
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
