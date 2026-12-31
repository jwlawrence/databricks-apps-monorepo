/**
 * Seam 2, cache fidelity: `pnpm run build:app <name>` gives the same build
 * whether the app's inner build ran or was restored from the task cache. It
 * builds a real app in a temporary copy of the repo, which has its own cache,
 * so a cold run here is not a matter of clearing the developer's.
 */
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { listApps } from "../scripts/apps.ts";
import { cleanEnv, copyRepo, git, run } from "./repo-copy.ts";

const repo = path.resolve(import.meta.dirname, "..");
const [app] = listApps(repo) as [string];
const MINUTE = 60_000;

let root: string;
/** One line for every time the app's inner build has run. */
let ran: string;

const runs = () =>
  existsSync(ran) ? readFileSync(ran, "utf8").split("\n").length - 1 : 0;

beforeAll(() => {
  const copy = copyRepo();
  root = copy.root;
  // Beside the copy, not in it, so that it is no input or output of a task.
  ran = path.join(path.dirname(root), "inner-builds.log");

  // Told apart from a restored build by what it does, not by what it prints: a
  // cache hit replays the output of the build that filled the cache. The path is
  // written into the script, as a task is not passed undeclared variables.
  const file = path.join(root, "apps", app, "package.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  manifest.scripts.prebuild = `echo ran >> '${ran}' && ${manifest.scripts.prebuild}`;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", "count the inner builds");
  return copy.remove;
}, 10 * MINUTE);

/** Runs a root package script in the copy, with `env` as the shell's. */
function script(args: string[], env: Record<string, string> = {}): string {
  const config = path.join(path.dirname(root), "databrickscfg");
  writeFileSync(config, "");
  const { status, output } = run(
    "pnpm",
    ["run", ...args],
    root,
    cleanEnv({ DATABRICKS_CONFIG_FILE: config, ...env }),
  );
  expect(status, output).toBe(0);
  return output;
}

function buildApp(env?: Record<string, string>) {
  const output = script(["build:app", app], env);
  const folder = path.join(root, "build", "apps", app);
  const info = JSON.parse(
    readFileSync(path.join(folder, "build-info.json"), "utf8"),
  );
  return { output, folder, info };
}

const cached = (checkout: string): string[] => {
  const cache = path.join(checkout, ".turbo", "cache");
  return existsSync(cache) ? readdirSync(cache) : [];
};

describe(`build:app ${app}, cold and then warm`, () => {
  let cold: ReturnType<typeof buildApp>;

  beforeAll(() => {
    expect(cached(root)).toEqual([]);
    cold = buildApp();
    expect(runs()).toBe(1);
  }, 5 * MINUTE);

  it(
    "restores the inner build and stamps the build info afresh",
    () => {
      // Neither is an input of the app's build.
      git(root, "commit", "--quiet", "--allow-empty", "--message", "later");
      writeFileSync(path.join(root, "untracked.txt"), "x\n");

      const warm = buildApp();

      expect(runs()).toBe(1);
      expect(warm.output).toContain(`${app}:build: cache hit, replaying logs`);
      expect(warm.info.buildHash).toBe(cold.info.buildHash);
      expect(cold.info).toMatchObject({ dirty: false });
      expect(warm.info).toMatchObject({
        commit: git(root, "rev-parse", "HEAD"),
        dirty: true,
      });
      expect(warm.info.commit).not.toBe(cold.info.commit);
      expect(warm.info.builtAt > cold.info.builtAt).toBe(true);
    },
    5 * MINUTE,
  );

  // A cache hit writes the files it holds and deletes no others.
  it(
    "leaves no file of an earlier build in the folder",
    () => {
      const stale = ["dist/stale.js", "client/dist/stale.js"];
      for (const file of stale) {
        appendFileSync(path.join(root, "apps", app, file), "stale\n");
      }

      const warm = buildApp();

      expect(runs()).toBe(1);
      for (const file of stale) {
        expect(existsSync(path.join(warm.folder, file)), file).toBe(false);
      }
      expect(warm.info.buildHash).toBe(cold.info.buildHash);
    },
    5 * MINUTE,
  );

  it(
    "restores the production build in a shell that asks for a development one",
    () => {
      const warm = buildApp({ NODE_ENV: "development" });

      expect(runs()).toBe(1);
      expect(warm.info.buildHash).toBe(cold.info.buildHash);
    },
    5 * MINUTE,
  );

  // Ahead of the case that builds every app: an app not edited here is keyed as
  // in the checkout, and its entry would be named the same in both caches.
  it("cached into the copy and not into the checkout", () => {
    expect(cached(root)).not.toEqual([]);
    // Not "unchanged": other tasks may be writing the checkout's cache now.
    const inCheckout = new Set(cached(repo));
    expect(cached(root).filter((file) => inCheckout.has(file))).toEqual([]);
  });

  // `check` builds every app with `build:apps`.
  it(
    "restores the inner build that the check command's build left",
    () => {
      rmSync(path.join(root, ".turbo"), { recursive: true, force: true });
      script(["build:apps"]);
      expect(runs()).toBe(2);

      const warm = buildApp();

      expect(runs()).toBe(2);
      expect(warm.info.buildHash).toBe(cold.info.buildHash);
    },
    5 * MINUTE,
  );
});
