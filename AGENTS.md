# AGENTS.md — phm-cli

TypeScript CLI (`phm-cli`) for the PHM Digital REST API (https://phmdigital.se). Port of the C# tool in `../phm-tools` — use it as the reference for endpoints, models and behaviour (`src/PhmDigital.Core`, `src/PhmDigital.Cli`).

## Stack

- Node 24 + pnpm 10, pinned in `mise.toml`; `node_modules/.bin` is on mise's PATH. Run things via `mise run <task>` (`install`, `build`, `bundle`, `dev`, `typecheck`, `test`, `bump`) or `mise x -- <cmd>`.
- Releases go to npmjs.org (`@hayellis/phm-cli`, provenance; `NPM_TOKEN` secret for the first publish, then trusted publishing) and to GitHub Releases (`phm-cli.mjs`, an esbuild bundle from `scripts/bundle.ts`). No registry auth is needed to install. Users install with mise (`npm:@hayellis/phm-cli` with `allow_low_downloads = true`, since mise rejects new or rarely downloaded npm packages, or `github:hayellis/phm-cli`; plus `node = "24"`; see README "Install") or `npm i -g`.
- TypeScript 7 (`tsc`), ESM (`"type": "module"`, NodeNext — relative imports use `.js` extensions).
- `commander` (commands/options), `@inquirer/prompts` (interactive prompts), `node:util` `styleText` for colour.
- `vitest` for tests, `tsx` for running from source.

## Layout

| Path | Purpose |
|---|---|
| `src/cli.ts` | Entry point; registers commands, maps errors to exit codes |
| `src/config.ts` | `loadOptions()` from env + constants (base URL, identity client id) |
| `src/http.ts` | `HttpClient` fetch wrapper (base URL, `Accept-Language: se`, manual cookie jar, timeouts, verbose log) + IPv4-first DNS |
| `src/auth/` | `LoginService` (OTP session flow → `/api/token`), `TokenStore` (tokens.json + trusted-device, env seed tokens), `TokenRefresher` (refresh 60s before expiry via `/api/token/refresh`, one shared in-flight refresh), models |
| `src/api/client.ts` | `PhmClient`: authenticated requests; on 401 forces one refresh and retries once. `json`/`get` throw `PhmApiError` on non-2xx; `withQuery` builds repeated query params |
| `src/api/query.ts` | PHM query builders (port of C# PhmQuery): `searchFilter` (ilike, escaped), `facetFilter` (CSV → or-filter, rejects ` or `), `dateFilter` (strict yyyy-mm-dd), `eqFilter`, `paging`, `order` |
| `src/api/condominium.ts`, `src/api/models.ts` | Typed endpoint functions over `PhmClient`; response types for every entity in `docs/data-model.md` (unconfirmed links noted in comments) |
| `src/context.ts` | `createContext()` wires options → store → http → refresher → client; `resolveCondominiumId` (flag, env, login choice; errors if none) |
| `src/commands/` | One file per command, exporting a `Command` factory (`login`, `status`, `api`, `download`, `export`, `addresses`, `objects`/`object`, `residents`/`resident`, `members`/`member`, `contacts`/`contact`, `share-transactions`/`share-transaction`, `owner-transfers`/`owner-transfer`, `service-orders`/`service-order`, `invoices`/`invoice`, `meetings`/`meeting`); data commands use `dataCommand()`/`dataContext()` from `shared.ts` |
| `src/redact.ts`, `src/api/paths.ts` | `redactSensitive` (blanks identity numbers and door codes at any depth) and `isAllowedApiPath` (condominium-relative GET paths only) |
| `scripts/bump.ts`, `scripts/version.ts` | `mise run bump -- <patch\|minor\|major\|X.Y.Z> [--push] [--dry-run]`: guarded version bump (clean, on master, in sync), checks, commit `Release vX.Y.Z` + annotated tag; rolls back on failure. Pure helpers in `version.ts` (tested) |
| `scripts/explore.ts`, `scripts/explore.html` | `mise run explore`: local data-model explorer (doc + diagram + live read-only API panel through the redacting proxy) |
| `src/export/` | `phm-cli export`: `collect.ts` (`fetchAllPages`, `withRetry` on 429/5xx/timeouts, `mapPool` bounded concurrency) and `export.ts` (`LISTS`/`DETAILS`/`LOOKUPS` specs, `runExport` → manifest). Add new entities to those specs |
| `src/fs.ts` | `writePrivate` (0600 files, 0700 dirs) and `readIfExists`, shared by the token store and the export |
| `src/update.ts`, `src/commands/update.ts` | Update check: latest release from GitHub's public API (`releases/latest`, no token), cached daily in `update-check.json` by a detached copy of the CLI (`PHM_UPDATE_CHECK_WORKER` env, handled at the top of `cli.ts`, so it works from the bundle too), notice on stderr (TTY only, not in CI, `PHM_NO_UPDATE_CHECK`). `installKind` (from the module path: mise npm/github install dirs, `node_modules`, other) picks the updater in `updateCommandFor`. Versions are validated as strict semver before reaching npm/mise. Keep `src/version.ts` equal to package.json (a test enforces it) |
| `src/output.ts` | `renderTable` (box table, ANSI-aware) and `formatUtc` for human output |
| `test/` | Hermetic vitest tests with an injected mock `fetch` (`test/helpers.ts`) |
| `.github/workflows/` | `ci.yml` (typecheck/test/build on push to master and PRs) and `release.yml` (on `v*` tag: verify tag = package.json version, `npm publish` to npmjs.org, then `pnpm pack` tarball + `phm-cli.mjs` bundle + SHA256SUMS onto a GitHub Release). CI uses `MISE_ENABLE_TOOLS=node,pnpm` so fnox/1Password isn't needed |

## Conventions

- The PHM data model (entities, ID links, confirmed vs unknown) is in `docs/data-model.md`; read it before adding data commands.
- Inject `fetch` (via `HttpClient`) and the config dir so code is testable; **never hit the real API from tests**.
- Token storage is shared with the C# tool: `~/.config/phm-digital/tokens.json` (`{accessToken, refreshToken, condominiumId, updatedAt}`) and `trusted-device`, both chmod 600. Keep the format compatible.
- Tokens may be opaque, not JWTs — `parseJwtMetadata` returns null for those.
- New data commands: build with `dataCommand(name)` (adds `-c/--condo`, `--json`), get the client and condominium with `dataContext(flags)`, put the endpoint in `src/api/condominium.ts`, and keep row/detail formatting in exported pure functions so it can be tested. `--json` prints the raw response.
- Human output must never include `ssn` (personnummer), a member's `organizationNo` (also a personnummer) or a service order's `appartmentDoorCode`/`appartmentMasterKey`/`reporterSsn`; tests assert this.
- API quirks: list endpoints reject `limit` > 100 (`-1` = all works for some, e.g. object-addresses, which otherwise pages at 20). Contract-holder lists use `rentalContact`, details use `contact`. Invoices carry the contact they were addressed to, so for co-owners filter by `rentalContractId`, not `contact.id`.
- `HttpClient` refuses requests to any origin other than the base URL, so tokens can't leak to another host.
- Anything that shows raw API data outside the terminal (e.g. the explorer) must pass it through `redactSensitive`; add new sensitive fields to `SENSITIVE_KEYS`.
- Never commit credentials, tokens or `.har` captures.

## Non-obvious

- `dns.setDefaultResultOrder("ipv4first")` in `src/http.ts` works around a phmdigital.se IPv6 address that blackholes TCP connections. Don't remove it.
- The identity service sets cookies (`trusted_device`, load-balancer stickiness) that must be resent on the OTP verification call; `HttpClient` handles this with an explicit `Map` jar.
- Live login testing: `mise run login` gets PHM_EMAIL/PHM_PASSWORD from 1Password through `[secrets.fnox]` + `fnox.toml`. It needs the system `op` (setgid `onepassword-cli`), not a mise-installed one. With a valid `trusted-device` file no SMS code is needed, so agents can run it without a terminal; if a code is required, ask the user to run it in a terminal.
