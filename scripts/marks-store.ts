/**
 * Where marks are kept: one JSON file for each app in the deploying user's
 * workspace folder. It sits beside the app's folder, not inside it, which
 * `deploy:app` empties. An app name has no `.`, so no app's folder can have the
 * file's name. Only `readMarks` and `writeMarks` know this, so that a service
 * could take its place.
 */
import { currentUserName, databricks, fail, isMissing, must } from "./cli.ts";
import { workspaceAppPath } from "./deploy.ts";
import { formatMarks, type Mark, parseMarks } from "./marks.ts";

function marksPath(app: string) {
  const appFolder = workspaceAppPath(currentUserName(), app);
  return {
    folder: appFolder.slice(0, appFolder.lastIndexOf("/")),
    fileName: `${app}.marks.json`,
  };
}

/**
 * The marks of `app`; none if it has no marks file. A file that cannot be read
 * or is not a marks file stops the command.
 */
export function readMarks(app: string): Mark[] {
  const { folder, fileName } = marksPath(app);
  // `-o text`, or a setting for JSON output would wrap the file's contents.
  const result = databricks([
    "workspace",
    "export",
    `${folder}/${fileName}`,
    "-o",
    "text",
  ]);
  if (result.status !== 0) {
    if (isMissing(result.stderr)) return [];
    return fail(`\`databricks workspace export\` failed.\n${result.stderr}`);
  }
  try {
    return parseMarks(result.stdout);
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
