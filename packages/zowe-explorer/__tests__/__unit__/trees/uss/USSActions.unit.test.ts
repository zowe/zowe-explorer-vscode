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

import { MockInstance } from "vitest";
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import * as isbinaryfile from "isbinaryfile";
import * as fs from "fs";
import * as vscode from "vscode";
import * as path from "path";
import { createUSSTree, createUSSNode, createFavoriteUSSNode } from "../../../__mocks__/mockCreators/uss";
import {
    createIProfile,
    createISession,
    createTreeView,
    createTextDocument,
    createFileResponse,
    createValidIProfile,
} from "../../../__mocks__/mockCreators/shared";
import { createUssApi, bindUssApi } from "../../../__mocks__/mockCreators/api";
import { Constants } from "../../../../src/configuration/Constants";
import { UssFSProvider } from "../../../../src/trees/uss/UssFSProvider";
import { Gui, Validation, imperative, ZoweExplorerApiType, MessageSeverity } from "@zowe/zowe-explorer-api";
import { SharedUtils } from "../../../../src/trees/shared/SharedUtils";
import { Profiles } from "../../../../src/configuration/Profiles";
import { ZoweLocalStorage } from "../../../../src/tools/ZoweLocalStorage";
import { SharedActions } from "../../../../src/trees/shared/SharedActions";
import { USSActions } from "../../../../src/trees/uss/USSActions";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../../../../src/tools/ZoweLogger";
import { ZoweUSSNode } from "../../../../src/trees/uss/ZoweUSSNode";
import { USSFileStructure } from "../../../../src/trees/uss/USSFileStructure";
import { AuthUtils } from "../../../../src/utils/AuthUtils";
import { IZoweTree } from "../../../../../zowe-explorer-api/src/tree/IZoweTree";
import { IZoweUSSTreeNode } from "../../../../../zowe-explorer-api/src/tree";
import { USSAttributeView } from "../../../../src/trees/uss/USSAttributeView";
import { USSUtils } from "../../../../src/trees/uss/USSUtils";
import { mocked } from "../../../__mocks__/mockUtils";
import { USSTree } from "../../../../src/trees/uss/USSTree";
import { LocalFileManagement } from "../../../../src/management/LocalFileManagement";
import { ProfileManagement } from "../../../../src/management/ProfileManagement";
import { ReadOnlyManagement } from "../../../../src/management/ReadOnlyManagement";

vi.mock("../../../../src/tools/ZoweLogger");
vi.mock("fs");

function createGlobalMocks() {
    const globalMocks = {
        renameUSSFile: vi.fn(),
        showQuickPick: vi.fn(),
        mockShowInputBox: vi.fn(),
        Create: vi.fn() as any,
        ussFile: vi.fn(),
        uss: vi.fn(),
        List: vi.fn() as any,
        showOpenDialog: vi.fn(),
        Download: vi.fn() as any,
        executeCommand: vi.fn(),
        openTextDocument: vi.fn(),
        withProgress: vi.fn(),
        writeText: vi.fn(),
        showInformationMessage: vi.fn(),
        showMessage: vi.fn(),
        infoMessage: vi.fn(),
        fileList: vi.fn(),
        setStatusBarMessage: vi.fn().mockReturnValue({ dispose: vi.fn() }),
        showWarningMessage: vi.fn(),
        showErrorMessage: vi.fn(),
        createTreeView: vi.fn().mockReturnValue({ onDidCollapseElement: vi.fn() }),
        fileToUSSFile: vi.fn(),
        Upload: vi.fn() as any,
        isBinaryFileSync: vi.fn(),
        concatChildNodes: vi.fn(),
        showTextDocument: vi.fn(),
        mockLoadNamedProfile: vi.fn(),
        Utilities: vi.fn() as any,
        isFileTagBinOrAscii: vi.fn(),
        testSession: createISession(),
        testProfile: createValidIProfile(),
        ProgressLocation: vi.fn().mockImplementation(() => {
            return {
                Notification: 15,
            };
        }),
        FileSystemProvider: {
            createDirectory: vi.fn(),
            createLocalDirectory: vi.fn(),
        },
    };

    globalMocks.mockLoadNamedProfile.mockReturnValue(globalMocks.testProfile);
    const profilesForValidation = { status: "active", name: "fake" };

    vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation(globalMocks.FileSystemProvider.createDirectory);
    vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation(globalMocks.FileSystemProvider.createLocalDirectory);
    vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);

    if (!Gui.setStatusBarMessage) {
        (Gui as any).setStatusBarMessage = vi.fn();
    }
    vi.spyOn(Gui, "setStatusBarMessage").mockImplementation(globalMocks.setStatusBarMessage);

    if (!vscode.window.showInformationMessage) {
        (vscode.window as any).showInformationMessage = vi.fn();
    }
    vi.spyOn(vscode.window, "showInformationMessage").mockImplementation(globalMocks.showInformationMessage);

    if (!vscode.window.showInputBox) {
        (vscode.window as any).showInputBox = vi.fn();
    }
    vi.spyOn(vscode.window, "showInputBox").mockImplementation(globalMocks.mockShowInputBox);

    if (!vscode.window.showQuickPick) {
        (vscode.window as any).showQuickPick = vi.fn();
    }
    vi.spyOn(vscode.window, "showQuickPick").mockImplementation(globalMocks.showQuickPick);

    if (!vscode.commands.executeCommand) {
        (vscode.commands as any).executeCommand = vi.fn();
    }
    vi.spyOn(vscode.commands, "executeCommand").mockImplementation(globalMocks.executeCommand);

    if (!vscode.window.showWarningMessage) {
        (vscode.window as any).showWarningMessage = vi.fn();
    }
    vi.spyOn(vscode.window, "showWarningMessage").mockImplementation(globalMocks.showWarningMessage);

    if (!vscode.window.withProgress) {
        (vscode.window as any).withProgress = vi.fn();
    }
    vi.spyOn(vscode.window, "withProgress").mockImplementation(globalMocks.withProgress);

    if (!SharedUtils.concatChildNodes) {
        (SharedUtils as any).concatChildNodes = vi.fn();
    }
    vi.spyOn(SharedUtils, "concatChildNodes").mockImplementation(globalMocks.concatChildNodes);

    globalMocks.Create.uss = globalMocks.uss;

    if (!vscode.window.showOpenDialog) {
        (vscode.window as any).showOpenDialog = vi.fn();
    }
    vi.spyOn(vscode.window, "showOpenDialog").mockImplementation(globalMocks.showOpenDialog);

    if (!vscode.workspace.openTextDocument) {
        (vscode.workspace as any).openTextDocument = vi.fn();
    }
    vi.spyOn(vscode.workspace, "openTextDocument").mockImplementation(globalMocks.openTextDocument);

    globalMocks.Upload.fileToUSSFile = globalMocks.fileToUSSFile;

    if (!vscode.window.showTextDocument) {
        (vscode.window as any).showTextDocument = vi.fn();
    }
    vi.spyOn(vscode.window, "showTextDocument").mockImplementation(globalMocks.showTextDocument);
    vi.spyOn(zosfiles.Download, "ussFile").mockImplementation(globalMocks.ussFile);
    vi.spyOn(zosfiles.Utilities, "renameUSSFile").mockImplementation(globalMocks.renameUSSFile);

    if (!vscode.window.createTreeView) {
        (vscode.window as any).createTreeView = vi.fn();
    }
    vi.spyOn(vscode.window, "createTreeView").mockImplementation(globalMocks.createTreeView);

    globalMocks.Utilities.isFileTagBinOrAscii = globalMocks.isFileTagBinOrAscii;

    if (!vscode.window.showErrorMessage) {
        (vscode.window as any).showErrorMessage = vi.fn();
    }
    vi.spyOn(vscode.window, "showErrorMessage").mockImplementation(globalMocks.showErrorMessage);

    globalMocks.List.fileList = globalMocks.fileList;

    if (!zosfiles.Upload.fileToUSSFile) {
        (zosfiles.Upload as any).fileToUSSFile = vi.fn();
    }
    vi.spyOn(zosfiles.Upload, "fileToUSSFile").mockImplementation(globalMocks.fileToUSSFile);

    if (!isbinaryfile.isBinaryFileSync) {
        (isbinaryfile as any).isBinaryFileSync = vi.fn();
    }
    vi.spyOn(isbinaryfile, "isBinaryFileSync").mockImplementation(globalMocks.isBinaryFileSync);

    if (!Gui.showMessage) {
        (Gui as any).showMessage = vi.fn();
    }
    vi.spyOn(Gui, "showMessage").mockImplementation(globalMocks.showMessage);

    if (!Gui.infoMessage) {
        (Gui as any).infoMessage = vi.fn();
    }
    vi.spyOn(Gui, "infoMessage").mockImplementation(globalMocks.infoMessage);

    globalMocks.Download.ussDir = vi.fn();

    if (!vscode.env.clipboard.writeText) {
        (vscode.env.clipboard as any).writeText = vi.fn();
    }
    vi.spyOn(vscode.env.clipboard, "writeText").mockImplementation(globalMocks.writeText);

    Object.defineProperty(vscode, "ProgressLocation", { value: globalMocks.ProgressLocation, configurable: true });

    if (!vscode.workspace.applyEdit) {
        (vscode.workspace as any).applyEdit = vi.fn();
    }
    vi.spyOn(vscode.workspace, "applyEdit").mockImplementation(vi.fn());
    vi.spyOn(Profiles, "getInstance").mockImplementation(
        vi.fn(() => {
            return {
                allProfiles: [{ name: "firstName" }, { name: "secondName" }],
                defaultProfile: { name: "firstName" },
                type: "zosmf",
                validProfile: Validation.ValidationType.VALID,
                checkCurrentProfile: vi.fn(() => {
                    return profilesForValidation;
                }),
                profilesForValidation: [],
                validateProfiles: vi.fn(),
                loadNamedProfile: globalMocks.mockLoadNamedProfile,
                getProfileInfo: vi.fn().mockResolvedValue({
                    getAllProfiles: vi.fn().mockReturnValue([{ profName: "firstName", profLoc: { osLoc: ["path"] } }]),
                }),
                openConfigFile: vi.fn(),
            } as any;
        })
    );

    (Constants as any).PROFILES_CACHE = Profiles.getInstance();

    Object.defineProperty(ZoweLocalStorage, "globalState", {
        value: {
            get: () => ({ persistence: true, favorites: [], history: [], sessions: ["zosmf"], searchHistory: [], fileHistory: [] }),
            update: vi.fn(),
            keys: () => [],
        },
        configurable: true,
    });

    return globalMocks;
}

