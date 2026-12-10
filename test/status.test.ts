import { describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { describeTokens } from "../src/commands/status.js";
import { renderTable } from "../src/output.js";
import { fakeJwt } from "./helpers.js";

const now = new Date("2026-12-11T00:00:00Z");
const exp = (iso: string) => Date.parse(iso) / 1000;

describe("describeTokens", () => {
  it("reports valid and expired JWTs with minutes left", () => {
    const [access, refresh] = describeTokens(
      {
        accessToken: fakeJwt({ type: "access", exp: exp("2026-12-11T00:09:54Z") }),
        refreshToken: fakeJwt({ type: "refresh", exp: exp("2026-12-10T23:00:00Z") }),
      },
      now,
    );
    expect(access).toEqual({ token: "access", type: "access", expiresAt: "2026-12-11T00:09:54.000Z", minutesLeft: 9.9, status: "valid" });
    expect(refresh).toMatchObject({ token: "refresh", status: "expired", minutesLeft: -60 });
  });

  it("handles missing and opaque tokens", () => {
    const [access, refresh] = describeTokens({ accessToken: "opaque", refreshToken: null }, now);
    expect(access).toMatchObject({ status: "unparseable", expiresAt: null });
    expect(refresh).toMatchObject({ status: "missing", type: null });
  });
});

describe("renderTable", () => {
  it("aligns columns ignoring ANSI colour codes", () => {
    const out = stripVTControlCharacters(renderTable(["A", "Bee"], [["\u001b[32mlong value\u001b[39m", "x"]]));
    expect(out.split("\n")).toEqual([
      "┌────────────┬─────┐",
      "│ A          │ Bee │",
      "├────────────┼─────┤",
      "│ long value │ x   │",
      "└────────────┴─────┘",
    ]);
  });
});
