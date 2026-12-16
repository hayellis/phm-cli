import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PhmClient } from "../src/api/client.js";
import {
  downloadFile,
  parseContentDispositionFilename,
  resolveFilePath,
} from "../src/api/condominium.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { fallbackFilename, resolveOutputPath } from "../src/commands/download.js";
import { writePrivate } from "../src/fs.js";
import { HttpClient } from "../src/http.js";
import { tempDir } from "./helpers.js";

describe("parseContentDispositionFilename", () => {
  it("prefers RFC 5987 UTF-8 filename* over ASCII filename", () => {
    const header =
      'attachment; filename="67 - Styrelsemote.pdf"; filename*=UTF-8\'\'67%20-%20Styrelsem%C3%B6te.pdf';
    expect(parseContentDispositionFilename(header)).toBe("67 - Styrelsemöte.pdf");
  });

  it("handles quoted and unquoted filename parameters", () => {
    expect(parseContentDispositionFilename('attachment; filename="report.pdf"')).toBe("report.pdf");
    expect(parseContentDispositionFilename("attachment; filename=notes.txt; size=12")).toBe("notes.txt");
    expect(parseContentDispositionFilename(null)).toBeNull();
    expect(parseContentDispositionFilename("inline")).toBeNull();
  });

  it("strips directory components and rejects dot segments", () => {
    expect(parseContentDispositionFilename('attachment; filename="../../etc/passwd"')).toBe("passwd");
    expect(parseContentDispositionFilename('attachment; filename="C:\\\\temp\\\\evil.pdf"')).toBe("evil.pdf");
    expect(parseContentDispositionFilename('attachment; filename=".."')).toBeNull();
    expect(parseContentDispositionFilename('attachment; filename="."')).toBeNull();
  });
});

describe("resolveFilePath", () => {
  it("maps numeric IDs to files/{id} and accepts safe condominium-relative paths", () => {
    expect(resolveFilePath(1234, 4854325)).toBe("/api/condominium/1234/files/4854325");
    expect(resolveFilePath(1234, "4854325")).toBe("/api/condominium/1234/files/4854325");
    expect(resolveFilePath(1234, "so/service-orders/9/files/12")).toBe("/api/condominium/1234/so/service-orders/9/files/12");
  });

  it("rejects zero, traversal paths and absolute URLs", () => {
    expect(() => resolveFilePath(1234, 0)).toThrow(/Invalid file ID/);
    expect(() => resolveFilePath(1234, "../other")).toThrow(/Invalid file ID or path/);
    expect(() => resolveFilePath(1234, "https://evil.example/file")).toThrow(/Invalid file ID or path/);
    expect(() => resolveFilePath(1234, "/api/condominium/1/files/2")).toThrow(/Invalid file ID or path/);
  });
});

describe("downloadFile", () => {
  let dir: string;
  let cleanup: () => Promise<void>;

  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  it("downloads binary bytes and extracts the filename", async () => {
    const store = new TokenStore(dir);
    await store.saveTokens({ accessToken: "opaque", refreshToken: null });
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]); // %PDF + non-UTF-8 bytes
    const urls: URL[] = [];
    const http = new HttpClient({
      baseUrl: "https://phmdigital.se",
      fetch: async (input) => {
        urls.push(new URL(String(input)));
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": "attachment; filename*=UTF-8''Protokoll%20%C3%A5r.pdf",
          },
        });
      },
    });
    const client = new PhmClient(http, new TokenRefresher(http, store));

    const result = await downloadFile(client, 1234, 99);
    expect(urls[0]!.pathname).toBe("/api/condominium/1234/files/99");
    expect(result.filename).toBe("Protokoll år.pdf");
    expect(result.contentType).toBe("application/pdf");
    expect(result.data).toEqual(bytes);
  });

  it("throws PhmApiError on non-2xx responses", async () => {
    const store = new TokenStore(dir);
    await store.saveTokens({ accessToken: "opaque", refreshToken: null });
    const http = new HttpClient({
      baseUrl: "https://phmdigital.se",
      fetch: async () =>
        new Response(JSON.stringify({ message: "Resource not found." }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
    });
    const client = new PhmClient(http, new TokenRefresher(http, store));

    await expect(downloadFile(client, 1234, 99)).rejects.toThrow("failed with HTTP 404 (Resource not found.)");
  });
});

describe("output path resolution and private writes", () => {
  let dir: string;
  let cleanup: () => Promise<void>;

  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  it("resolves default, directory and explicit output paths", () => {
    expect(fallbackFilename("4854325")).toBe("file-4854325");
    expect(fallbackFilename("so/service-orders/9/files/12")).toBe("12");
    expect(resolveOutputPath(undefined, "protokoll.pdf", "file-1", false)).toBe(path.resolve("protokoll.pdf"));
    expect(resolveOutputPath(undefined, null, "file-1", false)).toBe(path.resolve("file-1"));
    expect(resolveOutputPath("/tmp/out", "protokoll.pdf", "file-1", true)).toBe(path.resolve("/tmp/out", "protokoll.pdf"));
    expect(resolveOutputPath("/tmp/out/", "protokoll.pdf", "file-1", false)).toBe(path.resolve("/tmp/out", "protokoll.pdf"));
    expect(resolveOutputPath("/tmp/custom.pdf", "protokoll.pdf", "file-1", false)).toBe(path.resolve("/tmp/custom.pdf"));
  });

  it("refuses to overwrite when exclusive is true and overwrites when false", async () => {
    const file = path.join(dir, "sample.bin");
    const first = new Uint8Array([1, 2, 3]);
    const second = new Uint8Array([4, 5]);
    await writePrivate(file, first, { exclusive: true });
    expect(new Uint8Array(await readFile(file))).toEqual(first);
    await expect(writePrivate(file, second, { exclusive: true })).rejects.toMatchObject({ code: "EEXIST" });
    await writePrivate(file, second, { exclusive: false });
    expect(new Uint8Array(await readFile(file))).toEqual(second);
  });
});
