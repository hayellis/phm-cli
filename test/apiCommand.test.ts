import { describe, expect, it } from "vitest";
import { expandPath, parseFieldValue, parseKeyValue } from "../src/commands/api.js";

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
});
