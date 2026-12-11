import { describe, expect, it } from "vitest";
import { dateFilter, eqFilter, escapeLike, facetFilter, paging, searchFilter } from "../src/api/query.js";

describe("query builders", () => {
  it("escapes ilike wildcards and backslashes", () => {
    expect(escapeLike("50% off\\")).toBe("50\\% off\\\\");
  });

  it("builds one ilike filter across fields, ignoring blank text", () => {
    expect(searchFilter(["a.name", "b.email"], " Ann% ")).toEqual([["filter", "a.name ilike %Ann\\%% or b.email ilike %Ann\\%%"]]);
    expect(searchFilter(["a"], "  ")).toEqual([]);
    expect(searchFilter(["a"], undefined)).toEqual([]);
  });

  it("turns comma-separated facets into an or-filter", () => {
    expect(facetFilter("contractStatus", "VALID, ENDED,")).toEqual([["filter", "contractStatus eq VALID or contractStatus eq ENDED"]]);
    expect(facetFilter("x", undefined)).toEqual([]);
    expect(facetFilter("x", " , ")).toEqual([]);
  });

  it("rejects facet values that would inject filter syntax", () => {
    expect(() => facetFilter("contractStatus", "VALID or id eq 1")).toThrow(/Invalid value/);
    expect(() => facetFilter("contractStatus", "VALID\nx")).toThrow(/Invalid value/);
  });

  it("validates dates strictly", () => {
    expect(dateFilter("contractFromDate", "ge", "2026-01-31")).toEqual([["filter", "contractFromDate ge 2026-01-31"]]);
    expect(dateFilter("d", "le", undefined)).toEqual([]);
    for (const bad of ["2026-13-01", "2026-02-30", "26-01-01", "2026-1-1"]) {
      expect(() => dateFilter("d", "ge", bad)).toThrow(/yyyy-mm-dd/);
    }
  });

  it("builds eq filters and paging", () => {
    expect(eqFilter("rentalContractId", 5)).toEqual([["filter", "rentalContractId eq 5"]]);
    expect(eqFilter("x", undefined)).toEqual([]);
    expect(paging(20)).toEqual([["limit", "20"]]);
    expect(paging(20, 40)).toEqual([["limit", "20"], ["offset", "40"]]);
  });
});