describe("USS Action Unit Tests - Function createUSSNode", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            testUSSTree: undefined as unknown as USSTree,
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
            testTreeView: createTreeView(),
            mockCheckCurrentProfile: vi.fn(),
            ussApi: createUssApi(globalMocks.testProfile),
        };
        vi.spyOn(newMocks.ussApi, "fileList").mockResolvedValue({ success: true, apiResponse: { items: [] } } as any);
        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            newMocks.testTreeView
        );
        bindUssApi(newMocks.ussApi);

        return newMocks;
    }

    it("should prompt the user for a location if one is not set on the node", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.mockShowInputBox.mockResolvedValueOnce("/u/myuser/");
        globalMocks.mockShowInputBox.mockResolvedValueOnce("folderName");
        const refreshProviderMock = vi.spyOn(SharedActions, "refreshProvider").mockImplementation((() => undefined) as any);
        const createApiMock = vi.spyOn(blockMocks.ussApi, "create").mockImplementation((() => undefined) as any);
        blockMocks.ussNode.getParent().fullPath = "";

        await USSActions.createUSSNode(blockMocks.ussNode.getParent(), blockMocks.testUSSTree, "directory");
        expect(createApiMock).toHaveBeenCalledWith("/u/myuser/folderName", "directory");
        expect(refreshProviderMock).toHaveBeenCalled();
        createApiMock.mockRestore();
    });
    it("caches the parent directories before creating a directory and fires a Created event", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.mockShowInputBox.mockResolvedValueOnce("/u/myuser/");
        globalMocks.mockShowInputBox.mockResolvedValueOnce("folderName");
        vi.spyOn(SharedActions, "refreshProvider").mockImplementation((() => undefined) as any);
        const createApiMock = vi.spyOn(blockMocks.ussApi, "create").mockImplementation((() => undefined) as any);
        const createParentsSpy = vi.spyOn(UssFSProvider.instance, "createParentDirectories").mockImplementation((() => undefined) as any);
        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValue(false);
        const fireSoonSpy = vi.spyOn(UssFSProvider.instance, "fireSoon").mockImplementation((() => undefined) as any);
        blockMocks.ussNode.getParent().fullPath = "";

        await USSActions.createUSSNode(blockMocks.ussNode.getParent(), blockMocks.testUSSTree, "directory");
        expect(createParentsSpy).toHaveBeenCalled();
        expect(createParentsSpy.mock.invocationCallOrder[0]).toBeLessThan(createApiMock.mock.invocationCallOrder[0]);
        expect(fireSoonSpy).toHaveBeenCalledWith(expect.objectContaining({ type: vscode.FileChangeType.Created }));
        createApiMock.mockRestore();
    });

    it("returns early if a location was never provided", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.mockShowInputBox.mockResolvedValueOnce(undefined);
        const createApiMock = vi.spyOn(blockMocks.ussApi, "create").mockImplementation((() => undefined) as any);
        blockMocks.ussNode.getParent().fullPath = "";

        await USSActions.createUSSNode(blockMocks.ussNode.getParent(), blockMocks.testUSSTree, "directory");
        expect(createApiMock).not.toHaveBeenCalled();
        createApiMock.mockRestore();
    });

    it("handles trailing slashes in the location", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.mockShowInputBox.mockResolvedValueOnce("/u/myuser/aDir/");
        globalMocks.mockShowInputBox.mockResolvedValueOnce("testFile.txt");
        const createApiMock = vi.spyOn(blockMocks.ussApi, "create").mockImplementation((() => undefined) as any);
        const refreshProviderMock = vi.spyOn(SharedActions, "refreshProvider").mockImplementation((() => undefined) as any);
        blockMocks.ussNode.getParent().fullPath = "";

        await USSActions.createUSSNode(blockMocks.ussNode.getParent(), blockMocks.testUSSTree, "file");
        expect(createApiMock).toHaveBeenCalledWith("/u/myuser/aDir/testFile.txt", "file");
        expect(refreshProviderMock).toHaveBeenCalled();
        createApiMock.mockRestore();
        refreshProviderMock.mockRestore();
    });

    it("Tests if createUSSNode is executed successfully with Unverified profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    checkCurrentProfile: blockMocks.mockCheckCurrentProfile.mockResolvedValueOnce({
                        name: globalMocks.testProfile.name,
                        status: "unverified",
                    }),
                    loadNamedProfile: globalMocks.mockLoadNamedProfile,
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });
        globalMocks.mockShowInputBox.mockReturnValueOnce("USSFolder");
        const refreshProviderMock = vi.spyOn(SharedActions, "refreshProvider").mockImplementation((() => undefined) as any);
        const createApiMock = vi.spyOn(blockMocks.ussApi, "create").mockImplementation((() => undefined) as any);

        await USSActions.createUSSNode(blockMocks.ussNode.getParent(), blockMocks.testUSSTree, "directory");
        expect(refreshProviderMock).toHaveBeenCalled();
        expect(createApiMock).toHaveBeenCalled();
        expect(blockMocks.testUSSTree.refreshElement).toHaveBeenCalled();
        createApiMock.mockRestore();
    });

    it("Tests that createUSSNode does not execute if node name was not entered", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.mockShowInputBox.mockReturnValueOnce("");

        await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "file");
        expect(blockMocks.testUSSTree.refresh).not.toHaveBeenCalled();
        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(0);
    });

    it("Tests that createUSSNode is executed successfully", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const testProfile = createIProfile();
        const ussApi = ZoweExplorerApiRegister.getUssApi(testProfile);
        const getUssApiMock = vi.fn().mockReturnValue(ussApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);
        const createSpy = vi.spyOn(ussApi, "create").mockResolvedValue({} as any);
        createSpy.mockClear();

        blockMocks.ussNode.contextValue = Constants.USS_BINARY_FILE_CONTEXT;
        blockMocks.ussNode.fullPath = "/test/path";

        globalMocks.mockShowInputBox.mockReturnValueOnce("testFile");
        vi.spyOn(blockMocks.testTreeView, "reveal").mockReturnValueOnce(new Promise((resolve) => resolve(null)));

        vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValueOnce([]);

        await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "file");
        expect(createSpy).toHaveBeenCalledWith("/test/path/testFile", "file");
    });

    it("Tests that createUSSNode refreshes the equivalent node (favorite/non-favorite)", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const testProfile = createIProfile();
        const ussApi = ZoweExplorerApiRegister.getUssApi(testProfile);
        const getUssApiMock = vi.fn().mockReturnValue(ussApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);
        const createSpy = vi.spyOn(ussApi, "create").mockResolvedValue({} as any);
        createSpy.mockClear();

        blockMocks.ussNode.contextValue = Constants.USS_BINARY_FILE_CONTEXT;
        blockMocks.ussNode.fullPath = "/test/path";

        globalMocks.mockShowInputBox.mockReturnValueOnce("testFile");
        vi.spyOn(blockMocks.testTreeView, "reveal").mockReturnValueOnce(new Promise((resolve) => resolve(null)));
        const refreshElemSpy = vi.spyOn(blockMocks.testUSSTree as unknown as any, "refreshElement");
        vi.spyOn(blockMocks.testUSSTree as unknown as any, "findEquivalentNode").mockReturnValueOnce(blockMocks.ussNode);

        vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValueOnce([]);

        await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "file");
        expect(createSpy).toHaveBeenCalledWith("/test/path/testFile", "file");
        expect(refreshElemSpy).toHaveBeenCalled();
    });

    it("Tests that createUSSNode prompts for replacement if the node already exists and handles replacement", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const testProfile = createIProfile();
        const ussApi = ZoweExplorerApiRegister.getUssApi(testProfile);
        const getUssApiMock = vi.fn().mockReturnValue(ussApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);

        const fileListSpy = vi.spyOn(ussApi, "fileList").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [{ name: "testFile", mode: "-rw-r--r--" }],
            },
        } as any);
        const createSpy = vi.spyOn(ussApi, "create").mockResolvedValue({} as any);
        createSpy.mockClear();

        blockMocks.ussNode.contextValue = Constants.USS_BINARY_FILE_CONTEXT;
        blockMocks.ussNode.fullPath = "/test/path";

        globalMocks.mockShowInputBox.mockReturnValueOnce("testFile");

        // Mock the user clicking "Replace"
        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Replace");

        vi.spyOn(blockMocks.testTreeView, "reveal").mockReturnValueOnce(new Promise((resolve) => resolve(null)));
        vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValueOnce([]);

        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry");
        const fireSoonSpy = vi.spyOn(UssFSProvider.instance, "fireSoon");
        const writeFileSpy = vi.spyOn(vscode.workspace.fs, "writeFile").mockResolvedValueOnce();

        await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "file");

        expect(fileListSpy).toHaveBeenCalledWith("/test/path");
        expect(showMessageSpy).toHaveBeenCalled();
        expect(createEntrySpy).toHaveBeenCalled();
        expect(fireSoonSpy).toHaveBeenCalled();
        expect(createSpy).not.toHaveBeenCalled(); // Since we are replacing, create shouldn't be called
        expect(writeFileSpy).toHaveBeenCalled();
    });

    it("Tests that createUSSNode prompts for replacement if the node already exists and handles cancellation", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const testProfile = createIProfile();
        const ussApi = ZoweExplorerApiRegister.getUssApi(testProfile);
        const getUssApiMock = vi.fn().mockReturnValue(ussApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);

        const fileListSpy = vi.spyOn(ussApi, "fileList").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [{ name: "testFile", mode: "-rw-r--r--" }],
            },
        } as any);
        const createSpy = vi.spyOn(ussApi, "create").mockResolvedValue({} as any);
        createSpy.mockClear();

        blockMocks.ussNode.contextValue = Constants.USS_BINARY_FILE_CONTEXT;
        blockMocks.ussNode.fullPath = "/test/path";

        globalMocks.mockShowInputBox.mockReturnValueOnce("testFile");

        // Mock the user clicking "Cancel"
        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Cancel");

        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry");
        const fireSoonSpy = vi.spyOn(UssFSProvider.instance, "fireSoon");
        const writeFileSpy = vi.spyOn(vscode.workspace.fs, "writeFile").mockResolvedValueOnce();
        createEntrySpy.mockClear();
        fireSoonSpy.mockClear();
        writeFileSpy.mockClear();

        await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "file");

        expect(fileListSpy).toHaveBeenCalledWith("/test/path");
        expect(showMessageSpy).toHaveBeenCalled();
        expect(createEntrySpy).not.toHaveBeenCalled(); // Cancelled - no optimistic entry creation
        expect(fireSoonSpy).not.toHaveBeenCalled(); // Cancelled - no notification
        expect(createSpy).not.toHaveBeenCalled(); // Cancelled
        expect(writeFileSpy).not.toHaveBeenCalled(); // Cancelled
    });

    it("Tests that createUSSNode fails if an error is thrown", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const ussApi = vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockImplementationOnce(() => {
            throw Error("Test error");
        });
        globalMocks.mockShowInputBox.mockReturnValueOnce("USSFolder");

        let testError;
        try {
            await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "file");
        } catch (err) {
            testError = err;
        }

        expect(testError?.message).toEqual("Test error");
        ussApi.mockRestore();
    });

    it("Tests that only the child node is refreshed when createUSSNode() is called on a child node", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.mockShowInputBox.mockReturnValueOnce("USSFolder");
        const refreshAllSpy = vi.spyOn(SharedActions, "refreshAll");
        refreshAllSpy.mockRestore();

        await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "folder");
        expect(blockMocks.testUSSTree.refreshElement).toHaveBeenCalled();
        expect(refreshAllSpy).not.toHaveBeenCalled();
    });

    it("Tests that the error is handled if createUSSNode is unsuccessful", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowInputBox.mockReturnValueOnce("USSFolder");
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling");

        // Simulate unsuccessful api call
        const createMock = vi.spyOn(blockMocks.ussApi, "create").mockImplementationOnce(async (ussPath, type, mode) => {
            throw new Error();
        });

        await expect(USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "folder")).rejects.toThrow();
        expect(errorHandlingSpy).toHaveBeenCalledTimes(1);
        createMock.mockRestore();
    });

    it("Tests that createUSSNode cache cleanup functionality exists and works correctly", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const testProfile = createIProfile();
        const ussApi = ZoweExplorerApiRegister.getUssApi(testProfile);
        const getUssApiMock = vi.fn().mockReturnValue(ussApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);

        const fileListSpy = vi.spyOn(ussApi, "fileList").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [{ name: "testFile", mode: "-rw-r--r--" }],
            },
        } as any);

        blockMocks.ussNode.contextValue = Constants.USS_BINARY_FILE_CONTEXT;
        blockMocks.ussNode.fullPath = "/test/path";
        globalMocks.mockShowInputBox.mockReturnValueOnce("testFile");

        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Replace");
        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry");
        const fireSoonSpy = vi.spyOn(UssFSProvider.instance, "fireSoon");
        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValue(false);

        await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "file");

        expect(fileListSpy).toHaveBeenCalledWith("/test/path");
        expect(showMessageSpy).toHaveBeenCalled();
        expect(createEntrySpy).toHaveBeenCalled();
        expect(fireSoonSpy).toHaveBeenCalled();
    });

    it("Tests that createUSSNode does not clean up cache entry when operations outside try-catch fail", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const testProfile = createIProfile();
        const ussApi = ZoweExplorerApiRegister.getUssApi(testProfile);
        const getUssApiMock = vi.fn().mockReturnValue(ussApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);

        const fileListSpy = vi.spyOn(ussApi, "fileList").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [{ name: "testDir", mode: "drwxr-xr-x" }],
            },
        } as any);

        blockMocks.ussNode.contextValue = Constants.USS_DIR_CONTEXT;
        blockMocks.ussNode.fullPath = "/test/path";
        globalMocks.mockShowInputBox.mockReturnValueOnce("testDir");

        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Replace");
        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry");
        const fireSoonSpy = vi.spyOn(UssFSProvider.instance, "fireSoon");
        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValue(false);

        const mockParent = {
            entries: new Map([["testDir", { name: "testDir" }]]),
            size: 1,
        };
        const lookupParentDirectorySpy = vi.spyOn(UssFSProvider.instance, "lookupParentDirectory").mockReturnValue(mockParent as any);

        vi.spyOn(blockMocks.ussNode, "getChildren").mockRejectedValueOnce(new Error("getChildren failed"));

        let testError;
        try {
            await USSActions.createUSSNode(blockMocks.ussNode, blockMocks.testUSSTree, "directory");
        } catch (err) {
            testError = err;
        }

        expect(fileListSpy).toHaveBeenCalledWith("/test/path");
        expect(showMessageSpy).toHaveBeenCalled();
        expect(createEntrySpy).toHaveBeenCalled();
        expect(fireSoonSpy).toHaveBeenCalled();
        expect(testError?.message).toEqual("getChildren failed");

        expect(lookupParentDirectorySpy).not.toHaveBeenCalled();
        expect(mockParent.entries.has("testDir")).toBe(true);
        expect(mockParent.size).toBe(1);
    });
});

describe("USS Action Unit Tests - Function refreshUSSInTree", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            testUSSTree: null,
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
        };
        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            createTreeView()
        );

        return newMocks;
    }
    it("should make the call to refresh the specified node within the USS tree", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        await USSActions.refreshUSSInTree(blockMocks.ussNode, blockMocks.testUSSTree);

        expect(blockMocks.testUSSTree.refreshElement).toHaveBeenCalledWith(blockMocks.ussNode);
    });
});

describe("USS Action Unit Tests - Function deleteFromDisk", () => {
    it("should call unlink if file exists", () => {
        (fs.existsSync as any) = vi.fn<ReturnType<typeof fs.existsSync>, Parameters<typeof fs.existsSync>>((_filePath: string) => {
            return true;
        });
        (fs.unlinkSync as any) = vi.fn<ReturnType<typeof fs.unlinkSync>, Parameters<typeof fs.unlinkSync>>((_filePath: string) => {
            // do nothing
        });

        USSActions.deleteFromDisk(null, "some/where/that/exists");

        expect(fs.existsSync).toHaveBeenCalledTimes(1);
        expect(fs.unlinkSync).toHaveBeenCalledTimes(1);
    });

    it("should call not unlink if file doesn't exist", () => {
        (fs.existsSync as any) = vi.fn<ReturnType<typeof fs.existsSync>, Parameters<typeof fs.existsSync>>((_filePath: string) => {
            return false;
        });
        (fs.unlinkSync as any) = vi.fn<ReturnType<typeof fs.unlinkSync>, Parameters<typeof fs.unlinkSync>>((_filePath: string) => {
            // do nothing
        });

        USSActions.deleteFromDisk(null, "some/where/that/does/not/exist");

        expect(fs.existsSync).toHaveBeenCalledTimes(1);
        expect(fs.unlinkSync).toHaveBeenCalledTimes(0);
    });

    it("should catch the error when thrown", () => {
        vi.spyOn(fs, "existsSync").mockReturnValue(true);
        vi.spyOn(fs, "unlinkSync").mockImplementation(() => {
            throw new Error();
        });
        const warnSpy = vi.spyOn(ZoweLogger, "warn");
        USSActions.deleteFromDisk(null, "some/where/that/does/not/exist");
        expect(warnSpy).toHaveBeenCalledTimes(1);
        warnSpy.mockRestore();
    });
});

describe("USS Action Unit Tests - Function copyPath", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
        };

        return newMocks;
    }

    it("should copy the node's full path to the system clipboard", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        await USSActions.copyPath(blockMocks.ussNode);
        expect(globalMocks.writeText).toHaveBeenCalledWith(blockMocks.ussNode.fullPath);
    });
});

describe("USS Action Unit Tests - Functions uploadDialog & uploadFile", () => {
    function createBlockMocks(globalMocks) {
        Object.defineProperty(vscode.window, "withProgress", {
            value: vi.fn().mockImplementation((progLocation, callback) => {
                const progress = {
                    report: vi.fn(),
                };
                const token = {
                    isCancellationRequested: false,
                    onCancellationRequested: vi.fn(),
                };
                return callback(progress, token);
            }),
            configurable: true,
        });
        const newMocks = {
            node: null,
            mockGetEtag: null,
            testUSSTree: null,
            testResponse: createFileResponse({ items: [] }),
            testDoc: createTextDocument(path.normalize("/sestest/tmp/foo.txt")),
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
        };

        newMocks.node = new ZoweUSSNode({
            label: "u/myuser/testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: newMocks.ussNode,
            parentPath: "/",
        });
        newMocks.ussNode.children.push(newMocks.node);
        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            createTreeView()
        );
        newMocks.mockGetEtag = vi.spyOn(newMocks.node, "getEtag").mockImplementation(() => "123");

        return newMocks;
    }

    it("Tests that uploadDialog() works for non-binary file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.openTextDocument.mockResolvedValue(blockMocks.testDoc);
        const fileUri = { fsPath: "/tmp/foo.txt" };
        globalMocks.showOpenDialog.mockReturnValue([fileUri]);

        await USSActions.uploadDialog(blockMocks.ussNode, blockMocks.testUSSTree, false);
        expect(globalMocks.showOpenDialog).toHaveBeenCalled();
        expect(globalMocks.openTextDocument).toHaveBeenCalled();
        expect(blockMocks.testUSSTree.refreshElement).toHaveBeenCalledWith(blockMocks.ussNode);
    });

    it("Tests that uploadDialog() works for binary file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.openTextDocument.mockResolvedValue(blockMocks.testDoc);
        const fileUri = { fsPath: "/tmp/foo.zip" };
        globalMocks.showOpenDialog.mockReturnValue([fileUri]);

        await USSActions.uploadDialog(blockMocks.ussNode, blockMocks.testUSSTree, true);
        expect(globalMocks.showOpenDialog).toHaveBeenCalled();
        expect(blockMocks.testUSSTree.refreshElement).toHaveBeenCalledWith(blockMocks.ussNode);
    });

    it("shouldn't call upload dialog and not upload file if selection is empty", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.showOpenDialog.mockReturnValue(undefined);
        await USSActions.uploadDialog(blockMocks.ussNode, blockMocks.testUSSTree, true);
        expect(globalMocks.showOpenDialog).toHaveBeenCalled();
        expect(globalMocks.showMessage.mock.calls.map((call) => call[0])).toEqual(["Operation cancelled"]);
    });

    it("Tests that uploadDialog() throws an error successfully", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.openTextDocument.mockResolvedValue(blockMocks.testDoc);
        globalMocks.mockShowInputBox.mockReturnValueOnce("new name");
        globalMocks.fileToUSSFile.mockImplementationOnce(() => {
            throw Error("testError");
        });
        const fileUri = { fsPath: "/tmp/foo.txt" };
        globalMocks.showOpenDialog.mockReturnValue([fileUri]);
        globalMocks.isBinaryFileSync.mockReturnValueOnce(false);

        try {
            await USSActions.uploadDialog(blockMocks.ussNode, blockMocks.testUSSTree, false);
        } catch (err) {
            // prevent exception from failing test
        }
        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(1);
    });
});

