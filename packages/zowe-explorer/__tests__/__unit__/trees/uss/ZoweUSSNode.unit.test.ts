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

import { Mock } from "vitest";

import * as vscode from "vscode";
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import * as zosmf from "@zowe/zosmf-for-zowe-sdk";
import { Gui, imperative, ProfilesCache, UssDirectory, UssFile, Validation, ZoweScheme } from "@zowe/zowe-explorer-api";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { Profiles } from "../../../../src/configuration/Profiles";
import { ZoweUSSNode } from "../../../../src/trees/uss/ZoweUSSNode";
import {
    createISession,
    createISessionWithoutCredentials,
    createIProfile,
    createFileResponse,
    createTreeView,
    createInstanceOfProfile,
    createValidIProfile,
} from "../../../__mocks__/mockCreators/shared";
import { createUSSNode, createUSSSessionNode, createUSSTree } from "../../../__mocks__/mockCreators/uss";
import { Constants } from "../../../../src/configuration/Constants";
import { ZoweLocalStorage } from "../../../../src/tools/ZoweLocalStorage";
import { UssFSProvider } from "../../../../src/trees/uss/UssFSProvider";
import { MockedProperty } from "../../../__mocks__/mockUtils";
import { ZoweLogger } from "../../../../src/tools/ZoweLogger";
import { USSUtils } from "../../../../src/trees/uss/USSUtils";
import { SharedTreeProviders } from "../../../../src/trees/shared/SharedTreeProviders";
import { USSFileStructure } from "../../../../src/trees/uss/USSFileStructure";
import { SharedUtils } from "../../../../src/trees/shared/SharedUtils";
import { SettingsConfig } from "../../../../src/configuration/SettingsConfig";
import { SharedContext } from "../../../../src/trees/shared/SharedContext";
import { IconGenerator } from "../../../../src/icons/IconGenerator";
import { IconUtils } from "../../../../src/icons/IconUtils";

vi.mock("fs");

function createGlobalMocks() {
    const globalMocks = {
        ussFile: vi.fn(),
        Download: vi.fn(),
        mockTextDocument: { uri: vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/sestest/path/to/node" }) } as vscode.TextDocument,
        textDocumentsArray: new Array<vscode.TextDocument>(),
        openedDocumentInstance: vi.fn(),
        onDidSaveTextDocument: vi.fn(),
        showErrorMessage: vi.fn(),
        mockShowTextDocument: vi.fn(),
        showInformationMessage: vi.fn(),
        getConfiguration: vi.fn(),
        downloadUSSFile: vi.fn(),
        setStatusBarMessage: vi.spyOn(Gui, "setStatusBarMessage").mockReturnValue({ dispose: vi.fn() }),
        showInputBox: vi.fn(),
        mockExecuteCommand: vi.fn(),
        mockLoadNamedProfile: vi.fn(),
        showQuickPick: vi.fn(),
        isFileTagBinOrAscii: vi.fn(),
        Delete: vi.fn(),
        Utilities: vi.fn(),
        withProgress: vi.fn(),
        createSessCfgFromArgs: vi.fn(),
        ZosmfSession: vi.fn(),
        getUssApiMock: vi.fn(),
        ProgressLocation: vi.fn().mockImplementation(() => {
            return {
                Notification: 15,
            };
        }),
        session: createISession(),
        profileOne: createIProfile(),
        profileOps: null,
        response: createFileResponse({ etag: "123" }),
        ussApi: null,
        mockShowWarningMessage: vi.fn(),
        fileExistsCaseSensitveSync: vi.fn(),
        readText: vi.fn(),
        fileToUSSFile: vi.fn(),
        basePath: vi.fn(),
        FileSystemProvider: {
            createDirectory: vi.fn(),
            createLocalDirectory: vi.fn(),
        },
        loggerError: vi.spyOn(ZoweLogger, "error").mockImplementation((() => undefined) as any),
    };
    globalMocks.createSessCfgFromArgs.mockReturnValue(globalMocks.session);

    globalMocks["textDocumentsMock"] = new MockedProperty(vscode.workspace, "textDocuments", undefined, globalMocks.textDocumentsArray);
    globalMocks["readTextMock"] = new MockedProperty(vscode.env.clipboard, "readText", undefined, globalMocks.readText);

    vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation(globalMocks.FileSystemProvider.createDirectory);
    vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation(globalMocks.FileSystemProvider.createLocalDirectory);
    vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);

    globalMocks.textDocumentsArray.push(globalMocks.mockTextDocument);
    globalMocks.profileOps = createInstanceOfProfile(globalMocks.profileOne);
    Object.defineProperty(globalMocks.profileOps, "loadNamedProfile", {
        value: vi.fn(),
    });
    globalMocks.ussApi = ZoweExplorerApiRegister.getUssApi(globalMocks.profileOne);
    globalMocks.mockLoadNamedProfile.mockReturnValue(globalMocks.profileOne);
    globalMocks.getUssApiMock.mockReturnValue(globalMocks.ussApi);
    ZoweExplorerApiRegister.getUssApi = globalMocks.getUssApiMock.bind(ZoweExplorerApiRegister);

    Object.defineProperty(vscode.workspace, "onDidSaveTextDocument", {
        value: globalMocks.onDidSaveTextDocument,
        configurable: true,
    });
    Object.defineProperty(vscode.commands, "executeCommand", {
        value: globalMocks.mockExecuteCommand,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showQuickPick", { value: globalMocks.showQuickPick, configurable: true });

    Object.defineProperty(vscode.window, "showInformationMessage", {
        value: globalMocks.showInformationMessage,
        configurable: true,
    });
    Object.defineProperty(Gui, "showTextDocument", {
        value: globalMocks.mockShowTextDocument,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showErrorMessage", {
        value: globalMocks.showErrorMessage,
        configurable: true,
    });
    vi.spyOn(Gui, "errorMessage").mockImplementation(globalMocks.showErrorMessage);
    Object.defineProperty(vscode.window, "showWarningMessage", {
        value: globalMocks.mockShowWarningMessage,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showInputBox", { value: globalMocks.showInputBox, configurable: true });
    Object.defineProperty(vscode.window, "createTreeView", {
        value: vi.fn().mockReturnValue({ onDidCollapseElement: vi.fn() }),
        configurable: true,
    });
    vi.spyOn(zosmf.ZosmfSession, "createSessCfgFromArgs").mockImplementation(globalMocks.createSessCfgFromArgs as any);
    vi.spyOn(zosfiles.Download, "ussFile").mockImplementation(globalMocks.ussFile as any);
    vi.spyOn(zosfiles.Delete, "ussFile").mockImplementation(globalMocks.ussFile as any);
    vi.spyOn(zosfiles.Utilities, "isFileTagBinOrAscii").mockImplementation(globalMocks.isFileTagBinOrAscii as any);
    Object.defineProperty(Profiles, "createInstance", {
        value: vi.fn(() => globalMocks.profileOps),
        configurable: true,
    });
    Object.defineProperty(Profiles, "getInstance", {
        value: vi.fn(() => globalMocks.profileOps),
        configurable: true,
    });
    Object.defineProperty(vscode, "ProgressLocation", { value: globalMocks.ProgressLocation, configurable: true });
    Object.defineProperty(vscode.window, "withProgress", { value: globalMocks.withProgress, configurable: true });
    Object.defineProperty(USSUtils, "fileExistsCaseSensitveSync", {
        value: globalMocks.fileExistsCaseSensitveSync,
        configurable: true,
    });
    Object.defineProperty(ZoweLocalStorage, "globalState", {
        value: {
            get: () => ({ persistence: true, favorites: [], history: [], sessions: ["zosmf"], searchHistory: [], fileHistory: [] }),
            update: vi.fn(),
            keys: () => [],
        },
        configurable: true,
    });
    Object.defineProperty(ProfilesCache, "getProfileSessionWithVscProxy", {
        value: vi.fn().mockReturnValue(globalMocks.session),
        configurable: true,
    });
    return globalMocks;
}

describe("ZoweUSSNode Unit Tests - Initialization of class", () => {
    it("Checks that the ZoweUSSNode structure matches the snapshot", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.withProgress.mockImplementation((progLocation, callback) => {
            return callback();
        });
        const rootNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.USS_SESSION_CONTEXT,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        rootNode.fullPath = "/";
        rootNode.dirty = true;
        const testDir = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: rootNode,
            parentPath: rootNode.fullPath,
            profile: globalMocks.profileOne,
        });
        const testFile = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testDir,
            parentPath: testDir.fullPath,
            profile: globalMocks.profileOne,
        });
        testFile.contextValue = Constants.USS_TEXT_FILE_CONTEXT;
        expect(JSON.stringify(rootNode.iconPath)).toContain("folder-root-unverified-closed.svg");
        expect(JSON.stringify(testDir.iconPath)).toContain("folder-closed.svg");
        expect(JSON.stringify(testFile.iconPath)).toContain("document.svg");
        rootNode.iconPath = "Ref: 'folder.svg'";
        testDir.iconPath = "Ref: 'folder.svg'";
        testFile.iconPath = "Ref: 'document.svg'";
        expect(testFile).toMatchSnapshot();
    });

    it("Tests that creating a new USS node initializes all methods and properties", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.withProgress.mockImplementation((progLocation, callback) => {
            return callback();
        });
        const testNode = new ZoweUSSNode({
            label: "/u",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        testNode.contextValue = Constants.USS_SESSION_CONTEXT;
        expect(testNode.label).toBeDefined();
        expect(testNode.collapsibleState).toBeDefined();
        expect(testNode.label).toBeDefined();
        expect(testNode.getParent()).toBeUndefined();
        expect(testNode.getSession()).toBeDefined();
    });

    it("Tests that creating a new binary USS node initializes all methods and properties", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.withProgress.mockImplementation((progLocation, callback) => {
            return callback();
        });
        const testNode = new ZoweUSSNode({
            label: "/u",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        testNode.contextValue = Constants.USS_SESSION_CONTEXT;
        expect(testNode.label).toBeDefined();
        expect(testNode.collapsibleState).toBeDefined();
        expect(testNode.label).toBeDefined();
        expect(testNode.getParent()).toBeUndefined();
        expect(testNode.getSession()).toBeDefined();
    });

    it("Sets tooltip to label for INFORMATION_CONTEXT", async () => {
        const globalMocks = createGlobalMocks();

        const placeholderNode = new ZoweUSSNode({
            label: vscode.l10n.t("Use the search button 🔎 to list USS files"),
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: {} as any,
            contextOverride: Constants.INFORMATION_CONTEXT,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        expect(placeholderNode.contextValue).toBe(Constants.INFORMATION_CONTEXT);
        expect(placeholderNode.tooltip).toBe("Use the search button 🔎 to list USS files");
        expect(placeholderNode.command?.command).toBe("zowe.placeholderCommand");
    });

    it("Tests that a favorited node's tooltip displays the profile name and type instead of the path", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.withProgress.mockImplementation((progLocation, callback) => {
            return callback();
        });

        const favoriteFile = new ZoweUSSNode({
            label: "/u/myuser/usstest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: {
                contextValue: Constants.FAV_PROFILE_CONTEXT,
            } as any,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });

        expect(favoriteFile.tooltip).toContain(`Profile: ${globalMocks.profileOne.name}`);
        expect(favoriteFile.tooltip).toContain(`Profile Type: ${globalMocks.profileOne.type}`);
        expect(favoriteFile.tooltip).toContain(`Path: /u/myuser/usstest`);
    });
});

describe("ZoweUSSNode Unit Tests - Function node.getSession()", () => {
    it("Tests that node.getSession() returns the proper globalMocks.session", async () => {
        const globalMocks = createGlobalMocks();

        // Creating a rootNode
        const rootNode = new ZoweUSSNode({
            label: "root",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        rootNode.contextValue = Constants.USS_SESSION_CONTEXT;
        const subNode = new ZoweUSSNode({
            label: Constants.DS_PDS_CONTEXT,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: rootNode,
            profile: globalMocks.profileOne,
        });
        const child = new ZoweUSSNode({
            label: "child",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: subNode,
            profile: globalMocks.profileOne,
        });

        const returnedSession = child.getSession();
        expect(returnedSession).toBeDefined();
        expect(returnedSession).toStrictEqual(globalMocks.session);
    });
});

describe("ZoweUSSNode Unit Tests - Function node.refreshUSS()", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            node: null,
            testUSSTree: null,
            putUSSPayload: vi.fn().mockResolvedValue(`{"stdout":[""]}`),
            ussNode: new ZoweUSSNode({
                label: "usstest",
                collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
            }),
            ussNodeFav: new ZoweUSSNode({
                label: "[sestest]: usstest",
                collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
            }),
            fetchFileAtUri: vi.fn(),
        };

        vi.spyOn(UssFSProvider.instance, "fetchFileAtUri").mockImplementation(newMocks.fetchFileAtUri);

        newMocks.ussNode.contextValue = Constants.USS_SESSION_CONTEXT;
        newMocks.ussNode.fullPath = "/u/myuser";
        newMocks.node = new ZoweUSSNode({
            label: "test-node",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: newMocks.ussNode,
            parentPath: "/",
        });
        newMocks.node.fullPath = "/u/myuser";
        newMocks.testUSSTree = createUSSTree([newMocks.ussNodeFav], [newMocks.ussNode], createTreeView());
        newMocks.ussNodeFav.contextValue = Constants.USS_TEXT_FILE_CONTEXT + Constants.FAV_SUFFIX;
        newMocks.ussNodeFav.fullPath = "/u/myuser/usstest";
        newMocks.ussNodeFav.tooltip = "/u/myuser/usstest";
        globalMocks.withProgress.mockImplementation((progLocation, callback) => {
            return callback();
        });

        Object.defineProperty(newMocks.node, "openedDocumentInstance", { get: globalMocks.openedDocumentInstance });
        vi.spyOn(zosfiles.Utilities, "putUSSPayload").mockImplementation(newMocks.putUSSPayload as any);

        return newMocks;
    }

    it("Tests that node.refreshUSS() works correctly", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.ussFile.mockResolvedValue(globalMocks.response);

        await blockMocks.node.refreshUSS();

        expect(blockMocks.fetchFileAtUri.mock.calls.length).toBe(1);
        expect(blockMocks.node.downloaded).toBe(true);
    });

    it("Tests that node.refreshUSS() works correctly with exception thrown in process", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.fetchFileAtUri.mockRejectedValueOnce(Error(""));
        await blockMocks.node.refreshUSS();

        expect(blockMocks.fetchFileAtUri.mock.calls.length).toBe(1);
        expect(blockMocks.node.downloaded).toBe(false);
    });

    it("Tests that node.refreshUSS() throws an error when context value is invalid", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const badContextValueParent = new ZoweUSSNode({
            label: "test-parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.ussNode,
            parentPath: "/",
        });
        badContextValueParent.contextValue = Constants.DS_PDS_CONTEXT;
        const childNode = new ZoweUSSNode({
            label: "test-node",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: badContextValueParent,
            parentPath: "/",
        });
        await expect(childNode.refreshUSS()).rejects.toThrow();
        expect(globalMocks.showErrorMessage).toHaveBeenCalledTimes(1);
    });
    it("Tests that node.refreshUSS() works correctly for files under directories", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        blockMocks.ussNode.contextValue = Constants.USS_DIR_CONTEXT;
        globalMocks.ussFile.mockResolvedValueOnce(globalMocks.response);

        await blockMocks.node.refreshUSS();

        expect(blockMocks.fetchFileAtUri.mock.calls.length).toBe(1);
        expect(blockMocks.node.downloaded).toBe(true);
    });
    it("Tests that node.refreshUSS() works correctly for favorited files/directories", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        blockMocks.ussNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        globalMocks.ussFile.mockResolvedValueOnce(globalMocks.response);

        await blockMocks.node.refreshUSS();

        expect(blockMocks.fetchFileAtUri.mock.calls.length).toBe(1);
        expect(blockMocks.node.downloaded).toBe(true);
    });
});

