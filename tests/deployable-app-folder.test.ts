/**
 * Seam 1: the deployable app folder that `pnpm run build:app <name>` writes.
 * Everything here observes the command and the folder, not the build script.
 */
import { spawnSync } from "node:child_process";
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

/** Apps under test. A new app joins the seam by adding its name. */
const APPS = ["harvest-board"];

const repo = path.resolve(import.meta.dirname, "..");
const outputRoot = path.join(repo, "build", "apps");
const MINUTE = 60_000;

/**
 * The caller's environment without what would tie a child process to this repo
 * or to a Databricks workspace.
 */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(npm_|pnpm_|DATABRICKS_|NODE_ENV$|INIT_CWD$)/i.test(key),
    ),
  );
  return { ...env, ...extra };
}

function run(
  command: string,
  args: string[],
  cwd: string,
  env = cleanEnv(),
): { status: number | null; output: string } {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 8 * MINUTE,
    maxBuffer: 64 * 1024 * 1024,
  });
  const failure = result.error ? `\n${result.error.message}` : "";
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}${failure}`,
  };
}

/**
 * Runs the public build command with an empty Databricks CLI config, so a
 * signed-in profile on this machine cannot stand in for "needs no credentials".
 */
function buildApp(name: string) {
  const scratch = mkdtempSync(path.join(tmpdir(), "seam1-config-"));
  const config = path.join(scratch, ".databrickscfg");
  writeFileSync(config, "");
  try {
    return run(
      "pnpm",
      ["run", "build:app", name],
      repo,
      cleanEnv({ DATABRICKS_CONFIG_FILE: config }),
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
  const theme = readFileSync(
    path.join(repo, "packages/ui/src/theme.css"),
    "utf8",
  );
  const value = theme.match(/--orchard-brand:\s*(#[0-9a-f]{6});/)?.[1];
  if (!value) throw new Error("theme.css defines no --orchard-brand color");
  return value;
}

describe("the build command", () => {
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
  const folder = path.join(outputRoot, app);

  beforeAll(() => {
    rmSync(outputRoot, { recursive: true, force: true });
    const { status, output } = buildApp(app);
    expect(status, output).toBe(0);
  }, 5 * MINUTE);

  it("is the only app folder the command produced", () => {
    expect(readdirSync(outputRoot)).toEqual([app]);
  });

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
        const [command, ...args] = existsSync(path.join(copy, "pnpm-lock.yaml"))
          ? ["pnpm", "install", "--frozen-lockfile"]
          : ["npm", "install", "--no-audit", "--no-fund"];
        const install = run(command as string, args, copy);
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
        writeFileSync(path.join(home, ".databrickscfg"), "");

        const started = run(
          bin as string,
          args,
          copy,
          cleanEnv({
            HOME: home,
            DATABRICKS_CONFIG_FILE: path.join(home, ".databrickscfg"),
          }),
        );
        expect(started.output).toContain("Databricks authentication failed");
      },
      MINUTE,
    );
  });
});
