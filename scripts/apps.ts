/** Which apps there are: the folders directly in `apps/` with a manifest. */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * The names of the apps of the repo at `repo`. An app name is only ever checked
 * by looking it up here, so `..` or a path cannot pass for one.
 */
export function listApps(repo: string): string[] {
  const apps = path.join(repo, "apps");
  if (!existsSync(apps)) return [];
  return readdirSync(apps).filter((name) =>
    existsSync(path.join(apps, name, "package.json")),
  );
}
