/**
 * Where marks are kept: one JSON file for each app in the deploying user's
 * workspace folder. It sits beside the app's folder, not inside it, which
 * `deploy:app` empties. An app name has no `.`, so no app's folder can have the
 * file's name. Only `readMarks` and `writeMarks` know this, so that a service
 * could take its place.
 */
import { currentUserName, fail, must, readWorkspaceFile } from "./cli.ts";
import { parentOf, workspaceAppPath } from "./deploy.ts";
import { formatMarks, type Mark, parseMarks } from "./marks.ts";

function marksPath(app: string) {
  return {
    folder: parentOf(workspaceAppPath(currentUserName(), app)),
    fileName: `${app}.marks.json`,
  };
}

/**
 * The marks of `app`; none if it has no marks file. A file that cannot be read
 * or is not a marks file stops the command.
 */
export function readMarks(app: string): Mark[] {
  const { folder, fileName } = marksPath(app);
  const text = readWorkspaceFile(`${folder}/${fileName}`);
  try {
    return parseMarks(text);
  } catch (error) {
    return fail(
      `The marks file ${fileName} in your workspace folder cannot be read. ${(error as Error).message} Mend or delete it first.`,
    );
  }
}

/** Replaces the marks of `app`. */
export function writeMarks(app: string, marks: Mark[]): void {
  const { folder, fileName } = marksPath(app);
  // An import does not make the folder it writes into.
  must(["workspace", "mkdirs", folder]);
  must([
    "workspace",
    "import",
    `${folder}/${fileName}`,
    "--content",
    Buffer.from(formatMarks(marks)).toString("base64"),
    // A plain file. The default would take it for a notebook's source.
    "--format",
    "AUTO",
    "--overwrite",
  ]);
}
