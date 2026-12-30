/**
 * The decisions behind `rollback-app.ts` that need no workspace: where each
 * deployment's build came from, whether it is bad, which build a rollback goes
 * to and how an app's history is printed.
 */
import type { BuildInfo } from "./build-info.ts";
import { type Deployment, parentOf, shownId } from "./deploy.ts";
import { marksAgainst } from "./deploy-guard.ts";
import type { Mark } from "./marks.ts";

/**
 * The deployment id whose snapshot folder `deployment` was deployed from, if
 * it was. A snapshot folder is named by its deployment id and sits beside the
 * other snapshot folders of the history.
 */
function copiedId(
  { deployment_id, source_code_path: source }: Deployment,
  history: Deployment[],
): string | undefined {
  if (!source) return undefined;
  const beside = history.some((each) => {
    const snapshot = each.deployment_artifacts?.source_code_path;
    return snapshot && parentOf(snapshot) === parentOf(source);
  });
  const id = source.slice(source.lastIndexOf("/") + 1);
  return beside && id !== deployment_id ? id : undefined;
}

/**
 * The original build a deployment runs. `origin` is that deployment, unless it
 * has dropped out of the history. If a rollback deployment in between has
 * dropped out, nothing says what it copied, and its id is the origin.
 */
export function traceOrigin(
  deployment: Deployment,
  history: Deployment[],
): { originId: string; origin: Deployment | undefined } {
  let originId = deployment.deployment_id;
  let origin: Deployment | undefined = deployment;
  const seen = new Set([originId]);
  while (origin) {
    const copied = copiedId(origin, history);
    if (copied === undefined || seen.has(copied)) break;
    seen.add(copied);
    originId = copied;
    origin = history.find((each) => each.deployment_id === copied);
  }
  return { originId, origin };
}

/** The id of the original build a deployment runs. */
export const originOf = (deployment: Deployment, history: Deployment[]) =>
  traceOrigin(deployment, history).originId;

/** Build info by deployment id. */
type Builds = ReadonlyMap<string, BuildInfo>;

/**
 * The build info of the build a deployment runs. A rollback deployment's
 * snapshot is a copy of its origin's, so it serves where the origin's cannot be
 * read.
 */
function buildOf(
  deployment: Deployment,
  history: Deployment[],
  builds: Builds,
): BuildInfo | undefined {
  return (
    builds.get(originOf(deployment, history)) ??
    builds.get(deployment.deployment_id)
  );
}

/**
 * Whether two deployments run one build: they have one origin, or snapshots
 * with the same build hash, as two `deploy:app` runs of a build do.
 */
function sameBuild(
  one: Deployment,
  other: Deployment,
  history: Deployment[],
  builds: Builds,
): boolean {
  const hash = buildOf(one, history, builds)?.buildHash;
  return (
    originOf(one, history) === originOf(other, history) ||
    (hash !== undefined && hash === buildOf(other, history, builds)?.buildHash)
  );
}

/**
 * The marks that make a deployment's build bad: the one of its origin, and any
 * with its build hash.
 */
export function marksOn(
  deployment: Deployment,
  history: Deployment[],
  marks: Mark[],
  builds: Builds,
): Mark[] {
  const originId = originOf(deployment, history);
  const hash = buildOf(deployment, history, builds)?.buildHash;
  const byHash = new Set(marksAgainst(hash, marks));
  return marks.filter((mark) => mark.originId === originId || byHash.has(mark));
}

export const isBad = (
  deployment: Deployment,
  history: Deployment[],
  marks: Mark[],
  builds: Builds,
): boolean => marksOn(deployment, history, marks, builds).length > 0;

/** When a deployment was made, as a number to order by. */
const createdTime = ({ create_time = "" }: Deployment) =>
  Date.parse(create_time) || 0;

/** Whether a deployment once ran and has a snapshot folder to deploy again. */
const isDeployable = ({ status, deployment_artifacts }: Deployment) =>
  status?.state === "SUCCEEDED" &&
  Boolean(deployment_artifacts?.source_code_path);

/** The deployment a rollback leaves, and the one it deploys, where there are. */
interface Rollback {
  leaving: Deployment | undefined;
  target: Deployment | undefined;
}

/**
 * The deployment a rollback leaves: the active one as the history has it, or as
 * `apps get` has it where the history no longer does.
 */
export const leavingOf = (
  history: Deployment[],
  active: Deployment | undefined,
) =>
  history.find((each) => each.deployment_id === active?.deployment_id) ??
  active;

/**
 * What a rollback leaves and what it goes to. `active` is the active
 * deployment as `apps get` has it, and `leaving` is that deployment as the
 * history has it, where it is still there.
 *
 * Each build is offered once, as its most recent deployment that succeeded and
 * has a snapshot folder to deploy. `target` is the most recently made of those
 * builds that is not bad and is not the one being left.
 */
