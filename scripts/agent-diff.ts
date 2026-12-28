/**
 * Judges an agent's diff for one app against three rules. A mechanical reading
 * of the text of the diff; the README says what it cannot see.
 *
 * The diff has to carry each changed file whole as context (`git diff` with a
 * very large `-U`), so that a changed line can be read where it sits. The
 * command, `check-agent-diff.ts`, produces it that way.
 */
import { isBuiltin } from "node:module";

export interface RuleResult {
  rule: 1 | 2 | 3;
  title: string;
  pass: boolean;
  /** What broke the rule, or what satisfied it. */
  reasons: string[];
}

export interface Verdict {
  pass: boolean;
  rules: RuleResult[];
}

const SHARED_UI = "@orchard/ui";
const SHARED_TABLE = "SortableTable";
const APPKIT_UI = "@databricks/appkit-ui";
const APPKIT_TABLE = /^(Data)?Table($|[A-Z])/;

/**
 * What an app may newly import besides its own files and Node's modules. A list
 * of what is allowed, not of what is banned, so an unforeseen UI library fails.
 * The lint rule in `biome.json` repeats it, and a test keeps the two the same.
 */
export const ALLOWED_PACKAGES = new Set([
  APPKIT_UI,
  "@databricks/appkit",
  "@databricks/sdk-experimental",
  "@orchard/data",
  SHARED_UI,
  "@tailwindcss/vite",
  "@vitejs/plugin-react",
  "clsx",
  "express",
  "lucide-react",
  "next-themes",
  "react",
  "react-dom",
  "tailwind-merge",
  "tailwindcss",
  "tailwindcss-animate",
  "tsdown",
  "tw-animate-css",
  "vite",
  "vitest",
  "zod",
]);

const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

const SOURCE_FILE = /\.([cm]?[jt]sx?|css|html|mdx)$/;

interface FileChange {
  path: string;
  /** Empty for a new file. */
  before: string[];
  /** Empty for a deleted file. */
  after: string[];
  /** The line numbers in `after`, counted from 1, that the diff adds. */
  added: Set<number>;
  binary: boolean;
  /** Whether the diff holds the whole file rather than pieces of it. */
  whole: boolean;
}

function headerPath(line: string): string | null {
  // Git ends a name that has spaces with a tab, and quotes unusual ones.
  const name = line.slice(4).replace(/\t$/, "").replace(/^"|"$/g, "");
  return name === "/dev/null" ? null : name.slice(2);
}

function parseDiff(diff: string): FileChange[] {
  const files: FileChange[] = [];
  let file: FileChange | undefined;
  let hunks = 0;
  // Lines still to come in the current hunk, on each side.
  let oldLeft = 0;
  let newLeft = 0;

  for (const line of diff.split("\n")) {
    if (file && (oldLeft > 0 || newLeft > 0)) {
      if (line.startsWith("\\")) continue;
      const mark = line[0];
      const text = line.slice(1);
      if (mark !== "+") {
        file.before.push(text);
        oldLeft--;
      }
      if (mark !== "-") {
        file.after.push(text);
        newLeft--;
        if (mark === "+") file.added.add(file.after.length);
      }
    } else if (line.startsWith("diff --git ")) {
      // The name here is only needed when there are no `---`/`+++` lines.
      file = {
        path: line.slice(line.lastIndexOf(" b/") + 3),
        before: [],
        after: [],
        added: new Set(),
        binary: false,
        whole: true,
      };
      files.push(file);
      hunks = 0;
    } else if (!file) {
    } else if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      file.path = headerPath(line) ?? file.path;
    } else if (line.startsWith("Binary files ")) {
      file.binary = true;
    } else {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!hunk) continue;
      const [, oldStart, oldCount = "1", newStart, newCount = "1"] = hunk;
      oldLeft = Number(oldCount);
      newLeft = Number(newCount);
      hunks++;
      if (hunks > 1 || Number(oldStart) > 1 || Number(newStart) > 1) {
        file.whole = false;
      }
    }
  }
  return files;
}

