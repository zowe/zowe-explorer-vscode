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

/**
 * Trust invariants: these tests are the executable form of the argument that directories
 * which do NOT go through the trust prompt cannot influence Zowe Explorer's configuration.
 *
 * The argument has two halves:
 *
 * 1. VS Code settings. In a multi-root workspace, a folder's .vscode/settings.json can only
 *    influence (a) settings contributed with "resource" scope, and then (b) only for reads
 *    that pass a resource inside that folder. Half (a) is pinned by the scope-manifest test:
 *    every zowe.* setting must be window/application scoped unless explicitly allowlisted.
 *    Half (b) is pinned by a source scan asserting that no call site in either package ever
 *    passes a resource to getConfiguration. (In a single-folder window, folder settings do
 *    apply at window level — but that folder IS the effective project directory, which is
 *    always a trust subject.)
 *
 * 2. Team configuration. Imperative searches upward from ONE directory, the effective
 *    project directory (ZoweVsCodeExtension.workspaceRoot). Sibling workspace folders are
 *    never on that search path, and every directory that is on it must be on the SDK's
 *    trusted list or it is skipped (asserted against the real SDK in
 *    ProfilesCache.trust.unit.test.ts in the zowe-explorer-api package).
 */

import * as path from "path";
import * as pkg from "../../../package.json";

/** Settings that may take per-folder values; additions require a deliberate trust review. */
const RESOURCE_SCOPED_ALLOWLIST = [
    "zowe.ds.default.binary",
    "zowe.ds.default.c",
    "zowe.ds.default.classic",
    "zowe.ds.default.extended",
    "zowe.ds.default.pds",
    "zowe.ds.default.ps",
];

describe("trust invariants: unprompted directories cannot influence configuration", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("every contributed zowe setting is window/application scoped unless allowlisted", () => {
        const contributes = (pkg as any).contributes;
        const configBlocks = Array.isArray(contributes.configuration) ? contributes.configuration : [contributes.configuration];
        const violations: string[] = [];
        for (const block of configBlocks) {
            for (const [key, prop] of Object.entries<Record<string, unknown>>(block.properties ?? {})) {
                const scope = (prop.scope as string) ?? "window";
                if (RESOURCE_SCOPED_ALLOWLIST.includes(key)) {
                    continue;
                }
                // machine-overridable takes WORKSPACE-level values (from the workspace file
                // or the single project folder - both trust subjects) but never folder-level
                // values in multi-root, so it cannot be influenced by unprompted directories.
                if (scope !== "window" && scope !== "application" && scope !== "machine" && scope !== "machine-overridable") {
                    violations.push(`${key} (scope: ${scope})`);
                }
            }
        }
        // A folder's .vscode/settings.json can only influence resource-scoped settings in a
        // multi-root window. Anything listed here can take values from folders that never
        // went through the trust prompt — adding to the allowlist must be a deliberate,
        // reviewed decision.
        expect(violations).toEqual([]);
    });

    it("the extension must not declare untrustedWorkspaces support: VS Code Restricted Mode backstops non-file roots", () => {
        // A virtual (non-file-scheme) single-folder workspace produces no Zowe trust subjects
        // (the effective project directory is file-scheme only), yet VS Code can apply such a
        // folder's window-scoped settings. The backstop is VS Code itself: an extension that
        // does not declare `capabilities.untrustedWorkspaces` support is disabled in
        // Restricted Mode. That implicit dependency is pinned here: declaring support would
        // reopen the virtual-root settings vector and must be a deliberate, reviewed decision.
        expect((pkg as any).capabilities?.untrustedWorkspaces?.supported).not.toBe(true);
    });

    it("no source ever passes a resource to getConfiguration, so folder values never apply", async () => {
        // A source scan rather than a call-capture test: capturing SettingsConfig's own reads
        // could never fail for a NEW call site that passes a resource. The real fs module is
        // used deliberately (the mocked one cannot see the source tree).
        const realFs = await vi.importActual<typeof import("fs")>("fs");
        const packageRoot = path.resolve(__dirname, "..", "..", "..");
        const sourceRoots = [path.join(packageRoot, "src"), path.resolve(packageRoot, "..", "zowe-explorer-api", "src")];

        const collectSourceFiles = (dir: string): string[] =>
            realFs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
                const fullPath = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    return collectSourceFiles(fullPath);
                }
                return entry.isFile() && entry.name.endsWith(".ts") ? [fullPath] : [];
            });

        /** True when a getConfiguration(...) call passes more than one argument (a comma at
         * paren depth 1 of the call), scanning past nested parentheses and string contents. */
        const callPassesResource = (content: string, callStart: number): boolean => {
            let depth = 0;
            let quote: string | undefined;
            for (let i = callStart; i < content.length; i++) {
                const char = content[i];
                if (quote != null) {
                    if (char === "\\") {
                        i++;
                    } else if (char === quote) {
                        quote = undefined;
                    }
                    continue;
                }
                if (char === '"' || char === "'" || char === "`") {
                    quote = char;
                } else if (char === "(" || char === "[" || char === "{") {
                    depth++;
                } else if (char === ")" || char === "]" || char === "}") {
                    depth--;
                    if (depth === 0) {
                        return false;
                    }
                } else if (char === "," && depth === 1) {
                    return true;
                }
            }
            return false;
        };

        const violations: string[] = [];
        for (const root of sourceRoots) {
            for (const file of collectSourceFiles(root)) {
                const content = realFs.readFileSync(file, "utf-8");
                const pattern = /\bgetConfiguration\s*\(/g;
                for (let match = pattern.exec(content); match != null; match = pattern.exec(content)) {
                    if (callPassesResource(content, match.index + match[0].length - 1)) {
                        const line = content.slice(0, match.index).split("\n").length;
                        violations.push(`${path.relative(packageRoot, file)}:${line}`);
                    }
                }
            }
        }
        // A second argument to workspace.getConfiguration is a resource scope: it makes the
        // read resolve folder-level values, which could come from a folder that never went
        // through the trust prompt. Every Zowe Explorer read must stay resource-less.
        expect(violations).toEqual([]);
    });
});
