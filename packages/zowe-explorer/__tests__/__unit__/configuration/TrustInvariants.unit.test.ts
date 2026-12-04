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
 *    Half (b) is pinned by asserting the allowlisted settings' reader never passes a
 *    resource. (In a single-folder window, folder settings do apply at window level — but
 *    that folder IS the effective project directory, which is always a trust subject.)
 *
 * 2. Team configuration. Imperative searches upward from ONE directory, the effective
 *    project directory (ZoweVsCodeExtension.workspaceRoot). Sibling workspace folders are
 *    never on that search path, and every directory that is on it must be on the SDK's
 *    trusted list or it is skipped (asserted against the real SDK in
 *    ProfilesCache.trust.unit.test.ts in the zowe-explorer-api package).
 */

import * as vscode from "vscode";
import * as pkg from "../../../package.json";
import { SettingsConfig } from "../../../src/configuration/SettingsConfig";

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

    it("the resource-scoped settings are read without a resource, so folder values never apply", () => {
        const captured: unknown[][] = [];
        vi.spyOn(vscode.workspace, "getConfiguration").mockImplementation((...args: unknown[]) => {
            captured.push(args);
            return { get: () => undefined } as any;
        });

        for (const key of RESOURCE_SCOPED_ALLOWLIST) {
            SettingsConfig.getDirectValue(key);
        }

        for (const args of captured) {
            // a second argument would be a resource scope, which resolves folder-level values
            expect(args.length).toBeLessThanOrEqual(1);
        }
        expect(captured.length).toBe(RESOURCE_SCOPED_ALLOWLIST.length);
    });
});