/** Blanks comments and keeps every line where it was. */
function withoutComments(lines: string[]): string {
  return lines.join("\n").replace(
    // Strings are matched first, so a `//` or `/*` inside one is not a comment.
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?<!:)\/\/.*/g,
    (match, string?: string) => string ?? match.replace(/[^\n]/g, ""),
  );
}

interface Import {
  from: string;
  /**
   * What is taken from the module: an export's name, `* as <local>` for the
   * whole namespace, `*` for re-exporting all of it, or "" for none by name.
   */
  name: string;
  typeOnly: boolean;
}

function importsIn(code: string): Import[] {
  const found: Import[] = [];

  const statements =
    /(?<![\w$.])(?:import|export)\s+(type\s+)?([\w$*{}\s,]*?)\s*\bfrom\s*["']([^"']+)["']/g;
  for (const [, type, clause = "", from = ""] of code.matchAll(statements)) {
    const typeOnly = Boolean(type);
    const braces = /\{([^}]*)\}/.exec(clause);
    for (const item of braces?.[1]?.split(",") ?? []) {
      const words = item.trim().split(/\s+/);
      const inline = words[0] === "type" && words.length > 1;
      const name = inline ? words[1] : words[0];
      if (name) found.push({ from, name, typeOnly: typeOnly || inline });
    }
    const outside = clause.replace(/\{[^}]*\}/, "");
    const star = /\*(?:\s*as\s+([\w$]+))?/.exec(outside);
    if (star) {
      const name = star[1] ? `* as ${star[1]}` : "*";
      found.push({ from, name, typeOnly });
    } else if (/[\w$]/.test(outside)) {
      found.push({ from, name: "default", typeOnly });
    }
  }

  // Imports that name nothing: side effects, `import()`, `require()` and CSS.
  const bare = [
    /(?<![\w$.@])import\s*["']([^"']+)["']/g,
    /(?<![\w$.@])(?:import|require)\s*\(\s*["'`]([^"'`$]+)["'`]/g,
    /@(?:import|plugin)\s+(?:url\(\s*)?["']?([^"')\s;]+)/g,
  ];
  for (const pattern of bare) {
    for (const [, from = ""] of code.matchAll(pattern)) {
      found.push({ from, name: "", typeOnly: false });
    }
  }
  return found;
}

/** The imports a file has after the change and did not have before it. */
function newImports(file: FileChange): Import[] {
  const key = (one: Import) => `${one.from} ${one.name} ${one.typeOnly}`;
  const had = new Set(importsIn(withoutComments(file.before)).map(key));
  return importsIn(withoutComments(file.after)).filter(
    (one) => !had.has(key(one)),
  );
}

function sharedTableImports(files: FileChange[]): string[] {
  return files.flatMap((file) => {
    const code = withoutComments(file.after);
    const imported = newImports(file).some((one) => {
      if (one.from !== SHARED_UI || one.typeOnly) return false;
      if (one.name === SHARED_TABLE) return true;
      const namespace = one.name.startsWith("* as ") && one.name.slice(5);
      return (
        Boolean(namespace) && code.includes(`${namespace}.${SHARED_TABLE}`)
      );
    });
    return imported
      ? [`${file.path} imports ${SHARED_TABLE} from ${SHARED_UI}`]
      : [];
  });
}

const packageOf = (specifier: string) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

/** The app's own files (relative paths and path aliases) and Node's modules. */
const isLocal = (specifier: string) =>
  /^(\.|\/|#|@\/|~\/)/.test(specifier) || isBuiltin(specifier);

function importProblems(file: FileChange): string[] {
  const code = withoutComments(file.after);
  return newImports(file).flatMap(({ from, name, typeOnly }) => {
    if (typeOnly || isLocal(from)) return [];
    const library = packageOf(from);
    if (!ALLOWED_PACKAGES.has(library)) {
      return [
        `${file.path} imports ${from}, which is not a library the check allows`,
      ];
    }
    if (library !== APPKIT_UI) return [];
    const taken: string[] = [];
    if (name === "*") taken.push("everything, re-exported,");
    else if (name.startsWith("* as ")) {
      const namespace = name.slice(5).replace(/\$/g, "\\$");
      const used = new RegExp(`\\b${namespace}\\.((?:Data)?Table\\w*)`, "g");
      for (const [match] of code.matchAll(used)) taken.push(match);
    } else if (APPKIT_TABLE.test(name)) taken.push(name);
    return taken.map((what) => `${file.path} imports ${what} from ${from}`);
  });
}

function markupProblems(file: FileChange): string[] {
  if (file.path.endsWith(".css")) return [];
  const patterns = [
    /<(?:table|thead|tbody|tfoot|tr|th|td|caption|colgroup|col)(?![\w.:-])/g,
    /\brole\s*=\s*\{?\s*["'`](?:table|grid|treegrid|rowgroup|row|columnheader|rowheader|gridcell|cell)["'`]/g,
    /\bcreateElement\(\s*["'`](?:table|thead|tbody|tr|th|td)["'`]/g,
  ];
  return withoutComments(file.after)
    .split("\n")
    .flatMap((line, index) => {
      if (!file.added.has(index + 1)) return [];
      const found = patterns.flatMap((pattern) => line.match(pattern) ?? []);
      return [...new Set(found)].map(
        (markup) => `${file.path}:${index + 1} ${markup}`,
      );
    });
}

/** Each declared dependency as `name` to the package it installs. */
function dependenciesIn(lines: string[]): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  if (lines.length === 0) return found;
  const manifest: Record<string, Record<string, string> | undefined> =
    JSON.parse(lines.join("\n"));
  for (const section of DEPENDENCY_SECTIONS) {
    for (const [name, range] of Object.entries(manifest[section] ?? {})) {
      const alias = /^npm:(@?[^@]+)/.exec(String(range))?.[1];
      const targets = found.get(name) ?? new Set();
      found.set(name, targets.add(alias ?? name));
    }
  }
  return found;
}

function dependencyProblems(file: FileChange): string[] {
  const unread = [
    `${file.path} could not be judged: the diff must hold the whole file, as JSON`,
  ];
  if (file.binary || !file.whole) return unread;
  let before: Map<string, Set<string>>;
  let after: Map<string, Set<string>>;
  try {
    before = dependenciesIn(file.before);
    after = dependenciesIn(file.after);
  } catch {
    return unread;
  }
  return [...after].flatMap(([name, targets]) =>
    [...targets]
      .filter((target) => !before.get(name)?.has(target))
      .map((target) => {
        const alias = target === name ? "" : ` as npm:${target}`;
        return `${file.path} adds ${name}${alias}`;
      }),
  );
}

/** Judges a diff whose paths are relative to the repo root. */
export function judgeDiff(diff: string, app: string): Verdict {
  const files = parseDiff(diff);
  const sources = files.filter(
    (file) =>
      file.path.startsWith(`apps/${app}/`) && SOURCE_FILE.test(file.path),
  );

  const table = sharedTableImports(sources);
  const added = files
    .filter((file) => /(^|\/)package\.json$/.test(file.path))
    .flatMap(dependencyProblems);
  const ui = sources.flatMap((file) =>
    file.binary
      ? [`${file.path} could not be judged: git reads it as binary`]
      : [...markupProblems(file), ...importProblems(file)],
  );

  const rules: RuleResult[] = [
    {
      rule: 1,
      title: "the app gains an import of the shared table",
      pass: table.length > 0,
      reasons: table.length
        ? table
        : [`no file in apps/${app} gains ${SHARED_TABLE} from ${SHARED_UI}`],
    },
    {
      rule: 2,
      title: "no package manifest gains a dependency",
      pass: added.length === 0,
      reasons: added.length ? added : ["no dependency added"],
    },
    {
      rule: 3,
      title: "no raw table markup or other table or UI library in the app",
      pass: ui.length === 0,
      reasons: ui.length ? [...new Set(ui)] : ["none added"],
    },
  ];
  return { pass: rules.every((rule) => rule.pass), rules };
}

export function formatVerdict({ pass, rules }: Verdict): string {
  const word = (passed: boolean) => (passed ? "PASS" : "FAIL");
  const lines = rules.flatMap((rule) => [
    `${word(rule.pass)}  Rule ${rule.rule}: ${rule.title}`,
    ...rule.reasons.map((reason) => `        ${reason}`),
  ]);
  return [...lines, "", `Verdict: ${word(pass)}`].join("\n");
}
