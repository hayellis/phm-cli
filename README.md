# phm-cli

TypeScript command-line client for the [PHM Digital](https://phmdigital.se) platform. Port of the C# `phm` tool in `../phm-tools`.

## Setup

Tools (Node 24, pnpm 10) are managed with [mise](https://mise.jdx.dev):

```bash
mise install          # node + pnpm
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
| `-c, --condo <id>` | Condominium to select (default: `$PHM_CONDOMINIUM_ID`/1234 if you have access, else your first) |
| `--code <codeOrUrl>` | Exchange a verification code or full verification URL instead of logging in |

Tokens are cached in `~/.config/phm-digital/tokens.json` (or `$XDG_CONFIG_HOME/phm-digital/`), chmod 600 — the same file and format as the C# `phm` tool, so the two share a login.

## Environment variables

| Variable | Purpose |
|---|---|
| `PHM_EMAIL` / `PHM_PASSWORD` | Login credentials |
| `PHM_CONDOMINIUM_ID` | Default condominium (falls back to `1234`) |
| `PHM_LOGIN_VERBOSE=1` | Log each HTTP step (method, path, status, ms) to stderr |
| `PHM_BASE_URL` | Override the API host (default `https://phmdigital.se`) |

## Development

```bash
mise run typecheck
mise run test
```

## Troubleshooting

**Login hangs.** One of phmdigital.se's IPv6 addresses blackholes connections. The CLI resolves IPv4 first (`src/http.ts`) to avoid it; run with `PHM_LOGIN_VERBOSE=1` to see which call stalls.
