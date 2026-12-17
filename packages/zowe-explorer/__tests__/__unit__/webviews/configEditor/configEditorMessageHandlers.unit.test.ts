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

import { ConfigEditorMessageHandlers } from "../../../../src/utils/ConfigEditorMessageHandlers";
import { Mock, vi } from "vitest";

// Mock vscode module
vi.mock("vscode", () => ({
    workspace: {
        openTextDocument: vi.fn(),
    },
    window: {
        showTextDocument: vi.fn(),
        showErrorMessage: vi.fn(),
        showOpenDialog: vi.fn(),
    },
    commands: {
        executeCommand: vi.fn(),
    },
    Uri: {
        file: vi.fn((path) => ({ fsPath: path })),
    },
    Position: vi.fn((line, col) => ({ line, character: col })),
    Selection: vi.fn(),
    Range: vi.fn(),
    TextEditorRevealType: { InCenter: 1 },
}));

// Mock Zowe dependencies
vi.mock("@zowe/imperative", () => ({
    ProfileInfo: vi.fn(),
    ProfileCredentials: {
        defaultCredMgrWithKeytar: vi.fn(),
    },
}));

vi.mock("@zowe/zowe-explorer-api", () => ({
    Gui: { errorMessage: vi.fn() },
    ProfilesCache: {
        requireKeyring: vi.fn(),
    },
    ZoweVsCodeExtension: {
        workspaceRoot: {
            uri: {
                fsPath: "/workspace/path",
            },
        },
    },
}));

vi.mock("../../../../src/tools/ZoweLocalStorage", () => ({
    LocalStorageAccess: {
        getValue: vi.fn(),
        setValue: vi.fn(),
    },
}));

vi.mock("../../../../src/configuration/Profiles", () => ({
    Profiles: {
        getInstance: vi.fn(),
    },
}));

vi.mock("../../../../src/configuration/Definitions", () => ({
    Definitions: {
        LocalStorageKey: {
            TEST_KEY: "test_key",
            CONFIG_EDITOR_TUTORIAL_SEEN: "zowe.configEditor.tutorialSeen",
        },
    },
}));

