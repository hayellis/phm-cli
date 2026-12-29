import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhmClient } from "../src/api/client.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { expandPath, isBinaryResponse, parseFieldValue, parseKeyValue, writeApiResponse } from "../src/commands/api.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

function bufferStream(isTTY = false): Writable & { isTTY: boolean; buffer: () => Buffer } {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
  }) as Writable & { isTTY: boolean; buffer: () => Buffer };
  stream.isTTY = isTTY;
  stream.buffer = () => Buffer.concat(chunks);
  return stream;
}

/** Contains every byte value 0x00..0xff, including invalid UTF-8 sequences (0x80, 0xfe, 0xff) and NULs. */
const ALL_BYTES = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
const DOCX_LIKE = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.from([0x14, 0x00, 0x80, 0xff, 0xfe, 0x00]), ALL_BYTES]);
const PDF_LIKE = Buffer.concat([Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"), Buffer.from([0x78, 0x9c, 0x80, 0xff, 0x00])]);

describe("api command helpers", () => {
  it("expands {condo} and prefixes relative paths with /api/", () => {
    expect(expandPath("condominium/{condo}/board", 1234)).toBe("/api/condominium/1234/board");
    expect(expandPath("/identity/v1/users/me", 1)).toBe("/identity/v1/users/me");
    expect(() => expandPath("https://phmdigital.se/api/x", 1)).toThrow(/not a URL/);
  });

  it("splits key=value on the first =", () => {
    expect(parseKeyValue("filter=name ilike %a=b%")).toEqual(["filter", "name ilike %a=b%"]);
    expect(() => parseKeyValue("novalue")).toThrow(/key=value/);
  });

  it("types JSON-looking field values", () => {
    expect(parseFieldValue("42")).toBe(42);
    expect(parseFieldValue("true")).toBe(true);
    expect(parseFieldValue("null")).toBeNull();
    expect(parseFieldValue('{"a":1}')).toEqual({ a: 1 });
    expect(parseFieldValue("[oops")).toBe("[oops");
    expect(parseFieldValue("0701234567x")).toBe("0701234567x");
  });

  it("detects binary vs text/JSON responses", () => {
    expect(isBinaryResponse(new Response(null, { headers: { "Content-Type": "application/pdf" } }), Buffer.from("%PDF-1.4"))).toBe(true);
    expect(
      isBinaryResponse(
        new Response(null, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" } }),
        DOCX_LIKE,
      ),
    ).toBe(true);
    expect(isBinaryResponse(new Response(null, { headers: { "Content-Type": "application/json; charset=utf-8" } }), Buffer.from('{"a":1}'))).toBe(false);
    expect(isBinaryResponse(new Response(null, { headers: { "Content-Type": "application/problem+json" } }), Buffer.from("{}"))).toBe(false);
    expect(isBinaryResponse(new Response(null, { headers: { "Content-Type": "text/plain" } }), Buffer.from([0x80, 0xff, 0x00]))).toBe(true);
    expect(isBinaryResponse(new Response(null), Buffer.alloc(0))).toBe(false);
  });
});

describe("writeApiResponse (binary safety, --raw, --include, --output)", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let mock: ReturnType<typeof mockFetch>;
  let client: PhmClient;

  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir());
    const store = new TokenStore(dir);
    await store.saveTokens({ accessToken: "opaque", refreshToken: null });
    mock = mockFetch();
    const http = new HttpClient({ baseUrl: "https://phmdigital.se", fetch: mock.fetch });
    client = new PhmClient(http, new TokenRefresher(http, store));
  });
  afterEach(() => cleanup());

  it("preserves binary bytes identically with --raw and adds no trailing newline", async () => {
    mock.replyBytes(200, DOCX_LIKE, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const response = await client.request("/api/condominium/3648/files/4316481");
    const stdout = bufferStream(false);
    const stderr = bufferStream(false);

    const { ok } = await writeApiResponse(response, { raw: true, stdout, stderr });

    expect(ok).toBe(true);
    expect(stdout.buffer().equals(DOCX_LIKE)).toBe(true);
    expect(stdout.buffer().length).toBe(DOCX_LIKE.length);
    expect(stderr.buffer().length).toBe(0);
  });

  it("preserves binary PDF bytes with --raw and --include without corrupting the body", async () => {
    mock.replyBytes(200, PDF_LIKE, { "Content-Type": "application/pdf" });
    const response = await client.request("/api/condominium/3648/files/3559528");
    const stdout = bufferStream(false);
    const stderr = bufferStream(false);

    const { ok } = await writeApiResponse(response, { raw: true, include: true, stdout, stderr });

    expect(ok).toBe(true);
    const out = stdout.buffer();
    const sep = out.indexOf(Buffer.from("\n\n"));
    expect(sep).toBeGreaterThan(0);
    const headerText = out.subarray(0, sep).toString("utf8");
    expect(headerText).toContain("HTTP 200");
    expect(headerText).toContain("content-type: application/pdf");
    const bodyBytes = out.subarray(sep + 2);
    expect(bodyBytes.equals(PDF_LIKE)).toBe(true);
  });

  it("writes exact binary bytes to a file with --output and prints headers to stdout with --include", async () => {
    mock.replyBytes(200, DOCX_LIKE, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const response = await client.request("/api/condominium/3648/files/4316481");
    const outFile = path.join(dir, "protocol.docx");
    const stdout = bufferStream(true);
    const stderr = bufferStream(true);

    const { ok } = await writeApiResponse(response, { include: true, output: outFile, stdout, stderr });

    expect(ok).toBe(true);
    const written = await readFile(outFile);
    expect(written.equals(DOCX_LIKE)).toBe(true);
    expect(stdout.buffer().toString("utf8")).toContain("HTTP 200");
    expect(stderr.buffer().length).toBe(0);
  });

  it("supports --output - for raw binary bytes to stdout", async () => {
    mock.replyBytes(200, ALL_BYTES, { "Content-Type": "application/octet-stream" });
    const response = await client.request("/api/condominium/3648/files/1");
    const stdout = bufferStream(false);

    const { ok } = await writeApiResponse(response, { output: "-", stdout });

    expect(ok).toBe(true);
    expect(stdout.buffer().equals(ALL_BYTES)).toBe(true);
  });

  it("does not write --output file on non-2xx and reports error details on stderr", async () => {
    mock.reply(404, { message: "File not found" });
    const response = await client.request("/api/condominium/3648/files/9999999");
    const outFile = path.join(dir, "should-not-exist.docx");
    const stdout = bufferStream(false);
    const stderr = bufferStream(false);

    const { ok } = await writeApiResponse(response, { output: outFile, stdout, stderr });

    expect(ok).toBe(false);
    await expect(stat(outFile)).rejects.toMatchObject({ code: "ENOENT" });
    expect(stdout.buffer().length).toBe(0);
    const errText = stripVTControlCharacters(stderr.buffer().toString("utf8"));
    expect(errText).toContain("File not found");
    expect(errText).toContain("HTTP 404");
  });

  it("writes raw binary bytes when piped without --raw, and warns instead of dumping to a TTY", async () => {
    mock.replyBytes(200, PDF_LIKE, { "Content-Type": "application/pdf" });
    const resPiped = await client.request("/api/condominium/3648/files/3559528");
    const pipedOut = bufferStream(false);
    const pipedErr = bufferStream(false);

    expect((await writeApiResponse(resPiped, { stdout: pipedOut, stderr: pipedErr })).ok).toBe(true);
    expect(pipedOut.buffer().equals(PDF_LIKE)).toBe(true);
    expect(pipedErr.buffer().length).toBe(0);

    mock.replyBytes(200, PDF_LIKE, { "Content-Type": "application/pdf" });
    const resTty = await client.request("/api/condominium/3648/files/3559528");
    const ttyOut = bufferStream(true);
    const ttyErr = bufferStream(true);

    expect((await writeApiResponse(resTty, { stdout: ttyOut, stderr: ttyErr })).ok).toBe(true);
    expect(ttyOut.buffer().length).toBe(0);
    expect(ttyErr.buffer().toString("utf8")).toContain("Binary response (application/pdf");
  });

  it("pretty-prints JSON by default with trailing newline and handles raw JSON without extra newline", async () => {
    mock.reply(200, { id: 1, ok: true });
    const resPretty = await client.request("/api/condominium/3648/board");
    const prettyOut = bufferStream(false);
    await writeApiResponse(resPretty, { stdout: prettyOut });
    expect(prettyOut.buffer().toString("utf8")).toBe('{\n  "id": 1,\n  "ok": true\n}\n');

    mock.reply(200, { id: 1, ok: true });
    const resRaw = await client.request("/api/condominium/3648/board");
    const rawOut = bufferStream(false);
    await writeApiResponse(resRaw, { raw: true, stdout: rawOut });
    expect(rawOut.buffer().toString("utf8")).toBe('{"id":1,"ok":true}');
  });

  it("handles empty bodies and binary non-2xx responses sensibly", async () => {
    mock.replyBytes(500, Buffer.from([0x80, 0xff, 0x00]), { "Content-Type": "application/octet-stream" });
    const resErr = await client.request("/api/condominium/3648/files/1");
    const outFile = path.join(dir, "nope.bin");
    const stderr = bufferStream(false);
    const { ok } = await writeApiResponse(resErr, { output: outFile, stderr });
    expect(ok).toBe(false);
    expect(stripVTControlCharacters(stderr.buffer().toString("utf8"))).toContain("Binary error response");
    expect(stripVTControlCharacters(stderr.buffer().toString("utf8"))).toContain("HTTP 500");

    mock.reply(204);
    const resEmpty = await client.request("/api/condominium/3648/board");
    const stdout = bufferStream(false);
    expect((await writeApiResponse(resEmpty, { stdout })).ok).toBe(true);
    expect(stdout.buffer().length).toBe(0);
  });
});
