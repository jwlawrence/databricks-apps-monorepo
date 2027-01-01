/**
 * `pnpm run use:published-libs <app folder>`: for an app that has left this
 * workspace. Replaces its `workspace:` ranges on the libraries in `packages/`
 * with the versions the libraries have here, as published to the registry. It
 * edits the app's `package.json` only: nothing is installed or looked up.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

const [folder, ...rest] = process.argv.slice(2);
// `pnpm run` moves to the repo's root; a relative path is meant from where the
// command was typed.
const file = path.resolve(
  process.env.INIT_CWD ?? process.cwd(),
  folder ?? "",
  "package.json",
);
if (!folder || rest.length > 0 || !existsSync(file)) {
  fail(
    "Usage: pnpm run use:published-libs <app folder>, where <app folder> holds the app's package.json.",
  );
}

const packages = path.join(repo, "packages");
const versions = new Map<string, string>(
  readdirSync(packages).map((name) => {
    const manifest = read(path.join(packages, name, "package.json"));
    return [manifest.name, manifest.version];
  }),
);

const manifest = read(file);
const replaced: string[] = [];
for (const field of ["dependencies", "devDependencies"]) {
  const dependencies: Record<string, string> = manifest[field] ?? {};
  for (const [name, range] of Object.entries(dependencies)) {
    const version = versions.get(name);
    if (version === undefined || !range.startsWith("workspace:")) continue;
    dependencies[name] = `^${version}`;
    replaced.push(`${name}@^${version}`);
  }
}
if (replaced.length === 0) {
  fail("Nothing was changed: no library here has a workspace: range there.");
}

writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Now depends on ${replaced.join(" and ")}.`);
