import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FetchFn } from "../src/http.js";

export interface CapturedRequest {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}

/** In-memory fetch: returns queued responses in order and records each request. Never touches the network. */
export function mockFetch() {
  const queue: Response[] = [];
  const captured: CapturedRequest[] = [];
  const fetch: FetchFn = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    captured.push({
      method: init?.method ?? "GET",
      path: url.pathname,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const next = queue.shift();
    if (!next) throw new Error(`Unexpected request ${url.pathname}`);
    return next;
  };
  const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
    queue.push(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
      }),
    );
  const replyBytes = (status: number, body: Uint8Array | Buffer, headers: Record<string, string> = {}) =>
    queue.push(new Response(Buffer.from(body), { status, headers }));
  return { fetch, captured, reply, replyBytes, queue };
}

export async function tempDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "phm-cli-test-"));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export function fakeJwt(payload: object): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none" })}.${enc(payload)}.sig`;
}
