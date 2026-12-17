/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Copyright Contributors to the Zowe Project.
 *
 */

const { execFile, spawn, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { parseArgs, promisify } = require("util");
const { download } = require("@vscode/test-electron");

const REPO = "zowe/zowe-explorer-vscode";
const ARTIFACT = "zowe-explorer-vsix";
// Workflows that upload the VSIX artifact: one for pull requests, one for pushes to upstream branches.
const VSIX_WORKFLOWS = [".github/workflows/report-artifact-pr.yml", ".github/workflows/zowe-explorer-ci.yml"];

const ROOT = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(ROOT, ".vscode-test");
const SANDBOX_DIR = path.join(CACHE_DIR, "sandbox");
const USER_DATA_DIR = path.join(SANDBOX_DIR, "user-data");
const EXTENSIONS_DIR = path.join(SANDBOX_DIR, "extensions");
const ZOWE_HOME = path.join(SANDBOX_DIR, "zowe-home");
const DOWNLOADS_DIR = path.join(SANDBOX_DIR, "downloads");

// Written once when the sandbox is created; edit it from inside the sandbox afterwards.
const SANDBOX_SETTINGS = {
    // Keep the build under test: stop VS Code and the Marketplace from replacing it.
    "update.mode": "none",
    "extensions.autoUpdate": false,
    "extensions.autoCheckUpdates": false,
};

const TRUST_WARNING = "Only run builds you trust, especially from forks. The sandbox can access your files, credential vault, and inherited environment variables (including ZOWE_* other than ZOWE_CLI_HOME).";

const USAGE = `Usage: pnpm sandbox [<vsix|dir>...] [--pr <number>] [--ref <branch|tag|sha>] [--vscode <version>] [--reset]

Opens a separate VS Code with its own settings and extensions. ZOWE_CLI_HOME points to
.vscode-test/sandbox/zowe-home for global Zowe config.

  <vsix|dir>      VSIX files, or folders containing them (default: dist/, the output of \`pnpm package\`)
  --pr <number>   Install the CI build of a pull request (repeatable)
  --ref <ref>     Install the CI build of a branch, tag or commit (repeatable)
  --vscode <ver>  VS Code version to run: "stable" (default), "insiders" or a version such as 1.101.0
  --reset         Delete the sandbox's settings, state and Zowe config first

Extensions are reinstalled on every launch, so close a running sandbox window first.
--pr and --ref need the GitHub CLI (https://cli.github.com), signed in with \`gh auth login\`.
Secure credential storage stays enabled by default. Only disable it with disposable test credentials.

${TRUST_WARNING}`;

const shortSha = (sha) => sha.slice(0, 7);

const execFileAsync = promisify(execFile);

async function gh(args) {
    try {
        const { stdout } = await execFileAsync("gh", args);
        return stdout;
    } catch (err) {
        if (err.code === "ENOENT") {
            throw new Error("--pr and --ref need the GitHub CLI: https://cli.github.com");
        }
        throw new Error(`\`gh ${args.join(" ")}\` failed.${err.stderr ? `\n${err.stderr.trimEnd()}` : ""}`);
    }
}

const ghApi = async (endpoint) => JSON.parse(await gh(["api", endpoint]));

/** Returns the newest successful VSIX build matching the run filter `query` whose artifact has not expired. */
async function findVsixRun(query) {
    const { workflow_runs } = await ghApi(`repos/${REPO}/actions/runs?${query}&status=success&per_page=50`);
    const runs = workflow_runs.filter((run) => VSIX_WORKFLOWS.includes(run.path));
    const hasVsix = async (run) => {
        const { artifacts } = await ghApi(`repos/${REPO}/actions/runs/${run.id}/artifacts?name=${ARTIFACT}`);
        return artifacts.some((artifact) => !artifact.expired);
    };

    // The runs endpoint cannot filter on artifact name. Check the newest run first, then probe
    // older runs in small batches to avoid serial requests without losing newest-first priority.
    const newest = runs[0];
    if (newest && (await hasVsix(newest))) {
        return newest;
    }
    const batchSize = 5;
    for (let i = 1; i < runs.length; i += batchSize) {
        const results = await Promise.allSettled(runs.slice(i, i + batchSize).map(hasVsix));
        for (const [offset, result] of results.entries()) {
            if (result.status === "rejected") {
                throw result.reason;
            }
            if (result.value) {
                return runs[i + offset];
            }
        }
    }
}

async function downloadVsixes(run) {
    const dir = path.join(DOWNLOADS_DIR, String(run.id));
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`Downloading ${ARTIFACT} from ${run.html_url}`);
    await gh(["run", "download", String(run.id), "--repo", REPO, "--name", ARTIFACT, "--dir", dir]);
    return vsixesIn(dir);
}

