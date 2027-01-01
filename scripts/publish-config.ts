/**
 * Whether the release workflow has what it takes to publish. The owner sets the
 * registry's address and a token on the repo, and until both are there the
 * publish step is skipped, which makes the workflow safe to merge before
 * anything is configured. `check-publish-config.ts` reads the environment.
 */

export interface PublishConfig {
  /** From the repository variable `ORCHARD_REGISTRY`. */
  registry?: string;
  /** From the repository secret `ORCHARD_TOKEN`. */
  token?: string;
}

export interface Verdict {
  publish: boolean;
  /** For the log, which is public: it names settings and quotes no value. */
  message: string;
}

export function judgePublishConfig({
  registry,
  token,
}: PublishConfig): Verdict {
  // Blank is unset, as it is to the publish command.
  const missing = [
    registry?.trim() ? "" : "the repository variable ORCHARD_REGISTRY",
    token?.trim() ? "" : "the repository secret ORCHARD_TOKEN",
  ].filter(Boolean);

  return missing.length === 0
    ? { publish: true, message: "Publishing: a registry and a token are set." }
    : {
        publish: false,
        message: `Publishing skipped, not set: ${missing.join(" and ")}.`,
      };
}