describe("USS Action Unit Tests - function uploadFile", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            node: null,
            testUSSTree: null,
            getMvsApiMock: vi.fn(),
            testResponse: createFileResponse({ etag: "132" }),
            testDoc: createTextDocument(path.normalize("/sestest/tmp/foo.txt")),
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
            mvsApi: ZoweExplorerApiRegister.getMvsApi(globalMocks.testProfile),
        };

        newMocks.node = new ZoweUSSNode({
            label: "u/myuser/testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: newMocks.ussNode,
            parentPath: "/",
        });
        newMocks.ussNode.children.push(newMocks.node);
        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            createTreeView()
        );
        globalMocks.ussFile.mockResolvedValueOnce(newMocks.testResponse);
        globalMocks.withProgress.mockImplementation((progLocation, callback) => callback());
        newMocks.getMvsApiMock.mockReturnValue(newMocks.mvsApi);
        ZoweExplorerApiRegister.getMvsApi = newMocks.getMvsApiMock.bind(ZoweExplorerApiRegister);

        return newMocks;
    }

    it("Tests upload file works with new API method", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const putContent = vi.fn();
        ZoweExplorerApiRegister.getUssApi = vi.fn<any, Parameters<typeof ZoweExplorerApiRegister.getUssApi>>(
            (_profile: imperative.IProfileLoaded) => {
                return {
                    putContent,
                };
            }
        );

        await USSActions.uploadFile(blockMocks.ussNode, { fileName: "madeup" } as any);
        expect(ZoweExplorerApiRegister.getUssApi(null).putContent).toHaveBeenCalled();
    });
});

describe("USS Action Unit Tests - upload with encoding", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            withProgress: vi.spyOn(vscode.window, "withProgress").mockImplementation((progLocation, callback) => {
                const progress = { report: vi.fn() };
                const token = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
                return callback(progress, token);
            }),
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
            testUSSTree: null as unknown as USSTree,
        };
        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            createTreeView()
        );
        return newMocks;
    }

    afterEach(() => {
        vi.resetAllMocks();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("uploadDialogWithEncoding returns early if node is not a directory", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const infoMessageSpy = vi.spyOn(Gui, "infoMessage");
        const fileNode = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.USS_TEXT_FILE_CONTEXT,
            parentNode: blockMocks.ussNode,
            parentPath: blockMocks.ussNode.fullPath,
        });
        await USSActions.uploadDialogWithEncoding(fileNode, blockMocks.testUSSTree);
        expect(infoMessageSpy).toHaveBeenCalledWith("This action is only supported for USS directories.");
    });

    it("uploadDialogWithEncoding returns early if promptForUploadEncoding returns falsy value", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValueOnce(undefined);
        const showOpenDialogSpy = vi.spyOn(Gui, "showOpenDialog");
        await USSActions.uploadDialogWithEncoding(blockMocks.ussNode, blockMocks.testUSSTree);
        expect(showOpenDialogSpy).not.toHaveBeenCalled();
    });

    it("uploadDialogWithEncoding returns early if showOpenDialog returns falsy value", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const showProgressSpy = vi.spyOn(Gui, "withProgress");
        const showOpenDialogSpy = vi.spyOn(Gui, "showOpenDialog");
        const promptForUploadEncodingMock = vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValueOnce({ kind: "binary" });
        await USSActions.uploadDialogWithEncoding(blockMocks.ussNode, blockMocks.testUSSTree);
        expect(showOpenDialogSpy).toHaveBeenCalled();
        expect(showProgressSpy).not.toHaveBeenCalled();
        expect(promptForUploadEncodingMock).toHaveBeenCalled();
        expect(promptForUploadEncodingMock).toHaveBeenCalledWith(blockMocks.ussNode.getProfile(), blockMocks.ussNode.fullPath);
    });

    it("uploadDialogWithEncoding uploads as binary when binary is selected", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "binary" } as any);
        const fileUri = { fsPath: "/tmp/foo.zip" } as any;
        globalMocks.showOpenDialog.mockReturnValue([fileUri]);
        const uploadBinarySpy = vi.spyOn(USSActions, "uploadBinaryFile").mockResolvedValue();

        await USSActions.uploadDialogWithEncoding(blockMocks.ussNode, blockMocks.testUSSTree);

        expect(SharedUtils.promptForUploadEncoding).toHaveBeenCalled();
        expect(globalMocks.showOpenDialog).toHaveBeenCalled();
        expect(uploadBinarySpy).toHaveBeenCalledWith(blockMocks.ussNode, fileUri.fsPath);
        expect(blockMocks.testUSSTree.refreshElement).toHaveBeenCalledWith(blockMocks.ussNode);
    });

    it("uploadDialogWithEncoding uploads as text/other when a codepage is selected", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "other", codepage: "IBM-1047" } as any);
        const fileUri = { fsPath: "/tmp/foo.txt" } as any;
        globalMocks.showOpenDialog.mockReturnValue([fileUri]);
        const openDoc = createTextDocument(path.normalize("/tmp/foo.txt"));
        globalMocks.openTextDocument.mockResolvedValue(openDoc);
        const uploadWithEncSpy = vi.spyOn(USSActions, "uploadFileWithEncoding").mockResolvedValue();

        await USSActions.uploadDialogWithEncoding(blockMocks.ussNode, blockMocks.testUSSTree);

        expect(SharedUtils.promptForUploadEncoding).toHaveBeenCalled();
        expect(globalMocks.openTextDocument).toHaveBeenCalled();
        expect(uploadWithEncSpy).toHaveBeenCalledWith(blockMocks.ussNode, openDoc, { kind: "other", codepage: "IBM-1047" });
        expect(blockMocks.testUSSTree.refreshElement).toHaveBeenCalledWith(blockMocks.ussNode);
    });

    it("uploadFileWithEncoding passes correct options to API for text", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const putContent = vi.fn();
        ZoweExplorerApiRegister.getUssApi = vi.fn<any, Parameters<typeof ZoweExplorerApiRegister.getUssApi>>(() => ({ putContent }) as any);
        const doc = createTextDocument(path.normalize("/tmp/bar.txt"));

        await USSActions.uploadFileWithEncoding(blockMocks.ussNode, doc, { kind: "text" } as any);

        expect(putContent).toHaveBeenCalled();
        const options = putContent.mock.calls[0][2];
        expect(options.binary).toBe(false);
        // encoding should not be set for text
        expect(options.encoding).toBeUndefined();
    });

    it("uploadFileWithEncoding passes correct options to API for other/codepage", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const putContent = vi.fn();
        ZoweExplorerApiRegister.getUssApi = vi.fn<any, Parameters<typeof ZoweExplorerApiRegister.getUssApi>>(() => ({ putContent }) as any);
        const doc = createTextDocument(path.normalize("/tmp/bar.txt"));

        await USSActions.uploadFileWithEncoding(blockMocks.ussNode, doc, { kind: "other", codepage: "ISO8859-1" } as any);

        const options = putContent.mock.calls[0][2];
        expect(options.binary).toBe(false);
        expect(options.encoding).toBe("ISO8859-1");
    });

    it("uploadDialogWithEncoding should handle cancellation", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "binary" } as any);
        const fileUri = { fsPath: "/tmp/foo.zip" } as any;
        globalMocks.showOpenDialog.mockReturnValue([fileUri]);
        const uploadBinarySpy = vi.spyOn(USSActions, "uploadBinaryFile").mockResolvedValue();

        blockMocks.withProgress.mockImplementation((progLocation, callback) => {
            const progress = { report: vi.fn() };
            const token = {
                isCancellationRequested: true, // Simulate cancellation
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });

        await USSActions.uploadDialogWithEncoding(blockMocks.ussNode, blockMocks.testUSSTree);
        expect(uploadBinarySpy).not.toHaveBeenCalled();
    });
});

describe("USS Action Unit Tests - copy file / directory", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            testUSSTree: null as unknown as USSTree,
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
            testTreeView: createTreeView(),
            mockCheckCurrentProfile: vi.fn(),
            ussApi:
                (createUssApi(globalMocks.testProfile) as any) ??
                ({
                    fileList: vi.fn(),
                    copy: vi.fn(),
                    uploadFromBuffer: vi.fn(),
                } as any),
            ussNodes: [] as IZoweUSSTreeNode[],
        };

        const parentNode = new ZoweUSSNode({
            label: "profile",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        newMocks.ussNodes.push(
            new ZoweUSSNode({
                label: "testFile",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode,
                parentPath: "/u/myuser",
                contextOverride: Constants.USS_TEXT_FILE_CONTEXT,
            })
        );
        newMocks.ussNodes.push(
            new ZoweUSSNode({
                label: "testDirectory",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode,
                parentPath: "/u/myuser",
                contextOverride: Constants.USS_DIR_CONTEXT,
            })
        );

        newMocks.ussNodes[0].getChildren = vi.fn().mockResolvedValue([]);
        newMocks.ussNodes[1].getChildren = vi.fn().mockResolvedValue([]);
        newMocks.ussNodes[0].refreshUSS = vi.fn().mockResolvedValue(undefined);
        newMocks.ussNodes[1].refreshUSS = vi.fn().mockResolvedValue(undefined);

        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            newMocks.testTreeView
        );

        return newMocks;
    }

    it("Copy file(s), Directory(s) paths into clipboard", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const getEncodingForFileMock = vi.spyOn(ZoweUSSNode.prototype, "getEncoding").mockReturnValue(undefined as any);
        const fileStructure = JSON.stringify(await USSActions.ussFileStructure(blockMocks.ussNodes));
        await USSActions.copyUssFilesToClipboard(blockMocks.ussNodes);

        expect(globalMocks.writeText).toHaveBeenCalledWith(fileStructure);
        getEncodingForFileMock.mockRestore();
    });

    describe("handling symlinks", () => {
        let sessionNode: ZoweUSSNode;
        let getEncodingSpy: MockInstance;

        function makeNode(label: string, parentPath: string, context: string, children: IZoweUSSTreeNode[] = []): ZoweUSSNode {
            const node = new ZoweUSSNode({
                label,
                collapsibleState: context.startsWith(Constants.USS_DIR_CONTEXT)
                    ? vscode.TreeItemCollapsibleState.Collapsed
                    : vscode.TreeItemCollapsibleState.None,
                parentNode: sessionNode,
                parentPath,
                contextOverride: context,
            });
            node.getChildren = vi.fn().mockResolvedValue(children);
            return node;
        }

        const symlinkDir = Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX;
        const symlinkFile = Constants.USS_TEXT_FILE_CONTEXT + Constants.SYMLINK_SUFFIX;

        beforeEach(() => {
            createGlobalMocks();
            sessionNode = new ZoweUSSNode({
                label: "profile",
                collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
                session: createISession(),
                profile: createIProfile(),
            });
            getEncodingSpy = vi.spyOn(ZoweUSSNode.prototype, "getEncoding").mockReturnValue(undefined as any);
        });

        afterEach(() => {
            getEncodingSpy.mockRestore();
        });

        it("keeps a link inside a copied folder as a flagged entry without following it", async () => {
            const file = makeNode("a.txt", "/u/myuser/projects", Constants.USS_TEXT_FILE_CONTEXT);
            const loop = makeNode("loop", "/u/myuser/projects", symlinkDir);
            const projects = makeNode("projects", "/u/myuser", Constants.USS_DIR_CONTEXT, [file, loop]);
            // Only the first listing returns the cycle, so the test fails rather than running out of memory if links are followed
            loop.getChildren = vi.fn().mockResolvedValueOnce([file, loop]).mockResolvedValue([]);

            const structure = await USSActions.ussFileStructure([projects]);

            expect(loop.getChildren).not.toHaveBeenCalled();
            const [fileEntry, linkEntry] = structure.children[0].children;
            expect(fileEntry.isUnfollowedSymlink).toBeUndefined();
            expect(linkEntry).toEqual(
                expect.objectContaining({
                    baseName: "loop",
                    ussPath: "/u/myuser/projects/loop",
                    type: USSFileStructure.UssFileType.Directory,
                    isUnfollowedSymlink: true,
                })
            );
            expect(linkEntry.children).toBeUndefined();
        });

        it("keeps a link to a file inside a copied folder as a flagged entry", async () => {
            const fileLink = makeNode("link.txt", "/u/myuser/projects", symlinkFile);
            const projects = makeNode("projects", "/u/myuser", Constants.USS_DIR_CONTEXT, [fileLink]);

            const structure = await USSActions.ussFileStructure([projects]);

            expect(structure.children[0].children[0]).toEqual(
                expect.objectContaining({
                    ussPath: "/u/myuser/projects/link.txt",
                    type: USSFileStructure.UssFileType.File,
                    isUnfollowedSymlink: true,
                })
            );
        });

        it("still copies through real sub-folders", async () => {
            const inner = makeNode("b.txt", "/u/myuser/projects/sub", Constants.USS_TEXT_FILE_CONTEXT);
            const sub = makeNode("sub", "/u/myuser/projects", Constants.USS_DIR_CONTEXT, [inner]);
            const projects = makeNode("projects", "/u/myuser", Constants.USS_DIR_CONTEXT, [sub]);

            const structure = await USSActions.ussFileStructure([projects]);

            expect(structure.children[0].children[0].baseName).toBe("sub");
            expect(structure.children[0].children[0].children.map((child) => child.baseName)).toEqual(["b.txt"]);
        });

        it("follows a selected link to a folder, but flags the links inside it", async () => {
            const file = makeNode("a.txt", "/u/myuser/linked", Constants.USS_TEXT_FILE_CONTEXT);
            const parentLink = makeNode("up", "/u/myuser/linked", symlinkDir);
            const linked = makeNode("linked", "/u/myuser", symlinkDir, [file, parentLink]);

            const structure = await USSActions.ussFileStructure([linked]);

            expect(structure.children[0].type).toBe(USSFileStructure.UssFileType.Directory);
            expect(structure.children[0].isUnfollowedSymlink).toBeUndefined();
            expect(structure.children[0].children.map((child) => [child.baseName, child.isUnfollowedSymlink])).toEqual([
                ["a.txt", undefined],
                ["up", true],
            ]);
            expect(parentLink.getChildren).not.toHaveBeenCalled();
        });

        it("copies a selected link to a file as a file", async () => {
            const fileLink = makeNode("link.txt", "/u/myuser", symlinkFile);

            const structure = await USSActions.ussFileStructure([fileLink]);

            expect(structure.children[0].type).toBe(USSFileStructure.UssFileType.File);
            expect(structure.children[0].isUnfollowedSymlink).toBeUndefined();
        });

        it("does not warn about links when copying, since most pastes copy them as links", async () => {
            const loop = makeNode("loop", "/u/myuser/projects", symlinkDir);
            const projects = makeNode("projects", "/u/myuser", Constants.USS_DIR_CONTEXT, [loop]);
            const warningSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);

            await USSActions.copyUssFilesToClipboard([projects]);

            expect(warningSpy).not.toHaveBeenCalled();
            warningSpy.mockRestore();
        });
    });

    it("Has the proper responses for toSameSession in UssFileUtils", () => {
        // Test toSameSession where one of the files has a diff LPAR
        let isSameSession = USSFileStructure.UssFileUtils.toSameSession(
            {
                localUri: vscode.Uri.file("C:/some/local/path"),
                ussPath: "/z/SOMEUSER/path",
                baseName: "<ROOT>",
                children: [],
                sessionName: "session1",
                type: USSFileStructure.UssFileType.Directory,
            },
            "diffSessionLPAR"
        );
        expect(isSameSession).toBe(false);

        // Test toSameSession where the LPAR is the same, and the file node has no children
        isSameSession = USSFileStructure.UssFileUtils.toSameSession(
            {
                localUri: vscode.Uri.file("C:/some/local/path"),
                ussPath: "/z/SOMEUSER/path",
                baseName: "<ROOT>",
                children: [],
                sessionName: "session1",
                type: USSFileStructure.UssFileType.Directory,
            },
            "session1"
        );
        expect(isSameSession).toBe(true);
    });

    it("paste calls relevant function in FileSystemProvider", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const rootTree: USSFileStructure.UssFileTree = {
            children: [],
            baseName: blockMocks.ussNodes[1].getLabel() as string,
            ussPath: "/",
            sessionName: blockMocks.ussNode.getLabel() as string,
            type: USSFileStructure.UssFileType.Directory,
            localUri: blockMocks.ussNodes[1].resourceUri,
        };

        const copySpy = vi.spyOn(UssFSProvider.instance, "copy").mockImplementation((() => undefined) as any);
        await blockMocks.ussNodes[1].paste(blockMocks.ussNodes[1].resourceUri, { tree: rootTree, api: { copy: vi.fn(), fileList: vi.fn() } });
        expect(copySpy).toHaveBeenCalled();
    });

    it("paste throws an error if required APIs are not available", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const rootTree: USSFileStructure.UssFileTree = {
            children: [],
            baseName: blockMocks.ussNodes[1].getLabel() as string,
            ussPath: "/",
            sessionName: blockMocks.ussNode.getLabel() as string,
            type: USSFileStructure.UssFileType.Directory,
        };

        const apiMissingCopyMethods: any = { fileList: vi.fn() };
        try {
            await blockMocks.ussNodes[1].paste(blockMocks.ussNodes[1].resourceUri, { tree: rootTree, api: apiMissingCopyMethods });
        } catch (err) {
            expect(err).toBeDefined();
            expect(err.message).toBe("Required API functions for pasting (fileList and copy/uploadFromBuffer) were not found.");
        }
    });

    it("tests copyUssFiles executed successfully via context menu with selected nodes", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        await USSActions.copyUssFiles(blockMocks.ussNode, null, blockMocks.testUSSTree);
        expect(SharedUtils.getSelectedNodeList(blockMocks.ussNode, null)).toEqual([blockMocks.ussNode]);
    });
    it("tests copyUssFiles executed successfully via quick keys with selected nodes", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        await USSActions.copyUssFiles(null, null, blockMocks.testUSSTree);
        expect(SharedUtils.getSelectedNodeList(blockMocks.ussNode, null)).toEqual([blockMocks.ussNode]);
    });

    it("tests pasteUss executed successfully with selected nodes", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        await USSActions.pasteUss(blockMocks.testUSSTree, blockMocks.ussNodes[0]);
        expect(SharedUtils.getSelectedNodeList(blockMocks.ussNode, null)).toEqual([blockMocks.ussNode]);
    });
    it("tests pasteUss executed successfully with one node", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const parent = blockMocks.testUSSTree.getTreeView();
        parent.selection = blockMocks.ussNodes[0];
        vi.spyOn(USSActions, "copyUssFilesToClipboard").mockResolvedValueOnce();
        await USSActions.pasteUss(blockMocks.testUSSTree, blockMocks.ussNodes[0]);
        expect(SharedUtils.getSelectedNodeList(blockMocks.ussNode, null)).toEqual([blockMocks.ussNode]);
    });
    it("tests pasteUss returns early if APIs are not supported", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const testNode = blockMocks.ussNodes[0];
        testNode.copyUssFile = testNode.pasteUssTree = null;
        const infoMessageSpy = vi.spyOn(Gui, "infoMessage");
        await USSActions.pasteUss(blockMocks.testUSSTree, testNode);
        expect(infoMessageSpy).toHaveBeenCalledWith("The paste operation is not supported for this node.");
        infoMessageSpy.mockRestore();
    });
});