async function fromPr(pr) {
    const { headRefOid, title } = JSON.parse(await gh(["pr", "view", pr, "--repo", REPO, "--json", "headRefOid,title"]));
    console.log(`PR #${pr}: ${title}`);
    const run = await findVsixRun(`head_sha=${headRefOid}`);
    if (!run) {
        throw new Error(
            `PR #${pr} has no VSIX build for its head commit ${shortSha(headRefOid)} yet. ` +
                `Wait for CI, or for a trusted PR, build it locally: gh pr checkout ${pr} && pnpm install && pnpm package && pnpm sandbox`
        );
    }
    return downloadVsixes(run);
}

async function fromRef(ref) {
    const { sha } = await ghApi(`repos/${REPO}/commits/${encodeURIComponent(ref)}`);
    let run = await findVsixRun(`head_sha=${sha}`);
    if (!run && !sha.startsWith(ref)) {
        // The newest commit of a branch may still be building: fall back to the branch's newest build.
        // Only push builds count, since pull requests from forks can reuse upstream branch names.
        run = await findVsixRun(`branch=${encodeURIComponent(ref)}&event=push`);
    }
    if (!run) {
        throw new Error(`No VSIX build found for ${ref} (${shortSha(sha)}).`);
    }
    if (run.head_sha !== sha) {
        console.log(`${ref} (${shortSha(sha)}) has no VSIX build yet; using its newest build, ${shortSha(run.head_sha)}.`);
    }
    return downloadVsixes(run);
}

/**
 * Resolves a VSIX file, or the VSIXes in a folder. `pnpm package` names snapshot builds after the branch,
 * so a folder can hold several builds of one package: only the newest of each is kept.
 */
function vsixesIn(target) {
    if (!fs.statSync(target).isDirectory()) {
        if (path.extname(target) !== ".vsix") {
            throw new Error(`${target} is not a .vsix file.`);
        }
        return [path.resolve(target)];
    }
    const newest = new Map();
    for (const name of fs.readdirSync(target).filter((f) => f.endsWith(".vsix"))) {
        const file = path.resolve(target, name);
        const pkg = /^(.+?)-\d+\.\d+\.\d+/.exec(name)?.[1] ?? name;
        const mtime = fs.statSync(file).mtimeMs;
        if (!newest.has(pkg) || newest.get(pkg).mtime < mtime) {
            newest.set(pkg, { file, mtime });
        }
    }
    if (newest.size === 0) {
        throw new Error(`${target} contains no .vsix files.`);
    }
    return [...newest.values()].map((v) => v.file);
}

function fromDist() {
    const dist = path.join(ROOT, "dist");
    if (!fs.existsSync(dist)) {
        throw new Error("No VSIX given and dist/ does not exist: run `pnpm package`, or pass a VSIX, --pr or --ref.");
    }
    return vsixesIn(dist);
}

function vscodePlatform() {
    const arm = process.arch === "arm64";
    switch (process.platform) {
        case "win32":
            return arm ? "win32-arm64-archive" : "win32-x64-archive";
        case "darwin":
            return arm ? "darwin-arm64" : "darwin";
        default:
            return arm ? "linux-arm64" : "linux-x64";
    }
}

async function downloadVSCode(version) {
    const platform = vscodePlatform();
    const exe = await download({ version, platform, cachePath: CACHE_DIR });
    // @vscode/test-electron 1.x assumes the x64 folder name on Linux.
    return platform === "linux-arm64" ? exe.replace("VSCode-linux-x64", "VSCode-linux-arm64") : exe;
}

/** The environment for sandbox processes, without variables that a VS Code terminal sets for its own instance. */
function sandboxEnv(extra) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("VSCODE_") && key !== "ELECTRON_RUN_AS_NODE"));
    return { ...env, ...extra };
}

/** Finds the VS Code CLI script. Recent Windows builds keep their resources in a folder named after the commit. */
function cliScript(exe) {
    const dir = path.dirname(exe);
    const resourceDirs =
        process.platform === "darwin"
            ? [path.join(dir, "..", "Resources")]
            : [path.join(dir, "resources"), ...fs.readdirSync(dir).map((name) => path.join(dir, name, "resources"))];
    const cli = resourceDirs.map((resources) => path.join(resources, "app", "out", "cli.js")).find((file) => fs.existsSync(file));
    if (!cli) {
        throw new Error(`Could not find the VS Code CLI next to ${exe}.`);
    }
    return cli;
}

const isZoweExplorer = (vsix) => path.basename(vsix).startsWith("vscode-extension-for-zowe-");

