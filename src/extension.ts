import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parse } from "smol-toml";

export const EXTENSION_FILE = "shopify.extension.toml";

export interface FunctionTarget {
  target: string;
  export: string;
  /** Null when the target doesn't declare an input query. */
  queryPath: string | null;
}

export interface FunctionExtension {
  handle: string;
  apiVersion: string | null;
  directory: string;
  schemaPath: string;
  wasmPath: string;
  targets: FunctionTarget[];
}

type Table = Record<string, unknown>;

function tables(value: unknown): Table[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Table => typeof item === "object" && item !== null,
      )
    : [];
}

function table(value: unknown): Table {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Table)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Reads the functions an extension declares. Other extensions give []. */
export function readFunctions(directory: string): FunctionExtension[] {
  const root = resolve(directory);
  const file = join(root, EXTENSION_FILE);
  if (!existsSync(file)) {
    throw new Error(`No ${EXTENSION_FILE} in ${root}`);
  }

  let config: Table;
  try {
    config = parse(readFileSync(file, "utf8")) as Table;
  } catch (error) {
    throw new Error(`Couldn't read ${file}: ${(error as Error).message}`);
  }

  return tables(config.extensions)
    .filter((extension) => extension.type === "function")
    .map((extension) => ({
      handle: text(extension.handle) ?? text(extension.name) ?? basename(root),
      apiVersion: text(extension.api_version) ?? text(config.api_version),
      directory: root,
      schemaPath: join(root, "schema.graphql"),
      wasmPath: resolve(
        root,
        text(table(extension.build).path) ?? "dist/function.wasm",
      ),
      targets: tables(extension.targeting).flatMap((targeting) => {
        const target = text(targeting.target);
        if (target === null) return [];
        const query = text(targeting.input_query) ?? text(extension.input_query);
        return [
          {
            target,
            export: text(targeting.export) ?? "_start",
            queryPath: query === null ? null : resolve(root, query),
          },
        ];
      }),
    }));
}

const SKIPPED = new Set(["node_modules", "dist", "build", "target", "generated"]);

/** Finds every function at or below a directory. */
export function findFunctions(directory: string): FunctionExtension[] {
  const root = resolve(directory);
  if (basename(root) === EXTENSION_FILE) return readFunctions(dirname(root));
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`${root} isn't a folder`);
  }

  const found: FunctionExtension[] = [];
  const visit = (folder: string, depth: number): void => {
    if (existsSync(join(folder, EXTENSION_FILE))) {
      found.push(...readFunctions(folder));
      return;
    }
    if (depth === 0) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (
        entry.isDirectory() &&
        !entry.name.startsWith(".") &&
        !SKIPPED.has(entry.name)
      ) {
        visit(join(folder, entry.name), depth - 1);
      }
    }
  };
  visit(root, 5);
  return found;
}
