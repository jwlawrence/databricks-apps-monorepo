/**
 * Runs a command against the stand-in Databricks CLI, as a process.
 *
 * The scripts read the repo they sit in, so they are copied into a repo made
 * for the test, with one app for each app of the fixture and a `pnpm` that
 * stands in for the app's build. That repo is inside the `HOME` the command
 * gets, so any local path it prints starts with `home`.
 *
 *   const project = standIn({ apps: { "sample-app": {} } });
 *   const { status, output } = project.run("deploy-app", "sample-app");
 *   project.commands(); // ["current-user me", "workspace delete", ...]
 *   project.cleanup();
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Fixture } from "./fixture.ts";

export * from "./fixture.ts";

const repo = path.resolve(import.meta.dirname, "..", "..");
const shellQuoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

export function standIn(fixture: Fixture) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "stand-in-")));
  const root = path.join(home, "repo");
  const data = path.join(home, "stand-in");
  const calls = path.join(data, "calls.jsonl");

  const write = (file: string, content: string, mode?: number) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
    if (mode) chmodSync(path.join(root, file), mode);
  };

  cpSync(path.join(repo, "scripts"), path.join(root, "scripts"), {
    recursive: true,
  });
  write("package.json", `{ "type": "module" }\n`);
  for (const app of Object.keys(fixture.apps)) {
    write(
      `apps/${app}/package.json`,
      `{ "name": "${app}", "scripts": { "start": "x" } }\n`,
    );
    write(`apps/${app}/app.yaml`, 'command: ["pnpm", "run", "start"]\n');
  }
  write("bin/pnpm", "#!/bin/sh\nmkdir -p dist client/dist\n", 0o755);
  const cli = [
    process.execPath,
    path.join(import.meta.dirname, "databricks.ts"),
  ]
    .map(shellQuoted)
    .join(" ");
  write(
    "bin/databricks",
    `#!/bin/sh\nSTAND_IN_DIR=${shellQuoted(data)} exec ${cli} "$@"\n`,
    0o755,
  );
  mkdirSync(data);
  const stateFile = path.join(data, "state.json");
  writeFileSync(stateFile, JSON.stringify(fixture));
  const readState = (): Fixture => JSON.parse(readFileSync(stateFile, "utf8"));

  /** Every call made of the CLI so far, in order, as its arguments. */
  const recorded = (): string[][] =>
    existsSync(calls)
      ? readFileSync(calls, "utf8")
          .trimEnd()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];

  return {
    home,
    root,
    /** Writes a file of the made repo, such as another `bin/pnpm`. */
    write,
    /** Runs `scripts/<script>.ts`. `output` is stdout and then stderr. */
    run(script: string, ...args: string[]) {
      // None of this machine's settings, so that even a real CLI found by
      // mistake has nothing to sign in with.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) => !key.startsWith("DATABRICKS_"),
        ),
      );
      const result = spawnSync(
        process.execPath,
        [path.join(root, "scripts", `${script}.ts`), ...args],
        {
          encoding: "utf8",
          env: {
            ...env,
            HOME: home,
            PATH: `${path.join(root, "bin")}${path.delimiter}${env.PATH}`,
          },
        },
      );
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        output: result.stdout + result.stderr,
      };
    },
    calls: recorded,
    /** The first two words of every call, such as `apps deploy`. */
    commands: () => recorded().map((call) => call.slice(0, 2).join(" ")),
    /** The fixture as the calls so far have left it. */
    state: readState,
    /** Puts a file in the workspace, between one command and the next. */
    addFile(file: string, content: string) {
      const state = readState();
      state.files = { ...state.files, [file]: content };
      writeFileSync(stateFile, JSON.stringify(state));
    },
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}
