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
 * Trust invariant, team-config half, asserted against the REAL Imperative SDK:
 * configuration is only loaded from directories tracked by the trusting mechanism, and
 * sibling directories (e.g. secondary workspace folders) are never consulted at all —
 * Imperative's search walks UP from the single project directory, so a sibling is neither
 * loaded nor even recorded as a skipped candidate.
 */

// Deliberate: these tests assert the trust invariant against the REAL SDK reading REAL files
// in a private tmpdir fixture; mocking fs would turn them back into assertions about mocks.
// eslint-disable-next-line zowe-explorer/no-unmocked-core-modules
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as imperative from "@zowe/imperative";
import { ProfilesCache } from "../../../src/profiles/ProfilesCache";
import { FileManagement } from "../../../src";

vi.unmock("@zowe/imperative");

describe("trust invariant: team config loads only from trusted directories (real SDK)", () => {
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
        // The SDK honors CI and ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS as trust-everything
        // overrides; the invariant must be asserted with them cleared.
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
        // the sibling directory is NEVER part of the upward search: not loaded, not skipped
        expect(loadedPaths.some((p) => p.startsWith(siblingDir))).toBe(false);
        expect(Object.keys(config.untrustedConfigFiles).some((p) => p.startsWith(siblingDir))).toBe(false);
    });

    it("a trusted project config shadows ancestors entirely: nothing above the first hit is consulted", async () => {
        const cache = createCache([projectDir]); // ancestor NOT trusted
        const config = (await cache.getProfileInfo()).getTeamConfig();

        const loadedPaths = config.layers.filter((layer) => layer.exists).map((layer) => layer.path);
        expect(loadedPaths.some((p) => p.startsWith(projectDir))).toBe(true);
        // the search stops at the first found config, so the untrusted ancestor is never
        // visited: not loaded AND not even recorded as a skipped candidate
        expect(loadedPaths).not.toContain(ancestorConfig);
        expect(config.untrustedConfigFiles).toEqual({});
        // and the sibling is invisible to the search entirely
        expect(loadedPaths.some((p) => p.startsWith(siblingDir))).toBe(false);
    });

    it("skips (and records) untrusted ancestor config instead of loading it when the search reaches it", async () => {
        // no config in the project dir itself, so the upward search reaches the ancestor
        fs.rmSync(path.join(projectDir, "zowe.config.json"));
        const cache = createCache([projectDir]); // ancestor NOT trusted
        const config = (await cache.getProfileInfo()).getTeamConfig();

        const loadedPaths = config.layers.filter((layer) => layer.exists).map((layer) => layer.path);
        // the ancestor's config is skipped and recorded, never loaded
        expect(loadedPaths).not.toContain(ancestorConfig);
        expect(Object.keys(config.untrustedConfigFiles)).toContain(ancestorConfig);
        // and the sibling is still invisible to the search entirely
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
