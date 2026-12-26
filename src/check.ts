import { existsSync, readFileSync, statSync } from "node:fs";
import { buildSchema } from "graphql";
import type { GraphQLSchema } from "graphql";

import { findFunctions } from "./extension.js";
import type { FunctionExtension } from "./extension.js";
import { LIMITS } from "./limits.js";
import { analyzeQuery } from "./query.js";
import type { QueryReport } from "./query.js";

export interface TargetCheck {
  target: string;
  /** Null when the target has no input query, or it couldn't be read. */
  query: QueryReport | null;
  problems: string[];
}

export interface FunctionCheck {
  handle: string;
  directory: string;
  apiVersion: string | null;
  /** Null when the function hasn't been built. */
  moduleBytes: number | null;
  /** Problems with the function as a whole, not with one target. */
  problems: string[];
  targets: TargetCheck[];
}

function checkFunction(extension: FunctionExtension): FunctionCheck {
  const problems: string[] = [];

  let schema: GraphQLSchema | null = null;
  if (existsSync(extension.schemaPath)) {
    try {
      schema = buildSchema(readFileSync(extension.schemaPath, "utf8"));
    } catch (error) {
      problems.push(`schema.graphql isn't valid: ${(error as Error).message}`);
    }
  } else {
    problems.push(
      "schema.graphql is missing, so queries weren't checked. Create it with: shopify app function schema",
    );
  }

  const moduleBytes = existsSync(extension.wasmPath)
    ? statSync(extension.wasmPath).size
    : null;
  if (moduleBytes !== null && moduleBytes > LIMITS.moduleBytes) {
    problems.push(
      `The Wasm file is ${moduleBytes} bytes, and the maximum is ${LIMITS.moduleBytes}`,
    );
  }

  return {
    handle: extension.handle,
    directory: extension.directory,
    apiVersion: extension.apiVersion,
    moduleBytes,
    problems,
    targets: extension.targets.map(({ target, queryPath }) => {
      if (queryPath === null || schema === null) {
        return { target, query: null, problems: [] };
      }
      if (!existsSync(queryPath)) {
        return {
          target,
          query: null,
          problems: [`The input query is missing: ${queryPath}`],
        };
      }
      const query = analyzeQuery(readFileSync(queryPath, "utf8"), schema, {
        target,
      });
      return {
        target,
        query,
        problems: query.issues.map(({ message }) => message),
      };
    }),
  };
}

/** Checks every function at or below a folder, without building or running. */
export function checkFunctions(directory: string): FunctionCheck[] {
  return findFunctions(directory).map(checkFunction);
}

export function problemCount(checks: FunctionCheck[]): number {
  return checks.reduce(
    (total, check) =>
      total +
      check.problems.length +
      check.targets.reduce((sum, target) => sum + target.problems.length, 0),
    0,
  );
}