describe("ZoweUSSNode Unit Tests - Function node.getEtag()", () => {
    it("Tests that getEtag() returns a value", async () => {
        const globalMocks = createGlobalMocks();

        const rootNode = new ZoweUSSNode({
            label: "gappy",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        expect(rootNode.getEtag() === "123");
    });
});

describe("ZoweUSSNode Unit Tests - Function node.rename()", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            ussDir: new ZoweUSSNode({
                label: "usstest",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
                parentPath: "/u/user",
            }),
            providerSpy: vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue({
                ds: { addSingleSession: vi.fn(), mSessionNodes: [], setStatusForSession: vi.fn(), refresh: vi.fn() } as any,
                uss: { addSingleSession: vi.fn(), mSessionNodes: [], setStatusForSession: vi.fn(), refresh: vi.fn() } as any,
                job: { addSingleSession: vi.fn(), mSessionNodes: [], setStatusForSession: vi.fn(), refresh: vi.fn() } as any,
            }),
            renameSpy: vi.spyOn(UssFSProvider.instance, "rename").mockImplementation((() => undefined) as any),
            getEncodingForFile: vi.spyOn(UssFSProvider.instance as any, "getEncodingForFile").mockReturnValue(undefined),
        };
        newMocks.ussDir.contextValue = Constants.USS_DIR_CONTEXT;
        return newMocks;
    }

    it("Tests that when rename fails, an error message is thrown", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const newFullPath = "/u/user/newName";
        const errMessageMock = vi.spyOn(Gui, "errorMessage").mockImplementation((() => undefined) as any);
        const renameMock = vi.spyOn(UssFSProvider.instance, "rename").mockRejectedValueOnce(new Error("Rename error: file is busy"));
        await blockMocks.ussDir.rename(newFullPath);

        errMessageMock.mockRestore();
        renameMock.mockRestore();
    });

    it("Tests that rename updates and refreshes the UI components of the node", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const newFullPath = "/u/user/newName";
        await blockMocks.ussDir.rename(newFullPath);

        // Expect renamed node's labels to be updated with newName
        expect(blockMocks.ussDir.fullPath).toEqual(newFullPath);
        expect(blockMocks.ussDir.label).toEqual("newName");
        expect(blockMocks.ussDir.tooltip).toEqual(newFullPath);

        // Expect node to be refreshed in UI after rename
        expect(blockMocks.providerSpy).toHaveBeenCalled();
        blockMocks.providerSpy.mockClear();
    });
    it("Tests that rename updates and refreshes the UI components of any loaded children for a node", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        // Child dir of blockMocks.ussDir
        const ussSubDir = new ZoweUSSNode({
            label: "ussSubDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.ussDir,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u/user/ussDir",
        });
        ussSubDir.contextValue = Constants.USS_DIR_CONTEXT;
        blockMocks.ussDir.children.push(ussSubDir);
        // ussSubDir child file
        const ussSubDirChild = new ZoweUSSNode({
            label: "ussChildFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: ussSubDir,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u/user/ussDir/ussSubDir",
        });
        ussSubDirChild.contextValue = Constants.USS_TEXT_FILE_CONTEXT;
        ussSubDir.children.push(ussSubDirChild);

        const newFullPath = "/u/user/newName";
        await blockMocks.ussDir.rename(newFullPath);

        // Expect renamed ussDir's loaded descendants to have USS paths (without profile prefix)
        expect(ussSubDir.fullPath).toEqual(`${newFullPath}/ussSubDir`);
        expect(ussSubDir.tooltip).toContain(`${newFullPath}/ussSubDir`);
        expect(ussSubDirChild.fullPath).toEqual(`${newFullPath}/ussSubDir/ussChildFile`);
        expect(ussSubDirChild.tooltip).toContain(`${newFullPath}/ussSubDir/ussChildFile`);
        expect(ussSubDir.fullPath.startsWith(`/${globalMocks.profileOne.name}/`)).toBe(false);
        expect(ussSubDirChild.fullPath.startsWith(`/${globalMocks.profileOne.name}/`)).toBe(false);
    });

    it("Uses node resourceUri as source path during rename", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        const ussFile = new ZoweUSSNode({
            label: "testFile3.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u/user",
        });
        ussFile.contextValue = Constants.USS_TEXT_FILE_CONTEXT;

        // Simulate a stale/corrupted fullPath that already includes the profile name.
        ussFile.fullPath = `/${globalMocks.profileOne.name}/u/user/testFile3.txt`;
        ussFile.resourceUri = vscode.Uri.from({
            scheme: ZoweScheme.USS,
            path: `/${globalMocks.profileOne.name}/u/user/testFile3.txt`,
        });

        const renameMock = vi.spyOn(vscode.workspace.fs, "rename").mockResolvedValue(undefined);
        await ussFile.rename(`/${globalMocks.profileOne.name}/u/user/testFile4.txt`);

        const [actualOldUri, actualNewUri] = renameMock.mock.calls.at(-1);
        expect(actualOldUri.path).toBe(`/${globalMocks.profileOne.name}/u/user/testFile3.txt`);
        expect(actualNewUri.path).toBe(`/${globalMocks.profileOne.name}/u/user/testFile4.txt`);
        expect(ussFile.fullPath).toBe("/u/user/testFile4.txt");
        renameMock.mockRestore();
    });

    it("Retries rename after catching FileExists error and deleting local entry", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const newFullPath = "/u/user/newName";
        const entries = new Map();
        entries.set("newName", { dummy: "entry" });

        const parentMock = {
            entries,
        };

        const newUri = vscode.Uri.from({
            scheme: "zowe-uss",
            query: "",
            path: "/sestest/u/user/newName",
        });

        const fileExistsError = Object.assign(vscode.FileSystemError.FileExists("file exists"), { code: "FileExists" });
        const renameMock = vi.spyOn(vscode.workspace.fs, "rename").mockRejectedValueOnce(fileExistsError).mockResolvedValueOnce(undefined);

        const lookupParentSpy = vi.spyOn(UssFSProvider.instance, "lookupParentDirectory").mockReturnValue(parentMock);

        await blockMocks.ussDir.rename(newFullPath);
        expect(renameMock).toHaveBeenCalledTimes(2);
        expect(lookupParentSpy).toHaveBeenCalledWith(newUri);
        expect(parentMock.entries.has("newName")).toBe(false);
    });
    it("Throws unexpected error during rename", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const newFullPath = "/u/user/newName";

        const unexpectedError = new Error("Unexpected failure");

        const renameMock = vi.spyOn(vscode.workspace.fs, "rename").mockRejectedValueOnce(unexpectedError);
        renameMock.mockClear();

        await expect(blockMocks.ussDir.rename(newFullPath)).rejects.toThrow("Unexpected failure");

        expect(renameMock).toHaveBeenCalledTimes(1);

        renameMock.mockRestore();
    });
});

