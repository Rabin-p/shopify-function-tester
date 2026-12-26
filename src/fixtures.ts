import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface Fixture {
  /** The file name without `.json`. */
  name: string;
  target: string;
  export: string;
  input: any;
  expectedOutput: any;
}

/** Reads fixtures in the format that Shopify's function templates create. */
export function loadFixtures(directory: string): Fixture[] {
  const root = resolve(directory);
  const files = readdirSync(root).filter((file) => file.endsWith(".json"));
  if (files.length === 0) {
    // An empty list would give `test.each` nothing to run, and no failure.
    throw new Error(`No .json fixtures in ${root}`);
  }
  return files.sort().map((file) => {
    let payload;
    try {
      payload = JSON.parse(readFileSync(join(root, file), "utf8")).payload;
    } catch (error) {
      throw new Error(`Couldn't read ${file}: ${(error as Error).message}`);
    }
    if (typeof payload?.target !== "string" || payload.input === undefined) {
      throw new Error(`${file} needs "payload.target" and "payload.input"`);
    }
    return {
      name: basename(file, ".json"),
      target: payload.target,
      export: payload.export,
      input: payload.input,
      expectedOutput: payload.output,
    };
  });
}

/** Repeats cart lines up to `count` to measure cost. Cart totals don't change. */
export function withCartLines<Input>(input: Input, count: number): Input {
  const copy = structuredClone(input) as any;
  const lines: unknown = copy?.cart?.lines;
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error("withCartLines() needs an input with at least one cart line");
  }
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`${count} isn't a number of cart lines`);
  }
  copy.cart.lines = Array.from({ length: count }, (_, index) => {
    const line = structuredClone(lines[index % lines.length]);
    if (typeof line.id === "string") {
      line.id = `gid://shopify/CartLine/${index + 1}`;
    }
    return line;
  });
  return copy;
}
