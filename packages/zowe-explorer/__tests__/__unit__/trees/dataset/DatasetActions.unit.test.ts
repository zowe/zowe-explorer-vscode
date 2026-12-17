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

import { Mock, MockInstance } from "vitest";
import * as vscode from "vscode";
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import * as path from "path";
import {
    Gui,
    imperative,
    Validation,
    ProfilesCache,
    ZoweExplorerApiType,
    Sorting,
    PdsEntry,
    DirEntry,
    MainframeInteraction,
    DsType,
    ZoweScheme,
} from "@zowe/zowe-explorer-api";
import { DatasetFSProvider } from "../../../../src/trees/dataset/DatasetFSProvider";
import { Workspace } from "../../../../src/configuration/Workspace";
import { bindMvsApi, createMvsApi } from "../../../__mocks__/mockCreators/api";
import {
    createSessCfgFromArgs,
    createInstanceOfProfile,
    createIProfile,
    createISession,
    createISessionWithoutCredentials,
    createTreeView,
    createQuickPickContent,
    createWorkspaceConfiguration,
    createGetConfigMock,
} from "../../../__mocks__/mockCreators/shared";
import {
    createDatasetAttributes,
    createDatasetSessionNode,
    createDatasetFavoritesNode,
    createDatasetTree,
    createDSMemberAttributes,
} from "../../../__mocks__/mockCreators/datasets";
import { Constants } from "../../../../src/configuration/Constants";
import { Definitions } from "../../../../src/configuration/Definitions";
import { Profiles } from "../../../../src/configuration/Profiles";
import { FilterDescriptor } from "../../../../src/management/FilterManagement";
import { ZoweLogger } from "../../../../src/tools/ZoweLogger";
import { ZoweDatasetNode } from "../../../../src/trees/dataset/ZoweDatasetNode";
import { SharedUtils } from "../../../../src/trees/shared/SharedUtils";
import { SharedContext } from "../../../../src/trees/shared/SharedContext";
import { mocked, MockedProperty } from "../../../__mocks__/mockUtils";
import { DatasetActions } from "../../../../src/trees/dataset/DatasetActions";
import { AuthUtils } from "../../../../src/utils/AuthUtils";
import { SettingsConfig } from "../../../../src/configuration/SettingsConfig";
import { TreeViewUtils } from "../../../../src/utils/TreeViewUtils";
import { DatasetUtils } from "../../../../src/trees/dataset/DatasetUtils";
import { ProfileManagement } from "../../../../src/management/ProfileManagement";
import { SharedTreeProviders } from "../../../../src/trees/shared/SharedTreeProviders";
import { DataSetAttributesProvider } from "../../../../../zowe-explorer-api/src/dataset/DatasetAttributesProvider";
import { DatasetTree } from "../../../../src/trees/dataset/DatasetTree";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { ZoweLocalStorage } from "../../../../src/tools/ZoweLocalStorage";
import { LocalFileManagement } from "../../../../src/management/LocalFileManagement";
import { ReadOnlyManagement } from "../../../../src/management/ReadOnlyManagement";

// Missing the definition of path module, because I need the original logic for tests
vi.mock("fs");
vi.mock("../../../../src/tools/ZoweLogger");
vi.mock("../../../../src/tools/ZoweLocalStorage");

let mockClipboardData: null = null;
let clipboard: { readText: any; writeText: any };

function createGlobalMocks() {
    clipboard = {
        writeText: vi.fn().mockImplementation((value) => (mockClipboardData = value)),
        readText: vi.fn().mockImplementation(() => mockClipboardData),
    };

    const newMocks = {
        imperativeProfile: createIProfile(),
        profileInstance: null,
        session: createISession(),
        treeView: createTreeView(),
        datasetSessionNode: null,
        datasetSessionFavNode: null,
        testFavoritesNode: createDatasetFavoritesNode(),
        testDatasetTree: null,
        getContentsSpy: null,
        fspDelete: vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any),
        statusBarMsgSpy: null,
        mvsApi: null,
        mockShowWarningMessage: vi.fn(),
        showInputBox: vi.fn(),
        getConfiguration: vi
            .spyOn(vscode.workspace, "getConfiguration")
            .mockReturnValue({ has: vi.fn(), get: vi.fn().mockImplementation((_key, def) => def), inspect: vi.fn(), update: vi.fn() }),
        fetchAllMock: vi.fn().mockReturnValue([]),
    };
    newMocks.fspDelete.mockClear();

    newMocks.profileInstance = createInstanceOfProfile(newMocks.imperativeProfile);
    newMocks.datasetSessionNode = createDatasetSessionNode(newMocks.session, newMocks.imperativeProfile);
    newMocks.datasetSessionFavNode = createDatasetSessionNode(newMocks.session, newMocks.imperativeProfile);
    newMocks.testFavoritesNode.children.push(newMocks.datasetSessionFavNode);
    vi.spyOn(Gui, "createTreeView").mockReturnValue({ onDidCollapseElement: vi.fn() } as any);
    newMocks.testDatasetTree = createDatasetTree(newMocks.datasetSessionNode, newMocks.treeView, newMocks.testFavoritesNode);
    newMocks.mvsApi = createMvsApi(newMocks.imperativeProfile);
    newMocks.getContentsSpy = vi.spyOn(newMocks.mvsApi, "getContents");
    bindMvsApi(newMocks.mvsApi);

    Object.defineProperty(vscode.window, "withProgress", { value: vi.fn(), configurable: true });
    Object.defineProperty(SettingsConfig, "getDirectValue", {
        value: createGetConfigMock({
            "zowe.ds.default.sort": Sorting.DatasetSortOpts.Name,
        }),
    });

    vi.spyOn(DataSetAttributesProvider, "getInstance").mockReturnValue({
        fetchAll: newMocks.fetchAllMock,
    } as Partial<DataSetAttributesProvider> as any);

    vi.spyOn(zosfiles.Upload, "bufferToDataSet").mockImplementation();
    vi.spyOn(zosfiles.Upload, "pathToDataSet").mockImplementation();
    vi.spyOn(zosfiles.Copy as any, "generateDatasetOptions").mockImplementation(vi.fn((_defaults, attrs) => attrs));
    Object.defineProperty(Gui, "errorMessage", { value: vi.fn(), configurable: true });
    Object.defineProperty(Gui, "showMessage", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.window, "setStatusBarMessage", { value: vi.fn().mockReturnValue({ dispose: vi.fn() }), configurable: true });
    newMocks.statusBarMsgSpy = vi.spyOn(Gui, "setStatusBarMessage");

    Object.defineProperty(Gui, "warningMessage", {
        value: newMocks.mockShowWarningMessage,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showInputBox", { value: newMocks.showInputBox, configurable: true });
    Object.defineProperty(vscode.workspace, "openTextDocument", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.window, "showTextDocument", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.window, "showQuickPick", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.window, "createQuickPick", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.commands, "executeCommand", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.workspace, "applyEdit", { value: vi.fn(), configurable: true });
    vi.spyOn(zosfiles.Download, "dataSet").mockImplementation();
    vi.spyOn(zosfiles.Delete, "dataSet").mockImplementation();
    vi.spyOn(zosfiles.Create, "dataSet").mockImplementation();
    vi.spyOn(zosfiles.Create, "dataSetLike").mockImplementation();
    Object.defineProperty(SharedUtils, "concatChildNodes", { value: vi.fn(), configurable: true });
    Object.defineProperty(Profiles, "getInstance", { value: vi.fn(), configurable: true });
    vi.spyOn(zosfiles.List, "dataSet").mockImplementation();
    vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
    vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
    Object.defineProperty(vscode, "ProgressLocation", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.window, "createWebviewPanel", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.env, "clipboard", { value: clipboard, configurable: true });
    mocked(Profiles.getInstance).mockReturnValue(newMocks.profileInstance);
    Object.defineProperty(Constants, "PROFILES_CACHE", { value: newMocks.profileInstance, configurable: true });

    return newMocks;
}

const createBlockMocksShared = () => {
    const session = createISession();
    const imperativeProfile = createIProfile();
    const zosmfSession = createSessCfgFromArgs(imperativeProfile);
    const treeView = createTreeView();
    const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
    const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
    const mvsApi = createMvsApi(imperativeProfile);
    const fetchDsAtUri = vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockImplementation((() => undefined) as any);
    bindMvsApi(mvsApi);
    Object.defineProperty(ProfilesCache, "getProfileSessionWithVscProxy", { value: vi.fn().mockReturnValue(zosmfSession), configurable: true });

    return {
        session,
        zosmfSession,
        treeView,
        imperativeProfile,
        datasetSessionNode,
        mvsApi,
        testDatasetTree,
        fetchDsAtUri,
    };
};

describe("Dataset Actions Unit Tests - Function createMember", () => {
    afterAll(() => vi.restoreAllMocks());
    const globalMocks = createGlobalMocks();

    it("Checking of common dataset member creation", async () => {
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });
        const newMember = new ZoweDatasetNode({
            label: "TESTMEMBER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
        });

        const mySpy = mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("testMember");
            return Promise.resolve("testMember");
        });

        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            return callback();
        });
        globalMocks.getContentsSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: null,
            apiResponse: {
                etag: "123",
            },
        });
        vi.spyOn(blockMocks.mvsApi, "allMembers").mockImplementation(vi.fn());
        vi.spyOn(parent as any, "getChildren").mockImplementationOnce(async () => (parent.children = [newMember]));
        const createMemberSpy = vi.spyOn(blockMocks.mvsApi, "createDataSetMember").mockResolvedValue({ success: true } as any);

        await DatasetActions.createMember(parent, blockMocks.testDatasetTree);

        const newNode = parent.children.find((node) => node.label === "TESTMEMBER");
        expect(newNode).toBeDefined();
        expect(newNode?.contextValue).toBe(Constants.DS_MEMBER_CONTEXT);
        expect(newNode?.command.command).toBe("vscode.open");
        expect(mySpy).toHaveBeenCalledWith({
            placeHolder: "Name of member",
            validateInput: expect.any(Function),
        });
        expect(createMemberSpy).toHaveBeenCalledWith((parent.label as string) + "(TESTMEMBER)", {
            responseTimeout: blockMocks.imperativeProfile.profile?.responseTimeout,
        });
    });
    it("Checking failed attempt to create dataset member", async () => {
        const blockMocks = createBlockMocksShared();
        createGlobalMocks();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });

        mocked(vscode.window.showInputBox).mockResolvedValue("testMember");
        const createMemberSpy = vi.spyOn(blockMocks.mvsApi, "createDataSetMember").mockRejectedValueOnce(Error("Error when uploading to data set"));

        try {
            await DatasetActions.createMember(parent, blockMocks.testDatasetTree);
        } catch (err) {
            // Prevent exception from failing test
        }

        expect(mocked(Gui.errorMessage)).toHaveBeenCalledWith("Error when uploading to data set", { items: ["Show log", "Troubleshoot"] });
        createMemberSpy.mockReset();
    });
    it("Checking of attempt to create member without name", async () => {
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });

        mocked(vscode.window.showInputBox).mockResolvedValue("");
        const createMemberSpy = vi.spyOn(blockMocks.mvsApi, "createDataSetMember");
        await DatasetActions.createMember(parent, blockMocks.testDatasetTree);

        expect(createMemberSpy).not.toHaveBeenCalled();
    });
    it("Checking of member creation for favorite dataset", async () => {
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });
        const nonFavoriteLabel = parent.label?.toString();
        parent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        const newMember = new ZoweDatasetNode({
            label: "TESTMEMBER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
        });

        const mySpy = mocked(vscode.window.showInputBox).mockResolvedValue("testMember");
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            return callback();
        });
        globalMocks.getContentsSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: null,
            apiResponse: {
                etag: "123",
            },
        });
        vi.spyOn(parent as any, "getChildren").mockImplementationOnce(async () => (parent.children = [newMember]));
        const createMemberSpy = vi.spyOn(blockMocks.mvsApi, "createDataSetMember").mockResolvedValue({ success: true } as any);

        await DatasetActions.createMember(parent, blockMocks.testDatasetTree);

        expect(parent.children.find((node) => node.label === "TESTMEMBER")).toBeDefined();
        expect(mySpy).toHaveBeenCalledWith({ placeHolder: "Name of member", validateInput: expect.any(Function) });
        expect(createMemberSpy).toHaveBeenCalledWith(nonFavoriteLabel + "(TESTMEMBER)", {
            responseTimeout: blockMocks.imperativeProfile.profile?.responseTimeout,
        });
    });

    it("should not replace existing member when user cancels the replacement prompt", async () => {
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "PDS.EXAMPLE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        const pdsMember = new ZoweDatasetNode({
            label: "EX1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });
        parent.children = [pdsMember];

        blockMocks.testDatasetTree.getChildren = vi.fn().mockResolvedValueOnce([parent]);
        vi.spyOn(parent as any, "getChildren").mockResolvedValueOnce(parent.children);

        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("cancel" as any);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("EX1");

        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValueOnce(true as any);

        await DatasetActions.createMember(parent, blockMocks.testDatasetTree);

        expect(vscode.commands.executeCommand).toHaveBeenCalledWith("vscode.open", { path: "/sestest/PDS.EXAMPLE/EX1", scheme: "zowe-ds" });
        expect(blockMocks.testDatasetTree.refresh).toHaveBeenCalled();
    });
});

describe("Dataset Actions Unit Tests - Function refreshPS", () => {
    afterAll(() => vi.restoreAllMocks());

    it("Checking common PS dataset refresh", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.AFILE7",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });

        await DatasetActions.refreshPS(node);
        expect(blockMocks.fetchDsAtUri).toHaveBeenCalledWith(node.resourceUri, { editor: undefined });
    });
    it("Checking duplicate PS dataset refresh attempt", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.AFILE7",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });

        mocked(vscode.workspace.openTextDocument).mockResolvedValueOnce({ isDirty: false } as any);
        mocked(zosfiles.Download.dataSet).mockResolvedValueOnce({
            success: true,
            commandResponse: null,
            apiResponse: {
                etag: "123",
            },
        });

        await DatasetActions.refreshPS(node);

        expect(mocked(vscode.commands.executeCommand)).not.toHaveBeenCalled();
    });
    it("Checking failed attempt to refresh PS dataset (not found exception)", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.AFILE7",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });

        blockMocks.fetchDsAtUri.mockRejectedValueOnce(Error("not found"));

        await DatasetActions.refreshPS(node);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("Unable to find file " + (node.label as string));
    });
    it("Checking failed attempt to refresh PDS Member", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        const child = new ZoweDatasetNode({ label: "child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });

        blockMocks.fetchDsAtUri.mockRejectedValueOnce(Error("not found"));

        await DatasetActions.refreshPS(child);
        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(`Unable to find file ${parent.label?.toString()}(${child.label?.toString()})`);
    });
    it("Checking favorite empty PDS refresh", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.AFILE7",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        await DatasetActions.refreshPS(node);
        expect(blockMocks.fetchDsAtUri).toHaveBeenCalledWith(node.resourceUri, { editor: undefined });
    });
    it("Checking favorite PDS Member refresh", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        const child = new ZoweDatasetNode({ label: "child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        await DatasetActions.refreshPS(child);
        expect(blockMocks.fetchDsAtUri).toHaveBeenCalledWith(child.resourceUri, { editor: undefined });
    });
    it("Checking favorite PDS Member refresh when member node context has favorite suffix", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        const child = new ZoweDatasetNode({ label: "child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        child.contextValue = Constants.DS_MEMBER_CONTEXT + Constants.FAV_SUFFIX;

        await DatasetActions.refreshPS(child);

        expect(blockMocks.fetchDsAtUri).toHaveBeenCalledWith(child.resourceUri, { editor: undefined });
    });
    it("Checking favorite PS refresh", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        const child = new ZoweDatasetNode({ label: "child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        child.contextValue = Constants.DS_FAV_CONTEXT;

        await DatasetActions.refreshPS(child);
        expect(blockMocks.fetchDsAtUri).toHaveBeenCalledWith(child.resourceUri, { editor: undefined });
    });

    it("Checking refresh of migrated dataset when it is still migrated", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.MIGRATED",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_MIGRATED_FILE_CONTEXT;

        blockMocks.mvsApi.dataSet = vi.fn().mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.MIGRATED",
                        migr: "YES",
                    },
                ],
            },
        });

        await DatasetActions.refreshPS(node);

        expect(blockMocks.mvsApi.dataSet).toHaveBeenCalledWith("HLQ.TEST.MIGRATED", { attributes: true });
        expect(mocked(Gui.showMessage)).not.toHaveBeenCalled();
    });

    it("Checking refresh of migrated dataset when it has been recalled", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RECALLED",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_MIGRATED_FILE_CONTEXT;

        blockMocks.mvsApi.dataSet = vi.fn().mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.RECALLED",
                        migr: "NO",
                        dsorg: "PO",
                    },
                ],
            },
        });

        const datasetTreeMock = {
            findEquivalentNode: vi.fn().mockReturnValue(undefined),
            updateFavorites: vi.fn(),
            refreshElement: vi.fn(),
        };
        Object.defineProperty(SharedTreeProviders, "ds", { value: datasetTreeMock, configurable: true });

        const datasetRecalledSpy = vi.spyOn(node, "datasetRecalled");

        await DatasetActions.refreshPS(node);

        expect(blockMocks.mvsApi.dataSet).toHaveBeenCalledWith("HLQ.TEST.RECALLED", { attributes: true });
        expect(datasetRecalledSpy).toHaveBeenCalledWith(true);
        expect(datasetTreeMock.refreshElement).toHaveBeenCalled();
        expect(mocked(Gui.showMessage)).not.toHaveBeenCalled();
    });

    it("Checking refresh of migrated dataset when API call fails", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocksShared();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.FAIL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_MIGRATED_FILE_CONTEXT;

        const error = new Error("API error");
        blockMocks.mvsApi.dataSet = vi.fn().mockRejectedValueOnce(error);

        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(undefined as any);

        await DatasetActions.refreshPS(node);

        expect(errorHandlingSpy).toHaveBeenCalledWith(error, expect.anything());
    });
});