describe("ZoweUSSNode Unit Tests - Function node.reopen()", () => {
    it("Tests that reopen works for a file with closed tab", async () => {
        const globalMocks = createGlobalMocks();
        const hasClosedTab = true;
        const ussFile = new ZoweUSSNode({
            label: "usstest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        ussFile.contextValue = Constants.USS_TEXT_FILE_CONTEXT;
        const vscodeCommandSpy = vi.spyOn(vscode.commands, "executeCommand");

        await ussFile.reopen(hasClosedTab);

        expect(vscodeCommandSpy.mock.calls[0][0]).toEqual("vscode.open");
        expect(vscodeCommandSpy.mock.calls[0][1]).toEqual(ussFile.resourceUri);
        vscodeCommandSpy.mockClear();
    });

    it("Tests that reopen() opens a file if asked to refresh a closed file", async () => {
        const globalMocks = createGlobalMocks();

        const vscodeCommandSpy = vi.spyOn(vscode.commands, "executeCommand");

        const rootNode = new ZoweUSSNode({
            label: "gappy",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        rootNode.contextValue = Constants.USS_TEXT_FILE_CONTEXT;

        await rootNode.reopen(true);

        expect(vscodeCommandSpy).toHaveBeenCalledWith("vscode.open", rootNode.resourceUri);
        vscodeCommandSpy.mockClear();
    });
});

describe("ZoweUSSNode Unit Tests - node.setEncoding() and encoding behaviors", () => {
    let setEncodingForFileMock: any;
    let getEncodingMock: any;

    beforeEach(() => {
        setEncodingForFileMock = vi.spyOn(UssFSProvider.instance, "setEncodingForFile").mockImplementation((() => undefined) as any);
        getEncodingMock = vi.spyOn(UssFSProvider.instance as any, "getEncodingForFile");
    });

    afterEach(() => {
        setEncodingForFileMock.mockRestore();
        getEncodingMock.mockRestore();
    });

    it("sets encoding to binary", () => {
        const globalMocks = createGlobalMocks();
        const binaryEncoding = { kind: "binary" };
        getEncodingMock.mockReturnValue(binaryEncoding);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        node.setEncoding(binaryEncoding);
        expect(setEncodingForFileMock).toHaveBeenCalledWith(node.resourceUri, binaryEncoding);
        expect(node.tooltip).toContain("Encoding: Binary");
        expect(node.contextValue).toEqual(Constants.USS_BINARY_FILE_CONTEXT);
        expect(JSON.stringify(node.iconPath)).toContain("document-binary.svg");
    });

    it("sets encoding to text", () => {
        const globalMocks = createGlobalMocks();
        const textEncoding = { kind: "text" };
        getEncodingMock.mockReturnValue(textEncoding);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        node.setEncoding(textEncoding);
        expect(setEncodingForFileMock).toHaveBeenCalledWith(node.resourceUri, textEncoding);
        expect(node.tooltip).not.toContain("Encoding:");
        expect(node.contextValue).toEqual(Constants.USS_TEXT_FILE_CONTEXT);
    });

    it("sets encoding to other codepage", () => {
        const globalMocks = createGlobalMocks();
        const otherEncoding = { kind: "other", codepage: "IBM-1047" };
        getEncodingMock.mockReturnValue(otherEncoding);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        node.setEncoding(otherEncoding);
        expect(setEncodingForFileMock).toHaveBeenCalledWith(node.resourceUri, otherEncoding);
        expect(node.tooltip).toContain("Encoding: IBM-1047");
    });

    it("sets encoding for favorite node", () => {
        const globalMocks = createGlobalMocks();
        const parentNode = new ZoweUSSNode({
            label: "favoriteTest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            profile: globalMocks.profileOne,
        });
        parentNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const textEncoding = { kind: "text" };
        getEncodingMock.mockReturnValue(textEncoding);
        const node = new ZoweUSSNode({ label: "encodingTest", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode });
        node.setEncoding(textEncoding);
        expect(setEncodingForFileMock).toHaveBeenCalledWith(node.resourceUri, textEncoding);
        expect(node.contextValue).toEqual(Constants.USS_TEXT_FILE_CONTEXT + Constants.FAV_SUFFIX);
    });

    it.each([
        ["binary", { kind: "binary" }, Constants.USS_BINARY_FILE_CONTEXT],
        ["text", { kind: "text" }, Constants.USS_TEXT_FILE_CONTEXT],
        ["another codepage", { kind: "other", codepage: "IBM-1047" }, Constants.USS_TEXT_FILE_CONTEXT],
        ["no", undefined, Constants.USS_TEXT_FILE_CONTEXT],
    ])("keeps a symlink marked as a symlink when setting %s encoding", (_name, encoding, baseContext) => {
        const globalMocks = createGlobalMocks();
        getEncodingMock.mockReturnValue(encoding);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
            isSymlink: true,
        });
        node.setEncoding(encoding);
        expect(node.contextValue).toEqual(baseContext + Constants.SYMLINK_SUFFIX);
        expect(SharedContext.isSymlink(node)).toBe(true);
        expect(JSON.stringify(node.iconPath)).toContain("file-symlink-file.svg");
    });

    it("keeps a symlink in favorites marked as both a favorite and a symlink when setting encoding", () => {
        const globalMocks = createGlobalMocks();
        const parentNode = new ZoweUSSNode({
            label: "favoriteTest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            profile: globalMocks.profileOne,
        });
        parentNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const binaryEncoding = { kind: "binary" };
        getEncodingMock.mockReturnValue(binaryEncoding);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode,
            isSymlink: true,
        });
        node.setEncoding(binaryEncoding);
        expect(SharedContext.isSymlink(node)).toBe(true);
        expect(SharedContext.isFavorite(node)).toBe(true);
        expect(SharedContext.isBinary(node)).toBe(true);
    });

    it("resets encoding to undefined", () => {
        const globalMocks = createGlobalMocks();
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        getEncodingMock.mockReturnValue(undefined);
        node.setEncoding(undefined as any);
        expect(setEncodingForFileMock).toHaveBeenCalledWith(node.resourceUri, undefined);
    });

    it("fails to set encoding for session node", () => {
        const globalMocks = createGlobalMocks();
        const node = new ZoweUSSNode({
            label: "sessionTest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: globalMocks.profileOne,
        });
        node.contextValue = Constants.USS_SESSION_CONTEXT;
        expect(node.setEncoding.bind(node)).toThrow("Cannot set encoding for node with context ussSession");
    });

    it("does not mark node as dirty when setting encoding", () => {
        const globalMocks = createGlobalMocks();
        const binaryEncoding = { kind: "binary" };
        getEncodingMock.mockReturnValue(binaryEncoding);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        node.dirty = false;
        node.setEncoding(binaryEncoding);
        // Verify that dirty flag is not set to true, preventing parent refresh
        expect(node.dirty).toBe(false);
    });

    it("calls nodeDataChanged instead of refreshElement when setting encoding", () => {
        const globalMocks = createGlobalMocks();
        const binaryEncoding = { kind: "binary" };
        getEncodingMock.mockReturnValue(binaryEncoding);

        // Mock the USS tree provider
        const mockNodeDataChanged = vi.fn();
        const mockUssProvider = {
            nodeDataChanged: mockNodeDataChanged,
        };
        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue({
            uss: mockUssProvider,
        } as any);

        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });

        node.setEncoding(binaryEncoding);

        // Verify nodeDataChanged was called (which only repaints, doesn't refresh)
        expect(mockNodeDataChanged).toHaveBeenCalledWith(node);
    });
});

