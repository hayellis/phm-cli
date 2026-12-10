import { Command } from "commander";
import { styleText } from "node:util";
import { loadOptions } from "../config.js";
import { renderTable, formatUtc } from "../output.js";
import { TokenStore, jwtExpiresAt, parseJwtMetadata, type StoredTokens } from "../auth/tokenStore.js";

export interface TokenStatus {
  token: "access" | "refresh";
  type: string | null;
  expiresAt: string | null;
  /** Minutes until expiry; negative once expired. Null for missing or opaque tokens. */
  minutesLeft: number | null;
  status: "valid" | "expired" | "missing" | "unparseable";
}

export function describeTokens(tokens: StoredTokens, now = new Date()): TokenStatus[] {
  return (["access", "refresh"] as const).map((token) => {
    const raw = token === "access" ? tokens.accessToken : tokens.refreshToken;
    if (!raw) return { token, type: null, expiresAt: null, minutesLeft: null, status: "missing" };
    const meta = parseJwtMetadata(raw);
    const expires = jwtExpiresAt(meta);
    if (!expires) return { token, type: meta?.type ?? null, expiresAt: null, minutesLeft: null, status: "unparseable" };
    const minutesLeft = (expires.getTime() - now.getTime()) / 60_000;
    return {
      token,
      type: meta?.type ?? null,
      expiresAt: expires.toISOString(),
      minutesLeft: Math.round(minutesLeft * 10) / 10,
      status: minutesLeft > 0 ? "valid" : "expired",
    };
  });
}

function statusCell(s: TokenStatus): string {
  switch (s.status) {
    case "valid":
      return styleText("green", `Valid (${formatMinutes(s.minutesLeft!)} left)`);
    case "expired":
      return styleText("red", "Expired");
    case "missing":
      return styleText("gray", "Missing");
    case "unparseable":
      return styleText("gray", "Opaque (expiry unknown)");
  }
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes.toFixed(1)}m`;
  const h = Math.floor(minutes / 60);
  return `${h}h ${Math.floor(minutes - h * 60)}m`;
}

export function statusCommand(): Command {
  return new Command("status")
    .description("Show the cached login: token expiry times and the selected condominium.")
    .option("--json", "print machine-readable JSON")
    .action(async (flags: { json?: boolean }) => {
      const store = new TokenStore(loadOptions().configDir);
      const tokens = await store.getTokens();
      if (!tokens) {
        if (flags.json) console.log(JSON.stringify({ loggedIn: false, tokenFile: store.tokenFile }, null, 2));
        else console.log(styleText("yellow", "No cached tokens found. Run 'phm-cli login'."));
        process.exitCode = 1;
        return;
      }

      const statuses = describeTokens(tokens);
      if (flags.json) {
        console.log(
          JSON.stringify(
            {
              loggedIn: true,
              condominiumId: tokens.condominiumId ?? null,
              updatedAt: tokens.updatedAt ?? null,
              tokenFile: store.tokenFile,
              tokens: statuses,
            },
            null,
            2,
          ),
        );
        return;
      }

      console.log(
        renderTable(
          ["Token", "Type", "Expires (UTC)", "Status"],
          statuses.map((s) => [
            s.token === "access" ? "Access token" : "Refresh token",
            s.type ?? "-",
            s.expiresAt ? formatUtc(new Date(s.expiresAt)) : "-",
            statusCell(s),
          ]),
        ),
      );
      console.log(`Condominium: ${tokens.condominiumId ?? "-"}`);
      if (statuses.find((s) => s.token === "refresh")?.status === "expired") {
        console.log(styleText("yellow", "The refresh token has expired. Run 'phm-cli login'."));
      }
    });
}
