/**
 * `pnpm run rollback:app <name> --list` prints one app's deployment history,
 * with the builds marked bad, and changes nothing.
 *
 * It signs in as the Databricks CLI does, with `--profile <profile>` or
 * DATABRICKS_CONFIG_PROFILE. What it prints is meant to be safe to paste into
 * the repo: no profile, host, user or app URL.
 */
import { deployArgs, failSafely } from "./cli.ts";
import { readHistory } from "./history.ts";
import { readMarks } from "./marks-store.ts";
import { formatHistory, historyRows } from "./rollback.ts";

failSafely();
const { name, values, usageError } = deployArgs("rollback:app", {
  options: { list: { type: "boolean" } },
  usage: "--list [--profile <profile>]",
});
if (!values.list) usageError();

const { deployments, ...shown } = readHistory(name);
const marks = readMarks(name);
console.log(
  deployments.length === 0
    ? `${name} has no deployments.`
    : formatHistory(historyRows(deployments, { ...shown, marks })),
);
