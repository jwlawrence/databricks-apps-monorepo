/**
 * `pnpm run rollback:app <name>` puts one app back on its last known good
 * build, from the snapshot the platform kept of it, without building anything.
 * With `--to <deployment-id>` it goes to that deployment's build instead, older
 * or newer than the active one, and `--force` allows one that is marked bad.
 * The build it leaves is marked bad unless `--no-mark` is given. With `--list`
 * it prints the app's deployment history, with the builds marked bad, and
 * changes nothing.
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
  chooseNamed,
  chooseRollback,
  type Deployment,
  formatHistory,
  historyRows,
  markFor,
  type Refusal,
  shownId,
} from "./rollback.ts";
import { deploySnapshot } from "./snapshot-deploy.ts";

failSafely();
const { name, values, usageError } = deployArgs("rollback:app", {
  options: {
    to: { type: "string" },
    "no-mark": { type: "boolean" },
    list: { type: "boolean" },
    force: { type: "boolean" },
  },
  usage:
    "[--to <deployment-id>] [--no-mark] [--list] [--force] [--profile <profile>]",
});
if (values.force && values.to === undefined) usageError();

const { app, deployments, activeId, builds } = readHistory(name);
const marks = readMarks(name);
const rows = historyRows(deployments, { activeId, builds, marks });
const active = app.active_deployment as Deployment | undefined;

/** Why `--to <id>` is refused. */
const refusals: Record<Refusal, (id: string) => string> = {
  // The id is what was typed, and is not repeated.
  unknown: () => `That id is not in the history of ${name}.`,
  unsucceeded: (id) =>
    `Deployment ${id} did not succeed, and is never deployed again.`,
  "no-snapshot": (id) => `Deployment ${id} has no snapshot to deploy.`,
  active: (id) =>
    `The active deployment of ${name} already has the build of deployment ${id}.`,
  bad: (id) =>
    `The build of deployment ${id} is marked bad. Add --force to deploy it anyway.`,
};

/** What to leave and what to go to. Where there is no going, it exits. */
function choose() {
  const id = values.to;
  if (id === undefined) {
    const { leaving, target } = chooseRollback(deployments, { active, marks });
    if (target) return { leaving, target };
    return fail(
      `${name} has no build to roll back to: there is no other build that succeeded, is in the history and is not marked bad. Nothing was changed. Check out a good commit and run \`pnpm run deploy:app ${name}\`. \`pnpm run rollback:app ${name} --list\` shows the history.`,
    );
  }
  const choice = chooseNamed(deployments, id, {
    active,
    marks,
    force: values.force === true,
  });
  if (choice.refusal === undefined) return choice;
  // Not through `fail`, which would take the id out.
  console.error(
    `${refusals[choice.refusal](shownId(id))} Nothing was changed. \`pnpm run rollback:app ${name} --list\` shows the history.`,
  );
  process.exit(1);
}

if (values.list) {
  console.log(
    deployments.length === 0
      ? `${name} has no deployments.`
      : formatHistory(rows),
  );
} else {
  const { leaving, target } = choose();
  // Both choices offer only a deployment that has one.
  const snapshot = target.deployment_artifacts?.source_code_path as string;

  // Marked before the deploy, so that the mark stays if the deploy fails.
  if (leaving && !values["no-mark"]) {
    const mark = markFor(
      leaving,
      deployments,
      builds,
      new Date().toISOString(),
    );
    writeMarks(name, withMark(marks, mark));
    // Not through `clean`, which would take the id out.
    console.log(
      `Marked the build of deployment ${shownId(mark.originId)} bad.`,
    );
  }

  await deploySnapshot(name, app, snapshot);

  // The row of the target, where every field is safe to print.
  const row = rows.find((each) => each.id === shownId(target.deployment_id));
  console.log(
    `\n${name} now runs the build of deployment ${row?.rollbackOf ?? row?.id}, ${row?.commit ? `commit ${row.commit}` : "commit unknown"}.`,
  );
  console.log(
    "Warning: `main` is unchanged, and `deploy:app` builds from your checkout. Fix or revert the bad change in a pull request.",
  );
}
