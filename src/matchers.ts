import type { QueryReport } from "./query.js";
import { describeUsage, exceededLimits, formatNumber } from "./run.js";
import type { FunctionRun } from "./run.js";

export interface MatcherResult {
  pass: boolean;
  message: () => string;
}

export type InstructionBudget = number | `${number}%`;

function hasKind(value: unknown, kind: string): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === kind
  );
}

function asRun(value: unknown, matcher: string): FunctionRun {
  if (!hasKind(value, "function-run")) {
    throw new TypeError(
      `${matcher}() needs the result of "await fn.run(...)"${
        value instanceof Promise ? ". The await is missing" : ""
      }`,
    );
  }
  return value as FunctionRun;
}

function crash(run: FunctionRun): string {
  return `The function crashed:\n  ${run.logs.trim() || "(no logs)"}`;
}

function bullets(lines: string[]): string {
  return lines.map((line) => `  - ${line}`).join("\n");
}

export const matchers = {
  /** The input query has nothing Shopify is known to reject. */
  toBeDeployable(received: unknown): MatcherResult {
    if (!hasKind(received, "query-report")) {
      throw new TypeError(
        'toBeDeployable() needs the result of "fn.query(...)" or "analyzeQuery(...)"',
      );
    }
    const { cost, fields, issues, maxCost } = received as QueryReport;
    return {
      pass: issues.length === 0,
      message: () => {
        if (issues.length === 0) {
          return `Expected Shopify to reject the input query, but no problems were found (cost ${cost} of ${maxCost})`;
        }
        const costs = issues.some(({ code }) => code === "cost")
          ? `\n\nMost expensive fields:\n${bullets(
              fields.slice(0, 8).map((field) => `${field.cost}  ${field.path}`),
            )}`
          : "";
        return `Shopify would reject the input query:\n${bullets(
          issues.map(({ message }) => message),
        )}${costs}`;
      },
    };
  },

  /** The function finished, and its output fits the target's result type. */
  toSucceed(received: unknown): MatcherResult {
    const run = asRun(received, "toSucceed");
    return {
      pass: run.success && run.outputErrors.length === 0,
      message: () => {
        if (!run.success) return crash(run);
        return run.outputErrors.length > 0
          ? `The output isn't valid for ${run.target}:\n${bullets(run.outputErrors)}`
          : "Expected the function to fail, but it succeeded";
      },
    };
  },

  /** The run stayed inside every limit Shopify enforces. */
  toBeWithinLimits(received: unknown): MatcherResult {
    const run = asRun(received, "toBeWithinLimits");
    const exceeded = exceededLimits(run);
    return {
      pass: run.success && exceeded.length === 0,
      message: () => {
        if (exceeded.length > 0) {
          return `Shopify would stop this run. It used:\n${bullets(
            exceeded.map((key) => describeUsage(run, key)),
          )}`;
        }
        return run.success
          ? `Expected the run to go over a limit, but it used ${describeUsage(run, "instructions")}`
          : crash(run);
      },
    };
  },

  /** The run used less than a share ("80%") or number of instructions. */
  toUseLessThan(received: unknown, budget: InstructionBudget): MatcherResult {
    const run = asRun(received, "toUseLessThan");
    const match =
      typeof budget === "string" ? /^(\d+(?:\.\d+)?)%$/.exec(budget) : null;
    const maximum =
      typeof budget === "number"
        ? budget
        : (run.limits.instructions * Number(match?.[1])) / 100;
    if (!Number.isFinite(maximum) || maximum <= 0) {
      throw new TypeError(
        `toUseLessThan() needs a percentage such as "80%" or a number of instructions, not ${JSON.stringify(budget)}`,
      );
    }
    const pass = run.success && run.usage.instructions < maximum;
    return {
      pass,
      message: () =>
        run.success
          ? `Expected the run to use ${pass ? "at least" : "less than"} ${formatNumber(Math.floor(maximum))} instructions${
              typeof budget === "string" ? ` (${budget})` : ""
            }, but it used ${describeUsage(run, "instructions")}`
          : crash(run),
    };
  },
};

/** The matchers as they appear on `expect(...)`. */
export interface FunctionMatchers<R = void> {
  /** Fails if Shopify would reject this input query. Use on `fn.query(...)`. */
  toBeDeployable(): R;
  /** Fails if the function crashed or returned output of the wrong shape. */
  toSucceed(): R;
  /** Fails if the run went over any limit Shopify enforces. */
  toBeWithinLimits(): R;
  /** Fails if the run used this many instructions or more, e.g. `"80%"`. */
  toUseLessThan(budget: InstructionBudget): R;
}