describe("USS Action Unit Tests - function deleteUSSFilesPrompt", () => {
    const globalMocks = createGlobalMocks();
    const testUSSTree = createUSSTree(
        [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
        [createUSSNode(globalMocks.testSession, createIProfile())],
        createTreeView()
    );
    beforeEach(() => {
        Object.defineProperty(vscode.workspace, "getConfiguration", {
            value: vi.fn().mockReturnValue({ get: (_key: string, defaultVal: any) => defaultVal }),
            configurable: true,
        });
    });
    it("should call deleteUSSNode with false if confirmed", async () => {
        const testNode = createUSSNode(createISession(), createIProfile());
        const nodes = [createUSSNode(createISession(), createIProfile())];
        const deleteUSSNodeSpy = vi.spyOn(ZoweUSSNode.prototype, "deleteUSSNode");
        vi.spyOn(Gui, "warningMessage").mockReturnValue(Promise.resolve("Delete"));
        testUSSTree.getTreeView = vi.fn().mockReturnValue({ selection: [] });
        await USSActions.deleteUSSFilesPrompt(testNode, nodes, testUSSTree);
        expect(deleteUSSNodeSpy).toHaveBeenCalledWith(testUSSTree, "", false);
    });
    it("should call deleteUSSNode with true if cancelled", async () => {
        const testNode = createUSSNode(createISession(), createIProfile());
        const nodes = [createUSSNode(createISession(), createIProfile())];
        const deleteUSSNodeSpy = vi.spyOn(ZoweUSSNode.prototype, "deleteUSSNode");
        vi.spyOn(Gui, "warningMessage").mockReturnValue(Promise.resolve("Cancel"));
        await USSActions.deleteUSSFilesPrompt(testNode, nodes, testUSSTree);
        expect(deleteUSSNodeSpy).toHaveBeenCalledWith(testUSSTree, "", true);
    });
    it("should call getTreeView if nodes are empty", async () => {
        const getTreeViewSpy = vi.spyOn(testUSSTree, "getTreeView");
        const deleteUSSNodeSpy = vi.spyOn(ZoweUSSNode.prototype, "deleteUSSNode");
        vi.spyOn(Gui, "warningMessage").mockReturnValue(Promise.resolve("Delete"));
        await USSActions.deleteUSSFilesPrompt(null, null, testUSSTree);
        expect(getTreeViewSpy).toHaveBeenCalled();
        expect(deleteUSSNodeSpy).toHaveBeenCalledWith(testUSSTree, "", false);
    });
});

describe("USS Action Unit Tests - function refreshDirectory", () => {
    const globalMocks = createGlobalMocks();
    const testUSSTree = createUSSTree(
        [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
        [createUSSNode(globalMocks.testSession, createIProfile())],
        createTreeView()
    );
    const testNode = createUSSNode(createISession(), createIProfile());

    it("should call refreshElement with node passed in", async () => {
        vi.spyOn(testNode, "getChildren").mockImplementation((() => undefined) as any);
        const refreshElementSpy = vi.spyOn(testUSSTree, "refreshElement");
        await expect(USSActions.refreshDirectory(testNode, testUSSTree)).resolves.not.toThrow();
        expect(refreshElementSpy).toHaveBeenCalledTimes(1);
        expect(refreshElementSpy).toHaveBeenCalledWith(testNode);
    });

    it("should call errorHandling when error is thrown", async () => {
        vi.spyOn(testNode, "getChildren").mockImplementation(() => {
            throw new Error();
        });
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockImplementation((() => undefined) as any);
        await expect(USSActions.refreshDirectory(testNode, testUSSTree)).resolves.not.toThrow();
        expect(errorHandlingSpy).toHaveBeenCalledTimes(1);
    });
});

describe("USS Action Unit Tests - function editAttributes", () => {
    it("makes an instance of AttributeView", () => {
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValueOnce({
            updateAttributes: vi.fn(),
        } as any);
        const view = USSActions.editAttributes(
            {
                extensionPath: "/a/b/c",
            } as any,
            {} as IZoweTree<IZoweUSSTreeNode>,
            { label: "some/node", getProfile: vi.fn() } as unknown as IZoweUSSTreeNode
        );
        expect(view).toBeInstanceOf(USSAttributeView);
    });
});

describe("USS Action Unit Tests - function copyRelativePath", () => {
    it("copies the correct path for a USS file", async () => {
        const dir = createUSSNode(createISession(), createIProfile());
        const textFile = new ZoweUSSNode({
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            label: "file.txt",
            parentNode: dir,
            parentPath: dir.fullPath,
        });
        textFile.fullPath = path.posix.join(dir.fullPath, "file.txt");
        await USSActions.copyRelativePath(textFile);
        expect(mocked(vscode.env.clipboard.writeText)).toHaveBeenCalledWith("usstest/file.txt");
    });

    it("copies the correct path for a USS directory", async () => {
        const testNode = createUSSNode(createISession(), createIProfile());
        await USSActions.copyRelativePath(testNode);
        expect(mocked(vscode.env.clipboard.writeText)).toHaveBeenCalledWith("usstest");
    });
});

describe("USS Action Unit Tests - function filterUssTreePrompt", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            testUSSTree: undefined as unknown as USSTree,
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
            testTreeView: createTreeView(),
            quickPick: {
                items: [] as any[],
                placeholder: "",
                ignoreFocusOut: false,
                activeItems: [] as any[],
                value: "",
                show: vi.fn(),
                hide: vi.fn(),
                dispose: vi.fn(),
                onDidAccept: vi.fn(),
                onDidHide: vi.fn(),
            },
        };
        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            newMocks.testTreeView
        );

        return newMocks;
    }

    it("should prompt for profile and USS path, then call filterUssTree", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getRegisteredProfileNameListSpy = vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1", "profile2"]);
        const createQuickPickSpy = vi.spyOn(vscode.window, "createQuickPick").mockReturnValue(blockMocks.quickPick as any);

        blockMocks.quickPick.onDidAccept.mockImplementation((callback) => {
            blockMocks.quickPick.activeItems = [{ label: "profile1" }];
            callback();
            return { dispose: vi.fn() };
        });

        globalMocks.mockShowInputBox.mockResolvedValueOnce("/u/myuser");
        const filterUssTreeSpy = vi.spyOn(USSActions, "filterUssTree").mockResolvedValue();
        await USSActions.filterUssTreePrompt(blockMocks.testUSSTree);

        expect(getRegisteredProfileNameListSpy).toHaveBeenCalled();
        expect(createQuickPickSpy).toHaveBeenCalled();
        expect(globalMocks.mockShowInputBox).toHaveBeenCalled();
        expect(filterUssTreeSpy).toHaveBeenCalledWith(blockMocks.testUSSTree, "profile1", "/u/myuser");

        getRegisteredProfileNameListSpy.mockRestore();
        createQuickPickSpy.mockRestore();
        filterUssTreeSpy.mockRestore();
    });

    it("should return early if no USS profiles are found", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getRegisteredProfileNameListSpy = vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue([]);

        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");

        await USSActions.filterUssTreePrompt(blockMocks.testUSSTree);

        expect(errorMessageSpy).toHaveBeenCalledWith("No USS profiles found. Please add a profile first.");
        expect(globalMocks.mockShowInputBox).not.toHaveBeenCalled();

        getRegisteredProfileNameListSpy.mockRestore();
    });

    it("should return early if user cancels profile selection", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getRegisteredProfileNameListSpy = vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);

        const createQuickPickSpy = vi.spyOn(vscode.window, "createQuickPick").mockReturnValue(blockMocks.quickPick as any);

        blockMocks.quickPick.onDidHide.mockImplementation((callback) => {
            callback();
            return { dispose: vi.fn() };
        });

        await USSActions.filterUssTreePrompt(blockMocks.testUSSTree);

        expect(globalMocks.mockShowInputBox).not.toHaveBeenCalled();

        getRegisteredProfileNameListSpy.mockRestore();
        createQuickPickSpy.mockRestore();
    });

    it("should return early if user cancels USS path input", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getRegisteredProfileNameListSpy = vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);

        const createQuickPickSpy = vi.spyOn(vscode.window, "createQuickPick").mockReturnValue(blockMocks.quickPick as any);

        blockMocks.quickPick.onDidAccept.mockImplementation((callback) => {
            blockMocks.quickPick.activeItems = [{ label: "profile1" }];
            callback();
            return { dispose: vi.fn() };
        });
        globalMocks.mockShowInputBox.mockResolvedValueOnce(undefined);

        const filterUssTreeSpy = vi.spyOn(USSActions, "filterUssTree");

        await USSActions.filterUssTreePrompt(blockMocks.testUSSTree);

        expect(filterUssTreeSpy).not.toHaveBeenCalled();

        getRegisteredProfileNameListSpy.mockRestore();
        createQuickPickSpy.mockRestore();
    });

    it("should handle errors from filterUssTree", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getRegisteredProfileNameListSpy = vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);

        const createQuickPickSpy = vi.spyOn(vscode.window, "createQuickPick").mockReturnValue(blockMocks.quickPick as any);

        blockMocks.quickPick.onDidAccept.mockImplementation((callback) => {
            blockMocks.quickPick.activeItems = [{ label: "profile1" }];
            callback();
            return { dispose: vi.fn() };
        });

        globalMocks.mockShowInputBox.mockResolvedValueOnce("/u/myuser");

        const testError = new Error("Test error");
        const filterUssTreeSpy = vi.spyOn(USSActions, "filterUssTree").mockRejectedValue(testError);
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");

        await USSActions.filterUssTreePrompt(blockMocks.testUSSTree);

        expect(errorMessageSpy).toHaveBeenCalledWith("Failed to filter USS tree: Test error");

        getRegisteredProfileNameListSpy.mockRestore();
        createQuickPickSpy.mockRestore();
        filterUssTreeSpy.mockRestore();
    });

    it("should allow typing custom profile name", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getRegisteredProfileNameListSpy = vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);

        const createQuickPickSpy = vi.spyOn(vscode.window, "createQuickPick").mockReturnValue(blockMocks.quickPick as any);

        blockMocks.quickPick.onDidAccept.mockImplementation((callback) => {
            blockMocks.quickPick.activeItems = [];
            blockMocks.quickPick.value = "customProfile";
            callback();
            return { dispose: vi.fn() };
        });

        globalMocks.mockShowInputBox.mockResolvedValueOnce("/u/myuser");

        const filterUssTreeSpy = vi.spyOn(USSActions, "filterUssTree").mockResolvedValue();

        await USSActions.filterUssTreePrompt(blockMocks.testUSSTree);

        expect(filterUssTreeSpy).toHaveBeenCalledWith(blockMocks.testUSSTree, "customProfile", "/u/myuser");

        getRegisteredProfileNameListSpy.mockRestore();
        createQuickPickSpy.mockRestore();
        filterUssTreeSpy.mockRestore();
    });
});

