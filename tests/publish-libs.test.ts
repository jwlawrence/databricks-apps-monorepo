/**
 * Seam: `pnpm run publish:libs`, run as a process with a stand-in `pnpm` that
 * records how it was called, so that no case here can publish anything. That
 * the command does publish is for the consumer test, against a registry of its
 * own.
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { cleanEnv, run } from "./repo-copy.ts";

const repo = path.resolve(import.meta.dirname, "..");
const script = path.join(repo, "scripts", "publish-libs.ts");
const REGISTRY = "https://registry.example.test/npm/";
const TOKEN = "made-up-token";

let bin: string;
let record: string;

beforeEach(() => {
  bin = mkdtempSync(path.join(tmpdir(), "publish-libs-"));
  record = path.join(bin, "called.json");
  writeFileSync(
    path.join(bin, "pnpm"),
    `#!${process.execPath}
require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify({
  args: process.argv.slice(2),
  auth: process.env.pnpm_config__auth ?? null,
  cwd: process.cwd(),
}));
process.exit(Number(process.env.STAND_IN_STATUS ?? 0));
`,
    { mode: 0o755 },
  );
  const folder = bin;
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
});

const publish = (env: Record<string, string>) =>
  run(
    process.execPath,
    [script],
    bin,
    cleanEnv({
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      ORCHARD_REGISTRY: "",
      ORCHARD_TOKEN: "",
      ...env,
    }),
  );

const called = () => JSON.parse(readFileSync(record, "utf8"));

describe("the publish command", () => {
  it.each([
    ["no registry is given", ""],
    ["the registry is blank", "  "],
    ["the registry is not a URL", "registry.example.test"],
    ["the registry is not over http", "file:///tmp/registry"],
  ])("publishes nothing where %s", (_, registry) => {
    const { status, output } = publish({
      ORCHARD_REGISTRY: registry,
      ORCHARD_TOKEN: TOKEN,
    });

    expect(status).not.toBe(0);
    expect(output).toContain("ORCHARD_REGISTRY");
    expect(output).not.toContain(TOKEN);
    expect(existsSync(record)).toBe(false);
  });

  it("publishes the libraries, from the repo, to the registry it is given", () => {
    const { status, output } = publish({ ORCHARD_REGISTRY: REGISTRY });

    expect(status, output).toBe(0);
    const { args, cwd, auth } = called();
    expect(args).toContain("publish");
    expect(args).toContain("--filter=./packages/*");
    // The scope's own registry has to be named: a setting for the scope in
    // someone's npm configuration would win over `--registry`.
    expect(args).toContain(`--config.@orchard:registry=${REGISTRY}`);
    expect(args).toContain(`--registry=${REGISTRY}`);
    expect(cwd).toMatch(new RegExp(`${path.basename(repo)}$`));
    // With no token, whatever signed pnpm in stays in charge.
    expect(auth).toBeNull();
  });

  it("hands the token to pnpm for that registry, never as an argument", () => {
    const { status, output } = publish({
      ORCHARD_REGISTRY: REGISTRY,
      ORCHARD_TOKEN: TOKEN,
    });

    expect(status, output).toBe(0);
    const { args, auth } = called();
    expect(JSON.parse(auth)).toEqual({
      [REGISTRY]: { "@orchard": { authToken: TOKEN } },
    });
    expect(args.join(" ")).not.toContain(TOKEN);
    expect(output).not.toContain(TOKEN);
  });

  it("fails when pnpm does", () => {
    const { status } = publish({
      ORCHARD_REGISTRY: REGISTRY,
      STAND_IN_STATUS: "3",
    });

    expect(status).toBe(3);
  });
});
