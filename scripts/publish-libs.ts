/**
 * `pnpm run publish:libs`: publishes the libraries in `packages/` to the
 * registry it is given. Nothing about a registry is committed, so the address
 * and the token come from the environment:
 *
 *   ORCHARD_REGISTRY  the registry's URL. Required: without it nothing is
 *                     published, and never to the public registry by default.
 *   ORCHARD_TOKEN     a token for it. Optional here: without it pnpm signs in
 *                     with whatever it is already configured with, as someone
 *                     publishing by hand may be. The release workflow does ask
 *                     for one: see `publish-config.ts`.
 *
 * A version the registry already has is left alone, so running it again
 * publishes only what is new. pnpm is what publishes, never npm: it swaps each
 * manifest's exports to the built output.
 */
import { spawnSync } from "node:child_process";
import { fail, repo } from "./cli.ts";

const SCOPE = "@orchard";

const registry = process.env.ORCHARD_REGISTRY?.trim() ?? "";
// The value is not quoted back: it is not for a public log.
if (!/^https?:$/.test(URL.parse(registry)?.protocol ?? "")) {
  fail(
    "Nothing was published: set ORCHARD_REGISTRY to the http(s) URL of the registry to publish to.",
  );
}

const env = { ...process.env };
const token = env.ORCHARD_TOKEN?.trim();
if (token) {
  // The token travels with the address it is for, in the environment: not in
  // an argument, which other processes can see, nor in a file.
  env.pnpm_config__auth = JSON.stringify({
    [registry]: { [SCOPE]: { authToken: token } },
  });
}

const result = spawnSync(
  "pnpm",
  [
    "--recursive",
    // Every folder there: pnpm leaves out the private ones itself, which makes
    // these the libraries of `libraries.ts`.
    "--filter=./packages/*",
    "publish",
    // A release runs in a checkout of a commit, not on a branch.
    "--no-git-checks",
    // Both, on the command line, where they win over any configuration: a
    // registry set for the scope would otherwise win over `--registry`. pnpm
    // takes the scope's only in the `--config.` form.
    `--registry=${registry}`,
    `--config.${SCOPE}:registry=${registry}`,
  ],
  { cwd: repo, env, stdio: "inherit" },
);
if (result.error) fail(`Could not run pnpm: ${result.error.message}`);
process.exit(result.status ?? 1);
