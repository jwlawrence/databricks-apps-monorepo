/**
 * A stand-in for the Databricks CLI, run as `databricks` by the wrapper that
 * `harness.ts` writes. It answers the commands the scripts use from the fixture
 * in `$STAND_IN_DIR/state.json`, writes what they change back to it, and adds
 * each call to `calls.jsonl`. Anything else fails.
 */
import {
  appendFileSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  appUrl,
  type Deployment,
  type Fixture,
  type FixtureApp,
  snapshotFolder,
  USER,
} from "./fixture.ts";

const dir = process.env.STAND_IN_DIR ?? "";
const argv = process.argv.slice(2);
appendFileSync(path.join(dir, "calls.jsonl"), `${JSON.stringify(argv)}\n`);

const stateFile = path.join(dir, "state.json");
const state: Fixture = JSON.parse(readFileSync(stateFile, "utf8"));
state.files ??= {};
const files = state.files;
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));

function refuse(message: string): never {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));

const override = state.answers?.[argv.slice(0, 2).join(" ")];
if (override) {
  process.stdout.write(override.stdout ?? "");
  process.stderr.write(override.stderr ?? "");
  process.exit(override.status ?? 0);
}

function readArgs() {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: "string", short: "o" },
        profile: { type: "string", short: "p" },
        "source-code-path": { type: "string" },
        "tail-lines": { type: "string" },
        file: { type: "string" },
        content: { type: "string" },
        format: { type: "string" },
        overwrite: { type: "boolean" },
        recursive: { type: "boolean" },
      },
    });
  } catch (error) {
    return refuse(`the stand-in: ${(error as Error).message}`);
  }
}
const { values, positionals } = readArgs();
const [group, command, first = "", second = ""] = positionals;

function theApp(): FixtureApp {
  const app = Object.hasOwn(state.apps, first) ? state.apps[first] : undefined;
  if (!app) refuse(`App with name ${first} does not exist.`);
  return app;
}

function describeApp(name: string, app: FixtureApp) {
  const compute = app.computeState ?? "ACTIVE";
  const active = app.deployments?.find(
    (each) => each.deployment_id === app.activeDeploymentId,
  );
  return {
    name,
    url: appUrl(name),
    creator: USER,
    compute_status: { state: compute },
    app_status: {
      state:
        app.appState ??
        (compute === "ACTIVE" && active ? "RUNNING" : "UNAVAILABLE"),
    },
    active_deployment: active,
  };
}

/** The files at or under a workspace path, as paths relative to it. */
const under = (folder: string) =>
  Object.keys(files)
    .filter((file) => file === folder || file.startsWith(`${folder}/`))
    .map((file) => file.slice(folder.length));

const missing = (file: string) =>
  refuse(`Path (${file}) doesn't exist. (RESOURCE_DOES_NOT_EXIST)`);

/** A new deployment of `source`, with a snapshot folder of its own. */
function deploy(app: FixtureApp, source: string) {
  const history = app.deployments ?? [];
  app.deployments = history;
  const all = Object.values(state.apps).flatMap((a) => a.deployments ?? []);
  const id = `01f0ffff${String(all.length + 1).padStart(24, "0")}`;
  const latest = Math.max(
    Date.parse("2026-02-01T00:00:00Z"),
    ...all.map((each) => Date.parse(each.create_time)),
  );
  const at = new Date(latest + 60_000).toISOString();
  const made: Deployment = {
    deployment_id: id,
    create_time: at,
    update_time: at,
    creator: USER,
    mode: "SNAPSHOT",
    source_code_path: source,
    deployment_artifacts: { source_code_path: snapshotFolder(id) },
    status: app.deployError
      ? { state: "FAILED", message: app.deployError }
      : { state: "SUCCEEDED", message: "App started successfully" },
  };
  history.push(made);
  for (const file of under(source)) {
    files[`${snapshotFolder(id)}${file}`] = files[`${source}${file}`];
  }
  if (!app.deployError) {
    app.activeDeploymentId = id;
    app.appState = undefined;
  }
  return made;
}

/** Every file in a local folder, as paths relative to it. */
const localFiles = (folder: string) =>
  (readdirSync(folder, { recursive: true }) as string[]).filter((file) =>
    statSync(path.join(folder, file)).isFile(),
  );

switch (`${group} ${command}`) {
  case "current-user me":
    print({ userName: USER });
    break;
  case "apps list":
    print(
      Object.entries(state.apps).map(([name, app]) => describeApp(name, app)),
    );
    break;
  case "apps get":
    print(describeApp(first, theApp()));
    break;
  case "apps list-deployments":
    print(theApp().deployments ?? []);
    break;
  case "apps create":
    state.apps[first] = {};
    save();
    print(describeApp(first, state.apps[first]));
    break;
  case "apps start": {
    const app = theApp();
    app.computeState = "ACTIVE";
    app.appState = undefined;
    save();
    print(describeApp(first, app));
    break;
  }
  case "apps deploy": {
    const app = theApp();
    const source = values["source-code-path"] ?? "";
    if (app.computeState === "STOPPED") {
      refuse(`App ${first} is stopped. Start it before deploying.`);
    }
    const kept = app.deployments?.some(
      (each) => each.deployment_artifacts.source_code_path === source,
    );
    if (!kept && under(source).length === 0) missing(source);
    const made = deploy(app, source);
    save();
    if (app.deployError) refuse(app.deployError);
    print(made);
    break;
  }
  case "apps logs":
    process.stdout.write(theApp().logs ?? "");
    break;
  case "workspace export": {
    const content = files[first] ?? missing(first);
    if (values.file) writeFileSync(values.file, content);
    else process.stdout.write(content);
    break;
  }
  case "workspace import": {
    // Assumed of the real CLI: a single file is stored as it is with AUTO or
    // RAW, and the default, SOURCE, wants a notebook's language.
    if (!["AUTO", "RAW"].includes(values.format ?? "")) {
      refuse(
        "The language of the notebook is needed. (INVALID_PARAMETER_VALUE)",
      );
    }
    if (first in files && !values.overwrite) {
      refuse(`${first} already exists. (RESOURCE_ALREADY_EXISTS)`);
    }
    files[first] = values.file
      ? readFileSync(values.file, "utf8")
      : Buffer.from(values.content ?? "", "base64").toString("utf8");
    save();
    break;
  }
  case "workspace import-dir":
    for (const file of localFiles(first)) {
      const target = `${second}/${file.split(path.sep).join("/")}`;
      if (target in files && !values.overwrite) continue;
      files[target] = readFileSync(path.join(first, file), "utf8");
    }
    save();
    break;
  case "workspace delete": {
    const found = under(first);
    if (found.length === 0) missing(first);
    if (!values.recursive && found.some((file) => file !== "")) {
      refuse(`Folder (${first}) is not empty. (DIRECTORY_NOT_EMPTY)`);
    }
    for (const file of found) delete files[`${first}${file}`];
    save();
    break;
  }
  case "workspace mkdirs":
    break;
  default:
    refuse(`the stand-in does not answer "${argv.join(" ")}".`);
}
