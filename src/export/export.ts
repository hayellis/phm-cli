import type { PhmClient } from "../api/client.js";
import type { QueryPairs } from "../api/query.js";
import { redactSensitive } from "../redact.js";
import { VERSION } from "../version.js";
import { type Getter, fetchAllPages, mapPool, withRetry } from "./collect.js";

/** A list endpoint, relative to `/api/condominium/{id}/`, exported in full. */
interface ListSpec {
  file: string;
  path: string;
  /** Stable order so paging doesn't skip or repeat records. */
  query: QueryPairs;
}

/** Every list in docs/data-model.md, without the UI's default filters (all statuses, all types). */
export const LISTS: ListSpec[] = [
  { file: "objects", path: "v2/objects", query: [["showContacts", "True"], ["order", "id asc"]] },
  { file: "contract-holders", path: "v2/contract-holders", query: [["order", "id asc"]] },
  { file: "contacts", path: "v2/contacts", query: [["order", "id asc"]] },
  { file: "invoices", path: "v2/invoices", query: [["order", "id asc"]] },
  { file: "members", path: "residents", query: [["order", "id asc"]] },
  { file: "service-orders", path: "so/service-orders", query: [["order", "id asc"]] },
  { file: "share-transactions", path: "v2/share-transactions", query: [["order", "id asc"]] },
  { file: "owner-transfers", path: "owner-transfers", query: [["order", "id asc"]] },
  { file: "service-objects", path: "so/objects", query: [["order", "id asc"]] },
  { file: "object-addresses", path: "so/object-addresses", query: [] },
  { file: "meetings", path: "meetings", query: [["order", "id asc"]] },
];

/** Small reference lists, saved together in lookups.json. */
export const LOOKUPS: Record<string, string> = {
  apartmentTypes: "v2/apartment-types",
  objectTypes: "v2/object-types?limit=-1",
  contactTypes: "v2/contact-types",
  afaCodes: "so/afa-codes",
  serviceOrderStatusSummary: "so/service-orders/status-summary",
};

type Row = Record<string, unknown> & { id: number };

/** Per-record requests for data the lists leave out. `from` names the list whose rows drive it. */
interface DetailSpec {
  file: string;
  label: string;
  from: string;
  /** Which rows to fetch for (default all) and the ID to use. */
  key: (row: Row) => number | null | undefined;
  fetch: (get: Getter, id: number) => Promise<unknown>;
  /** Leave out empty results (e.g. objects without mortgages). */
  skip?: (result: unknown) => boolean;
}

const emptyPage = (r: unknown) => ((r as { total?: number }).total ?? 0) === 0;

export const DETAILS: DetailSpec[] = [
  { file: "object-details", label: "object details", from: "objects", key: (r) => r.id, fetch: (get, id) => get(`v2/objects/${id}`) },
  {
    file: "mortgages",
    label: "mortgages",
    from: "objects",
    key: (r) => r.id,
    fetch: async (get, id) => ({ objectId: id, ...(await get<object>(`v2/objects/${id}/mortgages`, [["limit", "100"]])) }),
    skip: emptyPage,
  },
  {
    file: "contract-holder-details",
    label: "contract holder details",
    from: "contract-holders",
    key: (r) => r.id,
    fetch: (get, id) => get(`v2/contract-holders/${id}`),
  },
  { file: "invoice-details", label: "invoice details", from: "invoices", key: (r) => r.id, fetch: (get, id) => get(`v2/invoices/${id}`) },
  {
    file: "work-orders",
    label: "work orders",
    from: "service-orders",
    key: (r) => r.id,
    fetch: async (get, id) => ({ serviceOrderId: id, ...(await get<object>(`so/service-orders/${id}/work-orders`, [["limit", "-1"]])) }),
    skip: emptyPage,
  },
  {
    file: "owner-transfer-details",
    label: "owner transfer details",
    from: "owner-transfers",
    key: (r) => r.id,
    fetch: async (get, id) => {
      const [transfer, buyers] = await Promise.all([
        get<object>(`owner-transfers/${id}`),
        get<{ results: unknown[] }>(`owner-transfers/${id}/buyers`, [["limit", "100"]]),
      ]);
      return { ...transfer, buyers: buyers.results };
    },
  },
  {
    file: "member-portal-users",
    label: "member portal users",
    from: "members",
    key: (r) => r.orgUserId as number | null | undefined,
    fetch: (get, id) => get(`members/${id}`),
  },
  {
    file: "meeting-details",
    label: "meeting details",
    from: "meetings",
    key: (r) => r.id,
    fetch: (get, id) => get(`meetings/${id}`),
  },
];

