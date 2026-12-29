import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhmApiError, PhmClient } from "../src/api/client.js";
import { downloadFile, parseContentDispositionFilename, sanitizeFilename } from "../src/api/condominium.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { downloadCommand, runDownload } from "../src/commands/download.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

function bufferStream(): Writable & { buffer: () => Buffer } {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
  }) as Writable & { buffer: () => Buffer };
  stream.buffer = () => Buffer.concat(chunks);
  return stream;
}

const ALL_BYTES = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
const DOCX_BYTES = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.from([0x14, 0x00, 0x80, 0xff, 0x00]), ALL_BYTES]);
const PDF_BYTES = Buffer.concat([Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"), Buffer.from([0x80, 0xfe, 0xff, 0x00])]);

describe("parseContentDispositionFilename & sanitizeFilename", () => {
  it("prefers UTF-8 filename* over ASCII filename (real PHM header)", () => {
    const header =
      'attachment; filename="Motesprotokoll Styrelsemote 63, 2026-04-21.docx"; filename*=UTF-8\'\'M%C3%B6tesprotokoll%20Styrelsem%C3%B6te%2063%2C%202026-04-21.docx';
    expect(parseContentDispositionFilename(header)).toBe("Mötesprotokoll Styrelsemöte 63, 2026-04-21.docx");
  });

  it("handles language tags, ISO-8859-1, quoted semicolons and unquoted filenames", () => {
    expect(parseContentDispositionFilename("attachment; filename*=utf-8'sv'Kallelse%20%C3%A5rsst%C3%A4mma.pdf")).toBe(
      "Kallelse årsstämma.pdf",
    );
    expect(parseContentDispositionFilename("attachment; filename*=ISO-8859-1''%D6versikt.pdf")).toBe("Översikt.pdf");
    expect(parseContentDispositionFilename('inline; filename="a;b \\"c\\".pdf"')).toBe('a;b "c".pdf');
    expect(parseContentDispositionFilename("attachment; filename=simple.pdf")).toBe("simple.pdf");
  });

  it("falls back to filename when filename* is malformed", () => {
    expect(parseContentDispositionFilename('attachment; filename*=UTF-8\'\'%ZZbad; filename="fallback.pdf"')).toBe("fallback.pdf");
  });

  it("strips path traversal and control characters", () => {
    expect(parseContentDispositionFilename('attachment; filename="../../etc/passwd"')).toBe("passwd");
    expect(parseContentDispositionFilename("attachment; filename*=UTF-8''..%2F..%2Fsecret.docx")).toBe("secret.docx");
    expect(parseContentDispositionFilename('attachment; filename=".."')).toBeNull();
    expect(parseContentDispositionFilename("attachment")).toBeNull();
    expect(parseContentDispositionFilename(null)).toBeNull();
    expect(sanitizeFilename("bad\x00name\r\n.pdf")).toBe("badname.pdf");
    expect(sanitizeFilename(".")).toBeNull();
  });
});

describe("downloadFile & runDownload", () => {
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

  it("downloads exact binary bytes and parses Content-Disposition", async () => {
    mock.replyBytes(200, DOCX_BYTES, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition":
        'attachment; filename="Motesprotokoll.docx"; filename*=UTF-8\'\'M%C3%B6tesprotokoll.docx',
    });

    const file = await downloadFile(client, 3648, 4316481);
    expect(mock.captured[0]!.path).toBe("/api/condominium/3648/files/4316481");
    expect(mock.captured[0]!.headers.get("accept")).toBe("*/*");
    expect(file.data.equals(DOCX_BYTES)).toBe(true);
    expect(file.filename).toBe("Mötesprotokoll.docx");
  });

  it("throws PhmApiError on non-2xx file responses", async () => {
    mock.reply(404, { message: "Not found" });
    await expect(downloadFile(client, 3648, 9999999)).rejects.toThrow(PhmApiError);
  });

  it("saves into current directory using server filename and refuses overwrite without --force", async () => {
    const outDir = path.join(dir, "work");
    const stdout = bufferStream();
    const stderr = bufferStream();

    mock.replyBytes(200, DOCX_BYTES, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": "attachment; filename*=UTF-8''M%C3%B6te%2063.docx",
    });
    const first = await runDownload(client, 3648, [4316481], { cwd: outDir, stdout, stderr });
    expect(first.failed).toEqual([]);
    expect(first.saved).toHaveLength(1);
    const savedPath = path.join(outDir, "Möte 63.docx");
    expect((await readFile(savedPath)).equals(DOCX_BYTES)).toBe(true);
    expect(stdout.buffer().toString("utf8")).toContain("Saved Möte 63.docx");

    // Second run without --force fails instead of overwriting
    mock.replyBytes(200, PDF_BYTES, {
      "Content-Disposition": "attachment; filename*=UTF-8''M%C3%B6te%2063.docx",
    });
    const second = await runDownload(client, 3648, [4316481], { cwd: outDir, stdout, stderr });
    expect(second.failed).toHaveLength(1);
    expect(second.failed[0]!.message).toContain("already exists");
    expect((await readFile(savedPath)).equals(DOCX_BYTES)).toBe(true);

    // With --force it overwrites
    mock.replyBytes(200, PDF_BYTES, {
      "Content-Disposition": "attachment; filename*=UTF-8''M%C3%B6te%2063.docx",
    });
    const third = await runDownload(client, 3648, [4316481], { cwd: outDir, force: true, stdout, stderr });
    expect(third.failed).toEqual([]);
    expect((await readFile(savedPath)).equals(PDF_BYTES)).toBe(true);
  });

  it("saves multiple files into a new directory and falls back to file-<id>.<ext> when header is absent", async () => {
    mock.replyBytes(200, DOCX_BYTES, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": 'attachment; filename="a.docx"',
    });
    mock.replyBytes(200, PDF_BYTES, { "Content-Type": "application/pdf" });

    const targetDir = path.join(dir, "protocols");
    const stdout = bufferStream();
    const stderr = bufferStream();

    const result = await runDownload(client, 3648, [101, 102], { cwd: dir, output: "protocols", stdout, stderr });
    expect(result.failed).toEqual([]);
    expect(result.saved).toHaveLength(2);
    expect((await readFile(path.join(targetDir, "a.docx"))).equals(DOCX_BYTES)).toBe(true);
    expect((await readFile(path.join(targetDir, "file-102.pdf"))).equals(PDF_BYTES)).toBe(true);
  });

  it("saves a single file to an explicit file path or streams exact bytes to stdout with -o -", async () => {
    mock.replyBytes(200, DOCX_BYTES, { "Content-Type": "application/octet-stream" });
    const explicit = path.join(dir, "custom.docx");
    const out1 = bufferStream();
    const r1 = await runDownload(client, 3648, [4316481], { cwd: dir, output: explicit, stdout: out1 });
    expect(r1.failed).toEqual([]);
    expect((await readFile(explicit)).equals(DOCX_BYTES)).toBe(true);

    mock.replyBytes(200, PDF_BYTES, { "Content-Type": "application/pdf" });
    const out2 = bufferStream();
    const r2 = await runDownload(client, 3648, [3559528], { cwd: dir, output: "-", stdout: out2 });
    expect(r2.failed).toEqual([]);
    expect(out2.buffer().equals(PDF_BYTES)).toBe(true);
  });

  it("rejects invalid multi-file output targets and continues after a single failed ID", async () => {
    await expect(runDownload(client, 3648, [1, 2], { cwd: dir, output: "-" })).rejects.toThrow(/multiple files to stdout/);

    const existingFile = path.join(dir, "regular.txt");
    await writeFile(existingFile, "x");
    await expect(runDownload(client, 3648, [1, 2], { cwd: dir, output: existingFile })).rejects.toThrow(/not a directory/);

    mock.reply(404, { message: "Missing" });
    mock.replyBytes(200, PDF_BYTES, { "Content-Disposition": 'attachment; filename="ok.pdf"' });
    const stdout = bufferStream();
    const stderr = bufferStream();
    const res = await runDownload(client, 3648, [999, 200], { cwd: dir, stdout, stderr });
    expect(res.failed).toHaveLength(1);
    expect(res.saved).toHaveLength(1);
    expect(stripVTControlCharacters(stderr.buffer().toString("utf8"))).toContain("HTTP 404");
    expect((await readFile(path.join(dir, "ok.pdf"))).equals(PDF_BYTES)).toBe(true);
  });

  it("parses multiple file IDs in Commander and rejects invalid IDs", async () => {
    const cmd = downloadCommand().exitOverride();
    let parsed: number[] = [];
    cmd.action((ids: number[]) => {
      parsed = ids;
    });
    await cmd.parseAsync(["node", "download", "4316481", "3559528"]);
    expect(parsed).toEqual([4316481, 3559528]);

    const bad = downloadCommand().exitOverride().configureOutput({ writeErr: () => {} });
    await expect(bad.parseAsync(["node", "download", "not-a-number"])).rejects.toThrow(/positive integer/);
  });
});
