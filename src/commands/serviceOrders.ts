import type { Command } from "commander";
import { styleText } from "node:util";
import {
  DEFAULT_SERVICE_ORDER_TYPES,
  getServiceOrder,
  getServiceOrderStatusSummary,
  getWorkOrders,
  searchServiceOrders,
} from "../api/condominium.js";
import type { ServiceOrder, ServiceOrderStatusSummary, WorkOrder } from "../api/models.js";
import { renderTable } from "../output.js";
import {
  type DataFlags,
  dash,
  dataCommand,
  dataContext,
  keyValues,
  pageFooter,
  parseLimit,
  parseNonNegativeInt,
  parsePositiveInt,
  printJson,
} from "./shared.js";

interface ServiceOrdersFlags extends DataFlags {
  status?: string;
  type?: string;
  object?: number;
  since?: string;
  summary?: boolean;
  limit: number;
  offset: number;
}

/** "2026-11-10T23:00:00Z" -> "2026-11-10". */
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : undefined);

export function orderStatusCell(status: string | undefined): string {
  switch (status) {
    case undefined:
      return "-";
    case "COMPLETED":
      return styleText("green", status);
    case "CANCELED":
      return styleText("gray", status);
    case "NEW":
    case "ONGOING":
      return styleText("yellow", status);
    default:
      return status;
  }
}

/** Keep table cells to one short line. */
export function oneLine(text: string | undefined, max = 50): string {
  if (!text) return "-";
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function serviceOrderRows(orders: ServiceOrder[]): string[][] {
  return orders.map((o) => [
    String(o.id),
    dash(o.registrationNumber),
    dash(day(o.externalCreatedAt)),
    orderStatusCell(o.status),
    dash(o.priority),
    oneLine(o.title),
    dash(o.object?.address),
    dash(o.appartmentNumber),
  ]);
}

export function summaryLine(summary: ServiceOrderStatusSummary): string {
  const { total, ...byStatus } = summary;
  const parts = Object.entries(byStatus)
    .filter(([, n]) => n > 0)
    .map(([status, n]) => `${orderStatusCell(status)} ${n}`);
  return `${parts.join(", ") || "none"} (total ${total ?? 0})`;
}

export function serviceOrdersCommand(): Command {
  return dataCommand("service-orders")
    .description("List service orders (maintenance and repair requests), newest first.")
    .argument("[search]", "text to match in title, description, registration number, reporter, apartment number or address")
    .option("--status <list>", "statuses, comma-separated (NEW, ONGOING, PAUSED, COMPLETED, CANCELED)")
    .option("--type <list>", `order types, comma-separated (default: ${DEFAULT_SERVICE_ORDER_TYPES}; also RECURING_ORDER)`)
    .option("--object <id>", "only orders for this service object (ID from 'phm-cli addresses')", parsePositiveInt)
    .option("--since <yyyy-mm-dd>", "only orders created on or after this date")
    .option("--summary", "print the number of orders per status instead of the list")
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: ServiceOrdersFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      if (flags.summary) {
        const summary = await getServiceOrderStatusSummary(client, condominiumId, flags.since);
        return flags.json ? printJson(summary) : console.log(summaryLine(summary));
      }
      const result = await searchServiceOrders(client, condominiumId, {
        text: search,
        statuses: flags.status,
        types: flags.type,
        objectId: flags.object,
        since: flags.since,
        limit: flags.limit,
        offset: flags.offset,
      });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching service orders.");
      if (result.results.length > 0) {
        console.log(
          renderTable(
            ["ID", "Reg no", "Created", "Status", "Priority", "Title", "Address", "Apt no"],
            serviceOrderRows(result.results),
          ),
        );
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

/** Human view of one order. Door codes, master-key details and the reporter's SSN are left out on purpose. */
export function serviceOrderDetails(o: ServiceOrder): string {
  return keyValues([
    ["Title", o.title],
    ["Reg no", o.registrationNumber],
    ["Status", orderStatusCell(o.status)],
    ["Type", o.type],
    ["Priority", o.priority],
    ["Created", day(o.externalCreatedAt)],
    ["Work", o.workStart || o.workEnd ? `${dash(day(o.workStart))} – ${dash(day(o.workEnd))}` : undefined],
    ["Address", [o.object?.address, [o.object?.zip, o.object?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
    ["Apartment", o.appartmentNumber],
    ["Place", [o.workingSite, o.placeOfService].filter(Boolean).join(", ")],
    ["Fault code", o.afaCode ? `${o.afaCode.code} ${o.afaCode.name}` : undefined],
    ["Reporter", [o.reporterName, o.reporterPhone, o.reporterEmail].filter(Boolean).join(", ")],
    ["Resident", o.residentName],
    ["Contractor", o.project?.name],
    ["Tax deductible", o.isTaxDeductible ? "yes" : undefined],
    ["Service object ID", o.objectId],
    ["Contract no", o.contractExternalId],
  ]);
}

/** "2026-12-10  FN  text", full text with continuation lines indented. */
export function timelineLines(entries: { date?: string | null; by?: string; text?: string }[]): string {
  const byWidth = Math.max(0, ...entries.map((e) => (e.by ?? "-").length));
  return entries
    .map((e) => {
      const head = `${dash(day(e.date))}  ${(e.by ?? "-").padEnd(byWidth)}  `;
      const [first = "", ...rest] = (e.text ?? "").trim().split(/\r?\n/).filter((l) => l.trim());
      return [styleText("gray", head) + first, ...rest.map((l) => " ".repeat(head.length) + l.trim())].join("\n");
    })
    .join("\n");
}

export function commentLines(o: ServiceOrder): string {
  return timelineLines(
    (o.comments ?? [])
      .filter((c) => c.isVisible !== false)
      .map((c) => ({ date: c.externalCreatedAt ?? c.createdAt, by: c.salesName, text: c.text })),
  );
}

export function workOrderLines(workOrders: WorkOrder[]): string {
  return timelineLines(workOrders.map((w) => ({ date: w.date, by: w.salesName, text: w.description })));
}

export function serviceOrderCommand(): Command {
  return dataCommand("service-order")
    .description("Show a service order: details, description, comments and work done.")
    .argument("<id>", "service order ID (from 'phm-cli service-orders')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const [order, workOrders] = await Promise.all([
        getServiceOrder(client, condominiumId, id),
        getWorkOrders(client, condominiumId, id),
      ]);
      if (flags.json) return printJson({ order, workOrders });

      console.log(serviceOrderDetails(order));
      if (order.description?.trim()) console.log(`\n${styleText("bold", "Description")}\n${order.description.trim()}`);
      if (order.internalNotes?.trim()) console.log(`\n${styleText("bold", "Internal notes")}\n${order.internalNotes.trim()}`);
      const comments = commentLines(order);
      if (comments) console.log(`\n${styleText("bold", "Comments")}\n${comments}`);
      if (workOrders.results.length > 0) {
        console.log(`\n${styleText("bold", "Work done")}\n${workOrderLines(workOrders.results)}`);
      }
    });
}
