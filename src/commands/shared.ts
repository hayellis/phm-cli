import { Command, InvalidArgumentError } from "commander";
import { styleText } from "node:util";
import { type PhmContext, createContext, resolveCondominiumId } from "../context.js";

export function parsePositiveInt(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new InvalidArgumentError("Must be a positive integer.");
  return n;
}

export function parseNonNegativeInt(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new InvalidArgumentError("Must be zero or a positive integer.");
  return n;
}

/** Page size for list commands; the API rejects limits above 100. */
export function parseLimit(value: string): number {
  const n = parsePositiveInt(value);
  if (n > 100) throw new InvalidArgumentError("The API allows at most 100 per page; use --offset for more.");
  return n;
}

export interface DataFlags {
  condo?: number;
  json?: boolean;
}

/** A command that reads condominium data: adds `-c/--condo` and `--json`. */
export function dataCommand(name: string): Command {
  return new Command(name)
    .option("-c, --condo <id>", "condominium ID (default: $PHM_CONDOMINIUM_ID, then the one chosen at login)", parsePositiveInt)
    .option("--json", "print the raw API response as JSON");
}

/** Context plus the condominium the command should read. */
export async function dataContext(flags: DataFlags): Promise<PhmContext & { condominiumId: number }> {
  const ctx = createContext();
  return { ...ctx, condominiumId: await resolveCondominiumId(ctx, flags.condo) };
}

export function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

/** `-` for null, undefined and empty strings. */
export function dash(value: string | number | null | undefined): string {
  return value === null || value === undefined || value === "" ? "-" : String(value);
}

/** Aligned `Label:  value` lines; rows with an empty value are left out. */
export function keyValues(rows: [string, string | number | null | undefined][]): string {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  const width = Math.max(0, ...shown.map(([k]) => k.length));
  return shown.map(([k, v]) => `${styleText("bold", `${k}:`.padEnd(width + 1))}  ${v}`).join("\n");
}

const amountFormat = new Intl.NumberFormat("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "4075.00" -> "4 075,00 kr"; non-numeric values are shown as-is. */
export function formatAmount(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "-";
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? `${amountFormat.format(n)} kr` : String(value);
}

/** "Showing 1–20 of 261 (next page: --offset 20)". */
export function pageFooter(total: number, offset: number, shown: number): string {
  if (shown === 0) return `No results${offset > 0 ? ` at offset ${offset}` : ""} (total ${total}).`;
  const last = offset + shown;
  const next = last < total ? ` (next page: --offset ${last})` : "";
  return styleText("gray", `Showing ${offset + 1}–${last} of ${total}${next}`);
}
