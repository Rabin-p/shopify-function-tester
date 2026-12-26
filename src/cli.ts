#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { parseArgs, styleText } from "node:util";

import { checkFunctions, problemCount } from "./check.js";
import type { FunctionCheck } from "./check.js";
import { LIMITS } from "./limits.js";
import { formatNumber } from "./run.js";

const HELP = `Finds Shopify Function problems before you deploy.

Usage
  shopify-function-tester check [folder]

Checks every function in the folder (by default, the current one) for:
  - input queries over the cost limit of ${LIMITS.queryCost} or ${formatNumber(LIMITS.queryBytes)} bytes
  - directives, which Shopify rejects even though they're valid GraphQL
  - fields the schema doesn't have, or doesn't allow for that target
  - Wasm files over ${LIMITS.moduleBytes / 1024} KiB, if the function is built

It doesn't build or run anything. Instruction limits depend on the cart, so
check those in a test with toBeWithinLimits().

Options
  --json      Print the results as JSON
  --help      Show this help
  --version   Show the version

Exit codes
  0  no problems
  1  problems found
  2  the check couldn't run
`;

const ok = styleText("green", "✓");
const bad = styleText("red", "✗");

function print(checks: FunctionCheck[]): void {
  for (const check of checks) {
    const where = relative(process.cwd(), check.directory) || ".";
    const version = check.apiVersion === null ? "" : ` · ${check.apiVersion}`;
    console.log(
      `\n${styleText("bold", check.handle)} ${styleText("dim", where + version)}`,
    );

    for (const { target, query, problems } of check.targets) {
      const usage =
        query === null
          ? problems.length > 0
            ? ""
            : "not checked"
          : `cost ${query.cost}/${query.maxCost}, ${formatNumber(query.bytes)}/${formatNumber(query.maxBytes)} bytes`;
      const mark =
        problems.length > 0 ? bad : query === null ? styleText("dim", "-") : ok;
      console.log(`  ${mark} ${target}  ${styleText("dim", usage)}`);
      for (const problem of problems) console.log(`      ${problem}`);

      if (query?.issues.some(({ code }) => code === "cost")) {
        console.log(styleText("dim", "      Most expensive fields:"));
        for (const field of query.fields.slice(0, 8)) {
          console.log(styleText("dim", `        ${field.cost}  ${field.path}`));
        }
      }
    }

    if (check.moduleBytes === null) {
      console.log(`  ${styleText("dim", "- Wasm  not built, so not checked")}`);
    } else {
      const mark = check.moduleBytes > LIMITS.moduleBytes ? bad : ok;
      const size = `${(check.moduleBytes / 1024).toFixed(1)}/${LIMITS.moduleBytes / 1024} KiB`;
      console.log(`  ${mark} Wasm  ${styleText("dim", size)}`);
    }
    for (const problem of check.problems) console.log(`  ${bad} ${problem}`);
  }
}

function main(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) {
    const file = new URL("../../package.json", import.meta.url);
    console.log(JSON.parse(readFileSync(file, "utf8")).version);
    return 0;
  }
  const [command, folder = ".", ...extra] = positionals;
  if (values.help || command === undefined) {
    console.log(HELP);
    return 0;
  }
  if (command !== "check" || extra.length > 0) {
    throw new Error(`Unknown command: ${positionals.join(" ")}. Try --help.`);
  }

  const checks = checkFunctions(folder);
  if (checks.length === 0) {
    throw new Error(`No Shopify Functions found in ${folder}`);
  }
  const problems = problemCount(checks);
  if (values.json) {
    console.log(JSON.stringify({ problems, functions: checks }, null, 2));
  } else {
    print(checks);
    const functions = `${checks.length} function${checks.length === 1 ? "" : "s"}`;
    console.log(
      problems === 0
        ? `\n${functions} checked, no problems found.`
        : `\n${functions} checked, ${problems} problem${problems === 1 ? "" : "s"} found.`,
    );
  }
  return problems === 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
