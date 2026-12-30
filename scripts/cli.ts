/**
 * What the build and deploy commands share: where the repo is, how they read
 * their arguments, how they call the Databricks CLI, and how they print without
 * naming the workspace, its user or this machine's home folder.
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import { listApps } from "./apps.ts";
import { redact } from "./deploy.ts";

export const repo = path.resolve(import.meta.dirname, "..");
export const apps = listApps(repo);

/** The environment for the Databricks CLI and for child scripts. */
export const env = { ...process.env };

/** Makes text from the CLI or an error safe to paste. */
export const clean = (text: string) =>
  // The home folder goes first: redaction could change part of its name.
  redact(text.replaceAll(homedir(), "~"), env.DATABRICKS_CONFIG_PROFILE);

export function fail(message: string): never {
  console.error(clean(message));
  process.exit(1);
}

/**
 * Reports anything thrown and not caught as its message alone. Node would print
 * the stack and the source line, which name local paths. A command calls this
 * before it does anything else.
 */
export function failSafely(): void {
  const report = (error: unknown) =>
    fail(error instanceof Error ? error.message : String(error));
  process.on("uncaughtException", report);
  process.on("unhandledRejection", report);
}

/**
 * Reads `<name> [--profile <profile>]` for the command `pnpm run <script>`, and
 * puts the profile in `env`. A command may take `options` of its own and, with
 * `positional`, one argument after the name, returned as `extra`. `usage` is
 * then what its usage line shows after `<name>`. `usageError` prints that line
 * and exits, for what a command refuses itself.
 */
export function deployArgs<
  // No options unless the command names them.
  const Options extends ParseArgsOptionsConfig = Record<never, never>,
>(
  script: string,
  {
    options,
    positional = false,
    usage = "[--profile <profile>]",
  }: { options?: Options; positional?: boolean; usage?: string } = {},
) {
  const usageLine = `Usage: pnpm run ${script} <name> ${usage}, where <name> is one of: ${apps.join(", ")}`;
  const usageError = (): never => fail(usageLine);
  const read = () => {
    try {
      return parseArgs({
        allowPositionals: true,
        options: {
          ...(options as Options),
          profile: { type: "string", short: "p" },
        },
      });
    } catch (error) {
      return fail(`${(error as Error).message}\n${usageLine}`);
    }
  };
  const { values, positionals } = read();
  const { profile } = values as { profile?: string };
  if (profile) env.DATABRICKS_CONFIG_PROFILE = profile;
  const [name, ...rest] = positionals;
  if (!name || rest.length > (positional ? 1 : 0) || !apps.includes(name)) {
    usageError();
  }
  const extra: string | undefined = rest[0];
  return { name, values, extra, usageError };
}

/**
 * Runs the Databricks CLI and returns how it ended. It stops the command only
 * if the CLI could not be run; `couldNotRun` starts the message then.
 */
export function databricks(
  args: string[],
  {
    timeout,
    couldNotRun = "Could not run the Databricks CLI: ",
  }: { timeout?: number; couldNotRun?: string } = {},
) {
  const result = spawnSync("databricks", args, {
    cwd: repo,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout,
  });
  // A command cut off by `timeout` still returns what it printed.
  if (result.error && !(timeout && result.pid)) {
    fail(`${couldNotRun}${result.error.message}`);
  }
  return result;
}

/** Whether a `databricks workspace` command failed because nothing is there. */
export const isMissing = (stderr: string) =>
  /does(n't| not) exist|RESOURCE_DOES_NOT_EXIST/i.test(stderr);

/**
 * The text of a workspace file, or nothing where there is none. Any other
 * failure to read it stops the command.
 */
export function readWorkspaceFile(file: string): string | undefined {
  // `-o text`, or a setting for JSON output would wrap the file's contents.
  const result = databricks(["workspace", "export", file, "-o", "text"]);
  if (result.status === 0) return result.stdout;
  if (isMissing(result.stderr)) return undefined;
  return fail(`\`databricks workspace export\` failed.\n${result.stderr}`);
}

/**
 * What a CLI command printed as JSON. A parse error would quote the output, a
 * piece of which redaction might not recognise, so it is not passed on.
 * `ifBlank` is read where the command printed nothing.
 */
export function readJson(
  args: string[],
  ifBlank = "",
  couldNotRun?: string,
): unknown {
  const printed = must(args, couldNotRun).trim() || ifBlank;
  try {
    return JSON.parse(printed);
  } catch {
    return fail(
      `\`databricks ${args.slice(0, 2).join(" ")}\` did not print JSON.`,
    );
  }
}

// Asked once, though a command may want it more than once.
let userName: string | undefined;

/** The name of the user the CLI is signed in as; empty if it gives none. */
export function currentUserName(): string {
  userName ??=
    (readJson(["current-user", "me", "-o", "json"]) as { userName?: string })
      .userName ?? "";
  return userName;
}

/** Runs a CLI command that has to work, and returns what it printed. */
export function must(args: string[], couldNotRun?: string): string {
  const result = databricks(args, { couldNotRun });
  if (result.status !== 0) {
    fail(
      `\`databricks ${args.slice(0, 2).join(" ")}\` failed.\n${result.stderr}`,
    );
  }
  return result.stdout;
}