describe("USS Action Unit Tests - function filterUssTree", () => {
    function createBlockMocks(globalMocks) {
        let ussApi = createUssApi(globalMocks.testProfile);
        // Ensure ussApi exists and has fileList method
        if (!ussApi) {
            ussApi = {
                fileList: vi.fn(),
            } as any;
        } else if (!ussApi.fileList) {
            ussApi.fileList = vi.fn();
        }

        const newMocks = {
            testUSSTree: null as unknown as USSTree,
            ussNode: createUSSNode(globalMocks.testSession, createIProfile()),
            testTreeView: createTreeView(),
            ussApi: ussApi,
        };
        newMocks.testUSSTree = createUSSTree(
            [createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile)],
            [newMocks.ussNode],
            newMocks.testTreeView
        );
        bindUssApi(newMocks.ussApi);

        return newMocks;
    }

    it("should filter existing session node with new USS path", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.ussNode.children = [createUSSNode(globalMocks.testSession, createIProfile())];
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([]);
        const nodeDataChangedSpy = vi.spyOn(blockMocks.testUSSTree, "nodeDataChanged");
        const revealSpy = vi.spyOn(blockMocks.testTreeView, "reveal");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path");

        expect(blockMocks.ussNode.children).toEqual([]);
        expect(blockMocks.ussNode.fullPath).toBe("/test/path");
        expect(blockMocks.ussNode.tooltip).toBe("/test/path");
        expect(blockMocks.ussNode.description).toBe("/test/path");
        expect(blockMocks.ussNode.dirty).toBe(true);
        expect(getChildrenSpy).toHaveBeenCalled();
        expect(nodeDataChangedSpy).toHaveBeenCalledWith(blockMocks.ussNode);
        expect(revealSpy).toHaveBeenCalledWith(blockMocks.ussNode, { select: true, focus: true, expand: true });

        getChildrenSpy.mockRestore();
    });

    it("should add new session if profile doesn't exist", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.testUSSTree.mSessionNodes = [];

        const newNode = createUSSNode(globalMocks.testSession, createIProfile());
        newNode.label = "newProfile";

        const addSessionSpy = vi.spyOn(blockMocks.testUSSTree, "addSession").mockImplementation(async () => {
            blockMocks.testUSSTree.mSessionNodes.push(newNode);
        });

        const getChildrenSpy = vi.spyOn(newNode, "getChildren").mockResolvedValue([]);
        const nodeDataChangedSpy = vi.spyOn(blockMocks.testUSSTree, "nodeDataChanged");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "newProfile", "/u/newuser");

        expect(addSessionSpy).toHaveBeenCalledWith({ sessionName: "newProfile" });
        expect(newNode.fullPath).toBe("/u/newuser");
        expect(newNode.description).toBe("/u/newuser");
        expect(nodeDataChangedSpy).toHaveBeenCalledWith(newNode);

        addSessionSpy.mockRestore();
        getChildrenSpy.mockRestore();
    });

    it("should add filter context if not already present", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.ussNode.contextValue = Constants.USS_SESSION_CONTEXT;
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([]);
        vi.spyOn(blockMocks.testUSSTree, "refreshElement");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path");

        expect(blockMocks.ussNode.contextValue).toContain(Constants.FILTER_SEARCH);
    });

    it("should handle errors when adding session fails", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.testUSSTree.mSessionNodes = [];

        const testError = new Error("Failed to add session");
        const addSessionSpy = vi.spyOn(blockMocks.testUSSTree, "addSession").mockRejectedValue(testError);
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(undefined as any);

        await USSActions.filterUssTree(blockMocks.testUSSTree, "newProfile", "/u/newuser");

        expect(errorHandlingSpy).toHaveBeenCalledWith(testError, { apiType: "uss" as any, profile: "newProfile" });

        addSessionSpy.mockRestore();
        errorHandlingSpy.mockRestore();
    });

    it("should handle errors when refreshing node fails", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const testError = new Error("Failed to get children");
        vi.spyOn(blockMocks.ussNode, "getChildren").mockRejectedValue(testError);
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(undefined as any);

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path");

        expect(errorHandlingSpy).toHaveBeenCalled();
        const callArgs = errorHandlingSpy.mock.calls[0];
        expect(callArgs[0]).toBe(testError);
        expect(callArgs[1]).toMatchObject({ apiType: "uss" });

        errorHandlingSpy.mockRestore();
    });

    it("should update existing filtered node with new path", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.ussNode.fullPath = "/u/oldpath";
        blockMocks.ussNode.description = "/u/oldpath";
        blockMocks.ussNode.contextValue = `${Constants.USS_SESSION_CONTEXT}_${Constants.FILTER_SEARCH}`;
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([]);
        vi.spyOn(blockMocks.testUSSTree, "refreshElement");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/u/newpath");

        expect(blockMocks.ussNode.fullPath).toBe("/u/newpath");
        expect(blockMocks.ussNode.description).toBe("/u/newpath");
        expect(blockMocks.ussNode.dirty).toBe(true);
    });

    it("should detect file path and filter to parent directory", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const fileListSpy = vi.spyOn(blockMocks.ussApi, "fileList").mockResolvedValue({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "testfile.txt",
                        mode: "-rwxr-xr-x",
                    },
                ],
            },
        } as any);

        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([]);
        const nodeDataChangedSpy = vi.spyOn(blockMocks.testUSSTree, "nodeDataChanged");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path/testfile.txt");

        expect(blockMocks.ussNode.fullPath).toBe("/test/path");
        expect(blockMocks.ussNode.tooltip).toBe("/test/path");
        expect(blockMocks.ussNode.description).toBe("/test/path");
        expect(fileListSpy).toHaveBeenCalledWith("/test/path/testfile.txt");
        expect(nodeDataChangedSpy).toHaveBeenCalledWith(blockMocks.ussNode);

        fileListSpy.mockRestore();
        getChildrenSpy.mockRestore();
    });

    it("should select file node after filtering to parent directory", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const fileNode = new ZoweUSSNode({
            label: "testfile.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.ussNode,
            parentPath: "/test/path",
        });
        fileNode.fullPath = "/test/path/testfile.txt";

        const fileListSpy = vi.spyOn(blockMocks.ussApi, "fileList").mockResolvedValue({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "testfile.txt",
                        mode: "-rwxr-xr-x",
                    },
                ],
            },
        } as any);

        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([fileNode]);
        const revealSpy = vi.spyOn(blockMocks.testTreeView, "reveal");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path/testfile.txt");

        expect(revealSpy).toHaveBeenCalledWith(blockMocks.ussNode, { select: true, focus: true, expand: true });
        expect(blockMocks.ussNode.fullPath).toBe("/test/path");
        expect(getChildrenSpy).toHaveBeenCalled();

        fileListSpy.mockRestore();
        getChildrenSpy.mockRestore();
    });

    it("should handle file detection when fileList returns empty items", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const fileListSpy = vi.spyOn(blockMocks.ussApi, "fileList").mockResolvedValue({
            success: true,
            apiResponse: {
                items: [],
            },
        } as any);

        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([]);

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/u/myuser/somedir");

        expect(blockMocks.ussNode.fullPath).toBe("/u/myuser/somedir");
        expect(fileListSpy).toHaveBeenCalledWith("/u/myuser/somedir");

        fileListSpy.mockRestore();
        getChildrenSpy.mockRestore();
    });

    it("should handle file with extension like .config", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const fileListSpy = vi.spyOn(blockMocks.ussApi, "fileList").mockResolvedValue({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "testfile.config",
                        mode: "-rw-r--r--",
                    },
                ],
            },
        } as any);

        const fileNode = new ZoweUSSNode({
            label: "testfile.config",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.ussNode,
            parentPath: "/test/dir",
        });
        fileNode.fullPath = "/test/dir/testfile.config";

        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([fileNode]);
        const revealSpy = vi.spyOn(blockMocks.testTreeView, "reveal");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/dir/testfile.config");

        expect(blockMocks.ussNode.fullPath).toBe("/test/dir");
        expect(revealSpy).toHaveBeenCalledWith(blockMocks.ussNode, { select: true, focus: true, expand: true });
        expect(getChildrenSpy).toHaveBeenCalled();

        fileListSpy.mockRestore();
        getChildrenSpy.mockRestore();
    });

    it("should handle file detection error gracefully", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const fileListSpy = vi.spyOn(blockMocks.ussApi, "fileList").mockRejectedValue(new Error("API error"));

        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([]);

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path/testfile.txt");

        expect(blockMocks.ussNode.fullPath).toBe("/test/path/testfile.txt");

        fileListSpy.mockRestore();
        getChildrenSpy.mockRestore();
    });

    it("should show warning message when file is not found in children after filtering", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const fileListSpy = vi.spyOn(blockMocks.ussApi, "fileList").mockResolvedValue({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "testfile.txt",
                        mode: "-rwxr-xr-x",
                    },
                ],
            },
        } as any);

        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockResolvedValue([]);
        const revealSpy = vi.spyOn(blockMocks.testTreeView, "reveal");
        const warningMessageSpy = vi.spyOn(Gui, "warningMessage");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path/testfile.txt");

        expect(revealSpy).toHaveBeenCalledWith(blockMocks.ussNode, { select: true, focus: true, expand: true });
        expect(warningMessageSpy).toHaveBeenCalledWith(expect.stringContaining("testfile.txt"));
        fileListSpy.mockRestore();
        getChildrenSpy.mockRestore();
    });

    it("should handle error when revealing file node fails", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.ussNode.label = "testProfile";
        blockMocks.testUSSTree.mSessionNodes = [blockMocks.ussNode];

        const fileNode = new ZoweUSSNode({
            label: "testfile.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.ussNode,
            parentPath: "/test/path",
        });
        fileNode.fullPath = "/test/path/testfile.txt";

        const fileListSpy = vi.spyOn(blockMocks.ussApi, "fileList").mockResolvedValue({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "testfile.txt",
                        mode: "-rwxr-xr-x",
                    },
                ],
            },
        } as any);

        // Mock getChildren to return the file node and also populate children array
        const getChildrenSpy = vi.spyOn(blockMocks.ussNode, "getChildren").mockImplementation(async () => {
            blockMocks.ussNode.children = [fileNode];
            return [fileNode];
        });

        const revealError = new Error("Failed to reveal node");
        const revealSpy = vi.spyOn(blockMocks.testTreeView, "reveal").mockImplementation((node: any, options: any) => {
            // First call is for session node - succeeds
            if (node === blockMocks.ussNode) {
                return Promise.resolve();
            }
            // Second call is for file node - fails
            return Promise.reject(revealError);
        });
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
        const loggerTraceSpy = vi.spyOn(ZoweLogger, "trace");

        await USSActions.filterUssTree(blockMocks.testUSSTree, "testProfile", "/test/path/testfile.txt");

        expect(revealSpy).toHaveBeenCalledTimes(2);
        expect(loggerTraceSpy).toHaveBeenCalledWith(expect.stringContaining("Could not reveal node"));
        expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to reveal 'testfile.txt': Failed to reveal node"));

        fileListSpy.mockRestore();
        getChildrenSpy.mockRestore();
        loggerTraceSpy.mockRestore();
    });
});

describe("USS Action Unit Tests - function validatePath", () => {
    it("should return error message when input is empty string", () => {
        const result = (USSActions as any).validatePath("");
        expect(result).toBe("USS path cannot be empty");
    });

    it("should return error message when input is null", () => {
        const result = (USSActions as any).validatePath(null);
        expect(result).toBe("USS path cannot be empty");
    });

    it("should return error message when input is undefined", () => {
        const result = (USSActions as any).validatePath(undefined);
        expect(result).toBe("USS path cannot be empty");
    });

    it("should return error message when input is only whitespace", () => {
        const result = (USSActions as any).validatePath("   ");
        expect(result).toBe("USS path cannot be empty");
    });

    it("should return error message when input does not start with /", () => {
        const result = (USSActions as any).validatePath("u/myuser");
        expect(result).toBe("USS path must start with /");
    });

    it("should return error message when input has leading whitespace and no /", () => {
        const result = (USSActions as any).validatePath("  u/myuser");
        expect(result).toBe("USS path must start with /");
    });

    it("should return undefined for valid USS path", () => {
        const result = (USSActions as any).validatePath("/u/myuser");
        expect(result).toBeUndefined();
    });

    it("should return undefined for valid USS path with trailing slash", () => {
        const result = (USSActions as any).validatePath("/u/myuser/");
        expect(result).toBeUndefined();
    });

    it("should return undefined for root path", () => {
        const result = (USSActions as any).validatePath("/");
        expect(result).toBeUndefined();
    });

    it("should return undefined for valid USS path with leading whitespace", () => {
        const result = (USSActions as any).validatePath("  /u/myuser");
        expect(result).toBeUndefined();
    });

    it("should return undefined for valid USS path with trailing whitespace", () => {
        const result = (USSActions as any).validatePath("/u/myuser  ");
        expect(result).toBeUndefined();
    });

    it("should return undefined for valid USS path with both leading and trailing whitespace", () => {
        const result = (USSActions as any).validatePath("  /u/myuser  ");
        expect(result).toBeUndefined();
    });

    it("should return undefined for complex valid USS path", () => {
        const result = (USSActions as any).validatePath("/u/myuser/documents/project/file.txt");
        expect(result).toBeUndefined();
    });

    it("should return undefined for USS path with special characters", () => {
        const result = (USSActions as any).validatePath("/u/my-user_123/test.file");
        expect(result).toBeUndefined();
    });
});

