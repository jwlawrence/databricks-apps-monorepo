/**
 * Seam 1: the deployable app folder that `pnpm run build:app <name>` writes.
 * Everything here observes the command and the folder, not the build script.
 * The apps are built in a temporary copy of the repo, never in the checkout.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { listApps } from "../scripts/apps.ts";
import {
  cleanEnv,
  copyRepo,
  emptyDatabricksConfig,
  git,
  run,
} from "./repo-copy.ts";

const repo = path.resolve(import.meta.dirname, "..");
/** Apps under test: every app the scripts know. */
const APPS = listApps(repo);
const MINUTE = 60_000;

/** The copy of the repo that the real apps are built in, and two places in it. */
let copyRoot: string;
let theme: string;
let outputRoot: string;

beforeAll(() => {
  const copy = copyRepo();
  copyRoot = copy.root;
  theme = path.join(copyRoot, "packages/ui/src/theme.css");
  outputRoot = path.join(copyRoot, "build", "apps");
  return copy.remove;
}, 10 * MINUTE);

/**
 * Runs the public build command with an empty Databricks CLI config, so a
 * signed-in profile on this machine cannot stand in for "needs no credentials".
 */
function buildApp(name: string, env: Record<string, string> = {}) {
  const scratch = mkdtempSync(path.join(tmpdir(), "seam1-config-"));
  const config = emptyDatabricksConfig(scratch);
  try {
    return run(
      "pnpm",
      ["run", "build:app", name],
      copyRoot,
      cleanEnv({ DATABRICKS_CONFIG_FILE: config, ...env }),
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Every entry under a folder, without following links or entering node_modules. */
function walk(dir: string) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((entry) => ({
      entry,
      file: path.join(entry.parentPath, entry.name),
    }))
    .filter(
      ({ file }) =>
        !path.relative(dir, file).split(path.sep).includes("node_modules"),
    );
}

/** The text of every file below `dir` with one of these extensions. */
function textOf(dir: string, ...extensions: string[]): string {
  return walk(dir)
    .filter(({ file }) => extensions.includes(path.extname(file)))
    .map(({ file }) => readFileSync(file, "utf8"))
    .join("\n");
}

/** The brand color as the shared UI package defines it. */
function brandColor(): string {
  const css = readFileSync(theme, "utf8");
  const value = css.match(/--orchard-brand:\s*(#[0-9a-f]{6});/)?.[1];
  if (!value) throw new Error("theme.css defines no --orchard-brand color");
  return value;
}

describe("the build command", () => {
  // With none found, the tests of each app's folder would not run at all.
  it("has apps to build", () => {
    expect(APPS).not.toEqual([]);
  });

  it(
    "fails on an unknown app name and says which names exist",
    () => {
      const { status, output } = buildApp("no-such-app");
      expect(status).not.toBe(0);
      expect(output).toContain('Unknown app "no-such-app"');
      for (const app of APPS) expect(output).toContain(app);
    },
    MINUTE,
  );
});

describe.each(APPS)("the deployable app folder of %s", (app) => {
  let folder: string;

  beforeAll(() => {
    folder = path.join(outputRoot, app);
    rmSync(outputRoot, { recursive: true, force: true });
    const { status, output } = buildApp(app);
    expect(status, output).toBe(0);
  }, 5 * MINUTE);

  it("is the only app folder the command produced", () => {
    expect(readdirSync(outputRoot)).toEqual([app]);
  });

  it("says in build-info.json which build it is", () => {
    const info = buildInfoOf(folder);
    // No other field, so no local path, user name or home folder.
    expect(info).toEqual({
      commit: git(copyRoot, "rev-parse", "HEAD"),
      dirty: expect.any(Boolean),
      buildHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      builtAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    });
  });

  it(
    "gets the same build hash when built again, at a later time",
    () => {
      const first = buildInfoOf(folder);
      const { status, output } = buildApp(app);
      expect(status, output).toBe(0);
      const second = buildInfoOf(folder);
      expect(second.buildHash).toBe(first.buildHash);
      expect(second.builtAt > first.builtAt).toBe(true);
    },
    5 * MINUTE,
  );

  // The app compiles the libraries' source in: what is built of them to be
  // published is nothing to it, whether it is there or not.
  it(
    "gets the same build hash with the libraries' built output present",
    () => {
      const built = ["data", "ui"].map((library) =>
        path.join(copyRoot, "packages", library, "dist"),
      );
      for (const dist of built) expect(existsSync(dist)).toBe(false);
      const without = buildInfoOf(folder).buildHash;

      const libraries = run("pnpm", ["run", "build:libs"], copyRoot);
      expect(libraries.status, libraries.output).toBe(0);
      for (const dist of built) expect(existsSync(dist)).toBe(true);
      // The built components name the same classes as their source, so by
      // themselves they cannot show whether the theme scans them. This file
      // names one that no source does.
      writeFileSync(
        path.join(copyRoot, "packages/ui/dist/probe.js"),
        'export const probe = "w-[1234px]";\n',
      );
      // Forced: restored from the task cache, the app would not be built again.
      const { status, output } = buildApp(app, { TURBO_FORCE: "true" });
      expect(status, output).toBe(0);
      expect(output).toContain("cache bypass, force executing");
      expect(textOf(path.join(folder, "client/dist"), ".css")).not.toContain(
        "1234px",
      );
      expect(buildInfoOf(folder).buildHash).toBe(without);
      for (const dist of built) rmSync(dist, { recursive: true });
    },
    5 * MINUTE,
  );

  it("has no workspace dependency ranges", () => {
    const manifests = walk(folder).filter(
      ({ file }) => path.basename(file) === "package.json",
    );
    expect(manifests.length).toBeGreaterThan(0);
    for (const { file } of manifests) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /"(workspace|link|file):/,
      );
    }
  });

  it("has no links that resolve outside it", () => {
    const root = realpathSync(folder);
    const escaping = walk(folder)
      .filter(({ entry }) => entry.isSymbolicLink())
      .filter(({ file }) => !realpathSync(file).startsWith(root + path.sep));
    expect(escaping.map(({ file }) => file)).toEqual([]);
  });

  it("carries the shared header and the shared data rows in its built client", () => {
    const client = textOf(path.join(folder, "client/dist"), ".js");
    // Written only in the shared UI package.
    expect(client).toContain("Orchard Apps");
    // Written only in the shared data package.
    expect(client).toContain("LOT-001");
    expect(client).toContain("Quill Sweet");
  });

  it("carries the shared theme's brand color in its built styles", () => {
    const styles = textOf(path.join(folder, "client/dist"), ".css");
    expect(styles).toContain(`--orchard-brand:${brandColor()}`);
    // The page tint and the header both take their color from the token.
    expect(styles).toContain("var(--orchard-brand)");
    expect(styles).toMatch(/\.bg-\\\(--orchard-brand\\\)/);
  });

  describe("copied outside the repo", () => {
    let copy: string;
    let scratch: string;

    beforeAll(() => {
      scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "seam1-")));
      copy = path.join(scratch, app);
      cpSync(folder, copy, { recursive: true, verbatimSymlinks: true });
      return () => rmSync(scratch, { recursive: true, force: true });
    });

    // What the platform does with an uploaded folder.
    it(
      "installs as the platform would (needs the npm registry)",
      () => {
        const install = run(
          "npm",
          ["install", "--no-audit", "--no-fund"],
          copy,
        );
        expect(install.status, install.output).toBe(0);

        const manifest = JSON.parse(
          readFileSync(path.join(copy, "package.json"), "utf8"),
        );
        // The platform runs `build` if there is one; the folder is prebuilt.
        expect(manifest.scripts).not.toHaveProperty("build");
      },
      10 * MINUTE,
    );

    it("resolves every package its server imports", () => {
      const server = textOf(path.join(copy, "dist"), ".js");
      const specifiers = [
        ...server.matchAll(
          /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"'./][^"']*)["']/g,
        ),
      ].map((match) => match[1]);
      expect(specifiers).toContain("@databricks/appkit");

      const probe = path.join(copy, "dist", "resolve-probe.mjs");
      writeFileSync(
        probe,
        `for (const s of ${JSON.stringify(specifiers)}) import.meta.resolve(s);`,
      );
      const resolved = run(process.execPath, [probe], copy);
      expect(resolved.status, resolved.output).toBe(0);
    });

    // An AppKit app cannot start without a workspace (see the README), so this
    // checks that the app.yaml command loads the server as far as signing in.
    it(
      "runs its app.yaml command up to the workspace sign-in",
      () => {
        const appYaml = readFileSync(path.join(copy, "app.yaml"), "utf8");
        const command: string[] = JSON.parse(
          appYaml.match(/^command:\s*(\[.*\])/m)?.[1] ?? "[]",
        );
        const [bin, ...args] = command;
        const home = path.join(scratch, "home");
        mkdirSync(home, { recursive: true });
        const config = emptyDatabricksConfig(home);

        const started = run(
          bin as string,
          args,
          copy,
          cleanEnv({
            HOME: home,
            DATABRICKS_CONFIG_FILE: config,
          }),
        );
        expect(started.output).toContain("Databricks authentication failed");
      },
      MINUTE,
    );
  });
});

