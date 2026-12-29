/** What the tests of the history commands read out of what a command printed. */
import { expect } from "vitest";
import { SERVICE_PRINCIPAL, USER } from "./fixture.ts";

/** The profile the tests pass, which no command may print. */
export const PROFILE = "orchard-profile";

/**
 * The lines of a printed table as cells, cut where the headings start, so that
 * an empty cell stays a cell.
 */
export function rowsOf(stdout: string): string[][] {
  const lines = stdout.trimEnd().split("\n");
  const starts = [...lines[0].matchAll(/(?<=^| {2})\S/g)].map(
    (heading) => heading.index,
  );
  return lines.map((line) =>
    starts.map((from, column) => line.slice(from, starts[column + 1]).trim()),
  );
}

/** No profile, host, user, URL, workspace path, home folder or stack trace. */
export function expectSafe(output: string, home: string): void {
  for (const identifying of [
    home,
    USER,
    SERVICE_PRINCIPAL,
    ".databricksapps.com",
    PROFILE,
    "/Workspace",
  ]) {
    expect(output).not.toContain(identifying);
  }
  expect(output).not.toMatch(/^\s+at /m);
}
