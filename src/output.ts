import { stripVTControlCharacters } from "node:util";

/** Renders a plain box-drawn table. Cells may contain ANSI colour codes. */
export function renderTable(headers: string[], rows: string[][]): string {
  const width = (s: string) => stripVTControlCharacters(s).length;
  const widths = headers.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i] ?? ""))));
  const pad = (s: string, i: number) => s + " ".repeat(widths[i]! - width(s));
  const line = (l: string, m: string, r: string) => l + widths.map((w) => "─".repeat(w + 2)).join(m) + r;
  const row = (cells: string[]) => `│ ${cells.map((c, i) => pad(c, i)).join(" │ ")} │`;
  return [line("┌", "┬", "┐"), row(headers), line("├", "┼", "┤"), ...rows.map(row), line("└", "┴", "┘")].join("\n");
}

/** `2026-12-11T11:42:11.000Z` -> `2026-12-11 11:42:11Z` */
export function formatUtc(date: Date): string {
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, "Z");
}
