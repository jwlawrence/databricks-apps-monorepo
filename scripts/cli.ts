/**
 * What the build and deploy commands share: where the repo is, how they read
 * their arguments, and how they print without naming the workspace, its user or
 * this machine's home folder.
 */
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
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
 * puts the profile in `env`.
 */
export function deployArgs(script: string): string {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { profile: { type: "string", short: "p" } },
  });
  if (values.profile) env.DATABRICKS_CONFIG_PROFILE = values.profile;
  const [name, ...rest] = positionals;
  if (!name || rest.length > 0 || !apps.includes(name)) {
    fail(
      `Usage: pnpm run ${script} <name> [--profile <profile>], where <name> is one of: ${apps.join(", ")}`,
    );
  }
  return name;
}
