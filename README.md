# phm-cli

TypeScript command-line client for the [PHM Digital](https://phmdigital.se) platform. Port of the C# `phm` tool in `../phm-tools`.

## Install

phm-cli needs Node 24 or newer. Releases are published to [npmjs.org](https://www.npmjs.com/package/@hayellis/phm-cli) as `@hayellis/phm-cli`, and attached to each [GitHub Release](https://github.com/hayellis/phm-cli/releases) as a single file, `phm-cli.mjs`. Neither needs an account or token.

**With mise (recommended).** Add phm-cli to your global mise config (`~/.config/mise/config.toml`), then run `mise install`:

```toml
[tools]
node = "24"  # phm-cli runs on node; mise doesn't add it for you
"npm:@hayellis/phm-cli" = { version = "latest", minimum_release_age = "0s", allow_low_downloads = true }
```

To skip npm and use the single-file release instead, replace the second line with:

```toml
"github:hayellis/phm-cli" = { version = "latest", asset_pattern = "phm-cli.mjs", bin = "phm-cli", minimum_release_age = "0s" }
```

By default, mise waits 24 hours before using a new release; `minimum_release_age = "0s"` lets you get one on the day it's published. For `npm:` tools, mise also refuses packages that are new or rarely downloaded, as a supply-chain safeguard, and phm-cli is both. `allow_low_downloads = true` approves this package. The `github:` install isn't affected. To pin a version, use `version = "0.3.0"` instead of `latest`.

**With npm:**

```bash
npm install -g @hayellis/phm-cli
```

**Updating.** `phm-cli update` uses whatever installed it: `mise upgrade` for a mise tool, `npm install -g` for npm.

## Development setup

Tools (Node 24, pnpm 10, [fnox](https://fnox.jdx.dev)) are managed with [mise](https://mise.jdx.dev):

```bash
mise install          # node, pnpm, fnox
mise run install      # pnpm install
mise run build        # compile to dist/
```

## Usage

```bash
mise run dev -- login                 # run from source
node dist/cli.js login                # run the build
```

### `phm-cli login`

Logs in with email/password; if the identity service asks for it, prompts for the one-time code sent by SMS. The device is remembered (`trusted_device` cookie) so later logins skip the code unless `--no-remember-device` is given.

| Option | Description |
|---|---|
| `-e, --email <email>` | Account email (default `$PHM_EMAIL`, otherwise prompted) |
| `-p, --password <password>` | Password (default `$PHM_PASSWORD`, otherwise prompted, masked) |
| `--otp <code>` | One-time code, if already known |
| `--no-remember-device` | Don't remember this device |
| `-c, --condo <id>` | Condominium to select (default: `$PHM_CONDOMINIUM_ID` if you have access, else your first) |
| `--code <codeOrUrl>` | Exchange a verification code or full verification URL instead of logging in |

Tokens are cached in `~/.config/phm-digital/tokens.json` (or `$XDG_CONFIG_HOME/phm-digital/`), chmod 600 — the same file and format as the C# `phm` tool, so the two share a login.

### `phm-cli status`

Shows the cached login: when the access and refresh tokens expire (UTC), how much time each has left, and the selected condominium. Exits with 1 if no login is cached. Pass `--json` for machine-readable output.

### `phm-cli update`

Installs the latest release, using the same method that installed phm-cli: `mise upgrade npm:@hayellis/phm-cli` or `mise upgrade github:hayellis/phm-cli` for a mise tool, and `npm install -g @hayellis/phm-cli@<latest>` for npm. `--check` only reports, and exits with 1 when an update is available. A source checkout or a downloaded `phm-cli.mjs` isn't updated: use `git pull` in a checkout, or download the file again.

Otherwise, phm-cli checks for a new version at most once a day. The check runs in a background process and doesn't slow commands down, and the result is cached in `~/.config/phm-digital/update-check.json`. When a newer version exists, commands print a one-line notice on stderr. The check is skipped when stderr isn't a terminal, when `CI` is set, or with `PHM_NO_UPDATE_CHECK=1`. The check reads the latest release from GitHub's public API, so it needs no token.

### `phm-cli api <path>`

Makes an authenticated request and prints the response, with JSON pretty-printed. The access token is renewed automatically when it's about to expire, and a request that gets a 401 is retried once with a renewed token. Exits with 1 on a non-2xx status.

- A relative path gets an `/api/` prefix. A path starting with `/` is used as-is, e.g. `/identity/v1/users/me`.
- `{condo}` in the path is replaced with the condominium ID: `-c/--condo`, else `$PHM_CONDOMINIUM_ID`, else the one chosen at login.

| Option | Description |
|---|---|
| `-X, --method <method>` | `GET` (default), `POST` (default when a body is given), `PUT`, `PATCH`, `DELETE`, `HEAD` |
| `-q, --query <key=value>` | Query parameter; repeatable (PHM's `filter` is repeated, e.g. `-q 'filter=type eq NEWS'`) |
| `-f, --field <key=value>` | JSON body field; numbers, booleans, `null`, arrays and objects are typed. Repeatable |
| `--input <file>` | JSON body from a file, or `-` for stdin |
| `-c, --condo <id>` | Condominium ID for `{condo}` |
| `-i, --include` | Print the status line and response headers |
| `--raw` | Write the exact response bytes as received, without pretty-printing JSON or adding a newline |
| `-o, --output <file>` | Write the raw response body to a file (`-` for stdout); on non-2xx the file isn't written |

```bash
phm-cli api me/condominiums
phm-cli api 'condominium/{condo}/board'
phm-cli api 'condominium/{condo}/events' -q 'filter=type eq NEWS' -q 'order=publishStartDate desc' -q limit=5
phm-cli api 'condominium/{condo}/files/4316481' -o protocol.docx
```

### `phm-cli download <fileId...>`

Downloads one or more files from `/api/condominium/{condo}/files/{id}` (such as meeting attachments listed by `phm-cli meeting <id>`). Uses the server's `Content-Disposition` filename (UTF-8 `filename*` preferred) when saving into a directory, and refuses to overwrite existing files unless `--force` is passed.

| Option | Description |
|---|---|
| `-c, --condo <id>` | Condominium ID (default `$PHM_CONDOMINIUM_ID`, then the one chosen at login) |
| `-o, --output <path>` | Output file or directory (default: current directory; `-` for stdout with a single file) |
| `-f, --force` | Overwrite existing files |

```bash
phm-cli download 4316481
phm-cli download 4316481 -o protocol.docx
phm-cli download 4316480 4316481 -o ./protocols/
phm-cli download 3559528 -o - | pdftotext - -
```

### Data commands

All data commands accept `-c, --condo <id>` and `--json`. `--json` prints the raw API response, which includes more fields than the tables, such as personal identity numbers (including members' `organizationNo`) and service orders' door codes. The tables never show those.

| Command | Shows |
|---|---|
| `addresses` | Every property-maintenance address with its service-object IDs. These are not apartment IDs; see [docs/data-model.md](docs/data-model.md) |
| `residents [search]` | Contract holders matching name, phone, email or apartment number. Options: `--relation`, `--status` (default `VALID`), `--all-statuses`, `--apartment-type`, `--object-type` (comma-separated lists), `--from-date`/`--to-date` (contract start, `yyyy-mm-dd`), `--limit` (20, max 100), `--offset` |
| `resident <id>` | One contract holder: contact, contract, apartment and rent breakdown with the current monthly total |
| `objects [search]` | Rental objects (apartments, parking, other spaces) with their current holders. The search matches object number, address, zip, city, apartment number or apartment type. Options: `--type` (e.g. `Bostadsrätt,Parkering`), `--apartment-type`, `--limit` (20, max 100), `--offset` |
| `object <id>` | One object: details, yearly rent, monthly fee breakdown, contract holders over time, ownership history and mortgages |
| `members [search]` | The member register: association members, their apartments and last portal login. The search matches name, email, phone, apartment or personal identity number. Options: `--limit` (20, max 100), `--offset` |
| `member <id>` | One member: contact details, portal account and the objects they're registered for, with the matching contract-holder IDs |
| `contacts [search]` | Contacts (the people and companies holding contracts). The search matches name, email, phone, contact number or personal identity number. Options: `--type` (`PRIVATE`, `COMPANY`), `--limit` (20, max 100), `--offset` |
| `contact <id>` | One contact: details, every contract they hold or held, and recent invoices addressed to them (`--invoices <n>`, default 5) |
| `share-transactions [search]` | The ownership register: every sale, inheritance and change of share, newest first. The search matches a buyer's or seller's name, apartment number or transaction number. Options: `--object <id>`, `--contact <id>`, `--since <yyyy-mm-dd>`, `--heritage` / `--no-heritage`, `--limit` (20, max 100), `--offset` |
| `share-transaction <id>` | One transaction: dates, price, kind, and each buyer's and seller's recorded share |
| `owner-transfers [search]` | Sales handled in the PHM portal (from 2025; older and initial transfers aren't held), newest first. The search matches broker name, broker company, apartment number or apartment identity number. Options: `--status` (e.g. `REGISTERED,CANCELLED`), `--object <id>`, `--limit` (20, max 100), `--offset` |
| `owner-transfer <id>` | One transfer: object, dates, debt check, broker, buyers and signers |
| `service-orders [search]` | Service orders (maintenance and repair requests), newest first. The search matches title, description, registration number, reporter, apartment number or address. Options: `--status` (`NEW`, `ONGOING`, `PAUSED`, `COMPLETED`, `CANCELED`), `--type` (default `SERVICE_ORDER,ADD_ON_ORDER`; also `RECURING_ORDER`), `--object <id>`, `--since <yyyy-mm-dd>`, `--summary` (counts per status), `--limit` (20, max 100), `--offset` |
| `service-order <id>` | One service order: details, description, internal notes, comments and work done. Door codes and master-key details are never shown |
| `invoices [search]` | Invoices, newest due date first. The search matches name, personal identity number, customer number, invoice number, OCR or contract number, like the board UI's search. Filter with `--resident <id>` (that holder's contract), `--contract <id>` or `--contact <id>`. Also `--limit` (10, max 100) and `--offset` |
| `invoice <id>` | One invoice with its rows |
| `meetings [search]` | Board, general and statutory meetings, newest start time first. The search matches meeting name or location. Options: `--type` (e.g. `BOARD,GENERAL,STATUTORY`), `--year <year>`, `--since <yyyy-mm-dd>`, `--limit` (20, max 100), `--offset` |
| `meeting <id>` | One meeting: details, participants (with email, role and secretary/adjuster flags), agenda titles and attachments |

The ID column in each list is what the matching single-record command takes:

```bash
phm-cli objects --type Parkering
phm-cli object <object-id>
phm-cli residents Andersson
phm-cli resident <resident-id>
phm-cli contact <contact-id>              # Contact ID from 'resident'
phm-cli members Andersson
phm-cli invoices --resident <resident-id>
phm-cli share-transactions --object <object-id>   # ownership history
phm-cli owner-transfers --status REGISTERED
phm-cli service-orders --status ONGOING
phm-cli service-orders --summary --since 2026-01-01
phm-cli invoice <invoice-id>
phm-cli invoices <invoice-no-or-ocr>          # by invoice number or OCR
phm-cli meetings --type GENERAL
phm-cli meeting <meeting-id>
```

For co-owned apartments, an invoice is addressed to one owner's contact. So `--contact` with another owner's contact ID finds nothing, while `--resident` (contract-based) finds them all.

## Environment variables

| Variable | Purpose |
|---|---|
| `PHM_EMAIL` / `PHM_PASSWORD` | Login credentials |
| `PHM_CONDOMINIUM_ID` | Default condominium: overrides the one chosen at login for `{condo}` |
| `PHM_ACCESS_TOKEN` / `PHM_REFRESH_TOKEN` | Tokens to use when no login is cached (instead of `phm-cli login`) |
| `PHM_VERBOSE=1` | Log each HTTP request (method, path, status, ms) to stderr; `PHM_LOGIN_VERBOSE=1` also works |
| `PHM_BASE_URL` | Override the API host (default `https://phmdigital.se`) |
| `PHM_NO_UPDATE_CHECK=1` | Turn off the daily check for a new phm-cli version |

## Exporting all data

```bash
phm-cli export                      # ./phm-export-<condo>-<date>-<time>/
phm-cli export backup/ --lists-only # list endpoints only (~60 requests, seconds)
```

`phm-cli export [dir]` writes every list in [docs/data-model.md](docs/data-model.md) as one JSON file per entity, fully paged and without the UI's default filters:
- objects, contract holders (all statuses), contacts, invoices, members
- service orders (all types), share transactions, owner transfers, meetings
- service objects, addresses, and `lookups.json`

By default it also fetches the per-record details the lists leave out:
- object details (building, rent components)
- mortgages
- contract-holder details
- invoice rows
- service-order work orders
- owner-transfer buyers
- members' portal accounts
- meeting details (participants, agenda, attachments)

For a condominium of about 200 apartments that's about 4,500 requests and a few minutes. `--lists-only` skips the details, and `--concurrency <n>` (default 4, max 8) sets how many run in parallel.

`manifest.json` records the condominium, the time, the counts per file (and the API's totals), whether the data is redacted, and any detail requests that failed. Failed details don't stop the export; the command then exits with 1.

**Privacy:**
- Personal identity numbers and door codes are blanked unless you pass `--include-sensitive`.
- Even redacted, the export holds residents' names, contact details and payment history. The directory is created 0700 and every file 0600.
- `phm-export-*/` is git-ignored, and the command won't write into a non-empty directory.

## Exploring the data model

```bash
mise run explore                          # http://127.0.0.1:4173
mise run explore -- --port 8080 --condo <id>
```

This starts a local web page for browsing [docs/data-model.md](docs/data-model.md): the diagram, plus one page per entity. Most entities also have a **live data** panel that sends read-only GET requests through your cached login. In the results, ID fields link to the record they point to, following the data model's links. For example, `rentalObject.id` opens the object, `contractHolderId` opens the holder, and a contract ID lists its invoices.

Safety:
- The server listens on 127.0.0.1 only and refuses other `Host` headers.
- It forwards only GET requests under `/api/condominium/{id}/`.
- Before anything reaches the page, it blanks personal identity numbers (`ssn`, `organizationNo`, `brokerSsn`, `reporterSsn`) and door codes (`appartmentDoorCode`, `appartmentMasterKey`).
- The page loads `marked` and `mermaid` from cdn.jsdelivr.net.

## Credentials from 1Password

`mise run login` logs in with credentials read from 1Password, so they never sit in your shell or a file. mise's secrets support (`[secrets.fnox]` in `mise.toml`, experimental) asks [fnox](https://fnox.jdx.dev) for the values, and `fnox.toml` maps them to the 1Password item:

| Variable | 1Password reference |
|---|---|
| `PHM_EMAIL` | `op://Personal/app.phmdigital.se/username` |
| `PHM_PASSWORD` | `op://Personal/app.phmdigital.se/password` |

Only the `login` task receives them. To use a different item, edit `fnox.toml`.

One-time setup:

1. Install the 1Password CLI as a **system package**, not through mise: `yay -S 1password-cli` on Arch, or your distro's package. The desktop app only talks to an `op` binary owned by the `onepassword-cli` group with the setgid bit set, so a copy installed by mise fails with "connection reset".
2. In the 1Password app, turn on Settings → Developer → **Integrate with 1Password CLI**.
3. Check it: `op vault list` (approve the prompt in 1Password), then `mise secrets ls` and `mise x -- fnox check --all`.

Then:

```bash
mise run login
```

The first login (or one after the remembered device expires) asks for an SMS code, so run it in a terminal. Later logins skip the code. The task is `interactive = true` so it can prompt; that turns off mise's output redaction, which is fine because the CLI never prints the credentials.

## Development

```bash
mise run typecheck
mise run test
```

CI (`.github/workflows/ci.yml`) runs typecheck, test and build on every push to `master` and on pull requests.

## Releasing

Merge changes through pull requests: the release notes are generated from the PRs merged since the last tag. Then, on an up-to-date `master`:

```bash
mise run bump -- minor --dry-run   # preview: 0.1.0 → 0.2.0
mise run bump -- minor --push      # or patch, major, or an explicit 0.2.0
```

`bump` refuses to run unless the tree is clean, you're on `master`, `master` matches `origin/master`, and the tag doesn't exist yet. It runs typecheck and tests, then sets the version in `package.json` and `src/version.ts`, commits `Release vX.Y.Z` and creates an annotated tag. If any of that fails, it puts everything back. With `--push` it pushes `master` and the tag together, which starts the release. Without it, it prints the push command.

The release workflow checks that the tag matches `package.json` and runs the checks. It then publishes `@hayellis/phm-cli` to npmjs.org with provenance, skipping a version that is already there. Finally it attaches `hayellis-phm-cli-<version>.tgz`, the bundled `phm-cli.mjs` and `SHA256SUMS` to a GitHub Release. npm comes first because the update check reads the latest GitHub Release, so a release is announced only after its npm package exists. To re-run the workflow for an existing tag, use *Run workflow* on the Release action with that tag.

**npm publishing.** The first publish uses an npm token: an automation or granular token with publish rights, saved as the repo secret `NPM_TOKEN`. Once the package exists, add a trusted publisher on its npmjs.org settings page (GitHub Actions, repo `hayellis/phm-cli`, workflow `release.yml`) and delete the secret. Without `NPM_TOKEN`, the workflow authenticates through trusted publishing (OIDC).

Installing a release is covered in [Install](#install).

## Troubleshooting

**`op` fails with "connection reset" or "account is not signed in".** "connection reset" means `op` isn't the system package (see [Credentials from 1Password](#credentials-from-1password)). "account is not signed in" is what `op whoami` prints until another command has asked 1Password for approval; run `op vault list` once.

**"Login needs … but stdin is not a terminal".** The login needs an answer (usually the SMS code) and there's no terminal to type it into. Run it in a terminal, or pass `--otp`/`--email`/`--password`.

**Login hangs.** One of phmdigital.se's IPv6 addresses blackholes connections. The CLI resolves IPv4 first (`src/http.ts`) to avoid it; run with `PHM_VERBOSE=1` to see which call stalls.

## License

[MIT](LICENSE)