describe("USS Action Unit Tests - downloading functions", () => {
    let globalMocks: any;
    let mockQuickPick: any;
    let mockZoweLocalStorage: any;
    let mockShowOpenDialog: any;

    beforeEach(() => {
        globalMocks = createGlobalMocks();

        mockQuickPick = {
            title: "",
            placeholder: "",
            ignoreFocusOut: false,
            canSelectMany: false,
            items: [],
            selectedItems: [],
            onDidAccept: vi.fn(),
            onDidHide: vi.fn(),
            show: vi.fn(),
            hide: vi.fn(),
            dispose: vi.fn(),
        };

        vi.spyOn(Gui, "createQuickPick").mockReturnValue(mockQuickPick);
        mockShowOpenDialog = vi.spyOn(Gui, "showOpenDialog");
        mockZoweLocalStorage = vi.spyOn(ZoweLocalStorage, "getValue");
        vi.spyOn(ZoweLocalStorage, "setValue").mockResolvedValue();
        vi.spyOn(LocalFileManagement, "getDefaultUri").mockReturnValue(vscode.Uri.file("/default/path"));

        vi.spyOn(USSUtils, "zosEncodingToString").mockImplementation((encoding) => {
            if (!encoding) return "text";
            switch (encoding.kind) {
                case "binary":
                    return "binary";
                case "other":
                    return encoding.codepage;
                default:
                    return "text";
            }
        });

        vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValue({ kind: "other", codepage: "IBM-1047" });
        vi.spyOn(SharedUtils, "handleDownloadResponse").mockResolvedValue();

        globalMocks.ussApi = {
            getTag: vi.fn().mockResolvedValue("untagged"),
            getContents: vi.fn().mockResolvedValue({ success: true, commandResponse: "", apiResponse: {} }),
            downloadDirectory: vi.fn().mockResolvedValue({ success: true, commandResponse: "", apiResponse: {} }),
            fileList: vi.fn().mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [] } }),
        };
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue(globalMocks.ussApi);

        vi.spyOn(AuthUtils, "errorHandling").mockImplementation((() => undefined) as any);

        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.resetAllMocks();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    const createMockNode = (): IZoweUSSTreeNode => {
        const mockNode = createUSSNode(createISession(), createIProfile()) as IZoweUSSTreeNode;
        mockNode.fullPath = "/u/test/file.txt";
        return mockNode;
    };
    describe("getUssDirFilterOptions", () => {
        let filterQuickPick: any;
        let filterShowInputBox: MockInstance;
        let resolveQuickPickSpy: MockInstance;

        beforeEach(() => {
            filterQuickPick = {
                title: "",
                placeholder: "",
                ignoreFocusOut: false,
                canSelectMany: false,
                items: [],
                selectedItems: [],
                onDidAccept: vi.fn(),
                onDidHide: vi.fn(),
                show: vi.fn(),
                hide: vi.fn(),
                dispose: vi.fn(),
                matchOnDescription: false,
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValue(filterQuickPick);
            resolveQuickPickSpy = vi.spyOn(Gui, "resolveQuickPick");
            filterShowInputBox = vi.spyOn(Gui, "showInputBox");
            vi.clearAllMocks();
        });

        it("should return filter options when user selects Done immediately", async () => {
            // User selects Done without changing anything
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u2714 Ready to download" });

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({});
            expect(filterQuickPick.show).toHaveBeenCalled();
            expect(filterQuickPick.dispose).toHaveBeenCalled();
        });

        it("should return null when user cancels (dismisses quick pick)", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce(undefined);

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toBeNull();
            expect(filterQuickPick.dispose).toHaveBeenCalled();
        });

        it("should handle group filter input then Done", async () => {
            // User clicks Group, enters value, then clicks Done
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F Group" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("admin");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ group: "admin" });
            expect(filterShowInputBox).toHaveBeenCalledWith(
                expect.objectContaining({
                    value: "",
                    validateInput: expect.any(Function),
                })
            );
        });

        it("should handle user filter input then Done", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F User" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("1001");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ user: "1001" });
            expect(filterShowInputBox).toHaveBeenCalledWith(
                expect.objectContaining({
                    value: "",
                    validateInput: expect.any(Function),
                })
            );
        });

        it("should handle mtime filter input then Done", async () => {
            resolveQuickPickSpy
                .mockResolvedValueOnce({ label: "\u270F Modification Time" })
                .mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("+7");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ mtime: "+7" });
        });

        it("should handle size filter input then Done", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F Size" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("+1M");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ size: "+1M" });
        });

        it("should handle permission filter input then Done", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F Permissions" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("755");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ perm: "755" });
        });

        it("should handle type filter input then Done", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F File Type" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("d");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ type: "d" });
        });

        it("should handle depth filter input as number then Done", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F Depth" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("3");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ depth: 3 });
        });

        it("should handle multiple filters edited in sequence", async () => {
            // User edits user, then depth, then size, then clicks Done
            resolveQuickPickSpy
                .mockResolvedValueOnce({ label: "\u270F User" })
                .mockResolvedValueOnce({ label: "\u270F Depth" })
                .mockResolvedValueOnce({ label: "\u270F Size" })
                .mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValueOnce("IBMUSER").mockResolvedValueOnce("2").mockResolvedValueOnce("+100K");

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ user: "IBMUSER", depth: 2, size: "+100K" });
            expect(filterShowInputBox).toHaveBeenCalledTimes(3);
        });

        it("should use current filter values as initial values in input box", async () => {
            const currentOptions = {
                group: "ibmgroup",
                mtime: "+30",
                depth: 1,
            };

            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F Group" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValue("admin");

            const result = await (USSActions as any).getUssDirFilterOptions(currentOptions);

            expect(filterShowInputBox).toHaveBeenCalledWith(
                expect.objectContaining({
                    value: "ibmgroup",
                    validateInput: expect.any(Function),
                })
            );
            expect(result).toEqual({ group: "admin", mtime: "+30", depth: 1 });
        });

        it("should toggle boolean filter (includeHidden) when clicked", async () => {
            resolveQuickPickSpy
                .mockResolvedValueOnce({ label: "\u270F Include Hidden Files" })
                .mockResolvedValueOnce({ label: "\u2714 Ready to download" });

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ includeHidden: true });
            // Boolean filters should NOT show an input box
            expect(filterShowInputBox).not.toHaveBeenCalled();
        });

        it("should toggle boolean filter (filesys) when clicked", async () => {
            resolveQuickPickSpy
                .mockResolvedValueOnce({ label: "\u270F Search All Filesystems" })
                .mockResolvedValueOnce({ label: "\u2714 Ready to download" });

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ filesys: true });
            expect(filterShowInputBox).not.toHaveBeenCalled();
        });

        it("should toggle boolean back to false when clicked twice", async () => {
            resolveQuickPickSpy
                .mockResolvedValueOnce({ label: "\u270F Include Hidden Files" })
                .mockResolvedValueOnce({ label: "\u270F Include Hidden Files" })
                .mockResolvedValueOnce({ label: "\u2714 Ready to download" });

            const result = await (USSActions as any).getUssDirFilterOptions();

            // Toggled on then off
            expect(result.includeHidden).toBeFalsy();
        });

        it("should allow empty input to clear a filter", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F User" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });

            filterShowInputBox.mockImplementation(({ validateInput: validator }: any) => {
                const validationResult = validator("");
                expect(validationResult).toBeNull();
                return Promise.resolve("");
            });

            const result = await (USSActions as any).getUssDirFilterOptions({ user: "IBMUSER" });

            expect(filterShowInputBox).toHaveBeenCalled();
            expect(result.user).toBeUndefined();
        });

        it("should validate numeric input for depth", async () => {
            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F Depth" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });

            filterShowInputBox.mockImplementation(({ validateInput: validator }: any) => {
                const validationResult = validator("abc");
                expect(validationResult).not.toBeNull();
                return Promise.resolve("3");
            });

            await (USSActions as any).getUssDirFilterOptions();

            expect(filterShowInputBox).toHaveBeenCalled();
        });

        it("should skip filter update when input is cancelled", async () => {
            resolveQuickPickSpy
                .mockResolvedValueOnce({ label: "\u270F User" })
                .mockResolvedValueOnce({ label: "\u270F Group" })
                .mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValueOnce("IBMUSER").mockResolvedValueOnce(null); // cancelled

            const result = await (USSActions as any).getUssDirFilterOptions();

            expect(result).toEqual({ user: "IBMUSER" });
        });

        it("should clear filter when input is empty after trim", async () => {
            resolveQuickPickSpy
                .mockResolvedValueOnce({ label: "\u270F User" })
                .mockResolvedValueOnce({ label: "\u270F Group" })
                .mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValueOnce("IBMUSER").mockResolvedValueOnce("   ");

            const result = await (USSActions as any).getUssDirFilterOptions({ group: "admin" });

            expect(result).toEqual({ user: "IBMUSER" });
            expect(result.group).toBeUndefined();
        });

        it("should clear an existing filter when user submits empty value", async () => {
            const currentOptions = { user: "IBMUSER", depth: 3, size: "+1M" };

            resolveQuickPickSpy.mockResolvedValueOnce({ label: "\u270F Depth" }).mockResolvedValueOnce({ label: "\u2714 Ready to download" });
            filterShowInputBox.mockResolvedValueOnce("");

            const result = await (USSActions as any).getUssDirFilterOptions(currentOptions);

            expect(result).toEqual({ user: "IBMUSER", size: "+1M" });
            expect(result.depth).toBeUndefined();
        });
    });

    it("should handle directory filter options for USS directories", async () => {
        const mockNode = createMockNode();
        const filterOptions = { user: "IBMUSER", depth: 2 };
        const getUssDirFilterOptionsSpy = vi.spyOn(USSActions as any, "getUssDirFilterOptions").mockResolvedValue(filterOptions);
        mockZoweLocalStorage.mockReturnValue({});

        const l10nSpy = vi.spyOn(vscode.l10n, "t").mockImplementation((options: any) => {
            if (typeof options === "string") return options;
            return options.message || options;
        });

        mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
            mockQuickPick.selectedItems = [{ label: "Apply Filter Options" }];
            callback();
        });

        mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/test/path")]);

        const result = await (USSActions as any).getUssDownloadOptions(mockNode, true);

        expect(getUssDirFilterOptionsSpy).toHaveBeenCalledWith({ includeHidden: false, filesys: false });
        expect(result.dirFilterOptions).toEqual(filterOptions);

        l10nSpy.mockRestore();
        getUssDirFilterOptionsSpy.mockRestore();
    });

    it("should handle directory encoding selection for USS directories", async () => {
        const mockNode = createMockNode();
        mockZoweLocalStorage.mockReturnValue({});

        const promptForDirectoryEncodingSpy = vi
            .spyOn(SharedUtils, "promptForDirectoryEncoding")
            .mockResolvedValue({ kind: "other", codepage: "UTF-8" });

        const l10nSpy = vi.spyOn(vscode.l10n, "t").mockImplementation((options: any) => {
            if (typeof options === "string") return options;
            return options.message || options;
        });

        mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
            mockQuickPick.selectedItems = [{ label: "Choose Encoding" }];
            callback();
        });

        mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/test/path")]);

        const result = await (USSActions as any).getUssDownloadOptions(mockNode, true);

        expect(promptForDirectoryEncodingSpy).toHaveBeenCalledWith(mockNode.getProfile(), mockNode.fullPath, undefined);
        expect(result.dirOptions.directoryEncoding).toEqual({ kind: "other", codepage: "UTF-8" });

        l10nSpy.mockRestore();
        promptForDirectoryEncodingSpy.mockRestore();
    });

    it("should handle complex directory options combination for USS", async () => {
        const mockNode = createMockNode();
        const storedOptions = {
            dirFilterOptions: { user: "existing" },
        };
        mockZoweLocalStorage.mockReturnValue(storedOptions);
        const filterOptions = { user: "IBMUSER", group: "ibmgroup" };
        const getUssDirFilterOptionsSpy = vi.spyOn(USSActions as any, "getUssDirFilterOptions").mockResolvedValue(filterOptions);

        const l10nSpy = vi.spyOn(vscode.l10n, "t").mockImplementation((options: any) => {
            if (typeof options === "string") return options;
            return options.message || options;
        });

        mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
            mockQuickPick.selectedItems = [{ label: "Follow Symlinks" }, { label: "Apply Filter Options" }];
            callback();
        });

        mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/test/path")]);

        const result = await (USSActions as any).getUssDownloadOptions(mockNode, true);

        expect(result.dirOptions.followSymlinks).toBe(true);
        expect(result.dirFilterOptions).toEqual(filterOptions);

        l10nSpy.mockRestore();
        getUssDirFilterOptionsSpy.mockRestore();
    });

    describe("getUssDownloadOptions", () => {
        it("should return default options when no stored values exist for file download", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue(undefined);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: "Generate Directory Structure", picked: true }];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/user/selected/path")]);

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, false);

            expect(result).toEqual({
                overwrite: false,
                generateDirectory: true,
                chooseEncoding: false,
                selectedPath: vscode.Uri.file("/user/selected/path"),
                dirOptions: {
                    followSymlinks: true,
                    chooseFilterOptions: false,
                },
                dirFilterOptions: {
                    includeHidden: false,
                    filesys: false,
                },
            });
            expect(mockQuickPick.show).toHaveBeenCalled();
            expect(mockShowOpenDialog).toHaveBeenCalledWith({
                canSelectFiles: false,
                canSelectFolders: true,
                canSelectMany: false,
                openLabel: "Select Download Location",
                defaultUri: expect.any(Object),
            });
        });

        it("should return directory-specific options when downloading directories", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue(undefined);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [
                    { label: "Overwrite", picked: true },
                    { label: "Follow Symlinks", picked: true },
                    { label: "Generate Directory Structure", picked: true },
                ];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/user/selected/path")]);

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, true);

            expect(result.overwrite).toBe(true);
            expect(result.dirOptions.followSymlinks).toBe(true);
            expect(result.generateDirectory).toBe(true);
        });

        it("should use stored values as initial selection", async () => {
            const mockNode = createMockNode();
            const storedOptions = {
                overwrite: true,
                generateDirectory: false,
                chooseEncoding: false,
                selectedPath: vscode.Uri.file("/stored/path"),
                dirOptions: { followSymlinks: true },
            };
            mockZoweLocalStorage.mockReturnValue(storedOptions);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: "Choose Encoding", picked: true }];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/new/path")]);
            vi.spyOn(SharedUtils, "promptForDirectoryEncoding").mockResolvedValue({ kind: "other", codepage: "IBM-1047" });

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, true);

            expect(result.chooseEncoding).toBe(true);
            expect(result.selectedPath.fsPath).toBe("/new/path");
        });

        it("should return undefined when user cancels quick pick selection", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue({});

            mockQuickPick.onDidHide.mockImplementation((callback: () => void) => {
                callback();
            });

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, false);

            expect(result).toBeUndefined();
        });

        it("should return undefined when user cancels folder selection", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue({});

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue(undefined);

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, false);

            expect(result).toBeUndefined();
        });

        it("should return to quick pick when user cancels encoding selection, then return undefined on dismiss", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue({});

            // First iteration: accept with encoding selected → encoding cancelled → retry
            // Second iteration: dismiss quick pick
            mockQuickPick.onDidAccept
                .mockImplementationOnce((callback: () => void) => {
                    mockQuickPick.selectedItems = [{ label: "Choose Encoding", picked: true }];
                    callback();
                })
                .mockImplementationOnce(() => {});

            mockQuickPick.onDidHide
                .mockImplementationOnce(() => {})
                .mockImplementationOnce((callback: () => void) => {
                    callback();
                });

            vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValue(undefined);

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, false);

            expect(result).toBeUndefined();
        });

        it("should handle empty folder selection", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue({});

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue([]);

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, false);

            expect(result).toBeUndefined();
        });

        it("should allow selecting no options (all unchecked)", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue({});

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await (USSActions as any).getUssDownloadOptions(mockNode, false);

            expect(result).toEqual({
                overwrite: false,
                generateDirectory: false,
                chooseEncoding: false,
                selectedPath: vscode.Uri.file("/test/path"),
                dirOptions: {
                    followSymlinks: true,
                    chooseFilterOptions: false,
                },
                dirFilterOptions: {
                    includeHidden: false,
                    filesys: false,
                },
            });
        });

        it("should get tagged encoding for files when choosing encoding", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue({});
            const mockUssApi = { getTag: vi.fn().mockResolvedValue("utf-8") } as any;
            vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue(mockUssApi);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: "Choose Encoding", picked: true }];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/test/path")]);

            await (USSActions as any).getUssDownloadOptions(mockNode, false);

            expect(mockUssApi.getTag).toHaveBeenCalledWith("/u/test/file.txt");
            expect(SharedUtils.promptForEncoding).toHaveBeenCalledWith(mockNode, "utf-8");
        });

        it("should not get tagged encoding for directories when choosing encoding", async () => {
            const mockNode = createMockNode();
            mockZoweLocalStorage.mockReturnValue({});
            const mockUssApi = { getTag: vi.fn().mockResolvedValue("utf-8") } as any;
            vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue(mockUssApi);
            vi.spyOn(SharedUtils, "promptForDirectoryEncoding").mockResolvedValue({ kind: "other", codepage: "UTF-8" });

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: "Choose Encoding", picked: true }];
                callback();
            });

            mockShowOpenDialog.mockResolvedValue([vscode.Uri.file("/test/path")]);

            await (USSActions as any).getUssDownloadOptions(mockNode, true);

            expect(mockUssApi.getTag).not.toHaveBeenCalled();
            expect(SharedUtils.promptForDirectoryEncoding).toHaveBeenCalledWith(mockNode.getProfile(), mockNode.fullPath, undefined);
        });
    });

    describe("downloadUssFile", () => {
        it.each([false, true])("should reject a target outside the selected folder (generateDirectory: %s)", async (generateDirectory) => {
            const containment = vi.spyOn(imperative.IO, "isSubPath").mockReturnValue(false);
            try {
                const node = createMockNode();
                vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue({
                    selectedPath: vscode.Uri.file("/test/download/path"),
                    generateDirectory,
                    dirOptions: { followSymlinks: false, chooseFilterOptions: false },
                });
                globalMocks.ussApi.fileList.mockResolvedValue({ success: true, apiResponse: { items: [{}] } });
                globalMocks.withProgress.mockImplementation(async (_options, callback) => callback());
                await USSActions.downloadUssFile(node);
                expect(containment).toHaveBeenCalled();
                expect(globalMocks.ussApi.getContents).not.toHaveBeenCalled();
                expect(AuthUtils.errorHandling).toHaveBeenCalledWith(
                    expect.objectContaining({ message: expect.stringContaining("inside the selected directory") }),
                    expect.objectContaining({ apiType: ZoweExplorerApiType.Uss })
                );
            } finally {
                containment.mockRestore();
            }
        });

        it("should download a USS file successfully with default encoding", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback();
            });

            await USSActions.downloadUssFile(mockNode);

            expect(ZoweLogger.trace).toHaveBeenCalledWith("uss.actions.downloadUssFile called.");
            expect(globalMocks.ussApi.getContents).toHaveBeenCalledWith(
                "/u/test/file.txt",
                expect.objectContaining({
                    file: expect.stringContaining("file.txt"),
                    binary: false,
                    encoding: undefined,
                })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS file",
                expect.stringContaining("file.txt")
            );
        });

        it("should download a USS file with binary encoding", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                encoding: { kind: "binary" },
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback();
            });

            await USSActions.downloadUssFile(mockNode);

            expect(globalMocks.ussApi.getContents).toHaveBeenCalledWith(
                "/u/test/file.txt",
                expect.objectContaining({
                    binary: true,
                })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS file",
                expect.stringContaining("file.txt")
            );
        });

        it("should download a USS file with custom codepage encoding", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                encoding: { kind: "other", codepage: "IBM-1047" },
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback();
            });

            await USSActions.downloadUssFile(mockNode);

            expect(globalMocks.ussApi.getContents).toHaveBeenCalledWith(
                "/u/test/file.txt",
                expect.objectContaining({
                    binary: false,
                    encoding: "IBM-1047",
                })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS file",
                expect.stringContaining("file.txt")
            );
        });

        it("should download a USS file with directory structure generation - absolute path", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: true,
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback();
            });

            await USSActions.downloadUssFile(mockNode);

            expect(globalMocks.ussApi.getContents).toHaveBeenCalledWith(
                "/u/test/file.txt",
                expect.objectContaining({
                    file: expect.stringMatching(/u.test.file\.txt$/),
                })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS file",
                expect.stringMatching(/u.test.file\.txt$/)
            );
        });

        it("should reject USS file backtracking before downloading", async () => {
            const mockNode = createMockNode();
            mockNode.fullPath = "/u/test/../file.txt";
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: true,
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback();
            });

            await USSActions.downloadUssFile(mockNode);

            expect(globalMocks.ussApi.getContents).not.toHaveBeenCalled();
            expect(SharedUtils.handleDownloadResponse).not.toHaveBeenCalled();
            expect(AuthUtils.errorHandling).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.stringContaining("backtracking path segments") }),
                expect.objectContaining({ apiType: ZoweExplorerApiType.Uss })
            );
        });

        it("should show cancellation message when download options are cancelled", async () => {
            const mockNode = createMockNode();
            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(undefined);

            await USSActions.downloadUssFile(mockNode);

            expect(globalMocks.showMessage).toHaveBeenCalledWith("Operation cancelled");
            expect(globalMocks.ussApi.getContents).not.toHaveBeenCalled();
        });

        it("should handle download errors properly", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);

            const error = new Error("Download failed");
            globalMocks.ussApi.getContents.mockRejectedValue(error);

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback();
            });

            await USSActions.downloadUssFile(mockNode);

            expect(AuthUtils.errorHandling).toHaveBeenCalledWith(error, {
                apiType: ZoweExplorerApiType.Uss,
                profile: mockNode.getProfile(),
            });
        });
    });

    describe("downloadUssDirectory", () => {
        it.each([false, true])("should reject a target outside the selected folder (generateDirectory: %s)", async (generateDirectory) => {
            const containment = vi.spyOn(imperative.IO, "isSubPath").mockReturnValue(false);
            try {
                const node = createMockNode();
                vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue({
                    selectedPath: vscode.Uri.file("/test/download/path"),
                    generateDirectory,
                    dirOptions: { followSymlinks: false, chooseFilterOptions: false },
                });
                globalMocks.ussApi.fileList.mockResolvedValue({ success: true, apiResponse: { items: [{}] } });
                globalMocks.withProgress.mockImplementation(async (_options, callback) => callback());
                await USSActions.downloadUssDirectory(node);
                expect(containment).toHaveBeenCalled();
                expect(globalMocks.ussApi.downloadDirectory).not.toHaveBeenCalled();
                expect(AuthUtils.errorHandling).toHaveBeenCalledWith(
                    expect.objectContaining({ message: expect.stringContaining("inside the selected directory") }),
                    expect.objectContaining({ apiType: ZoweExplorerApiType.Uss })
                );
            } finally {
                containment.mockRestore();
            }
        });

        it("should download a USS directory successfully", async () => {
            const mockNode = createMockNode();
            mockNode.fullPath = "/u/test/directory";
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: true,
                dirOptions: {
                    followSymlinks: true,
                    chooseFilterOptions: false,
                    directoryEncoding: { kind: "other", codepage: "IBM-1047" },
                },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: { kind: "other", codepage: "IBM-1047" },
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}, {}, {}, {}] } });

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback({ report: vi.fn() }, { isCancellationRequested: false });
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(ZoweLogger.trace).toHaveBeenCalledWith("uss.actions.downloadUssDirectory called.");
            expect(globalMocks.ussApi.fileList).toHaveBeenCalledWith("/u/test/directory", expect.objectContaining({ type: "f" }));
            expect(ZoweExplorerApiRegister.getUssApi).toHaveBeenCalledWith(mockNode.getProfile());
            const expectedDir = path.join("/test/download/path", "directory");
            expect(globalMocks.ussApi.downloadDirectory).toHaveBeenCalledWith(
                "/u/test/directory",
                expect.objectContaining({
                    directory: expectedDir,
                    overwrite: true,
                    binary: false,
                    encoding: "IBM-1047",
                    includeHidden: false,
                    maxConcurrentRequests: 1,
                }),
                expect.objectContaining({
                    symlinks: false,
                    type: "f",
                })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS directory",
                expectedDir,
                false
            );
        });

        it("should download a USS directory with directory structure generation 1", async () => {
            const mockNode = createMockNode();
            mockNode.fullPath = "/u/test/directory";
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: true,
                overwrite: false,
                dirOptions: { followSymlinks: true, chooseFilterOptions: true },
                dirFilterOptions: { includeHidden: true, filesys: false },
                encoding: { kind: "binary" },
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}, {}] } });

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback({ report: vi.fn() }, { isCancellationRequested: false });
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(globalMocks.ussApi.downloadDirectory).toHaveBeenCalledWith(
                "/u/test/directory",
                expect.objectContaining({
                    directory: expect.stringMatching(/u.test.directory$/),
                    overwrite: false,
                    includeHidden: true,
                }),
                expect.objectContaining({
                    type: "f",
                    symlinks: false,
                })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS directory",
                path.normalize("/test/download/path/u/test/directory"),
                false
            );
        });

        it("should reject USS directory backtracking before downloading", async () => {
            const mockNode = createMockNode();
            mockNode.fullPath = "/u/test/../directory";
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: true,
                overwrite: false,
                dirOptions: { followSymlinks: true, chooseFilterOptions: true },
                dirFilterOptions: { includeHidden: true, filesys: false },
                encoding: { kind: "binary" },
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}, {}] } });

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback({ report: vi.fn() }, { isCancellationRequested: false });
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(globalMocks.ussApi.downloadDirectory).not.toHaveBeenCalled();
            expect(SharedUtils.handleDownloadResponse).not.toHaveBeenCalled();
            expect(AuthUtils.errorHandling).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.stringContaining("backtracking path segments") }),
                expect.objectContaining({ apiType: ZoweExplorerApiType.Uss })
            );
        });

        it("should show info message when directory contains no files", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: false,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: { kind: "binary" },
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [] } });

            await USSActions.downloadUssDirectory(mockNode);

            expect(globalMocks.infoMessage).toHaveBeenCalledWith("The selected directory contains no files to download.");
            expect(globalMocks.ussApi.downloadDirectory).not.toHaveBeenCalled();
        });

        it("should show warning and prompt for large directory downloads", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: false,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            const largeFileList = Array(1000).fill({});
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: largeFileList } });

            globalMocks.showMessage.mockResolvedValue("Yes");

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback({ report: vi.fn() }, { isCancellationRequested: false });
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(globalMocks.showMessage).toHaveBeenCalledWith(
                "This directory has {0} members. Downloading a large number of files may take a long time. Do you want to continue?",
                expect.objectContaining({
                    severity: MessageSeverity.WARN,
                    items: ["Yes", "No"],
                    vsCodeOpts: { modal: true },
                })
            );
            expect(globalMocks.ussApi.downloadDirectory).toHaveBeenCalledWith(
                expect.any(String),
                expect.any(Object),
                expect.objectContaining({ type: "f" })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS directory",
                path.join("/test/download/path", "file.txt"),
                false
            );
        });

        it("should cancel download when user chooses No for large directory", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: false,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            const largeFileList = Array(1000).fill({});
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: largeFileList } });

            globalMocks.showMessage.mockResolvedValue("No");

            await USSActions.downloadUssDirectory(mockNode);

            expect(globalMocks.ussApi.downloadDirectory).not.toHaveBeenCalled();
        });

        it("should show cancellation message when download options are cancelled", async () => {
            const mockNode = createMockNode();
            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(undefined);

            await USSActions.downloadUssDirectory(mockNode);

            expect(globalMocks.showMessage).toHaveBeenCalledWith("Operation cancelled");
            expect(globalMocks.ussApi.downloadDirectory).not.toHaveBeenCalled();
        });

        it("should handle download errors properly", async () => {
            const mockNode = createMockNode();
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: false,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}, {}, {}, {}] } });

            const error = new Error("Download failed");
            globalMocks.ussApi.downloadDirectory.mockRejectedValue(error);

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback({ report: vi.fn() }, { isCancellationRequested: false });
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(AuthUtils.errorHandling).toHaveBeenCalledWith(error, {
                apiType: ZoweExplorerApiType.Uss,
                profile: mockNode.getProfile(),
            });
        });

        it("should report progress correctly", async () => {
            const mockNode = createMockNode();
            mockNode.fullPath = "/u/test/directory";
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: true,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{}, {}, {}, {}] },
            });

            const mockProgress = { report: vi.fn() };
            const reportProgressSpy = vi.spyOn(Gui, "reportProgress").mockImplementation((() => undefined) as any);

            let capturedTask: any;
            globalMocks.ussApi.downloadDirectory.mockImplementation(async (_path: any, opts: any) => {
                capturedTask = opts.task;
                capturedTask.percentComplete = 25;
                capturedTask.percentComplete = 50;
                capturedTask.percentComplete = 75;
                capturedTask.percentComplete = 100;
                return { success: true, commandResponse: "", apiResponse: {} };
            });

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback(mockProgress, { isCancellationRequested: false });
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(capturedTask.percentComplete).toBe(100);
            expect(reportProgressSpy).toHaveBeenCalledTimes(4);
            expect(reportProgressSpy).toHaveBeenNthCalledWith(1, mockProgress, 4, 0, "");
            expect(reportProgressSpy).toHaveBeenNthCalledWith(2, mockProgress, 4, 1, "");
            expect(reportProgressSpy).toHaveBeenNthCalledWith(3, mockProgress, 4, 2, "");
            expect(reportProgressSpy).toHaveBeenNthCalledWith(4, mockProgress, 4, 3, "");

            reportProgressSpy.mockRestore();
        });

        it("should use profile settings for maxConcurrentRequests and responseTimeout", async () => {
            const mockNode = createMockNode();
            mockNode.getProfile = vi.fn().mockReturnValue({
                profile: {
                    encoding: "utf-8",
                    maxConcurrentRequests: 5,
                    responseTimeout: 30000,
                },
            });

            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: false,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}, {}, {}, {}] } });

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback({ report: vi.fn() }, { isCancellationRequested: false });
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(globalMocks.ussApi.downloadDirectory).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({
                    maxConcurrentRequests: 5,
                    responseTimeout: 30000,
                }),
                expect.objectContaining({
                    type: "f",
                    symlinks: false,
                })
            );
            expect(SharedUtils.handleDownloadResponse).toHaveBeenCalledWith(
                { success: true, commandResponse: "", apiResponse: {} },
                "USS directory",
                path.join("/test/download/path", "file.txt"),
                false
            );
        });

        it("should pass abortDownload callback wired to CancellationToken", async () => {
            const mockNode = createMockNode();
            mockNode.fullPath = "/u/test/directory";
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: true,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}] } });

            const mockToken = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
            let capturedOptions: any;

            globalMocks.ussApi.downloadDirectory.mockImplementation(async (_path: any, opts: any) => {
                capturedOptions = opts;
                return { success: true, commandResponse: "", apiResponse: {} };
            });

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                expect(options.cancellable).toBe(true);
                return await callback({ report: vi.fn() }, mockToken);
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(capturedOptions.abortDownload).toBeDefined();
            expect(typeof capturedOptions.abortDownload).toBe("function");
            expect(capturedOptions.abortDownload()).toBe(false);

            mockToken.isCancellationRequested = true;
            expect(capturedOptions.abortDownload()).toBe(true);
        });

        it("should pass abortDownload that returns false when token is undefined", async () => {
            const mockNode = createMockNode();
            mockNode.fullPath = "/u/test/directory";
            const mockDownloadOptions = {
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory: false,
                overwrite: true,
                dirOptions: { followSymlinks: true, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
                encoding: undefined,
            };

            vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions);
            globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}] } });

            let capturedOptions: any;

            globalMocks.ussApi.downloadDirectory.mockImplementation(async (_path: any, opts: any) => {
                capturedOptions = opts;
                return { success: true, commandResponse: "", apiResponse: {} };
            });

            globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                return await callback({ report: vi.fn() }, undefined);
            });

            await USSActions.downloadUssDirectory(mockNode);

            expect(capturedOptions.abortDownload()).toBe(false);
        });

        describe("for a selected symlink to a directory", () => {
            const createLinkNode = (): IZoweUSSTreeNode => {
                const mockNode = createMockNode();
                mockNode.fullPath = "/u/test/dirlink";
                mockNode.contextValue = Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX;
                return mockNode;
            };
            const mockDownloadOptions = (followSymlinks: boolean, generateDirectory = false): any => ({
                selectedPath: vscode.Uri.file("/test/download/path"),
                generateDirectory,
                overwrite: true,
                dirOptions: { followSymlinks, chooseFilterOptions: false },
                dirFilterOptions: { includeHidden: false, filesys: false },
            });

            beforeEach(() => {
                globalMocks.ussApi.fileList.mockResolvedValue({ success: true, commandResponse: "", apiResponse: { items: [{}, {}] } });
                globalMocks.withProgress.mockImplementation(async (options: any, callback: any) => {
                    return await callback({ report: vi.fn() }, { isCancellationRequested: false });
                });
            });

            it.each([
                ["off", false],
                ["on", true],
            ])("lists and downloads the target directory with Follow Symlinks %s", async (_name, followSymlinks) => {
                vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions(followSymlinks));

                await USSActions.downloadUssDirectory(createLinkNode());

                // Listing the link itself only reports the link when links are not followed, so list through it instead
                expect(globalMocks.ussApi.fileList).toHaveBeenCalledWith("/u/test/dirlink/.", expect.objectContaining({ type: "f" }));
                expect(globalMocks.ussApi.downloadDirectory).toHaveBeenCalledWith(
                    "/u/test/dirlink/.",
                    expect.objectContaining({ directory: path.join("/test/download/path", "dirlink") }),
                    expect.objectContaining({ symlinks: !followSymlinks })
                );
            });

            it("names the generated directory structure after the link", async () => {
                vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions(false, true));

                await USSActions.downloadUssDirectory(createLinkNode());

                expect(globalMocks.ussApi.downloadDirectory).toHaveBeenCalledWith(
                    "/u/test/dirlink/.",
                    expect.objectContaining({ directory: path.normalize("/test/download/path/u/test/dirlink") }),
                    expect.anything()
                );
            });

            it("still lists a plain directory by its own path", async () => {
                vi.spyOn(USSActions as any, "getUssDownloadOptions").mockResolvedValue(mockDownloadOptions(false));
                const plainNode = createMockNode();
                plainNode.fullPath = "/u/test/directory";
                plainNode.contextValue = Constants.USS_DIR_CONTEXT;

                await USSActions.downloadUssDirectory(plainNode);

                expect(globalMocks.ussApi.fileList).toHaveBeenCalledWith("/u/test/directory", expect.anything());
                expect(globalMocks.ussApi.downloadDirectory).toHaveBeenCalledWith("/u/test/directory", expect.anything(), expect.anything());
            });
        });
    });
});

