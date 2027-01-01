/**
 * Seam: release logic (unit). The decision behind the release workflow's
 * publish step: is there a registry and a token to publish with? The owner
 * sets both on the repo; until then the step is skipped, not failed. The
 * command the workflow runs is run as a process, with a made-up environment.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { judgePublishConfig } from "../scripts/publish-config.ts";
import { cleanEnv, run } from "./repo-copy.ts";

const script = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "check-publish-config.ts",
);

const REGISTRY = "https://registry.example.test/npm/";
const TOKEN = "made-up-token";

describe("whether the release workflow publishes", () => {
  it("proceeds with both the address and the token", () => {
    const verdict = judgePublishConfig({ registry: REGISTRY, token: TOKEN });

    expect(verdict.publish).toBe(true);
  });

  it.each([
    ["the variable is missing", { token: TOKEN }, ["ORCHARD_REGISTRY"]],
    ["the token is missing", { registry: REGISTRY }, ["ORCHARD_TOKEN"]],
    ["both are missing", {}, ["ORCHARD_REGISTRY", "ORCHARD_TOKEN"]],
    // What an unset variable or secret expands to in a workflow.
    [
      "both are empty",
      { registry: "", token: "" },
      ["ORCHARD_REGISTRY", "ORCHARD_TOKEN"],
    ],
    [
      "the variable is blank",
      { registry: " \n", token: TOKEN },
      ["ORCHARD_REGISTRY"],
    ],
    [
      "the token is blank",
      { registry: REGISTRY, token: "  " },
      ["ORCHARD_TOKEN"],
    ],
  ])("skips, and names what is missing, where %s", (_, config, missing) => {
    const verdict = judgePublishConfig(config);

    expect(verdict.publish).toBe(false);
    expect(verdict.message).toContain("Publishing skipped");
    for (const name of ["ORCHARD_REGISTRY", "ORCHARD_TOKEN"]) {
      expect(verdict.message.includes(name), name).toBe(missing.includes(name));
    }
  });

  it.each([
    { registry: REGISTRY },
    { token: TOKEN },
    { registry: REGISTRY, token: TOKEN },
  ])("never quotes a value (%j)", (config) => {
    const { message } = judgePublishConfig(config);

    expect(message).not.toContain("example.test");
    expect(message).not.toContain(TOKEN);
  });
});

describe("node scripts/check-publish-config.ts", () => {
  /** Runs the command as a step does, and reads back the step's outputs. */
  function check(env: Record<string, string>) {
    const folder = mkdtempSync(path.join(tmpdir(), "publish-config-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const outputs = path.join(folder, "outputs");
    const result = run(
      process.execPath,
      [script],
      folder,
      cleanEnv({
        // Cleared, so that nothing of the machine's own reaches a case.
        ORCHARD_REGISTRY: "",
        ORCHARD_TOKEN: "",
        GITHUB_ACTIONS: "",
        GITHUB_OUTPUT: outputs,
        ...env,
      }),
    );
    return {
      ...result,
      outputs: existsSync(outputs) ? readFileSync(outputs, "utf8") : "",
    };
  }

  /** The values the log would be told to hide. */
  const masked = (output: string) =>
    [...output.matchAll(/^::add-mask::(.*)$/gm)].map(([, value]) => value);

  it("tells the next step to publish when both are set", () => {
    const { status, output, outputs } = check({
      ORCHARD_REGISTRY: REGISTRY,
      ORCHARD_TOKEN: TOKEN,
    });

    expect(status, output).toBe(0);
    expect(outputs).toBe("publish=true\n");
  });

  it("succeeds, and tells the next step to skip, with nothing set", () => {
    const { status, output, outputs } = check({});

    expect(status, output).toBe(0);
    expect(outputs).toBe("publish=false\n");
    expect(output).toContain("Publishing skipped");
    expect(output).toContain("ORCHARD_REGISTRY");
    expect(output).toContain("ORCHARD_TOKEN");
  });

  // pnpm prints the registry as it publishes, and not always as it was typed.
  it("has the log hide each form of the address, and prints it nowhere else", () => {
    const { output } = check({
      GITHUB_ACTIONS: "true",
      ORCHARD_REGISTRY: " https://Registry.Example.test:8443/npm%40a/ ",
      ORCHARD_TOKEN: TOKEN,
    });

    // `%` is written `%25` in a workflow command, which reads it back.
    expect(masked(output).sort()).toEqual(
      [
        "https://Registry.Example.test:8443/npm%2540a/",
        "https://Registry.Example.test:8443/npm%2540a",
        "https://registry.example.test:8443/npm%2540a/",
        "https://registry.example.test:8443/npm%2540a",
        "registry.example.test:8443",
        "registry.example.test",
      ].sort(),
    );
    const rest = output.replace(/^::add-mask::.*$/gm, "");
    expect(rest.toLowerCase()).not.toContain("example.test");
    expect(output).not.toContain(TOKEN);
  });

  it.each([
    ["no address", ""],
    ["an address that is not a URL", "not a url"],
  ])("masks no empty value, given %s", (_, registry) => {
    const { status, output } = check({
      GITHUB_ACTIONS: "true",
      ORCHARD_REGISTRY: registry,
      ORCHARD_TOKEN: TOKEN,
    });

    expect(status, output).toBe(0);
    expect(masked(output)).not.toContain("");
  });

  // Outside a workflow nothing reads the command, so it would only print it.
  it("prints no address outside GitHub Actions", () => {
    const { output } = check({
      ORCHARD_REGISTRY: REGISTRY,
      ORCHARD_TOKEN: TOKEN,
    });

    expect(output).not.toContain("example.test");
  });
});
