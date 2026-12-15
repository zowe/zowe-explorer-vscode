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

import { Gui, imperative, ZoweExplorerApiType, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { SessionContext, ZSshClient, ZSshUtils } from "@zowe/zowex-for-zowe-sdk";
import { SshClientCache } from "../src/SshClientCache";
import { deployWithProgress } from "../src/ServerDeployment";
import { ConfigUtils } from "../src/ConfigUtils";
import { SshErrorHandler } from "../src/SshErrorHandler";
import type { HostVerifier } from "ssh2";
import { SshKnownHosts, SshSession } from "@zowe/zos-uss-for-zowe-sdk";

vi.mock("@zowe/zowe-explorer-api", () => {
    class MockDeferredPromise {
        public promise: Promise<unknown>;
        public resolve!: (value?: unknown) => void;
        public reject!: (reason?: unknown) => void;
        public constructor() {
            this.promise = new Promise((resolve, reject) => {
                this.resolve = resolve;
                this.reject = reject;
            });
        }
    }
    return {
        Gui: {
            withProgress: vi.fn(async (_opts: unknown, task: (progress: unknown) => Promise<unknown>) => task({ report: vi.fn() })),
            showMessage: vi.fn(),
            showQuickPick: vi.fn(),
            setStatusBarMessage: vi.fn(() => ({ dispose: vi.fn() })),
        },
        ZoweExplorerApiType: {
            All: "all",
            Mvs: "mvs",
            Uss: "uss",
            Jobs: "jobs",
            Command: "command",
        },
        ZoweVsCodeExtension: {
            getZoweExplorerApi: () => ({
                getExplorerExtenderApi: () => ({
                    getProfilesCache: () => ({
                        getLoadedProfConfig: vi.fn(),
                    }),
                }),
            }),
        },
        imperative: {
            Logger: {
                getAppLogger: () => ({
                    debug: vi.fn(),
                    error: vi.fn(),
                    info: vi.fn(),
                    warn: vi.fn(),
                }),
            },

            ImperativeError: class extends Error {
                public errorCode: string;
                public constructor(msg: string) {
                    super(msg);
                    this.errorCode = "ENOTFOUND";
                }
            },
            DeferredPromise: MockDeferredPromise,
        },
        ErrorCorrelator: {
            getInstance: () => ({
                displayError: vi.fn().mockResolvedValue({ userResponse: "Hello tests" }),
            }),
        },
    };
});

vi.mock("@zowe/zowex-for-zowe-sdk", () => {
    return {
        SessionContext: class {
            public constructor(public readonly session: SshSession) { }
            public get ISshSession() {
                return this.session.ISshSession;
            }
            public getSsh = vi.fn();
            public [Symbol.dispose](): void { }
        },
        ZSshClient: {
            create: vi.fn(),
        },
        ZSshUtils: {
            buildSession: vi.fn(),
            detectServerOnPath: vi.fn(),
            checkIfOutdated: vi.fn(),
            lacksWriteAccess: vi.fn(),
        },
    };
});

vi.mock("../src/ConfigUtils", () => ({
    ConfigUtils: {
        getServerPath: () => "/mock/server/path",
    },
}));

vi.mock("../src/ServerDeployment", () => ({
    deployWithProgress: vi.fn(),
}));

vi.mock("vscode", () => ({
    l10n: {
        t: vi.fn().mockImplementation((msg, ..._args) => {
            return msg;
        }),
    },
    Disposable: class { },
    CancellationError: class extends Error { },
    ConfigurationTarget: { Global: 1 },
    ProgressLocation: { Notification: 15 },
    window: {
        showErrorMessage: vi.fn(),
    },
    workspace: {
        getConfiguration: vi.fn(),
    },
}));
const mockVSCodeConfig = {
    "zowex.keepAliveInterval": 30,
    "zowex.workerCount": 2,
    "settings.requestTimeout": 60000, // in milliseconds as per old implementation
    "zowex.responseTimeout": 60,
    "zowex.experimentalNativeSsh": false,
};
describe("SshClientCache", () => {
    let cache: SshClientCache;
    let mockGetLoadedProfConfig: ReturnType<typeof vi.fn>;
    let mockGetProfilesCache: any;

    const mockProfile: imperative.IProfileLoaded = {
        name: "testProfile",
        type: "ssh",
        profile: {},
    } as any;

    const clientId = "testProfile_ssh";

    beforeEach(() => {
        const mockCollectedRequests = new Set([{ id: "mock-inflight-request-1" }]);
        // Reset the singleton instance for clean tests
        (SshClientCache as any).mInstance = undefined;

        // Create mock ProfilesCache
        mockGetProfilesCache = {
            getLoadedProfConfig: vi.fn(),
            getProfileInfo: vi.fn(),
            getCoreProfileTypes: vi.fn().mockReturnValue([]),
            getConfigArray: vi.fn().mockReturnValue([]),
        };

        // Initialize cache with mock ProfilesCache
        cache = SshClientCache.initialize(mockGetProfilesCache);

        // Default mocks
        vi.mocked(vscode.l10n.t).mockImplementation((message) => (typeof message === "string" ? message : message.message));
        vi.mocked(Gui.showMessage).mockResolvedValue("Connect");
        vi.mocked(deployWithProgress).mockResolvedValue(true);
        vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
            update: vi.fn().mockResolvedValue(undefined),
            get: vi.fn().mockImplementation((key, defaultVal) => {
                const config: any = mockVSCodeConfig;
                return config[key] === undefined ? defaultVal : config[key];
            }),
        } as any);
        vi.mocked(vscode.window.showErrorMessage).mockResolvedValue(undefined);
        vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValue(false);
        vi.mocked(ZSshClient.create).mockResolvedValue({
            dispose: vi.fn(),
            collectAllRequests: vi.fn().mockReturnValue(mockCollectedRequests),
        } as any);
        mockGetLoadedProfConfig = mockGetProfilesCache.getLoadedProfConfig;
        mockGetLoadedProfConfig.mockResolvedValue(mockProfile); // Resolve with valid profile by default
    });

    describe("connect()", () => {
        const picker: { showQuickPick(items: string[], options?: vscode.QuickPickOptions): Thenable<string | undefined> } = Gui;

        beforeEach(async () => {
            const sdk = await vi.importActual<typeof import("@zowe/zowex-for-zowe-sdk")>("@zowe/zowex-for-zowe-sdk");
            vi.mocked(ZSshUtils.buildSession).mockImplementation(sdk.ZSshUtils.buildSession);
        });

        it.each([false, true])("attaches host key validation before starting the client with native SSH set to %s", async (useNativeSsh) => {
            vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
                get: vi.fn((key, fallback) => (key === "zowex.experimentalNativeSsh" ? useNativeSsh : fallback)),
            } as unknown as vscode.WorkspaceConfiguration);
            await cache.connect(mockProfile);
            const session = vi.mocked(ZSshUtils.buildSession).mock.results[0].value as SshSession;
            expect(session.hostKeyVerifier).toBeTypeOf("function");
            expect(ZSshClient.create).toHaveBeenCalledWith(session, expect.objectContaining({ useNativeSsh }));
        });

        it("saves an accepted key against the loaded profile", async () => {
            const profile = { ...mockProfile, profile: { host: "host" } };
            const updateProperty = vi.fn().mockResolvedValue(undefined);
            mockGetProfilesCache.getProfileInfo = vi.fn().mockResolvedValue({
                getTeamConfig: () => ({ properties: { autoStore: true } }),
                updateProperty,
            });
            vi.mocked(picker.showQuickPick).mockResolvedValue("Trust and continue");
            const session = cache.createSession(profile);
            expect(await session.hostKeyVerifier!({ key: "accepted-key", fingerprint: "SHA256:fingerprint", changed: false })).toBe(true);
            expect(profile.profile).toEqual({ host: "host", hostKey: "accepted-key" });
            expect(updateProperty).toHaveBeenCalledWith({
                profileName: "testProfile",
                profileType: "ssh",
                property: "hostKey",
                value: "accepted-key",
                setSecure: false,
            });
        });

        it("does not pin a key if the connection ends while the trust prompt is open", async () => {
            const sdk = await vi.importActual<typeof import("@zowe/zowex-for-zowe-sdk")>("@zowe/zowex-for-zowe-sdk");
            vi.spyOn(SshKnownHosts, "getHostKeyAlgorithms").mockReturnValue([]);
            vi.spyOn(SshKnownHosts, "verify").mockReturnValue({ status: "unknown" });
            const prompt = new imperative.DeferredPromise<string>();
            vi.mocked(picker.showQuickPick).mockReturnValue(prompt.promise);
            const profile = { ...mockProfile, profile: { host: "host" } };
            const session = cache.createSession(profile);
            const lifetime = new AbortController();
            const config = sdk.ZSshUtils.buildSshConfig(session, undefined, lifetime.signal);
            const verified = new Promise<boolean>((resolve) => (config.hostVerifier as HostVerifier)(Buffer.from("host key"), resolve));
            expect(Gui.showQuickPick).toHaveBeenCalledOnce();

            lifetime.abort();
            prompt.resolve("Trust and continue");

            await expect(verified).resolves.toBe(false);
            expect(session.ISshSession.hostKey).toBeUndefined();
            expect(profile.profile).not.toHaveProperty("hostKey");
            expect(mockGetProfilesCache.getProfileInfo).not.toHaveBeenCalled();
        });

        it("should harvest in-flight requests and pass them to the new client when retryRequests is true", async () => {
            const reqSet = new Set(["req1", "req2"]);
            const existingClientMock = {
                dispose: vi.fn(),
                collectAllRequests: vi.fn().mockReturnValue(reqSet),
            };
            (cache as any).mClientSessionMap.set(clientId, {
                client: existingClientMock,
                profile: mockProfile,
                status: 0,
                startTime: Date.now(),
                responseTimeoutMillis: 60000,
            });

            vi.mocked(ZSshClient.create).mockClear();

            await cache.connect(mockProfile, { restart: true, retryRequests: true });

            expect(existingClientMock.collectAllRequests).toHaveBeenCalledWith(true);

            expect(ZSshClient.create).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    keepAliveInterval: 30,
                })
            );
        });

        it("should pass an empty set of requests to the new client if retryRequests is false", async () => {
            const existingClientMock = {
                dispose: vi.fn(),
                collectAllRequests: vi.fn(),
            };
            (cache as any).mClientSessionMap.set(clientId, { client: existingClientMock });
            vi.mocked(ZSshClient.create).mockClear();

            await cache.connect(mockProfile, { restart: true, retryRequests: false });

            // Should NOT have harvested requests
            expect(existingClientMock.collectAllRequests).not.toHaveBeenCalled();

            // Should have passed an empty Set to the new client
            expect(ZSshClient.create).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    requests: new Set(),
                })
            );
        });

        it("should not throw when restarting with retryRequests and no session is cached", async () => {
            await expect(cache.connect(mockProfile, { restart: true, retryRequests: true })).resolves.toBeDefined();
        });

        it("should release the profile lock via the AsyncMutex onDispose callback after connecting", async () => {
            const deleteSpy = vi.spyOn((cache as any).mMutexMap, "delete");

            await cache.connect(mockProfile);

            // The `using` lock's [Symbol.dispose] runs onDispose, which removes the mutex from the map.
            expect(deleteSpy).toHaveBeenCalledWith(clientId);
            expect((cache as any).mMutexMap.has(clientId)).toBe(false);
        });

        it("should create a new client session if one does not exist", async () => {
            const client = await cache.connect(mockProfile);

            expect(client).toBeDefined();
            expect(ZSshClient.create).toHaveBeenCalled();
            expect(ZSshUtils.buildSession).toHaveBeenCalledWith(mockProfile.profile, expect.objectContaining({ confirm: expect.any(Function) }));

            // Verify it was added to the map
            const map = (cache as any).mClientSessionMap;
            expect(map.has(clientId)).toBe(true);
        });

        it("should show a status bar spinner while connecting a new session and always dispose it", async () => {
            const disposeSpy = vi.fn();
            vi.mocked(Gui.setStatusBarMessage).mockReturnValue({ dispose: disposeSpy } as any);

            await cache.connect(mockProfile);

            expect(disposeSpy).toHaveBeenCalled();
        });

        it("should dispose the status bar spinner even when connect throws an error", async () => {
            const disposeSpy = vi.fn();
            vi.mocked(Gui.setStatusBarMessage).mockReturnValue({ dispose: disposeSpy } as any);
            vi.mocked(ZSshClient.create).mockRejectedValueOnce(new Error("connection failed"));

            await expect(cache.connect(mockProfile)).rejects.toThrow("connection failed");

            expect(disposeSpy).toHaveBeenCalled();
        });

        it("should not show a status bar spinner when reusing a cached session", async () => {
            // First connect — populates the cache
            await cache.connect(mockProfile);
            vi.mocked(Gui.setStatusBarMessage).mockClear();

            // Second connect — cache hit, no new session built
            await cache.connect(mockProfile);

            expect(Gui.setStatusBarMessage).not.toHaveBeenCalled();
        });

        it("should restart the client if restart flag is true", async () => {
            const endSpy = vi.spyOn(cache, "end");

            // First connection
            await cache.connect(mockProfile);
            // Second connection with restart=true
            await cache.connect(mockProfile, { restart: true, retryRequests: false });

            expect(endSpy).toHaveBeenCalledWith(clientId, { restart: true, retryRequests: false });
            expect(ZSshClient.create).toHaveBeenCalledTimes(2);
        });

        it("should deploy a new server if the current one is missing (ENOTFOUND)", async () => {
            // Force ZSshClient.create to throw ENOTFOUND on the first try
            vi.mocked(ZSshClient.create)
                .mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }))
                .mockResolvedValueOnce({ dispose: vi.fn() } as any);
            cache.detectServerOnPath = vi.fn().mockResolvedValue(undefined);
            await cache.connect(mockProfile);

            expect(deployWithProgress).toHaveBeenCalledWith(expect.anything(), "/mock/server/path", mockProfile.name);
            expect(ZSshClient.create).toHaveBeenCalledTimes(2);
        });

        it("should connect to an installed current server and reuse it without deployment confirmation", async () => {
            const first = await cache.connect(mockProfile);
            expect(await cache.connect(mockProfile)).toBe(first);
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
            expect(Gui.showMessage).not.toHaveBeenCalled();
            expect(deployWithProgress).not.toHaveBeenCalled();
        });

        it("should not prompt when a current server is discovered on PATH", async () => {
            vi.mocked(ZSshClient.create).mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }));
            vi.spyOn(cache, "detectServerOnPath").mockResolvedValue("/existing/server");

            await cache.connect(mockProfile);

            expect(ZSshClient.create).toHaveBeenCalledTimes(2);
            expect(Gui.showMessage).not.toHaveBeenCalled();
            expect(deployWithProgress).not.toHaveBeenCalled();
        });

        it.each(["missing", "outdated"])("should confirm before deploying a %s server", async (state) => {
            if (state === "missing") {
                vi.mocked(ZSshClient.create).mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }));
                vi.spyOn(cache, "detectServerOnPath").mockResolvedValue(undefined);
            } else {
                vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            }
            vi.mocked(Gui.showMessage).mockImplementationOnce(() => {
                expect(deployWithProgress).not.toHaveBeenCalled();
                return Promise.resolve("Connect");
            });

            await cache.connect(mockProfile);

            expect(Gui.showMessage).toHaveBeenCalledTimes(1);
            expect(deployWithProgress).toHaveBeenCalledTimes(1);
            expect(vscode.workspace.getConfiguration("zowe").update).not.toHaveBeenCalled();
        });

        it.each([
            ["missing", "Cancel"],
            ["missing", undefined],
            ["outdated", "Cancel"],
            ["outdated", undefined],
        ])("should stop connecting to a %s server when confirmation returns %s", async (state, selection) => {
            const client = { dispose: vi.fn() } as unknown as ZSshClient;
            vi.mocked(ZSshClient.create).mockResolvedValue(client);
            const statusDispose = vi.fn();
            vi.mocked(Gui.setStatusBarMessage).mockReturnValue({ dispose: statusDispose });
            if (state === "missing") {
                vi.mocked(ZSshClient.create).mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }));
                vi.spyOn(cache, "detectServerOnPath").mockResolvedValue(undefined);
            } else {
                vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            }
            vi.mocked(Gui.showMessage).mockResolvedValueOnce(selection);

            await expect(cache.connect(mockProfile)).rejects.toBeInstanceOf(vscode.CancellationError);

            expect(deployWithProgress).not.toHaveBeenCalled();
            expect(statusDispose).toHaveBeenCalled();
            if (state === "outdated") {
                expect(client.dispose).toHaveBeenCalled();
            }
            // Cancellation must release the lock and leave no cached client.
            vi.mocked(ZSshClient.create).mockClear();
            await cache.connect(mockProfile);
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
        });

        it("should deploy without prompting when confirmation is disabled", async () => {
            const config = vscode.workspace.getConfiguration("zowe");
            vi.spyOn(config, "get").mockImplementation((key, defaultValue) => (key === "confirmSshServerDeploy" ? false : defaultValue));
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);

            await cache.connect(mockProfile);

            expect(Gui.showMessage).not.toHaveBeenCalled();
            expect(deployWithProgress).toHaveBeenCalledTimes(1);
        });

        it("should save the don't-ask-again choice before deployment", async () => {
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            vi.mocked(Gui.showMessage).mockResolvedValueOnce("Connect, don't ask me again");

            await cache.connect(mockProfile);

            expect(vscode.workspace.getConfiguration("zowe").update).toHaveBeenCalledWith(
                "confirmSshServerDeploy",
                false,
                vscode.ConfigurationTarget.Global
            );
            expect(deployWithProgress).toHaveBeenCalledTimes(1);
        });

        it("should stop connecting when deployment is declined inside the installer", async () => {
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            vi.mocked(deployWithProgress).mockResolvedValueOnce(false);

            await expect(cache.connect(mockProfile)).rejects.toBeInstanceOf(vscode.CancellationError);
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
        });

        it("shares one utility connection scope across detection, permission check, and deployment", async () => {
            vi.mocked(ZSshClient.create)
                .mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }))
                .mockResolvedValueOnce({ dispose: vi.fn() } as any);
            const detectSpy = vi.spyOn(cache, "detectServerOnPath").mockResolvedValue(undefined);
            const disposeSpy = vi.spyOn(SessionContext.prototype, Symbol.dispose);

            await cache.connect(mockProfile);

            const context = detectSpy.mock.calls[0][0];
            expect(context).toBeInstanceOf(SessionContext);
            expect(ZSshUtils.lacksWriteAccess).toHaveBeenCalledWith(context, "/mock/server/path");
            expect(deployWithProgress).toHaveBeenCalledWith(context, "/mock/server/path", mockProfile.name);
            expect(disposeSpy).toHaveBeenCalledTimes(1);
        });

        it("should throw an error if the current one is missing (ENOTFOUND) but the user does not have write permission", async () => {
            // Force ZSshClient.create to throw ENOTFOUND on the first try
            vi.mocked(ZSshClient.create).mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }));
            vi.mocked(ZSshUtils.lacksWriteAccess).mockResolvedValue(true);
            cache.detectServerOnPath = vi.fn().mockResolvedValue(undefined);
            await expect(cache.connect(mockProfile)).rejects.toThrow(
                vscode.l10n.t(SshClientCache.WRITE_ACCESS_TO_SERVER_PATH_ERR, "/mock/server/path")
            );

            expect(deployWithProgress).not.toHaveBeenCalled();
            expect(Gui.showMessage).not.toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
        });
        it("should deploy a new server if the current one is outdated and there is no explicit setting for autoUpdate", async () => {
            // autoUpdate is assumed true
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            vi.mocked(ZSshClient.create).mockResolvedValueOnce({ dispose: vi.fn(), serverInfo: { version: "0.6.1" } } as unknown as ZSshClient);
            await cache.connect(mockProfile);
            expect(ZSshUtils.checkIfOutdated).toHaveBeenCalledWith("0.6.1");
            expect(ZSshUtils.lacksWriteAccess).toHaveBeenCalled();
            expect(deployWithProgress).toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(2); // Initial try + post-deploy try
        });

        it("deploys using directory write access from the ready message without a separate SSH check", async () => {
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            vi.mocked(ZSshClient.create).mockResolvedValueOnce({
                dispose: vi.fn(),
                serverInfo: { version: "1.0.0", serverPathWritable: true },
            } as unknown as ZSshClient);

            await cache.connect(mockProfile);

            expect(ZSshUtils.lacksWriteAccess).not.toHaveBeenCalled();
            expect(ZSshUtils.checkIfOutdated).toHaveBeenCalledWith("1.0.0");
            expect(deployWithProgress).toHaveBeenCalledOnce();
            expect(ZSshClient.create).toHaveBeenCalledTimes(2);
        });

        it("skips deployment when the ready message reports a read-only directory without a separate SSH check", async () => {
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            vi.mocked(ZSshClient.create).mockResolvedValueOnce({
                dispose: vi.fn(),
                serverInfo: { version: "1.0.0", serverPathWritable: false },
            } as unknown as ZSshClient);

            await cache.connect(mockProfile);

            expect(ZSshUtils.lacksWriteAccess).not.toHaveBeenCalled();
            expect(deployWithProgress).not.toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledOnce();
        });

        it("should deploy a new server if the current one is outdated and autoUpdate is explicitly true", async () => {
            const autoUpdateTrueProfile = { ...mockProfile, profile: { ...mockProfile.profile, autoUpdate: true } };

            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);

            await cache.connect(autoUpdateTrueProfile);
            expect(ZSshUtils.lacksWriteAccess).toHaveBeenCalled();
            expect(deployWithProgress).toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(2); // Initial try + post-deploy try
            expect(ZSshClient.create).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ responseTimeout: 60 }));
        });

        it("should deploy a new server if the current one is outdated and autoUpdate is an invalid value", async () => {
            const autoUpdateInvalidProfile = { ...mockProfile, profile: { ...mockProfile.profile, autoUpdate: "goblins_are_real" } };

            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);

            await cache.connect(autoUpdateInvalidProfile);

            expect(deployWithProgress).toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(2); // Initial try + post-deploy try
        });
        it("should NOT deploy a new server if the current one is outdated and autoUpdate is false", async () => {
            const autoUpdateFalseProfile = { ...mockProfile, profile: { ...mockProfile.profile, autoUpdate: false } };

            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);

            await cache.connect(autoUpdateFalseProfile);

            expect(deployWithProgress).not.toHaveBeenCalled();
            expect(Gui.showMessage).not.toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
        });
        it("should deploy a new server if the current one is outdated, ignoring the removed zowe.zowex.serverAutoUpdate setting", async () => {
            vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
                get: vi.fn().mockImplementation((key, defaultVal) => {
                    const config: any = {
                        ...mockVSCodeConfig,
                        "zowe.zowex.serverAutoUpdate": false, // this setting has been removed and should not influence the behavior
                    };
                    return config[key] === undefined ? defaultVal : config[key];
                }),
            } as any);
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            await cache.connect(mockProfile);
            expect(deployWithProgress).toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(2);
        });

        it("should NOT deploy a new server if the current one is outdated but the user lacks write access", async () => {
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);
            vi.mocked(ZSshUtils.lacksWriteAccess).mockResolvedValueOnce(true);

            await cache.connect(mockProfile);

            expect(deployWithProgress).not.toHaveBeenCalled();
            expect(Gui.showMessage).not.toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
        });

        it("should skip the update and warn when the server is outdated but autoUpdate is false", async () => {
            const autoUpdateFalseProfile = { ...mockProfile, profile: { ...mockProfile.profile, autoUpdate: false } };

            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValueOnce(true);

            await cache.connect(autoUpdateFalseProfile);

            // autoUpdate disabled => keep the existing client, no redeploy
            expect(deployWithProgress).not.toHaveBeenCalled();
            expect(Gui.showMessage).not.toHaveBeenCalled();
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
        });

        it("should rethrow a non-ENOTFOUND error thrown during client creation", async () => {
            vi.mocked(ZSshClient.create).mockRejectedValueOnce(new Error("some other failure"));

            await expect(cache.connect(mockProfile)).rejects.toThrow("some other failure");
        });

        it("should expose the singleton instance and the profiles cache", () => {
            expect(SshClientCache.inst).toBe(cache);
            expect(cache.profilesCache).toBe(mockGetProfilesCache);
        });

        it("should restart the client if opts.restart flag is true", async () => {
            const endSpy = vi.spyOn(cache, "end");

            await cache.connect(mockProfile);
            await cache.connect(mockProfile, { restart: true, retryRequests: true });

            // Should pass the flags down to end()
            expect(endSpy).toHaveBeenCalledWith(clientId, { restart: true, retryRequests: true });
            expect(ZSshClient.create).toHaveBeenCalledTimes(2);
        });

        it("should reuse the cached client on a second connect without restart (cache hit)", async () => {
            const first = await cache.connect(mockProfile);
            vi.mocked(ZSshClient.create).mockClear();

            const second = await cache.connect(mockProfile);

            // The second connect must short-circuit on the existing session-map entry, not rebuild.
            expect(second).toBe(first);
            expect(ZSshClient.create).not.toHaveBeenCalled();
        });

        it("should serialize overlapping connect() calls so exactly one client is built", async () => {
            let releaseCreate!: (client: unknown) => void;
            const createGate = new Promise((resolve) => {
                releaseCreate = resolve;
            });
            const builtClient = { dispose: vi.fn(), collectAllRequests: vi.fn() };
            vi.mocked(ZSshClient.create).mockReset();
            vi.mocked(ZSshClient.create).mockReturnValueOnce(createGate as any);
            vi.mocked(ZSshClient.create).mockResolvedValue(builtClient as any);

            const firstConnect = cache.connect(mockProfile);
            await Promise.resolve();
            await Promise.resolve();
            expect((cache as any).mMutexMap.has(clientId)).toBe(true);

            const secondConnect = cache.connect(mockProfile);

            releaseCreate(builtClient);
            const [c1, c2] = await Promise.all([firstConnect, secondConnect]);

            // Only the first build runs; the second observes the populated session map and reuses it.
            expect(ZSshClient.create).toHaveBeenCalledTimes(1);
            expect(c1).toBe(builtClient);
            expect(c2).toBe(builtClient);
            // The lock is released once the build completes.
            expect((cache as any).mMutexMap.has(clientId)).toBe(false);
        });

        it("should not call detectServerOnPath if the user has a configured serverPath", async () => {
            const detectServerOnPath = vi.fn().mockRejectedValue(new Error("Do not call me!"));
            cache.detectServerOnPath = detectServerOnPath;
            // ConfigUtils.getServerPath is mocked above
            const client = await cache.connect(mockProfile);

            expect(client).toBeDefined();
            expect(ZSshClient.create).toHaveBeenCalled();
            expect(ZSshUtils.buildSession).toHaveBeenCalledWith(mockProfile.profile, expect.objectContaining({ confirm: expect.any(Function) }));
            expect(cache.detectServerOnPath).not.toHaveBeenCalled();
        });

        it("should call detectServerOnPath if the user does not have a configured serverPath and the default path is not found", async () => {
            const mockedPath = "/my/wonderful/env/path";
            const detectServerOnPath = vi.fn().mockResolvedValue(mockedPath);
            cache.detectServerOnPath = detectServerOnPath;
            vi.mocked(ZSshUtils.lacksWriteAccess).mockResolvedValueOnce(false);
            vi.mocked(ZSshClient.create)
                .mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }))
                .mockResolvedValueOnce({ dispose: vi.fn() } as any)
                .mockResolvedValueOnce({ dispose: vi.fn() } as any);
            vi.mocked(ZSshUtils.checkIfOutdated).mockReturnValue(true);

            ConfigUtils.getServerPath = vi.fn().mockReturnValue(undefined);
            const client = await cache.connect(mockProfile);
            expect(cache.detectServerOnPath).toHaveBeenCalled();
            expect(client).toBeDefined();
            // 3 times : launchServer() helper called twice and then buildClient() after deploying
            expect(ZSshClient.create).toHaveBeenCalledTimes(3);
        });

        it("should re-throw an exception if one is encountered after trying to start a server that was detected on the user's $PATH", async () => {
            const mockedPath = "/my/wonderful/env/path";
            const detectServerOnPath = vi.fn().mockResolvedValue(mockedPath);
            cache.detectServerOnPath = detectServerOnPath;
            const secondError = new imperative.ImperativeError({ msg: "Failed to start your $PATH server. Oops!" });
            vi.mocked(ZSshClient.create)
                .mockRejectedValueOnce(new imperative.ImperativeError({ msg: "Not found", errorCode: "ENOTFOUND" }))
                .mockRejectedValueOnce(secondError);

            ConfigUtils.getServerPath = vi.fn().mockReturnValue(undefined);
            await expect(cache.connect(mockProfile)).rejects.toThrow(secondError);
        });
    });

    describe("end()", () => {
        it("should pass the restart boolean when calling client.dispose()", () => {
            const mockClient = { dispose: vi.fn() };
            (cache as any).mClientSessionMap.set(clientId, { client: mockClient });

            cache.end(clientId, { restart: true, retryRequests: true });

            expect(mockClient.dispose).toHaveBeenCalledWith(true);
        });

        it("should dispose the client with correct flags and remove it from the map", () => {
            const mockClient = { dispose: vi.fn() };
            (cache as any).mClientSessionMap.set(clientId, { client: mockClient });

            cache.end(clientId, { restart: true, retryRequests: true });

            expect(mockClient.dispose).toHaveBeenCalledWith(true);
            expect((cache as any).mClientSessionMap.has(clientId)).toBe(false);
        });

        it("should resolve the client id from a profile object when given a profile", () => {
            const mockClient = { dispose: vi.fn() };
            // The session is keyed by `${name}_${type}`, derived from the profile via getClientId().
            (cache as any).mClientSessionMap.set(clientId, { client: mockClient });

            cache.end(mockProfile);

            expect(mockClient.dispose).toHaveBeenCalledWith(false);
            expect((cache as any).mClientSessionMap.has(clientId)).toBe(false);
        });
    });

    describe("reloadClient()", () => {
        beforeEach(() => {
            (cache as any).mClientSessionMap.set(clientId, {
                client: { dispose: vi.fn() },
                profile: mockProfile,
                status: 0, // UP
                startTime: Date.now(),
                responseTimeoutMillis: 60000,
            });

            // Set up ZoweVsCodeExtension spy for reloadClient tests
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getExplorerExtenderApi: () => ({
                    getProfilesCache: () => ({
                        getLoadedProfConfig: mockGetLoadedProfConfig,
                    }),
                }),
            } as any);
        });

        it("should call connect with restart set to true", async () => {
            const connectSpy = vi.spyOn(cache, "connect").mockResolvedValue({} as any);
            // Clear and reset the mock
            mockGetLoadedProfConfig.mockClear();
            mockGetLoadedProfConfig.mockResolvedValue(mockProfile);

            await (cache as any).reloadClient(mockProfile);

            expect(connectSpy).toHaveBeenCalledWith(mockProfile, { restart: true, retryRequests: false });
        });

        it("should fetch updated profile and call connect with restart and retryRequests", async () => {
            const connectSpy = vi.spyOn(cache, "connect").mockResolvedValue({} as any);
            // Clear and reset the mock
            mockGetLoadedProfConfig.mockClear();
            mockGetLoadedProfConfig.mockResolvedValue(mockProfile);

            await (cache as any).reloadClient(mockProfile, true);

            expect(mockGetLoadedProfConfig).toHaveBeenCalledWith(mockProfile.name, mockProfile.type);
            expect(connectSpy).toHaveBeenCalledWith(mockProfile, { restart: true, retryRequests: true });
        });

        it("should throw an error if the profile no longer exists", async () => {
            // Simulate profile deletion from config
            mockGetLoadedProfConfig.mockResolvedValueOnce(null);

            await expect((cache as any).reloadClient(mockProfile, false)).rejects.toThrow(/Could not load profile testProfile/);
        });

        it("should reset status to DOWN (not leave it stuck at RESTARTING) when reconnecting fails", async () => {
            vi.spyOn(cache, "connect").mockRejectedValue(new Error("still down"));
            const session = (cache as any).mClientSessionMap.get(clientId);

            await expect((cache as any).reloadClient(mockProfile)).rejects.toThrow("still down");

            expect(session.status).toBe(1); // ServerStatus.DOWN
        });

        it("should report progress while reconnecting and confirm on success", async () => {
            vi.spyOn(cache, "connect").mockResolvedValue({} as any);

            await (cache as any).reloadClient(mockProfile);

            expect(Gui.withProgress).toHaveBeenCalledWith(
                expect.objectContaining({ title: expect.stringContaining("Reconnecting") }),
                expect.any(Function)
            );
            expect(Gui.showMessage).toHaveBeenCalledWith(expect.stringContaining("Reconnected"));
        });

        it("should show a status bar spinner while reconnecting", async () => {
            vi.spyOn(cache, "connect").mockResolvedValue({} as any);
            vi.mocked(Gui.setStatusBarMessage).mockReturnValue({ dispose: vi.fn() } as any);

            await (cache as any).reloadClient(mockProfile);

            expect(Gui.setStatusBarMessage).toHaveBeenCalledWith(
                expect.stringContaining("$(sync~spin)"),
                expect.anything() // the reconnectPromise thenable — VS Code auto-disposes when it settles
            );
        });

        it("should show the status bar spinner but not dispose it manually when reconnecting fails", async () => {
            vi.spyOn(cache, "connect").mockRejectedValue(new Error("still down"));
            const disposeSpy = vi.fn();
            vi.mocked(Gui.setStatusBarMessage).mockReturnValue({ dispose: disposeSpy } as any);

            await expect((cache as any).reloadClient(mockProfile)).rejects.toThrow("still down");

            // The spinner is shown immediately (before the await), so it is always created.
            // VS Code auto-dismisses it when the hideAfterTimeout promise rejects; dispose() is
            // only called explicitly on the success path.
            expect(Gui.setStatusBarMessage).toHaveBeenCalledWith(expect.stringContaining("$(sync~spin)"), expect.anything());
            expect(disposeSpy).not.toHaveBeenCalled();
        });

        it("should not report success when reconnecting fails", async () => {
            vi.spyOn(cache, "connect").mockRejectedValue(new Error("still down"));

            await expect((cache as any).reloadClient(mockProfile)).rejects.toThrow("still down");

            expect(Gui.showMessage).not.toHaveBeenCalled();
        });

        it("should reconnect from scratch when no session is cached for the profile", async () => {
            const connectSpy = vi.spyOn(cache, "connect").mockResolvedValue({} as any);
            const profileWithoutSession = { ...mockProfile, name: "otherProfile" } as imperative.IProfileLoaded;
            mockGetLoadedProfConfig.mockClear();
            mockGetLoadedProfConfig.mockResolvedValue(profileWithoutSession);

            await (cache as any).reloadClient(profileWithoutSession);

            expect(connectSpy).toHaveBeenCalledWith(profileWithoutSession, { restart: false, retryRequests: false });
        });
    });

    describe("handleClientError() / promptErrorAndReload()", () => {
        beforeEach(() => {
            // Inject a mock session
            (cache as any).mClientSessionMap.set(clientId, {
                client: { dispose: vi.fn() },
                profile: mockProfile,
                status: 0, // ServerStatus.UP
                startTime: Date.now() - 30000, // Started 30 seconds ago
                responseTimeoutMillis: 60000,
            });
        });

        it("should swallow error notifications while a session is mid-reload", async () => {
            const session = (cache as any).mClientSessionMap.get(clientId);
            // ServerStatus.RESTARTING === 2
            session.status = 2;

            await (cache as any).handleClientError(clientId, new Error("Fatal error encountered in zowex"));

            expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
        });

        it("should reload AND retry if 'Reload and Retry' is clicked", async () => {
            const reloadSpy = vi.spyOn(cache as any, "reloadClient").mockResolvedValue(Promise.resolve(undefined));

            const session = (cache as any).mClientSessionMap.get(clientId);
            session.startTime = Date.now() - 70000; // make sure we throw an error

            vi.mocked(vscode.window.showErrorMessage).mockResolvedValue("Reload and Retry" as any);

            await (cache as any).handleClientError(clientId, new Error("Request timed out"));

            await new Promise(process.nextTick);

            expect(reloadSpy).toHaveBeenCalledWith(mockProfile, true);
        });

        it("should reload without retrying requests if 'Reload' is clicked", async () => {
            const reloadSpy = vi.spyOn(cache as any, "reloadClient").mockResolvedValue(undefined);
            vi.mocked(vscode.window.showErrorMessage).mockResolvedValue("Reload" as any);

            await (cache as any).handleClientError(clientId, new Error("Something went wrong CEE5207E offset"));

            await new Promise(process.nextTick);
            expect(reloadSpy).toHaveBeenCalledWith(mockProfile, false);
        });

        it("should only show one reload prompt when several requests fail at once", () => {
            vi.spyOn(cache as any, "reloadClient").mockResolvedValue(undefined);
            const session = (cache as any).mClientSessionMap.get(clientId);
            session.startTime = Date.now() - 70000;
            // Leave the prompt unanswered so it stays on screen for the duration
            vi.mocked(vscode.window.showErrorMessage).mockReturnValue(new Promise(() => { }) as any);

            for (let i = 0; i < 3; i++) {
                (cache as any).handleClientError(clientId, new Error("Request timed out"));
            }

            expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(1);
        });

        it("should allow a new reload prompt once the previous one is answered", async () => {
            vi.spyOn(cache as any, "reloadClient").mockResolvedValue(undefined);
            const session = (cache as any).mClientSessionMap.get(clientId);
            session.startTime = Date.now() - 70000;
            vi.mocked(vscode.window.showErrorMessage).mockResolvedValue("Close" as any);

            (cache as any).handleClientError(clientId, new Error("Request timed out"));
            await new Promise(process.nextTick);
            (cache as any).handleClientError(clientId, new Error("Request timed out"));

            expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(2);
        });

        it("should show a generic error and not throw when no session is tracked for the client", () => {
            (cache as any).mClientSessionMap.delete(clientId);

            expect(() => (cache as any).handleClientError(clientId, new Error("boom"))).not.toThrow();

            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining("Zowe Remote SSH encountered an error"));
        });

        const errorMessages = [
            "CEE3204S The system detected a protection exception (System Completion Code=0C4).",
            "Znbdj__some_abend_method38432mangled at compile unit offset",
            "Fatal error encountered in zowex: CEEERR# some internal error",
            "CEE5207E The signal SIGABRT was received.",
        ];
        it.each(errorMessages)("should prompt to reload on FATAL error and set status to DOWN", async (testCase) => {
            const reloadSpy = vi.spyOn(cache as any, "reloadClient").mockResolvedValue(undefined);
            vi.mocked(vscode.window.showErrorMessage).mockResolvedValue("Reload" as any);
            const fatalError = new Error(testCase);
            await (cache as any).handleClientError(clientId, fatalError);

            const session = (cache as any).mClientSessionMap.get(clientId);
            expect(session.status).toBe(1); // ServerStatus.DOWN
            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
                expect.stringContaining("stopped unexpectedly"),
                "Reload",
                "Reload and Retry",
                "Close"
            );

            expect(reloadSpy).toHaveBeenCalledWith(mockProfile, false);
            reloadSpy.mockClear();
            vi.mocked(vscode.window.showErrorMessage).mockClear();
            session.status = 0;
        });

        it("should prompt to reload on TIMEOUT error (new timeout)", async () => {
            const timeoutError = new Error("Request timed out");
            const session = (cache as any).mClientSessionMap.get(clientId);
            session.startTime = Date.now() - 70 * 1000;
            await (cache as any).handleClientError(clientId, timeoutError);
            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
                expect.stringContaining("A request timed out."),
                "Reload",
                "Reload and Retry",
                "Close"
            );
            vi.mocked(vscode.window.showErrorMessage).mockClear();
            session.status = 1; // ServerStatus.DOWN
            await (cache as any).handleClientError(clientId, timeoutError);
            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
                expect.stringContaining("A request timed out because the server is down."),
                "Reload",
                "Reload and Retry",
                "Close"
            );
        });

        it("should ignore TIMEOUT error if it is an old timeout", async () => {
            // Simulate an old session that has been restarted
            (cache as any).mClientSessionMap.set(clientId, {
                ...(cache as any).mClientSessionMap.get(clientId),
                startTime: Date.now(), // Started just now
                responseTimeoutMillis: 60e3,
            });

            const timeoutError = new Error("Request timed out");
            await (cache as any).handleClientError(clientId, timeoutError);

            // Should not show error message
            expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
        });

        it("should show a generic reload-failure message when 'Reload' fails", async () => {
            vi.spyOn(cache as any, "reloadClient").mockRejectedValue(new Error("reload boom"));
            vi.mocked(vscode.window.showErrorMessage).mockResolvedValue("Reload" as any);

            await (cache as any).handleClientError(clientId, new Error("Something went wrong CEE5207E offset"));
            await new Promise(process.nextTick);
            await new Promise(process.nextTick);

            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith("Failed to reload ZRS. Try reloading your VSCode environment");
        });

        it("should show a generic reload-and-retry-failure message when 'Reload and Retry' fails", async () => {
            const session = (cache as any).mClientSessionMap.get(clientId);
            session.startTime = Date.now() - 70000;
            vi.spyOn(cache as any, "reloadClient").mockRejectedValue(new Error("reload retry boom"));
            vi.mocked(vscode.window.showErrorMessage).mockResolvedValue("Reload and Retry" as any);

            await (cache as any).handleClientError(clientId, new Error("Request timed out"));
            await new Promise(process.nextTick);
            await new Promise(process.nextTick);

            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
                "Failed to reload ZRS and retry requests. Try reloading your VSCode environment"
            );
        });

        it("should do nothing when the user clicks 'Close' on a reload prompt", async () => {
            const reloadSpy = vi.spyOn(cache as any, "reloadClient");
            vi.mocked(vscode.window.showErrorMessage).mockResolvedValue("Close" as any);

            await (cache as any).handleClientError(clientId, new Error("Something went wrong CEE5207E offset"));
            await new Promise(process.nextTick);

            expect(reloadSpy).not.toHaveBeenCalled();
        });

        it("should show specific message on UNSUPPORTED error", async () => {
            const unsupportedError = new Error("Error CEE3561S");
            await (cache as any).handleClientError(clientId, unsupportedError);

            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining("doesn't currently support this version of z/OS"));
        });

        it("should show generic message for unclassified errors", async () => {
            const genericError = new Error("Some random network error");
            await (cache as any).handleClientError(clientId, genericError);

            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith("Error: Some random network error");
        });
    });

    describe("dispose()", () => {
        it("should iterate over all sessions and dispose them with the inverted retryRequests flag", () => {
            const mockClient1 = { dispose: vi.fn() };
            const mockClient2 = { dispose: vi.fn() };

            (cache as any).mClientSessionMap.set("client_1", { client: mockClient1 });
            (cache as any).mClientSessionMap.set("client_2", { client: mockClient2 });

            cache.dispose({ restart: true, retryRequests: true });

            expect(mockClient1.dispose).toHaveBeenCalledWith(true);
            expect(mockClient2.dispose).toHaveBeenCalledWith(true);
        });

        it("should handle calls with undefined opts safely", () => {
            const mockClient = { dispose: vi.fn() };
            (cache as any).mClientSessionMap.set("client_1", { client: mockClient });

            cache.dispose(); // No opts provided

            expect(mockClient.dispose).toHaveBeenCalledWith(undefined);
        });
    });

    describe("buildClient()", () => {
        const mockSession = { host: "fake-host" } as any;
        const mockOpts = { serverPath: "/test/path", keepAliveInterval: 30, numWorkers: 2 } as any;

        it("should call ZSshClient.create with the correct options and callbacks", async () => {
            const endSpy = vi.spyOn(cache, "end");
            const handleErrorSpy = vi.spyOn(cache as any, "handleClientError").mockImplementation(() => { });
            await (cache as any).buildClient(mockSession, clientId, mockOpts);

            expect(ZSshClient.create).toHaveBeenCalledWith(
                mockSession,
                expect.objectContaining({
                    ...mockOpts,
                    onClose: expect.any(Function),
                    onError: expect.any(Function),
                })
            );

            const createCallArgs = vi.mocked(ZSshClient.create).mock.calls[0];
            const passedConfig = createCallArgs[1] as any;

            passedConfig.onClose();
            expect(endSpy).toHaveBeenCalledWith(clientId);

            const fakeError = new Error("Test connection error");
            passedConfig.onError(fakeError);
            expect(handleErrorSpy).toHaveBeenCalledWith(clientId, fakeError);
        });
    });

    describe("detectServerOnPath()", () => {
        beforeEach(() => {
            cache.storeServerPath = vi.fn();
        });

        it(
            "should return a parentDir if the server is successfully located on the $PATH and is executable, " +
            "and the parentDir should be stored in config",
            async () => {
                const binary = "/my/wonderful/dir/zowex";
                const expectedHost = "expected-host";
                vi.mocked(ZSshUtils.detectServerOnPath).mockResolvedValue({ serverPath: binary, hasExecutePermission: true });
                const envServerPath = await (cache as any).detectServerOnPath({ ISshSession: { hostname: expectedHost } });
                expect(envServerPath).toEqual("/my/wonderful/dir");
                expect(cache.storeServerPath).toHaveBeenCalledWith(expectedHost, "/my/wonderful/dir");
            }
        );

        it("should NOT return a parentDir if the server is successfully located on the $PATH but is NOT executable", async () => {
            const binary = "/my/wonderful/dir/zowex";
            vi.mocked(ZSshUtils.detectServerOnPath).mockResolvedValue({ serverPath: binary, hasExecutePermission: false });
            const envServerPath = await (cache as any).detectServerOnPath({}, mockProfile);
            expect(envServerPath).toEqual(undefined);
        });
        it("should  return undefined if no error is encountered but no server is located on the $PATH", async () => {
            vi.mocked(ZSshUtils.detectServerOnPath).mockResolvedValue({ serverPath: undefined, hasExecutePermission: false });
            const envServerPath = await (cache as any).detectServerOnPath({}, mockProfile);
            expect(envServerPath).toEqual(undefined);
        });

        it("propagates a failed SSH handshake before attempting the remote shell lookup", async () => {
            const context = new SessionContext(new SshSession({ hostname: "host" }));
            const rejection = new Error("Host denied (verification failed)");
            vi.mocked(context.getSsh).mockRejectedValue(rejection);
            await expect(cache.detectServerOnPath(context)).rejects.toBe(rejection);
            expect(ZSshUtils.detectServerOnPath).not.toHaveBeenCalled();
        });

        it("should catch errors encounted in ZsshUtils and handle them with  SshErrorHandler", async () => {
            const mockError = new Error("Bad error");
            vi.mocked(ZSshUtils.detectServerOnPath).mockRejectedValue(mockError);
            SshErrorHandler.getInstance().handleError = vi.fn();
            const envServerPath = await (cache as any).detectServerOnPath({}, mockProfile);
            expect(SshErrorHandler.getInstance().handleError).toHaveBeenCalledWith(mockError, ZoweExplorerApiType.All, "Detecting server on $PATH");
            expect(envServerPath).toEqual(undefined);
        });
    });
});
