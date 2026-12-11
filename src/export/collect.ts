import { PhmApiError } from "../api/client.js";
import type { Paged } from "../api/models.js";
import type { QueryPairs } from "../api/query.js";

/** Largest page the API accepts. */
export const PAGE_SIZE = 100;

/** A GET returning parsed JSON, e.g. `PhmClient.get` bound to a client (lets callers count requests). */
export type Getter = <T>(path: string, query?: QueryPairs) => Promise<T>;

/** Every record of a paged list endpoint, following `offset` until a short page or `total`. */
export async function fetchAllPages<T>(
  get: Getter,
  path: string,
  query: QueryPairs = [],
  onPage?: (fetched: number, total: number) => void,
): Promise<{ results: T[]; total: number }> {
  const results: T[] = [];
  let total = 0;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await withRetry(() =>
      get<Paged<T>>(path, [...query, ["limit", String(PAGE_SIZE)], ["offset", String(offset)]]),
    );
    results.push(...page.results);
    total = page.total;
    onPage?.(results.length, total);
    if (page.results.length < PAGE_SIZE || results.length >= total) return { results, total };
  }
}

export function isRetryable(err: unknown): boolean {
  if (err instanceof PhmApiError) return err.status === 429 || err.status >= 500;
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Retries rate limits, server errors and timeouts with exponential backoff (default 2 retries). */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { retries = 2, baseDelayMs = 500, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || !isRetryable(err)) throw err;
      await sleep(baseDelayMs * 2 ** attempt);
    }
  }
}

export interface PoolResult<I, R> {
  /** Same order as the input; undefined where the item failed. */
  results: (R | undefined)[];
  failures: { item: I; error: unknown }[];
}

/** Runs `fn` over `items` with at most `concurrency` in flight; failures are collected, not thrown. */
export async function mapPool<I, R>(
  items: I[],
  concurrency: number,
  fn: (item: I) => Promise<R>,
  onProgress?: (done: number, total: number) => void,
): Promise<PoolResult<I, R>> {
  const results: (R | undefined)[] = new Array(items.length);
  const failures: { item: I; error: unknown }[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      const item = items[index]!;
      try {
        results[index] = await fn(item);
      } catch (error) {
        failures.push({ item, error });
      }
      onProgress?.(++done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
  return { results, failures };
}
