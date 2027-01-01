/**
 * Which libraries there are: the folders directly in `packages/` with a
 * manifest that is not marked private. Those are the ones that are published.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export interface Library {
  name: string;
  version: string;
  /** `packages/<name>` */
  folder: string;
}

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
}

/** The library in `folder` with this manifest, or nothing where it is private. */
export function libraryFrom(folder: string, text: string): Library | undefined {
  const manifest: Manifest = JSON.parse(text);
  return manifest.private
    ? undefined
    : { name: manifest.name, version: manifest.version, folder };
}

/** The libraries of the repo at `repo`. */
export function listLibraries(repo: string): Library[] {
  const packages = path.join(repo, "packages");
  if (!existsSync(packages)) return [];
  return readdirSync(packages, { withFileTypes: true }).flatMap((entry) => {
    const folder = `packages/${entry.name}`;
    const file = path.join(repo, folder, "package.json");
    if (!entry.isDirectory() || !existsSync(file)) return [];
    return libraryFrom(folder, readFileSync(file, "utf8")) ?? [];
  });
}
