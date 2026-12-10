import { input, password as passwordPrompt } from "@inquirer/prompts";
import { Command, InvalidArgumentError } from "commander";
import { styleText } from "node:util";
import { loadOptions } from "../config.js";
import { HttpClient } from "../http.js";
import { LoginService, PhmLoginError, parseVerificationCode } from "../auth/loginService.js";
import type { TokenResponse } from "../auth/models.js";
import { TokenStore, jwtExpiresAt, parseJwtMetadata } from "../auth/tokenStore.js";

interface LoginFlags {
  code?: string;
  email?: string;
  password?: string;
  otp?: string;
  rememberDevice: boolean;
  condo?: number;
}

export function parseCondoId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new InvalidArgumentError("Must be a positive integer.");
  return id;
}

export function loginCommand(): Command {
  return new Command("login")
    .description("Log in with email/password (and SMS one-time code), or exchange a verification code or URL.")
    .option("--code <codeOrUrl>", "verification code or full verification URL (skips email/password login)")
    .option("-e, --email <email>", "account email (default: $PHM_EMAIL, otherwise prompted)")
    .option("-p, --password <password>", "account password (default: $PHM_PASSWORD, otherwise prompted)")
    .option("--otp <code>", "SMS one-time code, if already known (otherwise prompted when required)")
    .option("--no-remember-device", "do not remember this device; the next login will require a one-time code again")
    .option("-c, --condo <id>", "condominium ID to select", parseCondoId)
    .action(async (flags: LoginFlags) => {
      const options = loadOptions();
      const store = new TokenStore(options.configDir);
      const http = new HttpClient({ baseUrl: options.baseUrl, verbose: options.verbose });
      const service = new LoginService(http, store, options);

      let tokens: TokenResponse;
      if (flags.code !== undefined) {
        const { code, condominiumId } = parseVerificationCode(flags.code);
        tokens = await service.exchangeCode(code, flags.condo ?? condominiumId);
      } else {
        const email = flags.email ?? options.email ?? (await prompt("email (or set PHM_EMAIL / pass --email)", () => input({ message: "Email:", required: true })));
        const password =
          flags.password ?? options.password ?? (await prompt("password (or set PHM_PASSWORD / pass --password)", () => passwordPrompt({ message: "Password:", mask: "*" })));

        const result = await service.login({
          email,
          password,
          condominiumId: flags.condo,
          rememberDevice: flags.rememberDevice,
          getOtp: async ({ deliveryChannel }) =>
            flags.otp ??
            prompt(`one-time code sent via ${deliveryChannel ?? "SMS"} (rerun in a terminal, or pass --otp)`, () =>
              input({ message: `Enter the one-time code sent via ${deliveryChannel ?? "SMS"}:`, required: true }),
            ),
        });

        if (result.condominiumId !== null) {
          const name = result.organizations.find((o) => o.id === result.condominiumId)?.name ?? "-";
          console.log(`Condominium: ${styleText("cyan", name)} (${result.condominiumId})`);
        }
        tokens = result.tokens;
      }

      console.log(styleText("green", "Successfully logged in and cached tokens."));
      console.log(`Access token expires:  ${styleText("cyan", formatExpiry(tokens.accessToken))}`);
      console.log(`Refresh token expires: ${styleText("cyan", formatExpiry(tokens.refreshToken))}`);
      if (options.verbose) console.error(`[phm] tokens written to ${store.tokenFile}`);
    });
}

/** Runs an interactive prompt, or fails fast when there is no terminal to answer it (a prompt would hang). */
function prompt(what: string, ask: () => Promise<string>): Promise<string> {
  if (!process.stdin.isTTY) throw new PhmLoginError(`Login needs ${what}, but stdin is not a terminal.`);
  return ask();
}

function formatExpiry(token: string | null | undefined): string {
  const expires = jwtExpiresAt(parseJwtMetadata(token));
  return expires ? expires.toISOString().replace("T", " ").replace(/\.\d+Z$/, "Z") : "-";
}
