/**
 * The decisions behind `rollback-app.ts` that need no workspace: where each
 * deployment's build came from, whether it is bad, which build a rollback goes
 * to and how an app's history is printed.
 */
import type { BuildInfo } from "./build-info.ts";
import type { Mark } from "./marks.ts";

/** The fields of `databricks apps list-deployments -o json` that are read. */
export interface Deployment {
  deployment_id: string;
  create_time?: string;
  /** What was deployed from: the app's folder, or another's snapshot folder. */
  source_code_path?: string;
  /** The deployment's own snapshot folder. */
  deployment_artifacts?: { source_code_path?: string };
  status?: { state?: string };
}

const parentOf = (folder: string) => folder.slice(0, folder.lastIndexOf("/"));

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

/** Whether a deployment's origin is marked. */
export function isBad(
  deployment: Deployment,
  history: Deployment[],
  marks: Mark[],
): boolean {
  const { originId } = traceOrigin(deployment, history);
  return marks.some((mark) => mark.originId === originId);
}

/** When a deployment was made, as a number to order by. */
const made = ({ create_time = "" }: Deployment) => Date.parse(create_time) || 0;

/**
 * The deployment a rollback leaves: the active one as the history has it, or as
 * `apps get` has it where the history no longer does.
 */
const leavingOf = (history: Deployment[], active: Deployment | undefined) =>
  history.find((each) => each.deployment_id === active?.deployment_id) ??
  active;

/**
 * What a rollback leaves and what it goes to. `active` is the active
 * deployment as `apps get` has it, and `leaving` is that deployment as the
 * history has it, where it is still there.
 *
 * Each build is offered once, as its most recent deployment that succeeded and
 * has a snapshot folder to deploy. `target` is the most recently made of those
 * builds that is not marked bad and is not the one being left.
 */
export function chooseRollback(
  history: Deployment[],
  { active, marks }: { active: Deployment | undefined; marks: Mark[] },
): { leaving: Deployment | undefined; target: Deployment | undefined } {
  const leaving = leavingOf(history, active);
  const passedOver = new Set(marks.map((mark) => mark.originId));
  if (leaving) passedOver.add(traceOrigin(leaving, history).originId);

  const candidates = new Map<string, { target: Deployment; built: number }>();
  const oldestFirst = [...history].sort((a, b) => made(a) - made(b));
  for (const deployment of oldestFirst) {
    if (
      deployment.status?.state !== "SUCCEEDED" ||
      !deployment.deployment_artifacts?.source_code_path
    ) {
      continue;
    }
    const { originId, origin } = traceOrigin(deployment, history);
    if (passedOver.has(originId)) continue;
    // A later deployment of the same build takes the place of an earlier one.
    candidates.set(originId, {
      target: deployment,
      built: made(origin ?? deployment),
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
  }: {
    active: Deployment | undefined;
    running: boolean;
    /** The deployment named with `--to`, once `chooseNamed` has taken it. */
    named?: Deployment;
  },
):
  | { leaving: Deployment | undefined; target: Deployment | undefined }
  | undefined {
  const kept = leavingOf(history, active);
  const [newest] = history
    .filter(
      (each) =>
        each.status?.state !== "FAILED" ||
        traceOrigin(each, history).originId === each.deployment_id,
    )
    .sort((a, b) => made(b) - made(a));
  if (
    !kept ||
    newest?.status?.state !== "FAILED" ||
    made(newest) <= made(kept)
  ) {
    return undefined;
  }
  // A failed deploy of the active build, or of the named one, leaves nothing:
  // the mark would be on the build that stays or that is gone to.
  const originOf = (each: Deployment) => traceOrigin(each, history).originId;
  const keeps = [kept, named].some(
    (each) => each && originOf(each) === originOf(newest),
  );
  return {
    leaving: keeps ? undefined : newest,
    target: named ?? (running ? undefined : kept),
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
    force,
  }: { active: Deployment | undefined; marks: Mark[]; force: boolean },
):
  | { refusal: Refusal }
  | {
      refusal?: undefined;
      leaving: Deployment | undefined;
      target: Deployment;
    } {
  const leaving = leavingOf(history, active);
  const target = history.find((each) => each.deployment_id === id);
  if (!target) return { refusal: "unknown" };
  if (target.status?.state !== "SUCCEEDED") return { refusal: "unsucceeded" };
  if (!target.deployment_artifacts?.source_code_path) {
    return { refusal: "no-snapshot" };
  }
  // By origin, so that leaving the build would not mark the one gone to.
  const { originId } = traceOrigin(target, history);
  if (leaving && traceOrigin(leaving, history).originId === originId) {
    return { refusal: "active" };
  }
  if (!force && isBad(target, history, marks)) return { refusal: "bad" };
  return { leaving, target };
}

/**
 * The mark for the build a deployment runs: its origin, with the commit and
 * build hash where a snapshot of that build has them. `builds` is by
 * deployment id. A rollback deployment's snapshot is a copy of its origin's, so
 * it serves where the origin's cannot be read.
 */
export function markFor(
  deployment: Deployment,
  history: Deployment[],
  builds: ReadonlyMap<string, BuildInfo>,
  markedAt: string,
): Mark {
  const { originId } = traceOrigin(deployment, history);
  const build = builds.get(originId) ?? builds.get(deployment.deployment_id);
  return {
    originId,
    commit: build?.commit === "unknown" ? undefined : build?.commit,
    buildHash: build?.buildHash,
    markedAt,
  };
}

/** The `build-info.json` of a snapshot, or nothing if it is not one. */
export function parseBuildInfo(text: string): BuildInfo | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { commit, dirty, buildHash, builtAt } = (value ??
    {}) as Partial<BuildInfo>;
  return typeof commit === "string" &&
    typeof dirty === "boolean" &&
    typeof buildHash === "string" &&
    typeof builtAt === "string"
    ? { commit, dirty, buildHash, builtAt }
    : undefined;
}

/**
 * A deployment id as it may be printed. Ids are printed as they are, because
 * `redact` takes out UUIDs and long numbers, which an id may be. Only letters,
 * digits, `_` and `-` get through, so no path, URL, host or email address does.
 */
export const shownId = (id: string) => (/^[\w-]+$/.test(id) ? id : "<id>");

/** `value` if it has the shape of `pattern`, so that nothing else is printed. */
const shaped = (value: string | undefined, pattern: RegExp) =>
  value !== undefined && pattern.test(value) ? value : undefined;

/** One deployment of the history, with every field safe to print. */
export interface HistoryRow {
  id: string;
  createdAt: string;
  /** Shortened, and marked if the working tree was dirty. */
  commit: string | undefined;
  bad: boolean;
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
  }: {
    activeId?: string;
    builds: ReadonlyMap<string, BuildInfo>;
    marks: Mark[];
  },
): HistoryRow[] {
  return [...history]
    .sort((a, b) => made(b) - made(a))
    .map((deployment) => {
      const id = deployment.deployment_id;
      const build = builds.get(id);
      const commit = shaped(build?.commit, /^[0-9a-f]{7,64}$/i)?.slice(0, 12);
      const { originId } = traceOrigin(deployment, history);
      return {
        id: shownId(id),
        createdAt:
          shaped(deployment.create_time, /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/) ??
          "unknown",
        commit: commit && build?.dirty ? `${commit} (dirty)` : commit,
        bad: isBad(deployment, history, marks),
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
      row.bad ? "bad" : "",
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
