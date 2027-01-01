/**
 * Seam: consumer, end to end. The libraries are published, with the command a
 * release uses, to a registry that exists only for this test, and then once
 * more, as every push to `main` does. A copy of an app
 * then leaves the workspace, is switched to the published versions with the
 * command a developer uses, and is installed from that registry and built.
 *
 * The registry passes every other package through from the public one, which
 * the test therefore needs. Nothing is written outside temporary folders: the
 * commands run with a home folder of their own, so this machine's npm
 * configuration is neither read nor changed.
 */
import { spawn } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cleanEnv,
  copyRepo,
  emptyDatabricksConfig,
  git,
  run,
} from "./repo-copy.ts";

const repo = path.resolve(import.meta.dirname, "..");
/** An app made from the template. It shows no table. */
const APP = "cider-tally";
const LIBRARIES = ["data", "ui"];
const MINUTE = 60_000;

/**
 * What the app needs that it had from the workspace's `pnpm-workspace.yaml` and
 * cannot have from anywhere else: pnpm stops an install at a dependency with an
 * install script that is not listed. The workspace's `overrides` are not here,
 * as the app installs and builds without them.
 *
 * To this pnpm adds, by itself, `minimumReleaseAgeExclude` for the versions of
 * the libraries it installs while they are under a day old. A later install
 * from the lockfile needs those lines, so the developer keeps them.
 */
const WORKSPACE_SETTINGS = `allowBuilds:
  "@databricks/appkit": true
  "@databricks/appkit-ui": true
  esbuild: true
  protobufjs: true
`;

/** Undone last first, whether the setup got to its end or not. */
const cleanups: (() => unknown)[] = [];

let scratch: string;
let registry: string;
/** The app's folder, outside the workspace. */
let app: string;
/** Publishes once more, as it was published, from the same copy of the repo. */
let publishAgain: () => ReturnType<typeof run>;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((listening) =>
    server.listen(0, "127.0.0.1", listening),
  );
  const { port } = server.address() as { port: number };
  await new Promise((closed) => server.close(closed));
  return port;
}

/**
 * `fetch` on a connection that is not kept: the registry closes an idle one
 * while a command blocks this process, which would not notice.
 */
const ask = (url: string, init: RequestInit = {}) =>
  fetch(url, {
    ...init,
    headers: { ...init.headers, connection: "close" },
  });

/**
 * Starts a registry on a free port, as a process of its own: commands here are
 * run synchronously, so one inside this process could not answer them.
 */
async function startRegistry(): Promise<string> {
  const folder = path.join(scratch, "registry");
  mkdirSync(folder);
  const config = path.join(folder, "config.yaml");
  // JSON is YAML too.
  writeFileSync(
    config,
    JSON.stringify({
      storage: path.join(folder, "storage"),
      auth: { htpasswd: { file: path.join(folder, "htpasswd") } },
      uplinks: { npmjs: { url: "https://registry.npmjs.org/" } },
      packages: {
        // Never passed through: only what is published here can be installed.
        "@orchard/*": { access: "$all", publish: "$authenticated" },
        "**": { access: "$all", proxy: "npmjs" },
      },
      log: { type: "stdout", level: "warn" },
    }),
  );

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  // A file, not a pipe, which nothing would empty while a command runs.
  const logFile = path.join(folder, "log");
  const log = openSync(logFile, "w");
  const server = spawn(
    path.join(repo, "node_modules/.bin/verdaccio"),
    ["--config", config, "--listen", `127.0.0.1:${port}`],
    { cwd: folder, env: cleanEnv(), stdio: ["ignore", log, log] },
  );
  closeSync(log);
  const exited = new Promise((done) => server.once("exit", done));
  cleanups.push(async () => {
    server.kill();
    await exited;
  });

  const deadline = Date.now() + MINUTE;
  while (Date.now() < deadline && server.exitCode === null) {
    const answer = await ask(`${url}/-/ping`).catch(() => undefined);
    if (answer?.ok) return url;
    await sleep(100);
  }
  throw new Error(
    `The registry did not start:\n${readFileSync(logFile, "utf8")}`,
  );
}