describe("ZoweUSSNode Unit Tests - Function node.setIcon()", () => {
    it("calls nodeDataChanged instead of refreshElement to prevent tree collapse", () => {
        const globalMocks = createGlobalMocks();
        const mockNodeDataChanged = vi.fn();
        const mockUssProvider = {
            nodeDataChanged: mockNodeDataChanged,
        };
        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue({
            uss: mockUssProvider,
        } as any);

        const node = new ZoweUSSNode({
            label: "iconTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });

        const iconPath = {
            light: "/path/to/light/icon.svg",
            dark: "/path/to/dark/icon.svg",
        };

        node.setIcon(iconPath);

        // Verify nodeDataChanged was called instead of refreshElement
        expect(mockNodeDataChanged).toHaveBeenCalledWith(node);
        expect(node.iconPath).toEqual(iconPath);
    });

    it("handles missing USS provider gracefully", () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue({
            uss: undefined,
        } as any);

        const node = new ZoweUSSNode({
            label: "iconTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });

        const iconPath = {
            light: "/path/to/light/icon.svg",
            dark: "/path/to/dark/icon.svg",
        };

        // Should not throw error when provider is undefined
        expect(() => node.setIcon(iconPath)).not.toThrow();
        expect(node.iconPath).toEqual(iconPath);
    });

    it("handles missing nodeDataChanged method gracefully", () => {
        const globalMocks = createGlobalMocks();
        const mockUssProvider = {} as any; // Provider without nodeDataChanged
        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue({
            uss: mockUssProvider,
        } as any);

        const node = new ZoweUSSNode({
            label: "iconTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });

        const iconPath = {
            light: "/path/to/light/icon.svg",
            dark: "/path/to/dark/icon.svg",
        };

        // Should not throw error when nodeDataChanged is undefined
        expect(() => node.setIcon(iconPath)).not.toThrow();
        expect(node.iconPath).toEqual(iconPath);
    });
});

describe("ZoweUSSNode Unit Tests - Function node.deleteUSSNode()", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            ussNode: null,
            testUSSTree: null,
            mParent: new ZoweUSSNode({
                label: "parentNode",
                collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
            }),
            fspDelete: vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any),
        };

        newMocks.ussNode = new ZoweUSSNode({
            label: "usstest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: newMocks.mParent,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        newMocks.ussNode.contextValue = Constants.USS_SESSION_CONTEXT;
        newMocks.ussNode.fullPath = "/u/myuser";
        newMocks.testUSSTree = createUSSTree([], [newMocks.ussNode], createTreeView());
        globalMocks.withProgress.mockImplementation((progLocation, callback) => {
            return callback();
        });

        return newMocks;
    }

    it("Tests that node is deleted if user verified", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");
        await blockMocks.ussNode.deleteUSSNode(blockMocks.testUSSTree, "", false);
        expect(blockMocks.testUSSTree.nodeDataChanged).toHaveBeenCalled();
    });

    it("Tests that node is not deleted if user did not verify", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");
        await blockMocks.ussNode.deleteUSSNode(blockMocks.testUSSTree, "", true);
        expect(blockMocks.testUSSTree.nodeDataChanged).not.toHaveBeenCalled();
    });

    it("Tests that node is not deleted if user cancelled", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce(undefined);
        await blockMocks.ussNode.deleteUSSNode(blockMocks.testUSSTree, "", true);
        expect(blockMocks.testUSSTree.nodeDataChanged).not.toHaveBeenCalled();
    });

    it("Tests that node is not deleted if an error thrown", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");
        vi.spyOn(vscode.workspace.fs, "delete").mockImplementationOnce(() => {
            throw Error("testError");
        });

        try {
            await blockMocks.ussNode.deleteUSSNode(blockMocks.testUSSTree, "", false);
        } catch (err) {
            // Prevent exception from failing test
        }

        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(1);
        expect(blockMocks.testUSSTree.refresh).not.toHaveBeenCalled();
    });

    it("Tests that open USS file editors are closed when file is deleted", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        const ussFileNode = new ZoweUSSNode({
            label: "testfile.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.mParent,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        ussFileNode.fullPath = "/u/myuser/testfile.txt";
        ussFileNode.parentPath = "/u/myuser";

        const fileTab = { input: { uri: ussFileNode.resourceUri } };
        (vscode.window.tabGroups as any).all = [{ tabs: [fileTab] }];
        (vscode.window.tabGroups.close as Mock).mockResolvedValue(undefined);

        await ussFileNode.deleteUSSNode(blockMocks.testUSSTree, "", false);

        expect(vscode.window.tabGroups.close).toHaveBeenCalledWith([fileTab]);
        (vscode.window.tabGroups as any).all = [];
    });

    it("Tests that open USS folder editors are closed when folder is deleted", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        const ussFolderNode = new ZoweUSSNode({
            label: "testfolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: blockMocks.mParent,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        ussFolderNode.fullPath = "/u/myuser/testfolder";
        ussFolderNode.parentPath = "/u/myuser";
        ussFolderNode.contextValue = Constants.USS_DIR_CONTEXT;

        const childTab = { input: { uri: { path: ussFolderNode.resourceUri.path + "/file1.txt" } } };
        const unrelatedTab = { input: { uri: { path: "/other/unrelated.txt" } } };
        (vscode.window.tabGroups as any).all = [{ tabs: [childTab, unrelatedTab] }];
        (vscode.window.tabGroups.close as Mock).mockResolvedValue(undefined);

        await ussFolderNode.deleteUSSNode(blockMocks.testUSSTree, "", false);

        expect(vscode.window.tabGroups.close).toHaveBeenCalledWith([childTab]);
        (vscode.window.tabGroups as any).all = [];
    });

    it("Tests that deletion does not close tabs when no resourceUri", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        const ussFileNode = new ZoweUSSNode({
            label: "testfile.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.mParent,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        ussFileNode.fullPath = "/u/myuser/testfile.txt";
        ussFileNode.parentPath = "/u/myuser";
        ussFileNode.resourceUri = undefined;

        (vscode.window.tabGroups.close as Mock).mockClear();
        (vscode.window.tabGroups as any).all = [];

        await ussFileNode.deleteUSSNode(blockMocks.testUSSTree, "", false);

        expect(vscode.window.tabGroups.close).not.toHaveBeenCalled();
    });
});

describe("ZoweUSSNode Unit Tests - Function node.getChildren()", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            rootNode: new ZoweUSSNode({
                label: "/u",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
            }),
            childNode: null,
            testCombinedProfile: createValidIProfile(),
        };
        newMocks.childNode = new ZoweUSSNode({
            label: "root",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "root",
        });
        globalMocks.withProgress.mockImplementation((progLocation, callback) => {
            return callback();
        });

        return newMocks;
    }

    it("Tests that node.getChildren() returns the correct Thenable<ZoweUSSNode[]>", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.rootNode.contextValue = Constants.USS_DIR_CONTEXT;
        blockMocks.rootNode.dirty = false;
        blockMocks.rootNode.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;

        const setAttrsMock = vi.spyOn(ZoweUSSNode.prototype, "setAttributes").mockImplementation((() => undefined) as any);

        // Creating structure of files and directories
        const sampleChildren: ZoweUSSNode[] = [
            new ZoweUSSNode({
                label: "aDir",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: blockMocks.rootNode,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
                parentPath: "/u",
            }),
            new ZoweUSSNode({
                label: "myFile.txt",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: blockMocks.rootNode,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
                parentPath: "/u",
            }),
        ];
        sampleChildren[1].command = {
            command: "vscode.open",
            title: "Open",
            arguments: [sampleChildren[1].resourceUri],
        };
        blockMocks.rootNode.children.push(...sampleChildren);

        const rootChildren = await blockMocks.rootNode.getChildren();
        expect(rootChildren.length).toBe(2);
        expect(rootChildren[0].label).toBe("aDir");
        expect(rootChildren[1].label).toBe("myFile.txt");
        setAttrsMock.mockRestore();
    });

    it("Tests that node.getChildren() returns no children if none exist", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const nodeNoChildren = new ZoweUSSNode({
            label: "aDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.rootNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u",
        });
        nodeNoChildren.dirty = false;

        const rootChildren = await nodeNoChildren.getChildren();
        expect(rootChildren.length).toBe(0);
    });

    it("Tests that only children with parent paths matching the current fullPath are returned as existing children", async () => {
        // This tests functionality that prevents children of previous searches from appearing in new searches with different filepaths,
        // especially if file or folder names (labels) are shared between the different filepaths.
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const oldPath = "/u/oldUser";
        const newPath = "/u/newUser";

        const setAttrsMock = vi.spyOn(ZoweUSSNode.prototype, "setAttributes").mockImplementation((() => undefined) as any);

        const parentNode = new ZoweUSSNode({
            label: "newUser",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.rootNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u",
        });

        const oldUserChildren: ZoweUSSNode[] = [
            new ZoweUSSNode({
                label: "aDir",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
                parentPath: oldPath,
            }),
            new ZoweUSSNode({
                label: "myFile.txt",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
                parentPath: oldPath,
            }),
        ];
        const getUssFilesMock = vi.spyOn(parentNode as any, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "bDir",
                        mode: "dr-xr-xr-x",
                    },
                    {
                        name: "theFile.txt",
                        mode: "-r-xr-xr-x",
                    },
                ],
            },
        });

        parentNode.children = oldUserChildren;
        parentNode.dirty = true;

        const newChildren = await parentNode.getChildren();
        expect(getUssFilesMock).toHaveBeenCalledTimes(1);
        expect(newChildren[0].fullPath).not.toContain(oldPath);
        expect(newChildren[1].fullPath).not.toContain(oldPath);
        expect(newChildren[0].fullPath).toContain(newPath);
        expect(newChildren[1].fullPath).toContain(newPath);
        expect(setAttrsMock).toHaveBeenCalled();
        setAttrsMock.mockRestore();
    });

    it("Tests that getChildren() creates directory entries via UssFSProvider directly, avoiding vscode.workspace.fs and stat calls", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const parentNode = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.rootNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u",
        });

        const getUssFilesMock = vi.spyOn(parentNode as any, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "subDir",
                        mode: "dr-xr-xr-x",
                    },
                ],
            },
        });

        const fsCreateDirectorySpy = vi.spyOn(vscode.workspace.fs, "createDirectory");
        const providerStatSpy = vi.spyOn(UssFSProvider.instance, "stat");

        parentNode.dirty = true;
        await parentNode.getChildren();

        expect(getUssFilesMock).toHaveBeenCalledTimes(1);
        expect(globalMocks.FileSystemProvider.createLocalDirectory).toHaveBeenCalled();
        expect(fsCreateDirectorySpy).not.toHaveBeenCalled();
        expect(providerStatSpy).not.toHaveBeenCalled();

        fsCreateDirectorySpy.mockRestore();
        providerStatSpy.mockRestore();
    });

    it("Tests that getChildren() correctly handles absolute paths returned by the API", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const parentNode = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.rootNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u",
        });

        const getUssFilesMock = vi.spyOn(parentNode as any, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "/u/testDir/subDir",
                        mode: "dr-xr-xr-x",
                    },
                    {
                        name: "/u/testDir/aFile.txt",
                        mode: "-r-xr-xr-x",
                    },
                ],
            },
        });

        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);

        parentNode.dirty = true;
        const children = await parentNode.getChildren();

        expect(getUssFilesMock).toHaveBeenCalledTimes(1);
        expect(children.length).toBe(2);
        expect(children[0].label).toBe("aFile.txt");
        expect(children[0].fullPath).toBe("/u/testDir/aFile.txt");
        expect(children[1].label).toBe("subDir");
        expect(children[1].fullPath).toBe("/u/testDir/subDir");

        expect(globalMocks.FileSystemProvider.createLocalDirectory).toHaveBeenCalled();
        expect(createEntrySpy).toHaveBeenCalled();

        createEntrySpy.mockRestore();
    });

    it("Tests that getChildren() treats a symlink to a directory as a folder", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const parentNode = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.rootNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u",
        });
        vi.spyOn(parentNode as any, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [{ name: "dirLink", mode: "lrwxrwxrwx", isSymlink: true, isSymlinkToDirectory: true }],
            },
        });

        parentNode.dirty = true;
        const [child] = await parentNode.getChildren();

        expect(child.label).toBe("dirLink");
        expect(child.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Collapsed);
        expect(child.contextValue).toBe(Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX);
        expect(SharedContext.isFolder(child)).toBe(true);
        expect(SharedContext.isSymlink(child)).toBe(true);
        expect(child.command).toBeUndefined();
        expect(child.iconPath).toBe(IconGenerator.getIconById(IconUtils.IconId.symlinkFolder).path);
        expect(globalMocks.FileSystemProvider.createLocalDirectory).toHaveBeenCalledWith(child.resourceUri);
    });

    it("Tests that getChildren() treats a symlink to a file as an openable file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const parentNode = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.rootNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u",
        });
        vi.spyOn(parentNode as any, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [{ name: "fileLink", mode: "lrwxrwxrwx", isSymlink: true, isSymlinkToDirectory: false }],
            },
        });
        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);

        parentNode.dirty = true;
        const [child] = await parentNode.getChildren();

        expect(child.collapsibleState).toBe(vscode.TreeItemCollapsibleState.None);
        expect(child.contextValue).toBe(Constants.USS_TEXT_FILE_CONTEXT + Constants.SYMLINK_SUFFIX);
        expect(SharedContext.isSymlink(child)).toBe(true);
        expect(child.command).toEqual({ command: "vscode.open", title: "", arguments: [child.resourceUri] });
        expect(child.iconPath).toBe(IconGenerator.getIconById(IconUtils.IconId.symlinkFile).path);
        expect(createEntrySpy).toHaveBeenCalledWith(child.resourceUri, "file");
        createEntrySpy.mockRestore();
    });

    it("Tests that regular files and folders are not marked as symlinks", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const parentNode = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.rootNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u",
        });
        vi.spyOn(parentNode as any, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    { name: "aDir", mode: "drwxrwxrwx" },
                    { name: "aFile.txt", mode: "-rwxrwxrwx" },
                ],
            },
        });
        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);

        parentNode.dirty = true;
        const children = await parentNode.getChildren();

        expect(children.map((c) => SharedContext.isSymlink(c))).toEqual([false, false]);
        createEntrySpy.mockRestore();
    });

    describe("when a child's type changes on the mainframe", () => {
        const useFakeEntries = () => {
            const entries = new Map<string, "file" | "directory">();
            const calls: string[] = [];
            const spies = [
                vi.spyOn(UssFSProvider.instance, "exists").mockImplementation((uri) => entries.has(uri.path)),
                vi.spyOn(UssFSProvider.instance, "createParentDirectories").mockImplementation((() => undefined) as any),
                vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation(((uri: vscode.Uri) => {
                    calls.push(`createLocalDirectory ${uri.path}`);
                    entries.set(uri.path, "directory");
                }) as any),
                vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation(((uri: vscode.Uri) => {
                    calls.push(`createEntry ${uri.path}`);
                    entries.set(uri.path, "file");
                }) as any),
                vi.spyOn(UssFSProvider.instance, "removeEntry").mockImplementation((uri) => {
                    calls.push(`removeEntry ${uri.path}`);
                    return entries.delete(uri.path);
                }),
            ];
            return { entries, calls, restore: () => spies.forEach((spy) => spy.mockRestore()) };
        };

        const listTwice = async (before: Record<string, unknown>, after: Record<string, unknown>) => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const fake = useFakeEntries();
            const parentNode = new ZoweUSSNode({
                label: "testDir",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: blockMocks.rootNode,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
                parentPath: "/u",
            });
            const getUssFilesMock = vi
                .spyOn(parentNode as any, "getUssFiles")
                .mockResolvedValueOnce({ success: true, apiResponse: { items: [before] } })
                .mockResolvedValueOnce({ success: true, apiResponse: { items: [after] } });

            parentNode.dirty = true;
            const [first] = await parentNode.getChildren();
            fake.calls.length = 0;
            parentNode.dirty = true;
            const [second] = await parentNode.getChildren();

            expect(getUssFilesMock).toHaveBeenCalledTimes(2);
            fake.restore();
            return { first, second, ...fake };
        };

        const brokenLink = { name: "target", mode: "lrwxrwxrwx", isSymlink: true, isSymlinkToDirectory: false };
        const dirLink = { name: "target", mode: "lrwxrwxrwx", isSymlink: true, isSymlinkToDirectory: true };
        const plainFile = { name: "target", mode: "-rwxrwxrwx" };
        const plainDir = { name: "target", mode: "drwxrwxrwx" };

        it("replaces a broken symlink with a folder when it becomes a symlink to a directory", async () => {
            const { first, second, entries, calls } = await listTwice(brokenLink, dirLink);
            const childPath = second.resourceUri.path;

            expect(second).not.toBe(first);
            expect(second.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Collapsed);
            expect(second.contextValue).toBe(Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX);
            expect(second.command).toBeUndefined();
            expect(second.iconPath).toBe(IconGenerator.getIconById(IconUtils.IconId.symlinkFolder).path);
            // The old file entry is removed before the folder entry is created, and the folder entry is kept
            expect(calls).toEqual([`removeEntry ${childPath}`, `createLocalDirectory ${childPath}`]);
            expect(entries.get(childPath)).toBe("directory");
        });

        it("replaces a plain file with a folder when it becomes a symlink to a directory", async () => {
            const { second, entries } = await listTwice(plainFile, dirLink);
            const childPath = second.resourceUri.path;

            expect(second.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Collapsed);
            expect(SharedContext.isSymlink(second)).toBe(true);
            expect(entries.get(childPath)).toBe("directory");
        });

        it("replaces a folder with a file when it becomes a broken symlink", async () => {
            const { second, entries, calls } = await listTwice(plainDir, brokenLink);
            const childPath = second.resourceUri.path;

            expect(second.collapsibleState).toBe(vscode.TreeItemCollapsibleState.None);
            expect(second.contextValue).toBe(Constants.USS_TEXT_FILE_CONTEXT + Constants.SYMLINK_SUFFIX);
            expect(second.command).toEqual({ command: "vscode.open", title: "", arguments: [second.resourceUri] });
            expect(calls).toEqual([`removeEntry ${childPath}`, `createEntry ${childPath}`]);
            expect(entries.get(childPath)).toBe("file");
        });

        it("updates a folder that becomes a symlink to a directory without replacing its entry", async () => {
            const { first, second, entries, calls } = await listTwice(plainDir, dirLink);
            const childPath = second.resourceUri.path;

            expect(second).not.toBe(first);
            expect(second.contextValue).toBe(Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX);
            expect(second.iconPath).toBe(IconGenerator.getIconById(IconUtils.IconId.symlinkFolder).path);
            // Both are folders, so the folder entry and anything cached under it are kept
            expect(calls).toEqual([]);
            expect(entries.get(childPath)).toBe("directory");
        });

        it("updates a symlink to a directory that becomes a plain folder", async () => {
            const { second } = await listTwice(dirLink, plainDir);

            expect(second.contextValue).toBe(Constants.USS_DIR_CONTEXT);
            expect(SharedContext.isSymlink(second)).toBe(false);
        });

        it("keeps the same node when the child's type has not changed", async () => {
            const { first, second, calls } = await listTwice(dirLink, { ...dirLink, mtime: "2026-11-08T10:00:00" });

            expect(second).toBe(first);
            expect(calls).toEqual([]);
        });
    });

    it("Tests that error is thrown when node label is blank", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.rootNode.label = "";
        blockMocks.rootNode.dirty = true;

        // eslint-disable-next-line zowe-explorer/no-floating-promises
        await expect(blockMocks.rootNode.getChildren()).rejects.toEqual(Error("Invalid node"));
    });

    it("Tests that when List.fileList throws an error, node.getChildren() throws an error and the catch block is reached", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Populate node with children from previous search to ensure they are restored
        const oldChild = createUSSNode(globalMocks.session, globalMocks.profileOne);
        blockMocks.childNode.children = [oldChild];
        blockMocks.childNode.contextValue = Constants.USS_SESSION_CONTEXT;
        blockMocks.childNode.fullPath = "Throw Error";
        blockMocks.childNode.dirty = true;
        blockMocks.childNode.profile = globalMocks.profileOne;
        vi.spyOn(UssFSProvider.instance, "listFiles").mockImplementation(() => {
            throw new Error("Throwing an error to check error handling for unit tests!");
        });

        const response = await blockMocks.childNode.getChildren();
        expect(response).toEqual([oldChild]);
        expect(blockMocks.childNode.fullPath).toEqual("root/root");
        expect(blockMocks.childNode.description).toEqual("root/root");
        expect(globalMocks.showErrorMessage.mock.calls.length).toEqual(1);
        expect(globalMocks.showErrorMessage.mock.calls[0][0]).toEqual("Throwing an error to check error handling for unit tests!");
    });

    it("Tests that when List.fileList throws an error and lastValidPath is undefined on a session node, it resets properties and returns a placeholder", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.profileOps.loadNamedProfile = vi.fn().mockReturnValue(globalMocks.profileOne);

        const sessionNode = new ZoweUSSNode({
            label: "mySession",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            contextOverride: Constants.USS_SESSION_CONTEXT,
        });
        sessionNode.fullPath = "some/path";
        sessionNode.lastValidPath = undefined;
        sessionNode.lastValidTooltip = undefined;
        sessionNode.dirty = true;

        vi.spyOn(UssFSProvider.instance, "listFiles").mockImplementation(() => {
            throw new Error("Failed to list files");
        });

        const response = await sessionNode.getChildren();
        expect(response.length).toBe(1);
        expect(response[0].label).toBe("Use the search button 🔎 to list USS files");
        expect(sessionNode.fullPath).toBeUndefined();
        expect(sessionNode.description).toBeUndefined();
        expect(sessionNode.tooltip).toContain("Profile: mySession");
        expect(sessionNode.tooltip).toContain("Profile Type: zosmf");
    });

    it("Tests that when List.fileList throws an error and lastValidPath is undefined on a non-session node, it resets properties and returns a placeholder without updating tooltip", async () => {
        const globalMocks = createGlobalMocks();

        const nonSessionNode = new ZoweUSSNode({
            label: "myFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        nonSessionNode.fullPath = "some/path";
        nonSessionNode.lastValidPath = undefined;
        nonSessionNode.lastValidTooltip = undefined;
        nonSessionNode.dirty = true;
        nonSessionNode.tooltip = "Some Tooltip";

        vi.spyOn(UssFSProvider.instance, "listFiles").mockImplementation(() => {
            throw new Error("Failed to list files");
        });

        const response = await nonSessionNode.getChildren();
        expect(response.length).toBe(1);
        expect(response[0].label).toBe("Use the search button 🔎 to list USS files");
        expect(nonSessionNode.fullPath).toBeUndefined();
        expect(nonSessionNode.description).toBeUndefined();
        expect(nonSessionNode.tooltip).toBe("Some Tooltip");
    });

    it("Tests that when passing a session node that is not dirty the node.getChildren() method is exited early", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.rootNode.contextValue = Constants.USS_SESSION_CONTEXT;
        blockMocks.rootNode.dirty = false;
        blockMocks.rootNode.fullPath = "/some/path";

        expect(await blockMocks.rootNode.getChildren()).toEqual([]);
    });

    it("Tests that when passing a session node without path the node.getChildren() method is exited early", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.rootNode.contextValue = Constants.USS_SESSION_CONTEXT;
        const expectedNode = new ZoweUSSNode({
            label: "Use the search button 🔎 to list USS files",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.rootNode,
            contextOverride: Constants.INFORMATION_CONTEXT,
        });

        const children = await blockMocks.rootNode.getChildren();
        // just the information node (search to list USS files)
        expect(children.length).toBe(1);
        const infoNode = children[0];
        expect(infoNode.label).toBe(expectedNode.label);
        expect(infoNode.collapsibleState).toBe(expectedNode.collapsibleState);
        expect(infoNode.getParent()).toBe(expectedNode.getParent());
        expect(infoNode.contextValue).toBe(expectedNode.contextValue);
        expect(infoNode.command).toStrictEqual(expectedNode.command);
    });
});

