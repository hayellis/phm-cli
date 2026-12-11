/**
 * Builders for PHM's query syntax (port of the C# PhmQuery helpers). PHM takes repeatable
 * `filter=<field> eq|ilike|ge|le <value>` (OData-like, values unquoted), `order=<field> asc|desc`,
 * `limit` (-1 = all, 0 = count only) and `offset`. Every helper returns pairs for `withQuery`.
 */
export type QueryPairs = [string, string][];

/** Escapes `\` and `%` for an `ilike` pattern. */
export function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%");
}

/** `name ilike %v% or email ilike %v%` across several fields. */
export function searchFilter(fields: string[], text: string | undefined): QueryPairs {
  const trimmed = text?.trim();
  if (!trimmed) return [];
  const pattern = `%${escapeLike(trimmed)}%`;
  return [["filter", fields.map((f) => `${f} ilike ${pattern}`).join(" or ")]];
}

/** Comma-separated values -> one `field eq A or field eq B` filter. */
export function facetFilter(field: string, csv: string | undefined): QueryPairs {
  const values = (csv ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  if (values.length === 0) return [];
  for (const value of values) {
    if (/[\u0000-\u001f\u007f]/.test(value) || / or /i.test(value)) {
      throw new Error(`Invalid value for ${field}: '${value}'.`);
    }
  }
  return [["filter", values.map((v) => `${field} eq ${v}`).join(" or ")]];
}

/** `field ge|le yyyy-mm-dd`. */
export function dateFilter(field: string, op: "ge" | "le", date: string | undefined): QueryPairs {
  if (!date) return [];
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Dates must use yyyy-mm-dd, got '${date}'.`);
  }
  return [["filter", `${field} ${op} ${date}`]];
}

export function eqFilter(field: string, value: number | string | boolean | undefined): QueryPairs {
  return value === undefined ? [] : [["filter", `${field} eq ${value}`]];
}

export function paging(limit: number, offset = 0): QueryPairs {
  return offset > 0 ? [["limit", String(limit)], ["offset", String(offset)]] : [["limit", String(limit)]];
}

export function order(expression: string): QueryPairs {
  return [["order", expression]];
}
