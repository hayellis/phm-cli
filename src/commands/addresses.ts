import type { Command } from "commander";
import { getObjectAddresses } from "../api/condominium.js";
import type { ObjectAddress } from "../api/models.js";
import { renderTable } from "../output.js";
import { type DataFlags, dataCommand, dataContext, printJson } from "./shared.js";

export function addressRows(addresses: ObjectAddress[]): string[][] {
  return addresses.map((a) => [a.address, a.city, a.objects.map((o) => o.objectId).join(", ") || "-"]);
}

export function addressesCommand(): Command {
  return dataCommand("addresses")
    .description("List property-maintenance addresses and their service-object IDs (not apartment IDs).")
    .action(async (flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await getObjectAddresses(client, condominiumId);
      if (flags.json) return printJson(result);
      if (result.results.length === 0) return console.log("No addresses found.");
      console.log(renderTable(["Address", "City", "Service object IDs"], addressRows(result.results)));
      console.log(`${result.results.length} addresses`);
    });
}