describe("ZoweUSSNode Unit Tests - Function node.openUSS()", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            testUSSTree: null,
            dsNode: null,
            mockCheckCurrentProfile: vi.fn(),
            putUSSPayload: vi.fn().mockResolvedValue(`{"stdout":[""]}`),
            ussNode: new ZoweUSSNode({
                label: "usstest",
                collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
            }),
        };
        newMocks.testUSSTree = createUSSTree([], [newMocks.ussNode], createTreeView());
        newMocks.dsNode = new ZoweUSSNode({
            label: "testSess",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: newMocks.ussNode,
            session: createISessionWithoutCredentials(),
        });

        newMocks.testUSSTree.getTreeView.mockReturnValue(createTreeView());
        globalMocks.createSessCfgFromArgs.mockReturnValue(globalMocks.session);
        globalMocks.ussFile.mockReturnValue(globalMocks.response);
        globalMocks.withProgress.mockReturnValue(globalMocks.response);
        globalMocks.showInputBox.mockReturnValue("fake");

        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    allProfiles: [{ name: "firstName" }, { name: "secondName" }],
                    defaultProfile: { name: "firstName" },
                    getDefaultProfile: globalMocks.mockLoadNamedProfile,
                    promptCredentials: vi.fn(() => {
                        return ["fake", "fake", "fake"];
                    }),
                    loadNamedProfile: globalMocks.mockLoadNamedProfile,
                    usesSecurity: true,
                    validProfile: Validation.ValidationType.VALID,
                    checkCurrentProfile: vi.fn(() => {
                        return globalMocks.profilesForValidation;
                    }),
                    validateProfiles: vi.fn(),
                    getProfiles: vi.fn(() => {
                        return [
                            { name: globalMocks.profileOne.name, profile: globalMocks.profileOne },
                            { name: globalMocks.profileOne.name, profile: globalMocks.profileOne },
                        ];
                    }),
                    refresh: vi.fn(),
                };
            }),
        });
        vi.spyOn(zosfiles.Utilities, "putUSSPayload").mockImplementation(newMocks.putUSSPayload as any);

        const mockUssApi = ZoweExplorerApiRegister.getUssApi(globalMocks.testProfile);
        const getUssApiMock = vi.fn();
        getUssApiMock.mockReturnValue(mockUssApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);
        vi.spyOn(mockUssApi, "isFileTagBinOrAscii").mockResolvedValueOnce(true);

        return newMocks;
    }

    it("Tests that node.openUSS() is executed successfully", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const node = new ZoweUSSNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.ussNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/",
        });

        // Tests that correct file is downloaded
        await node.openUSS(false, true, blockMocks.testUSSTree);
        // Tests that correct URI is passed to vscode.open
        expect(globalMocks.mockExecuteCommand).toHaveBeenCalledWith("vscode.open", node.resourceUri);
    });

    it("Tests that node.openUSS() is executed successfully with Unverified profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    loadNamedProfile: globalMocks.mockLoadNamedProfile,
                    checkCurrentProfile: blockMocks.mockCheckCurrentProfile.mockReturnValueOnce({
                        name: globalMocks.profileOne.name,
                        status: "unverified",
                    }),
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });

        const node = new ZoweUSSNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.ussNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/",
        });

        // Tests that correct file is downloaded
        await node.openUSS(false, true, blockMocks.testUSSTree);
        // Tests that correct URI is passed to vscode.open
        expect(globalMocks.mockExecuteCommand).toHaveBeenCalledWith("vscode.open", node.resourceUri);
    });

    it("Tests that node.openUSS() fails when an error is thrown", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const parent = new ZoweUSSNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.ussNode,
            profile: globalMocks.profileOne,
            parentPath: "/",
        });
        const child = new ZoweUSSNode({
            label: "child",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            profile: globalMocks.profileOne,
            parentPath: "/parent",
        });
        globalMocks.mockExecuteCommand.mockRejectedValueOnce(Error("Failed to open USS file"));

        try {
            await child.openUSS(false, true, blockMocks.testUSSTree);
        } catch (err) {
            // Prevent exception from failing test
        }
        expect(globalMocks.loggerError).toHaveBeenCalled();
    });

    it("Tests that node.openUSS() executes successfully for favorited file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Set up mock favorite globalMocks.session
        const favoriteSession = new ZoweUSSNode({
            label: "Favorites",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        favoriteSession.contextValue = Constants.FAVORITE_CONTEXT;

        // Set up profile grouping node (directly under Favorites)
        const favProfileNode = new ZoweUSSNode({
            label: globalMocks.profileOne.name,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favoriteSession,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;

        // Set up favorited nodes (directly under profile grouping node)
        const favoriteFile = new ZoweUSSNode({
            label: "favFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favProfileNode,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/",
        });
        favoriteFile.contextValue = Constants.USS_TEXT_FILE_CONTEXT + Constants.FAV_SUFFIX;

        // For each node, make sure that code below the log.debug statement is execute
        await favoriteFile.openUSS(false, true, blockMocks.testUSSTree);
        expect(globalMocks.mockExecuteCommand.mock.calls.length).toBe(1);
        expect(globalMocks.mockExecuteCommand).toHaveBeenCalledWith("vscode.open", favoriteFile.resourceUri);
    });

    it("Tests that node.openUSS() executes successfully for child file of favorited directory", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Set up mock favorite globalMocks.session
        const favoriteSession = new ZoweUSSNode({
            label: "Favorites",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        favoriteSession.contextValue = Constants.FAVORITE_CONTEXT;

        // Set up favorited directory with child file
        const favoriteParent = new ZoweUSSNode({
            label: "favParent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favoriteSession,
            profile: globalMocks.profileOne,
            parentPath: "/",
        });
        favoriteParent.contextValue = Constants.USS_DIR_CONTEXT + Constants.FAV_SUFFIX;
        const child = new ZoweUSSNode({
            label: "favChild",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favoriteParent,
            profile: globalMocks.profileOne,
            parentPath: "/favDir",
        });
        child.contextValue = Constants.USS_TEXT_FILE_CONTEXT;

        await child.openUSS(false, true, blockMocks.testUSSTree);
        expect(globalMocks.mockExecuteCommand).toHaveBeenCalledWith("vscode.open", child.resourceUri);
    });

    it("Tests that node.openUSS() is executed successfully when chtag says binary", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.isFileTagBinOrAscii.mockResolvedValue(true);

        const node = new ZoweUSSNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.ussNode,
            session: globalMocks.session,
            profile: blockMocks.ussNode.getProfile(),
            parentPath: "/",
        });

        // Make sure correct file is downloaded
        await node.openUSS(false, true, blockMocks.testUSSTree);
        expect(globalMocks.mockExecuteCommand).toHaveBeenCalledWith("vscode.open", node.resourceUri);
    });

    it("Tests that node.openUSS() fails when passed an invalid node", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const badParent = new ZoweUSSNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.ussNode,
        });
        badParent.contextValue = "turnip";
        const brat = new ZoweUSSNode({ label: "brat", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: badParent });

        try {
            await brat.openUSS(false, true, blockMocks.testUSSTree);
        } catch (err) {
            // Prevent exception from failing test
        }

        expect(globalMocks.mockExecuteCommand.mock.calls.length).toBe(0);
        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(1);
        expect(globalMocks.showErrorMessage.mock.calls[0][0]).toBe("openUSS() called from invalid node.");
    });
});

