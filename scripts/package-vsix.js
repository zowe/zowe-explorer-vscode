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
const childProcess = require("child_process");
const fs = require("fs");
const path = require("path");

const [packageName, ...vsceArgs] = process.argv.slice(2);
if (!packageName) {
    console.error("Usage: node package-vsix.js <vsix-name> [extra vsce args...]");
    process.exit(1);
}
const baseVersion = JSON.parse(fs.readFileSync("package.json", "utf-8")).version;
function git(args) {
    try {
        return childProcess.execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
        return undefined;
    }
}
function sanitize(text) {
    // remove anything that is not allowed in the semver prerelease identifier
    return text
        .replace(/[^0-9A-Za-z-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
}
function toIdentifier(text) {
    const id = sanitize(text);
    if (!id) {
        return "unknown";
    }
    // numeric identifiers cant have leading zeros so prefix any numeric value
    return /^\d+$/.test(id) ? `n${id}` : id;
}
function getBuildIdentifiers() {
    const sha = (process.env.HEAD_SHA || process.env.GITHUB_SHA || git("rev-parse HEAD") || "").slice(0, 7);
    // prefix with "g" so that semver accepts the hash
    const shaId = sanitize(sha) ? `g${sanitize(sha)}` : undefined;
    if (process.env.PR_NUMBER) {
        return [`pr-${sanitize(process.env.PR_NUMBER) || "unknown"}`, shaId];
    }
    if (process.env.CI) {
        const branch = process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || git("rev-parse --abbrev-ref HEAD");
        return [toIdentifier(branch ?? "unknown"), shaId];
    }
    const branch = git("rev-parse --abbrev-ref HEAD");
    return ["local", branch ? toIdentifier(branch) : undefined, shaId];
}
let version = baseVersion;
if (/-SNAPSHOT/i.test(baseVersion)) {
    version = [baseVersion, ...getBuildIdentifiers().filter(Boolean)].join(".");
}
const distDir = path.join("..", "..", "dist");
fs.mkdirSync(distDir, { recursive: true });
const targetPath = path.join(distDir, `${packageName}-${version}.vsix`);
const args = ["package", ...vsceArgs, "--out", JSON.stringify(targetPath)];
if (version !== baseVersion) {
    // override the version in the VSIX manifest only
    args.splice(1, 0, version, "--no-update-package-json", "--no-git-tag-version");
}
childProcess.execSync(`vsce ${args.join(" ")}`, { stdio: "inherit" });
console.log(`Published package to ${targetPath}.`);