export interface ExportOptions {
  listsOnly?: boolean;
  includeSensitive?: boolean;
  concurrency?: number;
  /** Receives each file's name (without .json) and its data; the caller decides where it goes. */
  write: (file: string, data: unknown) => Promise<void>;
  progress?: (label: string, done: number, total: number) => void;
  now?: () => Date;
}

export interface ExportFailure {
  file: string;
  id: number;
  message: string;
}

export interface Manifest {
  condominium: { id: number; name: string | null };
  exportedAt: string;
  cliVersion: string;
  redacted: boolean;
  listsOnly: boolean;
  files: Record<string, { count: number; apiTotal?: number }>;
  requests: number;
  durationSeconds: number;
  failures: ExportFailure[];
}

/** Exports every list (and, unless `listsOnly`, the per-record details) and returns the manifest. */
export async function runExport(client: PhmClient, condominiumId: number, opts: ExportOptions): Promise<Manifest> {
  const now = opts.now ?? (() => new Date());
  const started = now();
  let requests = 0;
  const base = `/api/condominium/${condominiumId}`;
  const get: Getter = <T>(path: string, query?: QueryPairs) => {
    requests++;
    return client.get<T>(`${base}/${path}`, query);
  };
  const clean = <T>(data: T): T => (opts.includeSensitive ? data : redactSensitive(data));
  const files: Manifest["files"] = {};
  const failures: ExportFailure[] = [];
  const rows: Record<string, Row[]> = {};

  let name: string | null = null;
  try {
    name = (await withRetry(() => {
      requests++;
      return client.get<{ name?: string }>(base);
    })).name ?? null;
  } catch {
    // the name is a nicety; the export doesn't depend on it
  }

  for (const spec of LISTS) {
    const { results, total } = await fetchAllPages<Row>(get, spec.path, spec.query, (done, all) =>
      opts.progress?.(spec.file, done, all),
    );
    rows[spec.file] = results;
    files[spec.file] = { count: results.length, apiTotal: total };
    await opts.write(spec.file, clean(results));
  }

  const lookups: Record<string, unknown> = {};
  for (const [key, path] of Object.entries(LOOKUPS)) {
    lookups[key] = await withRetry(() => get(path));
  }
  files.lookups = { count: Object.keys(lookups).length };
  await opts.write("lookups", clean(lookups));

  if (!opts.listsOnly) {
    for (const spec of DETAILS) {
      const ids = [...new Set((rows[spec.from] ?? []).map(spec.key).filter((id): id is number => typeof id === "number"))];
      const pool = await mapPool(
        ids,
        opts.concurrency ?? 4,
        (id) => withRetry(() => spec.fetch(get, id)),
        (done, all) => opts.progress?.(spec.label, done, all),
      );
      for (const { item, error } of pool.failures) {
        failures.push({ file: spec.file, id: item, message: error instanceof Error ? error.message : String(error) });
      }
      const records = pool.results.filter((r) => r !== undefined && !spec.skip?.(r));
      files[spec.file] = { count: records.length };
      await opts.write(spec.file, clean(records));
    }
  }

  const manifest: Manifest = {
    condominium: { id: condominiumId, name },
    exportedAt: started.toISOString(),
    cliVersion: VERSION,
    redacted: !opts.includeSensitive,
    listsOnly: Boolean(opts.listsOnly),
    files,
    requests,
    durationSeconds: Math.round((now().getTime() - started.getTime()) / 100) / 10,
    failures,
  };
  await opts.write("manifest", manifest);
  return manifest;
}
