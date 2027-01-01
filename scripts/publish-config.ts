/**
 * Whether the release workflow publishes. The owner sets the registry's address
 * and a token on the repo, and until both are there the publish step is skipped,
 * which makes the workflow safe to merge before anything is configured. The
 * token is required here, as the workflow has nothing else to sign in with;
 * `publish-libs.ts` itself does without one. It is skipped, too, until every
 * library has been released once. `check-publish-config.ts` gathers the input.
 */
import type { Library } from "./libraries.ts";

export interface PublishConfig {
  /** From the repository variable `ORCHARD_REGISTRY`. */
  registry?: string;
  /** From the repository secret `ORCHARD_TOKEN`. */
  token?: string;
  /** Those the publish command would publish. */
  libraries: Pick<Library, "name" | "version">[];
}

export interface Verdict {
  publish: boolean;
  /** For the log, which is public: it names settings and quotes no value. */
  message: string;
}

/** What a library's manifest says before a release PR has raised it. */
const UNRELEASED = "0.0.0";

export function judgePublishConfig({
  registry,
  token,
  libraries,
}: PublishConfig): Verdict {
  // Blank is unset, as it is to the publish command.
  const missing = [
    registry?.trim() ? "" : "the repository variable ORCHARD_REGISTRY",
    token?.trim() ? "" : "the repository secret ORCHARD_TOKEN",
  ].filter(Boolean);
  // 0.1.0 is to be the first version anyone can install.
  const unreleased = libraries
    .filter(({ version }) => version === UNRELEASED)
    .map(({ name }) => name);

  const reasons: string[] = [];
  if (missing.length > 0) reasons.push(`not set: ${missing.join(" and ")}`);
  if (unreleased.length > 0) {
    reasons.push(
      `not released yet (at ${UNRELEASED}): ${unreleased.join(" and ")}`,
    );
  }

  return reasons.length === 0
    ? { publish: true, message: "Publishing: a registry and a token are set." }
    : {
        publish: false,
        message: `Publishing skipped, ${reasons.join("; ")}.`,
      };
}
