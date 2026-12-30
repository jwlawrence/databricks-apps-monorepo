/**
 * Which marks are against a build by its hash. Only the build hash counts: the
 * commit and the state of the working tree play no part. `deploy:app` asks this
 * of a new build, and the history commands of a deployment's. Nothing here needs
 * a workspace.
 */
import type { Mark } from "./marks.ts";

/**
 * The marks that say the build with `buildHash` is bad. A mark with no recorded
 * hash is against no build, and no mark is against a build with no known hash.
 */
export const marksAgainst = (buildHash: string | undefined, marks: Mark[]) =>
  buildHash === undefined
    ? []
    : marks.filter((mark) => mark.buildHash === buildHash);
