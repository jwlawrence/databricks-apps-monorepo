/**
 * Whether `deploy:app` may ship a build. Only the build hash counts: the commit
 * and the state of the working tree play no part. Nothing here needs a
 * workspace.
 */
import type { Mark } from "./marks.ts";

/**
 * The marks that say the build with `buildHash` is bad. A mark with no recorded
 * hash is against no build.
 */
export const marksAgainst = (buildHash: string, marks: Mark[]) =>
  marks.filter((mark) => mark.buildHash === buildHash);