function installExtensions(exe, vsixes) {
    fs.rmSync(EXTENSIONS_DIR, { recursive: true, force: true });
    // Install one VSIX at a time with Zowe Explorer first: extensions that depend on it would otherwise
    // install Zowe Explorer from the Marketplace over the build under test.
    const ordered = [...vsixes].sort((a, b) => isZoweExplorer(b) - isZoweExplorer(a));
    // Run the CLI script with the Electron binary directly, like the `code` launcher does,
    // so VSIX paths never go through a shell.
    const cli = cliScript(exe);
    for (const vsix of ordered) {
        const args = [cli, "--user-data-dir", USER_DATA_DIR, "--extensions-dir", EXTENSIONS_DIR, "--force", "--install-extension", vsix];
        const result = spawnSync(exe, args, { stdio: "inherit", env: sandboxEnv({ ELECTRON_RUN_AS_NODE: "1" }) });
        if (result.status !== 0) {
            throw new Error(`Installing ${path.basename(vsix)} failed.`);
        }
    }
}

function writeSettings() {
    const settingsFile = path.join(USER_DATA_DIR, "User", "settings.json");
    if (!fs.existsSync(settingsFile)) {
        fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
        fs.writeFileSync(settingsFile, JSON.stringify(SANDBOX_SETTINGS, null, 4) + "\n");
    }
}

function processStartTime(pid) {
    if (process.platform === "win32") {
        const command = `([DateTimeOffset](Get-Process -Id ${pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`;
        const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
            encoding: "utf8",
            windowsHide: true,
        });
        return result.status === 0 && result.stdout.trim() ? Number(result.stdout) : NaN;
    }
    const result = spawnSync("ps", ["-p", String(pid), "-o", "lstart="], {
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C" },
    });
    return result.status === 0 ? Date.parse(result.stdout.trim()) : NaN;
}

/** Fails if the sandbox is open: VS Code keeps its main process ID in code.lock while it runs. */
function assertSandboxClosed() {
    const lockFile = path.join(USER_DATA_DIR, "code.lock");
    let writtenAt;
    let pid;
    try {
        writtenAt = fs.statSync(lockFile).mtimeMs;
        pid = Number(fs.readFileSync(lockFile, "utf8"));
    } catch (err) {
        if (err.code === "ENOENT") {
            return;
        }
        throw err;
    }
    if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff) {
        return;
    }
    try {
        process.kill(pid, 0);
    } catch (err) {
        if (err.code === "ESRCH") {
            return; // Left behind by a crash.
        }
        throw err;
    }
    // VS Code writes the lock after starting; a process born later only reused its PID.
    const startedAt = processStartTime(pid);
    if (!Number.isFinite(startedAt)) {
        if (!fs.existsSync(lockFile)) {
            return; // VS Code closed while its lock was being checked.
        }
        throw new Error(`Could not verify whether the sandbox VS Code is still running (process ${pid}).`);
    }
    if (startedAt > writtenAt) {
        return;
    }
    throw new Error(`The sandbox VS Code is still running (process ${pid}): close its window and try again.`);
}

async function main() {
    const argv = process.argv.slice(2);
    // `pnpm sandbox -- --pr 1` forwards the `--` too.
    if (argv[0] === "--") {
        argv.shift();
    }
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            pr: { type: "string", multiple: true, default: [] },
            ref: { type: "string", multiple: true, default: [] },
            vscode: { type: "string", default: "stable" },
            reset: { type: "boolean", default: false },
            help: { type: "boolean", short: "h", default: false },
        },
    });
    if (values.help) {
        console.log(USAGE);
        return;
    }
    assertSandboxClosed();

    if (values.pr.length || values.ref.length) {
        console.warn(TRUST_WARNING);
    }

    // Resolve every VSIX before the VS Code download, so bad input fails fast.
    const vsixes = positionals.length + values.pr.length + values.ref.length === 0 ? fromDist() : positionals.flatMap(vsixesIn);
    for (const pr of values.pr) {
        vsixes.push(...(await fromPr(pr)));
    }
    for (const ref of values.ref) {
        vsixes.push(...(await fromRef(ref)));
    }

    const exe = await downloadVSCode(values.vscode);

    if (values.reset) {
        fs.rmSync(USER_DATA_DIR, { recursive: true, force: true });
        fs.rmSync(ZOWE_HOME, { recursive: true, force: true });
    }
    writeSettings();
    fs.mkdirSync(ZOWE_HOME, { recursive: true });

    console.log(`Installing:\n${vsixes.map((v) => `  ${path.relative(ROOT, v)}`).join("\n")}`);
    installExtensions(exe, vsixes);

    spawn(exe, ["--user-data-dir", USER_DATA_DIR, "--extensions-dir", EXTENSIONS_DIR, "--new-window"], {
        detached: true,
        stdio: "ignore",
        env: sandboxEnv({ ZOWE_CLI_HOME: ZOWE_HOME }),
    }).unref();
    console.log(`Launched VS Code ${values.vscode} with sandbox ${path.relative(ROOT, SANDBOX_DIR)}`);
}

main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
});
