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
 * These tests check that folders the user was never asked to trust cannot change Zowe
 * Explorer's configuration. There are two ways a folder could do that:
 *
 * 1. VS Code settings. In a multi-root workspace, a folder's .vscode/settings.json only
 *    applies to (a) settings with "resource" scope, and (b) only when the code reading the
 *    setting passes a resource inside that folder. The scope test below checks (a): every
 *    zowe.* setting is window or application scoped unless it is on the allowlist. The
 *    source scan below checks (b): no code in either package passes a resource to
 *    getConfiguration. (In a single-folder window, the folder's settings do apply, but that
 *    folder is the project folder, which the user is always asked about.)
 *
 * 2. Team configuration. Imperative searches upward from one folder only, the project
 *    folder (ZoweVsCodeExtension.workspaceRoot). Other workspace folders are never on that
 *    path, and any folder on it is skipped unless it is on the SDK's trusted list. That part
 *    is tested against the real SDK in ProfilesCache.trust.unit.test.ts in the
 *    zowe-explorer-api package.
 */

import * as path from "path";
import * as pkg from "../../../package.json";

/** Settings that may take per-folder values. Add to this list only after a deliberate review. */
const RESOURCE_SCOPED_ALLOWLIST = [
    "zowe.ds.default.binary",
    "zowe.ds.default.c",
    "zowe.ds.default.classic",
    "zowe.ds.default.extended",
    "zowe.ds.default.pds",
    "zowe.ds.default.ps",
];

describe("folders the user wasn't asked to trust cannot change configuration", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("only application settings can opt out of folder trust", () => {
        expect(pkg.contributes.configuration.properties["zowe.security.allowUntrustedDirectories"]).toMatchObject({
            type: "boolean",
            default: false,
            scope: "application",
        });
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
                // machine-overridable takes workspace-level values (from the workspace file or
                // the single project folder, which both need trust) but never folder-level
                // values in multi-root, so other folders can't change it.
                if (scope !== "window" && scope !== "application" && scope !== "machine" && scope !== "machine-overridable") {
                    violations.push(`${key} (scope: ${scope})`);
                }
            }
        }
        // In a multi-root window, a folder's .vscode/settings.json only applies to
        // resource-scoped settings. Those settings can take values from folders the user was
        // never asked about, so each one must be on the allowlist on purpose.
        expect(violations).toEqual([]);
    });

    it("doesn't declare support for untrusted workspaces, so VS Code Restricted Mode covers virtual folders", () => {
        // Zowe Explorer never asks about a virtual (non-file) folder, because only a local
        // folder can be the project folder. VS Code still applies such a folder's settings in
        // a single-folder window. What protects the user is VS Code itself: an extension that
        // doesn't declare `capabilities.untrustedWorkspaces` support is disabled in Restricted
        // Mode. Declaring support would let those settings through, so it needs a deliberate
        // review. "limited" also runs the extension in Restricted Mode, so only leaving it out
        // or false is safe.
        expect([undefined, false]).toContain((pkg as any).capabilities?.untrustedWorkspaces?.supported);
    });

    it("no source ever passes a resource to getConfiguration, so folder values never apply", async () => {
        // This scans the source instead of recording calls, because recording SettingsConfig's
        // reads would never catch a new call site that passes a resource. It uses the real fs
        // module because the mocked one can't see the source tree.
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

        // Parse each file and look at the actual call expressions, so comments, strings, nesting
        // and trailing commas need no special handling.
        const ts = await vi.importActual<typeof import("typescript")>("typescript");
        const findResourceReads = (fileName: string, content: string): number[] => {
            const sourceFile = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
            const lines: number[] = [];
            const visit = (node: import("typescript").Node): void => {
                if (ts.isCallExpression(node)) {
                    const callee = node.expression;
                    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : undefined;
                    if (name === "getConfiguration" && node.arguments.length > 1) {
                        lines.push(sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1);
                    }
                }
                ts.forEachChild(node, visit);
            };
            visit(sourceFile);
            return lines;
        };

        // The checker itself must catch every form of a resource read, and nothing else.
        const sample = [
            'vscode.workspace.getConfiguration("zowe", uri);',
            'workspace?.getConfiguration("zowe", folder.uri,);',
            "getConfiguration(section(), resourceFor(a, b));",
            'vscode.workspace.getConfiguration(join("zowe", "ds"));',
            '// vscode.workspace.getConfiguration("zowe", uri);',
            'const text = "getConfiguration(a, b)";',
        ].join("\n");
        expect(findResourceReads("sample.ts", sample)).toEqual([1, 2, 3]);

        const violations: string[] = [];
        for (const root of sourceRoots) {
            for (const file of collectSourceFiles(root)) {
                for (const line of findResourceReads(file, realFs.readFileSync(file, "utf-8"))) {
                    violations.push(`${path.relative(packageRoot, file)}:${line}`);
                }
            }
        }
        // A second argument to workspace.getConfiguration is a resource. It makes the read
        // use folder-level values, which could come from a folder the user was never asked
        // about. No Zowe Explorer read may pass one.
        expect(violations).toEqual([]);
    });
});
