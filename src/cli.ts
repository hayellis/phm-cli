#!/usr/bin/env node
import { Command } from "commander";
import { styleText } from "node:util";
import { PhmLoginError } from "./auth/loginService.js";
import { loginCommand } from "./commands/login.js";
import { statusCommand } from "./commands/status.js";
import { apiCommand } from "./commands/api.js";
import { addressesCommand } from "./commands/addresses.js";
import { invoiceCommand, invoicesCommand } from "./commands/invoices.js";
import { objectCommand, objectsCommand } from "./commands/objects.js";
import { residentCommand, residentsCommand } from "./commands/residents.js";
import { PhmApiError } from "./api/client.js";
import { PhmAuthError } from "./auth/errors.js";

const program = new Command("phm-cli")
  .description("Command-line client for the PHM Digital (phmdigital.se) platform.")
  .version("0.1.0")
  .showHelpAfterError()
  .addCommand(loginCommand())
  .addCommand(statusCommand())
  .addCommand(apiCommand())
  .addCommand(addressesCommand())
  .addCommand(objectsCommand())
  .addCommand(objectCommand())
  .addCommand(residentsCommand())
  .addCommand(residentCommand())
  .addCommand(invoicesCommand())
  .addCommand(invoiceCommand());

try {
  await program.parseAsync();
} catch (err) {
  if (err instanceof Error && err.name === "ExitPromptError") {
    process.exitCode = 130; // Ctrl-C at a prompt
  } else if (err instanceof PhmLoginError || err instanceof PhmAuthError || err instanceof PhmApiError) {
    console.error(styleText("red", err.message));
    process.exitCode = 1;
  } else if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    console.error(styleText("red", "Request to PHM Digital timed out. Re-run with PHM_VERBOSE=1 to see which call stalls."));
    process.exitCode = 1;
  } else {
    console.error(styleText("red", err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
