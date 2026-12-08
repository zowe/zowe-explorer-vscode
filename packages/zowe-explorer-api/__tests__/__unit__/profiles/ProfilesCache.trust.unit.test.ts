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
 * Checks, against the real Imperative SDK, that team configuration is only loaded from
 * trusted directories. Sibling directories (e.g. secondary workspace folders) are never
 * read: Imperative searches upward from the project directory only, so a sibling is
 * neither loaded nor recorded as skipped. See TrustInvariants.unit.test.ts in the
 * zowe-explorer package for the settings side.
 */

// These tests use the real SDK reading real files in a private temporary folder on purpose.
// Mocking fs would only test the mocks.
// eslint-disable-next-line zowe-explorer/no-unmocked-core-modules
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as imperative from "@zowe/imperative";
import { ProfilesCache } from "../../../src/profiles/ProfilesCache";
import { FileManagement } from "../../../src";

vi.unmock("@zowe/imperative");

describe("team config loads only from trusted directories (real SDK)", () => {
    let root: string;
    let projectDir: string;
    let ancestorConfig: string;
    let siblingDir: string;
    let zoweHome: string;
    const savedEnv: Record<string, string | undefined> = {};

    const writeConfig = (dir: string, host: string): string => {
        const file = path.join(dir, "zowe.config.json");
        fs.writeFileSync(
            file,
            JSON.stringify({
                $schema: "./zowe.schema.json",
                profiles: { lpar: { type: "zosmf", properties: { host, port: 443 } } },
                defaults: { zosmf: "lpar" },
            })
        );
        return file;
    };

    beforeAll(() => {
        // CI and ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS make the SDK trust every directory,
        // so clear them for these tests.
        for (const key of ["CI", "ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS", "ZOWE_CLI_HOME"]) {
            savedEnv[key] = process.env[key];
            delete process.env[key];
        }
        root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "zowe-trust-invariant-"));
        projectDir = path.join(root, "ancestor", "project");
        siblingDir = path.join(root, "ancestor", "sibling");
        zoweHome = path.join(root, "zowe-home");
        fs.mkdirSync(projectDir, { recursive: true });
        fs.mkdirSync(siblingDir, { recursive: true });
        fs.mkdirSync(path.join(zoweHome, "settings"), { recursive: true });
        process.env.ZOWE_CLI_HOME = zoweHome;
    });

    beforeEach(() => {
        writeConfig(projectDir, "project.example.com");
        ancestorConfig = writeConfig(path.join(root, "ancestor"), "ancestor.example.com");
        writeConfig(siblingDir, "sibling.example.com");
    });

    afterAll(() => {
        for (const [key, value] of Object.entries(savedEnv)) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
        fs.rmSync(root, { recursive: true, force: true });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function createCache(trustedDirs: string[]): ProfilesCache {
        fs.writeFileSync(path.join(zoweHome, "settings", "imperative.json"), JSON.stringify({ trustedProjectDirs: trustedDirs }));
        vi.spyOn(FileManagement, "getZoweDir").mockReturnValue(zoweHome);
        vi.spyOn(imperative.ProfileCredentials.prototype, "isSecured", "get").mockReturnValue(false);
        return new ProfilesCache(imperative.Logger.getAppLogger(), projectDir);
    }

    it("loads project and ancestor config only when their directories are on the trusted list", async () => {
        const cache = createCache([projectDir, path.join(root, "ancestor")]);
        const config = (await cache.getProfileInfo()).getTeamConfig();

        const loadedPaths = config.layers.filter((layer) => layer.exists).map((layer) => layer.path);
        expect(loadedPaths.some((p) => p.startsWith(projectDir))).toBe(true);
        expect(config.untrustedConfigFiles).toEqual({});
        // The sibling directory is never on the upward search: not loaded, not skipped
        expect(loadedPaths.some((p) => p.startsWith(siblingDir))).toBe(false);
        expect(Object.keys(config.untrustedConfigFiles).some((p) => p.startsWith(siblingDir))).toBe(false);
    });

    it("stops at a trusted project config and never looks at parent directories", async () => {
        const cache = createCache([projectDir]); // ancestor NOT trusted
        const config = (await cache.getProfileInfo()).getTeamConfig();

        const loadedPaths = config.layers.filter((layer) => layer.exists).map((layer) => layer.path);
        expect(loadedPaths.some((p) => p.startsWith(projectDir))).toBe(true);
        // The search stops at the first config it finds, so the untrusted ancestor is
        // neither loaded nor recorded as skipped
        expect(loadedPaths).not.toContain(ancestorConfig);
        expect(config.untrustedConfigFiles).toEqual({});
        // The sibling is never searched
        expect(loadedPaths.some((p) => p.startsWith(siblingDir))).toBe(false);
    });

    it("skips and records untrusted ancestor config when the search reaches it", async () => {
        // No config in the project directory, so the upward search reaches the ancestor
        fs.rmSync(path.join(projectDir, "zowe.config.json"));
        const cache = createCache([projectDir]); // ancestor NOT trusted
        const config = (await cache.getProfileInfo()).getTeamConfig();

        const loadedPaths = config.layers.filter((layer) => layer.exists).map((layer) => layer.path);
        // The ancestor's config is skipped and recorded, never loaded
        expect(loadedPaths).not.toContain(ancestorConfig);
        expect(Object.keys(config.untrustedConfigFiles)).toContain(ancestorConfig);
        // The sibling is still never searched
        expect(loadedPaths.some((p) => p.startsWith(siblingDir))).toBe(false);
        expect(Object.keys(config.untrustedConfigFiles).some((p) => p.startsWith(siblingDir))).toBe(false);
    });

    it("loads nothing project-scoped when the project directory itself is untrusted", async () => {
        const cache = createCache([]);
        const config = (await cache.getProfileInfo()).getTeamConfig();

        const loadedPaths = config.layers.filter((layer) => layer.exists).map((layer) => layer.path);
        expect(loadedPaths.some((p) => p.startsWith(projectDir) || p.startsWith(path.join(root, "ancestor")))).toBe(false);
        expect(Object.keys(config.untrustedConfigFiles).length).toBeGreaterThan(0);
    });
});