describe("USS Action Unit Tests - read-only files and directories", () => {
    let globalMocks: ReturnType<typeof createGlobalMocks>;
    let errorMessageSpy: MockInstance;
    let ussApi: { create: MockInstance; fileList: MockInstance; putContent: MockInstance };
    let testUSSTree: USSTree;
    let sessionNode: ZoweUSSNode;

    const makeReadOnly = (...paths: string[]): MockInstance =>
        vi.spyOn(ReadOnlyManagement, "isReadOnly").mockImplementation((uri: vscode.Uri) => paths.includes(uri?.path));

    const ussNode = (fullPath: string, contextOverride: string, parentNode: ZoweUSSNode = sessionNode): ZoweUSSNode =>
        new ZoweUSSNode({
            label: path.posix.basename(fullPath),
            collapsibleState:
                contextOverride === Constants.USS_DIR_CONTEXT ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
            parentNode,
            parentPath: path.posix.dirname(fullPath),
            profile: globalMocks.testProfile,
            contextOverride,
        });

    beforeEach(() => {
        globalMocks = createGlobalMocks();
        sessionNode = new ZoweUSSNode({
            label: globalMocks.testProfile.name,
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
            contextOverride: Constants.USS_SESSION_CONTEXT,
        });
        testUSSTree = createUSSTree([], [sessionNode], createTreeView());
        ussApi = {
            create: vi.fn(),
            fileList: vi.fn().mockResolvedValue({ success: true, apiResponse: { items: [] } }),
            putContent: vi.fn(),
        };
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue(ussApi as any);
        errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("createUSSNode", () => {
        it("does not ask for a name in a read-only directory", async () => {
            const dir = ussNode("/z/public", Constants.USS_DIR_CONTEXT);
            makeReadOnly(dir.resourceUri.path);

            await USSActions.createUSSNode(dir, testUSSTree, "file");

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/public is read-only.");
            expect(globalMocks.mockShowInputBox).not.toHaveBeenCalled();
            expect(ussApi.create).not.toHaveBeenCalled();
        });

        it("does not create a directory in a read-only location entered for a profile", async () => {
            sessionNode.fullPath = "";
            makeReadOnly(`/${globalMocks.testProfile.name}/PROD`);
            globalMocks.mockShowInputBox.mockResolvedValueOnce("/PROD");

            await USSActions.createUSSNode(sessionNode, testUSSTree, "directory");

            expect(errorMessageSpy).toHaveBeenCalledWith("/PROD is read-only.");
            expect(globalMocks.mockShowInputBox).toHaveBeenCalledTimes(1);
            expect(ussApi.create).not.toHaveBeenCalled();
        });

        it("does not create a file whose path a rule makes read-only", async () => {
            const dir = ussNode("/z/ibmuser", Constants.USS_DIR_CONTEXT);
            makeReadOnly(`${dir.resourceUri.path}/build.lock`);
            globalMocks.mockShowInputBox.mockResolvedValueOnce("build.lock");
            const writeFileSpy = vi.spyOn(vscode.workspace.fs, "writeFile");

            await USSActions.createUSSNode(dir, testUSSTree, "file");

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/ibmuser/build.lock is read-only.");
            expect(ussApi.fileList).not.toHaveBeenCalled();
            expect(ussApi.create).not.toHaveBeenCalled();
            expect(writeFileSpy).not.toHaveBeenCalled();
        });

        it("creates a file in a writable directory", async () => {
            const dir = ussNode("/z/ibmuser", Constants.USS_DIR_CONTEXT);
            makeReadOnly();
            globalMocks.mockShowInputBox.mockResolvedValueOnce("hello.txt");
            vi.spyOn(vscode.workspace.fs, "writeFile").mockResolvedValue(undefined);
            vi.spyOn(SharedActions, "refreshProvider").mockResolvedValue(undefined);

            await USSActions.createUSSNode(dir, testUSSTree, "file").catch(() => undefined);

            expect(ussApi.create).toHaveBeenCalledWith("/z/ibmuser/hello.txt", "file");
            expect(errorMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("is read-only."));
        });
    });

    describe("uploading", () => {
        it("does not show the file picker for a read-only directory", async () => {
            const dir = ussNode("/z/public", Constants.USS_DIR_CONTEXT);
            makeReadOnly(dir.resourceUri.path);

            await USSActions.uploadDialog(dir, testUSSTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/public is read-only.");
            expect(globalMocks.showOpenDialog).not.toHaveBeenCalled();
        });

        it("does not ask for an encoding when uploading with encoding to a read-only directory", async () => {
            const dir = ussNode("/z/public", Constants.USS_DIR_CONTEXT);
            makeReadOnly(dir.resourceUri.path);
            const promptEncodingSpy = vi.spyOn(SharedUtils, "promptForUploadEncoding");

            await USSActions.uploadDialogWithEncoding(dir, testUSSTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/public is read-only.");
            expect(promptEncodingSpy).not.toHaveBeenCalled();
            expect(globalMocks.showOpenDialog).not.toHaveBeenCalled();
        });
    });

    describe("uploading to read-only paths", () => {
        const localFile = (name: string): vscode.Uri => vscode.Uri.file(path.join("/tmp/zxplore", name));

        it("does not upload a file whose target path is read-only", async () => {
            const dir = ussNode("/z/ibmuser", Constants.USS_DIR_CONTEXT);
            makeReadOnly(`${dir.resourceUri.path}/config.txt`);
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("config.txt")]);
            const progressSpy = vi.spyOn(Gui, "withProgress");

            await USSActions.uploadDialog(dir, testUSSTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/ibmuser/config.txt is read-only.");
            expect(progressSpy).not.toHaveBeenCalled();
            expect(ussApi.putContent).not.toHaveBeenCalled();
        });

        it("does not upload any files when one of the targets is read-only", async () => {
            const dir = ussNode("/z/ibmuser", Constants.USS_DIR_CONTEXT);
            makeReadOnly(`${dir.resourceUri.path}/config.txt`);
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("hello.txt"), localFile("config.txt")]);
            const progressSpy = vi.spyOn(Gui, "withProgress");

            await USSActions.uploadDialog(dir, testUSSTree, true);

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/ibmuser/config.txt is read-only.");
            expect(progressSpy).not.toHaveBeenCalled();
            expect(ussApi.putContent).not.toHaveBeenCalled();
        });

        it("does not upload with encoding when a target path is read-only", async () => {
            const dir = ussNode("/z/ibmuser", Constants.USS_DIR_CONTEXT);
            makeReadOnly(`${dir.resourceUri.path}/config.txt`);
            vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "text" });
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("config.txt")]);
            const progressSpy = vi.spyOn(Gui, "withProgress");

            await USSActions.uploadDialogWithEncoding(dir, testUSSTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/ibmuser/config.txt is read-only.");
            expect(progressSpy).not.toHaveBeenCalled();
            expect(ussApi.putContent).not.toHaveBeenCalled();
        });

        it("uploads files whose target paths are writable", async () => {
            const dir = ussNode("/z/ibmuser", Constants.USS_DIR_CONTEXT);
            makeReadOnly(`${dir.resourceUri.path}/config.txt`);
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("hello.bin")]);
            vi.spyOn(Gui, "withProgress").mockImplementation((_opts: any, task: any) =>
                task({ report: vi.fn() }, { isCancellationRequested: false })
            );
            vi.spyOn(testUSSTree, "getTreeView").mockReturnValue({ reveal: vi.fn() } as any);

            await USSActions.uploadDialog(dir, testUSSTree, true).catch(() => undefined);

            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(ussApi.putContent).toHaveBeenCalledWith(localFile("hello.bin").fsPath, "/z/ibmuser/hello.bin", { binary: true });
        });

        it("checks the directory a filtered profile is showing, not the profile itself", async () => {
            sessionNode.fullPath = "/etc";
            makeReadOnly(`/${globalMocks.testProfile.name}/etc`);
            const openDialogSpy = vi.spyOn(Gui, "showOpenDialog");

            await USSActions.uploadDialog(sessionNode, testUSSTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("/etc is read-only.");
            expect(openDialogSpy).not.toHaveBeenCalled();
        });

        it("checks the directory a filtered profile is showing when pasting", async () => {
            sessionNode.fullPath = "/etc";
            makeReadOnly(`/${globalMocks.testProfile.name}/etc`);
            const pasteSpy = vi.spyOn(sessionNode, "pasteUssTree");

            await USSActions.pasteUss(testUSSTree, sessionNode);

            expect(errorMessageSpy).toHaveBeenCalledWith("/etc is read-only.");
            expect(pasteSpy).not.toHaveBeenCalled();
        });
    });

    describe("deleteUSSFilesPrompt", () => {
        beforeEach(() => {
            Object.defineProperty(vscode.workspace, "getConfiguration", {
                value: vi.fn().mockReturnValue({ get: (_key: string, defaultVal: any) => defaultVal }),
                configurable: true,
            });
        });

        it("does not ask to delete a file that inherits read-only from its directory", async () => {
            const dir = ussNode("/etc", Constants.USS_DIR_CONTEXT);
            const file = ussNode("/etc/profile", Constants.USS_TEXT_FILE_CONTEXT, dir);
            makeReadOnly(dir.resourceUri.path, file.resourceUri.path);
            const warningSpy = vi.spyOn(Gui, "warningMessage");
            const deleteSpy = vi.spyOn(file, "deleteUSSNode");

            await USSActions.deleteUSSFilesPrompt(file, [file], testUSSTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("/etc/profile is read-only.");
            expect(warningSpy).not.toHaveBeenCalled();
            expect(deleteSpy).not.toHaveBeenCalled();
        });

        it("asks to delete a writable file in a read-only directory", async () => {
            const dir = ussNode("/z/ibmuser/cobol", Constants.USS_DIR_CONTEXT);
            const file = ussNode("/z/ibmuser/cobol/scratch.cbl", Constants.USS_TEXT_FILE_CONTEXT, dir);
            makeReadOnly(dir.resourceUri.path);
            const warningSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValue("Delete");
            const deleteSpy = vi.spyOn(file, "deleteUSSNode").mockResolvedValue(undefined);

            await USSActions.deleteUSSFilesPrompt(file, [file], testUSSTree);

            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(warningSpy).toHaveBeenCalled();
            expect(deleteSpy).toHaveBeenCalledWith(testUSSTree, "", false);
        });

        it("does not delete anything when one of the selected items is read-only", async () => {
            const writable = ussNode("/z/ibmuser/hello.txt", Constants.USS_TEXT_FILE_CONTEXT);
            const readOnly = ussNode("/z/ibmuser/cobol", Constants.USS_DIR_CONTEXT);
            makeReadOnly(readOnly.resourceUri.path);
            const warningSpy = vi.spyOn(Gui, "warningMessage");
            const writableDeleteSpy = vi.spyOn(writable, "deleteUSSNode");

            await USSActions.deleteUSSFilesPrompt(writable, [writable, readOnly], testUSSTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/ibmuser/cobol is read-only.");
            expect(warningSpy).not.toHaveBeenCalled();
            expect(writableDeleteSpy).not.toHaveBeenCalled();
        });
    });

    describe("pasteUss", () => {
        it("does not paste into a read-only directory", async () => {
            const dir = ussNode("/z/public", Constants.USS_DIR_CONTEXT);
            makeReadOnly(dir.resourceUri.path);
            const pasteSpy = vi.spyOn(dir, "pasteUssTree");

            await USSActions.pasteUss(testUSSTree, dir);

            expect(errorMessageSpy).toHaveBeenCalledWith("/z/public is read-only.");
            expect(pasteSpy).not.toHaveBeenCalled();
        });
    });
});