const buildInfoOf = (folder: string) =>
  JSON.parse(readFileSync(path.join(folder, "build-info.json"), "utf8"));

/**
 * A repo made for the test, with a made-up app and a stand-in for its build, so
 * its git state can be changed without touching this checkout.
 */
describe("build-info.json and the git checkout", () => {
  const app = "sample-app";
  let scratch: string;
  let root: string;

  const write = (file: string, content: string, mode?: number) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content, { mode });
  };

  function build() {
    const result = run(
      process.execPath,
      [path.join(root, "scripts", "build-app.ts"), app],
      root,
      cleanEnv({
        PATH: `${path.join(root, "bin")}${path.delimiter}${process.env.PATH}`,
      }),
    );
    expect(result.status, result.output).toBe(0);
    return buildInfoOf(path.join(root, "build", "apps", app));
  }

  beforeAll(() => {
    scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "build-info-")));
    root = path.join(scratch, "repo");
    cpSync(path.join(repo, "scripts"), path.join(root, "scripts"), {
      recursive: true,
    });
    write("package.json", `{ "type": "module" }\n`);
    write(
      `apps/${app}/package.json`,
      `{ "name": "sample-app", "scripts": { "start": "x" } }\n`,
    );
    write(`apps/${app}/app.yaml`, 'command: ["pnpm", "run", "start"]\n');
    write(
      "bin/pnpm",
      "#!/bin/sh\nmkdir -p dist client/dist\necho server > dist/server.js\n",
      0o755,
    );
    return () => rmSync(scratch, { recursive: true, force: true });
  });

  it("records the commit as unknown where there is no git checkout", () => {
    const info = build();
    expect(info).toEqual({
      commit: "unknown",
      dirty: false,
      buildHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      builtAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    });
  });

  // A repo without its own checkout must not borrow one from a folder above.
  it("does not record the commit of a checkout that contains the repo", () => {
    git(scratch, "init", "--quiet");
    git(scratch, "commit", "--quiet", "--allow-empty", "-m", "outer");
    try {
      expect(build()).toMatchObject({ commit: "unknown", dirty: false });
    } finally {
      rmSync(path.join(scratch, ".git"), { recursive: true, force: true });
    }
  });

  it(
    "records the commit and a dirty flag, neither of which changes the hash",
    () => {
      const { buildHash } = build();
      // Without this the build's own output would make the tree dirty.
      write(".gitignore", "build/\ndist/\n");
      git(root, "init", "--quiet");
      git(root, "add", "-A");
      git(root, "commit", "--quiet", "-m", "first");
      const first = git(root, "rev-parse", "HEAD");
      expect(build()).toMatchObject({ commit: first, dirty: false, buildHash });

      write("untracked.txt", "x\n");
      expect(build()).toMatchObject({ commit: first, dirty: true, buildHash });

      git(root, "add", "-A");
      git(root, "commit", "--quiet", "-m", "second");
      const second = git(root, "rev-parse", "HEAD");
      expect(second).not.toBe(first);
      expect(build()).toMatchObject({
        commit: second,
        dirty: false,
        buildHash,
      });
    },
    MINUTE,
  );
});