describe("ZoweUSSNode Unit Tests - Function node.openedDocumentInstance()", () => {
    it("Tests that node.openedDocumentInstance() returns the document if it is open", async () => {
        const globalMocks = createGlobalMocks();

        // Creating a test node
        const rootNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            contextOverride: Constants.USS_SESSION_CONTEXT,
        });
        rootNode.fullPath = "/path/to";
        rootNode.resourceUri = rootNode.resourceUri?.with({
            path: `/${SharedUtils.getSessionLabel(rootNode)}/${rootNode.fullPath}`,
        });
        const testNode = new ZoweUSSNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: rootNode,
            profile: globalMocks.profileOne,
            parentPath: rootNode.fullPath,
        });

        const returnedDoc = testNode.openedDocumentInstance;
        expect(returnedDoc).toEqual(globalMocks.mockTextDocument);
    });

    it("Tests that node.openedDocumentInstance() returns undefined if the file is not open", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.textDocumentsArray.pop();

        // Creating a test node
        const rootNode = new ZoweUSSNode({
            label: "root",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: globalMocks.profileOne,
        });
        rootNode.contextValue = Constants.USS_SESSION_CONTEXT;
        const testNode = new ZoweUSSNode({
            label: Constants.DS_PDS_CONTEXT,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: rootNode,
            profile: globalMocks.profileOne,
            parentPath: rootNode.fullPath,
        });
        testNode.fullPath = "test/node";

        const returnedDoc = testNode.openedDocumentInstance;
        expect(returnedDoc).toBeUndefined();
    });
});

describe("ZoweUSSNode Unit Tests - Function node.pasteUssTree()", () => {
    function createIProfileFakeEncoding(): imperative.IProfileLoaded {
        return {
            name: "fakeProfile",
            profile: {
                host: "fake",
                port: 999,
                user: undefined,
                password: undefined,
                rejectUnauthorize: false,
                encoding: "fake",
            },
            type: "zosmf",
            message: "",
            failNotFound: false,
        };
    }
    function createBlockMocks(globalMocks: any) {
        globalMocks.mockLoadNamedProfile.mockReturnValue(createIProfileFakeEncoding());
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    allProfiles: [{ name: "firstName" }, { name: "secondName" }],
                    defaultProfile: { name: "firstName" },
                    getDefaultProfile: globalMocks.mockLoadNamedProfile,
                    promptCredentials: vi.fn(() => {
                        return ["fake", "fake", "fake"];
                    }),
                    loadNamedProfile: globalMocks.mockLoadNamedProfile,
                    usesSecurity: true,
                    validProfile: Validation.ValidationType.VALID,
                    checkCurrentProfile: vi.fn(() => {
                        return newMocks.profile;
                    }),
                    validateProfiles: vi.fn(),
                    getProfiles: vi.fn(() => {
                        return [
                            { name: createIProfileFakeEncoding().name, profile: createIProfileFakeEncoding().profile },
                            { name: createIProfileFakeEncoding().name, profile: createIProfileFakeEncoding().profile },
                        ];
                    }),
                    refresh: vi.fn(),
                };
            }),
        });

        const testNode = new ZoweUSSNode({
            label: "root",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.session,
            profile: createIProfileFakeEncoding(),
        });

        const newMocks = {
            profile: createIProfileFakeEncoding(),
            fileResponse: createFileResponse({
                items: [{ name: "testFile" }, { name: "testFile2" }, { name: "testFile3" }],
            }),
            fileRespWithFolder: createFileResponse({
                items: [{ name: "testFolder" }],
            }),
            fileResponseSame: createFileResponse({
                items: [{ name: "file" }, { name: "file2" }],
            }),
            fileResponseEmpty: {
                success: true,
                commandResponse: "",
                apiResponse: undefined,
            },
            mockUssApi: ZoweExplorerApiRegister.getUssApi(createIProfileFakeEncoding()),
            getUssApiMock: vi.fn(),
            testNode: testNode,
            pasteSpy: vi.spyOn(ZoweUSSNode.prototype, "paste"),
        };

        newMocks.testNode.fullPath = "/users/temp/test";
        newMocks.getUssApiMock.mockReturnValue(newMocks.mockUssApi);
        ZoweExplorerApiRegister.getUssApi = newMocks.getUssApiMock.bind(ZoweExplorerApiRegister);
        globalMocks.readText.mockResolvedValue(
            JSON.stringify({
                children: [
                    {
                        ussPath: "/path/testFile",
                        type: USSFileStructure.UssFileType.File,
                    },
                    {
                        ussPath: "/path/testFile2",
                        type: USSFileStructure.UssFileType.File,
                    },
                    {
                        ussPath: "/path/testFile3",
                        type: USSFileStructure.UssFileType.File,
                    },
                ],
            })
        );
        globalMocks.basePath.mockResolvedValue("/temp");
        return newMocks;
    }

    it("Tests node.pasteUssTree() reads clipboard contents finds same file name on destination directory", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        vi.spyOn(blockMocks.mockUssApi, "fileList").mockResolvedValueOnce(blockMocks.fileResponseSame);
        vi.spyOn(blockMocks.mockUssApi, "putContent").mockResolvedValueOnce(blockMocks.fileResponseSame);
        vi.spyOn(blockMocks.mockUssApi, "uploadDirectory").mockResolvedValueOnce(blockMocks.fileResponseSame);

        await blockMocks.testNode.pasteUssTree();
    });

    it("Tests node.pasteUssTree() could not retrieve fileList api response", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        vi.spyOn(blockMocks.mockUssApi, "fileList").mockResolvedValueOnce(blockMocks.fileResponseEmpty);
        vi.spyOn(blockMocks.mockUssApi, "putContent").mockResolvedValueOnce(blockMocks.fileResponseSame);
        vi.spyOn(blockMocks.mockUssApi, "uploadDirectory").mockResolvedValueOnce(blockMocks.fileResponseSame);

        await blockMocks.testNode.pasteUssTree();
    });
    it("Tests util disposeClipboardContents function correctly free clipboardContents", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.readText.mockResolvedValue("");
        vscode.env.clipboard.writeText("test");
        USSUtils.disposeClipboardContents();
        await expect(vscode.env.clipboard.readText()).resolves.not.toThrow();
    });
    it("Tests node.pasteUssTree() reads clipboard contents and returns early if nothing is in the clipboard", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.readText.mockResolvedValueOnce("");

        const fileListSpy = vi.spyOn(blockMocks.mockUssApi, "fileList");
        fileListSpy.mockClear();
        const pasteSpy = vi.spyOn(blockMocks.testNode, "paste");
        pasteSpy.mockClear();

        expect(await blockMocks.testNode.pasteUssTree()).toEqual(undefined);
        expect(pasteSpy).not.toHaveBeenCalled();
    });

    it("Tests node.pasteUssTree() reads clipboard contents and fails to upload directory & file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        vi.spyOn(blockMocks.mockUssApi, "fileList").mockResolvedValueOnce(blockMocks.fileResponse);
        vi.spyOn(blockMocks.mockUssApi, "putContent").mockResolvedValueOnce(blockMocks.fileResponse);
        vi.spyOn(blockMocks.mockUssApi, "uploadDirectory").mockRejectedValueOnce(blockMocks.fileResponse);

        await blockMocks.testNode.pasteUssTree();
    });

    it("warns once after pasting about the links that could not be copied", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        blockMocks.pasteSpy.mockClear();
        const warningSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
        // Each pasted item reports the links it skipped into the shared list
        blockMocks.pasteSpy.mockImplementation(async (_destUri, uss) => {
            uss.skippedLinks.push(`${uss.tree.ussPath}/link`);
        });

        try {
            await blockMocks.testNode.pasteUssTree();

            expect(blockMocks.pasteSpy).toHaveBeenCalledTimes(3);
            expect(warningSpy).toHaveBeenCalledTimes(1);
            for (const ussPath of ["/path/testFile/link", "/path/testFile2/link", "/path/testFile3/link"]) {
                expect(warningSpy.mock.calls[0][0]).toContain(ussPath);
            }
        } finally {
            warningSpy.mockRestore();
            blockMocks.pasteSpy.mockRestore();
        }
    });

    it("does not warn after pasting when no links were skipped", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        blockMocks.pasteSpy.mockClear();
        const warningSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
        blockMocks.pasteSpy.mockResolvedValue(undefined);

        try {
            await blockMocks.testNode.pasteUssTree();

            expect(blockMocks.pasteSpy).toHaveBeenCalledTimes(3);
            expect(warningSpy).not.toHaveBeenCalled();
        } finally {
            warningSpy.mockRestore();
            blockMocks.pasteSpy.mockRestore();
        }
    });

    it("passes the list for skipped links on to the provider when pasting", async () => {
        createGlobalMocks();
        const node = new ZoweUSSNode({
            label: "root",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: createIProfile(),
        });
        const copySpy = vi.spyOn(UssFSProvider.instance, "copy").mockResolvedValue(undefined);
        const skippedLinks: string[] = [];
        const tree = { localUri: vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/sestest/a" }), ussPath: "/a", type: 1 };

        try {
            await node.paste(vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/sestest/dest" }), {
                api: { fileList: vi.fn(), copy: vi.fn() } as any,
                tree,
                skippedLinks,
            });

            expect(copySpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), { overwrite: true, skippedLinks });
        } finally {
            copySpy.mockRestore();
        }
    });
});

