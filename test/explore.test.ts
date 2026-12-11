import { describe, expect, it } from "vitest";
import { isAllowedApiPath } from "../src/api/paths.js";
import { REDACTED, redactSensitive } from "../src/redact.js";

describe("redactSensitive", () => {
  it("blanks identity numbers and door codes at any depth, keeping everything else", () => {
    const input = {
      id: 1,
      organizationNo: "198001011234",
      contact: { name: "Anna", ssn: "19800101-1234" },
      contacts: [{ contact: { ssn: null, name: "Bo" } }],
      appartmentDoorCode: "4321",
      appartmentMasterKey: "",
      reporterSsn: "x",
      brokerSsn: "y",
    };
    expect(redactSensitive(input)).toEqual({
      id: 1,
      organizationNo: REDACTED,
      contact: { name: "Anna", ssn: REDACTED },
      contacts: [{ contact: { ssn: null, name: "Bo" } }],
      appartmentDoorCode: REDACTED,
      appartmentMasterKey: "",
      reporterSsn: REDACTED,
      brokerSsn: REDACTED,
    });
    expect(input.contact.ssn).toBe("19800101-1234"); // input untouched
  });
});

describe("isAllowedApiPath", () => {
  it("accepts condominium-relative paths with queries", () => {
    expect(isAllowedApiPath("v2/objects?limit=5&showContacts=True")).toBe(true);
    expect(isAllowedApiPath("v2/invoices?limit=10&filter=rentalContractId eq 5")).toBe(true);
    expect(isAllowedApiPath("so/service-orders/9")).toBe(true);
    expect(isAllowedApiPath("v2/x?filter=a eq 1\nHost: evil")).toBe(false);
  });

  it("rejects absolute URLs, leading slashes, traversal and whitespace in the path", () => {
    for (const bad of ["https://evil.example/x", "/api/x", "//evil.example", "v2/../../token", "v2/a b", "", "v2/x#frag"]) {
      expect(isAllowedApiPath(bad)).toBe(false);
    }
  });
});
