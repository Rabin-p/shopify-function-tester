import { LIMITS } from "./limits.js";

export interface RunUsage {
  instructions: number;
  inputBytes: number;
  outputBytes: number;
  memoryKiB: number;
  moduleBytes: number;
}

export interface FunctionRun<Output = any> {
  kind: "function-run";
  target: string;
  /** False when the function crashed. */
  success: boolean;
  output: Output;
  /** What the function logged, plus the crash message if there was one. */
  logs: string;
  usage: RunUsage;
  /** Shopify's limits for this input. Carts over 200 lines get higher ones. */
  limits: RunUsage;
  /** How far this cart raised the limits, from 1 to 10. */
  scaleFactor: number;
  /** Ways the output doesn't match the result type of the target. */
  outputErrors: string[];
}

export function limitsFor(scaleFactor: number): RunUsage {
  return {
    instructions: Math.floor(LIMITS.instructions * scaleFactor),
    inputBytes: Math.floor(LIMITS.inputBytes * scaleFactor),
    outputBytes: Math.floor(LIMITS.outputBytes * scaleFactor),
    memoryKiB: LIMITS.memoryKiB,
    moduleBytes: LIMITS.moduleBytes,
  };
}

const LABELS: Record<keyof RunUsage, string> = {
  instructions: "instructions",
  inputBytes: "bytes of input",
  outputBytes: "bytes of output",
  memoryKiB: "KiB of memory",
  moduleBytes: "bytes of Wasm",
};

export function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

export function describeUsage(run: FunctionRun, key: keyof RunUsage): string {
  const used = run.usage[key];
  const limit = run.limits[key];
  const percent = ((used / limit) * 100).toFixed(1);
  return `${formatNumber(used)} of ${formatNumber(limit)} ${LABELS[key]} (${percent}%)`;
}

export function exceededLimits(run: FunctionRun): (keyof RunUsage)[] {
  return (Object.keys(run.usage) as (keyof RunUsage)[]).filter(
    (key) => run.usage[key] > run.limits[key],
  );
}
