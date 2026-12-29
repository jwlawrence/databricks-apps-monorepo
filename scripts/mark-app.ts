/**
 * `pnpm run mark:app <name> (--bad | --good) [<deployment-id>]` marks a build
 * of one app bad, or removes the mark, and prints the history. With no id it
 * takes the active deployment. It deploys, starts and stops nothing.
 *
 * It signs in as the Databricks CLI does, with `--profile <profile>` or
 * DATABRICKS_CONFIG_PROFILE. What it prints is meant to be safe to paste into
 * the repo: no profile, host, user or app URL.
 */
import { deployArgs, fail, failSafely } from "./cli.ts";
import { readHistory } from "./history.ts";
import { withMark } from "./marks.ts";
import { readMarks, writeMarks } from "./marks-store.ts";
import {
  type Deployment,
  formatHistory,
  historyRows,
  leavingOf,
  markFor,
  marksOn,
} from "./rollback.ts";

failSafely();
const { name, values, extra, usageError } = deployArgs("mark:app", {
  options: { bad: { type: "boolean" }, good: { type: "boolean" } },
  positional: true,
  usage: "(--bad | --good) [<deployment-id>] [--profile <profile>]",
});
if (Boolean(values.bad) === Boolean(values.good)) usageError();

const { deployments, ...shown } = readHistory(name);
// With no id, the active deployment, which may have dropped out of the history.
const deployment =
  extra === undefined
    ? leavingOf(
        deployments,
        shown.app.active_deployment as Deployment | undefined,
      )
    : deployments.find((each) => each.deployment_id === extra);
if (!deployment) {
  const why =
    extra === undefined
      ? `${name} has no active deployment. Give a deployment id.`
      : `That deployment id is not in the history of ${name}.`;
  fail(
    `${why} Nothing was changed. \`pnpm run rollback:app ${name} --list\` shows the ids.`,
  );
}

const before = readMarks(name);
/** `before` without the marks that make the build bad. */
function withoutMarksOn(of: Deployment) {
  const against = new Set(marksOn(of, deployments, before, shown.builds));
  return before.filter((each) => !against.has(each));
}
const marks = values.bad
  ? withMark(
      before,
      markFor(deployment, deployments, shown.builds, new Date().toISOString()),
    )
  : withoutMarksOn(deployment);
writeMarks(name, marks);
console.log(formatHistory(historyRows(deployments, { ...shown, marks })));