export function chooseRollback(
  history: Deployment[],
  {
    active,
    marks,
    builds,
  }: { active: Deployment | undefined; marks: Mark[]; builds: Builds },
): Rollback {
  const leaving = leavingOf(history, active);
  const candidates = new Map<string, { target: Deployment; built: number }>();
  const oldestFirst = [...history].sort(
    (a, b) => createdTime(a) - createdTime(b),
  );
  for (const deployment of oldestFirst) {
    if (
      !isDeployable(deployment) ||
      isBad(deployment, history, marks, builds) ||
      (leaving && sameBuild(deployment, leaving, history, builds))
    ) {
      continue;
    }
    const { originId, origin } = traceOrigin(deployment, history);
    // A later deployment of the same build takes the place of an earlier one.
    candidates.set(originId, {
      target: deployment,
      built: createdTime(origin ?? deployment),
    });
  }
  const [newest] = [...candidates.values()].sort((a, b) => b.built - a.built);
  return { leaving, target: newest?.target };
}

/**
 * What a rollback does when the newest deployment failed and was made after the
 * active one, or nothing where that is not so. The failed build is the one being
 * left, and no older build is chosen: the target is the active deployment, to
 * deploy again, or nothing while the app is running it.
 *
 * A rollback deployment that failed is passed over in finding the newest one:
 * only a failed original build makes this so.
 *
 * This assumes that a deploy that fails leaves the previous deployment active.
 * That has not been observed on the platform.
 */
export function afterFailedDeploy(
  history: Deployment[],
  {
    active,
    running,
    named,
    builds,
  }: {
    active: Deployment | undefined;
    running: boolean;
    builds: Builds;
    /** The deployment named with `--to`, once `chooseNamed` has taken it. */
    named?: Deployment;
  },
): Rollback | undefined {
  const current = leavingOf(history, active);
  const [newest] = history
    .filter(
      (each) =>
        each.status?.state !== "FAILED" ||
        originOf(each, history) === each.deployment_id,
    )
    .sort((a, b) => createdTime(b) - createdTime(a));
  if (
    !current ||
    newest?.status?.state !== "FAILED" ||
    createdTime(newest) <= createdTime(current)
  ) {
    return undefined;
  }
  // A failed deploy of the active build, or of the named one, leaves nothing:
  // the mark would be on the build that stays or that is gone to.
  const nothingToMark = [current, named].some(
    (each) => each && sameBuild(each, newest, history, builds),
  );
  return {
    leaving: nothingToMark ? undefined : newest,
    target: named ?? (running ? undefined : current),
  };
}

/** Why a deployment named with `--to` is not deployed. */
export type Refusal =
  "unknown" | "unsucceeded" | "no-snapshot" | "active" | "bad";

/**
 * What a rollback to the deployment `id`, named with `--to`, leaves and goes
 * to, or why it is refused. It may have been made before the active one or
 * after it. `force` overrides no refusal but that of a bad build.
 */
export function chooseNamed(
  history: Deployment[],
  id: string,
  {
    active,
    marks,
    builds,
    force,
  }: {
    active: Deployment | undefined;
    marks: Mark[];
    builds: Builds;
    force: boolean;
  },
):
  | { refusal: Refusal }
  | (Rollback & { refusal?: undefined; target: Deployment }) {
  const leaving = leavingOf(history, active);
  const target = history.find((each) => each.deployment_id === id);
  if (!target) return { refusal: "unknown" };
  if (!isDeployable(target)) {
    return target.status?.state === "SUCCEEDED"
      ? { refusal: "no-snapshot" }
      : { refusal: "unsucceeded" };
  }
  // Leaving the build would mark the one gone to.
  if (leaving && sameBuild(target, leaving, history, builds)) {
    return { refusal: "active" };
  }
  if (!force && isBad(target, history, marks, builds)) {
    return { refusal: "bad" };
  }
  return { leaving, target };
}

/**
 * What a rollback marks bad, unless told not to, and what it deploys. `stays`
 * says that the app keeps its active build, so that no target is no error.
 */
export interface Plan {
  marking: Deployment[];
  target: Deployment | undefined;
  stays: boolean;
}

const present = (deployments: (Deployment | undefined)[]) =>
  deployments.filter((each) => each !== undefined);

/**
 * What a rollback without `--to` does. After a deploy that failed the app keeps
 * its active build, as `afterFailedDeploy` has it, unless that build is bad:
 * then the failed build and the active one are both left, for the build an
 * ordinary rollback goes to. The failed build is not marked where it is that
 * build.
 */
