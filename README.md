# phm-cli

TypeScript command-line client for the [PHM Digital](https://phmdigital.se) platform. Port of the C# `phm` tool in `../phm-tools`.

## Setup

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
| `-c, --condo <id>` | Condominium to select (default: `$PHM_CONDOMINIUM_ID`/1234 if you have access, else your first) |
| `--code <codeOrUrl>` | Exchange a verification code or full verification URL instead of logging in |

Tokens are cached in `~/.config/phm-digital/tokens.json` (or `$XDG_CONFIG_HOME/phm-digital/`), chmod 600 — the same file and format as the C# `phm` tool, so the two share a login.

### `phm-cli status`

Shows the cached login: when the access and refresh tokens expire (UTC), how much time each has left, and the selected condominium. Exits with 1 if no login is cached. Pass `--json` for machine-readable output.

## Environment variables

| Variable | Purpose |
|---|---|
| `PHM_EMAIL` / `PHM_PASSWORD` | Login credentials |
| `PHM_CONDOMINIUM_ID` | Default condominium (falls back to `1234`) |
| `PHM_LOGIN_VERBOSE=1` | Log each HTTP step (method, path, status, ms) to stderr |
| `PHM_BASE_URL` | Override the API host (default `https://phmdigital.se`) |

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

## Troubleshooting

**`op` fails with "connection reset" or "account is not signed in".** "connection reset" means `op` isn't the system package (see [Credentials from 1Password](#credentials-from-1password)). "account is not signed in" is what `op whoami` prints until another command has asked 1Password for approval; run `op vault list` once.

**"Login needs … but stdin is not a terminal".** The login needs an answer (usually the SMS code) and there's no terminal to type it into. Run it in a terminal, or pass `--otp`/`--email`/`--password`.

**Login hangs.** One of phmdigital.se's IPv6 addresses blackholes connections. The CLI resolves IPv4 first (`src/http.ts`) to avoid it; run with `PHM_LOGIN_VERBOSE=1` to see which call stalls.