/** A token of the registry's own, for a user that is made up for it. */
async function registryToken(): Promise<string> {
  const answer = await ask(`${registry}/-/user/org.couchdb.user:proof`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "proof", password: "throwaway-registry" }),
  });
  const { token } = (await answer.json()) as { token?: string };
  if (!token) throw new Error(`The registry gave no token: ${answer.status}`);
  return token;
}

/** The environment of a developer who has configured nothing. */
function freshEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const home = path.join(scratch, "home");
  mkdirSync(home, { recursive: true });
  return cleanEnv({
    HOME: home,
    XDG_CACHE_HOME: path.join(home, "cache"),
    XDG_CONFIG_HOME: path.join(home, "config"),
    XDG_DATA_HOME: path.join(home, "data"),
    XDG_STATE_HOME: path.join(home, "state"),
    DATABRICKS_CONFIG_FILE: emptyDatabricksConfig(home),
    ...extra,
  });
}

function mustRun(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): string {
  const { status, output } = run(command, args, cwd, env);
  expect(status, output).toBe(0);
  return output;
}

/** In the app's folder: its own store and cache, so it has nothing already. */
const inApp = (...args: string[]) =>
  mustRun(
    "pnpm",
    args,
    app,
    freshEnv({
      pnpm_config_store_dir: path.join(scratch, "store"),
      pnpm_config_cache_dir: path.join(scratch, "cache"),
    }),
  );

beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "consumer-")));
  cleanups.push(() => rmSync(scratch, { recursive: true, force: true }));
  // Publishing builds the libraries, which is done in a copy of the repo.
  const copy = copyRepo();
  cleanups.push(copy.remove);
  registry = await startRegistry();

  // The copy's packages came from this machine's store, and pnpm has to be
  // told that when it is given another home folder.
  const store = mustRun("pnpm", ["store", "path"], repo, process.env).trim();
  const publishing = {
    pnpm_config_store_dir: store,
    // With the slash at its end, as registries give their address.
    ORCHARD_REGISTRY: `${registry}/`,
  };
  // Whoever publishes may have a registry set for the scope already. The one
  // the command is given has to win: nothing listens at this one.
  const npmrc = path.join(freshEnv().HOME as string, ".npmrc");
  writeFileSync(npmrc, "@orchard:registry=http://127.0.0.1:1/\n");
  // First with no token, which this registry refuses. A token would send the
  // scope to the right address by itself, and so hide where it goes without.
  const refused = run(
    "pnpm",
    ["run", "publish:libs"],
    copy.root,
    freshEnv(publishing),
  );
  expect(refused.status, refused.output).not.toBe(0);
  expect(refused.output).toContain(new URL(registry).host);
  expect(refused.output).not.toContain("127.0.0.1:1/");
  const signedIn = { ...publishing, ORCHARD_TOKEN: await registryToken() };
  publishAgain = () =>
    run("pnpm", ["run", "publish:libs"], copy.root, freshEnv(signedIn));
  mustRun("pnpm", ["run", "publish:libs"], copy.root, freshEnv(signedIn));
  rmSync(npmrc);

  app = path.join(scratch, APP);
  const source = `apps/${APP}`;
  for (const file of git(copy.root, "ls-files", source).split("\n")) {
    cpSync(
      path.join(copy.root, file),
      path.join(app, path.relative(source, file)),
    );
  }
  mustRun(
    "pnpm",
    ["run", "use:published-libs", app],
    copy.root,
    freshEnv({ pnpm_config_store_dir: store }),
  );

  // What the developer adds to the app: where the packages come from, and the
  // settings that stayed in the workspace. It is a git repo with the usual
  // ignores, as Tailwind reads those.
  writeFileSync(
    path.join(app, ".npmrc"),
    `registry=${registry}/\n@orchard:registry=${registry}/\n`,
  );
  writeFileSync(path.join(app, "pnpm-workspace.yaml"), WORKSPACE_SETTINGS);
  writeFileSync(path.join(app, ".gitignore"), "node_modules/\ndist/\n");
  git(app, "init", "--quiet");

  inApp("install");
  // Against the declarations the libraries were published with.
  inApp("run", "typecheck");
  inApp("run", "build");
}, 20 * MINUTE);

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
}, MINUTE);