import * as vscode from "vscode";
import { ProfileInfo, ProfileCredentials } from "@zowe/imperative";
import { Gui, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { LocalStorageAccess } from "../../../../src/tools/ZoweLocalStorage";
import { Profiles } from "../../../../src/configuration/Profiles";

describe("ConfigEditorMessageHandlers", () => {
    let messageHandlers: ConfigEditorMessageHandlers;
    let mockGetLocalConfigs: Mock;
    let mockAreSecureValuesAllowed: Mock;
    let mockPanel: { webview: { postMessage: Mock } };
    let mockProfileOperations: { validateProfileName: Mock };

    beforeEach(() => {
        vi.clearAllMocks();

        mockGetLocalConfigs = vi.fn().mockResolvedValue({
            configs: [
                { name: "config1", configPath: "/path/to/config1.json" },
                { name: "config2", configPath: "/path/to/config2.json" },
            ],
            parseErrors: [],
        });

        mockAreSecureValuesAllowed = vi.fn().mockResolvedValue(true);

        mockPanel = {
            webview: {
                postMessage: vi.fn().mockResolvedValue(true),
            },
        };

        mockProfileOperations = {
            validateProfileName: vi.fn(),
        };

        messageHandlers = new ConfigEditorMessageHandlers(mockGetLocalConfigs, mockAreSecureValuesAllowed, mockPanel, mockProfileOperations as any);

        vscode.workspace.openTextDocument.mockResolvedValue({});

        // Setup default mocks
        const mockProfileInfo = {
            readProfilesFromDisk: vi.fn().mockResolvedValue(undefined),
        };
        (ProfileInfo as any).mockImplementation(() => mockProfileInfo);
        (ProfileCredentials.defaultCredMgrWithKeytar as any).mockReturnValue("mockCredMgr");
        (Profiles.getInstance as any).mockReturnValue({
            overrideWithEnv: "mockOverride",
        });
    });

    describe("handleGetProfiles", () => {
        it("correlates the response with the requested refresh", async () => {
            await messageHandlers.handleGetProfiles(42);
            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith(
                expect.objectContaining({ command: "CONFIGURATIONS", configurationRequestId: 42 })
            );
            expect(mockGetLocalConfigs).toHaveBeenCalledTimes(1);
        });

        it("should get profiles and post configurations message", async () => {
            // tutorialSeen is a single global boolean; default is false when not set
            (LocalStorageAccess.getValue as any).mockReturnValue(undefined);

            await messageHandlers.handleGetProfiles();

            expect(mockGetLocalConfigs).toHaveBeenCalledTimes(1);
            expect(mockAreSecureValuesAllowed).toHaveBeenCalled();
            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "CONFIGURATIONS",
                contents: [
                    { name: "config1", configPath: "/path/to/config1.json" },
                    { name: "config2", configPath: "/path/to/config2.json" },
                ],
                parseErrors: [],
                secureValuesAllowed: true,
                tutorialSeen: false,
            });
        });

        it("should send tutorialSeen: true when the user has previously dismissed the tutorial", async () => {
            (LocalStorageAccess.getValue as any).mockReturnValue(true);

            await messageHandlers.handleGetProfiles();

            const call = mockPanel.webview.postMessage.mock.calls[0][0];
            expect(call.tutorialSeen).toBe(true);
        });

        it("should send tutorialSeen: false when the user has not yet dismissed the tutorial", async () => {
            (LocalStorageAccess.getValue as any).mockReturnValue(false);

            await messageHandlers.handleGetProfiles();

            const call = mockPanel.webview.postMessage.mock.calls[0][0];
            expect(call.tutorialSeen).toBe(false);
        });
    });

    describe("getTutorialSeen", () => {
        it("returns false when no value is stored in globalState", () => {
            (LocalStorageAccess.getValue as any).mockReturnValue(undefined);
            expect(messageHandlers.getTutorialSeen()).toBe(false);
        });

        it("returns true when globalState has true", () => {
            (LocalStorageAccess.getValue as any).mockReturnValue(true);
            expect(messageHandlers.getTutorialSeen()).toBe(true);
        });

        it("returns false when globalState has false", () => {
            (LocalStorageAccess.getValue as any).mockReturnValue(false);
            expect(messageHandlers.getTutorialSeen()).toBe(false);
        });
    });

    describe("handleOpenConfigFile", () => {
        it("should open config file", async () => {
            const message = { filePath: "/path/to/config.json" };

            await messageHandlers.handleOpenConfigFile(message);

            expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith(
                expect.objectContaining({
                    fsPath: "/path/to/config.json",
                })
            );
            expect(vscode.window.showTextDocument).toHaveBeenCalled();
        });

        it("should handle file open error", async () => {
            vi.mocked(vscode.window.showTextDocument).mockImplementationOnce(() => {
                throw new Error("File not found");
            });
            const message = { filePath: "/path/to/nonexistent.json" };

            await messageHandlers.handleOpenConfigFile(message);

            expect(Gui.errorMessage).toHaveBeenCalledWith("Error opening file: /path/to/nonexistent.json");
        });
    });

    describe("handleRevealInFinder", () => {
        it("should execute reveal in finder command", async () => {
            await messageHandlers.handleRevealInFinder({ filePath: "testPath" });

            expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
                "revealFileInOS",
                expect.objectContaining({
                    fsPath: "testPath",
                })
            );
        });

        it("should handle reveal in finder error", async () => {
            vscode.commands.executeCommand.mockImplementation(() => {
                throw new Error("Reveal error");
            });

            await messageHandlers.handleRevealInFinder({ filePath: "testPath" });

            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith("Error revealing file in explorer: testPath");
        });
    });

    describe("handleOpenSchemaFile", () => {
        it("reports a rejected schema open request", async () => {
            vi.mocked(vscode.window.showTextDocument).mockRejectedValueOnce(new Error("File not found"));

            await messageHandlers.handleOpenSchemaFile({ filePath: "schema.json" });

            expect(Gui.errorMessage).toHaveBeenCalledWith("Error opening schema file: schema.json");
        });

        it("should open schema file", async () => {
            await messageHandlers.handleOpenSchemaFile({ filePath: "testPath" });

            expect(vscode.window.showTextDocument).toHaveBeenCalledWith(
                expect.objectContaining({
                    fsPath: "testPath",
                })
            );
        });
    });

    describe("handleGetEnvInformation", () => {
        it("should get environment information", async () => {
            await messageHandlers.handleGetEnvInformation();

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "ENV_INFORMATION",
                hasWorkspace: true,
            });
        });
    });

    describe("handleInitialSelection", () => {
        it("should handle initial selection", async () => {
            const mockSetInitialSelection = vi.fn();
            const mockMessage = { profileName: "testProfile", configPath: "testPath", profileType: "zosmf" };

            messageHandlers.handleInitialSelection(mockMessage, mockSetInitialSelection);

            expect(mockSetInitialSelection).toHaveBeenCalledWith({
                profileName: "testProfile",
                configPath: "testPath",
                profileType: "zosmf",
                propertyKey: undefined,
            });
        });

        it("should forward propertyKey when present in the message", () => {
            const mockSetInitialSelection = vi.fn();
            const mockMessage = { profileName: "zosmf", configPath: "/path/to/zowe.config.json", profileType: "zosmf", propertyKey: "host" };

            messageHandlers.handleInitialSelection(mockMessage, mockSetInitialSelection);

            expect(mockSetInitialSelection).toHaveBeenCalledWith({
                profileName: "zosmf",
                configPath: "/path/to/zowe.config.json",
                profileType: "zosmf",
                propertyKey: "host",
            });
        });

        it("should set propertyKey to undefined when not included in the message", () => {
            const mockSetInitialSelection = vi.fn();
            const mockMessage = { profileName: "testProfile", configPath: "testPath", profileType: "zosmf" };

            messageHandlers.handleInitialSelection(mockMessage, mockSetInitialSelection);

            const calledWith = mockSetInitialSelection.mock.calls[0][0];
            expect(calledWith.propertyKey).toBeUndefined();
        });
    });

    describe("handleConfigurationsReady", () => {
        it("should handle configurations ready with initial selection", async () => {
            const mockSetInitialSelection = vi.fn();
            const initialSelection = { profileName: "testProfile", configPath: "testPath", profileType: "zosmf" };

            await messageHandlers.handleConfigurationsReady(initialSelection, mockSetInitialSelection);

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "INITIAL_SELECTION",
                profileName: "testProfile",
                configPath: "testPath",
                profileType: "zosmf",
                propertyKey: undefined,
            });
            expect(mockSetInitialSelection).toHaveBeenCalledWith(undefined);
        });

        it("should include propertyKey in INITIAL_SELECTION when present in initialSelection", async () => {
            const mockSetInitialSelection = vi.fn();
            const initialSelection = { profileName: "zosmf", configPath: "/path/zowe.config.json", profileType: "zosmf", propertyKey: "host" };

            await messageHandlers.handleConfigurationsReady(initialSelection, mockSetInitialSelection);

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "INITIAL_SELECTION",
                profileName: "zosmf",
                configPath: "/path/zowe.config.json",
                profileType: "zosmf",
                propertyKey: "host",
            });
            expect(mockSetInitialSelection).toHaveBeenCalledWith(undefined);
        });

        it("should handle configurations ready without initial selection", async () => {
            const mockSetInitialSelection = vi.fn();

            await messageHandlers.handleConfigurationsReady(undefined, mockSetInitialSelection);

            expect(mockPanel.webview.postMessage).not.toHaveBeenCalled();
            expect(mockSetInitialSelection).not.toHaveBeenCalled();
        });
    });

    describe("handleSelectFile", () => {
        it("should show open dialog and post selection", async () => {
            const mockUri = { fsPath: "/selected/file.json" };
            vscode.window.showOpenDialog.mockResolvedValue([mockUri]);
            const message = { propertyIndex: 0, isNewProperty: true, source: "test" };

            await messageHandlers.handleSelectFile(message);

            expect(vscode.window.showOpenDialog).toHaveBeenCalledWith({
                canSelectMany: false,
                openLabel: "Select File",
                filters: {
                    "All Files": ["*"],
                },
            });
            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "FILE_SELECTED",
                filePath: "/selected/file.json",
                propertyIndex: 0,
                isNewProperty: true,
                source: "test",
            });
        });

        it("should handle no file selected", async () => {
            vscode.window.showOpenDialog.mockResolvedValue(undefined);
            const message = { propertyIndex: 0, isNewProperty: true, source: "test" };

            await messageHandlers.handleSelectFile(message);

            expect(vscode.window.showOpenDialog).toHaveBeenCalled();
            expect(mockPanel.webview.postMessage).not.toHaveBeenCalled();
        });
    });

    describe("handleGetLocalStorageValue", () => {
        it("should get local storage value", async () => {
            const mockValue = "testValue";
            LocalStorageAccess.getValue.mockReturnValue(mockValue);
            const message = { key: "testKey" };

            await messageHandlers.handleGetLocalStorageValue(message);

            expect(LocalStorageAccess.getValue).toHaveBeenCalledWith("testKey");
            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "LOCAL_STORAGE_VALUE",
                key: "testKey",
                value: mockValue,
            });
        });

        it("should handle local storage error", async () => {
            LocalStorageAccess.getValue.mockImplementation(() => {
                throw new Error("Storage error");
            });
            const message = { key: "testKey" };

            await messageHandlers.handleGetLocalStorageValue(message);

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "LOCAL_STORAGE_ERROR",
                key: "testKey",
                error: "Storage error",
            });
        });
    });

    describe("handleSetLocalStorageValue", () => {
        it("should set local storage value", async () => {
            const message = { key: "testKey", value: "testValue" };

            await messageHandlers.handleSetLocalStorageValue(message);

            expect(LocalStorageAccess.setValue).toHaveBeenCalledWith("testKey", "testValue");
            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "LOCAL_STORAGE_SET_SUCCESS",
                key: "testKey",
                value: "testValue",
            });
        });

        it("should handle local storage set error", async () => {
            LocalStorageAccess.setValue.mockImplementation(() => {
                throw new Error("Set error");
            });
            const message = { key: "testKey", value: "testValue" };

            await messageHandlers.handleSetLocalStorageValue(message);

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "LOCAL_STORAGE_ERROR",
                key: "testKey",
                error: "Set error",
            });
        });
    });

    describe("handleOpenVscodeSettings", () => {
        it("should open VS Code settings", async () => {
            const message = { searchText: "zowe" };

            await messageHandlers.handleOpenVscodeSettings(message);

            expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.openSettings", "zowe");
        });

        it("should open VS Code settings without search text", async () => {
            const message = {};

            await messageHandlers.handleOpenVscodeSettings(message);

            expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.openSettings", "");
        });

        it("should handle VS Code settings error", async () => {
            vscode.commands.executeCommand.mockImplementation(() => {
                throw new Error("Settings error");
            });
            const message = { searchText: "zowe" };

            await messageHandlers.handleOpenVscodeSettings(message);

            expect(vscode.window.showErrorMessage).toHaveBeenCalledWith("Error opening VS Code settings: Settings error");
        });
    });

    describe("handleGetEnvVars", () => {
        it("should get environment variables", async () => {
            const originalEnv = process.env;
            process.env = {
                ...originalEnv,
                TEST_VAR: "testValue",
                ANOTHER_VAR: "anotherValue",
                ZOWE_VAR: "zoweValue",
            };
            const message = { query: "test" };

            await messageHandlers.handleGetEnvVars(message);

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "ENV_VARS_RESPONSE",
                envVars: expect.arrayContaining(["TEST_VAR"]),
            });

            process.env = originalEnv;
        });

        it("should get all environment variables when no query", async () => {
            const originalEnv = process.env;
            process.env = {
                ...originalEnv,
                TEST_VAR: "testValue",
                ANOTHER_VAR: "anotherValue",
            };
            const message = { query: "" };

            await messageHandlers.handleGetEnvVars(message);

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "ENV_VARS_RESPONSE",
                envVars: expect.any(Array),
            });

            process.env = originalEnv;
        });

        it("should handle environment variables error", async () => {
            const originalEnv = process.env;
            process.env = null as any;
            const message = { query: "test" };

            await messageHandlers.handleGetEnvVars(message);

            expect(mockPanel.webview.postMessage).toHaveBeenCalledWith({
                command: "ENV_VARS_ERROR",
                error: expect.any(String),
            });

            process.env = originalEnv;
        });
    });
});
