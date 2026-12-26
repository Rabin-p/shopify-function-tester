import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { buildSchema, parse } from "graphql";
import type { GraphQLSchema } from "graphql";

import { codecOf, encodedBytes } from "./encoding.js";
import { readFunctions } from "./extension.js";
import type { FunctionExtension, FunctionTarget } from "./extension.js";
import { inputProblems, outputProblems } from "./input.js";
import { analyzeQuery } from "./query.js";
import type { QueryReport } from "./query.js";
import { limitsFor } from "./run.js";
import type { FunctionRun } from "./run.js";
import { buildFunction, executeFunction, findRunner } from "./runner.js";
import { scaleFactor } from "./scale.js";

export interface SetupOptions {
  /** Build with Shopify CLI first. Defaults to true. */
  build?: boolean;
  /** Which function to use when the extension file declares several. */
  handle?: string;
  /** Path to function-runner. By default, Shopify CLI is asked for it. */
  runnerPath?: string;
}

export interface RunOptions {
  /** Check that the input has exactly the fields the query selects. Defaults to true. */
  validateInput?: boolean;
}

export interface FunctionTester {
  handle: string;
  directory: string;
  apiVersion: string | null;
  targets: string[];
  /** Checks a target's input query. The target can be left out if there's one. */
  query(target?: string): QueryReport;
  /** Runs the compiled function, the way Shopify does, with this input. */
  run<Output = any>(
    target: string,
    input: unknown,
    options?: RunOptions,
  ): Promise<FunctionRun<Output>>;
}

function pickFunction(directory: string, handle?: string): FunctionExtension {
  const functions = readFunctions(directory);
  const matching =
    handle === undefined
      ? functions
      : functions.filter((candidate) => candidate.handle === handle);
  const [first] = matching;
  if (first === undefined) {
    throw new Error(
      handle === undefined
        ? `The extension in ${directory} isn't a function`
        : `No function "${handle}" in ${directory}`,
    );
  }
  if (matching.length > 1) {
    const handles = matching.map((candidate) => candidate.handle).join(", ");
    throw new Error(
      `${directory} declares several functions. Choose one with the "handle" option: ${handles}`,
    );
  }
  return first;
}

function readSchema(extension: FunctionExtension): GraphQLSchema {
  if (!existsSync(extension.schemaPath)) {
    throw new Error(
      `No schema at ${extension.schemaPath}. Create it with: shopify app function schema`,
    );
  }
  return buildSchema(readFileSync(extension.schemaPath, "utf8"));
}

/** Gets a function ready to test. `directory` is its extension folder. */
export async function setupFunction(
  directory: string,
  options: SetupOptions = {},
): Promise<FunctionTester> {
  const extension = pickFunction(resolve(directory), options.handle);
  const schema = readSchema(extension);

  if (options.build !== false) await buildFunction(extension.directory);

  const findTarget = (name?: string): FunctionTarget => {
    const names = extension.targets.map(({ target }) => target).join(", ");
    if (name === undefined && extension.targets.length > 1) {
      throw new Error(`Choose a target: ${names}`);
    }
    const target =
      name === undefined
        ? extension.targets[0]
        : extension.targets.find((candidate) => candidate.target === name);
    if (target === undefined) {
      throw new Error(
        `${extension.handle} has no target "${name}". It has: ${names || "none"}`,
      );
    }
    return target;
  };

  const readQuery = (target: FunctionTarget): string => {
    if (target.queryPath === null) {
      throw new Error(`${target.target} has no input_query`);
    }
    return readFileSync(target.queryPath, "utf8");
  };

  return {
    handle: extension.handle,
    directory: extension.directory,
    apiVersion: extension.apiVersion,
    targets: extension.targets.map(({ target }) => target),

    query(name) {
      const target = findTarget(name);
      return analyzeQuery(readQuery(target), schema, { target: target.target });
    },

    async run(name, rawInput, runOptions = {}) {
      const target = findTarget(name);
      if (rawInput === undefined) {
        throw new TypeError("run() needs the function's input");
      }
      // The function sees JSON, so drop what JSON can't carry before measuring.
      const input: unknown = JSON.parse(JSON.stringify(rawInput));

      const document =
        target.queryPath === null ? null : parse(readQuery(target));
      if (document && runOptions.validateInput !== false) {
        const problems = inputProblems(schema, document, input);
        if (problems.length > 0) {
          const shown = problems.slice(0, 10);
          const hidden = problems.length - shown.length;
          throw new Error(
            `This input isn't what ${target.target} would receive:\n` +
              shown.map((problem) => `  - ${problem}`).join("\n") +
              (hidden > 0 ? `\n  ...and ${hidden} more` : ""),
          );
        }
      }

      if (!existsSync(extension.wasmPath)) {
        const path = relative(process.cwd(), extension.wasmPath);
        throw new Error(
          `${path} doesn't exist. Build it with "shopify app function build", or leave out "build: false".`,
        );
      }
      const wasm = readFileSync(extension.wasmPath);
      const result = await executeFunction({
        runnerPath:
          options.runnerPath ?? (await findRunner(extension.directory)),
        wasmPath: extension.wasmPath,
        exportName: target.export,
        input,
      });

      const codec = codecOf(wasm);
      const factor = document ? scaleFactor(schema, document, input) : 1;
      return {
        kind: "function-run",
        target: target.target,
        success: result.success,
        output: result.output as any,
        logs: result.logs,
        usage: {
          instructions: result.instructions,
          inputBytes: encodedBytes(input, codec, "input"),
          outputBytes: encodedBytes(result.output, codec, "output"),
          memoryKiB: result.memory_usage,
          moduleBytes: wasm.byteLength,
        },
        limits: limitsFor(factor),
        scaleFactor: factor,
        outputErrors: result.success
          ? outputProblems(schema, target.target, result.output)
          : [],
      };
    },
  };
}
