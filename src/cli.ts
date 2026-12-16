#!/usr/bin/env node
import { Command } from "commander";
import { styleText } from "node:util";
import { PhmLoginError } from "./auth/loginService.js";
import { VERSION } from "./version.js";
import { loginCommand } from "./commands/login.js";
import { statusCommand } from "./commands/status.js";
import { apiCommand } from "./commands/api.js";
import { downloadCommand } from "./commands/download.js";
import { exportCommand } from "./commands/export.js";
import { addressesCommand } from "./commands/addresses.js";
import { invoiceCommand, invoicesCommand } from "./commands/invoices.js";
import { meetingCommand, meetingsCommand } from "./commands/meetings.js";
import { objectCommand, objectsCommand } from "./commands/objects.js";
import { contactCommand, contactsCommand } from "./commands/contacts.js";
import { memberCommand, membersCommand } from "./commands/members.js";
import { ownerTransferCommand, ownerTransfersCommand } from "./commands/ownerTransfers.js";
import { serviceOrderCommand, serviceOrdersCommand } from "./commands/serviceOrders.js";
import { shareTransactionCommand, shareTransactionsCommand } from "./commands/shareTransactions.js";
import { residentCommand, residentsCommand } from "./commands/residents.js";
import { updateCommand } from "./commands/update.js";
import { defaultConfigDir } from "./config.js";
import { WORKER_ENV, checkForUpdates, refreshCache } from "./update.js";
import { PhmApiError } from "./api/client.js";
import { PhmAuthError } from "./auth/errors.js";

// Exit quietly when the reader goes away (e.g. `phm-cli residents | head`).
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") process.exit(0);
    throw err;
  });
}

const program = new Command("phm-cli")
  .description("Command-line client for the PHM Digital (phmdigital.se) platform.")
  .version(VERSION)
  .showHelpAfterError()
  .addCommand(loginCommand())
  .addCommand(statusCommand())
  .addCommand(apiCommand())
  .addCommand(downloadCommand())
  .addCommand(exportCommand())
  .addCommand(addressesCommand())
  .addCommand(objectsCommand())
  .addCommand(objectCommand())
  .addCommand(residentsCommand())
  .addCommand(residentCommand())
  .addCommand(membersCommand())
  .addCommand(memberCommand())
  .addCommand(contactsCommand())
  .addCommand(contactCommand())
  .addCommand(shareTransactionsCommand())
  .addCommand(shareTransactionCommand())
  .addCommand(ownerTransfersCommand())
  .addCommand(ownerTransferCommand())
  .addCommand(serviceOrdersCommand())
  .addCommand(serviceOrderCommand())
  .addCommand(invoicesCommand())
  .addCommand(invoiceCommand())
  .addCommand(meetingsCommand())
  .addCommand(meetingCommand())
  .addCommand(updateCommand());

// The detached update-check process (see spawnBackgroundCheck) refreshes the cache and exits.
const workerConfigDir = process.env[WORKER_ENV];
if (workerConfigDir) {
  await refreshCache(workerConfigDir).catch(() => undefined);
  process.exit(0);
}

// Notice from the last check (at most daily, in the background); never fails the command.
// Skipped for `update`, which checks itself.
if (process.argv[2] !== "update") {
  await checkForUpdates({ current: VERSION, configDir: defaultConfigDir() }).catch(() => undefined);
}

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
