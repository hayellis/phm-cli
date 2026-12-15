import { describe, expect, it } from "vitest";
import { nextVersion, setPackageVersion, setSourceVersion } from "../scripts/version.js";

describe("nextVersion", () => {
  it("bumps by keyword", () => {
    expect(nextVersion("0.1.9", "patch")).toBe("0.1.10");
    expect(nextVersion("0.1.9", "minor")).toBe("0.2.0");
    expect(nextVersion("0.1.9", "major")).toBe("1.0.0");
  });

  it("accepts an explicit newer version", () => {
    expect(nextVersion("0.1.0", "0.3.0")).toBe("0.3.0");
    expect(nextVersion("0.9.0", "0.10.0")).toBe("0.10.0");
  });

  it("rejects older, equal or malformed versions", () => {
    expect(() => nextVersion("0.2.0", "0.1.5")).toThrow(/not newer/);
    expect(() => nextVersion("0.2.0", "0.2.0")).toThrow(/not newer/);
    expect(() => nextVersion("0.2.0", "v0.3.0")).toThrow(/Expected/);
    expect(() => nextVersion("0.2.0", "0.3")).toThrow(/Expected/);
    expect(() => nextVersion("0.2.0", "bogus")).toThrow(/Expected/);
  });
});

describe("setPackageVersion / setSourceVersion", () => {
  it("replaces only the version, keeping formatting", () => {
    const pkg = '{\n  "name": "x",\n  "version": "0.1.0",\n  "dependencies": { "y": "0.1.0" }\n}\n';
    expect(setPackageVersion(pkg, "0.2.0")).toBe(pkg.replace('"version": "0.1.0"', '"version": "0.2.0"'));
    expect(setSourceVersion('export const VERSION = "0.1.0";\n', "0.2.0")).toBe('export const VERSION = "0.2.0";\n');
  });

  it("fails loudly when the field is missing", () => {
    expect(() => setPackageVersion("{}", "1.0.0")).toThrow();
    expect(() => setSourceVersion("", "1.0.0")).toThrow();
  });
});
