import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSchema } from "graphql";

import { limitsFor } from "../src/run.js";
import type { FunctionRun, RunUsage } from "../src/run.js";

export const TARGET = "cart.lines.discounts.generate.run";

export function fixturePath(path: string): string {
  return fileURLToPath(new URL(`fixtures/${path}`, import.meta.url));
}

export const schemaSource = readFileSync(
  fixturePath("app/extensions/good/schema.graphql"),
  "utf8",
);
export const schema = buildSchema(schemaSource);

export function makeRun(
  usage: Partial<RunUsage> = {},
  rest: Partial<FunctionRun> = {},
): FunctionRun {
  return {
    kind: "function-run",
    target: TARGET,
    success: true,
    output: { operations: [] },
    logs: "",
    usage: {
      instructions: 1_000_000,
      inputBytes: 1_000,
      outputBytes: 100,
      memoryKiB: 1_408,
      moduleBytes: 30_000,
      ...usage,
    },
    limits: limitsFor(1),
    scaleFactor: 1,
    outputErrors: [],
    ...rest,
  };
}
