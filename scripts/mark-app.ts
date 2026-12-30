/**
 * `pnpm run mark:app <name> (--bad | --good) [<deployment-id>]` marks a build
 * of one app bad, or removes the mark, and prints the history. With no id it
 * takes the active deployment. `--good` also takes the id a mark was made for,
 * once the history has lost it. It deploys, starts and stops nothing.
 *
 * It signs in as the Databricks CLI does, with `--profile <profile>` or
 * DATABRICKS_CONFIG_PROFILE. What it prints is meant to be safe to paste into
 * the repo: no profile, host, user or app URL.
 */
import { deployArgs, fail, failSafely } from "./cli.ts";
import { activeOf, type Deployment, shownId } from "./deploy.ts";
import { readHistory, stopIfDamaged } from "./history.ts";
import { withMark, withoutMark } from "./marks.ts";
import { readMarks, writeMarks } from "./marks-store.ts";
import {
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
stopIfDamaged(shown.damaged, name);
// With no id, the active deployment, which may have dropped out of the history.
const deployment =
  extra === undefined
    ? leavingOf(deployments, activeOf(shown.app))
    : deployments.find((each) => each.deployment_id === extra);
const before = readMarks(name);
if (!deployment) {
  // A mark outlives its build's deployments, and is then removed by its id.
  const orphaned =
    values.good && before.some((each) => each.originId === extra);
  if (extra === undefined || !orphaned) {
    const why =
      extra === undefined
        ? `${name} has no active deployment. Give a deployment id.`
        : `That deployment id is not in the history of ${name}${values.good ? ", and no mark is for it" : ""}.`;
    fail(
      `${why} Nothing was changed. \`pnpm run rollback:app ${name} --list\` shows the ids.`,
    );
  }
  const marks = withoutMark(before, extra);
  writeMarks(name, marks);
  console.log(
    `Removed the mark for deployment ${shownId(extra)}, which the history no longer has.`,
  );
  console.log(formatHistory(historyRows(deployments, { ...shown, marks })));
  process.exit(0);
}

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