describe("Dataset Actions Unit Tests - Function deleteDatasetPrompt", () => {
    function createBlockMocks(globalMocks: {
        imperativeProfile: any;
        profileInstance?: null;
        session: any;
        treeView: any;
        datasetSessionNode: any;
        datasetSessionFavNode: any;
        testFavoritesNode: any;
        testDatasetTree?: null;
        getContentsSpy?: null;
        fspDelete?: MockInstance<Thenable<void>, [uri: vscode.Uri, options?: { recursive?: boolean; useTrash?: boolean } | undefined], any>;
        statusBarMsgSpy?: null;
        mvsApi?: null;
        mockShowWarningMessage?: Mock<any, any, any>;
        showInputBox?: Mock<any, any, any>;
        getConfiguration?: MockInstance<
            vscode.WorkspaceConfiguration,
            [section?: string | undefined, scope?: vscode.ConfigurationScope | null | undefined],
            any
        >;
        fetchAllMock?: Mock<any, any, any>;
    }) {
        const testDatasetTree = createDatasetTree(globalMocks.datasetSessionNode, globalMocks.treeView, globalMocks.testFavoritesNode);
        const testDatasetNode = new ZoweDatasetNode({
            label: "HLQ.TEST.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: globalMocks.datasetSessionNode,
            session: globalMocks.session,
            profile: globalMocks.imperativeProfile,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });
        const testVsamNode = new ZoweDatasetNode({
            label: "HLQ.TEST.VSAM",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: globalMocks.datasetSessionNode,
            session: globalMocks.session,
            profile: globalMocks.imperativeProfile,
            contextOverride: Constants.VSAM_CONTEXT,
        });
        const testMigrNode = new ZoweDatasetNode({
            label: "HLQ.TEST.MIGR",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: globalMocks.datasetSessionNode,
            session: globalMocks.session,
            profile: globalMocks.imperativeProfile,
            contextOverride: Constants.DS_MIGRATED_FILE_CONTEXT,
        });
        const testMemberNode = new ZoweDatasetNode({
            label: "MEMB",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testDatasetNode,
            session: globalMocks.session,
            profile: globalMocks.imperativeProfile,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });
        const testFavoritedNode = new ZoweDatasetNode({
            label: "HLQ.TEST.FAV",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: globalMocks.datasetSessionFavNode,
            session: globalMocks.session,
            profile: globalMocks.imperativeProfile,
            contextOverride: Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX,
        });
        const testFavMemberNode = new ZoweDatasetNode({
            label: "MEMB",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testFavoritedNode,
            session: globalMocks.session,
            profile: globalMocks.imperativeProfile,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });

        testDatasetNode.children.push(testMemberNode);
        testFavoritedNode.children.push(testFavMemberNode);
        globalMocks.datasetSessionNode.children.push(testDatasetNode);
        globalMocks.datasetSessionNode.children.push(testVsamNode);
        globalMocks.datasetSessionNode.children.push(testMigrNode);
        globalMocks.datasetSessionFavNode.children.push(testFavoritedNode);

        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });

        return {
            testDatasetTree,
            testDatasetNode,
            testVsamNode,
            testMigrNode,
            testMemberNode,
            testFavMemberNode,
            testFavoritedNode,
            fixMultiSelectMock: vi.spyOn(TreeViewUtils, "fixVsCodeMultiSelect"),
        };
    }

    // afterAll(() => vi.restoreAllMocks());

    it("Should delete one dataset", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testDatasetNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 1 item(s) were deleted:\n ${blockMocks.testDatasetNode.getLabel().toString()}`
        );
        expect(blockMocks.fixMultiSelectMock).toHaveBeenCalledWith(blockMocks.testDatasetTree, blockMocks.testDatasetNode.getParent());
    });

    it("Should delete one member", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testMemberNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);
        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 1 item(s) were deleted:\n ` +
                `${blockMocks.testMemberNode.getParent().getLabel().toString()}(${blockMocks.testMemberNode.getLabel().toString()})`
        );
        expect(blockMocks.fixMultiSelectMock).toHaveBeenCalledWith(blockMocks.testDatasetTree, blockMocks.testMemberNode.getParent());
    });

    it("Should delete one VSAM", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testVsamNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 1 item(s) were deleted:\n ${blockMocks.testVsamNode.getLabel().toString()}`
        );
    });

    it("Should delete one migrated dataset", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testMigrNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 1 item(s) were deleted:\n ${blockMocks.testMigrNode.getLabel().toString()}`
        );
    });

    it("Should delete two datasets", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testDatasetNode, blockMocks.testVsamNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 2 item(s) were deleted:\n ` +
                `${blockMocks.testDatasetNode.getLabel().toString()}\n ${blockMocks.testVsamNode.getLabel().toString()}`
        );
    });

    it("Should delete one dataset and one member but only the parent will be listed in output", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testMemberNode, blockMocks.testDatasetNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 1 item(s) were deleted:\n ${blockMocks.testDatasetNode.getLabel().toString()}`
        );
    });

    it("Should delete a favorited data set", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testFavoritedNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.warningMessage)).toHaveBeenCalledWith(
            `Are you sure you want to delete the following 1 item(s)?\nThis will permanently remove these data sets and/or members from your ` +
                `system.\n\n ${blockMocks.testFavoritedNode.getLabel().toString()}`,
            { items: ["Delete"], vsCodeOpts: { modal: true } }
        );
    });

    it("Should delete a favorited member", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testFavMemberNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.warningMessage)).toHaveBeenCalledWith(
            `Are you sure you want to delete the following 1 item(s)?\nThis will permanently remove these data sets and/or members from your ` +
                `system.\n\n ${blockMocks.testFavoritedNode.getLabel().toString()}(${blockMocks.testFavMemberNode.getLabel().toString()})`,
            { items: ["Delete"], vsCodeOpts: { modal: true } }
        );
    });

    it("Should not refresh removed favorite PDS when deleting its last member", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testFavMemberNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        const refreshElementSpy = vi.spyOn(blockMocks.testDatasetTree, "refreshElement");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(refreshElementSpy).not.toHaveBeenCalledWith(blockMocks.testFavoritedNode);
    });

    it("Should use stable node for fixVsCodeMultiSelect when deleting last member from favorite PDS", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testFavMemberNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        const lastCall = blockMocks.fixMultiSelectMock.mock.calls[blockMocks.fixMultiSelectMock.mock.calls.length - 1];
        const refreshedNode = lastCall?.[1] as any;

        expect(refreshedNode?.label).toBe(globalMocks.datasetSessionNode.label);
        expect((refreshedNode?.contextValue as string) ?? "").toContain(Constants.DS_SESSION_CONTEXT);
        expect(refreshedNode?.label).not.toBe(blockMocks.testFavoritedNode.label);
    });

    it("Should not consider a session for deletion", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [globalMocks.datasetSessionNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("No data sets selected for deletion, cancelling...");
    });

    it("Should account for favorited data sets during deletion", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testFavoritedNode, blockMocks.testDatasetNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 2 item(s) were deleted:\n ` +
                `${blockMocks.testDatasetNode.getLabel().toString()}\n ${blockMocks.testFavoritedNode.getLabel().toString()}`
        );
    });

    it("Should cancel deletion if user selects Cancel", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree);

        expect(mocked(vscode.window.withProgress).mock.calls.length).toBe(0);
    });

    it("test when selected node is sent", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testMemberNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");

        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree, blockMocks.testMemberNode);
        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(
            `The following 1 item(s) were deleted:\n ` +
                `${blockMocks.testMemberNode.getParent().getLabel().toString()}(${blockMocks.testMemberNode.getLabel().toString()})`
        );
    });

    it("test when same dsname exists across two profiles that correct node is deleted", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const selectedNodes = [blockMocks.testMemberNode];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Delete");
        const deleteDatasetSpy = vi.spyOn(DatasetActions, "deleteDataset");

        const otherMemberNode = new ZoweDatasetNode({
            label: blockMocks.testMemberNode.getLabel().toString(),
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.testDatasetNode,
        });
        await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree, otherMemberNode);
        expect(deleteDatasetSpy).toHaveBeenCalledWith(otherMemberNode, blockMocks.testDatasetTree);
    });
});

describe("Dataset Actions Unit Tests - Function deleteDataset", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const zosmfSession = createSessCfgFromArgs(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const mvsApi = createMvsApi(imperativeProfile);
        const mockCheckCurrentProfile = vi.fn();
        bindMvsApi(mvsApi);

        return {
            session,
            zosmfSession,
            treeView,
            imperativeProfile,
            datasetSessionNode,
            profileInstance,
            mvsApi,
            testDatasetTree,
            mockCheckCurrentProfile,
        };
    }

    afterAll(() => vi.restoreAllMocks());

    it("Checking common PS dataset deletion", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const closeTextFileSpy = vi.spyOn(Workspace, "closeOpenedTextFile").mockResolvedValue(true);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });

        const matchingTab = { input: { uri: node.resourceUri } };
        (vscode.window.tabGroups as any).all = [{ tabs: [matchingTab] }];
        (vscode.window.tabGroups.close as Mock).mockResolvedValue(undefined);

        await DatasetActions.deleteDataset(node, blockMocks.testDatasetTree);
        expect(globalMocks.fspDelete).toHaveBeenCalledWith(node.resourceUri, { recursive: false });
        expect(vscode.window.tabGroups.close).toHaveBeenCalledWith([matchingTab]);
    });
    it("Checking PDS deletion closes all open member editors", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);

        const pdsNode = new ZoweDatasetNode({
            label: "PDS.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        pdsNode.contextValue = "pds";

        const memberTab1 = { input: { uri: { path: pdsNode.resourceUri.path + "/MEMBER1" } } };
        const memberTab2 = { input: { uri: { path: pdsNode.resourceUri.path + "/MEMBER2" } } };
        const unrelatedTab = { input: { uri: { path: "/other/UNRELATED.DS" } } };
        (vscode.window.tabGroups as any).all = [{ tabs: [memberTab1, memberTab2, unrelatedTab] }];
        (vscode.window.tabGroups.close as Mock).mockResolvedValue(undefined);

        await DatasetActions.deleteDataset(pdsNode, blockMocks.testDatasetTree);
        expect(globalMocks.fspDelete).toHaveBeenCalledWith(pdsNode.resourceUri, { recursive: false });
        expect(vscode.window.tabGroups.close).toHaveBeenCalledWith([memberTab1, memberTab2]);
    });
    it("Checking deletion does not close tabs when no resourceUri", async () => {
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        node.resourceUri = undefined;
        (vscode.window.tabGroups.close as Mock).mockClear();

        await DatasetActions.deleteDataset(node, blockMocks.testDatasetTree);
        expect(vscode.window.tabGroups.close).not.toHaveBeenCalled();
    });

    it("Checking common PS dataset deletion with Unverified profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    checkCurrentProfile: blockMocks.mockCheckCurrentProfile.mockReturnValueOnce({
                        name: blockMocks.imperativeProfile.name,
                        status: "unverified",
                    }),
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);
        await DatasetActions.deleteDataset(node, blockMocks.testDatasetTree);
        expect(deleteSpy).toHaveBeenCalledWith(node.resourceUri, { recursive: false });
    });

    it("Checking common PS dataset deletion with not existing local file", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);
        await DatasetActions.deleteDataset(node, blockMocks.testDatasetTree);
        expect(deleteSpy).toHaveBeenCalledWith(node.resourceUri, { recursive: false });
    });

    it("Checking common PS dataset failed deletion attempt due to absence on remote", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        vi.spyOn(vscode.workspace.fs, "delete").mockRejectedValueOnce(Error("not found"));
        await expect(DatasetActions.deleteDataset(node, blockMocks.testDatasetTree)).rejects.toThrow("not found");
        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("Unable to find file " + node.label?.toString());
    });

    it("Checking common PS dataset failed deletion attempt", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        vi.spyOn(vscode.workspace.fs, "delete").mockRejectedValueOnce(Error("Deletion error"));
        await expect(DatasetActions.deleteDataset(node, blockMocks.testDatasetTree)).rejects.toThrow("Deletion error");
        expect(mocked(Gui.errorMessage)).toHaveBeenCalledWith("Deletion error", { items: ["Show log", "Troubleshoot"] });
    });

    it("Checking Favorite PDS dataset deletion", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        parent.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            profile: blockMocks.imperativeProfile,
        });
        node.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete");

        await DatasetActions.deleteDataset(node, blockMocks.testDatasetTree);

        expect(deleteSpy).toHaveBeenCalledWith(node.resourceUri, { recursive: false });
        expect(blockMocks.testDatasetTree.removeFavorite).toHaveBeenCalledWith(node);
    });

    it("Checking Favorite PDS Member deletion", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        parent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        const child = new ZoweDatasetNode({ label: "child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);

        await DatasetActions.deleteDataset(child, blockMocks.testDatasetTree);
        expect(deleteSpy).toHaveBeenCalledWith(child.resourceUri, { recursive: false });
        expect(blockMocks.testDatasetTree.removeFavorite).toHaveBeenCalledWith(child);
    });

    it("Checking Favorite PDS Member deletion does not call removeFavorite when whole PDS favorite has other members", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);

        const parent = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        const child = new ZoweDatasetNode({ label: "MEM1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        child.contextValue = Constants.DS_MEMBER_CONTEXT;
        const sibling = new ZoweDatasetNode({ label: "MEM2", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        sibling.contextValue = Constants.DS_MEMBER_CONTEXT;
        parent.children = [child, sibling];

        const favProfile = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        favProfile.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const favPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfile,
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        favPds.pdsFavoriteState = Definitions.PdsFavoriteState.EntirePds;
        favProfile.children = [favPds];
        blockMocks.testDatasetTree.mFavorites.push(favProfile);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);
        const removeFavoriteSpy = vi.spyOn(blockMocks.testDatasetTree, "removeFavorite");

        await DatasetActions.deleteDataset(child, blockMocks.testDatasetTree);

        expect(deleteSpy).toHaveBeenCalledWith(child.resourceUri, { recursive: false });
        expect(removeFavoriteSpy).not.toHaveBeenCalled();
    });

    it("Checking Favorite PDS Member deletion calls removeFavorite when favorite is not EntirePds", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);

        const parent = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        const child = new ZoweDatasetNode({ label: "MEM1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        child.contextValue = Constants.DS_MEMBER_CONTEXT;
        const sibling = new ZoweDatasetNode({ label: "MEM2", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        sibling.contextValue = Constants.DS_MEMBER_CONTEXT;
        parent.children = [child, sibling];

        const favProfile = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        favProfile.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const favPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfile,
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        favPds.pdsFavoriteState = Definitions.PdsFavoriteState.SpecificMembers;
        favPds.favoritedMemberNames = ["MEM1", "MEM2"];
        favProfile.children = [favPds];
        blockMocks.testDatasetTree.mFavorites.push(favProfile);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);
        const removeFavoriteSpy = vi.spyOn(blockMocks.testDatasetTree, "removeFavorite");

        await DatasetActions.deleteDataset(child, blockMocks.testDatasetTree);

        expect(deleteSpy).toHaveBeenCalledWith(child.resourceUri, { recursive: false });
        expect(removeFavoriteSpy).toHaveBeenCalledWith(child);
    });

    it("Checking Favorite PS dataset deletion", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.DELETE.PARENT",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        parent.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const child = new ZoweDatasetNode({
            label: "HLQ.TEST.DELETE.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        blockMocks.datasetSessionNode.children.push(child);
        blockMocks.testDatasetTree.mFavorites.push(parent);
        // Simulate context value update when PS is added as a favorite
        child.contextValue = Constants.DS_FAV_CONTEXT;
        blockMocks.testDatasetTree.mFavorites[0].children.push(child);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);
        await DatasetActions.deleteDataset(child, blockMocks.testDatasetTree);
        expect(deleteSpy).toHaveBeenCalledWith(child.resourceUri, { recursive: false });
        expect(blockMocks.testDatasetTree.removeFavorite).toHaveBeenCalledWith(child);
    });

    it("Checking incorrect dataset failed deletion attempt", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        parent.contextValue = "junk";
        const child = new ZoweDatasetNode({
            label: "child",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            profile: blockMocks.imperativeProfile,
        });

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Delete" as any);
        const deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockImplementation((() => undefined) as any);
        deleteSpy.mockClear();
        await expect(DatasetActions.deleteDataset(child, blockMocks.testDatasetTree)).rejects.toThrow("Cannot delete, item invalid.");
        expect(deleteSpy).not.toHaveBeenCalled();
    });
});

describe("Dataset Actions Unit Tests - Function showAttributes", () => {
    function createBlockMocks() {
        const session = createISession();
        const sessionWithoutCredentials = createISessionWithoutCredentials();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const zosmfSession = createSessCfgFromArgs(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const mvsApi = createMvsApi(imperativeProfile);
        bindMvsApi(mvsApi);

        return {
            session,
            sessionWithoutCredentials,
            zosmfSession,
            treeView,
            imperativeProfile,
            datasetSessionNode,
            mvsApi,
            profileInstance,
            testDatasetTree,
        };
    }

    afterAll(() => vi.restoreAllMocks());

    it("Checking PS dataset attributes showing", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "AUSER.A1557332.A996850.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce({
            webview: {
                html: "",
            },
        } as any);
        const datasetListSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        datasetListSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [createDatasetAttributes(node.label.toString(), node.contextValue)],
            },
        });

        await DatasetActions.showAttributes(node, blockMocks.testDatasetTree);

        expect(datasetListSpy).toHaveBeenCalledWith(node.label.toString(), { attributes: true });
        expect(mocked(vscode.window.createWebviewPanel)).toHaveBeenCalled();
    });

    it("Checking PS dataset member attributes showing", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "AUSER.A1557332.A996850.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        const nodeMember = new ZoweDatasetNode({ label: "MEMBER1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: node });
        nodeMember.contextValue = Constants.DS_MEMBER_CONTEXT;

        const panelMock = {
            webview: {
                html: "",
            },
        } as any;
        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce(panelMock);
        const allMembersSpy = vi.spyOn(blockMocks.mvsApi, "allMembers");
        allMembersSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [createDSMemberAttributes(nodeMember.label.toString())],
            },
        });

        await DatasetActions.showAttributes(nodeMember, blockMocks.testDatasetTree);

        expect(allMembersSpy).toHaveBeenCalledWith(node.label.toString().toUpperCase(), {
            attributes: true,
            pattern: nodeMember.label.toString().toUpperCase(),
        });
        expect(panelMock.webview.html).toContain("Version");
        expect(panelMock.webview.html).toContain("Current Records");
        expect(panelMock.webview.html).toContain(nodeMember.label.toString());
        expect(mocked(vscode.window.createWebviewPanel)).toHaveBeenCalled();
    });

    it("Checking PS dataset attributes showing with Unverified Profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });
        const node = new ZoweDatasetNode({
            label: "AUSER.A1557332.A996850.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce({
            webview: {
                html: "",
            },
        } as any);
        const datasetListSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        datasetListSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [createDatasetAttributes(node.label.toString(), node.contextValue)],
            },
        });

        await DatasetActions.showAttributes(node, blockMocks.testDatasetTree);

        expect(datasetListSpy).toHaveBeenCalledWith(node.label.toString(), { attributes: true });
        expect(mocked(vscode.window.createWebviewPanel)).toHaveBeenCalled();
    });
    it("Checking PDS dataset attributes showing", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "AUSER.A1557332.A996850.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_PDS_CONTEXT;

        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce({
            webview: {
                html: "",
            },
        } as any);
        const datasetListSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        datasetListSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [createDatasetAttributes(node.label.toString(), node.contextValue)],
            },
        });

        await DatasetActions.showAttributes(node, blockMocks.testDatasetTree);

        expect(datasetListSpy).toHaveBeenCalledWith(node.label.toString(), { attributes: true });
        expect(mocked(vscode.window.createWebviewPanel)).toHaveBeenCalled();
    });
    it("Checking Favorite PS dataset attributes showing", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "AUSER.A1557332.A996850.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT + Constants.FAV_SUFFIX;
        const normalisedLabel = node.label as string;

        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce({
            webview: {
                html: "",
            },
        } as any);
        const datasetListSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        datasetListSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [createDatasetAttributes(normalisedLabel, node.contextValue)],
            },
        });

        await DatasetActions.showAttributes(node, blockMocks.testDatasetTree);

        expect(datasetListSpy).toHaveBeenCalledWith(normalisedLabel, { attributes: true });
        expect(mocked(vscode.window.createWebviewPanel)).toHaveBeenCalled();
    });
    it("Checking Favorite PDS dataset attributes showing", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "AUSER.A1557332.A996850.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        const normalisedLabel = node.label as string;

        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce({
            webview: {
                html: "",
            },
        } as any);
        const datasetListSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        datasetListSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [createDatasetAttributes(normalisedLabel, node.contextValue)],
            },
        });

        await DatasetActions.showAttributes(node, blockMocks.testDatasetTree);

        expect(datasetListSpy).toHaveBeenCalledWith(normalisedLabel, { attributes: true });
        expect(mocked(vscode.window.createWebviewPanel)).toHaveBeenCalled();
    });
    it("Checking that 'used' attribute displays with percent sign for Zowe Explorer section", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "AUSER.A1234567.A891011.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        const panelMock = {
            webview: {
                html: "",
            },
        } as any;
        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce(panelMock);
        const datasetListSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        const attributesWithNumericUsed = {
            ...createDatasetAttributes(node.label.toString(), node.contextValue),
            used: 42, // used space value should get % appended
        };
        datasetListSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [attributesWithNumericUsed],
            },
        });

        await DatasetActions.showAttributes(node, blockMocks.testDatasetTree);

        expect(datasetListSpy).toHaveBeenCalledWith(node.label.toString(), { attributes: true });
        expect(mocked(vscode.window.createWebviewPanel)).toHaveBeenCalled();
        // Verify that the 'used' value is displayed with a percent sign
        expect(panelMock.webview.html).toContain("42%");
    });
    it("Checking failed attempt of dataset attributes showing (empty response)", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "AUSER.A1557332.A996850.TEST1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.createWebviewPanel).mockReturnValueOnce({
            webview: {
                html: "",
            },
        } as any);
        const datasetListSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        datasetListSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [],
            },
        });

        await expect(DatasetActions.showAttributes(node, blockMocks.testDatasetTree)).rejects.toEqual(
            Error("No matching names found for query: AUSER.A1557332.A996850.TEST1")
        );
        expect(mocked(Gui.errorMessage)).toHaveBeenCalledWith("No matching names found for query: AUSER.A1557332.A996850.TEST1", {
            items: ["Show log", "Troubleshoot"],
        });
        expect(mocked(vscode.window.createWebviewPanel)).not.toHaveBeenCalled();
    });
});

describe("Dataset Actions Unit Tests - Function copyDataSets", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const mvsApi = createMvsApi(imperativeProfile);
        const pdsSessionNode = new ZoweDatasetNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: datasetSessionNode,
            session,
            profile: profileInstance,
        });
        pdsSessionNode.contextValue = Constants.DS_PDS_CONTEXT;

        return {
            session,
            treeView,
            imperativeProfile,
            datasetSessionNode,
            mvsApi,
            profileInstance,
            testDatasetTree,
            pdsSessionNode,
        };
    }

    beforeEach(() => (mockClipboardData = null));
    afterAll(() => vi.restoreAllMocks());

    it("Checking copy the info of node to the clipboard", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.pdsSessionNode,
        });
        node.contextValue = Constants.DS_PDS_CONTEXT;
        const nodeList: ZoweDatasetNode[] = [node];
        vi.spyOn(node, "getChildren").mockResolvedValue([node]);
        await DatasetActions.copyDataSets(null, nodeList, null);
        expect(clipboard.readText()).toBe(
            '[{"profileName":"sestest","dataSetName":"HLQ.TEST.NODE","memberName":"HLQ.TEST.NODE","contextValue":"pds"}]'
        );
    });
    it("Checking copy the label of a member to the clipboard via quickkeys", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const parent = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        const child = new ZoweDatasetNode({ label: "child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        const selectedNodes = [child];
        const treeView = createTreeView(selectedNodes);
        blockMocks.testDatasetTree.getTreeView.mockReturnValueOnce(treeView);
        await DatasetActions.copyDataSets(null, null, blockMocks.testDatasetTree);
        expect(clipboard.readText()).toBe('[{"profileName":"sestest","dataSetName":"parent","memberName":"child","contextValue":"member"}]');
    });
    it("Testing warning of multiple datasets with different types to be copied", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const Membernode = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.pdsSessionNode,
        });
        const pdsNode = new ZoweDatasetNode({
            label: "HLQ.TEST.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.pdsSessionNode,
        });
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT;
        Membernode.contextValue = Constants.DS_MEMBER_CONTEXT;
        const nodeList: ZoweDatasetNode[] = [Membernode, pdsNode];
        await DatasetActions.copyDataSets(null, nodeList, null);
    });
});

describe("Dataset Actions Unit Tests - Function pasteDataSet", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const zosmfSession = createSessCfgFromArgs(imperativeProfile);
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const mvsApi = createMvsApi(imperativeProfile);
        if (typeof (mvsApi as any).copyDataSetCrossLpar !== "function") {
            (mvsApi as any).copyDataSetCrossLpar = vi.fn();
        }
        const pdsSessionNode = new ZoweDatasetNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: datasetSessionNode,
            session,
            profile: profileInstance,
        });
        pdsSessionNode.contextValue = Constants.DS_PDS_CONTEXT;
        bindMvsApi(mvsApi);
        ensureProfiles(imperativeProfile);

        return {
            session,
            treeView,
            imperativeProfile,
            zosmfSession,
            datasetSessionNode,
            mvsApi,
            profileInstance,
            testDatasetTree,
            pdsSessionNode,
        };
    }
    function ensureProfiles(baseProfile: imperative.IProfileLoaded, extras: imperative.IProfileLoaded[] = []): void {
        const profilesInstance = Profiles.getInstance();
        if (!profilesInstance) {
            return;
        }
        const combinedProfiles = [baseProfile, ...extras];
        profilesInstance.allProfiles = combinedProfiles;
        const loadNamedProfileFn = profilesInstance.loadNamedProfile;
        if (vi.isMockFunction(loadNamedProfileFn)) {
            loadNamedProfileFn.mockImplementation(function (this: any, profileName: string) {
                const found = this.allProfiles?.find((prof: imperative.IProfileLoaded) => prof.name === profileName);
                return found ?? combinedProfiles[0];
            });
        } else {
            profilesInstance.loadNamedProfile = vi.fn(function (this: any, profileName: string) {
                const found = this.allProfiles?.find((prof: imperative.IProfileLoaded) => prof.name === profileName);
                return found ?? combinedProfiles[0];
            });
        }
    }

    it("Testing copySequentialDatasets() successfully runs within same profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        const testEnc = 5178;
        blockMocks.imperativeProfile.profile.encoding = testEnc;
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("nodeCopyCpy");
            return Promise.resolve("nodeCopyCpy");
        });
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSet");
        copySpy.mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        mocked(vscode.window.withProgress).mockImplementation((prm, fnc) => {
            fnc();
            return Promise.resolve(prm);
        });
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
    });

    it("Testing copySequentialDatasets() calls copyDataSet with replace=true when target does not exist", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        globalMocks.showInputBox.mockResolvedValueOnce("HLQ.TEST.COPY");
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        mocked(vscode.window.withProgress).mockImplementation((prm, fnc) => {
            fnc();
            return Promise.resolve(prm);
        });
        await DatasetActions.copySequentialDatasets(
            [
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ],
            node
        );
        expect(copySpy).toHaveBeenCalledWith("HLQ.TEST.BEFORE.NODE", "HLQ.TEST.COPY", null, true);
    });

    it("Testing copySequentialDatasets() successfully runs on cross profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        const memberProfile = createIProfile();
        memberProfile.name = "sesTest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile, memberProfile]);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        globalMocks.showInputBox.mockResolvedValueOnce("CopyNode");
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("CopyNode");
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSetCrossLpar");
        copySpy.mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.BEFORE.NODE",
                        dsorg: "PS",
                        alcunit: "CYL",
                        primary: 15,
                    },
                ],
            },
        });
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
        dataSetSpy.mockRestore();
    });

    it("Testing copySequentialDatasets() cross profile handles error during copy operation", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("CopyNode");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Mock copyDataSetCrossLpar to throw an error
        const testError = new Error("Copy operation failed");
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSetCrossLpar").mockRejectedValue(testError);
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
        const loggerSpy = vi.spyOn(ZoweLogger, "error");

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();

        // Verify error was logged and shown to user
        expect(copySpy).toHaveBeenCalled();
        expect(loggerSpy).toHaveBeenCalledWith(testError);
        expect(errorMessageSpy).toHaveBeenCalledWith("Copy operation failed");

        loggerSpy.mockRestore();
        errorMessageSpy.mockRestore();
    });

    it("Testing copySequentialDatasets() falls back when cross profile API is unavailable", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("CopyNode");
        blockMocks.mvsApi.copyDataSetCrossLpar = undefined as any;
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.BEFORE.NODE",
                        dsorg: "PS",
                        alcunit: "CYL",
                        primary: 15,
                    },
                ],
            },
        });
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        const readFileSpy = vi.spyOn(DatasetFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        const writeFileSpy = vi.spyOn(DatasetFSProvider.instance, "writeFile").mockResolvedValue();

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
        expect(globalMocks.showInputBox).toHaveBeenCalled();
        expect(dataSetSpy).toHaveBeenCalled();
        expect(readFileSpy).toHaveBeenCalled();
        expect(writeFileSpy).toHaveBeenCalled();
        expect(createDataSetSpy).toHaveBeenCalled();

        dataSetSpy.mockRestore();
        createDataSetSpy.mockRestore();
        readFileSpy.mockRestore();
        writeFileSpy.mockRestore();
    });

    it("Testing copyPartitionedDatasets() successfully runs within same profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        const profile = blockMocks.imperativeProfile;
        const fakeEncoding = 9999;
        profile.profile.encoding = fakeEncoding;
        vi.spyOn(dsNode, "getChildren").mockResolvedValue([parentNode, parentNode]);
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("pdsTest");
            return Promise.resolve("pdsTest");
        });
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSetMember");
        copySpy.mockResolvedValue({
            success: true,
            commandResponse: "myRes",
            apiResponse: {},
        });
        vi.spyOn(blockMocks.mvsApi, "allMembers").mockResolvedValue({
            success: true,
            apiResponse: { items: [{ member: "MEMBER1" }, { member: "MEMBER2" }] },
        } as any);
        mocked(vscode.window.withProgress).mockImplementation((prm, fnc) => {
            fnc();
            return Promise.resolve(prm);
        });
        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockResolvedValue({ success: true } as any);
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        vi.spyOn(DatasetFSProvider.instance, "stat").mockReturnValue({ etag: "123ABC" } as any);
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();
    });

    it("Testing copyPartitionedDatasets() successfully runs for copy pasting an empty PDS within same profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        const profile = blockMocks.imperativeProfile;
        const fakeEncoding = 9999;
        profile.profile.encoding = fakeEncoding;
        vi.spyOn(dsNode, "getChildren").mockResolvedValue([parentNode, parentNode]);
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER1",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "No data sets found",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER2",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("pdsTest");
            return Promise.resolve("pdsTest");
        });
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSetMember");
        copySpy.mockResolvedValue({
            success: true,
            commandResponse: "myRes",
            apiResponse: {},
        });
        vi.spyOn(blockMocks.mvsApi, "allMembers").mockResolvedValue({
            success: true,
            apiResponse: { items: [{ member: "MEMBER1" }, { member: "MEMBER2" }] },
        } as any);
        mocked(vscode.window.withProgress).mockImplementation((prm, fnc) => {
            fnc();
            return Promise.resolve(prm);
        });
        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockResolvedValue({ success: true } as any);
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        vi.spyOn(DatasetFSProvider.instance, "stat").mockReturnValue({ etag: "123ABC" } as any);
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();
        expect(copySpy).toHaveBeenCalledTimes(2);
    });

    it("Testing copyPartitionedDatasets() successfully runs on cross profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSetCrossLpar");
        copySpy.mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.BEFORE.NODE",
                        dsorg: "PO",
                        alcunit: "CYL",
                        primary: 15,
                        dirblk: 5,
                        lrecl: 80,
                        blksize: 27920,
                    },
                ],
            },
        });
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();
        dataSetSpy.mockRestore();
    });

    it("Testing copyDatasetMembers() succesfully runs", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const memberNode = new ZoweDatasetNode({
            label: "memberNode",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.pdsSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = Constants.DS_MEMBER_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    memberName: "TEST",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_MEMBER_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("pdsTest");
            return Promise.resolve("pdsTest");
        });
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSetMember");
        copySpy.mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, memberNode)).resolves.not.toThrow();
    });

    it("shows an error and keeps the clipboard when members are pasted onto a session node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const copiedMembers = JSON.stringify([
            {
                dataSetName: "HLQ.SOURCE.PDS",
                memberName: "TEST",
                profileName: blockMocks.imperativeProfile.name,
                contextValue: Constants.DS_MEMBER_CONTEXT,
            },
        ]);
        clipboard.writeText(copiedMembers);
        // Run the progress callback so a member copy, if it starts, reaches the prompt and the API
        mocked(vscode.window.withProgress).mockImplementation((_options, callback) => {
            const progress = { report: vi.fn() };
            const token = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
            return callback(progress, token);
        });
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValue("TEST");
        const replaceSpy = vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValue("notFound");
        const copySpy = vi
            .spyOn(blockMocks.mvsApi, "copyDataSetMember")
            .mockClear()
            .mockResolvedValue({ success: true, commandResponse: "", apiResponse: {} });
        const refreshSpy = vi.spyOn(blockMocks.testDatasetTree, "refreshElement").mockClear();

        try {
            await DatasetActions.pasteDataSet(blockMocks.testDatasetTree, blockMocks.datasetSessionNode);

            expect(Gui.errorMessage).toHaveBeenCalledWith("This action is only supported for partitioned data sets.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
            expect(copySpy).not.toHaveBeenCalled();
            expect(refreshSpy).not.toHaveBeenCalled();
            expect(await vscode.env.clipboard.readText()).toBe(copiedMembers);
        } finally {
            inputBoxSpy.mockRestore();
            replaceSpy.mockRestore();
        }
    });

    it("Testing copyDatasetMembers() succesfully runs on cross profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sesTest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const memberNode = new ZoweDatasetNode({
            label: "memberNode",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.pdsSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = Constants.DS_MEMBER_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    memberName: "TEST",
                    profileName: "sesTest1",
                    contextValue: Constants.DS_MEMBER_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("pdsTest");
            return Promise.resolve("pdsTest");
        });
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        const copySpyCrossLpar = vi.spyOn(blockMocks.mvsApi, "copyDataSetCrossLpar");
        copySpyCrossLpar.mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, memberNode)).resolves.not.toThrow();
    });

    it("Testing copyDatasetMembers() falls back to FileSystemProvider when copyDataSetCrossLpar API is not available", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sesTest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const memberNode = new ZoweDatasetNode({
            label: "memberNode",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.pdsSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = Constants.DS_MEMBER_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.PDS",
                    memberName: "TEST",
                    profileName: "sesTest1",
                    contextValue: Constants.DS_MEMBER_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("pdsTest");
            return Promise.resolve("pdsTest");
        });
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Simulate API not having copyDataSetCrossLpar method
        blockMocks.mvsApi.copyDataSetCrossLpar = undefined;

        // Mock FileSystemProvider methods
        const readFileSpy = vi.spyOn(DatasetFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        const writeFileSpy = vi.spyOn(DatasetFSProvider.instance, "writeFile").mockResolvedValue();
        const createMemberSpy = vi.spyOn(blockMocks.mvsApi, "createDataSetMember").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, memberNode)).resolves.not.toThrow();

        // Verify fallback was used
        expect(readFileSpy).toHaveBeenCalled();
        expect(writeFileSpy).toHaveBeenCalled();
        expect(createMemberSpy).toHaveBeenCalled();

        readFileSpy.mockRestore();
        writeFileSpy.mockRestore();
        createMemberSpy.mockRestore();
    });

    it("Testing copyPartitionedDatasets() cross profile handles error during copy operation", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER1",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Mock copyDataSetCrossLpar to throw an error
        const testError = new Error("Cross-LPAR copy failed");
        const copySpy = vi.spyOn(blockMocks.mvsApi, "copyDataSetCrossLpar").mockRejectedValue(testError);
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
        const loggerSpy = vi.spyOn(ZoweLogger, "error");

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        // Verify error was logged and shown to user
        expect(copySpy).toHaveBeenCalled();
        expect(loggerSpy).toHaveBeenCalledWith(testError);
        expect(errorMessageSpy).toHaveBeenCalledWith("Cross-LPAR copy failed");

        loggerSpy.mockRestore();
        errorMessageSpy.mockRestore();
    });

    it("Testing copyPartitionedDatasets() fallback handles error when creating dataset from source attributes", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER1",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Simulate API not having copyDataSetCrossLpar method
        blockMocks.mvsApi.copyDataSetCrossLpar = undefined;

        // Mock dataSet API to throw error
        const testError = new Error("Failed to retrieve attributes");
        vi.spyOn(blockMocks.mvsApi, "dataSet").mockRejectedValue(testError);
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        // Verify error message was shown (using localization format string)
        expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringMatching(/Failed to create.*pdsTest/));

        errorMessageSpy.mockRestore();
    });

    it("Testing copyPartitionedDatasets() fallback handles cancellation during member copy", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER1",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER2",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        let callCount = 0;
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                get isCancellationRequested() {
                    // Return true after first member to simulate cancellation
                    return callCount++ > 0;
                },
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Simulate API not having copyDataSetCrossLpar method
        blockMocks.mvsApi.copyDataSetCrossLpar = undefined;

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const readFileSpy = vi.spyOn(DatasetFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        const writeFileSpy = vi.spyOn(DatasetFSProvider.instance, "writeFile").mockResolvedValue();
        const createDirSpy = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockReturnValue(undefined);
        const fetchDatasetSpy = vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.BEFORE.NODE",
                        dsorg: "PO",
                        alcunit: "CYL",
                        primary: 15,
                    },
                ],
            },
        });
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        const createMemberSpy = vi.spyOn(blockMocks.mvsApi, "createDataSetMember").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        const showMessageSpy = vi.spyOn(Gui, "showMessage");

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        // Verify cancellation message was shown
        expect(showMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Operation cancelled"));

        existsSpy.mockRestore();
        readFileSpy.mockRestore();
        writeFileSpy.mockRestore();
        createDirSpy.mockRestore();
        fetchDatasetSpy.mockRestore();
        dataSetSpy.mockRestore();
        createDataSetSpy.mockRestore();
        createMemberSpy.mockRestore();
        showMessageSpy.mockRestore();
    });

    it("Testing copyPartitionedDatasets() fallback handles error during fetchDatasetAtUri", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER1",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Simulate API not having copyDataSetCrossLpar method
        blockMocks.mvsApi.copyDataSetCrossLpar = undefined;

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const readFileSpy = vi.spyOn(DatasetFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        const writeFileSpy = vi.spyOn(DatasetFSProvider.instance, "writeFile").mockResolvedValue();
        const createDirSpy = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockReturnValue(undefined);

        // Mock fetchDatasetAtUri to throw an error
        const testError = new Error("Failed to fetch member");
        const fetchDatasetSpy = vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockRejectedValue(testError);

        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.BEFORE.NODE",
                        dsorg: "PO",
                        alcunit: "CYL",
                        primary: 15,
                    },
                ],
            },
        });
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
        const loggerSpy = vi.spyOn(ZoweLogger, "error");

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        // Verify error was logged and shown to user (using localization format string)
        expect(loggerSpy).toHaveBeenCalledWith(testError);
        expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringMatching(/Failed to copy member.*MEMBER1/));

        existsSpy.mockRestore();
        readFileSpy.mockRestore();
        writeFileSpy.mockRestore();
        createDirSpy.mockRestore();
        fetchDatasetSpy.mockRestore();
        dataSetSpy.mockRestore();
        createDataSetSpy.mockRestore();
        errorMessageSpy.mockRestore();
        loggerSpy.mockRestore();
    });

    it("Testing copyPartitionedDatasets() fallback handles error during member readFile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER1",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Simulate API not having copyDataSetCrossLpar method
        blockMocks.mvsApi.copyDataSetCrossLpar = undefined;

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);

        // Mock readFile to throw an error
        const testError = new Error("Failed to read member");
        const readFileSpy = vi.spyOn(DatasetFSProvider.instance, "readFile").mockRejectedValue(testError);

        const createDirSpy = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockReturnValue(undefined);
        const fetchDatasetSpy = vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);

        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.BEFORE.NODE",
                        dsorg: "PO",
                        alcunit: "CYL",
                        primary: 15,
                    },
                ],
            },
        });
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
        const loggerSpy = vi.spyOn(ZoweLogger, "error");

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        // Verify error was logged and shown to user (using localization format string)
        expect(loggerSpy).toHaveBeenCalledWith(testError);
        expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringMatching(/Failed to copy member.*MEMBER1/));

        existsSpy.mockRestore();
        readFileSpy.mockRestore();
        createDirSpy.mockRestore();
        fetchDatasetSpy.mockRestore();
        dataSetSpy.mockRestore();
        createDataSetSpy.mockRestore();
        errorMessageSpy.mockRestore();
        loggerSpy.mockRestore();
    });

    it("Testing copyPartitionedDatasets() falls back to FileSystemProvider when copyDataSetCrossLpar API is not available", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER1",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    memberName: "MEMBER2",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: false,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");

        // Simulate API not having copyDataSetCrossLpar method
        blockMocks.mvsApi.copyDataSetCrossLpar = undefined;

        // Mock FileSystemProvider methods
        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const readFileSpy = vi.spyOn(DatasetFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        const writeFileSpy = vi.spyOn(DatasetFSProvider.instance, "writeFile").mockResolvedValue();
        const createDirSpy = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockReturnValue(undefined);
        const fetchDatasetSpy = vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);

        // Mock dataSet API to return attributes
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.BEFORE.NODE",
                        dsorg: "PO",
                        alcunit: "CYL",
                        primary: 15,
                        secondary: 1,
                        dirblk: 5,
                        recfm: "FB",
                        blksize: 27920,
                        lrecl: 80,
                    },
                ],
            },
        });

        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });

        const createMemberSpy = vi.spyOn(blockMocks.mvsApi, "createDataSetMember").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {},
        });

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        // Verify fallback was used
        expect(existsSpy).toHaveBeenCalled();
        expect(dataSetSpy).toHaveBeenCalled();
        expect(createDataSetSpy).toHaveBeenCalled();
        expect(createDirSpy).toHaveBeenCalled();
        expect(readFileSpy).toHaveBeenCalled();
        expect(writeFileSpy).toHaveBeenCalled();
        expect(createMemberSpy).toHaveBeenCalled();

        existsSpy.mockRestore();
        readFileSpy.mockRestore();
        writeFileSpy.mockRestore();
        createDirSpy.mockRestore();
        fetchDatasetSpy.mockRestore();
        dataSetSpy.mockRestore();
        createDataSetSpy.mockRestore();
        createMemberSpy.mockRestore();
    });

    it("Testing isCancellationRequested true", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const parentNode = new ZoweDatasetNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        const dsNode = new ZoweDatasetNode({
            label: "dsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode,
            session: blockMocks.zosmfSession,
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = {
                report: vi.fn(),
            };
            const token = {
                isCancellationRequested: true,
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("pdsTest");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        //for sequential copy
        dsNode.contextValue = Constants.DS_DS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        globalMocks.showInputBox.mockResolvedValueOnce("CopyNode");
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();

        //for DataSetMember Copy
        dsNode.contextValue = Constants.DS_MEMBER_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    memberName: "TEST",
                    profileName: "sesTest1",
                    contextValue: Constants.DS_MEMBER_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("pdsTest");
            return Promise.resolve("pdsTest");
        });
        const allmembersspy = vi.spyOn(blockMocks.mvsApi, "allMembers");
        allmembersspy.mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: { items: [{ member: "PDSTEST" }] },
        });
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, dsNode)).resolves.not.toThrow();
    });

    it("Should ask to replace the sequential and partitioned dataset if it already exists", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        blockMocks.profileInstance.allProfiles = [blockMocks.imperativeProfile];
        blockMocks.profileInstance.loadNamedProfile.mockImplementation(function (this: any, profileName: string) {
            return this.allProfiles?.find((prof: imperative.IProfileLoaded) => prof.name === profileName) ?? blockMocks.imperativeProfile;
        });
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });

        const spyListDs = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [{ dsname: "HLQ.TEST.DATASET" }],
            },
        });
        mocked(vscode.window.showInputBox).mockResolvedValue("HLQ.TEST.DATASET");
        const spyAction = vi.fn();
        const errSpy = vi.spyOn(AuthUtils, "errorHandling");

        // SEQUENTIAL
        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");
        node.contextValue = Constants.DS_DS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        vi.spyOn(DatasetActions, "copySequentialDatasets").mockImplementationOnce(async (clipboardContent) => {
            await DatasetActions.copyProcessor(clipboardContent, "ps", spyAction);
        });
        spyAction.mockClear();
        mocked(Gui.showMessage).mockClear();
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
        expect(errSpy).not.toHaveBeenCalled();
        expect(spyAction).toHaveBeenCalled();
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();

        //PARTITIONED
        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");
        node.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        vi.spyOn(DatasetActions, "copyPartitionedDatasets").mockImplementationOnce(async (clipboardContent) => {
            await DatasetActions.copyProcessor(clipboardContent, "po", spyAction);
        });
        spyAction.mockClear();
        mocked(Gui.showMessage).mockClear();
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
        expect(errSpy).not.toHaveBeenCalled();
        expect(spyAction).toHaveBeenCalled();
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();

        spyListDs.mockReset().mockClear();
    });

    it("Testing copyProcessor() handles error from allocateLikeDataSet without crashing (test for extenders that don't support allocateLikeDataSet)", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        blockMocks.profileInstance.allProfiles = [blockMocks.imperativeProfile];
        blockMocks.profileInstance.loadNamedProfile.mockReturnValue(blockMocks.imperativeProfile);

        const clipboardItem = {
            dataSetName: "HLQ.TEST.BEFORE.NODE",
            profileName: blockMocks.imperativeProfile.name,
            contextValue: Constants.DS_DS_CONTEXT,
        };

        mocked(vscode.window.showInputBox).mockResolvedValue("HLQ.TEST.NEW.DS");
        vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: { items: [] },
        });

        const testError = new Error("Allocate like data set is not supported.");
        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockRejectedValue(testError);
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue();

        await DatasetActions.copyProcessor([clipboardItem], "ps", vi.fn());

        expect(errorHandlingSpy).toHaveBeenCalledWith(
            testError,
            expect.objectContaining({
                apiType: ZoweExplorerApiType.Mvs,
                dsName: "HLQ.TEST.BEFORE.NODE",
            })
        );

        errorHandlingSpy.mockRestore();
    });

    it("Testing pasteDataSet() fails and gives error with empty clipboard", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        vscode.env.clipboard.writeText("");
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        const errSpy = vi.spyOn(Gui, "errorMessage");
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
        expect(errSpy).toHaveBeenCalled();
    });

    it("Testing refreshDataset() error handling", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testError = new Error("refreshDataset failed");
        const refreshSpy = vi.spyOn(blockMocks.pdsSessionNode, "getChildren").mockRejectedValueOnce(testError);
        await DatasetActions.refreshDataset(blockMocks.pdsSessionNode, blockMocks.testDatasetTree);
        expect(refreshSpy).toHaveBeenCalled();
        expect(mocked(Gui.errorMessage)).toHaveBeenCalled();
        expect(mocked(Gui.errorMessage).mock.calls[0][0]).toContain(testError.message);
    });

    it("Testing refreshDataset() running successfully", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const refreshSpy = vi.spyOn(blockMocks.pdsSessionNode, "getChildren").mockResolvedValueOnce(blockMocks.pdsMemberNode as any);
        await DatasetActions.refreshDataset(blockMocks.pdsSessionNode, blockMocks.testDatasetTree);
        expect(refreshSpy).toHaveBeenCalled();
    });

    it("If copyDataSetCrossLpar, copyDataSet is not present in mvsapi", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const crossProfile = createIProfile();
        crossProfile.name = "sestest1";
        ensureProfiles(blockMocks.imperativeProfile, [crossProfile]);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        blockMocks.mvsApi.copyDataSetCrossLpar = null as any;
        vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValueOnce("notFound");
        mocked(vscode.window.withProgress).mockImplementation((progLocation, callback) => {
            const progress = { report: vi.fn() };
            const token = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
            return callback(progress, token);
        });
        globalMocks.showInputBox.mockResolvedValueOnce("CopyNode");
        const fallbackSpy = vi.spyOn(DatasetActions as any, "copySequentialDatasetViaFsFallback").mockResolvedValue(undefined);

        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
        expect(globalMocks.showInputBox).toHaveBeenCalled();
        expect(fallbackSpy).toHaveBeenCalled();
        fallbackSpy.mockRestore();

        //if copyDataSet() is not present in mvsapi
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: blockMocks.imperativeProfile.name,
                    contextValue: Constants.DS_DS_CONTEXT,
                },
            ])
        );
        mocked(vscode.window.showInputBox).mockImplementationOnce((options) => {
            options.validateInput("nodeCopyCpy");
            return Promise.resolve("nodeCopyCpy");
        });
        blockMocks.mvsApi.copyDataSet = null as any;
        const errorCopySpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue("Copying data sets is not supported.");
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
        expect(errorCopySpy).toHaveBeenCalled();

        //for partitioned copyDataSetCrossLpar is not present in mvsapi
        node.contextValue = Constants.DS_PDS_CONTEXT;
        clipboard.writeText(
            JSON.stringify([
                {
                    dataSetName: "HLQ.TEST.BEFORE.NODE",
                    profileName: "sestest1",
                    contextValue: Constants.DS_PDS_CONTEXT,
                },
            ])
        );
        await expect(DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node)).resolves.not.toThrow();
    });
});

describe("Dataset Actions Unit Tests - Function hMigrateDataSet", () => {
    function createBlockMocks() {
        const session = createISession();
        const sessionWithoutCredentials = createISessionWithoutCredentials();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const zosmfSession = createSessCfgFromArgs(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const mvsApi = createMvsApi(imperativeProfile);
        const mockCheckCurrentProfile = vi.fn();
        bindMvsApi(mvsApi);

        return {
            session,
            sessionWithoutCredentials,
            zosmfSession,
            treeView,
            imperativeProfile,
            datasetSessionNode,
            mvsApi,
            profileInstance,
            testDatasetTree,
            mockCheckCurrentProfile,
        };
    }

    afterAll(() => vi.restoreAllMocks());

    it("Checking that hMigrateDataSet successfully migrates a data set", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        const migrateSpy = vi.spyOn(blockMocks.mvsApi, "hMigrateDataSet");
        migrateSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [],
            },
        });

        await DatasetActions.hMigrateDataSet(blockMocks.testDatasetTree, node);

        expect(migrateSpy).toHaveBeenCalledWith("HLQ.TEST.TO.NODE");
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();
    });

    it("Checking that hMigrateDataSet synchronizes equivalent and favorite nodes", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        node.resourceUri = vscode.Uri.file("/sestest/HLQ.TEST.TO.NODE");

        const migrateSpy = vi.spyOn(blockMocks.mvsApi, "hMigrateDataSet");
        migrateSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [],
            },
        });

        const equivNode = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        equivNode.resourceUri = vscode.Uri.file("/sestest/HLQ.TEST.TO.NODE-equiv");
        vi.spyOn(equivNode, "getParent").mockReturnValue({} as any);

        vi.spyOn(node, "datasetMigrated").mockImplementation(() => {});
        vi.spyOn(equivNode, "datasetMigrated").mockImplementation(() => {});

        vi.spyOn(blockMocks.testDatasetTree, "findEquivalentNode").mockReturnValue(equivNode);
        vi.spyOn(SharedContext, "isFavoriteDescendant").mockReturnValue(true);
        const invalidateCacheSpy = vi.spyOn(DatasetFSProvider.instance, "invalidateCache").mockImplementation(() => {});
        const updateFavoritesSpy = vi.spyOn(blockMocks.testDatasetTree, "updateFavorites").mockImplementation(() => {});

        const nodeUri = node.resourceUri;
        const equivUri = equivNode.resourceUri;

        await DatasetActions.hMigrateDataSet(blockMocks.testDatasetTree, node);

        expect(invalidateCacheSpy).toHaveBeenCalledWith(nodeUri);
        expect(invalidateCacheSpy).toHaveBeenCalledWith(equivUri);
        expect(updateFavoritesSpy).toHaveBeenCalled();
    });

    it("Checking that hMigrateDataSet throws an error if the user is invalid", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        blockMocks.profileInstance.validProfile = Validation.ValidationType.INVALID;
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        await DatasetActions.hMigrateDataSet(blockMocks.testDatasetTree, node);

        expect(mocked(Gui.errorMessage)).toHaveBeenCalled();
    });
    it("Checking PS dataset migrate for Unverified Profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    checkCurrentProfile: blockMocks.mockCheckCurrentProfile.mockReturnValueOnce({
                        name: blockMocks.imperativeProfile.name,
                        status: "unverified",
                    }),
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        const migrateSpy = vi.spyOn(blockMocks.mvsApi, "hMigrateDataSet");
        migrateSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [],
            },
        });

        await DatasetActions.hMigrateDataSet(blockMocks.testDatasetTree, node);

        expect(migrateSpy).toHaveBeenCalledWith("HLQ.TEST.TO.NODE");
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();
    });
});

describe("Dataset Actions Unit Tests - Function hRecallDataSet", () => {
    function createBlockMocks() {
        const session = createISession();
        const sessionWithoutCredentials = createISessionWithoutCredentials();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const zosmfSession = createSessCfgFromArgs(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const mvsApi = createMvsApi(imperativeProfile);
        const mockCheckCurrentProfile = vi.fn();
        bindMvsApi(mvsApi);

        return {
            session,
            sessionWithoutCredentials,
            zosmfSession,
            treeView,
            imperativeProfile,
            datasetSessionNode,
            mvsApi,
            profileInstance,
            testDatasetTree,
            mockCheckCurrentProfile,
        };
    }

    afterAll(() => vi.restoreAllMocks());

    it("Checking PS dataset recall", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        const recallSpy = vi.spyOn(blockMocks.mvsApi, "hRecallDataSet");
        recallSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [],
            },
        });

        await DatasetActions.hRecallDataSet(blockMocks.testDatasetTree, node);

        expect(recallSpy).toHaveBeenCalledWith("HLQ.TEST.TO.NODE");
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();
    });

    it("Checking that hRecallDataSet synchronizes equivalent and favorite nodes", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        node.resourceUri = vscode.Uri.file("/sestest/HLQ.TEST.TO.NODE");

        const recallSpy = vi.spyOn(blockMocks.mvsApi, "hRecallDataSet");
        recallSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [],
            },
        });

        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet");
        dataSetSpy.mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    {
                        dsname: "HLQ.TEST.TO.NODE",
                        dsorg: "PO",
                    },
                ],
            },
        });

        const equivNode = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        equivNode.resourceUri = vscode.Uri.file("/sestest/HLQ.TEST.TO.NODE");
        vi.spyOn(equivNode, "getParent").mockReturnValue({} as any);

        vi.spyOn(node, "datasetRecalled").mockImplementation(async () => {
            node.resourceUri = vscode.Uri.parse("zowe-ds:/sestest/HLQ.TEST.TO.NODE");
        });
        vi.spyOn(equivNode, "datasetRecalled").mockImplementation(async () => {
            equivNode.resourceUri = vscode.Uri.parse("zowe-ds:/sestest/HLQ.TEST.TO.NODE-equiv");
        });

        vi.spyOn(blockMocks.testDatasetTree, "findEquivalentNode").mockReturnValue(equivNode);
        vi.spyOn(SharedContext, "isFavoriteDescendant").mockReturnValue(true);
        const invalidateCacheSpy = vi.spyOn(DatasetFSProvider.instance, "invalidateCache").mockImplementation(() => {});
        const updateFavoritesSpy = vi.spyOn(blockMocks.testDatasetTree, "updateFavorites").mockImplementation(() => {});

        await DatasetActions.hRecallDataSet(blockMocks.testDatasetTree, node);

        expect(invalidateCacheSpy).toHaveBeenCalledWith(node.resourceUri);
        expect(invalidateCacheSpy).toHaveBeenCalledWith(equivNode.resourceUri);
        expect(updateFavoritesSpy).toHaveBeenCalled();
    });

    it("Checking PS dataset recall for Unverified profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    checkCurrentProfile: blockMocks.mockCheckCurrentProfile.mockReturnValueOnce({
                        name: blockMocks.imperativeProfile.name,
                        status: "unverified",
                    }),
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        const recallSpy = vi.spyOn(blockMocks.mvsApi, "hRecallDataSet");
        recallSpy.mockResolvedValueOnce({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [],
            },
        });

        await DatasetActions.hRecallDataSet(blockMocks.testDatasetTree, node);

        expect(recallSpy).toHaveBeenCalledWith("HLQ.TEST.TO.NODE");
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();
    });
});
describe("Dataset Actions Unit Tests - Function showFileErrorDetails", () => {
    function createBlockMocks() {
        const session = createISession();
        const sessionWithoutCredentials = createISessionWithoutCredentials();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const zosmfSession = createSessCfgFromArgs(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const mvsApi = createMvsApi(imperativeProfile);
        const mockCheckCurrentProfile = vi.fn();
        bindMvsApi(mvsApi);

        return {
            session,
            sessionWithoutCredentials,
            zosmfSession,
            treeView,
            imperativeProfile,
            datasetSessionNode,
            mvsApi,
            profileInstance,
            testDatasetTree,
            mockCheckCurrentProfile,
        };
    }

    afterAll(() => vi.restoreAllMocks());

    it("Checking PS dataset with fileError as contextValue", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const testError = new imperative.ImperativeError({ msg: "test" });
        const testErrorString = JSON.stringify(testError, null, 2);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_FILE_ERROR_CONTEXT,
        });

        const spyRecall = vi.spyOn(blockMocks.mvsApi, "hRecallDataSet");
        const spyLogError = mocked(ZoweLogger.error);

        // succeeded at recalling the dataset
        spyRecall.mockResolvedValueOnce({ success: true } as any);
        await DatasetActions.showFileErrorDetails(node);
        expect(spyRecall).toHaveBeenCalledWith("HLQ.TEST.TO.NODE");
        expect(mocked(Gui.errorMessage)).toHaveBeenCalled();
        spyRecall.mockReset();

        // failed recalling the dataset
        spyRecall.mockRejectedValueOnce(testError);
        await DatasetActions.showFileErrorDetails(node);
        expect(spyRecall).toHaveBeenCalledWith("HLQ.TEST.TO.NODE");
        expect(mocked(Gui.errorMessage)).toHaveBeenCalledWith(testError.message);
        expect(spyLogError).toHaveBeenCalledWith(testErrorString);
        spyRecall.mockReset();
        spyLogError.mockReset();

        // error details was already cached (this should always be the expected path)
        node.errorDetails = testError;
        await DatasetActions.showFileErrorDetails(node);
        expect(spyRecall).not.toHaveBeenCalled();
        expect(mocked(Gui.errorMessage)).toHaveBeenCalledWith(testError.message);
        expect(spyLogError).toHaveBeenCalledWith(testErrorString);
        spyRecall.mockReset();
        spyLogError.mockReset();

        // Invalid profile provided
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    checkCurrentProfile: vi.fn(),
                    validProfile: Validation.ValidationType.INVALID,
                };
            }),
        });
        await DatasetActions.showFileErrorDetails(node);
        expect(mocked(Gui.errorMessage)).toHaveBeenCalled();
        expect(spyRecall).not.toHaveBeenCalled();
        expect(spyLogError).not.toHaveBeenCalled();
    });
});

describe("Dataset Actions Unit Tests - Function createFile", () => {
    function createBlockMocks() {
        const session = createISession();
        const sessionWithoutCredentials = createISessionWithoutCredentials();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const zosmfSession = createSessCfgFromArgs(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const mvsApi = createMvsApi(imperativeProfile);
        const mockCheckCurrentProfile = vi.fn();
        bindMvsApi(mvsApi);
        mocked(treeView.reveal).mockReturnValue(new Promise((resolve) => resolve(null)));

        return {
            session,
            sessionWithoutCredentials,
            zosmfSession,
            treeView,
            imperativeProfile,
            datasetSessionNode,
            mvsApi,
            profileInstance,
            testDatasetTree,
            mockCheckCurrentProfile,
        };
    }
    it("Checking of proper configuration being picked up for different DS types", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValue("test");
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const getChildrenSpy = vi.spyOn(blockMocks.datasetSessionNode, "getChildren");
        getChildrenSpy.mockResolvedValue([]);

        mocked(vscode.window.showQuickPick).mockResolvedValue("Allocate Data Set" as any);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Binary" as any);
        await DatasetActions.createFile(blockMocks.datasetSessionNode, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_BINARY);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: C" as any);
        await DatasetActions.createFile(blockMocks.datasetSessionNode, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_C);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Classic" as any);
        await DatasetActions.createFile(blockMocks.datasetSessionNode, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_CLASSIC);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Default" as any);
        await DatasetActions.createFile(blockMocks.datasetSessionNode, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PDS);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);
        await DatasetActions.createFile(blockMocks.datasetSessionNode, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PS);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Extended" as any);
        await DatasetActions.createFile(blockMocks.datasetSessionNode, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_EXTENDED);

        expect(createDataSetSpy).toHaveBeenCalledTimes(6);
    });
    it("Checking of proper configuration being picked up for different DS types with credentials prompt", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.profileInstance.promptCredentials.mockReturnValue(["fake", "fake", "fake"]);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValue("test");
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session: blockMocks.sessionWithoutCredentials,
        });
        node.setProfileToChoice(blockMocks.imperativeProfile);
        node.contextValue = Constants.DS_SESSION_CONTEXT;
        const getChildrenSpy = vi.spyOn(node, "getChildren");
        getChildrenSpy.mockResolvedValue([]);

        mocked(vscode.window.showQuickPick).mockResolvedValue("Allocate Data Set" as any);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Binary" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_BINARY);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: C" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_C);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Classic" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_CLASSIC);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Default" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PDS);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PS);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Extended" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_EXTENDED);

        expect(createDataSetSpy).toHaveBeenCalledTimes(6);
    });
    it("Checking of proper configuration being picked up for different DS types with credentials prompt for favorite", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.profileInstance.promptCredentials.mockReturnValue(["fake", "fake", "fake"]);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValue("test");
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session: blockMocks.sessionWithoutCredentials,
        });
        node.contextValue = Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX;
        const getChildrenSpy = vi.spyOn(node, "getChildren");
        getChildrenSpy.mockResolvedValue([]);

        mocked(vscode.window.showQuickPick).mockResolvedValue("Allocate Data Set" as any);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Binary" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_BINARY);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: C" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_C);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Classic" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_CLASSIC);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Default" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PDS);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PS);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Partitioned Data Set: Extended" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_EXTENDED);

        expect(createDataSetSpy).toHaveBeenCalledTimes(6);
        createDataSetSpy.mockClear();
    });
    it("Checking PS dataset creation", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("test");
            return Promise.resolve("test");
        });
        mocked(vscode.window.showQuickPick).mockResolvedValue("Allocate Data Set" as any);
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PS);
        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, "TEST", {
            alcunit: "CYL",
            blksize: 6160,
            dsorg: "PS",
            lrecl: 80,
            primary: 1,
            recfm: "FB",
            responseTimeout: undefined,
        });
    });
    it("Checking PS dataset errored creation with Unverified profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    checkCurrentProfile: blockMocks.mockCheckCurrentProfile.mockReturnValueOnce({
                        name: blockMocks.imperativeProfile.name,
                        status: "unverified",
                    }),
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });

        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValue("test");
        mocked(vscode.window.showQuickPick).mockResolvedValue("Allocate Data Set" as any);
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        createDataSetSpy.mockRejectedValueOnce(Error("Generic Error"));
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);
        try {
            await DatasetActions.createFile(node, blockMocks.testDatasetTree);
        } catch (err) {
            // do nothing
        }

        expect(mocked(Gui.errorMessage)).toHaveBeenCalledWith("Generic Error", { items: ["Show log", "Troubleshoot"] });
        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenLastCalledWith(Constants.SETTINGS_DS_DEFAULT_PS);
        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, "TEST", {
            alcunit: "CYL",
            blksize: 6160,
            dsorg: "PS",
            lrecl: 80,
            primary: 1,
            recfm: "FB",
            responseTimeout: undefined,
        });
    });
    it("Checking dataset attempt of creation with empty type", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValue("test");
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(undefined);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("Operation cancelled");
        expect(createDataSetSpy).not.toHaveBeenCalled();
    });
    it("Tests that user can edit the node label", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        blockMocks.testDatasetTree.createFilterString.mockReturnValue("NODE1,NODE.*");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([null]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        // 1st step: User names DS
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("test");

        // 2nd step: User selects DS type
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);

        // 3rd step: User selects Edit attributes
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Edit Attributes" as any);

        // 4th step: User tries to edit Node Label
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        const selectedItem: vscode.QuickPickItem = { label: "Data Set Name" };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(selectedItem);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("TEST.EDIT");

        // Then they try to allocate
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce({ label: "Allocate Data Set" });

        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, "TEST.EDIT", {
            alcunit: "CYL",
            blksize: 6160,
            dsorg: "PS",
            lrecl: 80,
            primary: 1,
            recfm: "FB",
        });
    });

    it("Tests that user can edit the attributes and save as new template", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        blockMocks.testDatasetTree.createFilterString.mockReturnValue("NODE1,NODE.*");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([null]);

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        // 1st step: User names DS
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("test");

        // 2nd step: User selects DS type
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);

        // 3rd step: User selects Edit attributes
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Edit Attributes" as any);

        // 4th step: User tries to edit Record Length
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        const selectedItem: vscode.QuickPickItem = { label: "Allocation Unit" };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(selectedItem);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("TRK");

        // Then they try to allocate
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce({ label: "Allocate Data Set" });

        const templateSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce("Save");
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("TestTemplate");
        const addTempSpy = vi.spyOn(blockMocks.testDatasetTree, "addDsTemplate");
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, "TEST", {
            alcunit: "TRK",
            blksize: 6160,
            dsorg: "PS",
            lrecl: 80,
            primary: 1,
            recfm: "FB",
        });
        expect(templateSpy).toHaveBeenCalled();
        expect(addTempSpy).toHaveBeenCalled();
        templateSpy.mockClear();
        addTempSpy.mockClear();
    });
    it("Tests that user can edit the attributes and don't save as new template", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        blockMocks.testDatasetTree.createFilterString.mockReturnValue("NODE1,NODE.*");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([null]);

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        // 1st step: User names DS
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("test");

        // 2nd step: User selects DS type
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);

        // 3rd step: User selects Edit attributes
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Edit Attributes" as any);

        // 4th step: User tries to edit Record Length
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        const selectedItem: vscode.QuickPickItem = { label: "Allocation Unit" };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(selectedItem);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("TRK");

        // Then they try to allocate
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce({ label: "Allocate Data Set" });

        const templateSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(undefined);
        const addTempSpy = vi.spyOn(blockMocks.testDatasetTree, "addDsTemplate");
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, "TEST", {
            alcunit: "TRK",
            blksize: 6160,
            dsorg: "PS",
            lrecl: 80,
            primary: 1,
            recfm: "FB",
        });
        expect(templateSpy).toHaveBeenCalled();
        expect(addTempSpy).toHaveBeenCalledTimes(0);
        templateSpy.mockClear();
        addTempSpy.mockClear();
    });
    it("Tests that pressing Escape when editing an attribute preserves the original value", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        blockMocks.testDatasetTree.createFilterString.mockReturnValue("NODE1,NODE.*");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([null]);

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const createDataSetMock = vi.spyOn(blockMocks.mvsApi, "createDataSet").mockImplementation((() => undefined) as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        // User names DS
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("HLQ.TEST.TO.NODE");

        // User selects DS type
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);

        // User selects Edit attributes
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Edit Attributes" as any);

        // Try to edit Record Length, but simulate user pressing Escape to cancel
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        const selectedItem: vscode.QuickPickItem = { label: "Record Length" };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(selectedItem);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce(undefined);

        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce({ label: "Allocate Data Set" });

        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        // Record format value should stay as 80 (default) since user cancelled the input
        expect(createDataSetMock).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, "TEST", {
            alcunit: "TRK",
            blksize: 6160,
            dsorg: "PS",
            lrecl: 80,
            primary: 1,
            recfm: "FB",
        });
    });
    it("Checking dataset creation of saved template", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        blockMocks.testDatasetTree.getDsTemplates.mockReturnValue([
            {
                TEMPTST: {
                    alcunit: "CYL",
                    blksize: 6160,
                    dsorg: "PO",
                    lrecl: 80,
                    primary: 1,
                    recfm: "FB",
                },
            },
        ]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("test");
            return Promise.resolve("test");
        });
        mocked(vscode.window.showQuickPick).mockResolvedValue("Allocate Data Set" as any);
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("TEMPTST" as any);
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_PARTITIONED, "TEST", {
            alcunit: "CYL",
            blksize: 6160,
            dsorg: "PO",
            lrecl: 80,
            primary: 1,
            recfm: "FB",
            responseTimeout: undefined,
        });
    });
    it("Checking correct opCancelled message with no dsName returned", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue(undefined);
        const createDataSetSpy = vi.spyOn(Gui, "showMessage");
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith("Operation cancelled");
    });
    it("Checking opCancelled message shown when no ds type chosen", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("test");
            return Promise.resolve("test");
        });
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(undefined);
        const createDataSetSpy = vi.spyOn(Gui, "showMessage");
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith("Operation cancelled");
    });
    it("Checking opCancelled message shown when user escapes allocate or edit attributes options", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("test");
            return Promise.resolve("test");
        });
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(undefined);
        const createDataSetSpy = vi.spyOn(Gui, "showMessage");
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith("Operation cancelled");
    });
    it("Checking opCancelled message shown when user escapes during edit attributes", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        blockMocks.testDatasetTree.createFilterString.mockReturnValue("test");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([]);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("test");
            return Promise.resolve("test");
        });
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Edit Attributes" as any);
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        const selectedItem: vscode.QuickPickItem = undefined as any;
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(selectedItem);
        const createDataSetSpy = vi.spyOn(Gui, "showMessage");
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(createDataSetSpy).toHaveBeenCalledWith("Operation cancelled");
    });
    it("Checking opCancelled message shown when no template name supplied", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        blockMocks.testDatasetTree.createFilterString.mockReturnValue("NODE1,NODE.*");
        blockMocks.testDatasetTree.getSearchHistory.mockReturnValue([null]);

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const createDataSetSpy = vi.spyOn(blockMocks.mvsApi, "createDataSet");
        createDataSetSpy.mockReset().mockResolvedValue({ success: true } as any);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.TO.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        node.contextValue = Constants.DS_DS_CONTEXT;

        // 1st step: User names DS
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("test");

        // 2nd step: User selects DS type
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Sequential Data Set" as any);

        // 3rd step: User selects Edit attributes
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce("Edit Attributes" as any);

        // 4th step: User tries to edit Record Length
        const quickPickContent = createQuickPickContent("", [], "");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        const selectedItem: vscode.QuickPickItem = { label: "Allocation Unit" };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(selectedItem);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("TRK");

        // Then they try to allocate
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(quickPickContent);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce({ label: "Allocate Data Set" });

        const templateSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce("Save");
        mocked(vscode.window.showInputBox).mockResolvedValueOnce(undefined);
        const opCancelledSpy = vi.spyOn(Gui, "showMessage");
        const addTempSpy = vi.spyOn(blockMocks.testDatasetTree, "addDsTemplate");
        await DatasetActions.createFile(node, blockMocks.testDatasetTree);

        expect(templateSpy).toHaveBeenCalled();
        expect(addTempSpy).toHaveBeenCalledTimes(0);
        expect(opCancelledSpy).toHaveBeenCalledWith("Operation cancelled");
        templateSpy.mockClear();
        addTempSpy.mockClear();
    });
});

describe("Dataset Actions Unit Tests - Function allocateLike", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);
        const testNode = new ZoweDatasetNode({
            label: "nodePDS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: datasetSessionNode,
        });
        const testSDSNode = new ZoweDatasetNode({
            label: "nodeSDS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: datasetSessionNode,
        });
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const mvsApi = createMvsApi(imperativeProfile);
        const quickPickItem = new FilterDescriptor(datasetSessionNode.label.toString());
        const quickPickContent = createQuickPickContent("", [quickPickItem], "");

        bindMvsApi(mvsApi);
        testNode.contextValue = Constants.DS_PDS_CONTEXT;
        testSDSNode.contextValue = Constants.DS_DS_CONTEXT;

        mocked(vscode.window.createQuickPick).mockReturnValue(quickPickContent);
        mocked(Profiles.getInstance).mockReturnValue(profileInstance);
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("test");
            return Promise.resolve("test");
        });
        vi.spyOn(datasetSessionNode, "getChildren").mockResolvedValue([testNode, testSDSNode]);
        testDatasetTree.createFilterString.mockReturnValue("test");
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue(quickPickItem);

        return {
            session,
            treeView,
            testNode,
            quickPickContent,
            testSDSNode,
            quickPickItem,
            profileInstance,
            imperativeProfile,
            datasetSessionNode,
            mvsApi,
            testDatasetTree,
        };
    }

    it("Tests that allocateLike works if called from the command palette", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling");
        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockResolvedValue({ success: true } as any);

        await DatasetActions.allocateLike(blockMocks.testDatasetTree);

        expect(errorHandlingSpy).toHaveBeenCalledTimes(0);
        expect(blockMocks.quickPickContent.show).toHaveBeenCalledTimes(1);
    });
    it("Tests that allocateLike works if called from the context menu", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling");
        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockResolvedValue({ success: true } as any);

        await DatasetActions.allocateLike(blockMocks.testDatasetTree, blockMocks.testNode);

        expect(errorHandlingSpy).toHaveBeenCalledTimes(0);
        expect(blockMocks.quickPickContent.show).toHaveBeenCalledTimes(0);
    });
    it("Tests that the dataset filter string is updated on the session, to include the new node's name", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        await DatasetActions.allocateLike(blockMocks.testDatasetTree, blockMocks.testNode);

        expect(blockMocks.datasetSessionNode.pattern).toEqual("TEST");
    });
    it("Tests that allocateLike sets dirty before refresh and does not call refreshElement", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockResolvedValue({ success: true } as any);
        const callOrder: string[] = [];
        vi.spyOn(blockMocks.datasetSessionNode, "getChildren").mockImplementation(async () => {
            callOrder.push("getChildren");
            return [blockMocks.testNode, blockMocks.testSDSNode];
        });
        blockMocks.testDatasetTree.refresh.mockImplementation(() => {
            callOrder.push("refresh");
            // dirty must already be set when refresh fires
            expect(blockMocks.datasetSessionNode.dirty).toBe(true);
        });

        await DatasetActions.allocateLike(blockMocks.testDatasetTree, blockMocks.testNode);

        expect(callOrder[0]).toBe("refresh");
        expect(blockMocks.testDatasetTree.refreshElement).not.toHaveBeenCalled();
        expect(blockMocks.datasetSessionNode.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Expanded);
    });
    it("Tests that allocateLike fails if no profile is selected", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(null);

        await DatasetActions.allocateLike(blockMocks.testDatasetTree);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("You must select a profile.");
    });
    it("Tests that allocateLike fails if no new dataset name is provided", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.showInputBox).mockResolvedValueOnce(null);

        await DatasetActions.allocateLike(blockMocks.testDatasetTree, blockMocks.testNode);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("You must enter a new data set name.");
    });
    it("Tests that allocateLike fails if error is thrown", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling");
        const errorMessage = new Error("Test error");
        vi.spyOn(blockMocks.mvsApi, "allocateLikeDataSet").mockRejectedValue(errorMessage);

        try {
            await DatasetActions.allocateLike(blockMocks.testDatasetTree);
        } catch (err) {
            // do nothing
        }

        expect(errorHandlingSpy).toHaveBeenCalledTimes(1);
        expect(errorHandlingSpy).toHaveBeenCalledWith(
            errorMessage,
            expect.objectContaining({ apiType: ZoweExplorerApiType.Mvs, scenario: "Unable to create data set." })
        );
    });
});

describe("Dataset Actions Unit Tests - Function confirmJobSubmission", () => {
    function createBlockMocks(): void {
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.validateInput("test");
            return Promise.resolve("test");
        });
    }
    it("Should use use local JCL doc name for confirmJobSubmission", async () => {
        createGlobalMocks();
        createBlockMocks();
        vi.spyOn(vscode.workspace, "getConfiguration").mockImplementation(
            () =>
                ({
                    get: () => Constants.JOB_SUBMIT_DIALOG_OPTS[1],
                }) as any
        );
        vi.spyOn(Gui, "warningMessage").mockResolvedValue({
            title: "Submit",
        });
        await expect(DatasetActions.confirmJobSubmission("Profile\\test.jcl", true)).resolves.toEqual(true);
    });
});

describe("Dataset Actions Unit Tests - Function getDsTypePropertiesFromWorkspaceConfig", () => {
    it("Should use use local JCL doc name for confirmJobSubmission", () => {
        createGlobalMocks();
        const options = createWorkspaceConfiguration();
        // const opt = DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options);
        vi.spyOn(options, "get").mockImplementation((attr: string) => {
            const pdse = {
                dsntype: "LIBRARY",
                dsorg: "PO",
                alcunit: "CYL",
                primary: 10,
                secondary: 3,
                dirblk: 25,
                recfm: "FB",
                blksize: 27920,
                lrecl: 80,
            };
            return pdse[attr];
        });
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).dsntype).toBe("LIBRARY");
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).dsorg).toBe("PO");
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).alcunit).toBe("CYL");
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).primary).toBe(10);
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).secondary).toBe(3);
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).dirblk).toBe(25);
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).recfm).toBe("FB");
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).blksize).toBe(27920);
        expect(DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options).lrecl).toBe(80);
    });
});

describe("Dataset Actions Unit Tests - function copyName", () => {
    const datasetSessionNode = createDatasetSessionNode(createISession(), createIProfile());
    it("copies the correct path for a PDS", async () => {
        const pds = new ZoweDatasetNode({
            label: "A.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_PDS_CONTEXT,
            parentNode: datasetSessionNode,
        });
        await DatasetActions.copyName(pds);
        expect(mocked(vscode.env.clipboard.writeText)).toHaveBeenCalledWith("A.PDS");
    });

    it("copies the correct path for a PDS member", async () => {
        const pds = new ZoweDatasetNode({
            label: "A.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.DS_PDS_CONTEXT,
            parentNode: datasetSessionNode,
        });
        const pdsMember = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
            parentNode: pds,
        });
        await DatasetActions.copyName(pdsMember);
        expect(mocked(vscode.env.clipboard.writeText)).toHaveBeenCalledWith("A.PDS(MEM1)");
    });

    it("copies the correct path for a DS", async () => {
        const ds = new ZoweDatasetNode({
            label: "A.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_DS_CONTEXT,
            parentNode: datasetSessionNode,
        });
        await DatasetActions.copyName(ds);
        expect(mocked(vscode.env.clipboard.writeText)).toHaveBeenCalledWith("A.DS");
    });

    it("copies the correct path for a migrated DS", async () => {
        const ds = new ZoweDatasetNode({
            label: "A.DS.MIGRAT",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_MIGRATED_FILE_CONTEXT,
            parentNode: datasetSessionNode,
        });
        await DatasetActions.copyName(ds);
        expect(mocked(vscode.env.clipboard.writeText)).toHaveBeenCalledWith("A.DS.MIGRAT");
    });
    it("copies the correct path for a VSAM data set", async () => {
        const vsam = new ZoweDatasetNode({
            label: "A.VSAM",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.VSAM_CONTEXT,
            parentNode: datasetSessionNode,
        });
        await DatasetActions.copyName(vsam);
        expect(mocked(vscode.env.clipboard.writeText)).toHaveBeenCalledWith("A.VSAM");
    });
});

describe("Dataset Actions Unit Tests - Function zoom", () => {
    function createBlockMocks() {
        const session = createISessionWithoutCredentials();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, createTreeView());
        const mvsApi = createMvsApi(imperativeProfile);
        bindMvsApi(mvsApi);

        // Simulate a text editor with a selection
        const selection = { start: 0, end: 10, isEmpty: false };
        const document = {
            getText: vi.fn(),
            uri: vscode.Uri.parse("file:///fake/file"),
        };
        const editor = {
            document,
            selection,
            viewColumn: 1,
        };

        return {
            session,
            imperativeProfile,
            datasetSessionNode,
            profileInstance,
            testDatasetTree,
            mvsApi,
            document,
            editor,
        };
    }

    function setupMocksForZoom(
        blockMocks: {
            session?: imperative.Session;
            imperativeProfile?: imperative.IProfileLoaded;
            datasetSessionNode?: ZoweDatasetNode;
            profileInstance?: any;
            testDatasetTree?: any;
            mvsApi?: MainframeInteraction.IMvs;
            document: any;
            editor: any;
        },
        selectionText: string,
        datasetName: string,
        memberName: string,
        isValidDataSet: boolean,
        isValidMember: boolean,
        profileNames?: string[]
    ) {
        blockMocks.document.getText.mockReturnValue(selectionText);
        Object.defineProperty(vscode.window, "activeTextEditor", { value: blockMocks.editor, configurable: true });
        vi.spyOn(DatasetUtils, "extractDataSetAndMember").mockReturnValue({ dataSetName: datasetName, memberName: memberName });
        vi.spyOn(DatasetUtils, "validateDataSetName").mockReturnValue(isValidDataSet);
        vi.spyOn(DatasetUtils, "validateMemberName").mockReturnValue(isValidMember);

        if (profileNames !== undefined) {
            Object.defineProperty(ProfileManagement, "getRegisteredProfileNameList", {
                value: vi.fn().mockReturnValue(profileNames),
                configurable: true,
            });
        }
    }

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("should show a warning if no active editor", async () => {
        createGlobalMocks();
        Object.defineProperty(vscode.window, "activeTextEditor", { value: undefined, configurable: true });
        const warningSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.zoom();

        expect(warningSpy).toHaveBeenCalledWith("No active editor open. Please open a file and select text to open a data set.");
    });

    it("should show a warning if no selection is made", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        blockMocks.document.getText.mockReturnValue("");
        Object.defineProperty(vscode.window, "activeTextEditor", { value: blockMocks.editor, configurable: true });
        const errorSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.zoom();

        expect(errorSpy).toHaveBeenCalledWith("No selection to open.");
    });

    it("should show a warning if selection is not a valid dataset name", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "INVALID@DATASET", "INVALID@DATASET", "", false, true);
        const errorSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.zoom();

        expect(errorSpy).toHaveBeenCalledWith("Selection is not a valid data set name.");
    });

    it("should show a warning if selection is not a valid member name", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET(INVALID@MEM)", "MY.DATASET", "INVALID@MEM", true, false);
        const errorSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.zoom();

        expect(errorSpy).toHaveBeenCalledWith("Selection is not a valid data set member name.");
    });

    it("should show a message if no profiles are available", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET", "MY.DATASET", "", true, true, []);
        const showMsgSpy = vi.spyOn(Gui, "showMessage");

        await DatasetActions.zoom();

        expect(showMsgSpy).toHaveBeenCalledWith("No profiles available");
    });

    it("should cancel if user does not select a profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET", "MY.DATASET", "", true, true, ["prof1", "prof2"]);
        vi.spyOn(Gui, "showQuickPick").mockResolvedValueOnce(undefined);
        const infoMsgSpy = vi.spyOn(Gui, "infoMessage");

        await DatasetActions.zoom();

        expect(infoMsgSpy).toHaveBeenCalledWith(DatasetActions.localizedStrings.opCancelled);
    });

    it("should show an error if profile is invalid", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET", "MY.DATASET", "", true, true, ["prof1"]);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({
            allProfiles: [{ name: "prof1" }],
            loadNamedProfile: vi.fn().mockReturnValue({ name: "prof1", type: "zosmf" }),
            checkCurrentProfile: vi.fn(),
            validProfile: Validation.ValidationType.INVALID,
        } as any);

        const errorMsgSpy = vi.spyOn(Gui, "errorMessage");

        await DatasetActions.zoom();

        expect(errorMsgSpy).toHaveBeenCalledWith(DatasetActions.localizedStrings.profileInvalid);
    });

    it("should show a warning if dataset/member does not exist (FileSystemError)", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET(MEMBER1)", "MY.DATASET", "MEMBER1", true, true, ["prof1"]);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({
            allProfiles: [{ name: "prof1" }],
            loadNamedProfile: vi.fn().mockReturnValue({ name: "prof1", type: "zosmf" }),
            checkCurrentProfile: vi.fn(),
            validProfile: Validation.ValidationType.UNVERIFIED,
        } as any);

        vi.spyOn(vscode.workspace.fs, "readFile").mockRejectedValueOnce(new vscode.FileSystemError("not found"));
        const warningSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.zoom();

        expect(warningSpy).toHaveBeenCalledWith("Data set member {0} does not exist or cannot be opened in data set {1}.");
    });

    it("should call AuthUtils.errorHandling on other errors", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET", "MY.DATASET", "", true, true, ["prof1"]);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({
            allProfiles: [{ name: "prof1" }],
            loadNamedProfile: vi.fn().mockReturnValue({ name: "prof1", type: "zosmf" }),
            checkCurrentProfile: vi.fn(),
            validProfile: Validation.ValidationType.UNVERIFIED,
        } as any);

        const testError = new Error("Some error");
        vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockResolvedValueOnce(null);
        const readFileMock = vi.spyOn(vscode.workspace.fs, "readFile").mockRejectedValueOnce(testError);
        const authUtilsSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(undefined);

        await DatasetActions.zoom();

        expect(authUtilsSpy).toHaveBeenCalledWith(
            testError,
            expect.objectContaining({
                apiType: ZoweExplorerApiType.Mvs,
                profile: { name: "prof1", type: "zosmf" },
                scenario: "Opening data set failed.",
            })
        );
        readFileMock.mockRestore();
    });

    it("should open the dataset/member if all is valid", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET(MEMBER1)", "MY.DATASET", "MEMBER1", true, true, ["prof1"]);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({
            allProfiles: [{ name: "prof1" }],
            loadNamedProfile: vi.fn().mockReturnValue({ name: "prof1", type: "zosmf" }),
            checkCurrentProfile: vi.fn(),
            validProfile: Validation.ValidationType.UNVERIFIED,
        } as any);

        vi.spyOn(vscode.workspace.fs, "readFile").mockResolvedValueOnce(Buffer.from("data"));
        const execCmdSpy = vi.spyOn(vscode.commands, "executeCommand");
        const mockedEditor = new MockedProperty(vscode.window, "activeTextEditor", undefined, blockMocks.editor);

        await DatasetActions.zoom();

        expect(execCmdSpy).toHaveBeenCalledWith("vscode.open", expect.anything(), {
            preview: false,
            viewColumn: 1,
        });
        mockedEditor[Symbol.dispose]();
    });

    it("should focus on PDS in tree if selected text is a PDS and found", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.PDS", "MY.PDS", "", true, true);

        vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockResolvedValueOnce(new PdsEntry());
        const datasetTree = blockMocks.testDatasetTree;
        datasetTree.focusOnDsInTree = vi.fn().mockResolvedValue(true);
        Object.defineProperty(SharedTreeProviders, "ds", { value: datasetTree, configurable: true });

        await DatasetActions.zoom();

        expect(datasetTree.focusOnDsInTree).toHaveBeenCalledWith("MY.PDS", expect.anything());
    });

    it("should show warning when focusOnDsInTree returns false (filtering failed)", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.PDS", "MY.PDS", "", true, true);

        vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockResolvedValueOnce(new PdsEntry());
        const datasetTree = blockMocks.testDatasetTree;
        datasetTree.focusOnDsInTree = vi.fn().mockResolvedValue(false);
        Object.defineProperty(SharedTreeProviders, "ds", { value: datasetTree, configurable: true });

        const warningSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.zoom();

        expect(datasetTree.focusOnDsInTree).toHaveBeenCalledWith("MY.PDS", expect.anything());
        // Warning should be shown if focusOnDsInTree returns false (filtering failed)
        expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to filter tree for PDS MY.PDS"));
    });

    it("should open the dataset if not a PDS", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        setupMocksForZoom(blockMocks, "MY.DATASET", "MY.DATASET", "", true, true);

        vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockResolvedValueOnce(new DirEntry());
        vi.spyOn(vscode.workspace.fs, "readFile").mockResolvedValueOnce(Buffer.from("data"));
        const execCmdSpy = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);

        await DatasetActions.zoom();

        expect(execCmdSpy).toHaveBeenCalledWith("vscode.open", expect.anything(), {
            preview: false,
            viewColumn: 1,
        });
    });
});

describe("Dataset Actions Unit Tests - Function determineReplacement", () => {
    function createBlockMocks() {
        const imperativeProfile = createIProfile();
        const mvsApi = createMvsApi(imperativeProfile);
        bindMvsApi(mvsApi);

        return {
            imperativeProfile,
            mvsApi,
        };
    }

    afterAll(() => vi.restoreAllMocks());

    it("Should not show replacement dialog when A.B does not exist but A.B.C exists (false positive fix)", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        // Mock the dataSet API to return A.B.C when querying for A.B
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { dsname: "A.B.C" }, // Similar name but not an exact match
                ],
            },
        });

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "A.B", "ps");

        // Should return "notFound" because A.B doesn't exist (only A.B.C exists)
        expect(result).toBe("notFound");
        expect(dataSetSpy).toHaveBeenCalledWith("A.B", { responseTimeout: undefined });
        expect(mocked(Gui.showMessage)).not.toHaveBeenCalled();

        dataSetSpy.mockRestore();
    });

    it("Should show replacement dialog when exact match exists", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        // Mock the dataSet API to return exact match
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { dsname: "A.B" }, // Exact match
                    { dsname: "A.B.C" }, // Also returned but should still match
                ],
            },
        });

        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "A.B", "ps");

        // Should return "replace" because A.B exists (exact match)
        expect(result).toBe("replace");
        expect(dataSetSpy).toHaveBeenCalledWith("A.B", { responseTimeout: undefined });
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();

        dataSetSpy.mockRestore();
    });

    it("Should handle case-insensitive exact match", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        // Mock the dataSet API to return lowercase match
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { dsname: "a.b" }, // Lowercase exact match
                ],
            },
        });

        mocked(Gui.showMessage).mockResolvedValueOnce("Cancel");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "A.B", "ps");

        // Should return "cancel" because exact match exists but user cancelled
        expect(result).toBe("cancel");
        expect(dataSetSpy).toHaveBeenCalledWith("A.B", { responseTimeout: undefined });
        expect(mocked(Gui.showMessage)).toHaveBeenCalled();

        dataSetSpy.mockRestore();
    });

    it("Should not show replacement dialog for member when similar PDS exists but member doesn't", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        // Mock allMembers to return different member
        const allMembersSpy = vi.spyOn(blockMocks.mvsApi, "allMembers").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { member: "MEMBER2" }, // Different member
                ],
            },
        });

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "A.B(MEMBER1)", "mem");

        // Should return "notFound" because MEMBER1 doesn't exist
        expect(result).toBe("notFound");
        expect(allMembersSpy).toHaveBeenCalledWith("A.B", { responseTimeout: undefined });
        expect(mocked(Gui.showMessage)).not.toHaveBeenCalled();

        allMembersSpy.mockRestore();
    });

    it("Should show replacement dialog for partitioned dataset when exact match exists", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        // Mock the dataSet API to return exact match for PO
        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [
                    { dsname: "MY.PDS" }, // Exact match
                ],
            },
        });

        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "MY.PDS", "po");

        // Should return "replace" because MY.PDS exists
        expect(result).toBe("replace");
        expect(dataSetSpy).toHaveBeenCalledWith("MY.PDS", { responseTimeout: undefined });
        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith(expect.stringContaining("partitioned (PO) data set already exists"), expect.anything());

        dataSetSpy.mockRestore();
    });

    it("Should create entry and fire change event when URI is provided and member exists but FSProvider entry doesn't exist", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.parse("zowe-ds://sestest/HLQ.PDS(MEMBER1)");

        const allMembersSpy = vi.spyOn(blockMocks.mvsApi, "allMembers").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [{ member: "MEMBER1" }],
            },
        });

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const createEntrySpy = vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
        const fireSoonSpy = vi.spyOn(DatasetFSProvider.instance, "fireSoon").mockImplementation((() => undefined) as any);

        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "HLQ.PDS(MEMBER1)", "mem", testUri);

        expect(result).toBe("replace");
        expect(allMembersSpy).toHaveBeenCalledWith("HLQ.PDS", { responseTimeout: undefined });
        expect(existsSpy).toHaveBeenCalledWith(testUri);
        expect(createEntrySpy).toHaveBeenCalledWith(testUri, DsType.PdsMember);
        expect(fireSoonSpy).toHaveBeenCalledWith({
            type: vscode.FileChangeType.Created,
            uri: testUri.with({ query: "" }),
        });

        allMembersSpy.mockRestore();
        existsSpy.mockRestore();
        createEntrySpy.mockRestore();
        fireSoonSpy.mockRestore();
    });

    it("Should create entry and fire change event during replacement when URI exists and FSProvider entry doesn't exist", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.parse("zowe-ds://sestest/HLQ.PDS(MEMBER1)");

        const allMembersSpy = vi.spyOn(blockMocks.mvsApi, "allMembers").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [{ member: "MEMBER1" }],
            },
        });

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(false).mockReturnValueOnce(false);
        const createEntrySpy = vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
        const fireSoonSpy = vi.spyOn(DatasetFSProvider.instance, "fireSoon").mockImplementation((() => undefined) as any);

        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "HLQ.PDS(MEMBER1)", "mem", testUri);

        expect(result).toBe("replace");
        expect(allMembersSpy).toHaveBeenCalledWith("HLQ.PDS", { responseTimeout: undefined });
        expect(existsSpy).toHaveBeenCalledTimes(2);
        expect(createEntrySpy).toHaveBeenCalledTimes(2);
        expect(fireSoonSpy).toHaveBeenCalledWith({
            type: vscode.FileChangeType.Created,
            uri: testUri.with({ query: "" }),
        });

        allMembersSpy.mockRestore();
        existsSpy.mockRestore();
        createEntrySpy.mockRestore();
        fireSoonSpy.mockRestore();
    });

    it("Should create entry and fire change event when URI is provided and dataset exists but FSProvider entry doesn't exist", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.parse("zowe-ds://sestest/HLQ.PDS");

        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [{ dsname: "HLQ.PDS" }],
            },
        });

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const createEntrySpy = vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
        const fireSoonSpy = vi.spyOn(DatasetFSProvider.instance, "fireSoon").mockImplementation((() => undefined) as any);

        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "HLQ.PDS", "po", testUri);

        expect(result).toBe("replace");
        expect(dataSetSpy).toHaveBeenCalledWith("HLQ.PDS", { responseTimeout: undefined });
        expect(existsSpy).toHaveBeenCalledWith(testUri);
        expect(createEntrySpy).toHaveBeenCalledWith(testUri, DsType.Pds);
        expect(fireSoonSpy).toHaveBeenCalledWith({
            type: vscode.FileChangeType.Created,
            uri: testUri.with({ query: "" }),
        });

        dataSetSpy.mockRestore();
        existsSpy.mockRestore();
        createEntrySpy.mockRestore();
        fireSoonSpy.mockRestore();
    });

    it("Should create entry and fire change event when replacing existing member and URI doesn't exist in FSProvider", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.parse("zowe-ds://sestest/HLQ.PDS(MEMBER1)");

        const allMembersSpy = vi.spyOn(blockMocks.mvsApi, "allMembers").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [{ member: "MEMBER1" }],
            },
        });

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(false).mockReturnValueOnce(false);
        const createEntrySpy = vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
        const fireSoonSpy = vi.spyOn(DatasetFSProvider.instance, "fireSoon").mockImplementation((() => undefined) as any);

        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "HLQ.PDS(MEMBER1)", "mem", testUri);

        expect(result).toBe("replace");
        expect(allMembersSpy).toHaveBeenCalledWith("HLQ.PDS", { responseTimeout: undefined });
        expect(existsSpy).toHaveBeenCalledTimes(2);
        expect(createEntrySpy).toHaveBeenCalledTimes(2);
        expect(fireSoonSpy).toHaveBeenCalledWith({
            type: vscode.FileChangeType.Created,
            uri: testUri.with({ query: "" }),
        });

        allMembersSpy.mockRestore();
        existsSpy.mockRestore();
        createEntrySpy.mockRestore();
        fireSoonSpy.mockRestore();
    });

    it("Should create entry and fire change event when replacing existing dataset and URI doesn't exist in FSProvider", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.parse("zowe-ds://sestest/HLQ.PS");

        const dataSetSpy = vi.spyOn(blockMocks.mvsApi, "dataSet").mockResolvedValue({
            success: true,
            commandResponse: "",
            apiResponse: {
                items: [{ dsname: "HLQ.PS" }],
            },
        });

        const existsSpy = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(false).mockReturnValueOnce(false);
        const createEntrySpy = vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
        const fireSoonSpy = vi.spyOn(DatasetFSProvider.instance, "fireSoon").mockImplementation((() => undefined) as any);

        mocked(Gui.showMessage).mockResolvedValueOnce("Replace");

        const result = await DatasetActions.determineReplacement(blockMocks.imperativeProfile, "HLQ.PS", "ps", testUri);

        expect(result).toBe("replace");
        expect(dataSetSpy).toHaveBeenCalledWith("HLQ.PS", { responseTimeout: undefined });
        expect(existsSpy).toHaveBeenCalledTimes(2);
        expect(createEntrySpy).toHaveBeenCalledTimes(2);
        expect(fireSoonSpy).toHaveBeenCalledWith({
            type: vscode.FileChangeType.Created,
            uri: testUri.with({ query: "" }),
        });

        dataSetSpy.mockRestore();
        existsSpy.mockRestore();
        createEntrySpy.mockRestore();
        fireSoonSpy.mockRestore();
    });
});

describe("Dataset Actions Unit Tests - upload with encoding", () => {
    function createBlockMocks() {
        Object.defineProperty(vscode.window, "withProgress", {
            value: vi.fn().mockImplementation((progLocation, callback) => {
                const progress = { report: vi.fn() };
                const token = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
                return callback(progress, token);
            }),
            configurable: true,
        });

        const testSession = createISession();
        const testProfile = createIProfile();
        const newMocks = {
            datasetSessionNode: createDatasetSessionNode(testSession, testProfile),
            testDatasetTree: null as unknown as DatasetTree,
            showOpenDialog: vi.spyOn(Gui, "showOpenDialog").mockImplementation((() => undefined) as any),
        };
        newMocks.testDatasetTree = createDatasetTree(newMocks.datasetSessionNode, testProfile);

        return newMocks;
    }

    afterEach(() => {
        vi.resetAllMocks();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("uploadDialogWithEncoding returns early if node is not a PDS", async () => {
        const blockMocks = createBlockMocks();
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        const sequentialDataset = new ZoweDatasetNode({
            label: "TEST.PS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        await DatasetActions.uploadDialogWithEncoding(sequentialDataset, blockMocks.testDatasetTree);
        expect(showMessageSpy).toHaveBeenCalledWith("This action is only supported for partitioned data sets.");
    });

    it("uploadDialogWithEncoding returns early if promptForUploadEncoding returns falsy value", async () => {
        const blockMocks = createBlockMocks();
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValueOnce(undefined);
        const showOpenDialogSpy = vi.spyOn(Gui, "showOpenDialog");
        const pdsNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });
        await DatasetActions.uploadDialogWithEncoding(pdsNode, blockMocks.testDatasetTree);
        expect(showOpenDialogSpy).not.toHaveBeenCalled();
    });

    it("uploadDialogWithEncoding returns early if showOpenDialog returns falsy value", async () => {
        const blockMocks = createBlockMocks();
        const showProgressSpy = vi.spyOn(Gui, "withProgress");
        const showOpenDialogSpy = vi.spyOn(Gui, "showOpenDialog");
        const promptForUploadEncodingMock = vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValueOnce({ kind: "binary" });
        const pdsNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });
        await DatasetActions.uploadDialogWithEncoding(pdsNode, blockMocks.testDatasetTree);
        expect(showOpenDialogSpy).toHaveBeenCalled();
        expect(showProgressSpy).not.toHaveBeenCalled();
        expect(promptForUploadEncodingMock).toHaveBeenCalled();
        expect(promptForUploadEncodingMock).toHaveBeenCalledWith(pdsNode.getProfile(), pdsNode.label);
    });

    it("uploadDialogWithEncoding uploads as binary when binary is selected", async () => {
        const blockMocks = createBlockMocks();
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "binary" } as any);
        const fileUri = { fsPath: "/tmp/foo.zip" } as any;
        blockMocks.showOpenDialog.mockResolvedValueOnce([fileUri]);
        const uploadFileWithEncodingSpy = vi.spyOn(DatasetActions, "uploadFileWithEncoding").mockResolvedValue({
            success: true,
            commandResponse: "Upload completed.",
        });
        const pdsNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });

        const getTreeViewMock = vi.spyOn(blockMocks.testDatasetTree, "getTreeView").mockReturnValue({
            reveal: vi.fn(),
        } as any);
        await DatasetActions.uploadDialogWithEncoding(pdsNode, blockMocks.testDatasetTree);

        expect(SharedUtils.promptForUploadEncoding).toHaveBeenCalled();
        expect(blockMocks.showOpenDialog).toHaveBeenCalled();
        expect(uploadFileWithEncodingSpy).toHaveBeenCalledWith(pdsNode, fileUri.fsPath, { kind: "binary" });
        expect(blockMocks.testDatasetTree.refreshElement).toHaveBeenCalledWith(pdsNode);
        getTreeViewMock.mockRestore();
    });

    it("uploadDialogWithEncoding uploads as text/other when a codepage is selected", async () => {
        const blockMocks = createBlockMocks();
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "other", codepage: "IBM-1047" } as any);
        const fileUri = { fsPath: "/tmp/foo.txt" } as any;
        blockMocks.showOpenDialog.mockResolvedValueOnce([fileUri]);
        const putContents = vi.fn();
        const mvsApiMock = vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ putContents } as any);
        const getTreeViewMock = vi.spyOn(blockMocks.testDatasetTree, "getTreeView").mockReturnValue({
            reveal: vi.fn(),
        } as any);
        const uploadFileWithEncodingSpy = vi.spyOn(DatasetActions, "uploadFileWithEncoding").mockResolvedValue({
            success: true,
            commandResponse: "Upload completed.",
        });
        const pdsNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });

        await DatasetActions.uploadDialogWithEncoding(pdsNode, blockMocks.testDatasetTree);

        expect(SharedUtils.promptForUploadEncoding).toHaveBeenCalled();
        expect(uploadFileWithEncodingSpy).toHaveBeenCalledWith(pdsNode, fileUri.fsPath, { kind: "other", codepage: "IBM-1047" });
        expect(blockMocks.testDatasetTree.refreshElement).toHaveBeenCalledWith(pdsNode);
        mvsApiMock.mockRestore();
        getTreeViewMock.mockRestore();
    });

    it("uploadFileWithEncoding passes correct options to API for text", async () => {
        const blockMocks = createBlockMocks();
        const putContents = vi.fn();
        const mvsApiMock = vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ putContents } as any);
        const memberNode = new ZoweDatasetNode({
            label: "MEMBER1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });

        await DatasetActions.uploadFileWithEncoding(memberNode, "/tmp/bar.txt", { kind: "text" } as any);

        expect(putContents).toHaveBeenCalled();
        const options = putContents.mock.calls[0][2];
        expect(options.binary).toBe(false);
        // encoding should not be set for text
        expect(options.encoding).toBeUndefined();
        mvsApiMock.mockRestore();
    });

    it("uploadFileWithEncoding passes correct options to API for other/codepage", async () => {
        const blockMocks = createBlockMocks();
        const putContents = vi.fn();
        const mvsApiMock = vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ putContents } as any);
        const memberNode = new ZoweDatasetNode({
            label: "MEMBER1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });

        await DatasetActions.uploadFileWithEncoding(memberNode, "/tmp/bar.txt", { kind: "other", codepage: "ISO8859-1" } as any);

        const options = putContents.mock.calls[0][2];
        expect(options.binary).toBe(false);
        expect(options.encoding).toBe("ISO8859-1");
        mvsApiMock.mockRestore();
    });

    it("uploadDialogWithEncoding should handle cancellation", async () => {
        const blockMocks = createBlockMocks();
        vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "binary" } as any);
        const fileUri = { fsPath: "/tmp/foo.zip" } as any;
        blockMocks.showOpenDialog.mockResolvedValueOnce([fileUri]);
        const uploadFileWithEncodingSpy = vi.spyOn(DatasetActions, "uploadFileWithEncoding").mockResolvedValue({
            success: true,
            commandResponse: "Upload completed.",
        });
        const pdsNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });

        const withProgressMock = vi.spyOn(Gui, "withProgress").mockImplementation((progLocation, callback) => {
            const progress = { report: vi.fn() };
            const token = {
                isCancellationRequested: true, // Simulate cancellation
                onCancellationRequested: vi.fn(),
            };
            return callback(progress, token);
        });
        const getTreeViewMock = vi.spyOn(blockMocks.testDatasetTree, "getTreeView").mockReturnValue({
            reveal: vi.fn(),
        } as any);

        await DatasetActions.uploadDialogWithEncoding(pdsNode, blockMocks.testDatasetTree);

        expect(uploadFileWithEncodingSpy).not.toHaveBeenCalled();
        expect(withProgressMock).toHaveBeenCalled();
        getTreeViewMock.mockRestore();
    });
});

describe("DatasetActions - filterDatasetTreePrompt", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("should show error message when no profiles are found", async () => {
        const blockMocks = createBlockMocksShared();

        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue([]);
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");

        await DatasetActions.filterDatasetTreePrompt(blockMocks.testDatasetTree);

        expect(errorMessageSpy).toHaveBeenCalledWith("No data set profiles found. Please add a profile first.");
    });

    it("should prompt for profile and dataset pattern", async () => {
        const blockMocks = createBlockMocksShared();

        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1", "profile2"]);
        const createQuickPickSpy = vi.spyOn(vscode.window, "createQuickPick").mockReturnValue({
            placeholder: "",
            ignoreFocusOut: false,
            items: [],
            activeItems: [{ label: "profile1" }],
            value: "",
            onDidAccept: vi.fn((callback) => callback()),
            onDidHide: vi.fn(),
            show: vi.fn(),
            hide: vi.fn(),
            dispose: vi.fn(),
        } as any);

        const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValue("HLQ.DATASET");
        const filterDatasetTreeSpy = vi.spyOn(DatasetActions, "filterDatasetTree").mockResolvedValue();

        await DatasetActions.filterDatasetTreePrompt(blockMocks.testDatasetTree);

        expect(createQuickPickSpy).toHaveBeenCalled();
        expect(showInputBoxSpy).toHaveBeenCalled();
        expect(filterDatasetTreeSpy).toHaveBeenCalledWith(blockMocks.testDatasetTree, "profile1", "HLQ.DATASET");
    });

    it("should validate dataset pattern input", async () => {
        const blockMocks = createBlockMocksShared();

        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);
        vi.spyOn(vscode.window, "createQuickPick").mockReturnValue({
            placeholder: "",
            ignoreFocusOut: false,
            items: [],
            activeItems: [{ label: "profile1" }],
            value: "",
            onDidAccept: vi.fn((callback) => callback()),
            onDidHide: vi.fn(),
            show: vi.fn(),
            hide: vi.fn(),
            dispose: vi.fn(),
        } as any);

        let capturedValidateInput: ((input: string) => string | undefined) | undefined;
        vi.spyOn(Gui, "showInputBox").mockImplementation((options: any) => {
            capturedValidateInput = options.validateInput;
            return Promise.resolve("HLQ.DATASET");
        });
        vi.spyOn(DatasetActions, "filterDatasetTree").mockResolvedValue();

        await DatasetActions.filterDatasetTreePrompt(blockMocks.testDatasetTree);

        expect(capturedValidateInput).toBeDefined();
        if (capturedValidateInput) {
            expect(capturedValidateInput("HLQ.DATASET")).toBeUndefined();
            expect(capturedValidateInput("")).toBeTruthy();
            expect(capturedValidateInput("invalid pattern!")).toBeTruthy();
        }
    });

    it("should return early if no profile is selected", async () => {
        const blockMocks = createBlockMocksShared();

        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);
        vi.spyOn(vscode.window, "createQuickPick").mockReturnValue({
            placeholder: "",
            ignoreFocusOut: false,
            items: [],
            activeItems: [],
            value: "",
            onDidAccept: vi.fn(),
            onDidHide: vi.fn((callback) => callback()),
            show: vi.fn(),
            hide: vi.fn(),
            dispose: vi.fn(),
        } as any);

        const showInputBoxSpy = vi.spyOn(Gui, "showInputBox");

        await DatasetActions.filterDatasetTreePrompt(blockMocks.testDatasetTree);

        expect(showInputBoxSpy).not.toHaveBeenCalled();
    });

    it("should return early if no dataset pattern is entered", async () => {
        const blockMocks = createBlockMocksShared();

        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);
        vi.spyOn(vscode.window, "createQuickPick").mockReturnValue({
            placeholder: "",
            ignoreFocusOut: false,
            items: [],
            activeItems: [{ label: "profile1" }],
            value: "",
            onDidAccept: vi.fn((callback) => callback()),
            onDidHide: vi.fn(),
            show: vi.fn(),
            hide: vi.fn(),
            dispose: vi.fn(),
        } as any);

        vi.spyOn(Gui, "showInputBox").mockResolvedValue(undefined);
        const filterDatasetTreeSpy = vi.spyOn(DatasetActions, "filterDatasetTree");

        await DatasetActions.filterDatasetTreePrompt(blockMocks.testDatasetTree);

        expect(filterDatasetTreeSpy).not.toHaveBeenCalled();
    });

    it("should show error message if filterDatasetTree fails", async () => {
        const blockMocks = createBlockMocksShared();

        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);
        vi.spyOn(vscode.window, "createQuickPick").mockReturnValue({
            placeholder: "",
            ignoreFocusOut: false,
            items: [],
            activeItems: [{ label: "profile1" }],
            value: "",
            onDidAccept: vi.fn((callback) => callback()),
            onDidHide: vi.fn(),
            show: vi.fn(),
            hide: vi.fn(),
            dispose: vi.fn(),
        } as any);

        vi.spyOn(Gui, "showInputBox").mockResolvedValue("HLQ.DATASET");
        vi.spyOn(DatasetActions, "filterDatasetTree").mockRejectedValue(new Error("Test error"));
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");

        await DatasetActions.filterDatasetTreePrompt(blockMocks.testDatasetTree);

        expect(errorMessageSpy).toHaveBeenCalledWith("Failed to filter dataset tree: Test error");
    });

    it("should use quickPick.value when selection is undefined", async () => {
        const blockMocks = createBlockMocksShared();

        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue(["profile1"]);
        vi.spyOn(vscode.window, "createQuickPick").mockReturnValue({
            placeholder: "",
            ignoreFocusOut: false,
            items: [],
            activeItems: [],
            value: "profile1",
            onDidAccept: vi.fn((callback) => callback()),
            onDidHide: vi.fn(),
            show: vi.fn(),
            hide: vi.fn(),
            dispose: vi.fn(),
        } as any);

        vi.spyOn(Gui, "showInputBox").mockResolvedValue("HLQ.DATASET");
        const filterDatasetTreeSpy = vi.spyOn(DatasetActions, "filterDatasetTree").mockResolvedValue();

        await DatasetActions.filterDatasetTreePrompt(blockMocks.testDatasetTree);

        expect(filterDatasetTreeSpy).toHaveBeenCalledWith(blockMocks.testDatasetTree, "profile1", "HLQ.DATASET");
    });
});

describe("DatasetActions - filterDatasetTree", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("should filter dataset tree by pattern", async () => {
        const blockMocks = createBlockMocksShared();

        const sessionNode = blockMocks.datasetSessionNode;
        sessionNode.children = [];
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        const expandNodeSpy = vi.spyOn(TreeViewUtils, "expandNode").mockResolvedValue(undefined as any);
        const revealSpy = vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockResolvedValue(undefined as any);

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.DATASET");

        expect(sessionNode.pattern).toBe("HLQ.DATASET");
        expect(sessionNode.tooltip).toContain("HLQ.DATASET");
        expect(expandNodeSpy).toHaveBeenCalledWith(sessionNode, blockMocks.testDatasetTree);
        expect(revealSpy).toHaveBeenCalledWith(sessionNode, { select: true, focus: true, expand: true });
    });

    it("should create session if it doesn't exist", async () => {
        const blockMocks = createBlockMocksShared();

        blockMocks.testDatasetTree.mSessionNodes = [];

        const newSessionNode = createDatasetSessionNode(blockMocks.session, blockMocks.imperativeProfile);
        newSessionNode.label = "newProfile";
        newSessionNode.children = [];
        newSessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;

        const addSessionSpy = vi.spyOn(blockMocks.testDatasetTree, "addSession").mockImplementation(async () => {
            blockMocks.testDatasetTree.mSessionNodes.push(newSessionNode);
            return undefined as any;
        });

        vi.spyOn(TreeViewUtils, "expandNode").mockResolvedValue(undefined as any);
        vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockResolvedValue(undefined as any);

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, "newProfile", "HLQ.DATASET");

        expect(addSessionSpy).toHaveBeenCalledWith({ sessionName: "newProfile" });
    });

    it("should handle member notation and highlight member", async () => {
        const blockMocks = createBlockMocksShared();

        const sessionNode = blockMocks.datasetSessionNode;
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        const pdsNode = new ZoweDatasetNode({
            label: "HLQ.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        pdsNode.contextValue = "pds";

        const memberNode = new ZoweDatasetNode({
            label: "MEMBER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: pdsNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = "member";

        vi.spyOn(TreeViewUtils, "expandNode").mockImplementation(async (node: any) => {
            if (node === sessionNode) {
                sessionNode.children = [pdsNode];
            } else if (node === pdsNode) {
                pdsNode.children = [memberNode];
            }
            return undefined as any;
        });
        const revealSpy = vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockResolvedValue(undefined as any);
        vi.spyOn(SharedContext, "isPds").mockReturnValue(true);

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.DATASET(MEMBER)");

        expect(sessionNode.pattern).toBe("HLQ.DATASET");
        const memberRevealCall = revealSpy.mock.calls.find((call) => call[0] === memberNode);
        expect(memberRevealCall).toBeDefined();
        expect(memberRevealCall[1]).toMatchObject({ select: true, focus: true });
    });

    it("should show warning if member not found", async () => {
        const blockMocks = createBlockMocksShared();

        const sessionNode = blockMocks.datasetSessionNode;
        sessionNode.children = [];
        sessionNode.dirty = true;
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        const pdsNode = new ZoweDatasetNode({
            label: "HLQ.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        pdsNode.contextValue = "pds";
        pdsNode.children = [];

        vi.spyOn(TreeViewUtils, "expandNode").mockImplementation(async (node: any) => {
            if (node === sessionNode) {
                sessionNode.children = [pdsNode];
            } else if (node === pdsNode) {
                pdsNode.children = [];
            }
            return undefined as any;
        });
        vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockResolvedValue(undefined as any);
        vi.spyOn(SharedContext, "isPds").mockReturnValue(true);
        const warningMessageSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.DATASET(NOTFOUND)");

        expect(warningMessageSpy).toHaveBeenCalled();
        expect(warningMessageSpy.mock.calls[0][0]).toContain("NOTFOUND");
        expect(warningMessageSpy.mock.calls[0][0]).toContain("HLQ.DATASET");
    });

    it("should show warning if PDS not found for member notation", async () => {
        const blockMocks = createBlockMocksShared();

        const sessionNode = blockMocks.datasetSessionNode;
        sessionNode.children = [];
        sessionNode.dirty = true;
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        const otherPdsNode = new ZoweDatasetNode({
            label: "HLQ.OTHERPDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        otherPdsNode.contextValue = "pds";

        vi.spyOn(TreeViewUtils, "expandNode").mockImplementation(async (node: any) => {
            if (node === sessionNode) {
                sessionNode.children = [otherPdsNode];
            }
            return undefined as any;
        });
        vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockResolvedValue(undefined as any);
        const warningMessageSpy = vi.spyOn(Gui, "warningMessage");

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.NOTFOUND(MEMBER)");

        expect(warningMessageSpy).toHaveBeenCalled();
        expect(warningMessageSpy.mock.calls[0][0]).toContain("HLQ.NOTFOUND");
    });

    it("should show error message if session node not found after addSession", async () => {
        const blockMocks = createBlockMocksShared();

        blockMocks.testDatasetTree.mSessionNodes = [];

        vi.spyOn(blockMocks.testDatasetTree, "addSession").mockResolvedValue(undefined as any);
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, "profile1", "HLQ.DATASET");

        expect(errorMessageSpy).toHaveBeenCalledWith("Failed to find or create session node");
    });

    it("should show warning message when reveal fails for member node", async () => {
        const blockMocks = createBlockMocksShared();

        const sessionNode = blockMocks.datasetSessionNode;
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        const pdsNode = new ZoweDatasetNode({
            label: "HLQ.DATASET",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        pdsNode.contextValue = "pds";

        const memberNode = new ZoweDatasetNode({
            label: "MEMBER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: pdsNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = "member";

        vi.spyOn(TreeViewUtils, "expandNode").mockImplementation(async (node: any) => {
            if (node === sessionNode) {
                sessionNode.children = [pdsNode];
            } else if (node === pdsNode) {
                pdsNode.children = [memberNode];
            }
            return undefined as any;
        });

        vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockImplementation((node: any) => {
            if (node === memberNode) {
                throw new Error("Reveal failed");
            }
            return Promise.resolve(undefined as any);
        });

        vi.spyOn(SharedContext, "isPds").mockReturnValue(true);
        const warningMessageSpy = vi.spyOn(Gui, "warningMessage");
        const traceLogSpy = vi.spyOn(ZoweLogger, "trace");

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.DATASET(MEMBER)");

        expect(traceLogSpy).toHaveBeenCalledWith(expect.stringContaining("Could not reveal member node"));
        expect(warningMessageSpy).toHaveBeenCalled();
        const warningCall = warningMessageSpy.mock.calls[0][0];
        expect(warningCall).toContain("HLQ.DATASET");
        expect(warningCall).toContain("MEMBER");
    });

    it("should handle authentication errors", async () => {
        const blockMocks = createBlockMocksShared();

        blockMocks.testDatasetTree.mSessionNodes = [];
        vi.spyOn(blockMocks.testDatasetTree, "addSession").mockRejectedValue(new Error("Auth error"));
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(undefined as any);

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, "profile1", "HLQ.DATASET");

        expect(errorHandlingSpy).toHaveBeenCalled();
    });

    it("should handle errors during expandNode and call errorHandling", async () => {
        const blockMocks = createBlockMocksShared();

        const sessionNode = blockMocks.datasetSessionNode;
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        vi.spyOn(TreeViewUtils, "expandNode").mockRejectedValue(new Error("Failed to expand node"));
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(undefined as any);

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.DATASET");

        expect(errorHandlingSpy).toHaveBeenCalledWith(expect.any(Error), {
            apiType: ZoweExplorerApiType.Mvs,
            profile: sessionNode.label,
        });
    });

    it("should handle updating existing pattern in tooltip", async () => {
        const blockMocks = createBlockMocksShared();
        const sessionNode = createDatasetSessionNode(blockMocks.session, blockMocks.imperativeProfile);
        sessionNode.pattern = "OLD.PATTERN";
        sessionNode.tooltip = `Profile: ${sessionNode.label}\nPattern: OLD.PATTERN`;
        sessionNode.contextValue += `_${Constants.FILTER_SEARCH}`;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        const expandNodeSpy = vi.spyOn(TreeViewUtils, "expandNode").mockResolvedValue(undefined);
        const revealSpy = vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockResolvedValue(undefined);

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.DATASET");

        expect(sessionNode.pattern).toBe("HLQ.DATASET");
        expect(sessionNode.tooltip).toContain("Pattern: HLQ.DATASET");
        expect(expandNodeSpy).not.toHaveBeenCalled();
        expect(revealSpy).toHaveBeenCalled();
    });

    it("should call nodeDataChanged when session node is already expanded", async () => {
        const blockMocks = createBlockMocksShared();
        const sessionNode = createDatasetSessionNode(blockMocks.session, blockMocks.imperativeProfile);
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        blockMocks.testDatasetTree.mSessionNodes = [sessionNode];

        const nodeDataChangedSpy = vi.spyOn(blockMocks.testDatasetTree, "nodeDataChanged").mockImplementation((() => undefined) as any);
        const expandNodeSpy = vi.spyOn(TreeViewUtils, "expandNode").mockResolvedValue(undefined);
        const revealSpy = vi.spyOn(blockMocks.testDatasetTree.getTreeView(), "reveal").mockResolvedValue(undefined);

        await DatasetActions.filterDatasetTree(blockMocks.testDatasetTree, sessionNode.label as string, "HLQ.DATASET");

        // The contextValue will be modified by filterDatasetTree
        expect(sessionNode.contextValue).toContain(Constants.FILTER_SEARCH);
        expect(nodeDataChangedSpy).toHaveBeenCalled();
        expect(expandNodeSpy).not.toHaveBeenCalled();
        expect(revealSpy).toHaveBeenCalled();
    });

    describe("DatasetActions.validateDatasetPattern", () => {
        const EMPTY_PATTERN_ERROR = "Data set pattern cannot be empty";
        const INVALID_PATTERN_ERROR = "Invalid data set pattern. Use alphanumeric characters, $, #, @, *, %, ., -, and () for members";

        it("should return undefined for valid simple dataset pattern", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with multiple qualifiers", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.MID.DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with member notation", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET(MEMBER)");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with wildcard asterisk", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.*");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with multiple wildcards", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.*.DATASET.*");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with percent wildcard", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.%DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with dollar sign", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.$DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with hash sign", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.#DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with at sign", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.@DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with hyphen", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATA-SET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with all special characters", () => {
            const result = (DatasetActions as any).validateDatasetPattern("$#@%*.DATA-SET(MEMBER)");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern starting with number", () => {
            const result = (DatasetActions as any).validateDatasetPattern("1HLQ.DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with uppercase letters", () => {
            const result = (DatasetActions as any).validateDatasetPattern("UPPERCASE.DATASET");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with lowercase letters", () => {
            const result = (DatasetActions as any).validateDatasetPattern("lowercase.dataset");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with mixed case", () => {
            const result = (DatasetActions as any).validateDatasetPattern("MixedCase.DataSet");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid dataset pattern with member containing special chars", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET($MEMBER)");
            expect(result).toBeUndefined();
        });

        it("should return undefined for valid single qualifier dataset", () => {
            const result = (DatasetActions as any).validateDatasetPattern("DATASET");
            expect(result).toBeUndefined();
        });

        it("should return error message for empty string", () => {
            const result = (DatasetActions as any).validateDatasetPattern("");
            expect(result).toBe(EMPTY_PATTERN_ERROR);
        });

        it("should return error message for whitespace only string", () => {
            const result = (DatasetActions as any).validateDatasetPattern("   ");
            expect(result).toBe(EMPTY_PATTERN_ERROR);
        });

        it("should return error message for null input", () => {
            const result = (DatasetActions as any).validateDatasetPattern(null);
            expect(result).toBe(EMPTY_PATTERN_ERROR);
        });

        it("should return error message for undefined input", () => {
            const result = (DatasetActions as any).validateDatasetPattern(undefined);
            expect(result).toBe(EMPTY_PATTERN_ERROR);
        });

        it("should return error message for pattern starting with invalid character (dot)", () => {
            const result = (DatasetActions as any).validateDatasetPattern(".DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern starting with hyphen", () => {
            const result = (DatasetActions as any).validateDatasetPattern("-DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern starting with opening parenthesis", () => {
            const result = (DatasetActions as any).validateDatasetPattern("(DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return undefined for pattern with space (used in multi-pattern input)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATA SET");
            expect(result).toBeUndefined();
        });

        it("should return error message for pattern with invalid character (slash)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ/DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (backslash)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ\\DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return undefined for pattern with comma (used as dataset separator)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ,DATASET");
            expect(result).toBeUndefined();
        });

        it("should return error message for pattern with invalid character (semicolon)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ;DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (colon)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ:DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (exclamation)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ!DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (question mark)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ?DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (ampersand)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ&DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (equals)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ=DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (plus)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ+DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (square brackets)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ[DATASET]");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (curly braces)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ{DATASET}");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (pipe)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ|DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (tilde)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ~DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (backtick)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ`DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (single quote)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ'DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (double quote)", () => {
            const result = (DatasetActions as any).validateDatasetPattern('HLQ"DATASET');
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (less than)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ<DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should return error message for pattern with invalid character (greater than)", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ>DATASET");
            expect(result).toBe(INVALID_PATTERN_ERROR);
        });

        it("should trim whitespace and validate correctly", () => {
            const result = (DatasetActions as any).validateDatasetPattern("  HLQ.DATASET  ");
            expect(result).toBeUndefined();
        });

        it("should trim whitespace and validate correctly for pattern with space separator", () => {
            const result = (DatasetActions as any).validateDatasetPattern("  HLQ DATASET  ");
            expect(result).toBeUndefined();
        });

        it("should handle complex valid pattern with multiple members notation", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET(MEMBER1)(MEMBER2)");
            expect(result).toBeUndefined();
        });

        it("should handle pattern with consecutive dots", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ..DATASET");
            expect(result).toBeUndefined();
        });

        it("should handle pattern with consecutive hyphens", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATA--SET");
            expect(result).toBeUndefined();
        });

        it("should handle pattern ending with dot", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET.");
            expect(result).toBeUndefined();
        });

        it("should handle pattern ending with hyphen", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET-");
            expect(result).toBeUndefined();
        });

        it("should handle pattern ending with asterisk", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET*");
            expect(result).toBeUndefined();
        });

        it("should handle pattern with only special characters", () => {
            const result = (DatasetActions as any).validateDatasetPattern("$#@%*");
            expect(result).toBeUndefined();
        });

        it("should handle very long valid pattern", () => {
            const longPattern = "A".repeat(100) + ".DATASET";
            const result = (DatasetActions as any).validateDatasetPattern(longPattern);
            expect(result).toBeUndefined();
        });

        it("should return undefined for pattern with multiple comma-separated member filters", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.DATASET(A*,B*)");
            expect(result).toBeUndefined();
        });

        it("should return undefined for multi-qualifier dataset with multiple member filters", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.MID.DATASET(A*,B*)");
            expect(result).toBeUndefined();
        });

        it("should return undefined for multiple dataset patterns separated by comma and space", () => {
            const result = (DatasetActions as any).validateDatasetPattern("HLQ.PDS(A*,B*), HLQ.OTHER(C*)");
            expect(result).toBeUndefined();
        });

        it("should return undefined for dataset pattern with single member filter", () => {
            const result = (DatasetActions as any).validateDatasetPattern("dataset.name(a*)");
            expect(result).toBeUndefined();
        });
    });
});