describe("ZoweUSSNode Unit Tests - isFolder", () => {
    it.each([
        ["a folder", Constants.USS_DIR_CONTEXT, true],
        ["a favorite folder", Constants.USS_DIR_CONTEXT + Constants.FAV_SUFFIX, true],
        ["a symlink to a folder", Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX, true],
        ["a favorite symlink to a folder", Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX + Constants.FAV_SUFFIX, true],
        ["a text file", Constants.USS_TEXT_FILE_CONTEXT, false],
        ["a symlink to a file", Constants.USS_TEXT_FILE_CONTEXT + Constants.SYMLINK_SUFFIX, false],
        ["a binary file", Constants.USS_BINARY_FILE_CONTEXT, false],
        ["a filtered session", Constants.USS_SESSION_CONTEXT + "_" + Constants.FILTER_SEARCH, false],
    ])("is correct for %s (%s)", (_name, context, expected) => {
        createGlobalMocks();
        const node = new ZoweUSSNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: createIProfile(),
            contextOverride: context,
        });
        expect(node.isFolder).toBe(expected);
    });
});

describe("ZoweUSSNode Unit Tests - Function node.setEtag", () => {
    it("sets the e-tag for a file", () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(fileEntry);

        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        node.setEtag("123ETAG");
        expect(lookupMock).toHaveBeenCalled();
        expect(fileEntry.etag).toBe("123ETAG");
        lookupMock.mockRestore();
    });

    it("returns early when trying to set the e-tag for a directory", () => {
        const globalMocks = createGlobalMocks();
        const dirEntry = new UssDirectory("testDir");
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(dirEntry);

        const node = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: globalMocks.profileOne,
        });
        node.setEtag("123ETAG");
        expect(lookupMock).toHaveBeenCalled();
        expect(dirEntry).not.toHaveProperty("etag");
        lookupMock.mockRestore();
    });
});

describe("ZoweUSSNode Unit Tests - Function node.getAttributes", () => {
    const attrs = { owner: "aUser", uid: 0, gid: 1000, group: "USERS", perms: "rwxrwxrwx" };
    it("gets the attributes for a file", () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        fileEntry.attributes = attrs;
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(fileEntry);

        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        expect(node.getAttributes()).toStrictEqual(attrs);
        lookupMock.mockRestore();
    });

    it("returns undefined if no entry is found", () => {
        const globalMocks = createGlobalMocks();
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(undefined);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        expect(node.getAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });
});

describe("ZoweUSSNode Unit Tests - Function node.fetchAttributes", () => {
    const attrs1 = { owner: "aUser", uid: 0, gid: 1000, group: "USERS", perms: "rwxrwxrwx" };
    const attrs2 = { owner: "bUser", uid: 0, gid: 1000, group: "USERS", perms: "rwxrw-rw-" };
    const fileAttrs = [
        {
            gid: attrs2.gid,
            uid: attrs2.uid,
            group: attrs2.group,
            mode: attrs2.perms,
            user: attrs2.owner,
        },
    ];
    it("fetches the attributes for a file from host", async () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        fileEntry.type = vscode.FileType.File;
        fileEntry.attributes = attrs1;
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValue(fileEntry);

        const uss_node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentPath: "/",
            profile: globalMocks.profileOne,
        });

        vi.spyOn(uss_node as any, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: { items: fileAttrs },
            commandResponse: "",
        });

        vi.spyOn(uss_node, "setAttributes").mockImplementation((() => undefined) as any);
        expect(await uss_node.fetchAttributes()).toStrictEqual(attrs2);
        lookupMock.mockRestore();
    });
    describe("for a symlink to a directory", () => {
        const targetDirItem = { name: ".", mode: "drwxr-x---", user: "bUser", uid: 0, group: "USERS", gid: 1000 };

        function createLinkNode(globalMocks: any): ZoweUSSNode {
            vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValue(new UssDirectory("dirLink"));
            const node = new ZoweUSSNode({
                label: "dirLink",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentPath: "/",
                profile: globalMocks.profileOne,
                isSymlink: true,
            });
            vi.spyOn(node, "setAttributes").mockImplementation((() => undefined) as any);
            return node;
        }

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("fetches the attributes of the target directory from its dot entry", async () => {
            const globalMocks = createGlobalMocks();
            const node = createLinkNode(globalMocks);
            const getUssFilesMock = vi.spyOn(node as any, "getUssFiles").mockResolvedValueOnce({
                success: true,
                apiResponse: { items: [{ name: "a.txt", mode: "-rw-r--r--", user: "cUser" }, targetDirItem, { name: "..", mode: "drwxrwxrwx" }] },
                commandResponse: "",
            });

            const attrs = await node.fetchAttributes();

            expect(getUssFilesMock).toHaveBeenCalledWith(globalMocks.profileOne, true);
            expect(attrs).toStrictEqual({ owner: "bUser", uid: 0, group: "USERS", gid: 1000, perms: "drwxr-x---" });
            expect(node.setAttributes).toHaveBeenCalledWith(attrs);
        });

        it("returns undefined if the listing has no dot entry", async () => {
            const globalMocks = createGlobalMocks();
            const node = createLinkNode(globalMocks);
            vi.spyOn(node as any, "getUssFiles").mockResolvedValueOnce({
                success: true,
                apiResponse: { items: [{ name: "a.txt", mode: "-rw-r--r--" }] },
                commandResponse: "",
            });

            expect(await node.fetchAttributes()).toBeUndefined();
            expect(node.setAttributes).not.toHaveBeenCalled();
        });

        it("returns undefined if the link cannot be listed", async () => {
            const globalMocks = createGlobalMocks();
            const node = createLinkNode(globalMocks);
            vi.spyOn(node as any, "getUssFiles").mockResolvedValueOnce({ success: false, commandResponse: null });

            expect(await node.fetchAttributes()).toBeUndefined();
            expect(node.setAttributes).not.toHaveBeenCalled();
        });

        it("still does not fetch attributes for a plain directory", async () => {
            const globalMocks = createGlobalMocks();
            vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValue(new UssDirectory("aDir"));
            const node = new ZoweUSSNode({
                label: "aDir",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentPath: "/",
                profile: globalMocks.profileOne,
            });
            const getUssFilesMock = vi.spyOn(node as any, "getUssFiles");

            expect(await node.fetchAttributes()).toBeUndefined();
            expect(getUssFilesMock).not.toHaveBeenCalled();
        });
    });

    describe("getUssFiles keeping relative entries", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("asks the provider to keep the dot entry and does not filter it out as a hidden file", async () => {
            const globalMocks = createGlobalMocks();
            const node = new ZoweUSSNode({
                label: "dirLink",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentPath: "/",
                profile: globalMocks.profileOne,
                parentNode: createUSSSessionNode(globalMocks.session, globalMocks.profileOne),
            });
            vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({ getSession: () => globalMocks.session } as any);
            const response = { success: true, apiResponse: { items: [{ name: "." }, { name: "a.txt" }] }, commandResponse: "" };
            const listFilesMock = vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValueOnce(response as any);
            const filterHiddenMock = vi.spyOn(USSUtils, "filterHiddenFiles");

            const result = await (node as any).getUssFiles(globalMocks.profileOne, true);

            expect(listFilesMock).toHaveBeenCalledWith(globalMocks.profileOne, node.resourceUri, true);
            expect(filterHiddenMock).not.toHaveBeenCalled();
            expect(result.apiResponse.items.map((item) => item.name)).toEqual([".", "a.txt"]);
        });
    });

    it("returns undefined if no entry is found", async () => {
        const globalMocks = createGlobalMocks();
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(undefined);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        expect(await node.fetchAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });
    it("returns undefined if API response success is false", async () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(fileEntry);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValueOnce({
            success: false,
            apiResponse: { items: [] },
            commandResponse: "",
        });
        expect(await node.fetchAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });
    it("returns undefined if API response apiResponse is empty array", async () => {
        const globalMocks = createGlobalMocks();
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(undefined);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: { items: [] },
            commandResponse: "",
        });
        expect(await node.fetchAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });
    it("returns undefined if API response has undefined items", async () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(fileEntry);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: { items: undefined },
            commandResponse: "",
        });
        expect(await node.fetchAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });
    it("returns undefined if API response apiResponse is more than 1 array/file attrs", async () => {
        const globalMocks = createGlobalMocks();
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(undefined);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: { items: fileAttrs, fileAttrs },
            commandResponse: "",
        });
        expect(await node.fetchAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });
    it("returns undefined if the single item in apiResponse is null", async () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(fileEntry);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        vi.spyOn(node, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: { items: [null] },
            commandResponse: "",
        });
        expect(await node.fetchAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });

    it("returns undefined if the single item in apiResponse is undefined", async () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(fileEntry);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        vi.spyOn(node, "getUssFiles").mockResolvedValueOnce({
            success: true,
            apiResponse: { items: [undefined] },
            commandResponse: "",
        });
        expect(await node.fetchAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });
});

describe("ZoweUSSNode Unit Tests - Function node.setAttributes", () => {
    const attrs = { owner: "aUser", uid: 0, gid: 1000, group: "USERS", perms: "rwxrwxrwx" };
    it("sets the attributes for a file", () => {
        const globalMocks = createGlobalMocks();
        const fileEntry = new UssFile("testFile");
        fileEntry.attributes = { ...attrs };
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValueOnce(fileEntry);

        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        node.setAttributes({ perms: "r-xr-xr-x" });

        // verify that attributes were never updated
        expect(lookupMock).toHaveBeenCalled();
        expect(node.getAttributes()).toBeUndefined();
        lookupMock.mockRestore();
    });

    it("returns early if no entry is found", () => {
        const globalMocks = createGlobalMocks();
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockReturnValue(undefined);
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        expect(node.setAttributes({ perms: "r-xr-xr-x" })).toBeUndefined();
        lookupMock.mockRestore();
    });

    it("sets the attributes for a directory", () => {
        const globalMocks = createGlobalMocks();
        const dirEntry = new UssDirectory("testFolder");
        const lookupMock = vi.spyOn(UssFSProvider.instance, "lookup").mockClear().mockReturnValueOnce(dirEntry);
        dirEntry.attributes = { ...attrs };

        const node = new ZoweUSSNode({
            label: "testFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: globalMocks.profileOne,
        });
        node.setAttributes({ perms: "r-xr-xr-x" });
        expect(lookupMock).toHaveBeenCalled();
        expect(dirEntry.attributes).toStrictEqual({ ...attrs, perms: "r-xr-xr-x" });
        lookupMock.mockRestore();
    });
});

describe("ZoweUSSNode Unit Tests - Function node.getBaseName", () => {
    it("returns the base name for a USS node based on its URI", () => {
        const globalMocks = createGlobalMocks();
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        node.resourceUri = vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/someProfile/a/b/c/testFile" });
        expect(node.getBaseName()).toBe("testFile");
    });
});