export function planRollback(
  history: Deployment[],
  {
    active,
    running,
    marks,
    builds,
  }: {
    active: Deployment | undefined;
    running: boolean;
    marks: Mark[];
    builds: Builds;
  },
): Plan {
  const failed = afterFailedDeploy(history, { active, running, builds });
  const current = leavingOf(history, active);
  if (failed && !(current && isBad(current, history, marks, builds))) {
    return {
      marking: present([failed.leaving]),
      target: failed.target,
      stays: true,
    };
  }
  const { leaving, target } = chooseRollback(history, {
    active,
    marks,
    builds,
  });
  // Marking the failed build would mark the build gone to, where they are the
  // same build.
  const failedBuild =
    failed?.leaving &&
    target &&
    sameBuild(failed.leaving, target, history, builds)
      ? undefined
      : failed?.leaving;
  return { marking: present([failedBuild, leaving]), target, stays: false };
}

/**
 * What a rollback to the deployment `id`, named with `--to`, does, or why it is
 * refused. It leaves the active build and, after a deploy that failed, the
 * failed build too, unless that is the build it goes to.
 */
export function planNamed(
  history: Deployment[],
  id: string,
  options: {
    active: Deployment | undefined;
    marks: Mark[];
    builds: Builds;
    force: boolean;
  },
): { refusal: Refusal } | (Plan & { refusal?: undefined; target: Deployment }) {
  const choice = chooseNamed(history, id, options);
  if (choice.refusal !== undefined) return choice;
  const failed = afterFailedDeploy(history, {
    active: options.active,
    // Only what is left is asked: the target is the named build either way.
    running: true,
    named: choice.target,
    builds: options.builds,
  });
  return {
    marking: present([failed?.leaving, choice.leaving]),
    target: choice.target,
    stays: false,
  };
}

/**
 * The mark for the build a deployment runs: its origin, with the commit and
 * build hash where a snapshot of that build has them.
 */
export function markFor(
  deployment: Deployment,
  history: Deployment[],
  builds: ReadonlyMap<string, BuildInfo>,
  markedAt: string,
): Mark {
  const originId = originOf(deployment, history);
  const build = buildOf(deployment, history, builds);
  return {
    originId,
    commit: build?.commit === "unknown" ? undefined : build?.commit,
    buildHash: build?.buildHash,
    markedAt,
  };
}

/** `value` if it has the shape of `pattern`, so that nothing else is printed. */
const shaped = (value: string | undefined, pattern: RegExp) =>
  value !== undefined && pattern.test(value) ? value : undefined;

/** One deployment of the history, with every field safe to print. */
export interface HistoryRow {
  id: string;
  createdAt: string;
  /** Shortened, and marked if the working tree was dirty. */
  commit: string | undefined;
  /** `unknown` where damaged build info leaves it untold. */
  bad: boolean | "unknown";
  state: string;
  active: boolean;
  /** The origin, for a rollback deployment. */
  rollbackOf: string | undefined;
}

/** An app's history, newest first. `builds` is by deployment id. */
export function historyRows(
  history: Deployment[],
  {
    activeId,
    builds,
    marks,
    damaged,
  }: {
    activeId?: string;
    builds: ReadonlyMap<string, BuildInfo>;
    marks: Mark[];
    /** The ids of the deployments whose build info is damaged. */
    damaged?: ReadonlySet<string>;
  },
): HistoryRow[] {
  return [...history]
    .sort((a, b) => createdTime(b) - createdTime(a))
    .map((deployment) => {
      const id = deployment.deployment_id;
      const build = builds.get(id);
      const commit = shaped(build?.commit, /^[0-9a-f]{7,64}$/i)?.slice(0, 12);
      const originId = originOf(deployment, history);
      return {
        id: shownId(id),
        createdAt:
          shaped(deployment.create_time, /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/) ??
          "unknown",
        commit: commit && build?.dirty ? `${commit} (dirty)` : commit,
        bad:
          isBad(deployment, history, marks, builds) ||
          ((damaged?.has(id) || damaged?.has(originId)) && "unknown") ||
          false,
        state: shaped(deployment.status?.state, /^[A-Z_]+$/) ?? "UNKNOWN",
        active: id === activeId,
        rollbackOf: originId === id ? undefined : shownId(originId),
      };
    });
}

/** The rows as a table with one line for each, under a line of headings. */
export function formatHistory(rows: HistoryRow[]): string {
  const table = [
    ["ID", "CREATED", "COMMIT", "BAD", "STATE", "ACTIVE", "ROLLBACK OF"],
    ...rows.map((row) => [
      row.id,
      row.createdAt,
      row.commit ?? "commit unknown",
      row.bad === true ? "bad" : row.bad || "",
      row.state,
      row.active ? "active" : "",
      row.rollbackOf ?? "",
    ]),
  ];
  const widths = table[0].map((_, column) =>
    Math.max(...table.map((line) => line[column].length)),
  );
  return table
    .map((line) =>
      line
        .map((cell, column) => cell.padEnd(widths[column]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
