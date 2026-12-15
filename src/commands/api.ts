import { Command, InvalidArgumentError, Option } from "commander";
import { readFile } from "node:fs/promises";
import { styleText } from "node:util";
import { createContext, resolveCondominiumId } from "../context.js";
import type { HttpMethod } from "../http.js";
import { parsePositiveInt } from "./shared.js";

const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];

interface ApiFlags {
  method?: HttpMethod;
  query: [string, string][];
  field: [string, unknown][];
  input?: string;
  condo?: number;
  include?: boolean;
  raw?: boolean;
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
    .option("--raw", "print the response body as received, without pretty-printing JSON")
    .addHelpText(
      "after",
      `
Examples:
  $ phm-cli api condominium/{condo}/board
  $ phm-cli api me/condominiums
  $ phm-cli api condominium/{condo}/events -q 'filter=type eq NEWS' -q 'order=publishStartDate desc' -q limit=5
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

      if (flags.include) {
        console.log(`HTTP ${response.status} ${response.statusText}`);
        for (const [name, value] of response.headers) console.log(`${name}: ${value}`);
        console.log();
      }
      const text = await response.text();
      if (text) console.log(flags.raw ? text : prettyJson(text));
      if (!response.ok) {
        console.error(styleText("red", `HTTP ${response.status}`));
        process.exitCode = 1;
      }
    });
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