/** The text of the built client's files with this extension. */
function built(extension: string): string {
  const folder = path.join(app, "client/dist");
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(extension))
    .map((file) => readFileSync(path.join(folder, file), "utf8"))
    .join("\n");
}

/** The sort buttons' class. The app shows no table and does not name it. */
const LIBRARY_ONLY_CLASS = ".-ml-3";

describe("an app outside the workspace, on the published libraries", () => {
  it.each(LIBRARIES)(
    "has @orchard/%s installed from the registry, built output only",
    async (library) => {
      const name = `@orchard/${library}`;
      const installed = realpathSync(path.join(app, "node_modules", name));
      expect(installed.startsWith(path.join(app, "node_modules/.pnpm/"))).toBe(
        true,
      );
      expect(existsSync(path.join(installed, "dist/index.js"))).toBe(true);
      expect(existsSync(path.join(installed, "src"))).toBe(false);

      // The lockfile names the very tarball that the registry was sent.
      const { version } = JSON.parse(
        readFileSync(path.join(installed, "package.json"), "utf8"),
      );
      const published = (await (
        await ask(`${registry}/${name.replace("/", "%2f")}`)
      ).json()) as {
        versions: Record<string, { dist: { integrity: string } }>;
      };
      const lockfile = readFileSync(path.join(app, "pnpm-lock.yaml"), "utf8");
      expect(lockfile).toContain(
        published.versions[version]?.dist.integrity ?? "not published",
      );
      expect(lockfile).not.toMatch(/workspace:|link:/);
    },
  );

  it("has the libraries compiled into its client", () => {
    // Written only in the UI library, and only in the data library.
    expect(built(".js")).toContain("Orchard Apps");
    expect(built(".js")).toContain("LOT-001");
  });

  it("carries the brand color in its built styles", () => {
    const theme = readFileSync(
      path.join(repo, "packages/ui/src/theme.css"),
      "utf8",
    );
    const color = theme.match(/--orchard-brand:\s*(#[0-9a-f]{6});/)?.[1];
    expect(color).toBeDefined();
    expect(built(".css")).toContain(`--orchard-brand:${color}`);
  });

  // The brand color comes from a plain rule. A class that only a component
  // uses is there only if Tailwind scanned the installed library.
  it("has the classes that only the library's components use", () => {
    expect(built(".css")).toContain(LIBRARY_ONLY_CLASS);
    expect(built(".css")).toContain(".bg-\\(--orchard-brand\\)");
  });

  // Shows that the case above can fail: nothing else puts the class there.
  it(
    "has them from the theme's source directive alone",
    () => {
      const theme = path.join(app, "node_modules/@orchard/ui/dist/theme.css");
      const original = readFileSync(theme, "utf8");
      expect(original).toContain('@source ".";');
      // Removed first: the file may be a link into the store.
      rmSync(theme);
      writeFileSync(theme, original.replace('@source ".";', ""));

      inApp("run", "build:client");

      expect(built(".css")).not.toContain(LIBRARY_ONLY_CLASS);
    },
    5 * MINUTE,
  );
});

/** What the registry holds of a library: its versions and their tarballs. */
async function publishedVersions(library: string) {
  const answer = await ask(`${registry}/@orchard%2f${library}`);
  const { versions } = (await answer.json()) as {
    versions: Record<string, { dist: { integrity: string } }>;
  };
  return Object.entries(versions).map(([version, { dist }]) => [
    version,
    dist.integrity,
  ]);
}

// The release workflow publishes on every push to `main`, released or not.
it(
  "publishes nothing, and succeeds, when the registry has the versions",
  async () => {
    const all = () => Promise.all(LIBRARIES.map(publishedVersions));
    const before = await all();
    for (const versions of before) expect(versions).toHaveLength(1);

    const again = publishAgain();

    expect(again.status, again.output).toBe(0);
    expect(await all()).toEqual(before);
  },
  5 * MINUTE,
);

// The command above is for an app that leaves. Inside, the libraries are at head.
it("leaves the template on workspace dependencies", () => {
  const { dependencies } = JSON.parse(
    readFileSync(path.join(repo, "templates/orchard-app/package.json"), "utf8"),
  );
  for (const library of LIBRARIES) {
    expect(dependencies[`@orchard/${library}`]).toBe("workspace:*");
  }
});
