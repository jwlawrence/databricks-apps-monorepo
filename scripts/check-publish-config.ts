/**
 * `pnpm run check:publish-config`: the release workflow's decision whether to
 * publish. It reads ORCHARD_REGISTRY, ORCHARD_TOKEN and the libraries'
 * manifests, says in the log why not where it is not to, and writes
 * `publish=true` or `publish=false` to the step's outputs. It succeeds either
 * way: nothing configured, or nothing released, is not a failure.
 *
 * In GitHub Actions it also has the log hide the address. The workflow already
 * passes it in as a secret, which hides the value as the owner typed it; pnpm
 * prints it as it publishes, and may write it another way.
 */
import { appendFileSync } from "node:fs";
import { repo } from "./cli.ts";
import { listLibraries } from "./libraries.ts";
import { judgePublishConfig } from "./publish-config.ts";

const { ORCHARD_REGISTRY: registry, ORCHARD_TOKEN: token } = process.env;

/** The address as typed and as a URL writes it, and its host alone. */
function forms(address: string): string[] {
  const url = URL.parse(address);
  const spellings = [address, url?.href ?? ""].flatMap((spelling) => [
    spelling,
    spelling.replace(/\/+$/, ""),
  ]);
  return [
    ...new Set([...spellings, url?.host ?? "", url?.hostname ?? ""]),
  ].filter(Boolean);
}

if (process.env.GITHUB_ACTIONS === "true") {
  for (const value of forms(registry?.trim() ?? "")) {
    // A workflow command reads `%25` back as `%`.
    console.log(`::add-mask::${value.replaceAll("%", "%25")}`);
  }
}

const { publish, message } = judgePublishConfig({
  registry,
  token,
  libraries: listLibraries(repo),
});
console.log(message);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\n`);
}