describe("ZoweUSSNode Unit Tests - Function getUssFiles", () => {
    it("returns an unsuccessful response if the session is undefined", async () => {
        const globalMocks = createGlobalMocks();
        const node = new ZoweUSSNode({
            label: "testFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.profileOne,
        });
        const getSessionMock = vi.fn().mockReturnValue(undefined);
        const ussApiMock = vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValueOnce({
            getSession: getSessionMock,
        } as any);
        const warnLoggerSpy = vi.spyOn(ZoweLogger, "warn");
        await expect((node as any).getUssFiles(createIProfile())).resolves.toStrictEqual({
            success: false,
            commandResponse: "Session is not defined for profile",
        });
        expect(getSessionMock).toHaveBeenCalledTimes(1);
        expect(warnLoggerSpy).toHaveBeenCalledTimes(1);
        expect(warnLoggerSpy).toHaveBeenCalledWith("[ZoweUSSNode.getUssFiles] Session undefined for profile sestest");
        ussApiMock.mockRestore();
    });
});

describe("ZoweUSSNode Unit Tests - Function getUssFiles() with showHidden setting", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    function createBlockMocks(globalMocks) {
        const newMocks = {
            rootNode: new ZoweUSSNode({
                label: "/u/user",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                session: globalMocks.session,
                profile: globalMocks.profileOne,
                parentPath: "/u",
            }),
            mockListFiles: vi.fn(),
            mockFilterHiddenFiles: vi.fn(),
        };

        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({
            getSession: () => true,
        } as any);

        return newMocks;
    }

    it("should filter hidden files when ShowHiddenFiles.disabled is true", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getDirectValueSpy = vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(true);

        const mockResponse = {
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { name: "visibleFile.txt", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: ".hiddenDir", mode: "drwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: ".hiddenFile", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: "anotherFile.js", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                ],
            },
        };

        const filteredResponse = {
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { name: "visibleFile.txt", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: "anotherFile.js", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                ],
            },
        };

        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValueOnce(mockResponse);
        const filterHiddenFilesSpy = vi.spyOn(USSUtils, "filterHiddenFiles").mockResolvedValue(filteredResponse);

        blockMocks.rootNode.dirty = true;
        await blockMocks.rootNode.getChildren();

        expect(getDirectValueSpy).toHaveBeenCalledWith("zowe.files.showHiddenFiles");
        expect(filterHiddenFilesSpy).not.toHaveBeenCalled();

        getDirectValueSpy.mockRestore();
        filterHiddenFilesSpy.mockRestore();
    });

    it("should not filter hidden files when ShowHiddenFiles.disabled is false", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getDirectValueSpy = vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(false);

        const mockResponse = {
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { name: "visibleFile.txt", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: ".hiddenFile", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: "anotherFile.js", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: ".hiddenDir", mode: "drwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                ],
            },
        };

        const filteredResponse = {
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { name: "visibleFile.txt", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                    { name: "anotherFile.js", mode: "-rwxr-xr-x", uid: 1000, gid: 1000, user: "user", group: "group" },
                ],
            },
        };

        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValueOnce(mockResponse);
        const filterHiddenFilesSpy = vi.spyOn(USSUtils, "filterHiddenFiles").mockResolvedValueOnce(filteredResponse);

        blockMocks.rootNode.dirty = true;
        const children = await blockMocks.rootNode.getChildren();

        expect(getDirectValueSpy).toHaveBeenCalledWith("zowe.files.showHiddenFiles");
        expect(filterHiddenFilesSpy).toHaveBeenCalled();
        expect(children.length).toBe(2);
        expect(children[0].label).toBe("anotherFile.js");
        expect(children[1].label).toBe("visibleFile.txt");

        getDirectValueSpy.mockRestore();
        filterHiddenFilesSpy.mockRestore();
    });

    it("should handle error when getUssFiles fails with showHidden setting", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const getDirectValueSpy = vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(false);

        vi.spyOn(UssFSProvider.instance, "listFiles").mockRejectedValue(new Error("Connection failed"));

        blockMocks.rootNode.dirty = true;
        const children = await blockMocks.rootNode.getChildren();

        expect(getDirectValueSpy).toHaveBeenCalledWith("zowe.files.showHiddenFiles");
        expect(children.length).toBe(0);
        expect(globalMocks.showErrorMessage).toHaveBeenCalled();

        getDirectValueSpy.mockRestore();
    });
});

describe("ZoweUSSNode Unit Tests - getChildren() remote change detection", () => {
    /**
     * Builds a directory node, optionally listing it once beforehand, and captures the file system events
     * that its next listing produces. The first listing has to actually happen: a node only diffs a listing
     * against the previous one once it has recorded that it listed the same path before.
     *
     * @param existingNames Names returned by an earlier listing, or none to leave the node never listed
     */
    async function setupDirectory(existingNames: string[]): Promise<{
        directory: ZoweUSSNode;
        fireSoon: MockInstance;
        removeEntry: MockInstance;
    }> {
        const globalMocks = createGlobalMocks();
        const { fireSoon, removeEntry } = mockProvider();

        const directory = new ZoweUSSNode({
            label: "a",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: createUSSSessionNode(globalMocks.session, globalMocks.profileOne),
            session: globalMocks.session,
            profile: globalMocks.profileOne,
            parentPath: "/u/myuser",
        });

        if (existingNames.length > 0) {
            await listDirectory(directory, existingNames.map(dir));
            fireSoon.mockClear();
            removeEntry.mockClear();
        }

        return { directory, fireSoon, removeEntry };
    }

    /** Stubs out the file system writes that a listing performs, and captures the events it fires. */
    function mockProvider(): { fireSoon: MockInstance; removeEntry: MockInstance } {
        vi.spyOn(ZoweUSSNode.prototype, "setAttributes").mockImplementation((() => undefined) as any);
        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValue(false);
        vi.spyOn(UssFSProvider.instance, "createParentDirectories").mockImplementation((() => undefined) as any);
        vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
        vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation((() => undefined) as any);
        vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);

        return {
            fireSoon: vi.spyOn(UssFSProvider.instance, "fireSoon").mockImplementation((() => undefined) as any),
            removeEntry: vi.spyOn(UssFSProvider.instance, "removeEntry").mockReturnValue(true),
        };
    }

    /**
     * Builds a session node with a filter search path and lists it once, so that the next listing of the
     * top level of the filter search path is diffed against this one.
     */
    async function setupFilteredSession(existingNames: string[]): Promise<{
        session: ZoweUSSNode;
        fireSoon: MockInstance;
        removeEntry: MockInstance;
    }> {
        const globalMocks = createGlobalMocks();
        const { fireSoon, removeEntry } = mockProvider();

        const session = createUSSSessionNode(globalMocks.session, globalMocks.profileOne);
        await listDirectory(session, existingNames.map(dir));
        fireSoon.mockClear();
        removeEntry.mockClear();

        return { session, fireSoon, removeEntry };
    }

    /** Lists the directory and returns the child nodes it reports. */
    async function listDirectory(directory: ZoweUSSNode, items: { name: string; mode: string }[]): Promise<IZoweUSSTreeNode[]> {
        vi.spyOn(directory as any, "getUssFiles").mockResolvedValueOnce({ success: true, apiResponse: { items } });
        directory.dirty = true;
        return directory.getChildren();
    }

    /** Resolves a listed child's URI, so assertions do not have to rebuild it from the profile name. */
    const uriOf = (children: IZoweUSSTreeNode[], label: string): string => children.find((child) => child.label === label).resourceUri.path;

    const dir = (name: string): { name: string; mode: string } => ({ name, mode: "drwxr-xr-x" });
    const file = (name: string): { name: string; mode: string } => ({ name, mode: "-rw-r--r--" });

    const createdPaths = (fireSoon: MockInstance): string[] =>
        fireSoon.mock.calls
            .filter(([event]: any[]) => event.type === vscode.FileChangeType.Created)
            .map(([event]: any[]) => event.uri.path as string);

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("fires a Created event for a directory that appeared since the last listing", async () => {
        const { directory, fireSoon, removeEntry } = await setupDirectory(["existingDir"]);

        const children = await listDirectory(directory, [dir("existingDir"), dir("a1")]);

        expect(createdPaths(fireSoon)).toEqual([uriOf(children, "a1")]);
        expect(removeEntry).not.toHaveBeenCalled();
    });

    it("fires a Created event for a file that appeared since the last listing", async () => {
        const { directory, fireSoon } = await setupDirectory(["existingDir"]);

        const children = await listDirectory(directory, [dir("existingDir"), file("newFile.txt")]);

        expect(createdPaths(fireSoon)).toEqual([uriOf(children, "newFile.txt")]);
    });

    it("fires no Created events for the first listing of a directory", async () => {
        const { directory, fireSoon } = await setupDirectory([]);

        await listDirectory(directory, [dir("a1"), file("newFile.txt")]);

        expect(createdPaths(fireSoon)).toEqual([]);
    });

    it("removes the file system entry for an entry that disappeared since the last listing", async () => {
        const { directory, fireSoon, removeEntry } = await setupDirectory(["existingDir", "goneDir"]);
        const goneUri = (directory.children.find((child) => child.label === "goneDir") as ZoweUSSNode).resourceUri.path;

        await listDirectory(directory, [dir("existingDir")]);

        expect(removeEntry).toHaveBeenCalledTimes(1);
        expect((removeEntry.mock.calls[0][0] as vscode.Uri).path).toBe(goneUri);
        expect(createdPaths(fireSoon)).toEqual([]);
    });

    it("fires a Created event for an entry that appeared in a directory that was empty", async () => {
        const { directory, fireSoon } = await setupDirectory([]);
        await listDirectory(directory, []);
        fireSoon.mockClear();

        const children = await listDirectory(directory, [file("newFile.txt")]);

        expect(createdPaths(fireSoon)).toEqual([uriOf(children, "newFile.txt")]);
    });

    it("fires Created events for entries that appeared at the top level of the filter search path", async () => {
        const { session, fireSoon, removeEntry } = await setupFilteredSession(["existingDir"]);

        const children = await listDirectory(session, [dir("existingDir"), file("newFile.txt"), dir("newDir")]);

        expect(createdPaths(fireSoon)).toEqual([uriOf(children, "newFile.txt"), uriOf(children, "newDir")]);
        expect(removeEntry).not.toHaveBeenCalled();
    });

    it("removes the file system entry for an entry that disappeared from the top level of the filter search path", async () => {
        const { session, fireSoon, removeEntry } = await setupFilteredSession(["existingDir", "goneDir"]);
        const goneUri = (session.children.find((child) => child.label === "goneDir") as ZoweUSSNode).resourceUri.path;

        await listDirectory(session, [dir("existingDir")]);

        expect(removeEntry).toHaveBeenCalledTimes(1);
        expect((removeEntry.mock.calls[0][0] as vscode.Uri).path).toBe(goneUri);
        expect(createdPaths(fireSoon)).toEqual([]);
    });

    it("keeps the children of the filter search path across listings that report no changes", async () => {
        const { session, fireSoon, removeEntry } = await setupFilteredSession(["existingDir"]);

        const children = await listDirectory(session, [dir("existingDir")]);

        expect(children.map((child) => child.label)).toEqual(["existingDir"]);
        expect(createdPaths(fireSoon)).toEqual([]);
        expect(removeEntry).not.toHaveBeenCalled();
    });

    it("marks a reused child for a refresh, so re-listing a node also re-lists its descendants", async () => {
        const { session } = await setupFilteredSession(["existingDir"]);
        const child = session.children.find((candidate) => candidate.label === "existingDir") as ZoweUSSNode;
        child.dirty = false;

        await listDirectory(session, [dir("existingDir")]);

        expect(child.dirty).toBe(true);
    });

    it("fires no events when consecutive listings return the same entries", async () => {
        const { directory, fireSoon, removeEntry } = await setupDirectory(["existingDir"]);

        await listDirectory(directory, [dir("existingDir")]);

        expect(createdPaths(fireSoon)).toEqual([]);
        expect(removeEntry).not.toHaveBeenCalled();
    });
});
