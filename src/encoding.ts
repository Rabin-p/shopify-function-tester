/** Format the module uses for input and output, which is what Shopify measures. */
export type Codec = "messagepack" | "json";

/** Mirrors function-runner, which decides from the module's import names. */
export function codecOf(module: Uint8Array): Codec {
  const text = Buffer.from(
    module.buffer,
    module.byteOffset,
    module.byteLength,
  ).toString("latin1");
  if (text.includes("shopify_function_v")) return "messagepack";
  for (const match of text.matchAll(/shopify_functions_javy_v(\d+)/g)) {
    if (Number(match[1]) >= 2) return "messagepack";
  }
  return "json";
}

function stringBytes(value: string): number {
  const length = Buffer.byteLength(value);
  const header = length < 32 ? 1 : length < 0x100 ? 2 : length < 0x10000 ? 3 : 5;
  return header + length;
}

function containerBytes(length: number): number {
  return length < 16 ? 1 : length < 0x10000 ? 3 : 5;
}

function numberBytes(value: number): number {
  if (!Number.isInteger(value) || Math.abs(value) >= 2 ** 63) return 9;
  if (value >= 0) {
    if (value < 0x80) return 1;
    if (value < 0x100) return 2;
    if (value < 0x10000) return 3;
    return value < 0x100000000 ? 5 : 9;
  }
  if (value >= -0x20) return 1;
  if (value >= -0x80) return 2;
  if (value >= -0x8000) return 3;
  return value >= -0x80000000 ? 5 : 9;
}

function messagePackBytes(value: unknown): number {
  if (value === null || typeof value === "boolean") return 1;
  if (typeof value === "string") return stringBytes(value);
  if (typeof value === "number") return numberBytes(value);
  if (Array.isArray(value)) {
    let bytes = containerBytes(value.length);
    for (const item of value) bytes += messagePackBytes(item);
    return bytes;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  let bytes = containerBytes(entries.length);
  for (const [key, item] of entries) {
    bytes += stringBytes(key) + messagePackBytes(item);
  }
  return bytes;
}

/** `value` must already be plain JSON data. */
export function encodedBytes(
  value: unknown,
  codec: Codec,
  direction: "input" | "output",
): number {
  if (value === undefined) return 0;
  if (codec === "messagepack") return messagePackBytes(value);
  const json = JSON.stringify(value);
  // Shopify escapes these in the JSON it sends: "/" becomes "\/".
  const extra =
    direction === "input" ? (json.match(/\//g)?.length ?? 0) : 0;
  return Buffer.byteLength(json) + extra;
}