// Builds both apps itself, so it does not depend on the folders left above. It
// edits the copy's theme.css, which is thrown away with the copy.
describe("changing the theme token and rebuilding", () => {
  it(
    "changes the value and the build hash in both apps' folders",
    () => {
      const original = readFileSync(theme, "utf8");
      const before = `--orchard-brand:${brandColor()}`;
      // Six digits that a CSS minifier cannot shorten, and not the real color.
      const after = "--orchard-brand:#7a3e9d";
      expect(before).not.toBe(after);

      const afterBuilding = () =>
        APPS.map((app) => {
          const { status, output } = buildApp(app);
          expect(status, output).toBe(0);
          const folder = path.join(outputRoot, app);
          return {
            styles: textOf(path.join(folder, "client/dist"), ".css"),
            hash: buildInfoOf(folder).buildHash,
          };
        });

      const unchanged = afterBuilding();
      for (const { styles } of unchanged) {
        expect(styles).toContain(before);
        expect(styles).not.toContain(after);
      }

      writeFileSync(
        theme,
        original.replace(/(--orchard-brand:\s*)#[0-9a-f]{6};/, "$1#7a3e9d;"),
      );
      for (const [i, { styles, hash }] of afterBuilding().entries()) {
        expect(styles).toContain(after);
        expect(styles).not.toContain(before);
        expect(hash).not.toBe(unchanged[i]?.hash);
      }
    },
    20 * MINUTE,
  );
});
