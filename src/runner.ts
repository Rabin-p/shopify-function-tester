import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function execute(
  command: string,
  args: string[],
  options: { cwd?: string; stdin?: string; shell?: boolean } = {},
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const settings = { cwd: options.cwd, windowsHide: true };
    // With a shell, Node joins arguments without quoting them, so quote here.
    const child = options.shell
      ? spawn([command, ...args].map((part) => `"${part}"`).join(" "), {
          ...settings,
          shell: true,
        })
      : spawn(command, args, settings);

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    // The process may exit before reading its input. Its exit code says why.
    child.stdin.on("error", () => {});
    child.on("close", (code) =>
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      }),
    );
    child.stdin.end(options.stdin ?? "");
  });
}

/** The project's own Shopify CLI when it has one, otherwise the global one. */
function findShopify(directory: string): string {
  const name = process.platform === "win32" ? "shopify.cmd" : "shopify";
  const names =
    process.platform === "win32" ? [name, "shopify.exe"] : [name];
  for (let folder = directory; ; folder = dirname(folder)) {
    for (const candidate of names) {
      const path = join(folder, "node_modules", ".bin", candidate);
      if (existsSync(path)) return path;
    }
    if (dirname(folder) === folder) return "shopify";
  }
}

async function shopify(directory: string, args: string[]): Promise<string> {
  const command = `shopify ${args.join(" ")}`;
  let result: ProcessResult;
  try {
    result = await execute(
      findShopify(directory),
      [...args, "--path", directory],
      // On Windows the CLI is a .cmd file, which only a shell can start.
      { cwd: directory, shell: process.platform === "win32" },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error(
      `Couldn't run "${command}" because Shopify CLI wasn't found. Install it with: npm install -g @shopify/cli@latest`,
    );
  }
  if (result.code !== 0) {
    throw new Error(
      `"${command}" failed in ${directory}:\n${(result.stderr || result.stdout).trim()}`,
    );
  }
  return result.stdout;
}

export async function buildFunction(directory: string): Promise<void> {
  await shopify(directory, ["app", "function", "build"]);
}

/** One lookup takes seconds, and every function gets the same answer. */
const runnerPaths = new Map<string, Promise<string>>();

export function findRunner(directory: string): Promise<string> {
  const cli = findShopify(directory);
  const known = runnerPaths.get(cli);
  if (known) return known;

  const lookup = (async () => {
    const stdout = await shopify(directory, [
      "app",
      "function",
      "info",
      "--json",
    ]);
    const info = JSON.parse(stdout.slice(stdout.indexOf("{"))) as {
      functionRunnerPath?: string;
      function?: { functionRunnerPath?: string };
    };
    // Shopify CLI 5 nests the details under `function`.
    const path = (info.function ?? info).functionRunnerPath;
    if (path === undefined) {
      throw new Error(
        "Shopify CLI didn't say where function-runner is. Update it with: npm install -g @shopify/cli@latest",
      );
    }
    return path;
  })();
  runnerPaths.set(cli, lookup);
  // Don't remember a failure, so that a later call can try again.
  lookup.catch(() => runnerPaths.delete(cli));
  return lookup;
}

export interface RunnerResult {
  instructions: number;
  memory_usage: number;
  logs: string;
  output?: unknown;
  success: boolean;
}

export async function executeFunction(options: {
  runnerPath: string;
  wasmPath: string;
  exportName: string;
  input: unknown;
}): Promise<RunnerResult> {
  const { code, stdout, stderr } = await execute(
    options.runnerPath,
    ["--function", options.wasmPath, "--export", options.exportName, "--json"],
    { stdin: JSON.stringify(options.input) },
  );
  // A function that crashes exits with an error and still prints its result.
  try {
    const result = JSON.parse(stdout) as RunnerResult;
    if (typeof result.instructions === "number") return result;
  } catch {
    // Reported below, with the runner's own explanation.
  }
  throw new Error(
    `function-runner couldn't run "${options.exportName}" (exit code ${code}):\n${(stderr || stdout).trim()}`,
  );
}