describe("DatasetActions - downloading functions", () => {
    const defaultDownloadOptions = {
        overwrite: true,
        generateDirectory: false,
        uppercaseNames: false,
        chooseEncoding: false,
        overrideExtension: false,
        encoding: undefined,
        selectedPath: vscode.Uri.file("/test/download/path"),
    };

    const defaultTestProfile = {
        name: "testProfile",
        profile: {
            host: "test.host.com",
            port: 443,
            user: "testuser",
            password: "testpass",
            rejectUnauthorized: false,
            responseTimeout: 30000,
            maxConcurrentRequests: 5,
        },
        type: "zosmf",
        message: "",
        failNotFound: false,
    };

    function createDownloadTestMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testDatasetTree = createDatasetTree(datasetSessionNode, treeView);

        const mvsApi = {
            allMembers: vi.fn().mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "MEMBER1" }] },
            }),
            downloadAllMembers: vi.fn().mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            }),
            getContents: vi.fn().mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            }),
        } as any;

        bindMvsApi(mvsApi);

        const profileInstance = createInstanceOfProfile(imperativeProfile);
        mocked(Profiles.getInstance).mockReturnValue(profileInstance);
        profileInstance.validProfile = Validation.ValidationType.VALID;

        return {
            session,
            imperativeProfile,
            treeView,
            datasetSessionNode,
            testDatasetTree,
            mvsApi,
            profileInstance,
        };
    }

    describe("getDataSetDownloadOptions", () => {
        let mockQuickPick: any;
        let mockZoweLocalStorage: MockedProperty;
        let mockGui: MockedProperty;
        let mockShowOpenDialog: MockedProperty;
        let mockCreateQuickPick: MockedProperty;
        let mockSetValue: MockedProperty;
        let mockGetDefaultUri: MockedProperty;

        beforeEach(() => {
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

            mockCreateQuickPick = new MockedProperty(Gui, "createQuickPick", undefined, vi.fn().mockReturnValue(mockQuickPick));
            mockShowOpenDialog = new MockedProperty(Gui, "showOpenDialog", undefined, vi.fn());
            mockZoweLocalStorage = new MockedProperty(ZoweLocalStorage, "getValue", undefined, vi.fn());
            mockGui = new MockedProperty(Gui, "showMessage", undefined, vi.fn());

            mockSetValue = new MockedProperty(ZoweLocalStorage, "setValue", undefined, vi.fn());
            mockGetDefaultUri = new MockedProperty(
                LocalFileManagement,
                "getDefaultUri",
                undefined,
                vi.fn().mockReturnValue(vscode.Uri.file("/default/path"))
            );
        });

        afterEach(() => {
            mockCreateQuickPick[Symbol.dispose]();
            mockShowOpenDialog[Symbol.dispose]();
            mockZoweLocalStorage[Symbol.dispose]();
            mockGui[Symbol.dispose]();
            mockSetValue[Symbol.dispose]();
            mockGetDefaultUri[Symbol.dispose]();
        });

        it("should return download options with default values when no stored values exist", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(undefined);

            // Mock user selecting only "Overwrite" option
            mockQuickPick.onDidAccept.mockImplementation((callback: any) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Overwrite"), picked: true }];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/user/selected/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result).toEqual({
                overwrite: true,
                generateDirectory: false,
                uppercaseNames: false,
                chooseEncoding: false,
                overrideExtension: false,
                encoding: undefined,
                selectedPath: vscode.Uri.file("/user/selected/path"),
            });
            expect(mockQuickPick.show).toHaveBeenCalled();
            expect(mockShowOpenDialog.mock).toHaveBeenCalledWith({
                canSelectFiles: false,
                canSelectFolders: true,
                canSelectMany: false,
                openLabel: expect.any(String),
                defaultUri: expect.any(Object),
            });
        });

        it("should use stored values as initial selection", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            const storedOptions = {
                overwrite: false,
                generateDirectory: true,
                uppercaseNames: true,
                chooseEncoding: false,
                encoding: { kind: "other", codepage: "IBM-1047" } as any,
                selectedPath: vscode.Uri.file("/stored/path"),
            };
            mockZoweLocalStorage.mock.mockReturnValue(storedOptions);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [
                    { label: "Generate Directory Structure", picked: true },
                    { label: "Use Uppercase Names", picked: true },
                ];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/new/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result.generateDirectory).toBe(true);
            expect(result.uppercaseNames).toBe(true);
            expect(result.chooseEncoding).toBe(false);
            expect(result.overwrite).toBe(false);
        });

        it("should return undefined when user cancels quick pick selection", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            mockQuickPick.onDidHide.mockImplementation((callback: () => void) => {
                callback();
            });

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result).toBeUndefined();
            expect(mockGui.mock).toHaveBeenCalledWith("Operation cancelled");
        });

        it("should return undefined when user cancels folder selection", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue(undefined);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result).toBeUndefined();
            expect(mockGui.mock).toHaveBeenCalledWith("Operation cancelled");
        });

        it("should handle empty folder selection", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result).toBeUndefined();
            expect(mockGui.mock).toHaveBeenCalledWith("Operation cancelled");
        });

        it("should allow selecting no options (all unchecked)", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result).toEqual({
                overwrite: false,
                generateDirectory: false,
                uppercaseNames: false,
                chooseEncoding: false,
                overrideExtension: false,
                encoding: undefined,
                selectedPath: vscode.Uri.file("/test/path"),
            });
        });

        it("should handle encoding selection when Override Encoding is selected", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            const mockPromptForDownloadEncoding = new MockedProperty(
                SharedUtils,
                "promptForDownloadEncoding",
                undefined,
                vi.fn().mockResolvedValue({ kind: "binary" })
            );

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Override Encoding"), picked: true }];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(mockPromptForDownloadEncoding.mock).toHaveBeenCalledWith(defaultTestProfile, "TEST.DS");
            expect(result.chooseEncoding).toBe(true);
            expect(result.encoding).toEqual({ kind: "binary" });
            expect(mockSetValue.mock.mock.calls[0][1]).not.toHaveProperty("encoding");

            mockPromptForDownloadEncoding[Symbol.dispose]();
        });

        it("should ignore a previously stored encoding override and show the profile encoding as the default", async () => {
            const profileWithEncoding = { ...defaultTestProfile, profile: { ...defaultTestProfile.profile, encoding: "IBM-1148" } };
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: profileWithEncoding,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(profileWithEncoding);

            mockZoweLocalStorage.mock.mockReturnValue({ ...defaultDownloadOptions, encoding: { kind: "binary" } });

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            const encodingItem = mockQuickPick.items.find((item: vscode.QuickPickItem) => item.label === "Override Encoding");
            expect(encodingItem.description).toBe("Override the default encoding (default: IBM-1148)");
            expect(result.chooseEncoding).toBe(false);
            expect(result.encoding).toBeUndefined();
            expect(mockSetValue.mock.mock.calls[0][1]).not.toHaveProperty("encoding");
        });

        it("should show EBCDIC as the default encoding when the profile has no encoding", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            await DatasetActions["getDataSetDownloadOptions"](mockNode);

            const encodingItem = mockQuickPick.items.find((item: vscode.QuickPickItem) => item.label === "Override Encoding");
            expect(encodingItem.description).toBe("Override the default encoding (default: EBCDIC)");
        });

        it("should return undefined when encoding selection is cancelled", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            const mockPromptForDownloadEncoding = new MockedProperty(
                SharedUtils,
                "promptForDownloadEncoding",
                undefined,
                vi.fn().mockResolvedValue(undefined)
            );

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Override Encoding"), picked: true }];
                callback();
            });

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(mockPromptForDownloadEncoding.mock).toHaveBeenCalled();
            expect(result).toBeUndefined();
            expect(mockGui.mock).toHaveBeenCalledWith("Operation cancelled");

            mockPromptForDownloadEncoding[Symbol.dispose]();
        });

        it("should handle codepage encoding selection", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            const mockPromptForDownloadEncoding = new MockedProperty(
                SharedUtils,
                "promptForDownloadEncoding",
                undefined,
                vi.fn().mockResolvedValue({ kind: "other", codepage: "IBM-1047" })
            );

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Override Encoding"), picked: true }];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result.encoding).toEqual({ kind: "other", codepage: "IBM-1047" });

            mockPromptForDownloadEncoding[Symbol.dispose]();
        });

        it("should handle override file extension selection with valid extension", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            const mockShowInputBox = new MockedProperty(Gui, "showInputBox", undefined, vi.fn().mockResolvedValue("csv"));

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Override File Extension"), picked: true }];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(mockShowInputBox.mock).toHaveBeenCalled();
            expect(result.overrideExtension).toBe(true);
            expect(result.fileExtension).toBe("csv");

            mockShowInputBox[Symbol.dispose]();
        });

        it("should handle override file extension with dot", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            const mockShowInputBox = new MockedProperty(Gui, "showInputBox", undefined, vi.fn().mockResolvedValue(".csv"));

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Override File Extension"), picked: true }];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result.overrideExtension).toBe(true);
            expect(result.fileExtension).toBe("csv");

            mockShowInputBox[Symbol.dispose]();
        });

        it("should cancel when user cancels extension input", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mockZoweLocalStorage.mock.mockReturnValue(defaultDownloadOptions);

            const mockShowInputBox = new MockedProperty(Gui, "showInputBox", undefined, vi.fn().mockResolvedValue(undefined));

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Override File Extension"), picked: true }];
                callback();
            });

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result).toBeUndefined();
            expect(mockGui.mock).toHaveBeenCalledWith("Operation cancelled");

            mockShowInputBox[Symbol.dispose]();
        });

        it("should preserve saved fileExtension when override file extension is unchecked", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            const storedOptions = {
                ...defaultDownloadOptions,
                overrideExtension: false,
                fileExtension: "txt",
            };
            mockZoweLocalStorage.mock.mockReturnValue(storedOptions);

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(result.overrideExtension).toBe(false);
            expect(result.fileExtension).toBe("txt");
        });

        it("should prepopulate extension input with saved value", async () => {
            const mockNode = new ZoweDatasetNode({
                label: "TEST.DS",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                profile: defaultTestProfile,
            });
            mockNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            const storedOptions = {
                ...defaultDownloadOptions,
                fileExtension: "xml",
            };
            mockZoweLocalStorage.mock.mockReturnValue(storedOptions);

            const mockShowInputBox = new MockedProperty(Gui, "showInputBox", undefined, vi.fn().mockResolvedValue("json"));

            mockQuickPick.onDidAccept.mockImplementation((callback: () => void) => {
                mockQuickPick.selectedItems = [{ label: vscode.l10n.t("Override File Extension"), picked: true }];
                callback();
            });

            mockShowOpenDialog.mock.mockResolvedValue([vscode.Uri.file("/test/path")]);

            const result = await DatasetActions["getDataSetDownloadOptions"](mockNode);

            expect(mockShowInputBox.mock).toHaveBeenCalledWith(
                expect.objectContaining({
                    value: "xml",
                })
            );
            expect(result.fileExtension).toBe("json");

            mockShowInputBox[Symbol.dispose]();
        });
    });

    describe("generateDirectoryPath", () => {
        it("should return base path when generateDirectory is false", () => {
            const result = DatasetActions["generateDirectoryPath"]("TEST.DATASET", vscode.Uri.file("/base/path"), false, false);

            expect(result).toBe("/base/path");
        });

        it("should generate directory path with preserved case", () => {
            const mockGetDirsFromDataSet = new MockedProperty(
                zosfiles.ZosFilesUtils,
                "getDirsFromDataSet",
                undefined,
                vi.fn().mockReturnValue("test/dataset/path")
            );

            const result = DatasetActions["generateDirectoryPath"]("TEST.DATASET", vscode.Uri.file("/base/path"), true, true);

            expect(mockGetDirsFromDataSet.mock).toHaveBeenCalledWith("TEST.DATASET");
            expect(result).toBe(path.join("/base/path", "TEST/DATASET/PATH"));

            mockGetDirsFromDataSet[Symbol.dispose]();
        });

        it("should generate directory path without preserving case", () => {
            const mockGetDirsFromDataSet = new MockedProperty(
                zosfiles.ZosFilesUtils,
                "getDirsFromDataSet",
                undefined,
                vi.fn().mockReturnValue("test/dataset/path")
            );

            const result = DatasetActions["generateDirectoryPath"]("TEST.DATASET", vscode.Uri.file("/base/path"), true, false);

            expect(result).toBe(path.join("/base/path", "test/dataset/path"));

            mockGetDirsFromDataSet[Symbol.dispose]();
        });
    });

    describe("downloadAllMembers", () => {
        let testMocks: ReturnType<typeof createDownloadTestMocks>;
        let mockGetDataSetDownloadOptions: MockedProperty;
        let mockExecuteDownloadWithProgress: MockedProperty;
        let mockShowMessage: MockedProperty;
        let mockErrorMessage: MockedProperty;
        let mockTrace: MockedProperty;
        let mockGetValue: MockedProperty;
        let mockHandleDownloadResponse: MockedProperty;
        let mockAuthErrorHandling: MockedProperty;

        beforeEach(() => {
            testMocks = createDownloadTestMocks();
            mockGetDataSetDownloadOptions = new MockedProperty(
                DatasetActions,
                "getDataSetDownloadOptions" as any,
                undefined,
                vi.fn().mockResolvedValue({ ...defaultDownloadOptions })
            );
            mockExecuteDownloadWithProgress = new MockedProperty(
                DatasetActions,
                "executeDownloadWithProgress" as any,
                undefined,
                vi.fn().mockImplementation(async (_title, downloadFn, _downloadType, _node) => {
                    const response = await downloadFn();
                    return response;
                })
            );

            mockShowMessage = new MockedProperty(Gui, "showMessage", undefined, vi.fn());
            mockErrorMessage = new MockedProperty(Gui, "errorMessage", undefined, vi.fn());
            mockTrace = new MockedProperty(ZoweLogger, "trace", undefined, vi.fn());
            mockGetValue = new MockedProperty(ZoweLocalStorage, "getValue", undefined, vi.fn());
            mockHandleDownloadResponse = new MockedProperty(SharedUtils, "handleDownloadResponse", undefined, vi.fn().mockResolvedValue(undefined));
            mockAuthErrorHandling = new MockedProperty(AuthUtils, "errorHandling", undefined, vi.fn().mockResolvedValue(undefined));
        });

        afterEach(() => {
            mockGetDataSetDownloadOptions[Symbol.dispose]();
            mockExecuteDownloadWithProgress[Symbol.dispose]();
            mockShowMessage[Symbol.dispose]();
            mockErrorMessage[Symbol.dispose]();
            mockTrace[Symbol.dispose]();
            mockGetValue[Symbol.dispose]();
            mockHandleDownloadResponse[Symbol.dispose]();
            mockAuthErrorHandling[Symbol.dispose]();
        });

        it.each(["../evil", "..\\evil", "MEMBER/..", ".."])("should reject unsafe names in the backend member listing: %s", async (member) => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "SAFE" }, { member }] },
            });
            const downloadSpy = vi.spyOn(testMocks.mvsApi, "downloadAllMembers");
            await expect(DatasetActions.downloadAllMembers(pdsNode)).rejects.toThrow("backtracking path segments");
            expect(downloadSpy).not.toHaveBeenCalled();
        });

        it("should successfully download all members of a PDS", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "MEMBER1" }, { member: "MEMBER2" }] },
            });

            vi.spyOn(testMocks.mvsApi, "downloadAllMembers").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalled();
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledWith(
                "Downloading all members",
                expect.any(Function),
                "Data set members",
                pdsNode,
                true
            );
        });

        it("should handle non-success response from allMembers API", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.FAIL.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: false,
                commandResponse: "allMembers failed",
                apiResponse: undefined,
            });

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(AuthUtils.errorHandling).toHaveBeenCalledWith(
                "allMembers failed",
                expect.objectContaining({
                    apiType: ZoweExplorerApiType.Mvs,
                    profile: defaultTestProfile,
                    dsName: "TEST.FAIL.PDS",
                })
            );
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
            expect(mockExecuteDownloadWithProgress.mock).not.toHaveBeenCalled();
        });

        it("should handle invalid profile", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            testMocks.profileInstance.validProfile = Validation.ValidationType.INVALID;
            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(Gui.errorMessage).toHaveBeenCalledWith("Profile is invalid, check connection details.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
        });

        it("should handle PDS with no members", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.EMPTY.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [] },
            });

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(Gui.showMessage).toHaveBeenCalledWith("The selected data set has no members to download.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
        });

        it("should handle PDS with null children", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.NULL.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: null },
            });

            await DatasetActions.downloadAllMembers(pdsNode);
            expect(Gui.showMessage).toHaveBeenCalledWith("The selected data set has no members to download.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
        });

        it("should warn user when downloading many members", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.LARGE.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            // Create more than MIN_WARN_DOWNLOAD_FILES members
            const memberNodes = Array.from({ length: Constants.MIN_WARN_DOWNLOAD_FILES + 10 }, (_, i) => ({ member: `MEMBER${i}` }));

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: memberNodes },
            });

            const localMockShowMessage = new MockedProperty(Gui, "showMessage", undefined, vi.fn().mockResolvedValue("No"));

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(localMockShowMessage.mock).toHaveBeenCalledWith(
                expect.stringMatching(/large number of files.*continue/i),
                expect.objectContaining({
                    severity: expect.any(Number),
                    items: expect.arrayContaining(["Yes", "No"]),
                })
            );
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();

            localMockShowMessage[Symbol.dispose]();
        });

        it("should proceed when user confirms downloading many members", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.LARGE.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberItems = Array.from({ length: Constants.MIN_WARN_DOWNLOAD_FILES + 1 }, (_, i) => ({ member: `MEMBER${i}` }));

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: memberItems },
            });

            const localMockShowMessage = new MockedProperty(Gui, "showMessage", undefined, vi.fn().mockResolvedValue("Yes"));

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(localMockShowMessage.mock).toHaveBeenCalled();
            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalled();

            localMockShowMessage[Symbol.dispose]();
        });

        it("should return early when download options are cancelled", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "MEMBER1" }] },
            });

            mockGetDataSetDownloadOptions.mock.mockResolvedValue(undefined);

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(mockExecuteDownloadWithProgress.mock).not.toHaveBeenCalled();
        });

        it("should handle record codepage by setting record option", async () => {
            const optionsWithRecord = {
                ...defaultDownloadOptions,
                encoding: { kind: "other" as const, codepage: "record" },
            };
            mockGetDataSetDownloadOptions.mock.mockResolvedValue(optionsWithRecord);

            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNode.getLabel = vi.fn().mockReturnValue("TEST.PDS");

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "MEMBER1" }] },
            });

            const downloadAllMembersSpy = vi.spyOn(testMocks.mvsApi, "downloadAllMembers").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: {},
            });

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalled();
            const downloadFn = mockExecuteDownloadWithProgress.mock.mock.calls[0][1];
            await downloadFn();

            expect(downloadAllMembersSpy).toHaveBeenCalledWith(
                "TEST.PDS",
                expect.objectContaining({
                    record: true,
                    encoding: undefined,
                    binary: false,
                })
            );
        });

        it("should use the profile encoding when no encoding was chosen", async () => {
            const profileWithEncoding = { ...defaultTestProfile, profile: { ...defaultTestProfile.profile, encoding: "IBM-1148" } };
            mockGetDataSetDownloadOptions.mock.mockResolvedValue({ ...defaultDownloadOptions });

            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: profileWithEncoding,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(profileWithEncoding);
            pdsNode.getLabel = vi.fn().mockReturnValue("TEST.PDS");

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "MEMBER1" }] },
            });

            const downloadAllMembersSpy = vi.spyOn(testMocks.mvsApi, "downloadAllMembers").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: {},
            });

            await DatasetActions.downloadAllMembers(pdsNode);

            const downloadFn = mockExecuteDownloadWithProgress.mock.mock.calls[0][1];
            await downloadFn();

            expect(downloadAllMembersSpy).toHaveBeenCalledWith(
                "TEST.PDS",
                expect.objectContaining({
                    record: false,
                    encoding: "IBM-1148",
                    binary: false,
                })
            );
        });

        it("should report progress correctly", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "M1" }, { member: "M2" }, { member: "M3" }] },
            });

            const mockProgress = { report: vi.fn() };
            const reportProgressSpy = vi.spyOn(Gui, "reportProgress").mockImplementation((() => undefined) as any);

            mockExecuteDownloadWithProgress[Symbol.dispose]();
            mockExecuteDownloadWithProgress = new MockedProperty(
                DatasetActions,
                "executeDownloadWithProgress" as any,
                undefined,
                vi.fn().mockImplementation(async (_title, downloadFn, _downloadType, _node) => {
                    return await downloadFn(mockProgress);
                })
            );

            let capturedTask: any;
            vi.spyOn(testMocks.mvsApi, "downloadAllMembers").mockImplementation(async (_dsName, opts: any) => {
                capturedTask = opts.task;
                capturedTask.percentComplete = 33;
                capturedTask.percentComplete = 66;
                capturedTask.percentComplete = 100;
                return { success: true, commandResponse: "", apiResponse: {} };
            });

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(capturedTask.percentComplete).toBe(100);
            expect(reportProgressSpy).toHaveBeenCalledTimes(3);
            expect(reportProgressSpy).toHaveBeenNthCalledWith(1, mockProgress, 3, 0, "");
            expect(reportProgressSpy).toHaveBeenNthCalledWith(2, mockProgress, 3, 1, "");
            expect(reportProgressSpy).toHaveBeenNthCalledWith(3, mockProgress, 3, 2, "");

            reportProgressSpy.mockRestore();
        });

        it("should pass abortDownload callback wired to CancellationToken", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "MEMBER1" }] },
            });

            const mockToken = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
            let capturedOptions: any;

            vi.spyOn(testMocks.mvsApi, "downloadAllMembers").mockImplementation(async (_dsName, opts: any) => {
                capturedOptions = opts;
                return { success: true, commandResponse: "", apiResponse: {} };
            });

            mockExecuteDownloadWithProgress[Symbol.dispose]();
            mockExecuteDownloadWithProgress = new MockedProperty(
                DatasetActions,
                "executeDownloadWithProgress" as any,
                undefined,
                vi.fn().mockImplementation(async (_title, downloadFn, _downloadType, _node, _cancellable) => {
                    return await downloadFn(undefined, mockToken);
                })
            );

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(capturedOptions.abortDownload).toBeDefined();
            expect(typeof capturedOptions.abortDownload).toBe("function");
            expect(capturedOptions.abortDownload()).toBe(false);

            mockToken.isCancellationRequested = true;
            expect(capturedOptions.abortDownload()).toBe(true);
        });

        it("should pass abortDownload that returns false when token is undefined", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            mocked(testMocks.mvsApi.allMembers).mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { items: [{ member: "MEMBER1" }] },
            });

            let capturedOptions: any;

            vi.spyOn(testMocks.mvsApi, "downloadAllMembers").mockImplementation(async (_dsName, opts: any) => {
                capturedOptions = opts;
                return { success: true, commandResponse: "", apiResponse: {} };
            });

            mockExecuteDownloadWithProgress[Symbol.dispose]();
            mockExecuteDownloadWithProgress = new MockedProperty(
                DatasetActions,
                "executeDownloadWithProgress" as any,
                undefined,
                vi.fn().mockImplementation(async (_title, downloadFn, _downloadType, _node, _cancellable) => {
                    return await downloadFn(undefined, undefined);
                })
            );

            await DatasetActions.downloadAllMembers(pdsNode);

            expect(capturedOptions.abortDownload()).toBe(false);
        });
    });

    describe("downloadSingleMember", () => {
        let testMocks: ReturnType<typeof createDownloadTestMocks>;
        let mockGetExtension: MockedProperty;
        let mockGetDirsFromDataSet: MockedProperty;

        const createMemberNodes = (pdsName: string, memberName: string): { pdsNode: ZoweDatasetNode; memberNode: ZoweDatasetNode } => {
            const pdsNode = new ZoweDatasetNode({
                label: pdsName,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberNode = new ZoweDatasetNode({
                label: memberName,
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNode,
                profile: defaultTestProfile,
            });

            memberNode.getParent = vi.fn().mockReturnValue(pdsNode);
            memberNode.getLabel = vi.fn().mockReturnValue(memberName);
            memberNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNode.getLabel = vi.fn().mockReturnValue(pdsName);
            return { pdsNode, memberNode };
        };

        beforeEach(() => {
            testMocks = createDownloadTestMocks();
            mockGetExtension = new MockedProperty(DatasetUtils, "getExtension", undefined, vi.fn().mockReturnValue("txt"));
            mockGetDirsFromDataSet = new MockedProperty(
                zosfiles.ZosFilesUtils,
                "getDirsFromDataSet",
                undefined,
                vi.fn().mockReturnValue("test/directory")
            );
        });

        afterEach(() => {
            mockGetExtension[Symbol.dispose]();
            mockGetDirsFromDataSet[Symbol.dispose]();
        });

        it("should successfully download a PDS member using default options", async () => {
            const { memberNode } = createMemberNodes("TEST.PDS", "MEMBER1");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            const result = await (DatasetActions as any).downloadSingleMember(memberNode, { ...defaultDownloadOptions }, "txt");

            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.PDS(MEMBER1)",
                expect.objectContaining({
                    file: expect.stringMatching(/member1\.txt$/),
                    binary: false,
                    encoding: undefined,
                    overwrite: true,
                    responseTimeout: 30000,
                })
            );
            expect(result.downloadedPath).toMatch(/member1\.txt$/);
        });

        it("should handle member with preserve case and generate directory options - typical DS & member name", async () => {
            const optionsWithCase = {
                ...defaultDownloadOptions,
                uppercaseNames: true,
                generateDirectory: true,
                overwrite: true,
            };
            const { memberNode } = createMemberNodes("TEST.PDS", "Member1");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            const result = await (DatasetActions as any).downloadSingleMember(memberNode, optionsWithCase, "txt");

            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.PDS(Member1)",
                expect.objectContaining({
                    file: expect.stringMatching(/Member1\.txt$/),
                    binary: false,
                    encoding: undefined,
                    overwrite: true,
                    responseTimeout: 30000,
                })
            );
            expect(result.downloadedPath).toMatch(/Member1\.txt$/);
        });

        it("should reject backtracking in a member name before downloading", async () => {
            const { memberNode } = createMemberNodes("TEST.PDS", "Memb\\..\\er1");
            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents");

            await expect(
                DatasetActions["downloadSingleMember"](memberNode, { ...defaultDownloadOptions, generateDirectory: true }, "txt")
            ).rejects.toThrow("backtracking path segments");
            expect(getContentsSpy).not.toHaveBeenCalled();
        });

        it("should handle record codepage by setting record option", async () => {
            const optionsWithRecord = {
                ...defaultDownloadOptions,
                encoding: { kind: "other" as const, codepage: "record" },
            };
            const { memberNode } = createMemberNodes("TEST.PDS", "MEMBER1");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            await (DatasetActions as any).downloadSingleMember(memberNode, optionsWithRecord, "txt");

            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.PDS(MEMBER1)",
                expect.objectContaining({
                    record: true,
                    encoding: undefined,
                    binary: false,
                })
            );
        });

        it("should use the profile encoding when no encoding was chosen", async () => {
            const profileWithEncoding = { ...defaultTestProfile, profile: { ...defaultTestProfile.profile, encoding: "IBM-1148" } };
            const { memberNode } = createMemberNodes("TEST.PDS", "MEMBER1");
            memberNode.getProfile = vi.fn().mockReturnValue(profileWithEncoding);

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            await (DatasetActions as any).downloadSingleMember(memberNode, { ...defaultDownloadOptions }, "txt");

            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.PDS(MEMBER1)",
                expect.objectContaining({
                    record: false,
                    encoding: "IBM-1148",
                    binary: false,
                })
            );
        });

        it("should not use the profile encoding when an encoding was explicitly chosen", async () => {
            const profileWithEncoding = { ...defaultTestProfile, profile: { ...defaultTestProfile.profile, encoding: "IBM-1148" } };
            const { memberNode } = createMemberNodes("TEST.PDS", "MEMBER1");
            memberNode.getProfile = vi.fn().mockReturnValue(profileWithEncoding);

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            await (DatasetActions as any).downloadSingleMember(memberNode, { ...defaultDownloadOptions, encoding: { kind: "binary" } }, "txt");
            await (DatasetActions as any).downloadSingleMember(memberNode, { ...defaultDownloadOptions, encoding: { kind: "text" } }, "txt");
            await (DatasetActions as any).downloadSingleMember(
                memberNode,
                { ...defaultDownloadOptions, encoding: { kind: "other", codepage: "IBM-037" } },
                "txt"
            );

            expect(getContentsSpy).toHaveBeenNthCalledWith(1, "TEST.PDS(MEMBER1)", expect.objectContaining({ binary: true, encoding: undefined }));
            expect(getContentsSpy).toHaveBeenNthCalledWith(2, "TEST.PDS(MEMBER1)", expect.objectContaining({ binary: false, encoding: undefined }));
            expect(getContentsSpy).toHaveBeenNthCalledWith(3, "TEST.PDS(MEMBER1)", expect.objectContaining({ binary: false, encoding: "IBM-037" }));
        });
    });

    describe("downloadMember", () => {
        let testMocks: ReturnType<typeof createDownloadTestMocks>;
        let mockGetDataSetDownloadOptions: MockedProperty;
        let mockExecuteDownloadWithProgress: MockedProperty;
        let mockErrorMessage: MockedProperty;
        let mockTrace: MockedProperty;
        let mockGetExtension: MockedProperty;
        let mockGetDirsFromDataSet: MockedProperty;

        beforeEach(() => {
            testMocks = createDownloadTestMocks();
            mockGetDataSetDownloadOptions = new MockedProperty(
                DatasetActions,
                "getDataSetDownloadOptions" as any,
                undefined,
                vi.fn().mockResolvedValue({ ...defaultDownloadOptions })
            );
            mockExecuteDownloadWithProgress = new MockedProperty(
                DatasetActions,
                "executeDownloadWithProgress" as any,
                undefined,
                vi.fn().mockImplementation(async (_title, downloadFn, _successMessage, _node) => {
                    await downloadFn();
                })
            );

            mockErrorMessage = new MockedProperty(Gui, "errorMessage", undefined, vi.fn());
            mockTrace = new MockedProperty(ZoweLogger, "trace", undefined, vi.fn());
            mockGetExtension = new MockedProperty(DatasetUtils, "getExtension", undefined, vi.fn().mockReturnValue("txt"));
            mockGetDirsFromDataSet = new MockedProperty(
                zosfiles.ZosFilesUtils,
                "getDirsFromDataSet",
                undefined,
                vi.fn().mockReturnValue("test/directory")
            );
        });

        afterEach(() => {
            mockGetDataSetDownloadOptions[Symbol.dispose]();
            mockExecuteDownloadWithProgress[Symbol.dispose]();
            mockErrorMessage[Symbol.dispose]();
            mockTrace[Symbol.dispose]();
            mockGetExtension[Symbol.dispose]();
            mockGetDirsFromDataSet[Symbol.dispose]();
        });

        it("should stop before downloading when Imperative rejects target containment", async () => {
            const containment = vi.spyOn(imperative.IO, "isSubPath").mockReturnValue(false);
            try {
                const pdsNode = new ZoweDatasetNode({
                    label: "TEST.PDS",
                    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                    parentNode: testMocks.datasetSessionNode,
                    profile: defaultTestProfile,
                });
                const node = new ZoweDatasetNode({
                    label: "MEMBER",
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode: pdsNode,
                    profile: defaultTestProfile,
                });
                const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents");
                await expect(DatasetActions.downloadMember(node)).rejects.toThrow("inside the selected directory");
                expect(containment).toHaveBeenCalled();
                expect(getContentsSpy).not.toHaveBeenCalled();
            } finally {
                containment.mockRestore();
            }
        });

        it.each(["../evil", "..\\evil", "MEMBER/..", "MEMBER\\..", ".."])(
            "should reject member or parent backtracking before downloading: %s",
            async (unsafeName) => {
                const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents");
                for (const generateDirectory of [false, true]) {
                    mockGetDataSetDownloadOptions.mock.mockResolvedValue({ ...defaultDownloadOptions, generateDirectory });
                    for (const [datasetName, memberName] of [
                        ["TEST.PDS", unsafeName],
                        [unsafeName, "MEMBER"],
                    ]) {
                        const pdsNode = new ZoweDatasetNode({
                            label: datasetName,
                            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                            parentNode: testMocks.datasetSessionNode,
                            profile: defaultTestProfile,
                        });
                        const memberNode = new ZoweDatasetNode({
                            label: memberName,
                            collapsibleState: vscode.TreeItemCollapsibleState.None,
                            parentNode: pdsNode,
                            profile: defaultTestProfile,
                        });
                        await expect(DatasetActions.downloadMember(memberNode)).rejects.toThrow("backtracking path segments");
                    }
                }
                expect(getContentsSpy).not.toHaveBeenCalled();
            }
        );

        it("should show options and execute single-member progress/finish notifications", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberNode = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNode,
                profile: defaultTestProfile,
            });

            memberNode.getParent = vi.fn().mockReturnValue(pdsNode);
            memberNode.getLabel = vi.fn().mockReturnValue("MEMBER1");
            memberNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNode.getLabel = vi.fn().mockReturnValue("TEST.PDS");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: {
                    etag: "123",
                },
            });

            await DatasetActions.downloadMember(memberNode);

            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalledWith(memberNode);
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledWith(
                "Downloading member",
                expect.any(Function),
                "Data set member",
                memberNode
            );
            expect(getContentsSpy).toHaveBeenCalledTimes(1);
        });

        it("should handle invalid profile", async () => {
            const memberNode = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            testMocks.profileInstance.validProfile = Validation.ValidationType.INVALID;
            memberNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            await DatasetActions.downloadMember(memberNode);

            expect(Gui.errorMessage).toHaveBeenCalledWith("Profile is invalid, check connection details.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
        });

        it("should return early when download options are cancelled", async () => {
            const memberNode = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            memberNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            mockGetDataSetDownloadOptions.mock.mockResolvedValue(undefined);

            await DatasetActions.downloadMember(memberNode);

            expect(mockExecuteDownloadWithProgress.mock).not.toHaveBeenCalled();
        });
    });

    describe("downloadMembers", () => {
        let testMocks: ReturnType<typeof createDownloadTestMocks>;
        let mockGetDataSetDownloadOptions: MockedProperty;
        let mockExecuteDownloadWithProgress: MockedProperty;
        let mockErrorMessage: MockedProperty;
        let mockTrace: MockedProperty;
        let mockGetExtension: MockedProperty;
        let mockGetDirsFromDataSet: MockedProperty;

        beforeEach(() => {
            testMocks = createDownloadTestMocks();
            mockGetDataSetDownloadOptions = new MockedProperty(
                DatasetActions,
                "getDataSetDownloadOptions" as any,
                undefined,
                vi.fn().mockResolvedValue({ ...defaultDownloadOptions })
            );
            mockExecuteDownloadWithProgress = new MockedProperty(
                DatasetActions,
                "executeDownloadWithProgress" as any,
                undefined,
                vi.fn().mockImplementation(async (_title, downloadFn, _successMessage, _node) => {
                    await downloadFn();
                })
            );

            mockErrorMessage = new MockedProperty(Gui, "errorMessage", undefined, vi.fn());
            mockTrace = new MockedProperty(ZoweLogger, "trace", undefined, vi.fn());
            mockGetExtension = new MockedProperty(DatasetUtils, "getExtension", undefined, vi.fn().mockReturnValue("txt"));
            mockGetDirsFromDataSet = new MockedProperty(
                zosfiles.ZosFilesUtils,
                "getDirsFromDataSet",
                undefined,
                vi.fn().mockReturnValue("test/directory")
            );
        });

        afterEach(() => {
            mockGetDataSetDownloadOptions[Symbol.dispose]();
            mockExecuteDownloadWithProgress[Symbol.dispose]();
            mockErrorMessage[Symbol.dispose]();
            mockTrace[Symbol.dispose]();
            mockGetExtension[Symbol.dispose]();
            mockGetDirsFromDataSet[Symbol.dispose]();
        });

        it("should return early when selected nodes contain no members", async () => {
            const nonMemberNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            nonMemberNode.contextValue = "notMember";

            await DatasetActions.downloadMembers(nonMemberNode, [nonMemberNode]);

            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
            expect(mockExecuteDownloadWithProgress.mock).not.toHaveBeenCalled();
        });

        it("should show options once and execute one multi-member progress/finish notification", async () => {
            const pdsNodeOne = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            const pdsNodeTwo = new ZoweDatasetNode({
                label: "TEST.OTHER.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberNodeOne = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeOne,
                profile: defaultTestProfile,
            });
            const memberNodeTwo = new ZoweDatasetNode({
                label: "MEMBER2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeTwo,
                profile: defaultTestProfile,
            });

            memberNodeOne.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeTwo.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeOne.getParent = vi.fn().mockReturnValue(pdsNodeOne);
            memberNodeOne.getLabel = vi.fn().mockReturnValue("MEMBER1");
            memberNodeOne.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeOne.getLabel = vi.fn().mockReturnValue("TEST.PDS");

            memberNodeTwo.getParent = vi.fn().mockReturnValue(pdsNodeTwo);
            memberNodeTwo.getLabel = vi.fn().mockReturnValue("MEMBER2");
            memberNodeTwo.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeTwo.getLabel = vi.fn().mockReturnValue("TEST.OTHER.PDS");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            await DatasetActions.downloadMembers(memberNodeOne, [memberNodeOne, memberNodeTwo]);

            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalledTimes(1);
            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalledWith(memberNodeOne);
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledTimes(1);
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledWith(
                "Downloading members",
                expect.any(Function),
                "Data set members",
                memberNodeOne,
                true
            );
            expect(getContentsSpy).toHaveBeenCalledTimes(2);
            expect(getContentsSpy).toHaveBeenNthCalledWith(1, "TEST.PDS(MEMBER1)", expect.any(Object));
            expect(getContentsSpy).toHaveBeenNthCalledWith(2, "TEST.OTHER.PDS(MEMBER2)", expect.any(Object));
        });

        it("should apply override extension to every selected member under the same parent PDS", async () => {
            const downloadOptions = {
                ...defaultDownloadOptions,
                overrideExtension: true,
                fileExtension: "csv",
            };
            mockGetDataSetDownloadOptions.mock.mockResolvedValueOnce(downloadOptions);

            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberNodeOne = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNode,
                profile: defaultTestProfile,
            });
            const memberNodeTwo = new ZoweDatasetNode({
                label: "MEMBER2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNode,
                profile: defaultTestProfile,
            });

            memberNodeOne.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeTwo.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeOne.getParent = vi.fn().mockReturnValue(pdsNode);
            memberNodeOne.getLabel = vi.fn().mockReturnValue("MEMBER1");
            memberNodeOne.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            memberNodeTwo.getParent = vi.fn().mockReturnValue(pdsNode);
            memberNodeTwo.getLabel = vi.fn().mockReturnValue("MEMBER2");
            memberNodeTwo.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNode.getLabel = vi.fn().mockReturnValue("TEST.PDS");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            await DatasetActions.downloadMembers(memberNodeOne, [memberNodeOne, memberNodeTwo]);

            expect(getContentsSpy).toHaveBeenCalledTimes(2);
            expect(getContentsSpy).toHaveBeenNthCalledWith(
                1,
                "TEST.PDS(MEMBER1)",
                expect.objectContaining({ file: expect.stringMatching(/member1\.csv$/) })
            );
            expect(getContentsSpy).toHaveBeenNthCalledWith(
                2,
                "TEST.PDS(MEMBER2)",
                expect.objectContaining({ file: expect.stringMatching(/member2\.csv$/) })
            );
        });

        it("should stop processing after first thrown error and call AuthUtils.errorHandling", async () => {
            const pdsNodeOne = new ZoweDatasetNode({
                label: "TEST.PDS.ONE",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            const pdsNodeTwo = new ZoweDatasetNode({
                label: "TEST.PDS.TWO",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberNodeOne = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeOne,
                profile: defaultTestProfile,
            });
            const memberNodeTwo = new ZoweDatasetNode({
                label: "MEMBER2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeTwo,
                profile: defaultTestProfile,
            });

            memberNodeOne.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeTwo.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeOne.getParent = vi.fn().mockReturnValue(pdsNodeOne);
            memberNodeOne.getLabel = vi.fn().mockReturnValue("MEMBER1");
            memberNodeOne.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeOne.getLabel = vi.fn().mockReturnValue("TEST.PDS.ONE");

            memberNodeTwo.getParent = vi.fn().mockReturnValue(pdsNodeTwo);
            memberNodeTwo.getLabel = vi.fn().mockReturnValue("MEMBER2");
            memberNodeTwo.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeTwo.getLabel = vi.fn().mockReturnValue("TEST.PDS.TWO");

            const thrownError = new Error("HTTP(S) status 401");
            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents");
            getContentsSpy.mockRejectedValueOnce(thrownError);

            const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(false);
            let aggregateResult: { response?: any; downloadedPath?: string } | undefined;
            mockExecuteDownloadWithProgress.mock.mockImplementation(async (_title, downloadFn, _successMessage, _node) => {
                aggregateResult = await downloadFn();
            });

            await DatasetActions.downloadMembers(memberNodeOne, [memberNodeOne, memberNodeTwo]);

            expect(getContentsSpy).toHaveBeenCalledTimes(1);
            expect(getContentsSpy).toHaveBeenCalledWith("TEST.PDS.ONE(MEMBER1)", expect.any(Object));
            expect(errorHandlingSpy).toHaveBeenCalledWith(
                thrownError,
                expect.objectContaining({ apiType: ZoweExplorerApiType.Mvs, profile: defaultTestProfile })
            );
            expect(aggregateResult?.response?.success).toBe(false);

            errorHandlingSpy.mockRestore();
        });

        it("should aggregate command responses when member download responses indicate success false", async () => {
            const pdsNodeOne = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            const pdsNodeTwo = new ZoweDatasetNode({
                label: "TEST.OTHER.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberNodeOne = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeOne,
                profile: defaultTestProfile,
            });
            const memberNodeTwo = new ZoweDatasetNode({
                label: "MEMBER2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeTwo,
                profile: defaultTestProfile,
            });

            memberNodeOne.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeTwo.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeOne.getParent = vi.fn().mockReturnValue(pdsNodeOne);
            memberNodeOne.getLabel = vi.fn().mockReturnValue("MEMBER1");
            memberNodeOne.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeOne.getLabel = vi.fn().mockReturnValue("TEST.PDS");

            memberNodeTwo.getParent = vi.fn().mockReturnValue(pdsNodeTwo);
            memberNodeTwo.getLabel = vi.fn().mockReturnValue("MEMBER2");
            memberNodeTwo.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeTwo.getLabel = vi.fn().mockReturnValue("TEST.OTHER.PDS");

            vi.spyOn(testMocks.mvsApi, "getContents")
                .mockResolvedValueOnce({
                    success: false,
                    commandResponse: "MEMBER1 failed",
                    apiResponse: { etag: "123" },
                })
                .mockResolvedValueOnce({
                    success: false,
                    commandResponse: "MEMBER2 failed",
                    apiResponse: { etag: "456" },
                });

            let aggregateResult: { response?: any; downloadedPath?: string } | undefined;
            mockExecuteDownloadWithProgress.mock.mockImplementation(async (_title, downloadFn, _successMessage, _node) => {
                aggregateResult = await downloadFn();
            });

            await DatasetActions.downloadMembers(memberNodeOne, [memberNodeOne, memberNodeTwo]);

            expect(aggregateResult?.response?.success).toBe(false);
            expect(aggregateResult?.response?.commandResponse).toContain("MEMBER1 failed");
            expect(aggregateResult?.response?.commandResponse).toContain("MEMBER2 failed");
            expect(aggregateResult?.response?.apiResponse?.downloadResult).toEqual({ downloaded: 2, total: 2 });
            expect(aggregateResult?.downloadedPath).toBe(defaultDownloadOptions.selectedPath.fsPath);
        });

        it("should support mixed-profile selections by downloading valid-profile members only", async () => {
            const validProfile = {
                ...defaultTestProfile,
                name: "validProfile",
            };
            const invalidProfile = {
                ...defaultTestProfile,
                name: "invalidProfile",
            };

            testMocks.profileInstance.checkCurrentProfile = vi.fn(async (profile) => {
                testMocks.profileInstance.validProfile =
                    profile?.name === "invalidProfile" ? Validation.ValidationType.INVALID : Validation.ValidationType.VALID;
                return { status: "active", name: profile?.name ?? "" };
            });

            const pdsNodeValid = new ZoweDatasetNode({
                label: "TEST.VALID.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: validProfile,
            });
            const pdsNodeInvalid = new ZoweDatasetNode({
                label: "TEST.INVALID.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: invalidProfile,
            });

            const validMemberNode = new ZoweDatasetNode({
                label: "VALIDM1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeValid,
                profile: validProfile,
            });
            const invalidMemberNode = new ZoweDatasetNode({
                label: "INVALIDM1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeInvalid,
                profile: invalidProfile,
            });

            validMemberNode.contextValue = Constants.DS_MEMBER_CONTEXT;
            invalidMemberNode.contextValue = Constants.DS_MEMBER_CONTEXT;

            validMemberNode.getParent = vi.fn().mockReturnValue(pdsNodeValid);
            validMemberNode.getLabel = vi.fn().mockReturnValue("VALIDM1");
            validMemberNode.getProfile = vi.fn().mockReturnValue(validProfile);
            pdsNodeValid.getLabel = vi.fn().mockReturnValue("TEST.VALID.PDS");

            invalidMemberNode.getParent = vi.fn().mockReturnValue(pdsNodeInvalid);
            invalidMemberNode.getLabel = vi.fn().mockReturnValue("INVALIDM1");
            invalidMemberNode.getProfile = vi.fn().mockReturnValue(invalidProfile);
            pdsNodeInvalid.getLabel = vi.fn().mockReturnValue("TEST.INVALID.PDS");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            await DatasetActions.downloadMembers(invalidMemberNode, [invalidMemberNode, validMemberNode]);

            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalledTimes(1);
            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalledWith(validMemberNode);
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledTimes(1);
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledWith(
                "Downloading members",
                expect.any(Function),
                "Data set members",
                validMemberNode,
                true
            );
            expect(getContentsSpy).toHaveBeenCalledTimes(1);
            expect(getContentsSpy).toHaveBeenCalledWith("TEST.VALID.PDS(VALIDM1)", expect.any(Object));
            expect(mockErrorMessage.mock).not.toHaveBeenCalled();
        });

        it("should report progress for invalid and valid selected members when progress is available", async () => {
            const validProfile = {
                ...defaultTestProfile,
                name: "validProfile",
            };
            const invalidProfile = {
                ...defaultTestProfile,
                name: "invalidProfile",
            };

            testMocks.profileInstance.checkCurrentProfile = vi.fn(async (profile) => {
                testMocks.profileInstance.validProfile =
                    profile?.name === "invalidProfile" ? Validation.ValidationType.INVALID : Validation.ValidationType.VALID;
                return { status: "active", name: profile?.name ?? "" };
            });

            const pdsNodeValid = new ZoweDatasetNode({
                label: "TEST.VALID.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: validProfile,
            });
            const pdsNodeInvalid = new ZoweDatasetNode({
                label: "TEST.INVALID.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: invalidProfile,
            });

            const validMemberNode = new ZoweDatasetNode({
                label: "VALIDM1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeValid,
                profile: validProfile,
            });
            const invalidMemberNode = new ZoweDatasetNode({
                label: "INVALIDM1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeInvalid,
                profile: invalidProfile,
            });

            validMemberNode.contextValue = Constants.DS_MEMBER_CONTEXT;
            invalidMemberNode.contextValue = Constants.DS_MEMBER_CONTEXT;
            validMemberNode.getParent = vi.fn().mockReturnValue(pdsNodeValid);
            validMemberNode.getLabel = vi.fn().mockReturnValue("VALIDM1");
            validMemberNode.getProfile = vi.fn().mockReturnValue(validProfile);
            pdsNodeValid.getLabel = vi.fn().mockReturnValue("TEST.VALID.PDS");

            invalidMemberNode.getParent = vi.fn().mockReturnValue(pdsNodeInvalid);
            invalidMemberNode.getLabel = vi.fn().mockReturnValue("INVALIDM1");
            invalidMemberNode.getProfile = vi.fn().mockReturnValue(invalidProfile);
            pdsNodeInvalid.getLabel = vi.fn().mockReturnValue("TEST.INVALID.PDS");

            const reportProgressSpy = vi.spyOn(Gui, "reportProgress").mockImplementation((() => undefined) as any);
            let aggregateResult: { response?: any; downloadedPath?: string } | undefined;
            mockExecuteDownloadWithProgress.mock.mockImplementation(async (_title, downloadFn, _successMessage, _node) => {
                const progress = { report: vi.fn() } as any;
                aggregateResult = await downloadFn(progress, { isCancellationRequested: false } as vscode.CancellationToken);
            });

            await DatasetActions.downloadMembers(invalidMemberNode, [invalidMemberNode, validMemberNode]);

            expect(reportProgressSpy).toHaveBeenCalledTimes(2);
            expect(reportProgressSpy).toHaveBeenNthCalledWith(1, expect.any(Object), 2, 0, "");
            expect(reportProgressSpy).toHaveBeenNthCalledWith(2, expect.any(Object), 2, 1, "");
            expect(aggregateResult?.response?.success).toBe(false);
            reportProgressSpy.mockRestore();
        });

        it("should stop processing members when cancellation is requested", async () => {
            const pdsNodeOne = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            const pdsNodeTwo = new ZoweDatasetNode({
                label: "TEST.OTHER.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const memberNodeOne = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeOne,
                profile: defaultTestProfile,
            });
            const memberNodeTwo = new ZoweDatasetNode({
                label: "MEMBER2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeTwo,
                profile: defaultTestProfile,
            });

            memberNodeOne.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeTwo.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeOne.getParent = vi.fn().mockReturnValue(pdsNodeOne);
            memberNodeOne.getLabel = vi.fn().mockReturnValue("MEMBER1");
            memberNodeOne.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeOne.getLabel = vi.fn().mockReturnValue("TEST.PDS");

            memberNodeTwo.getParent = vi.fn().mockReturnValue(pdsNodeTwo);
            memberNodeTwo.getLabel = vi.fn().mockReturnValue("MEMBER2");
            memberNodeTwo.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            pdsNodeTwo.getLabel = vi.fn().mockReturnValue("TEST.OTHER.PDS");

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue({
                success: true,
                commandResponse: "",
                apiResponse: { etag: "123" },
            });

            let aggregateResult: { response?: any; downloadedPath?: string } | undefined;
            mockExecuteDownloadWithProgress.mock.mockImplementation(async (_title, downloadFn, _successMessage, _node) => {
                const progress = { report: vi.fn() } as any;
                aggregateResult = await downloadFn(progress, { isCancellationRequested: true } as vscode.CancellationToken);
            });

            await DatasetActions.downloadMembers(memberNodeOne, [memberNodeOne, memberNodeTwo]);

            expect(getContentsSpy).not.toHaveBeenCalled();
            expect(aggregateResult?.response?.apiResponse?.downloadResult).toEqual({ downloaded: 0, total: 2 });
            expect(aggregateResult?.response?.commandResponse).toBe("");
        });

        it("should delegate to downloadMember when one member is selected", async () => {
            const memberNode = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            memberNode.contextValue = Constants.DS_MEMBER_CONTEXT;

            const downloadMemberSpy = vi.spyOn(DatasetActions, "downloadMember").mockResolvedValue(undefined);

            await DatasetActions.downloadMembers(memberNode, [memberNode]);

            expect(downloadMemberSpy).toHaveBeenCalledWith(memberNode);
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
            downloadMemberSpy.mockRestore();
        });

        it("should show one error and stop when all selected profiles are invalid", async () => {
            const invalidProfileOne = {
                ...defaultTestProfile,
                name: "invalidProfileOne",
            };
            const invalidProfileTwo = {
                ...defaultTestProfile,
                name: "invalidProfileTwo",
            };

            testMocks.profileInstance.checkCurrentProfile = vi.fn(async (profile) => {
                testMocks.profileInstance.validProfile = profile?.name?.startsWith("invalid")
                    ? Validation.ValidationType.INVALID
                    : Validation.ValidationType.VALID;
                return { status: "active", name: profile?.name ?? "" };
            });

            const pdsNodeOne = new ZoweDatasetNode({
                label: "TEST.INVALID.ONE",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: invalidProfileOne,
            });
            const pdsNodeTwo = new ZoweDatasetNode({
                label: "TEST.INVALID.TWO",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: invalidProfileTwo,
            });

            const memberNodeOne = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeOne,
                profile: invalidProfileOne,
            });
            const memberNodeTwo = new ZoweDatasetNode({
                label: "MEMBER2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: pdsNodeTwo,
                profile: invalidProfileTwo,
            });

            memberNodeOne.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeTwo.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeOne.getProfile = vi.fn().mockReturnValue(invalidProfileOne);
            memberNodeTwo.getProfile = vi.fn().mockReturnValue(invalidProfileTwo);

            await DatasetActions.downloadMembers(memberNodeOne, [memberNodeOne, memberNodeTwo]);

            expect(Gui.errorMessage).toHaveBeenCalledTimes(1);
            expect(Gui.errorMessage).toHaveBeenCalledWith("Profile is invalid, check connection details.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
            expect(mockExecuteDownloadWithProgress.mock).not.toHaveBeenCalled();
        });

        it("should return early when download options are cancelled", async () => {
            const memberNodeOne = new ZoweDatasetNode({
                label: "MEMBER1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            const memberNodeTwo = new ZoweDatasetNode({
                label: "MEMBER2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });
            memberNodeOne.contextValue = Constants.DS_MEMBER_CONTEXT;
            memberNodeTwo.contextValue = Constants.DS_MEMBER_CONTEXT;

            mockGetDataSetDownloadOptions.mock.mockResolvedValue(undefined);

            await DatasetActions.downloadMembers(memberNodeOne, [memberNodeOne, memberNodeTwo]);

            expect(mockExecuteDownloadWithProgress.mock).not.toHaveBeenCalled();
        });
    });

    describe("downloadDataSet", () => {
        let testMocks: ReturnType<typeof createDownloadTestMocks>;
        let mockGetDataSetDownloadOptions: MockedProperty;
        let mockExecuteDownloadWithProgress: MockedProperty;
        let mockIsPds: MockedProperty;
        let mockIsVsam: MockedProperty;
        let mockErrorMessage: MockedProperty;
        let mockShowMessage: MockedProperty;
        let mockTrace: MockedProperty;
        let mockGetExtension: MockedProperty;

        beforeEach(() => {
            testMocks = createDownloadTestMocks();
            mockGetDataSetDownloadOptions = new MockedProperty(
                DatasetActions,
                "getDataSetDownloadOptions" as any,
                undefined,
                vi.fn().mockResolvedValue({ ...defaultDownloadOptions })
            );
            mockExecuteDownloadWithProgress = new MockedProperty(
                DatasetActions,
                "executeDownloadWithProgress" as any,
                undefined,
                vi.fn().mockImplementation(async (_title, downloadFn, _successMessage, _node) => {
                    await downloadFn();
                })
            );

            mockIsPds = new MockedProperty(SharedContext, "isPds", undefined, vi.fn().mockReturnValue(false));
            mockIsVsam = new MockedProperty(SharedContext, "isVsam", undefined, vi.fn().mockReturnValue(false));

            mockErrorMessage = new MockedProperty(Gui, "errorMessage", undefined, vi.fn());
            mockShowMessage = new MockedProperty(Gui, "showMessage", undefined, vi.fn());
            mockTrace = new MockedProperty(ZoweLogger, "trace", undefined, vi.fn());
            mockGetExtension = new MockedProperty(DatasetUtils, "getExtension", undefined, vi.fn().mockReturnValue("txt"));
        });

        afterEach(() => {
            mockGetDataSetDownloadOptions[Symbol.dispose]();
            mockExecuteDownloadWithProgress[Symbol.dispose]();
            mockIsPds[Symbol.dispose]();
            mockIsVsam[Symbol.dispose]();
            mockErrorMessage[Symbol.dispose]();
            mockShowMessage[Symbol.dispose]();
            mockTrace[Symbol.dispose]();
            mockGetExtension[Symbol.dispose]();
        });

        it("should stop before downloading when Imperative rejects target containment", async () => {
            const containment = vi.spyOn(imperative.IO, "isSubPath").mockReturnValue(false);
            try {
                const pdsNode = new ZoweDatasetNode({
                    label: "TEST.PDS",
                    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                    parentNode: testMocks.datasetSessionNode,
                    profile: defaultTestProfile,
                });
                const node = new ZoweDatasetNode({
                    label: "MEMBER",
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode: pdsNode,
                    profile: defaultTestProfile,
                });
                const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents");
                await expect(DatasetActions.downloadDataSet(node)).rejects.toThrow("inside the selected directory");
                expect(containment).toHaveBeenCalled();
                expect(getContentsSpy).not.toHaveBeenCalled();
            } finally {
                containment.mockRestore();
            }
        });

        it("should successfully download a sequential dataset", async () => {
            const dsNode = new ZoweDatasetNode({
                label: "TEST.DATASET.SEQ",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const optionsWithDirectory = {
                ...defaultDownloadOptions,
                overrideExtension: false,
            };
            mockGetDataSetDownloadOptions.mock.mockResolvedValue(optionsWithDirectory);

            dsNode.getLabel = vi.fn().mockReturnValue("TEST.DATASET.SEQ");
            dsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue(undefined);
            mockGetExtension.mock.mockReturnValue("txt");

            await DatasetActions.downloadDataSet(dsNode);

            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalled();
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledWith("Downloading data set", expect.any(Function), "Data set", dsNode);

            const downloadFn = mockExecuteDownloadWithProgress.mock.mock.calls[0][1];
            await downloadFn();
            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.DATASET.SEQ",
                expect.objectContaining({
                    file: expect.stringMatching(/test\.dataset\.seq\.txt$/),
                    binary: false,
                    encoding: undefined,
                    overwrite: true,
                    responseTimeout: 30000,
                })
            );
        });

        it("should successfully download a sequential dataset with directory generation enabled 1", async () => {
            const dsNode = new ZoweDatasetNode({
                label: "TEST.DATASET.SEQ",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            const optionsWithDirectory = {
                overwrite: true,
                generateDirectory: true,
                uppercaseNames: false,
                chooseEncoding: false,
                overrideExtension: false,
                encoding: undefined,
                selectedPath: vscode.Uri.file("/test/path"),
            };
            mockGetDataSetDownloadOptions.mock.mockResolvedValue(optionsWithDirectory);

            dsNode.getLabel = vi.fn().mockReturnValue("TEST.DATASET.SEQ");
            dsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue(undefined);
            mockGetExtension.mock.mockReturnValue("txt");

            await DatasetActions.downloadDataSet(dsNode);

            expect(mockGetDataSetDownloadOptions.mock).toHaveBeenCalled();
            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalledWith("Downloading data set", expect.any(Function), "Data set", dsNode);

            const downloadFn = mockExecuteDownloadWithProgress.mock.mock.calls[0][1];
            await downloadFn();
            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.DATASET.SEQ",
                expect.objectContaining({
                    file: expect.stringMatching(/test[/\\]dataset[/\\]seq\.txt$/),
                    binary: false,
                    encoding: undefined,
                    overwrite: true,
                    responseTimeout: 30000,
                })
            );
        });

        it.each(["../evil", "..\\evil", "TEST/../evil", "TEST\\..\\evil", "TEST/..", "TEST\\..", ".."])(
            "should reject a sequential data set with backtracking: %s",
            async (datasetName) => {
                const dsNode = new ZoweDatasetNode({
                    label: datasetName,
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode: testMocks.datasetSessionNode,
                    profile: defaultTestProfile,
                });
                dsNode.getLabel = vi.fn().mockReturnValue(datasetName);
                const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents");

                for (const generateDirectory of [false, true]) {
                    mockGetDataSetDownloadOptions.mock.mockResolvedValue({ ...defaultDownloadOptions, generateDirectory });
                    await expect(DatasetActions.downloadDataSet(dsNode)).rejects.toThrow("backtracking path segments");
                }
                expect(getContentsSpy).not.toHaveBeenCalled();
            }
        );

        it("should reject PDS datasets", async () => {
            const pdsNode = new ZoweDatasetNode({
                label: "TEST.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            mockIsPds.mock.mockReturnValue(true);
            pdsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            await DatasetActions.downloadDataSet(pdsNode);

            expect(Gui.showMessage).toHaveBeenCalledWith("Cannot download this type of data set.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
        });

        it("should reject VSAM datasets", async () => {
            const vsamNode = new ZoweDatasetNode({
                label: "TEST.VSAM",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            mockIsVsam.mock.mockReturnValue(true);
            vsamNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            await DatasetActions.downloadDataSet(vsamNode);

            expect(Gui.showMessage).toHaveBeenCalledWith("Cannot download this type of data set.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
        });

        it("should handle invalid profile", async () => {
            const dsNode = new ZoweDatasetNode({
                label: "TEST.DATASET",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            testMocks.profileInstance.validProfile = Validation.ValidationType.INVALID;
            dsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            await DatasetActions.downloadDataSet(dsNode);

            expect(Gui.errorMessage).toHaveBeenCalledWith("Profile is invalid, check connection details.");
            expect(mockGetDataSetDownloadOptions.mock).not.toHaveBeenCalled();
        });

        it("should return early when download options are cancelled", async () => {
            const dsNode = new ZoweDatasetNode({
                label: "TEST.DATASET",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            dsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);
            mockGetDataSetDownloadOptions.mock.mockResolvedValue(undefined);

            await DatasetActions.downloadDataSet(dsNode);

            expect(mockExecuteDownloadWithProgress.mock).not.toHaveBeenCalled();
        });

        it("should handle generate directory option correctly", async () => {
            const optionsWithDirectory = {
                ...defaultDownloadOptions,
                generateDirectory: true,
                uppercaseNames: true,
                overwrite: true,
                overrideExtension: false,
            };
            mockGetDataSetDownloadOptions.mock.mockResolvedValue(optionsWithDirectory);

            const dsNode = new ZoweDatasetNode({
                label: "TEST.MULTI.LEVEL.DATASET",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            dsNode.getLabel = vi.fn().mockReturnValue("TEST.MULTI.LEVEL.DATASET");
            dsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue(undefined);

            await DatasetActions.downloadDataSet(dsNode);

            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalled();

            const downloadFn = mockExecuteDownloadWithProgress.mock.mock.calls[0][1];
            await downloadFn();

            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.MULTI.LEVEL.DATASET",
                expect.objectContaining({
                    file: expect.stringMatching(/DATASET\.txt$/),
                    binary: false,
                    encoding: undefined,
                    overwrite: true,
                    responseTimeout: 30000,
                })
            );
        });

        it("should handle record codepage by setting record option", async () => {
            const optionsWithRecord = {
                ...defaultDownloadOptions,
                encoding: { kind: "other" as const, codepage: "record" },
            };
            mockGetDataSetDownloadOptions.mock.mockResolvedValue(optionsWithRecord);

            const dsNode = new ZoweDatasetNode({
                label: "TEST.DATASET.SEQ",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: defaultTestProfile,
            });

            dsNode.getLabel = vi.fn().mockReturnValue("TEST.DATASET.SEQ");
            dsNode.getProfile = vi.fn().mockReturnValue(defaultTestProfile);

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue(undefined);

            await DatasetActions.downloadDataSet(dsNode);

            expect(mockExecuteDownloadWithProgress.mock).toHaveBeenCalled();
            const downloadFn = mockExecuteDownloadWithProgress.mock.mock.calls[0][1];
            await downloadFn();

            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.DATASET.SEQ",
                expect.objectContaining({
                    record: true,
                    encoding: undefined,
                    binary: false,
                })
            );
        });

        it("should use the profile encoding when no encoding was chosen", async () => {
            const profileWithEncoding = { ...defaultTestProfile, profile: { ...defaultTestProfile.profile, encoding: "IBM-1148" } };
            mockGetDataSetDownloadOptions.mock.mockResolvedValue({ ...defaultDownloadOptions });

            const dsNode = new ZoweDatasetNode({
                label: "TEST.DATASET.SEQ",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testMocks.datasetSessionNode,
                profile: profileWithEncoding,
            });

            dsNode.getLabel = vi.fn().mockReturnValue("TEST.DATASET.SEQ");
            dsNode.getProfile = vi.fn().mockReturnValue(profileWithEncoding);

            const getContentsSpy = vi.spyOn(testMocks.mvsApi, "getContents").mockResolvedValue(undefined);

            await DatasetActions.downloadDataSet(dsNode);

            const downloadFn = mockExecuteDownloadWithProgress.mock.mock.calls[0][1];
            await downloadFn();

            expect(getContentsSpy).toHaveBeenCalledWith(
                "TEST.DATASET.SEQ",
                expect.objectContaining({
                    record: false,
                    encoding: "IBM-1148",
                    binary: false,
                })
            );
        });
    });

    describe("executeDownloadWithProgress", () => {
        const executeDownloadWithProgress = (DatasetActions as any).executeDownloadWithProgress;

        let mockHandleDownloadResponse: MockedProperty;
        let mockAuthErrorHandling: MockedProperty;
        let mockNode: any;
        const mockProfile = { name: "testProfile" };
        const mockProgress = { report: vi.fn() };
        const mockToken = { isCancellationRequested: false };

        beforeEach(() => {
            mockNode = { getProfile: vi.fn().mockReturnValue(mockProfile) };
            Object.defineProperty(DatasetActions, "executeDownloadWithProgress", {
                value: executeDownloadWithProgress,
                configurable: true,
                writable: true,
            });
            (vscode.window.withProgress as vi.Mock).mockImplementation((_options: any, callback: any) => callback(mockProgress, mockToken));
            mockHandleDownloadResponse = new MockedProperty(SharedUtils, "handleDownloadResponse", undefined, vi.fn().mockResolvedValue(undefined));
            mockAuthErrorHandling = new MockedProperty(AuthUtils, "errorHandling", undefined, vi.fn().mockResolvedValue(undefined));
        });

        afterEach(() => {
            (vscode.window.withProgress as vi.Mock).mockReset();
            mockHandleDownloadResponse[Symbol.dispose]();
            mockAuthErrorHandling[Symbol.dispose]();
        });

        it("should call vscode.window.withProgress with the correct title, location, and cancellable flag", async () => {
            const downloadFn = vi.fn().mockResolvedValue({ response: { success: true }, downloadedPath: "/path/file" });

            await (DatasetActions as any).executeDownloadWithProgress("test download", downloadFn, "DS", mockNode, true);

            expect(vscode.window.withProgress).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: "test download",
                    cancellable: true,
                }),
                expect.any(Function)
            );
        });

        it("should default cancellable to false when not provided", async () => {
            const downloadFn = vi.fn().mockResolvedValue({ response: { success: true }, downloadedPath: "/path/file" });

            await (DatasetActions as any).executeDownloadWithProgress("test download", downloadFn, "DS", mockNode);

            expect(vscode.window.withProgress).toHaveBeenCalledWith(expect.objectContaining({ cancellable: false }), expect.any(Function));
        });

        it("should invoke downloadFn with progress and token, then call handleDownloadResponse on success", async () => {
            const mockResponse = { success: true, commandResponse: "ok" };
            const mockDownloadedPath = "/test/path/file.txt";
            const downloadFn = vi.fn().mockResolvedValue({ response: mockResponse, downloadedPath: mockDownloadedPath });

            await (DatasetActions as any).executeDownloadWithProgress("test download", downloadFn, "MEMBER", mockNode, false);

            expect(downloadFn).toHaveBeenCalledWith(mockProgress, mockToken);
            expect(mockHandleDownloadResponse.mock).toHaveBeenCalledWith(mockResponse, "MEMBER", mockDownloadedPath, false);
            expect(mockAuthErrorHandling.mock).not.toHaveBeenCalled();
        });

        it("should call AuthUtils.errorHandling when downloadFn throws, and not call handleDownloadResponse", async () => {
            const error = new Error("Download failed");
            const downloadFn = vi.fn().mockRejectedValue(error);

            await (DatasetActions as any).executeDownloadWithProgress("test download", downloadFn, "DS", mockNode, false);

            expect(mockAuthErrorHandling.mock).toHaveBeenCalledWith(error, {
                apiType: ZoweExplorerApiType.Mvs,
                profile: mockProfile,
            });
            expect(mockHandleDownloadResponse.mock).not.toHaveBeenCalled();
        });
    });
});

describe("Dataset Actions Unit Tests - Function submitJcl", () => {
    function createBlockMocks() {
        const newMocks = {
            testDatasetTree: createDatasetTree(
                createDatasetSessionNode(createISession(), createIProfile()),
                createTreeView(),
                createDatasetFavoritesNode()
            ),
        };
        return newMocks;
    }

    it("should capture button response for accessibility when job is submitted", async () => {
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.file("/test/path/test.jcl");
        const mockDocument = {
            getText: vi.fn().mockReturnValue("//TESTJOB JOB"),
            uri: testUri,
            fileName: "/test/path/test.jcl",
        };

        // Mock activeTextEditor to be set after showTextDocument
        Object.defineProperty(vscode.window, "activeTextEditor", {
            value: { document: mockDocument },
            configurable: true,
        });

        // Mock the dataset tree to have getChildren method
        const mockProfile = createIProfile();
        blockMocks.testDatasetTree.getChildren = vi.fn().mockResolvedValue([
            {
                label: mockProfile.name,
                getProfile: vi.fn().mockReturnValue(mockProfile),
            },
        ]);

        // Mock ProfileManagement to return the correct profile name
        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue([mockProfile.name!]);

        const mockJob = {
            jobid: "JOB12345",
            jobname: "TESTJOB",
            retcode: "CC 0000",
        };

        vi.spyOn(ZoweExplorerApiRegister, "getJesApi").mockReturnValue({
            submitJcl: vi.fn().mockResolvedValue(mockJob),
        } as any);

        // Mock the confirmation dialog
        vi.spyOn(Gui, "warningMessage").mockResolvedValue("Submit");

        const openJobButton = "Open Job";
        const executeCommandSpy = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);
        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue(openJobButton);

        await DatasetActions.submitJcl(blockMocks.testDatasetTree, testUri);

        // Verify showMessage was called with both buttons
        expect(showMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job submitted: [TESTJOB(JOB12345)](command:zowe.jobs.setJobSpool?%5B%22sestest%22%2C%22JOB12345%22%5D)"),
            expect.objectContaining({
                items: [expect.stringContaining("Open Job"), expect.stringContaining("Poll For Job Completion")],
            })
        );

        // Verify the command was executed when Open Job was selected
        expect(executeCommandSpy).toHaveBeenCalledWith("zowe.jobs.setJobSpool", mockProfile.name, "JOB12345");
    });

    it("should handle Poll For Job Completion button selection", async () => {
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.file("/test/path/test.jcl");
        const mockDocument = {
            getText: vi.fn().mockReturnValue("//TESTJOB JOB"),
            uri: testUri,
            fileName: "/test/path/test.jcl",
        };

        // Mock activeTextEditor to be set after showTextDocument
        Object.defineProperty(vscode.window, "activeTextEditor", {
            value: { document: mockDocument },
            configurable: true,
        });

        // Mock the dataset tree to have getChildren method
        const mockProfile = createIProfile();
        blockMocks.testDatasetTree.getChildren = vi.fn().mockResolvedValue([
            {
                label: mockProfile.name,
                getProfile: vi.fn().mockReturnValue(mockProfile),
            },
        ]);

        // Mock ProfileManagement to return the correct profile name
        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue([mockProfile.name!]);

        const mockJob = {
            jobid: "JOB12345",
            jobname: "TESTJOB",
            retcode: "CC 0000",
        };

        vi.spyOn(ZoweExplorerApiRegister, "getJesApi").mockReturnValue({
            submitJcl: vi.fn().mockResolvedValue(mockJob),
        } as any);

        // Mock the confirmation dialog
        vi.spyOn(Gui, "warningMessage").mockResolvedValue("Submit");

        const notifyButton = "Poll For Job Completion";
        const pollSubmittedJobSpy = vi.spyOn(DatasetActions, "pollSubmittedJob").mockImplementation((() => undefined) as any);
        vi.spyOn(Gui, "showMessage").mockResolvedValue(notifyButton);

        await DatasetActions.submitJcl(blockMocks.testDatasetTree, testUri);

        // Verify pollSubmittedJob was called when Poll For Job Completion was selected
        expect(pollSubmittedJobSpy).toHaveBeenCalledWith(expect.anything(), mockProfile.name, "JOB12345", "TESTJOB");
    });

    it("should handle user dismissing the notification", async () => {
        const blockMocks = createBlockMocks();

        const testUri = vscode.Uri.file("/test/path/test.jcl");
        const mockDocument = {
            getText: vi.fn().mockReturnValue("//TESTJOB JOB"),
            uri: testUri,
            fileName: "/test/path/test.jcl",
        };

        // Mock activeTextEditor to be set after showTextDocument
        Object.defineProperty(vscode.window, "activeTextEditor", {
            value: { document: mockDocument },
            configurable: true,
        });

        // Mock the dataset tree to have getChildren method
        const mockProfile = createIProfile();
        blockMocks.testDatasetTree.getChildren = vi.fn().mockResolvedValue([
            {
                label: mockProfile.name,
                getProfile: vi.fn().mockReturnValue(mockProfile),
            },
        ]);

        // Mock ProfileManagement to return the correct profile name
        vi.spyOn(ProfileManagement, "getRegisteredProfileNameList").mockReturnValue([mockProfile.name!]);

        const mockJob = {
            jobid: "JOB12345",
            jobname: "TESTJOB",
            retcode: "CC 0000",
        };

        vi.spyOn(ZoweExplorerApiRegister, "getJesApi").mockReturnValue({
            submitJcl: vi.fn().mockResolvedValue(mockJob),
        } as any);

        // Mock the confirmation dialog
        vi.spyOn(Gui, "warningMessage").mockResolvedValue("Submit");

        const executeCommandSpy = vi.spyOn(vscode.commands, "executeCommand").mockClear();
        const pollSubmittedJobSpy = vi.spyOn(DatasetActions, "pollSubmittedJob").mockClear();
        vi.spyOn(Gui, "showMessage").mockResolvedValue(undefined);

        await DatasetActions.submitJcl(blockMocks.testDatasetTree, testUri);

        // Verify neither command was executed when user dismissed
        expect(executeCommandSpy).not.toHaveBeenCalledWith("zowe.jobs.setJobSpool", expect.anything(), expect.anything());
        expect(pollSubmittedJobSpy).not.toHaveBeenCalled();
    });
});

describe("Dataset Actions Unit Tests - Function submitMember", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const newMocks = {
            session,
            imperativeProfile,
            datasetSessionNode,
        };
        return newMocks;
    }

    it("should capture button response for accessibility when job is submitted", async () => {
        const blockMocks = createBlockMocks();

        const memberNode = new ZoweDatasetNode({
            label: "TESTMEM",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = Constants.DS_MEMBER_CONTEXT;

        const mockJob = {
            jobid: "JOB12345",
            jobname: "TESTJOB",
            retcode: "CC 0000",
        };

        vi.spyOn(ZoweExplorerApiRegister, "getJesApi").mockReturnValue({
            submitJob: vi.fn().mockResolvedValue(mockJob),
        } as any);

        const openJobButton = "Open Job";
        const executeCommandSpy = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);
        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue(openJobButton);

        await DatasetActions.submitMember(memberNode);

        // Verify showMessage was called with both buttons
        expect(showMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job submitted: [TESTJOB(JOB12345)](command:zowe.jobs.setJobSpool?%5B%22sestest%22%2C%22JOB12345%22%5D)"),
            expect.objectContaining({
                items: [expect.stringContaining("Open Job"), expect.stringContaining("Poll For Job Completion")],
            })
        );

        // Verify the command was executed when Open Job was selected
        expect(executeCommandSpy).toHaveBeenCalledWith("zowe.jobs.setJobSpool", "sestest", "JOB12345");
    });

    it("should handle Poll For Job Completion button selection", async () => {
        const blockMocks = createBlockMocks();

        const memberNode = new ZoweDatasetNode({
            label: "TESTMEM",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = Constants.DS_MEMBER_CONTEXT;

        const mockJob = {
            jobid: "JOB12345",
            jobname: "TESTJOB",
            retcode: "CC 0000",
        };

        vi.spyOn(ZoweExplorerApiRegister, "getJesApi").mockReturnValue({
            submitJob: vi.fn().mockResolvedValue(mockJob),
        } as any);

        const notifyButton = "Poll For Job Completion";
        const pollSubmittedJobSpy = vi.spyOn(DatasetActions, "pollSubmittedJob").mockImplementation((() => undefined) as any);
        vi.spyOn(Gui, "showMessage").mockResolvedValue(notifyButton);

        await DatasetActions.submitMember(memberNode);

        // Verify pollSubmittedJob was called when Poll For Job Completion was selected
        expect(pollSubmittedJobSpy).toHaveBeenCalledWith(expect.anything(), "sestest", "JOB12345", "TESTJOB");
    });

    it("should handle user dismissing the notification", async () => {
        const blockMocks = createBlockMocks();

        const memberNode = new ZoweDatasetNode({
            label: "TESTMEM",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
        });
        memberNode.contextValue = Constants.DS_MEMBER_CONTEXT;

        const mockJob = {
            jobid: "JOB12345",
            jobname: "TESTJOB",
            retcode: "CC 0000",
        };

        vi.spyOn(ZoweExplorerApiRegister, "getJesApi").mockReturnValue({
            submitJob: vi.fn().mockResolvedValue(mockJob),
        } as any);

        // Create fresh spies to avoid interference from other tests
        const executeCommandSpy = vi.spyOn(vscode.commands, "executeCommand").mockClear().mockResolvedValue(undefined);
        const pollSubmittedJobSpy = vi.spyOn(DatasetActions, "pollSubmittedJob").mockClear();
        vi.spyOn(Gui, "showMessage").mockResolvedValue(undefined);

        await DatasetActions.submitMember(memberNode);

        // Verify neither command was executed when user dismissed (selection is undefined)
        // When user dismisses, neither button action should execute
        expect(executeCommandSpy).not.toHaveBeenCalled();
        expect(pollSubmittedJobSpy).not.toHaveBeenCalled();
    });
});

describe("Dataset Actions Unit Tests - read-only data sets", () => {
    const originalGetDirectValue = SettingsConfig.getDirectValue;
    let globalMocks: ReturnType<typeof createGlobalMocks>;
    let blockMocks: ReturnType<typeof createBlockMocksShared>;
    let errorMessageSpy: MockInstance;

    const useRules = (rules: unknown): void => {
        (ReadOnlyManagement as any).ruleCache = undefined;
        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key: string, defaultValue?: unknown) =>
            key === Constants.SETTINGS_READ_ONLY_RULES ? rules : originalGetDirectValue.call(SettingsConfig, key, defaultValue)
        );
    };

    const dsNode = (label: string, contextOverride: string, parentNode?: ZoweDatasetNode): ZoweDatasetNode =>
        new ZoweDatasetNode({
            label,
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parentNode ?? blockMocks.datasetSessionNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride,
        });

    const mockMvsApi = (method: string): Mock => {
        const fn = vi.fn();
        (blockMocks.mvsApi as any)[method] = fn;
        return fn;
    };

    const runProgress = (): MockInstance =>
        vi.spyOn(Gui, "withProgress").mockImplementation((_opts: any, task: any) => task({ report: vi.fn() }, { isCancellationRequested: false }));

    beforeEach(() => {
        globalMocks = createGlobalMocks();
        blockMocks = createBlockMocksShared();
        (ReadOnlyManagement as any).overrides.clear();
        useRules([{ ds: "ZXP.**" }, { ds: "IBMUSER.JCL(PROD*)" }]);
        errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
    });

    afterEach(() => {
        (ReadOnlyManagement as any).ruleCache = undefined;
        (ReadOnlyManagement as any).overrides.clear();
        vi.restoreAllMocks();
    });

    describe("createMember", () => {
        it("does not ask for a member name in a read-only PDS", async () => {
            const parent = dsNode("ZXP.PUBLIC.JCL", Constants.DS_PDS_CONTEXT);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox");
            const createMemberSpy = mockMvsApi("createDataSetMember");

            await DatasetActions.createMember(parent, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL is read-only.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
            expect(createMemberSpy).not.toHaveBeenCalled();
        });

        it("does not create a member whose name a rule makes read-only", async () => {
            const parent = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showInputBox").mockResolvedValue("prodjob");
            const createMemberSpy = mockMvsApi("createDataSetMember");
            const writeFileSpy = vi.spyOn(vscode.workspace.fs, "writeFile");

            await DatasetActions.createMember(parent, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
            expect(createMemberSpy).not.toHaveBeenCalled();
            expect(writeFileSpy).not.toHaveBeenCalled();
        });

        it("does not create a member in a PDS made read-only from the tree", async () => {
            const parent = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            ReadOnlyManagement.setReadOnly(parent.resourceUri, true);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox");

            await DatasetActions.createMember(parent, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL is read-only.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
        });

        it("creates a writable member", async () => {
            const parent = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showInputBox").mockResolvedValue("hello");
            vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValue("notFound");
            const createMemberSpy = mockMvsApi("createDataSetMember").mockResolvedValue({ success: true } as any);
            vi.spyOn(parent, "getChildren").mockResolvedValue([]);

            await DatasetActions.createMember(parent, blockMocks.testDatasetTree).catch(() => undefined);

            expect(createMemberSpy).toHaveBeenCalledWith("IBMUSER.JCL(HELLO)", expect.anything());
            expect(errorMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("is read-only."));
        });
    });

    describe("allocating data sets", () => {
        it("does not allocate a data set like another with a read-only name", async () => {
            const node = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showInputBox").mockResolvedValue("zxp.new.jcl");
            const allocateLikeSpy = mockMvsApi("allocateLikeDataSet");

            await DatasetActions.allocateLike(blockMocks.testDatasetTree, node);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.NEW.JCL is read-only.");
            expect(allocateLikeSpy).not.toHaveBeenCalled();
        });

        it("does not create a data set with a read-only name", async () => {
            const createDataSetSpy = mockMvsApi("createDataSet");

            await (DatasetActions as any).allocateNewDataSet(blockMocks.datasetSessionNode, "ZXP.NEW.PS", {}, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.NEW.PS is read-only.");
            expect(createDataSetSpy).not.toHaveBeenCalled();
        });

        it("does not create a data set in a profile made read-only from the tree", async () => {
            const profileName = blockMocks.imperativeProfile.name;
            ReadOnlyManagement.setReadOnly(vscode.Uri.from({ scheme: ZoweScheme.DS, path: `/${profileName}` }), true);
            ReadOnlyManagement.setReadOnly(vscode.Uri.from({ scheme: ZoweScheme.DS, path: `/${profileName}/IBMUSER.NEW.PS` }), false);
            const createDataSetSpy = mockMvsApi("createDataSet");

            await (DatasetActions as any).allocateNewDataSet(blockMocks.datasetSessionNode, "IBMUSER.NEW.PS", {}, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith(`${profileName} is read-only.`);
            expect(createDataSetSpy).not.toHaveBeenCalled();
        });
    });

    describe("uploading", () => {
        it("does not show the file picker for a read-only PDS", async () => {
            const node = dsNode("ZXP.PUBLIC.JCL", Constants.DS_PDS_CONTEXT);
            const openDialogSpy = vi.spyOn(Gui, "showOpenDialog");
            const putContentsSpy = mockMvsApi("putContents");

            await DatasetActions.uploadDialog(node, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL is read-only.");
            expect(openDialogSpy).not.toHaveBeenCalled();
            expect(putContentsSpy).not.toHaveBeenCalled();
        });

        it("does not ask for an encoding when uploading with encoding to a read-only PDS", async () => {
            const node = dsNode("ZXP.PUBLIC.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(SharedContext, "isPds").mockReturnValue(true);
            const promptEncodingSpy = vi.spyOn(SharedUtils, "promptForUploadEncoding");
            const openDialogSpy = vi.spyOn(Gui, "showOpenDialog");

            await DatasetActions.uploadDialogWithEncoding(node, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL is read-only.");
            expect(promptEncodingSpy).not.toHaveBeenCalled();
            expect(openDialogSpy).not.toHaveBeenCalled();
        });
    });

    describe("uploading to read-only members", () => {
        const localFile = (name: string): vscode.Uri => vscode.Uri.file(path.join("/tmp/zxplore", name));

        beforeEach(() => {
            // Earlier tests in this file can leave SharedContext.isPds mocked
            vi.spyOn(SharedContext, "isPds").mockImplementation((node: any) => node?.contextValue?.startsWith(Constants.DS_PDS_CONTEXT));
        });

        it("does not upload a file to a member a rule makes read-only", async () => {
            const node = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("prodjob.jcl")]);
            const putContentsSpy = mockMvsApi("putContents");
            const progressSpy = vi.spyOn(Gui, "withProgress");

            await DatasetActions.uploadDialog(node, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
            expect(progressSpy).not.toHaveBeenCalled();
            expect(putContentsSpy).not.toHaveBeenCalled();
        });

        it("derives the member name from the file name the same way the upload does", async () => {
            const node = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("prod-job_2.jcl")]);
            const putContentsSpy = mockMvsApi("putContents");

            await DatasetActions.uploadDialog(node, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB2) is read-only.");
            expect(putContentsSpy).not.toHaveBeenCalled();
        });

        it("does not upload any files when one of the members is read-only", async () => {
            const node = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("hello.jcl"), localFile("prodjob.jcl")]);
            const putContentsSpy = mockMvsApi("putContents");

            await DatasetActions.uploadDialog(node, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
            expect(putContentsSpy).not.toHaveBeenCalled();
        });

        it("does not upload with encoding to a member a rule makes read-only", async () => {
            const node = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(SharedUtils, "promptForUploadEncoding").mockResolvedValue({ kind: "text" });
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("prodjob.jcl")]);
            const putContentsSpy = mockMvsApi("putContents");

            await DatasetActions.uploadDialogWithEncoding(node, blockMocks.testDatasetTree);

            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
            expect(putContentsSpy).not.toHaveBeenCalled();
        });

        it("uploads files to writable members", async () => {
            runProgress();
            const node = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showOpenDialog").mockResolvedValue([localFile("hello.jcl")]);
            const putContentsSpy = mockMvsApi("putContents");
            putContentsSpy.mockResolvedValue({ success: true });

            await DatasetActions.uploadDialog(node, blockMocks.testDatasetTree).catch(() => undefined);

            expect(errorMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("is read-only."));
            expect(putContentsSpy).toHaveBeenCalledWith(localFile("hello.jcl").fsPath, "IBMUSER.JCL", expect.anything());
        });
    });

    describe("deleteDatasetPrompt", () => {
        it("does not ask to delete a member of a read-only PDS", async () => {
            const pds = dsNode("ZXP.PUBLIC.JCL", Constants.DS_PDS_CONTEXT);
            const member = dsNode("README", Constants.DS_MEMBER_CONTEXT, pds);
            const warningSpy = vi.spyOn(Gui, "warningMessage");

            await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree, member);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL(README) is read-only.");
            expect(warningSpy).not.toHaveBeenCalled();
            expect(globalMocks.fspDelete).not.toHaveBeenCalled();
        });

        it("does not delete any data sets when one of the selected data sets is read-only", async () => {
            const writable = dsNode("IBMUSER.OUTPUT", Constants.DS_DS_CONTEXT);
            const readOnly = dsNode("ZXP.PUBLIC.JCL", Constants.DS_PDS_CONTEXT);
            const warningSpy = vi.spyOn(Gui, "warningMessage");

            await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree, writable, [writable, readOnly]);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL is read-only.");
            expect(warningSpy).not.toHaveBeenCalled();
            expect(globalMocks.fspDelete).not.toHaveBeenCalled();
        });

        it("asks to delete a writable member of a read-only PDS", async () => {
            const pds = dsNode("ZXP.PUBLIC.JCL", Constants.DS_PDS_CONTEXT);
            const member = dsNode("SCRATCH", Constants.DS_MEMBER_CONTEXT, pds);
            useRules([{ ds: "ZXP.**" }, { ds: "!ZXP.PUBLIC.JCL(SCRATCH)" }]);
            const warningSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);

            await DatasetActions.deleteDatasetPrompt(blockMocks.testDatasetTree, member).catch(() => undefined);

            expect(errorMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("is read-only."));
            expect(warningSpy).toHaveBeenCalled();
        });
    });

    describe("pasting", () => {
        beforeEach(() => {
            vi.spyOn(Profiles, "getInstance").mockReturnValue({ allProfiles: [blockMocks.imperativeProfile] } as any);
        });

        it("does not paste members into a read-only PDS", async () => {
            const node = dsNode("ZXP.PUBLIC.JCL", Constants.DS_PDS_CONTEXT);
            clipboard.writeText(
                JSON.stringify([
                    { profileName: "sestest", dataSetName: "IBMUSER.JCL", memberName: "HELLO", contextValue: Constants.DS_MEMBER_CONTEXT },
                ])
            );
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox");
            const copyMemberSpy = mockMvsApi("copyDataSetMember");

            await DatasetActions.pasteDataSet(blockMocks.testDatasetTree, node);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL is read-only.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
            expect(copyMemberSpy).not.toHaveBeenCalled();
        });

        it("does not paste a member with a read-only name", async () => {
            runProgress();
            const node = dsNode("IBMUSER.JCL", Constants.DS_PDS_CONTEXT);
            vi.spyOn(Gui, "showInputBox").mockResolvedValue("PRODJOB");
            const determineReplacementSpy = vi.spyOn(DatasetActions, "determineReplacement");
            const copyMemberSpy = mockMvsApi("copyDataSetMember");

            await DatasetActions.copyDatasetMembers([{ profileName: "sestest", dataSetName: "IBMUSER.SOURCE", memberName: "PRODJOB" }], node);

            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
            expect(determineReplacementSpy).not.toHaveBeenCalled();
            expect(copyMemberSpy).not.toHaveBeenCalled();
        });

        it("does not copy a data set to a read-only name in the same profile", async () => {
            vi.spyOn(Gui, "showInputBox").mockResolvedValue("ZXP.COPY.JCL");
            const allocateLikeSpy = mockMvsApi("allocateLikeDataSet");
            const determineReplacementSpy = vi.spyOn(DatasetActions, "determineReplacement");
            const action = vi.fn();

            await DatasetActions.copyProcessor([{ dataSetName: "IBMUSER.JCL", profileName: "sestest" }], "po", action);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.COPY.JCL is read-only.");
            expect(determineReplacementSpy).not.toHaveBeenCalled();
            expect(allocateLikeSpy).not.toHaveBeenCalled();
            expect(action).not.toHaveBeenCalled();
        });

        it("skips a read-only copy and continues with the next data set", async () => {
            vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("ZXP.COPY.JCL").mockResolvedValueOnce("IBMUSER.COPY.JCL");
            vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValue("replace");
            const action = vi.fn();

            await DatasetActions.copyProcessor(
                [
                    { dataSetName: "IBMUSER.JCL", profileName: "sestest" },
                    { dataSetName: "IBMUSER.SOURCE", profileName: "sestest" },
                ],
                "po",
                action
            );

            expect(action).toHaveBeenCalledTimes(1);
            expect(action).toHaveBeenCalledWith(expect.objectContaining({ dataSetName: "IBMUSER.SOURCE" }), "IBMUSER.COPY.JCL", "replace");
        });

        it("does not copy a data set from another profile to a read-only name", async () => {
            runProgress();
            const sshProfile = { ...blockMocks.imperativeProfile, name: "ssh" };
            vi.spyOn(Profiles, "getInstance").mockReturnValue({ allProfiles: [blockMocks.imperativeProfile, sshProfile] } as any);
            (blockMocks.mvsApi as any).copyDataSetCrossLpar = vi.fn();
            vi.spyOn(Gui, "showInputBox").mockResolvedValue("ZXP.PUBLIC.DATA");
            const determineReplacementSpy = vi.spyOn(DatasetActions, "determineReplacement");

            await DatasetActions.copySequentialDatasets([{ profileName: "ssh", dataSetName: "ZXP.PUBLIC.DATA" }], blockMocks.datasetSessionNode);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.DATA is read-only.");
            expect(determineReplacementSpy).not.toHaveBeenCalled();
            expect((blockMocks.mvsApi as any).copyDataSetCrossLpar).not.toHaveBeenCalled();
        });

        describe("a PDS whose members include read-only names", () => {
            const pdsClipboard = (profileName: string, dataSetName: string, ...members: string[]): any[] =>
                members.map((memberName) => ({ profileName, dataSetName, memberName, contextValue: Constants.DS_PDS_CONTEXT }));

            it("does not paste a PDS into a writable PDS when one of its members would be read-only", async () => {
                runProgress();
                const profileName = blockMocks.imperativeProfile.name;
                vi.spyOn(Gui, "showInputBox").mockResolvedValue("IBMUSER.JCL");
                const determineReplacementSpy = vi.spyOn(DatasetActions, "determineReplacement");
                const copyMemberSpy = mockMvsApi("copyDataSetMember");

                await DatasetActions.copyPartitionedDatasets(
                    pdsClipboard(profileName, "IBMUSER.SOURCE", "HELLO", "PRODJOB", "WORLD"),
                    blockMocks.datasetSessionNode
                );

                expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
                expect(determineReplacementSpy).not.toHaveBeenCalled();
                expect(copyMemberSpy).not.toHaveBeenCalled();
            });

            it("matches member rules regardless of the case of the copied member names", async () => {
                runProgress();
                vi.spyOn(Gui, "showInputBox").mockResolvedValue("ibmuser.jcl");
                const copyMemberSpy = mockMvsApi("copyDataSetMember");

                await DatasetActions.copyPartitionedDatasets(
                    pdsClipboard(blockMocks.imperativeProfile.name, "IBMUSER.SOURCE", "prodjob"),
                    blockMocks.datasetSessionNode
                );

                expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
                expect(copyMemberSpy).not.toHaveBeenCalled();
            });

            it("pastes a PDS whose members would all be writable", async () => {
                runProgress();
                vi.spyOn(Gui, "showInputBox").mockResolvedValue("IBMUSER.JCL");
                vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValue("replace");
                const copyMemberSpy = mockMvsApi("copyDataSetMember");

                await DatasetActions.copyPartitionedDatasets(
                    pdsClipboard(blockMocks.imperativeProfile.name, "IBMUSER.SOURCE", "HELLO", "WORLD"),
                    blockMocks.datasetSessionNode
                );

                expect(errorMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("is read-only."));
                expect(copyMemberSpy).toHaveBeenCalledTimes(2);
                expect(copyMemberSpy).toHaveBeenCalledWith(
                    { dsn: "IBMUSER.SOURCE", member: "HELLO" },
                    { dsn: "IBMUSER.JCL", member: "HELLO" },
                    { replace: true }
                );
            });

            it("pastes a PDS with read-only member names into a PDS without member rules", async () => {
                runProgress();
                vi.spyOn(Gui, "showInputBox").mockResolvedValue("IBMUSER.JCL.BACKUP");
                vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValue("replace");
                const copyMemberSpy = mockMvsApi("copyDataSetMember");

                await DatasetActions.copyPartitionedDatasets(
                    pdsClipboard(blockMocks.imperativeProfile.name, "IBMUSER.JCL", "PRODJOB"),
                    blockMocks.datasetSessionNode
                );

                expect(errorMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("is read-only."));
                expect(copyMemberSpy).toHaveBeenCalledTimes(1);
            });

            it("skips a PDS with a read-only member and continues with the next PDS", async () => {
                runProgress();
                const profileName = blockMocks.imperativeProfile.name;
                vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("IBMUSER.JCL").mockResolvedValueOnce("IBMUSER.COPY.JCL");
                vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValue("replace");
                const copyMemberSpy = mockMvsApi("copyDataSetMember");

                await DatasetActions.copyPartitionedDatasets(
                    [...pdsClipboard(profileName, "IBMUSER.SOURCE", "PRODJOB"), ...pdsClipboard(profileName, "IBMUSER.CNTL", "HELLO")],
                    blockMocks.datasetSessionNode
                );

                expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
                expect(copyMemberSpy).toHaveBeenCalledTimes(1);
                expect(copyMemberSpy).toHaveBeenCalledWith(
                    { dsn: "IBMUSER.CNTL", member: "HELLO" },
                    { dsn: "IBMUSER.COPY.JCL", member: "HELLO" },
                    { replace: true }
                );
            });

            describe("from another profile", () => {
                beforeEach(() => {
                    const sshProfile = { ...blockMocks.imperativeProfile, name: "ssh" };
                    vi.spyOn(Profiles, "getInstance").mockReturnValue({ allProfiles: [blockMocks.imperativeProfile, sshProfile] } as any);
                    runProgress();
                    vi.spyOn(Gui, "showInputBox").mockResolvedValue("IBMUSER.JCL");
                });

                it("does not copy the PDS across systems when one of its members would be read-only", async () => {
                    const copyCrossLparSpy = mockMvsApi("copyDataSetCrossLpar");
                    const determineReplacementSpy = vi.spyOn(DatasetActions, "determineReplacement");

                    await DatasetActions.copyPartitionedDatasets(
                        pdsClipboard("ssh", "IBMUSER.SOURCE", "HELLO", "PRODJOB"),
                        blockMocks.datasetSessionNode
                    );

                    expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
                    expect(determineReplacementSpy).not.toHaveBeenCalled();
                    expect(copyCrossLparSpy).not.toHaveBeenCalled();
                });

                it("does not copy any members one by one when one of them would be read-only", async () => {
                    (blockMocks.mvsApi as any).copyDataSetCrossLpar = undefined;
                    const createMemberSpy = mockMvsApi("createDataSetMember");
                    const writeFileSpy = vi.spyOn(DatasetFSProvider.instance, "writeFile");
                    const determineReplacementSpy = vi.spyOn(DatasetActions, "determineReplacement");

                    await DatasetActions.copyPartitionedDatasets(
                        pdsClipboard("ssh", "IBMUSER.SOURCE", "HELLO", "PRODJOB"),
                        blockMocks.datasetSessionNode
                    );

                    expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL(PRODJOB) is read-only.");
                    expect(determineReplacementSpy).not.toHaveBeenCalled();
                    expect(createMemberSpy).not.toHaveBeenCalled();
                    expect(writeFileSpy).not.toHaveBeenCalled();
                });

                it("copies the PDS across systems when its members would all be writable", async () => {
                    const copyCrossLparSpy = mockMvsApi("copyDataSetCrossLpar");
                    vi.spyOn(DatasetActions, "determineReplacement").mockResolvedValue("replace");

                    await DatasetActions.copyPartitionedDatasets(
                        pdsClipboard("ssh", "IBMUSER.SOURCE", "HELLO", "WORLD"),
                        blockMocks.datasetSessionNode
                    );

                    expect(errorMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("is read-only."));
                    expect(copyCrossLparSpy).toHaveBeenCalledWith(
                        "IBMUSER.JCL",
                        undefined,
                        expect.objectContaining({ replace: true }),
                        expect.anything()
                    );
                });
            });
        });
    });
});
