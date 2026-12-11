/**
 * Fields that must never leave the CLI in human-facing output: personal identity numbers and
 * service-order access codes. See docs/data-model.md.
 */
export const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  "ssn",
  "brokerSsn",
  "reporterSsn",
  "organizationNo",
  "appartmentDoorCode",
  "appartmentMasterKey",
]);

export const REDACTED = "‹redacted›";

/** Deep copy of `value` with every non-empty sensitive field replaced by {@link REDACTED}. */
export function redactSensitive<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => redactSensitive(v)) as T;
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = SENSITIVE_KEYS.has(key) && v !== null && v !== undefined && v !== "" ? REDACTED : redactSensitive(v);
  }
  return out as T;
}
