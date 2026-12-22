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

import * as vscode from "vscode";
import * as imperative from "@zowe/imperative";
import * as fs from "fs";
import * as path from "path";
import { VscSettings } from "../../../src/vscode/doc/VscSettings";
import { createConfigInstance, createConfigLoad, createTeamConfigMock } from "../../../__mocks__/mockCreators/shared";
import { FileManagement, Gui, ProfilesCache, ZoweVsCodeExtension } from "../../../src";
import { describe, it, expect, afterEach } from "vitest";

vi.mock("@zowe/imperative");
vi.mock("fs", () => {
    return {
        existsSync: vi.fn().mockReturnValue(true),
    };
});

describe("ZoweVsCodeExtension-ext tests with imperative mocked", () => {
    function createGlobalMocks() {
        const newMocks = {
            testProfile: {
                host: "dummy",
                port: 1234,
            } as imperative.IProfile,
            baseProfile: {
                failNotFound: false,
                message: "",
                name: "base",
                type: "base",
                profile: {},
            } as imperative.IProfileLoaded,
            serviceProfile: {
                failNotFound: false,
                message: "",
                name: "service",
                type: "service",
                profile: {},
            } as imperative.IProfileLoaded,
            mockWorkspaceFolders: vi.fn().mockReturnValue([]),
            mockWorkpaceFolderLoaded: [
                {
                    uri: { fsPath: "fakePath", scheme: "file" },
                },
            ],
            mockConfigInstance: createConfigInstance(),
            testTeamConfigProfile: createTeamConfigMock(),
            mockConfigLoad: null as any as typeof imperative.Config,
            testConfig: createConfigLoad(),
            mockDirectValue: vi.fn(),
            expectedSession: new imperative.Session({
                hostname: "dummy",
                password: "Password",
                port: 1234,
                tokenType: "apimlAuthenticationToken",
                type: "token",
                user: "Username",
            }),
            updProfile: { tokenType: "apimlAuthenticationToken", tokenValue: "tokenValue" },
            testRegister: {
                getCommonApi: () => ({
                    login: vi.fn().mockReturnValue("tokenValue"),
                    logout: vi.fn(),
                    getTokenTypeName: () => "apimlAuthenticationToken",
                }),
            },
            configLayer: {
                exists: true,
                path: "zowe.config.json",
                properties: {
                    profiles: {
                        service: {
                            type: "service",
                            properties: {},
                        },
                        base: {
                            type: "base",
                            properties: {},
                        },
                    },
                },
                global: false,
                user: true,
            },
            mockError: new Error(),
            profilesCache: new ProfilesCache(imperative.Logger.getAppLogger()),
            profilesCacheMock: vi.spyOn(ZoweVsCodeExtension, "profilesCache", "get"),
        };

        newMocks.profilesCacheMock.mockReturnValue(newMocks.profilesCache);

        newMocks.baseProfile.profile = { ...newMocks.testProfile };
        newMocks.serviceProfile.profile = { ...newMocks.testProfile };
        newMocks.configLayer.properties.profiles.base.properties = { ...newMocks.testProfile };
        newMocks.configLayer.properties.profiles.service.properties = { ...newMocks.testProfile };

        Object.defineProperty(ZoweVsCodeExtension, "openConfigFile", { value: vi.fn(), configurable: true });
        Object.defineProperty(FileManagement, "getFullPath", { value: vi.fn(), configurable: true });
        Object.defineProperty(FileManagement, "getZoweDir", { value: vi.fn().mockReturnValue("file://globalPath/.zowe"), configurable: true });
        Object.defineProperty(VscSettings, "getDirectValue", { value: newMocks.mockDirectValue.mockReturnValue(true), configurable: true });
        Object.defineProperty(imperative.ConfigSchema, "buildSchema", { value: vi.fn(), configurable: true });
        Object.defineProperty(imperative.ConfigBuilder, "build", { value: vi.fn(), configurable: true });
        Object.defineProperty(vscode.workspace, "workspaceFolders", { get: newMocks.mockWorkspaceFolders, configurable: true });
        Object.defineProperty(imperative, "Config", { value: () => newMocks.mockConfigInstance, configurable: true });
        newMocks.mockConfigLoad = Object.defineProperty(imperative.Config, "load", {
            value: vi.fn(() => {
                return newMocks.testConfig;
            }),
            configurable: true,
        });

        (fs.existsSync as any).mockImplementation((p: string) => {
            if (p === "fakePath" || p === "/test/workspace/path" || p === "projectPath/zowe.config.user.json") {
                return true;
            }
            return false;
        });

        return newMocks;
    }

    afterEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        ZoweVsCodeExtension.resetWorkspaceRootCache();
    });

    describe("createTeamConfiguration", () => {
        it("opens the saved configuration in the visual editor when requested", async () => {
            const { testConfig } = createGlobalMocks();
            vi.spyOn(ZoweVsCodeExtension, "getConfigLayers").mockResolvedValueOnce([]);
            const execute = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.createTeamConfiguration(true);

            expect(testConfig.save).toHaveBeenCalledBefore(execute);
            expect(execute).toHaveBeenCalledWith(
                "zowe.configEditorWithProfile",
                "",
                path.join(FileManagement.getZoweDir(), testConfig.configName),
                ""
            );
            expect(ZoweVsCodeExtension.openConfigFile).not.toHaveBeenCalled();
        });

        it("opens the existing layer in the visual editor without saving when creation is declined", async () => {
            const { testConfig } = createGlobalMocks();
            vi.spyOn(ZoweVsCodeExtension, "getConfigLayers").mockResolvedValueOnce(testConfig.layers);
            vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(undefined);
            const execute = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.createTeamConfiguration(true);

            expect(execute).toHaveBeenCalledWith("zowe.configEditorWithProfile", "", testConfig.layers[0].path, "");
            expect(testConfig.save).not.toHaveBeenCalled();
            expect(ZoweVsCodeExtension.openConfigFile).not.toHaveBeenCalled();
        });

        it("Test that createTeamConfiguration will throw error if error deals with parsing file", async () => {
            const blockMocks = createGlobalMocks();
            const spyLayers = vi.spyOn(ZoweVsCodeExtension, "getConfigLayers");
            spyLayers.mockResolvedValueOnce(blockMocks.testConfig.layers);
            const spyInfoMessage = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(undefined);
            const spyOpenFile = vi.spyOn(ZoweVsCodeExtension, "openConfigFile");
            spyOpenFile.mockRejectedValueOnce("Error");

            await expect(ZoweVsCodeExtension.createTeamConfiguration()).rejects.toEqual("Error");
            spyLayers.mockClear();
            spyInfoMessage.mockClear();
            spyOpenFile.mockClear();
        });

        it("Test that createTeamConfiguration will show operation cancelled if location choice exited", async () => {
            const blockMocks = createGlobalMocks();
            blockMocks.mockWorkspaceFolders.mockReturnValue(blockMocks.mockWorkpaceFolderLoaded);
            const spyQuickPick = vi.spyOn(Gui, "showQuickPick").mockResolvedValueOnce(undefined);
            const spyInfoMessage = vi.spyOn(Gui, "infoMessage");
            const spyOpenFile = vi.spyOn(ZoweVsCodeExtension, "openConfigFile");

            await ZoweVsCodeExtension.createTeamConfiguration();
            expect(spyInfoMessage).toHaveBeenCalled();
            expect(spyOpenFile).not.toHaveBeenCalled();
            spyQuickPick.mockClear();
            spyInfoMessage.mockClear();
            spyOpenFile.mockClear();
        });

        it("Tests that createTeamConfiguration will open config file when cancelling creation in location with existing config file", async () => {
            const blockMocks = createGlobalMocks();
            const spyLayers = vi.spyOn(ZoweVsCodeExtension, "getConfigLayers");
            spyLayers.mockResolvedValueOnce(blockMocks.testConfig.layers);
            const spyInfoMessage = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(undefined);
            const spyOpenFile = vi.spyOn(ZoweVsCodeExtension, "openConfigFile");

            await ZoweVsCodeExtension.createTeamConfiguration();
            expect(spyInfoMessage).toHaveBeenCalled();
            expect(spyOpenFile).toHaveBeenCalled();
            spyLayers.mockClear();
            spyInfoMessage.mockClear();
            spyOpenFile.mockClear();
        });

        it("Test that createTeamConfiguration will create global if VSC in project and config exist", async () => {
            const blockMocks = createGlobalMocks();
            blockMocks.mockWorkspaceFolders.mockReturnValue(blockMocks.mockWorkpaceFolderLoaded);
            const spyQuickPick = vi.spyOn(Gui, "showQuickPick").mockResolvedValueOnce("Global: in the Zowe home directory" as any);
            const spyLayers = vi.spyOn(imperative.Config, "load");
            spyLayers.mockResolvedValueOnce(blockMocks.testConfig);
            const spyInfoMessage = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce("Create New");
            const spyOpenFile = vi.spyOn(ZoweVsCodeExtension, "openConfigFile");

            await ZoweVsCodeExtension.createTeamConfiguration();
            expect(spyQuickPick).toHaveBeenCalled();
            expect(spyInfoMessage).toHaveBeenCalled();
            expect(spyOpenFile).toHaveBeenCalled();
            spyQuickPick.mockClear();
            spyLayers.mockClear();
            spyInfoMessage.mockClear();
            spyOpenFile.mockClear();
            blockMocks.profilesCacheMock.mockRestore();
        });

        it("Test that createTeamConfiguration will create project if VSC in project", async () => {
            const blockMocks = createGlobalMocks();
            blockMocks.mockWorkspaceFolders.mockReturnValue(blockMocks.mockWorkpaceFolderLoaded);
            const spyQuickPick = vi.spyOn(Gui, "showQuickPick").mockResolvedValueOnce("Project: in the current working directory" as any);
            const spyLayers = vi.spyOn(ZoweVsCodeExtension, "getConfigLayers");
            spyLayers.mockResolvedValueOnce(blockMocks.testConfig.layers);
            const spyOpenFile = vi.spyOn(ZoweVsCodeExtension, "openConfigFile");

            await ZoweVsCodeExtension.createTeamConfiguration();
            expect(spyQuickPick).toHaveBeenCalled();
            expect(spyOpenFile).toHaveBeenCalled();
            spyQuickPick.mockClear();
            spyLayers.mockClear();
            spyOpenFile.mockClear();
            blockMocks.profilesCacheMock.mockRestore();
        });

        it("Test that createTeamConfiguration will create unsecure global", async () => {
            const blockMocks = createGlobalMocks();
            blockMocks.mockWorkspaceFolders.mockReturnValue(blockMocks.mockWorkpaceFolderLoaded);
            const spyQuickPick = vi.spyOn(Gui, "showQuickPick").mockResolvedValueOnce("Global: in the Zowe home directory" as any);
            const spyLayers = vi.spyOn(ZoweVsCodeExtension, "getConfigLayers");
            spyLayers.mockResolvedValueOnce(blockMocks.testConfig.layers);
            const spyInfoMessage = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce("Create New");
            vi.spyOn(imperative.ConfigBuilder, "build").mockReturnValue(blockMocks.testTeamConfigProfile as any);
            blockMocks.mockDirectValue.mockReturnValueOnce(false);
            const spyOpenFile = vi.spyOn(ZoweVsCodeExtension, "openConfigFile");

            await ZoweVsCodeExtension.createTeamConfiguration();
            expect(spyQuickPick).toHaveBeenCalled();
            expect(spyInfoMessage).toHaveBeenCalled();
            expect(spyOpenFile).toHaveBeenCalled();
            spyQuickPick.mockClear();
            spyLayers.mockClear();
            spyInfoMessage.mockClear();
            spyOpenFile.mockClear();
            blockMocks.profilesCacheMock.mockRestore();
        });
    });

    describe("profilesCache", () => {
        it("should create new ProfilesCache: getZoweExplorerApi returns undefined", () => {
            // Mock getZoweExplorerApi to return undefined to trigger fallback path
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue(null as any);

            // Mock workspaceRoot to return a workspace folder with uri.fsPath
            const mockWorkspaceFolder = {
                uri: { fsPath: "/test/workspace/path" },
                name: "test-workspace",
                index: 0,
            } as vscode.WorkspaceFolder;
            const workspaceRootMock = vi.spyOn(ZoweVsCodeExtension, "workspaceRoot", "get").mockReturnValue(mockWorkspaceFolder);

            // Mock Logger.getAppLogger
            const mockLogger = { debug: vi.fn() } as unknown as imperative.Logger;
            vi.spyOn(imperative.Logger, "getAppLogger").mockReturnValue(mockLogger);

            // Access the profilesCache getter to trigger the code path
            expect(ZoweVsCodeExtension.profilesCache.allProfiles).toBeDefined();

            // Verify that the workspacePath and app logger were grabbed for ProfilesCache constructor
            expect(imperative.Logger.getAppLogger).toHaveBeenCalled();
            expect(workspaceRootMock).toHaveBeenCalled();
        });

        it("should create new ProfilesCache: workspaceRoot is undefined", () => {
            // Mock getZoweExplorerApi to return undefined to trigger fallback path
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue(null as any);

            // Mock workspaceRoot to return undefined
            const workspaceRootMock = vi.spyOn(ZoweVsCodeExtension, "workspaceRoot", "get").mockReturnValue(undefined);

            // Mock Logger.getAppLogger
            const mockLogger = { debug: vi.fn() } as unknown as imperative.Logger;
            vi.spyOn(imperative.Logger, "getAppLogger").mockClear().mockReturnValue(mockLogger);

            // Access the profilesCache getter to trigger the code path
            expect(ZoweVsCodeExtension.profilesCache.allProfiles).toBeDefined();

            expect(imperative.Logger.getAppLogger).toHaveBeenCalled();
            expect(workspaceRootMock).toHaveBeenCalled();
            // Verify that the workspacePath and app logger were grabbed for ProfilesCache constructor
        });

        it("should create new ProfilesCache with correct constructor parameters if api is not available", () => {
            // Mock getZoweExplorerApi to return undefined to trigger fallback path (line 46)
            const apiMock = vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue(null as any);

            // Mock workspaceRoot to return a workspace folder with uri.fsPath
            const mockWorkspaceFolder = {
                uri: { fsPath: "/test/workspace/path" },
                name: "test-workspace",
                index: 0,
            } as vscode.WorkspaceFolder;
            const workspaceRootMock = vi.spyOn(ZoweVsCodeExtension, "workspaceRoot", "get").mockReturnValue(mockWorkspaceFolder);

            // Mock Logger.getAppLogger
            const mockLogger = { debug: vi.fn() } as unknown as imperative.Logger;
            const appLoggerSpy = vi.spyOn(imperative.Logger, "getAppLogger").mockReturnValue(mockLogger);

            // Access the profilesCache getter to trigger line 46
            expect(ZoweVsCodeExtension.profilesCache.allProfiles).toBeDefined();

            // Verify that the workspacePath and app logger were grabbed for ProfilesCache constructor
            expect(appLoggerSpy).toHaveBeenCalled();
            expect(workspaceRootMock).toHaveBeenCalled();
            apiMock.mockRestore();
            workspaceRootMock.mockRestore();
        });

        it("should return profiles cache from API when getZoweExplorerApi is available", () => {
            const mockProfilesCache = new ProfilesCache(imperative.Logger.getAppLogger());
            const mockExplorerExtenderApi = {
                getProfilesCache: vi.fn().mockReturnValue(mockProfilesCache),
            };
            const mockApiObject = {
                getExplorerExtenderApi: vi.fn().mockReturnValue(mockExplorerExtenderApi),
            };

            const apiMock = vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue(mockApiObject as any);

            // Grab cache to trigger logic for getter
            const result = ZoweVsCodeExtension.profilesCache;

            expect(apiMock).toHaveBeenCalled();
            expect(mockApiObject.getExplorerExtenderApi).toHaveBeenCalled();
            expect(mockExplorerExtenderApi.getProfilesCache).toHaveBeenCalled();
            expect(result).toBe(mockProfilesCache);

            apiMock.mockRestore();
        });
    });

    describe("workspaceRoot caching & invalid paths", () => {
        it("should return valid workspace folder and cache it", () => {
            const mockFolders = [
                { uri: { fsPath: "/valid/path", scheme: "file" } },
                { uri: { fsPath: "/invalid/path", scheme: "file" } },
            ] as vscode.WorkspaceFolder[];

            const spyFolders = vi.spyOn(vscode.workspace, "workspaceFolders", "get").mockReturnValue(mockFolders);
            (fs.existsSync as any).mockImplementation((p: string) => p === "/valid/path");

            // Access first time: should find valid folder and initialize cache
            const root1 = ZoweVsCodeExtension.workspaceRoot;
            expect(root1).toBeDefined();
            expect(root1?.uri.fsPath).toBe("/valid/path");

            // Access second time: should return cached, without calling existsSync or workspaceFolders again
            const root2 = ZoweVsCodeExtension.workspaceRoot;
            expect(root2).toBe(root1);
            expect(spyFolders).toHaveBeenCalledTimes(1);

            spyFolders.mockRestore();
        });

        it("should handle event-driven cache invalidation on onDidChangeWorkspaceFolders", () => {
            const mockFolders = [{ uri: { fsPath: "/valid/path1", scheme: "file" } }] as vscode.WorkspaceFolder[];

            // Set up mock onDidChangeWorkspaceFolders if not present
            if (!vscode.workspace.onDidChangeWorkspaceFolders) {
                Object.defineProperty(vscode.workspace, "onDidChangeWorkspaceFolders", {
                    value: vi.fn(),
                    configurable: true,
                    writable: true,
                });
            }

            let eventListener: () => void = () => {};
            const spyOnDidChange = vi.spyOn(vscode.workspace, "onDidChangeWorkspaceFolders").mockImplementation((listener) => {
                eventListener = listener;
                return { dispose: vi.fn() } as any;
            });

            const spyFolders = vi.spyOn(vscode.workspace, "workspaceFolders", "get").mockReturnValue(mockFolders);
            (fs.existsSync as any).mockReturnValue(true);

            // Access first time: registers the listener
            let root = ZoweVsCodeExtension.workspaceRoot;
            expect(root?.uri.fsPath).toBe("/valid/path1");
            expect(spyOnDidChange).toHaveBeenCalled();

            // Change folders mock and trigger event
            mockFolders[0] = { uri: { fsPath: "/valid/path2", scheme: "file" } } as vscode.WorkspaceFolder;
            eventListener();

            // Access again: should return updated workspace root
            root = ZoweVsCodeExtension.workspaceRoot;
            expect(root?.uri.fsPath).toBe("/valid/path2");

            spyFolders.mockRestore();
            spyOnDidChange.mockRestore();
        });
    });
});
