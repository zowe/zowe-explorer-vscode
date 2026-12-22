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

import { it, Mock, MockInstance } from "vitest";
import * as vscode from "vscode";
import * as fs from "fs";
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import {
    createInstanceOfProfile,
    createIProfile,
    createISession,
    createISessionWithoutCredentials,
    createQuickPickContent,
    createTreeView,
    createWorkspaceConfiguration,
    createPersistentConfig,
    createValidIProfile,
    createInstanceOfProfileInfo,
    createGetConfigMock,
    createTreeProviders,
    createMockNode,
} from "../../../__mocks__/mockCreators/shared";
import { createDatasetSessionNode, createDatasetTree, createDatasetFavoritesNode } from "../../../__mocks__/mockCreators/datasets";
import {
    PersistenceSchemaEnum,
    ProfilesCache,
    imperative,
    Gui,
    Validation,
    NavigationTreeItem,
    FsAbstractUtils,
    ZoweVsCodeExtension,
    DsType,
    Paginator,
} from "@zowe/zowe-explorer-api";
import { Constants, JwtCheckResult } from "../../../../src/configuration/Constants";
import { ZoweLocalStorage } from "../../../../src/tools/ZoweLocalStorage";
import { Profiles } from "../../../../src/configuration/Profiles";
import { SettingsConfig } from "../../../../src/configuration/SettingsConfig";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { IconGenerator } from "../../../../src/icons/IconGenerator";
import { FilterDescriptor, FilterItem } from "../../../../src/management/FilterManagement";
import { ReadOnlyManagement } from "../../../../src/management/ReadOnlyManagement";
import { ZoweLogger } from "../../../../src/tools/ZoweLogger";
import { ZowePersistentFilters } from "../../../../src/tools/ZowePersistentFilters";
import { DatasetFSProvider } from "../../../../src/trees/dataset/DatasetFSProvider";
import { DatasetTree } from "../../../../src/trees/dataset/DatasetTree";
import { ZoweDatasetNode } from "../../../../src/trees/dataset/ZoweDatasetNode";
import { SharedActions } from "../../../../src/trees/shared/SharedActions";
import { SharedTreeProviders } from "../../../../src/trees/shared/SharedTreeProviders";
import { SharedUtils } from "../../../../src/trees/shared/SharedUtils";
import { MockedProperty, mocked } from "../../../__mocks__/mockUtils";
import { bindMvsApi, createMvsApi } from "../../../__mocks__/mockCreators/api";
import { AuthUtils } from "../../../../src/utils/AuthUtils";
import { IZoweDatasetTreeNode } from "../../../../../zowe-explorer-api/src/tree/IZoweTreeNode";
import { ZoweScheme } from "../../../../../zowe-explorer-api/src/fs/types/abstract";
import { Sorting } from "../../../../../zowe-explorer-api/src/tree";
import { IconUtils } from "../../../../src/icons/IconUtils";
import { SharedContext } from "../../../../src/trees/shared/SharedContext";
import { ZoweTreeProvider } from "../../../../src/trees/ZoweTreeProvider";
import { FavoritePersistenceUtils } from "../../../../src/utils/FavoritePersistenceUtils";
import { ProfileRenameGuard } from "../../../../src/utils/ProfileRenameGuard";
import { TreeViewUtils } from "../../../../src/utils/TreeViewUtils";
import { Definitions } from "../../../../src/configuration/Definitions";

vi.mock("fs");
vi.mock("util");

function createGlobalMocks() {
    const globalMocks = {
        testProfileLoaded: createValidIProfile(),
        mockProfileInstance: null,
        mockShowWarningMessage: vi.fn(),
        mockProfileInfo: createInstanceOfProfileInfo(),
        mockProfilesCache: new ProfilesCache(imperative.Logger.getAppLogger()),
        mockTreeProviders: createTreeProviders(),
        isUsingTokenAuth: vi.spyOn(AuthUtils, "isUsingTokenAuth").mockResolvedValue(false),
    };

    globalMocks.mockProfileInstance = createInstanceOfProfile(globalMocks.testProfileLoaded);

    Object.defineProperty(ZoweLocalStorage, "globalState", {
        value: {
            get: () => ({ persistence: true, favorites: [], history: [], sessions: ["zosmf"], searchHistory: [], fileHistory: [] }),
            update: vi.fn(),
            keys: () => [],
        },
        configurable: true,
    });
    Object.defineProperty(vscode.window, "createTreeView", {
        value: vi.fn().mockReturnValue({ onDidCollapseElement: vi.fn() }),
        configurable: true,
    });
    Object.defineProperty(Gui, "showMessage", { value: vi.fn(), configurable: true });
    Object.defineProperty(Gui, "setStatusBarMessage", { value: vi.fn().mockReturnValue({ dispose: vi.fn() }), configurable: true });
    Object.defineProperty(vscode.window, "showTextDocument", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.workspace, "getConfiguration", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.workspace, "openTextDocument", { value: vi.fn(), configurable: true });
    Object.defineProperty(Profiles, "getInstance", {
        value: vi.fn().mockReturnValue(globalMocks.mockProfileInstance),
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showQuickPick", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.window, "createQuickPick", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.window, "showInputBox", { value: vi.fn(), configurable: true });
    vi.spyOn(Gui, "showInputBox").mockImplementation((() => undefined) as any);
    vi.spyOn(zosfiles.Rename, "dataSet").mockImplementation(() => {});
    vi.spyOn(zosfiles.Rename, "dataSetMember").mockImplementation(() => {});
    Object.defineProperty(ZoweLogger, "log", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger.log, "debug", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger.log, "error", { value: vi.fn(), configurable: true });
    Object.defineProperty(fs, "unlinkSync", { value: vi.fn(), configurable: true });
    Object.defineProperty(fs, "existsSync", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode.commands, "executeCommand", { value: vi.fn(), configurable: true });
    Object.defineProperty(vscode, "ProgressLocation", {
        value: vi.fn().mockImplementation(() => {
            return {
                Notification: 15,
            };
        }),
        configurable: true,
    });
    Object.defineProperty(vscode, "ConfigurationTarget", {
        value: vi.fn().mockImplementation(() => {
            return {
                Global: 1,
                Workspace: 2,
                WorkspaceFolder: 3,
            };
        }),
        configurable: true,
    });
    Object.defineProperty(vscode.window, "withProgress", {
        value: vi.fn().mockImplementation((progLocation, callback) => {
            return callback();
        }),
        configurable: true,
    });
    Object.defineProperty(SettingsConfig, "getDirectValue", {
        value: createGetConfigMock({
            "zowe.automaticProfileValidation": true,
            "zowe.ds.default.sort": Sorting.DatasetSortOpts.Name,
        }),
    });
    Object.defineProperty(globalMocks.mockProfilesCache, "getConfigInstance", {
        value: vi.fn(() => {
            return { value: globalMocks.mockProfileInfo, configurable: true };
        }),
    });
    vi.spyOn(zosfiles.Download, "dataSet").mockResolvedValue({
        success: true,
        commandResponse: null,
        apiResponse: {
            etag: "123",
        },
    });
    Object.defineProperty(Gui, "warningMessage", {
        value: globalMocks.mockShowWarningMessage,
        configurable: true,
    });
    Object.defineProperty(Constants, "PROFILES_CACHE", { value: globalMocks.mockProfileInstance!, configurable: true });
    Object.defineProperty(Gui, "errorMessage", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "error", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "debug", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "warn", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "info", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "trace", { value: vi.fn(), configurable: true });
    Object.defineProperty(ProfilesCache, "getProfileSessionWithVscProxy", { value: vi.fn().mockReturnValue(createISession()), configurable: true });
    vi.spyOn(ZoweTreeProvider.prototype, "checkCurrentProfile").mockResolvedValue({ status: "active", name: createIProfile().name! });
    return globalMocks;
}

describe("Dataset Tree Unit Tests - Initialisation", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            treeView,
            datasetSessionNode,
        };
    }

    it("Checking definition of the dataset tree", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        expect(testTree.mSessionNodes.map((node) => node.label)).toEqual(["Favorites", blockMocks.datasetSessionNode.label]);
        expect(testTree.getTreeView()).toEqual(blockMocks.treeView);
    });
});

describe("Dataset Tree Unit Tests - Function getTreeItem", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking function with PS Dataset", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const node = new ZoweDatasetNode({
            label: "IBMUSER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        expect(testTree.getTreeItem(node)).toBeInstanceOf(vscode.TreeItem);
    });
});
describe("Dataset Tree Unit tests - Function initializeFavChildNodeForProfile", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            imperativeProfile,
            session,
            datasetSessionNode,
        };
    }
    it("Checking function for PDS favorite", () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        globalMocks.mockProfileInstance.loadNamedProfile.mockReturnValue(blockMocks.imperativeProfile);
        const testTree = new DatasetTree();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const node = new ZoweDatasetNode({
            label: "IBMUSER.PUBLIC",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });
        node.resourceUri = blockMocks.datasetSessionNode.resourceUri?.with({
            path: `/${blockMocks.datasetSessionNode.label as string}/${node.label as string}`,
        });

        const favChildNodeForProfile = testTree.initializeFavChildNodeForProfile("IBMUSER.PUBLIC", Constants.DS_PDS_CONTEXT, favProfileNode);

        expect(favChildNodeForProfile).toEqual(node);
    });
    it("Checking function for sequential DS favorite", () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new DatasetTree();
        blockMocks.datasetSessionNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const node = new ZoweDatasetNode({
            label: "IBMUSER.PS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.DS_FAV_CONTEXT,
        });
        globalMocks.mockProfileInstance.loadNamedProfile.mockReturnValue(blockMocks.imperativeProfile);
        node.resourceUri = blockMocks.datasetSessionNode.resourceUri?.with({
            path: `/${blockMocks.datasetSessionNode.label as string}/${node.label as string}`,
        });
        node.command = { command: "vscode.open", title: "", arguments: [node.resourceUri] };

        const favChildNodeForProfile = testTree.initializeFavChildNodeForProfile(
            "IBMUSER.PS",
            Constants.DS_DS_CONTEXT,
            blockMocks.datasetSessionNode
        );

        expect(favChildNodeForProfile).toEqual(node);
    });
    it("Checking function for invalid context value", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new DatasetTree();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const showErrorMessageSpy = vi.spyOn(Gui, "errorMessage");
        testTree.initializeFavChildNodeForProfile("IBMUSER.BAD", "badContextValue", favProfileNode);

        expect(showErrorMessageSpy).toHaveBeenCalledTimes(1);
        showErrorMessageSpy.mockClear();
    });
});
describe("Dataset Tree Unit Tests - Function getChildren", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const profile = createInstanceOfProfile(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const mvsApi = createMvsApi(imperativeProfile);
        bindMvsApi(mvsApi);

        return {
            imperativeProfile,
            session,
            profile,
            datasetSessionNode,
            treeView,
            mvsApi,
        };
    }

    it("Checking function for root node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const favoriteSessionNode = new ZoweDatasetNode({ label: "Favorites", collapsibleState: vscode.TreeItemCollapsibleState.Collapsed });
        favoriteSessionNode.contextValue = Constants.FAVORITE_CONTEXT;
        const targetIcon = IconGenerator.getIconByNode(favoriteSessionNode);
        if (targetIcon) {
            favoriteSessionNode.iconPath = targetIcon.path;
        }

        const children = await testTree.getChildren();

        expect(favoriteSessionNode).toMatchObject(children[0]);
        expect(blockMocks.datasetSessionNode).toMatchObject(children[1]);
    });
    it("Checking function for session node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const writeFileMock = vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
        const spyOnDataSetsMatchingPattern = vi.spyOn(zosfiles.List, "dataSetsMatchingPattern").mockResolvedValue({
            success: true,
            commandResponse: null,
            apiResponse: [
                { dsname: "IBMUSER", dsorg: "PS" },
                { dsname: "IBMUSER.CA10", migr: "YES" },
                { dsname: "IBMUSER.CA11.SPFTEMP0.CNTL", dsorg: "PO" },
                { dsname: "IBMUSER.DDIR", dsorg: "PO" },
                { dsname: "IBMUSER.VS1", dsorg: "VS" },
                { dsname: "IBMUSER.VS1.INDEX", dsorg: "VS" },
                { dsname: "IBMUSER.VS1.DATA", dsorg: "VS" },
            ],
        });
        const testTree = new DatasetTree();
        blockMocks.datasetSessionNode.pattern = "test";
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].dirty = true;
        const sampleChildren: ZoweDatasetNode[] = [
            new ZoweDatasetNode({
                label: "IBMUSER",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testTree.mSessionNodes[1],
                profile: blockMocks.imperativeProfile,
            }),
            new ZoweDatasetNode({
                label: "IBMUSER.CA10",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testTree.mSessionNodes[1],
                profile: blockMocks.imperativeProfile,
                contextOverride: Constants.DS_MIGRATED_FILE_CONTEXT,
            }),
            new ZoweDatasetNode({
                label: "IBMUSER.CA11.SPFTEMP0.CNTL",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testTree.mSessionNodes[1],
                profile: blockMocks.imperativeProfile,
            }),
            new ZoweDatasetNode({
                label: "IBMUSER.DDIR",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testTree.mSessionNodes[1],
                profile: blockMocks.imperativeProfile,
            }),
            new ZoweDatasetNode({
                label: "IBMUSER.VS1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testTree.mSessionNodes[1],
                profile: blockMocks.imperativeProfile,
                contextOverride: Constants.VSAM_CONTEXT,
            }),
        ];
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(testTree);

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);
        expect(writeFileMock).toHaveBeenCalledWith(sampleChildren[0].resourceUri, DsType.Ps);
        expect(children.map((c) => c.label)).toEqual(sampleChildren.map((c) => c.label));
        expect(children).toEqual(sampleChildren);
        spyOnDataSetsMatchingPattern.mockRestore();
    });
    it("Checking function for session node with an imperative error", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const testError = new imperative.ImperativeError({ msg: "test" });
        const spyOnDataSetsMatchingPattern = vi.spyOn(zosfiles.List, "dataSetsMatchingPattern");
        spyOnDataSetsMatchingPattern.mockResolvedValue({
            success: true,
            commandResponse: null,
            apiResponse: [
                { dsname: "HLQ.USER", dsorg: "PS" },
                { dsname: "HLQ.USER.IMP.ERROR", error: testError },
                { dsname: "HLQ.USER.MIGRAT", dsorg: "PS", migr: "YES" },
            ],
        });
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        blockMocks.datasetSessionNode.pattern = "test";
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].dirty = true;
        const nodeOk = new ZoweDatasetNode({
            label: "HLQ.USER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        const nodeImpError = new ZoweDatasetNode({
            label: "HLQ.USER.IMP.ERROR",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.DS_FILE_ERROR_CONTEXT,
        });
        nodeImpError.command = { command: "zowe.placeholderCommand", title: "" };
        nodeImpError.errorDetails = testError;
        const nodeMigrated = new ZoweDatasetNode({
            label: "HLQ.USER.MIGRAT",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.DS_MIGRATED_FILE_CONTEXT,
        });
        nodeMigrated.wasPds = false;
        const sampleChildren: ZoweDatasetNode[] = [nodeOk, nodeImpError, nodeMigrated];
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(testTree);

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);
        expect(children.map((c) => c.label)).toEqual(sampleChildren.map((c) => c.label));
        expect(children).toEqual(sampleChildren);
        spyOnDataSetsMatchingPattern.mockRestore();
    });
    it("Checking that we fallback to old dataSet API if newer dataSetsMatchingPattern does not exist", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const mockMvsApi = ZoweExplorerApiRegister.getMvsApi(blockMocks.profile);
        Object.defineProperty(mockMvsApi, "dataSetsMatchingPattern", {
            value: undefined,
            writable: true,
            configurable: true,
        });
        Object.defineProperty(mockMvsApi, "getCount", {
            value: undefined,
            writable: true,
            configurable: true,
        });
        const getMvsApiMock = vi.fn();
        getMvsApiMock.mockReturnValue(mockMvsApi);
        ZoweExplorerApiRegister.getMvsApi = getMvsApiMock.bind(ZoweExplorerApiRegister);

        const spyOnDataSetsMatchingPattern = vi.spyOn(zosfiles.List, "dataSetsMatchingPattern");
        const spyOnDataSet = vi.spyOn(zosfiles.List, "dataSet");
        spyOnDataSet.mockResolvedValue({
            success: true,
            commandResponse: null,
            apiResponse: {
                items: [{ dsname: "HLQ.USER", dsorg: "PS" }],
            },
        });
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        blockMocks.datasetSessionNode.pattern = "test";
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].dirty = true;
        const sampleChildren: ZoweDatasetNode[] = [
            new ZoweDatasetNode({
                label: "HLQ.USER",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: testTree.mSessionNodes[1],
                profile: blockMocks.imperativeProfile,
            }),
        ];

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);
        expect(children.map((c) => c.label)).toEqual(sampleChildren.map((c) => c.label));
        expect(children).toEqual(sampleChildren);
        expect(spyOnDataSet).toHaveBeenCalled();
        expect(spyOnDataSetsMatchingPattern).not.toHaveBeenCalled();
        spyOnDataSet.mockRestore();
        spyOnDataSetsMatchingPattern.mockRestore();
    });
    it("Checking function for favorite node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mFavorites.push(favProfileNode);

        const children = await testTree.getChildren(testTree.mSessionNodes[0]);

        expect(children).toEqual([favProfileNode]);
    });
    it("Checking function for favorited node with no member pattern", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const profileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });
        profileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNode.memberPattern = undefined;
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mFavorites.push(profileNode);

        const children = await testTree.getChildren(testTree.mSessionNodes[0]);

        expect(children).toEqual([profileNode]);
    });
    it("Checking function for profile node in Favorites section", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const log = imperative.Logger.getAppLogger();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mFavorites.push(favProfileNode);
        const loadProfilesForFavoritesSpy = vi.spyOn(testTree, "loadProfilesForFavorites");

        await testTree.getChildren(favProfileNode);

        expect(loadProfilesForFavoritesSpy).toHaveBeenCalledWith(log, favProfileNode);
    });

    it("should skip NavigationTreeItem and add FILTER_SEARCH context to PDS member when memberPattern set", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();

        const parentNode = new ZoweDatasetNode({
            label: "A.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: blockMocks.imperativeProfile,
            session: blockMocks.session,
        });
        parentNode.memberPattern = "memb*";
        parentNode.contextValue = Constants.DS_PDS_CONTEXT;

        const navItem = new NavigationTreeItem("Next Page", "arrow-right", false, "zowe.dummyCommand", vi.fn());

        const pdsMemberNode = new ZoweDatasetNode({
            label: "MEMBER1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
            parentNode: parentNode,
            profile: blockMocks.imperativeProfile,
        });

        const regularDsNode = new ZoweDatasetNode({
            label: "REGULAR.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parentNode,
            profile: blockMocks.imperativeProfile,
        });
        regularDsNode.contextValue = Constants.DS_DS_CONTEXT;

        const childrenFromParent: any[] = [navItem, pdsMemberNode, regularDsNode];

        vi.spyOn(parentNode, "getChildren").mockResolvedValue(childrenFromParent);
        const withProfileSpy = vi.spyOn(SharedContext, "withProfile");

        const resultChildren = await testTree.getChildren(parentNode);
        expect(resultChildren).toHaveLength(3);

        const resultNavItem = resultChildren[0] as unknown as NavigationTreeItem;
        expect(resultNavItem).toBeInstanceOf(NavigationTreeItem);
        expect(resultNavItem.label).toBe("Next Page");
        expect(resultNavItem.contextValue).not.toContain(Constants.FILTER_SEARCH);

        // PDS member node should include FILTER_SEARCH on contextValue
        // (provides context on node to indicate that member was filtered by member pattern on PDS)
        const resultPdsMemberNode = resultChildren[1] as ZoweDatasetNode;
        expect(resultPdsMemberNode.label).toBe("MEMBER1");
        const expectedMemberContext = `${Constants.DS_MEMBER_CONTEXT}${Constants.FILTER_SEARCH}`;
        expect(resultPdsMemberNode.contextValue).toBe(expectedMemberContext);

        // Regular DS node contextValue should remain the same
        const resultRegularDsNode = resultChildren[2] as ZoweDatasetNode;
        expect(resultRegularDsNode.label).toBe("REGULAR.DS");
        expect(resultRegularDsNode.contextValue).toBe(Constants.DS_DS_CONTEXT);

        expect(withProfileSpy).toHaveBeenCalledTimes(2);
        expect(withProfileSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                label: "MEMBER1",
                contextValue: `${Constants.DS_MEMBER_CONTEXT}${Constants.FILTER_SEARCH}`,
            })
        );
        expect(withProfileSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                label: "REGULAR.DS",
                contextValue: Constants.DS_DS_CONTEXT,
            })
        );

        withProfileSpy.mockRestore();
        vi.restoreAllMocks();
    });
});
describe("Dataset Tree Unit Tests - Function loadProfilesForFavorites", () => {
    function createBlockMocks() {
        const log = imperative.Logger.getAppLogger();
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetFavoriteNode = createDatasetFavoritesNode();
        const mvsApi = createMvsApi(imperativeProfile);
        bindMvsApi(mvsApi);

        return {
            log,
            imperativeProfile,
            session,
            datasetFavoriteNode,
            treeView,
            mvsApi,
        };
    }

    it("Checking that loaded profile and session values are added to the profile grouping node in Favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const testTree = new DatasetTree();
        testTree.mFavorites.push(favProfileNode);
        const expectedFavProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });

        // Mock successful loading of profile/session
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    loadNamedProfile: vi.fn(() => {
                        return blockMocks.imperativeProfile;
                    }),
                    getBaseProfile: vi.fn(() => {
                        return blockMocks.imperativeProfile;
                    }),
                    checkCurrentProfile: vi.fn(() => {
                        return {
                            name: blockMocks.imperativeProfile.name,
                            status: "unverified",
                        };
                    }),
                    validProfile: Validation.ValidationType.VALID,
                };
            }),
        });
        Object.defineProperty(blockMocks.mvsApi, "getSession", {
            value: vi.fn(() => {
                return blockMocks.session;
            }),
        });

        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavProfileNode = testTree.mFavorites[0];

        expect(resultFavProfileNode).toEqual(expectedFavProfileNode);
    });
    it("Checking that error is handled if profile not successfully loaded for profile grouping node in Favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweDatasetNode({
            label: "badTestProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const testTree = new DatasetTree();
        testTree.mFavorites.push(favProfileNode);
        const showErrorMessageSpy = vi.spyOn(Gui, "errorMessage");
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    loadNamedProfile: vi.fn(() => {
                        throw new Error();
                    }),
                    getBaseProfile: vi.fn(() => {
                        return blockMocks.imperativeProfile;
                    }),
                };
            }),
        });
        mocked(Gui.errorMessage).mockResolvedValueOnce("Remove");
        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(showErrorMessageSpy).toHaveBeenCalledTimes(1);
        showErrorMessageSpy.mockClear();
    });
    it("Checking that favorite nodes with pre-existing profile/session values continue using those values", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favPdsNode = new ZoweDatasetNode({
            label: "favoritePds",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });
        const testTree = new DatasetTree();
        favProfileNode.children.push(favPdsNode);
        testTree.mFavorites.push(favProfileNode);
        const expectedFavPdsNode = new ZoweDatasetNode({
            label: "favoritePds",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });

        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavPdsNode = testTree.mFavorites[0].children[0];

        expect(resultFavPdsNode).toEqual(expectedFavPdsNode);
    });
    it("Checking that loaded profile/session from profile node in Favorites is inherited for child nodes", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favPdsNode = new ZoweDatasetNode({
            label: "favoritePds",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });
        const testTree = new DatasetTree();
        favProfileNode.children.push(favPdsNode);
        testTree.mFavorites.push(favProfileNode);
        const expectedFavPdsNode = new ZoweDatasetNode({
            label: "favoritePds",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });

        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavPdsNode = testTree.mFavorites[0].children[0];

        expect(resultFavPdsNode).toEqual(expectedFavPdsNode);
    });
    it("Checking that filesystem entry is created for favorited PDS that doesn't exist in filesystem", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favPdsNode = new ZoweDatasetNode({
            label: "favoritePds",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });
        const testTree = new DatasetTree();
        favProfileNode.children.push(favPdsNode);
        testTree.mFavorites.push(favProfileNode);

        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(false);
        const createDirectorySpy = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation(() => {});
        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(createDirectorySpy).toHaveBeenCalledWith(favPdsNode.resourceUri);
    });

    it("Checking that filesystem entry is created for favorited DS that doesn't exist in filesystem", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favDsNode = new ZoweDatasetNode({
            label: "favoriteDs",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.DS_FAV_CONTEXT,
        });
        const testTree = new DatasetTree();
        favProfileNode.children.push(favDsNode);
        testTree.mFavorites.push(favProfileNode);

        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(false);
        const createEntrySpy = vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation(() => undefined as any);
        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(createEntrySpy).toHaveBeenCalledWith(favDsNode.resourceUri, DsType.Ps);
    });

    it("Checking that no API requests are made when seeding filesystem entries for favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoriteNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favPdsNode = new ZoweDatasetNode({
            label: "favoritePds",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });
        const favDsNode = new ZoweDatasetNode({
            label: "favoriteDs",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.DS_FAV_CONTEXT,
        });
        const testTree = new DatasetTree();
        favProfileNode.children.push(favPdsNode, favDsNode);
        testTree.mFavorites.push(favProfileNode);

        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation(() => {});
        vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation(() => undefined as any);
        // `vscode.workspace.fs` routes through the FS provider, which makes API requests to the remote system
        const fsWriteFileSpy = vi.spyOn(vscode.workspace.fs, "writeFile");
        const fsCreateDirectorySpy = vi.spyOn(vscode.workspace.fs, "createDirectory");
        const uploadSpy = vi.spyOn(blockMocks.mvsApi, "uploadFromBuffer");

        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);

        expect(fsWriteFileSpy).not.toHaveBeenCalled();
        expect(fsCreateDirectorySpy).not.toHaveBeenCalled();
        expect(uploadSpy).not.toHaveBeenCalled();
    });
});
describe("Dataset Tree Unit Tests - Function getParent", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking function on the root node", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const parentNode = testTree.getParent(blockMocks.datasetSessionNode);

        expect(parentNode).toBeUndefined();
    });
    it("Checking function on the non-root node", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "IBMUSER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });

        expect(testTree.getParent(node)).toMatchObject(blockMocks.datasetSessionNode);
    });
});
describe("Dataset Tree Unit Tests - Function getSearchHistory", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();

        testTree.addSearchHistory("testHistory");

        expect(testTree.getSearchHistory()).toEqual(["testHistory"]);
    });
});

describe("Dataset Tree Unit Tests - Functions addSearchedKeywordHistory and getSearchedKeywordHistory", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();

        testTree.addSearchedKeywordHistory("testHistory");

        expect(testTree.getSearchedKeywordHistory()).toEqual(["testHistory"]);
    });
});

describe("Dataset Tree Unit Tests - Function removeSearchedKeywordHistory", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();

        testTree.addSearchedKeywordHistory("testHistory");
        expect(testTree.getSearchedKeywordHistory()).toEqual(["testHistory"]);
        testTree.removeSearchedKeywordHistory("testHistory");
        expect(testTree.getSearchedKeywordHistory()).toEqual([]);
    });
});

describe("Dataset Tree Unit Tests - Function addFileHistory", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();

        testTree.addFileHistory("testFileHistory");

        expect(testTree.getFileHistory()).toEqual(["TESTFILEHISTORY"]);
    });
});
describe("Dataset Tree Unit Tests - Function removeFileHistory", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();

        testTree.addFileHistory("testFileHistory");
        expect(testTree.getFileHistory()).toEqual(["TESTFILEHISTORY"]);
        testTree.removeFileHistory("testFileHistory");
        expect(testTree.getFileHistory()).toEqual([]);
    });
});
describe("Dataset Tree Unit Tests - Function addSession", () => {
    function createBlockMocks() {
        const newMocks = {
            log: imperative.Logger.getAppLogger(),
            session: createISession(),
            imperativeProfile: createIProfile(),
            treeView: createTreeView(),
            testDatasetTree: null,
            datasetSessionNode: null,
            profile: null,
            mockResetValidation: vi.fn(),
            mockDefaultProfile: vi.fn(),
            mockLoadNamedProfile: vi.fn(),
            mockValidationSetting: vi.fn(),
            mockAddSingleSession: vi.fn(),
            mockDisableValidationContext: vi.fn(),
            mockEnableValidationContext: vi.fn(),
            mockLoadDefaultProfile: vi.fn(),
            mockProfileInstance: null,
            mockMPersistence: ZowePersistentFilters,
            mockGetConfiguration: vi.fn(),
            mockPersistenceSchema: createPersistentConfig(),
        };

        newMocks.datasetSessionNode = createDatasetSessionNode(newMocks.session, newMocks.imperativeProfile);
        newMocks.testDatasetTree = createDatasetTree(newMocks.datasetSessionNode, newMocks.treeView);

        // Profile instance mocks
        newMocks.mockProfileInstance = createInstanceOfProfile(newMocks.imperativeProfile);
        newMocks.mockLoadNamedProfile.mockReturnValue(newMocks.imperativeProfile);
        newMocks.mockProfileInstance.loadNamedProfile = newMocks.mockLoadNamedProfile;
        newMocks.mockLoadDefaultProfile.mockReturnValue(newMocks.imperativeProfile);
        newMocks.mockProfileInstance.getDefaultProfile = newMocks.mockLoadDefaultProfile;
        newMocks.mockProfileInstance.enableValidationContext = newMocks.mockEnableValidationContext;
        newMocks.mockProfileInstance.disableValidationContext = newMocks.mockDisableValidationContext;
        newMocks.mockProfileInstance.validProfile = Validation.ValidationType.VALID;
        newMocks.mockProfileInstance.allProfiles = vi.fn().mockReturnValue([newMocks.imperativeProfile]);

        return newMocks;
    }
    it("Checking successful adding of session", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        vi.spyOn(testTree, "addSingleSession").mockImplementation((() => undefined) as any);
        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue({
            ds: {
                addSingleSession: vi.fn(),
                mSessionNodes: [blockMocks.datasetSessionNode],
                setStatusForSession: vi.fn(),
                refresh: vi.fn(),
            } as any,
            uss: {
                addSingleSession: vi.fn(),
                mSessionNodes: [blockMocks.datasetSessionNode],
                setStatusForSession: vi.fn(),
                refresh: vi.fn(),
            } as any,
            jobs: {
                addSingleSession: vi.fn(),
                mSessionNodes: [blockMocks.datasetSessionNode],
                setStatusForSession: vi.fn(),
                refresh: vi.fn(),
            } as any,
        } as any);

        await testTree.addSession(blockMocks.imperativeProfile.name);
        expect(testTree.mSessionNodes[1].label).toBe(blockMocks.imperativeProfile.name);
    });

    it("Checking successful adding of session with disabled validation", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = createDatasetTree(blockMocks.datasetSessionNode, blockMocks.treeView);
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        Object.defineProperty(testTree.mPersistence, "getSessions", {
            value: vi.fn(() => {
                return ["sestest", "profile1", "profile2"];
            }),
        });

        blockMocks.mockProfileInstance.validationSetting = blockMocks.mockValidationSetting.mockReturnValueOnce(false);

        testTree.addSession(blockMocks.imperativeProfile.name);
        expect(testTree.mSessionNodes[1].label).toBe(blockMocks.imperativeProfile.name);
    });

    it("Checking successful adding of session without sessname passed", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = createDatasetTree(blockMocks.datasetSessionNode, blockMocks.treeView);
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mPersistence.push(blockMocks.imperativeProfile.name);

        testTree.addSession();
        expect(testTree.mSessionNodes[1].label).toBe(blockMocks.imperativeProfile.name);
    });

    it("Checking failed attempt to add a session due to the missing profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        vi.spyOn(Profiles.getInstance(), "loadNamedProfile").mockReturnValueOnce(null);

        await testTree.addSession("fake");

        expect(testTree.mSessionNodes[1]).not.toBeDefined();
    });

    it("Checking successful adding of session with profile type passed", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes = [
            {
                label: {
                    toString: () => "test",
                },
                getProfileName: () => "sestest",
            } as any,
        ];
        vi.spyOn((testTree as any).mPersistence, "getSessions").mockReturnValue(["sestest"]);
        vi.spyOn(Profiles.getInstance(), "fetchAllProfiles").mockReturnValue(Promise.resolve([blockMocks.imperativeProfile]));
        vi.spyOn(SharedActions, "resetValidationSettings").mockImplementation((() => undefined) as any);

        await expect(testTree.addSession({ profileType: "test" })).resolves.not.toThrow();
    });
});

describe("Dataset Tree Unit Tests - Function addSingleSession", () => {
    function createBlockMocks() {
        const newMocks = {
            mockProfilesInstance: null,
            testProfile: createIProfile(),
            testBaseProfile: createValidIProfile(),
            testCombinedProfile: createValidIProfile(),
            testSession: createISession(),
            testUSSNode: null,
            testTree: null,
            profilesForValidation: { status: "active", name: "fake" },
        };

        newMocks.testBaseProfile.profile.tokenType = "tokenType";
        newMocks.testBaseProfile.profile.tokenValue = "testTokenValue";
        newMocks.testCombinedProfile.profile.tokenType = "tokenType";
        newMocks.testCombinedProfile.profile.tokenValue = "testTokenValue";
        newMocks.mockProfilesInstance = createInstanceOfProfile(newMocks.testProfile);
        newMocks.mockProfilesInstance.getBaseProfile.mockResolvedValue(newMocks.testBaseProfile);
        newMocks.mockProfilesInstance.loadNamedProfile.mockReturnValue(newMocks.testProfile);
        newMocks.mockProfilesInstance.allProfiles = [newMocks.testProfile, { name: "firstName" }, { name: "secondName" }];
        newMocks.testTree = new DatasetTree();
        const datasetSessionTestNode = createDatasetSessionNode(newMocks.testSession, newMocks.testProfile);
        newMocks.testTree.mSessionNodes.push(datasetSessionTestNode);
        mocked(Profiles.getInstance).mockReturnValue(newMocks.mockProfilesInstance);

        return newMocks;
    }

    it("Tests that addSingleSession doesn't add the session again, if it was already added", async () => {
        await createGlobalMocks();
        const blockMocks = await createBlockMocks();

        await blockMocks.testTree.addSingleSession(blockMocks.testProfile);

        expect(blockMocks.testTree.mSessionNodes.length).toEqual(2);
    });

    it("Tests that addSingleSession skips adding the session, if API is not registered", async () => {
        await createGlobalMocks();
        const blockMocks = await createBlockMocks();

        blockMocks.testTree.mSessionNodes.pop();
        const zoweLoggerWarnSpy = vi.spyOn(ZoweLogger, "warn");

        // Mock the API register so that registeredMvsApiTypes is empty
        const mockApiRegister = ZoweExplorerApiRegister.getInstance();
        vi.spyOn(mockApiRegister, "registeredMvsApiTypes").mockReturnValueOnce([]);

        await blockMocks.testTree.addSingleSession(blockMocks.testProfile);

        expect(blockMocks.testTree.mSessionNodes.length).toEqual(1);
        expect(zoweLoggerWarnSpy).toHaveBeenCalledWith(expect.stringContaining("MVS API is not registered"));
    });

    it("Tests that addSingleSession adds type info to the session", async () => {
        const dsTree = new DatasetTree();
        const profile1 = await createIProfile();

        profile1.name = "test1Profile";

        await dsTree.addSingleSession(profile1);

        const sessionNode = dsTree.mSessionNodes.find((tNode) => tNode.label?.toString() === profile1.name);

        expect(sessionNode).toBeDefined();

        const context = sessionNode?.contextValue;
        expect(context).toContain("_type=zosmf");
    });

    it("Tests that addSingleSession successfully adds a session", async () => {
        await createGlobalMocks();
        const blockMocks = await createBlockMocks();

        blockMocks.testTree.mSessionNodes.pop();
        blockMocks.testSession.ISession.tokenType = blockMocks.testBaseProfile.profile.tokenType;
        blockMocks.testSession.ISession.tokenValue = blockMocks.testBaseProfile.profile.tokenValue;

        // Mock the USS API so that getSession returns the correct value
        const mockMvsApi = {
            getSession: vi.fn().mockReturnValue(blockMocks.testSession),
        } as any;
        vi.spyOn(ZoweExplorerApiRegister as any, "getMvsApi").mockReturnValue(mockMvsApi);

        await blockMocks.testTree.addSingleSession(blockMocks.testProfile);

        expect(blockMocks.testTree.mSessionNodes.length).toEqual(2);
        expect(blockMocks.testTree.mSessionNodes[1].profile.name).toEqual(blockMocks.testProfile.name);
    });

    it("should log the error if the error includes the hostname", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const mockMvsApi = {
            getSession: vi.fn().mockImplementationOnce(() => {
                throw new Error("test error hostname:sample.com");
            }),
        } as any;
        vi.spyOn(ZoweExplorerApiRegister as any, "getMvsApi").mockReturnValue(mockMvsApi);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "registeredMvsApiTypes").mockReturnValueOnce([undefined]);
        const zoweLoggerErrorSpy = vi.spyOn(ZoweLogger, "error");
        expect(blockMocks.testTree.addSingleSession({ name: "test1234" }));
        expect(zoweLoggerErrorSpy).toHaveBeenCalledTimes(1);
    });

    it("should call 'errorHandling()' if the error does not include the hostname", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const mockMvsApi = {
            getSession: vi.fn().mockImplementationOnce(() => {
                throw new Error("test error");
            }),
        } as any;
        vi.spyOn(ZoweExplorerApiRegister as any, "getMvsApi").mockReturnValue(mockMvsApi);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "registeredMvsApiTypes").mockReturnValueOnce([undefined]);
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling");
        expect(blockMocks.testTree.addSingleSession({ name: "test1234" }));
        expect(errorHandlingSpy).toHaveBeenCalledTimes(1);
    });
});

describe("Dataset Tree Unit Tests - Function addFavorite", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const profile = createInstanceOfProfile(imperativeProfile);
        const fspStat = vi.spyOn(DatasetFSProvider.instance, "stat").mockReturnValue({
            etag: "123ABC",
        } as any);

        return {
            session,
            datasetSessionNode,
            treeView,
            profile,
            imperativeProfile,
            fspStat,
        };
    }

    it("Checking adding of PS Dataset node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });

        await testTree.addFavorite(node);

        expect(testTree.mFavorites[0].label).toBe(blockMocks.datasetSessionNode.label?.toString());
        expect(testTree.mFavorites[0].contextValue).toBe(Constants.FAV_PROFILE_CONTEXT);
        expect(testTree.mFavorites[0].children[0].label).toBe(node.label?.toString());
        expect(testTree.mFavorites[0].children[0].contextValue).toBe(Constants.DS_DS_CONTEXT + Constants.FAV_SUFFIX);
    });
    it("Checking adding of PDS Dataset node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        node.contextValue = Constants.DS_PDS_CONTEXT;

        await testTree.addFavorite(node);

        expect(testTree.mFavorites[0].label).toBe(blockMocks.datasetSessionNode.label?.toString());
        expect(testTree.mFavorites[0].contextValue).toBe(Constants.FAV_PROFILE_CONTEXT);
        expect(testTree.mFavorites[0].children[0].label).toBe(node.label?.toString());
        expect(testTree.mFavorites[0].children[0].contextValue).toBe(Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX);
    });
    it("Checking adding of PDS Member node - adds PDS with favoritedMemberNames", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        const child = new ZoweDatasetNode({ label: "Child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        child.contextValue = Constants.DS_MEMBER_CONTEXT;

        await testTree.addFavorite(child);

        expect(testTree.mFavorites[0].label).toBe(blockMocks.datasetSessionNode.label?.toString());
        expect(testTree.mFavorites[0].contextValue).toBe(Constants.FAV_PROFILE_CONTEXT);
        expect(testTree.mFavorites[0].children[0].label).toBe(parent.label?.toString());
        expect(testTree.mFavorites[0].children[0].contextValue).toBe(Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX);
        // Verify favoritedMemberNames is set for the specific member
        const favPds = testTree.mFavorites[0].children[0] as ZoweDatasetNode;
        expect(favPds.favoritedMemberNames).toEqual(["Child"]);
        expect(favPds.description).toBeUndefined();
    });
    it("Checking adding a second member to the same PDS favorite appends to favoritedMemberNames", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        const child1 = new ZoweDatasetNode({ label: "MEMBER1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        const child2 = new ZoweDatasetNode({ label: "MEMBER2", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        child1.contextValue = Constants.DS_MEMBER_CONTEXT;
        child2.contextValue = Constants.DS_MEMBER_CONTEXT;

        await testTree.addFavorite(child1);
        await testTree.addFavorite(child2);

        // Should still have only one PDS node in favorites
        expect(testTree.mFavorites[0].children.length).toBe(1);
        const favPds = testTree.mFavorites[0].children[0] as ZoweDatasetNode;
        expect(favPds.favoritedMemberNames).toEqual(["MEMBER1", "MEMBER2"]);
        expect(favPds.description).toBeUndefined();
    });
    it("Checking adding a duplicate member shows a message", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        const child = new ZoweDatasetNode({ label: "MEMBER1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        child.contextValue = Constants.DS_MEMBER_CONTEXT;

        await testTree.addFavorite(child);
        await testTree.addFavorite(child);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("Member MEMBER1 is already in favorites");
    });
    it("Checking member added to PDS that is already entirely favorited shows PDS message", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        const child = new ZoweDatasetNode({ label: "MEMBER1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        child.contextValue = Constants.DS_MEMBER_CONTEXT;

        // First, add the entire PDS to favorites
        await testTree.addFavorite(parent);
        // Then try to add a member of that PDS
        await testTree.addFavorite(child);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("PDS already in favorites");
    });
    it("Checking adding of Session node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = "test";

        await testTree.addFavorite(testTree.mSessionNodes[1]);

        expect(testTree.mFavorites[0].label).toBe(blockMocks.datasetSessionNode.label?.toString());
        expect(testTree.mFavorites[0].contextValue).toBe(Constants.FAV_PROFILE_CONTEXT);
        expect(testTree.mFavorites[0].children[0].label).toBe(testTree.mSessionNodes[1].pattern);
        expect(testTree.mFavorites[0].children[0].contextValue).toBe(Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX);
    });
    it("Checking attempt to add a duplicate node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });

        await testTree.addFavorite(node);
        await testTree.addFavorite(node);

        expect(testTree.mFavorites[0].children.map((entry) => entry.label)).toEqual([node.label?.toString()]);
    });
    it("Checking attempt to add a member of favorite PDS", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        const child = new ZoweDatasetNode({ label: "Child", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        child.contextValue = Constants.DS_MEMBER_CONTEXT;

        // Set up the favorites tree with the PDS so the lookup finds it
        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const favPds = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: profileNodeInFavs,
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        await testTree.addFavorite(child);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("PDS already in favorites");
    });
    it("Checking adding entire PDS when member favorites already exist upgrades to full PDS favorite", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        const child = new ZoweDatasetNode({ label: "MEMBER1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        child.contextValue = Constants.DS_MEMBER_CONTEXT;

        await testTree.addFavorite(child);
        const favPds = testTree.mFavorites[0].children[0] as ZoweDatasetNode;

        expect(favPds.favoritedMemberNames).toEqual(["MEMBER1"]);

        // Now add the entire PDS - should upgrade to full PDS favorite
        await testTree.addFavorite(parent);

        expect(favPds.favoritedMemberNames).toBeUndefined();
        expect(favPds.description).toBeUndefined();
        expect(testTree.mFavorites[0].children.length).toBe(1);
    });
    it("Checking addFavorite updates PDS node context in search tree with _fav", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const pdsNode = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT;
        testTree.mSessionNodes[1].children = [pdsNode];

        expect(SharedContext.isFavorite(pdsNode)).toBe(false);

        await testTree.addFavorite(pdsNode);

        expect(SharedContext.isFavorite(pdsNode)).toBe(true);
        expect(pdsNode.contextValue).toContain(Constants.FAV_SUFFIX);
    });
    it("Checking addFavorite updates DS node context in search tree with _fav", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const dsNode = new ZoweDatasetNode({
            label: "MY.SEQ.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        dsNode.contextValue = Constants.DS_DS_CONTEXT;
        testTree.mSessionNodes[1].children = [dsNode];

        expect(SharedContext.isFavorite(dsNode)).toBe(false);

        await testTree.addFavorite(dsNode);

        expect(SharedContext.isFavorite(dsNode)).toBe(true);
        expect(dsNode.contextValue).toContain(Constants.FAV_SUFFIX);
    });
    it("Checking addFavorite updates VSAM node context in search tree with _fav", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const vsamNode = new ZoweDatasetNode({
            label: "MY.VSAM.CLUSTER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        vsamNode.contextValue = Constants.VSAM_CONTEXT;
        testTree.mSessionNodes[1].children = [vsamNode];

        expect(SharedContext.isFavorite(vsamNode)).toBe(false);

        await testTree.addFavorite(vsamNode);

        expect(SharedContext.isFavorite(vsamNode)).toBe(true);
        expect(vsamNode.contextValue).toContain(Constants.FAV_SUFFIX);
    });
    it("Checking addFavorite updates session node context with _filterFav when saving search", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = "HLQ.*";

        expect(testTree.mSessionNodes[1].contextValue).not.toContain(Constants.FILTER_SAVED);

        await testTree.addFavorite(testTree.mSessionNodes[1]);

        expect(testTree.mSessionNodes[1].contextValue).toContain(Constants.FILTER_SAVED);
        expect(SharedContext.isFavorite(testTree.mSessionNodes[1])).toBe(false);
    });
    it("Checking addFavorite does not add _fav to a filtered PDS in the session tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create an unfiltered PDS node for favoriting
        const pdsNode = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT;

        // Create a filtered version of the same PDS in the session tree
        const filteredPdsNode = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        filteredPdsNode.contextValue = Constants.DS_PDS_CONTEXT + Constants.FILTER_SEARCH;

        // Session tree has the filtered PDS
        testTree.mSessionNodes[1].children = [filteredPdsNode];

        await testTree.addFavorite(pdsNode);

        expect(SharedContext.isFavorite(filteredPdsNode)).toBe(false);
        expect(filteredPdsNode.contextValue).not.toContain(Constants.FAV_SUFFIX);
    });
});
describe("Dataset Tree Unit Tests - Function removeFavorite", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking removeFavorite when starting with more than one favorite for the profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node1 = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        const node2 = new ZoweDatasetNode({
            label: "Dataset2",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        const removeFavProfileSpy = vi.spyOn(testTree, "removeFavProfile");

        // We're breaking rule 1 function call per 1 it block, but there's no over proper way to verify the functionality
        // First we need to have the item and be sure that it's properly added to have legit removal operation
        await testTree.addFavorite(node1);
        await testTree.addFavorite(node2);
        const profileNodeInFavs = testTree.mFavorites[0];
        expect(profileNodeInFavs.children[0].label).toBe(node1.label?.toString());
        expect(profileNodeInFavs.children[1].label).toBe(node2.label?.toString());

        // Actual test
        await testTree.removeFavorite(profileNodeInFavs.children[0]);
        expect(removeFavProfileSpy).not.toHaveBeenCalled();
        expect(profileNodeInFavs.children.length).toBe(1);
        expect(profileNodeInFavs.children[0].label).toBe(node2.label?.toString());
    });
    it("Checking removeFavorite when starting with only one favorite for the profile", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });

        const removeFavProfileSpy = vi.spyOn(testTree, "removeFavProfile");

        // We're breaking rule 1 function call per 1 it block, but there's no over proper way to verify the functionality
        // First we need to have the item and be sure that it's properly added to have legit removal operation
        await testTree.addFavorite(node);
        const profileNodeInFavs = testTree.mFavorites[0];
        expect(profileNodeInFavs.children[0].label).toBe(node.label?.toString());
        await testTree.removeFavorite(profileNodeInFavs.children[0]);
        expect(removeFavProfileSpy).toHaveBeenCalledWith(profileNodeInFavs.label, false);
        expect(testTree.mFavorites.length).toBe(0);
    });

    it("Checking removeFavorite when calling with a node that is not favorited", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });

        const updateFavoritesSpy = vi.spyOn(testTree, "updateFavorites");
        const removeFavoriteSpy = vi.spyOn(testTree, "removeFavorite");

        await testTree.removeFavorite(node);
        expect(removeFavoriteSpy).toHaveReturned();
        expect(updateFavoritesSpy).not.toHaveBeenCalled();
    });

    it("Checking removeFavorite for a member from a favorited PDS with multiple members", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        const child1 = new ZoweDatasetNode({ label: "MEMBER1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        const child2 = new ZoweDatasetNode({ label: "MEMBER2", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        child1.contextValue = Constants.DS_MEMBER_CONTEXT;
        child2.contextValue = Constants.DS_MEMBER_CONTEXT;

        await testTree.addFavorite(child1);
        await testTree.addFavorite(child2);

        const profileNodeInFavs = testTree.mFavorites[0];
        const favPds = profileNodeInFavs.children[0] as ZoweDatasetNode;

        expect(favPds.favoritedMemberNames).toEqual(["MEMBER1", "MEMBER2"]);

        const favMember1 = new ZoweDatasetNode({
            label: "MEMBER1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favPds,
        });
        favMember1.contextValue = Constants.DS_MEMBER_CONTEXT;

        await testTree.removeFavorite(favMember1);

        expect(favPds.favoritedMemberNames).toEqual(["MEMBER2"]);
        expect(favPds.description).toBeUndefined();
        expect(profileNodeInFavs.children.length).toBe(1);
    });

    it("Checking removeFavorite for the last member removes the entire PDS from favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        const child = new ZoweDatasetNode({ label: "MEMBER1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        child.contextValue = Constants.DS_MEMBER_CONTEXT;

        await testTree.addFavorite(child);

        const profileNodeInFavs = testTree.mFavorites[0];
        const favPds = profileNodeInFavs.children[0] as ZoweDatasetNode;

        // Create a member node inside the favorited PDS to remove
        const favMember = new ZoweDatasetNode({
            label: "MEMBER1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favPds,
        });
        favMember.contextValue = Constants.DS_MEMBER_CONTEXT;

        const removeFavProfileSpy = vi.spyOn(testTree, "removeFavProfile");
        await testTree.removeFavorite(favMember);

        expect(removeFavProfileSpy).toHaveBeenCalledWith(profileNodeInFavs.label, false);
        expect(testTree.mFavorites.length).toBe(0);
    });

    it("Checking removeFavorite for a member from a fully-favorited PDS converts to member-specific favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        parent.contextValue = Constants.DS_PDS_CONTEXT;

        await testTree.addFavorite(parent);

        const profileNodeInFavs = testTree.mFavorites[0];
        const favPds = profileNodeInFavs.children[0] as ZoweDatasetNode;

        expect(favPds.favoritedMemberNames).toBeUndefined();

        const mem1 = new ZoweDatasetNode({ label: "MEM1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: favPds });
        const mem2 = new ZoweDatasetNode({ label: "MEM2", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: favPds });
        const mem3 = new ZoweDatasetNode({ label: "MEM3", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: favPds });
        mem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        mem2.contextValue = Constants.DS_MEMBER_CONTEXT;
        mem3.contextValue = Constants.DS_MEMBER_CONTEXT;
        favPds.children = [mem1, mem2, mem3];

        // Remove MEM2 - should convert to member-specific favorites with MEM1 and MEM3
        await testTree.removeFavorite(mem2);

        expect(favPds.favoritedMemberNames).toEqual(["MEM1", "MEM3"]);
        expect(favPds.description).toBeUndefined();
        expect(profileNodeInFavs.children.length).toBe(1);
    });

    it("Checking removeFavorite removes _fav context from PDS in search tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const pdsNode = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT;
        testTree.mSessionNodes[1].children = [pdsNode];

        await testTree.addFavorite(pdsNode);

        expect(SharedContext.isFavorite(pdsNode)).toBe(true);

        const favPds = testTree.mFavorites[0].children[0];
        await testTree.removeFavorite(favPds);

        expect(SharedContext.isFavorite(pdsNode)).toBe(false);
    });

    it("Checking removeFavorite removes _fav context from DS in search tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const dsNode = new ZoweDatasetNode({
            label: "MY.SEQ.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        dsNode.contextValue = Constants.DS_DS_CONTEXT;
        testTree.mSessionNodes[1].children = [dsNode];

        await testTree.addFavorite(dsNode);

        expect(SharedContext.isFavorite(dsNode)).toBe(true);

        const favDs = testTree.mFavorites[0].children[0];
        await testTree.removeFavorite(favDs);

        expect(SharedContext.isFavorite(dsNode)).toBe(false);
    });

    it("Checking removeFavorite removes _fav context from VSAM in search tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const vsamNode = new ZoweDatasetNode({
            label: "MY.VSAM.CLUSTER",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        vsamNode.contextValue = Constants.VSAM_CONTEXT;
        testTree.mSessionNodes[1].children = [vsamNode];

        await testTree.addFavorite(vsamNode);

        expect(SharedContext.isFavorite(vsamNode)).toBe(true);

        const favVsam = testTree.mFavorites[0].children[0];
        await testTree.removeFavorite(favVsam);

        expect(SharedContext.isFavorite(vsamNode)).toBe(false);
    });

    it("Checking removeFavorite removes _fav context from migrated DS in search tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const migratedNode = new ZoweDatasetNode({
            label: "MY.MIGRATED.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        migratedNode.contextValue = Constants.DS_MIGRATED_FILE_CONTEXT;
        testTree.mSessionNodes[1].children = [migratedNode];

        await testTree.addFavorite(migratedNode);

        expect(SharedContext.isFavorite(migratedNode)).toBe(true);

        const favMigrated = testTree.mFavorites[0].children[0];
        await testTree.removeFavorite(favMigrated);

        expect(SharedContext.isFavorite(migratedNode)).toBe(false);
    });
    it("Checking removeFavorite from search-tree session node removes matching saved search", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = "HLQ.*";

        await testTree.addFavorite(testTree.mSessionNodes[1]);

        expect(testTree.mFavorites[0].children.length).toBe(1);
        expect(testTree.mSessionNodes[1].contextValue).toContain(Constants.FILTER_SAVED);

        await testTree.removeFavorite(testTree.mSessionNodes[1]);

        expect(testTree.mFavorites.length === 0 || testTree.mFavorites[0]?.children?.length === 0).toBe(true);
        expect(testTree.mSessionNodes[1].contextValue).not.toContain(Constants.FILTER_SAVED);
    });
    it("Checking removeFavorite from search-tree session updates _filterFav when pattern does not match", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = "HLQ.*";

        // Add saved search to favorites
        await testTree.addFavorite(testTree.mSessionNodes[1]);
        // Change the session pattern so it no longer matches
        testTree.mSessionNodes[1].pattern = "OTHER.*";
        testTree.mSessionNodes[1].contextValue = testTree.mSessionNodes[1].contextValue.replace(Constants.FILTER_SAVED, "");

        // removeFavorite on session node (without _filterFav) should do nothing to favorites
        // since the node doesn't have the context indicating saved search
        expect(testTree.mFavorites[0].children.length).toBe(1);
    });
    it("removeFavorite on a session-tree member removes it from the favorites tree, not from the session tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const sessionPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        sessionPds.contextValue = Constants.DS_PDS_CONTEXT;
        const sessionMem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        const sessionMem2 = new ZoweDatasetNode({
            label: "MEM2",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem2.contextValue = Constants.DS_MEMBER_CONTEXT;
        sessionPds.children = [sessionMem1, sessionMem2];
        testTree.mSessionNodes[1].children = [sessionPds];

        await testTree.addFavorite(sessionPds);

        expect(SharedContext.isFavorite(sessionMem1)).toBe(true);

        await testTree.removeFavorite(sessionMem1);

        expect(sessionPds.children).toContain(sessionMem1);
        expect(sessionPds.children.length).toBe(2);

        const favPds = testTree.mFavorites[0]?.children[0] as any;

        expect(favPds).toBeDefined();
        expect(favPds.pdsFavoriteState).toBe(Definitions.PdsFavoriteState.SpecificMembers);
        expect(favPds.favoritedMemberNames).toEqual(["MEM2"]);
        expect(favPds.description).toBeUndefined();
        expect(SharedContext.isFavorite(sessionMem1)).toBe(false);
    });

    it("removeFavorite removes a single-member PDS from favorites when the session PDS has no _fav", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create PDS in session tree without _fav (single member favorite, PDS not fully favorited)
        const sessionPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        sessionPds.contextValue = Constants.DS_PDS_CONTEXT;
        const sessionMem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem1.contextValue = Constants.DS_MEMBER_CONTEXT + Constants.FAV_SUFFIX;
        sessionPds.children = [sessionMem1];
        testTree.mSessionNodes[1].children = [sessionPds];

        // Only MEM1 in favorites
        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const favPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: profileNodeInFavs,
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        (favPds as ZoweDatasetNode).pdsFavoriteState = Definitions.PdsFavoriteState.SpecificMembers;
        (favPds as ZoweDatasetNode).favoritedMemberNames = ["MEM1"];
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        await testTree.removeFavorite(sessionMem1);

        expect(profileNodeInFavs.children.length).toBe(0);
        expect(SharedContext.isFavorite(sessionMem1)).toBe(false);
    });

    it("removeFavorite clears PDS _fav when deleting the last member from a fully favorited PDS", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const sessionPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        sessionPds.contextValue = Constants.DS_PDS_CONTEXT;
        const sessionMem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        sessionPds.children = [sessionMem1];
        testTree.mSessionNodes[1].children = [sessionPds];

        // Entire-PDS favorite should mark the PDS as favorited in the session tree.
        await testTree.addFavorite(sessionPds);
        expect(SharedContext.isFavorite(sessionPds)).toBe(true);

        await testTree.removeFavorite(sessionMem1);

        expect(testTree.mFavorites.length).toBe(0);
        expect(SharedContext.isFavorite(sessionPds)).toBe(false);
    });

    it("addMemberToFavorites re-adds an unfavorited member", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create PDS in session tree with  _favs
        const sessionPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        sessionPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        const sessionMem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        const sessionMem2 = new ZoweDatasetNode({
            label: "MEM2",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem2.contextValue = Constants.DS_MEMBER_CONTEXT + Constants.FAV_SUFFIX;
        sessionPds.children = [sessionMem1, sessionMem2];
        testTree.mSessionNodes[1].children = [sessionPds];

        // Favorites tree: PDS has SpecificMembers with only MEM2
        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const favPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: profileNodeInFavs,
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        (favPds as ZoweDatasetNode).pdsFavoriteState = Definitions.PdsFavoriteState.SpecificMembers;
        (favPds as ZoweDatasetNode).favoritedMemberNames = ["MEM2"];
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        // Now try to re-add MEM1 to favorites
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        await testTree.addFavorite(sessionMem1);

        // Should not say "PDS already in favorites" (as edge case bug was doing before fix)
        expect(showMessageSpy).not.toHaveBeenCalledWith(expect.stringContaining("already"));
        // Both members are now favorited, so PDS should upgrade back to EntirePds
        expect((favPds as ZoweDatasetNode).pdsFavoriteState).toBe(Definitions.PdsFavoriteState.EntirePds);
        expect((favPds as ZoweDatasetNode).favoritedMemberNames).toBeUndefined();
        expect(favPds.description).toBeUndefined();
    });

    it("removeFavorite includes all members (not just current page) when pagination is active on session PDS", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create a session-tree PDS with only page 1 members loaded (simulating pagination)
        const sessionPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        sessionPds.contextValue = Constants.DS_PDS_CONTEXT;

        // Only page 1 members are in .children (simulating paginated view)
        const sessionMem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        const sessionMem2 = new ZoweDatasetNode({
            label: "MEM2",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem2.contextValue = Constants.DS_MEMBER_CONTEXT;
        // Page 1 only has MEM1 and MEM2; MEM3-MEM5 are on page 2
        sessionPds.children = [sessionMem1, sessionMem2];

        // Simulate an active paginator on the session PDS
        const mockPaginator = new Paginator(
            2,
            vi.fn().mockResolvedValue({
                items: [],
                totalItems: 5,
            })
        );
        await mockPaginator.initialize();
        (sessionPds as any).paginator = mockPaginator;
        (sessionPds as any).paginatorData = { totalItems: 5 };

        // Mock listMembers to return ALL members (as if fetched from server)
        vi.spyOn(sessionPds, "listMembers").mockImplementation(async (responses) => {
            responses.push({
                success: true,
                commandResponse: "",
                apiResponse: {
                    items: [{ member: "MEM1" }, { member: "MEM2" }, { member: "MEM3" }, { member: "MEM4" }, { member: "MEM5" }],
                    returnedRows: 5,
                },
            });
        });

        testTree.mSessionNodes[1].children = [sessionPds];

        // Add the entire PDS to favorites
        await testTree.addFavorite(sessionPds);

        const profileNodeInFavs = testTree.mFavorites[0];
        const favPds = profileNodeInFavs.children[0] as ZoweDatasetNode;
        expect(favPds.pdsFavoriteState).toBeUndefined();

        // Unfavorite MEM2 from session tree - should transition to SpecificMembers
        // with ALL remaining members (MEM1, MEM3, MEM4, MEM5), not just page-visible ones
        await testTree.removeFavorite(sessionMem2);

        expect(favPds.pdsFavoriteState).toBe(Definitions.PdsFavoriteState.SpecificMembers);
        // Should include ALL members except MEM2, not just page 1 members
        expect(favPds.favoritedMemberNames).toEqual(expect.arrayContaining(["MEM1", "MEM3", "MEM4", "MEM5"]));
        expect(favPds.favoritedMemberNames).not.toContain("MEM2");
        expect(favPds.favoritedMemberNames.length).toBe(4);
    });

    it("re-favoriting last unfavorited member transitions PDS back to EntirePds", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Session-tree PDS with 3 members
        const sessionPds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        sessionPds.contextValue = Constants.DS_PDS_CONTEXT;
        const sessionMem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        const sessionMem2 = new ZoweDatasetNode({
            label: "MEM2",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem2.contextValue = Constants.DS_MEMBER_CONTEXT;
        const sessionMem3 = new ZoweDatasetNode({
            label: "MEM3",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: sessionPds,
        });
        sessionMem3.contextValue = Constants.DS_MEMBER_CONTEXT;
        sessionPds.children = [sessionMem1, sessionMem2, sessionMem3];
        testTree.mSessionNodes[1].children = [sessionPds];

        // Step 1: Favorite the whole PDS
        await testTree.addFavorite(sessionPds);
        const profileNodeInFavs = testTree.mFavorites[0];
        const favPds = profileNodeInFavs.children[0] as ZoweDatasetNode;
        expect(favPds.pdsFavoriteState).toBeUndefined();
        expect(favPds.favoritedMemberNames).toBeUndefined();

        // Step 2: Unfavorite MEM2 → transitions to SpecificMembers
        await testTree.removeFavorite(sessionMem2);
        expect(favPds.pdsFavoriteState).toBe(Definitions.PdsFavoriteState.SpecificMembers);
        expect(favPds.favoritedMemberNames).toEqual(["MEM1", "MEM3"]);

        // Step 3: Re-favorite MEM2 → should transition back to EntirePds
        await testTree.addFavorite(sessionMem2);
        expect(favPds.pdsFavoriteState).toBe(Definitions.PdsFavoriteState.EntirePds);
        expect(favPds.favoritedMemberNames).toBeUndefined();
        expect(favPds.description).toBeUndefined();
    });
});
describe("Dataset Tree Unit Tests - Function updateSessionFilterFavContext", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("sets _filterFav when session pattern matches saved favorite", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = "HLQ.*";

        // Save the search
        await testTree.addFavorite(testTree.mSessionNodes[1]);

        // Session node should have _filterFav
        expect(testTree.mSessionNodes[1].contextValue).toContain(Constants.FILTER_SAVED);
    });

    it("removes _filterFav when session pattern changes to non-favorited value", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = "HLQ.*";

        // Save the search, then change pattern
        await testTree.addFavorite(testTree.mSessionNodes[1]);
        expect(testTree.mSessionNodes[1].contextValue).toContain(Constants.FILTER_SAVED);

        // Simulate pattern change by calling updateSessionFilterFavContext after pattern change
        testTree.mSessionNodes[1].pattern = "OTHER.*";
        (testTree as any).updateSessionFilterFavContext(testTree.mSessionNodes[1].getProfileName());

        expect(testTree.mSessionNodes[1].contextValue).not.toContain(Constants.FILTER_SAVED);
    });

    it("does not add _filterFav when session has no pattern", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = undefined;

        (testTree as any).updateSessionFilterFavContext(testTree.mSessionNodes[1].getProfileName());

        expect(testTree.mSessionNodes[1].contextValue).not.toContain(Constants.FILTER_SAVED);
    });

    it("does not set _fav on session node (only _filterFav)", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].pattern = "HLQ.*";

        await testTree.addFavorite(testTree.mSessionNodes[1]);

        // The session/profile node should NEVER get _fav, only _filterFav
        expect(SharedContext.isFavorite(testTree.mSessionNodes[1])).toBe(false);
        expect(testTree.mSessionNodes[1].contextValue).toContain(Constants.FILTER_SAVED);
        expect(testTree.mSessionNodes[1].contextValue).not.toContain(Constants.FAV_SUFFIX);
    });
});
describe("Dataset Tree Unit Tests - Function removeFavProfile", () => {
    async function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testTree = new DatasetTree();
        testTree.mFavorites = [];
        testTree.mSessionNodes.push(datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        await testTree.addFavorite(node);
        const profileNodeInFavs: IZoweDatasetTreeNode = testTree.mFavorites[0];

        return {
            treeView,
            testTree,
            profileNodeInFavs,
        };
    }
    it("Tests successful removal of profile node in Favorites when user confirms they want to Continue removing it", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks();
        const updateFavoritesSpy = vi.spyOn(blockMocks.testTree, "updateFavorites");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        // Make sure favorite is added before the actual unit test
        expect(blockMocks.testTree.mFavorites.length).toEqual(1);
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Continue");

        await blockMocks.testTree.removeFavProfile(blockMocks.profileNodeInFavs.label?.toString() ?? "UNDEFINED", true);

        // Check that favorite is removed from UI
        expect(blockMocks.testTree.mFavorites.length).toEqual(0);
        // Check that favorite is removed from settings file
        expect(updateFavoritesSpy).toHaveBeenCalledTimes(1);
    });
    it("Tests that removeFavProfile leaves profile node in Favorites when user cancels", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks();
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        // Make sure favorite is added before the actual unit test
        expect(blockMocks.testTree.mFavorites.length).toEqual(1);

        const expectedFavProfileNode = blockMocks.testTree.mFavorites[0];
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");

        await blockMocks.testTree.removeFavProfile(blockMocks.profileNodeInFavs.label?.toString() ?? "UNDEFINED", true);

        expect(blockMocks.testTree.mFavorites.length).toEqual(1);
        expect(blockMocks.testTree.mFavorites[0]).toEqual(expectedFavProfileNode);
    });
    it("Tests that removeFavProfile successfully removes profile node in Favorites when called outside user command", async () => {
        createGlobalMocks();
        const blockMocks = await createBlockMocks();
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        // Make sure favorite is added before the actual unit test
        expect(blockMocks.testTree.mFavorites.length).toEqual(1);

        await blockMocks.testTree.removeFavProfile(blockMocks.profileNodeInFavs.label?.toString() ?? "UNDEFINED", false);

        expect(blockMocks.testTree.mFavorites.length).toEqual(0);
    });
});
describe("Dataset Tree Unit Tests - Function deleteSession", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValue(globalMocks.mockTreeProviders.ds);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes = globalMocks.mockTreeProviders.ds.mSessionNodes;
        testTree.mSessionNodes.push(createMockNode("Favorites", Constants.DS_SESSION_CONTEXT));

        testTree.deleteSession(globalMocks.mockTreeProviders.ds.mSessionNodes[0]);
        testTree.deleteSession(globalMocks.mockTreeProviders.ds.mSessionNodes[1]);

        expect(testTree.mSessionNodes.map((node) => node.label)).toEqual(["Favorites"]);
    });

    it("Checking case profile needs to be hidden for all trees", () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue(globalMocks.mockTreeProviders);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes = globalMocks.mockTreeProviders.ds.mSessionNodes;

        testTree.deleteSession(testTree.mSessionNodes[0], true);
        testTree.deleteSession(testTree.mSessionNodes[1], true);

        expect(globalMocks.mockTreeProviders.ds.mSessionNodes.map((node) => node.label)).toEqual([]);
        expect(globalMocks.mockTreeProviders.uss.mSessionNodes.map((node) => node.label)).toEqual([]);
        expect(globalMocks.mockTreeProviders.job.mSessionNodes.map((node) => node.label)).toEqual([]);
    });
});
describe("Dataset Tree Unit Tests - Function flipState", () => {
    function createBlockMocks() {
        const session = createISession();
        const sessionWithoutCreds = createISessionWithoutCredentials();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            sessionWithoutCreds,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking flipping of PDS Dataset node", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        node.contextValue = Constants.DS_PDS_CONTEXT;

        testTree.flipState(node, true);
        expect(JSON.stringify(node.iconPath)).toContain("folder-open.svg");
        testTree.flipState(node, false);
        expect(JSON.stringify(node.iconPath)).toContain("folder-closed.svg");
        testTree.flipState(node, true);
        expect(JSON.stringify(node.iconPath)).toContain("folder-open.svg");
    });
    it("Checking flipping of Favorite PDS Dataset node", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        node.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        testTree.flipState(node, true);
        expect(JSON.stringify(node.iconPath)).toContain("folder-open.svg");
        testTree.flipState(node, false);
        expect(JSON.stringify(node.iconPath)).toContain("folder-closed.svg");
        testTree.flipState(node, true);
        expect(JSON.stringify(node.iconPath)).toContain("folder-open.svg");
    });
    it("Checking flipping of PDS Dataset with credential prompt", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "Dataset",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.sessionWithoutCreds,
        });
        node.contextValue = Constants.DS_PDS_CONTEXT;

        testTree.flipState(node, true);
        expect(JSON.stringify(node.iconPath)).toContain("folder-open.svg");
        testTree.flipState(node, false);
        expect(JSON.stringify(node.iconPath)).toContain("folder-closed.svg");
        testTree.flipState(node, true);
        expect(JSON.stringify(node.iconPath)).toContain("folder-open.svg");
    });
});
describe("Dataset Tree Unit Tests - Function datasetFilterPrompt", () => {
    function createBlockMocks(globalMocks): { [key: string]: any } {
        const newMocks = {
            log: imperative.Logger.getAppLogger(),
            session: createISession(),
            imperativeProfile: createIProfile(),
            mockDefaultProfile: vi.fn(),
            mockGetProfileSetting: vi.fn(),
            mockCheckCurrentProfile: vi.fn(),
            treeView: createTreeView(),
            mockLoadNamedProfile: vi.fn(),
            datasetSessionNode: null,
            mockResetValidationSettings: vi.fn(),
            qpPlaceholder: 'Choose "Create new..." to define a new profile or select an existing profile to add to the Data Set Explorer',
            mockEnableValidationContext: vi.fn(),
            testTree: new DatasetTree(),
            checkJwtForProfile: vi
                .spyOn(ZoweTreeProvider as any, "checkJwtForProfile")
                .mockResolvedValueOnce(JwtCheckResult.TokenUnusedOrUnsupported),
        };

        newMocks.datasetSessionNode = createDatasetSessionNode(newMocks.session, newMocks.imperativeProfile);
        globalMocks.mockProfileInstance.allProfiles = [newMocks.imperativeProfile, { name: "firstName" }, { name: "secondName" }];
        globalMocks.mockProfileInstance.loadNamedProfile.mockReturnValueOnce(newMocks.imperativeProfile);
        globalMocks.mockProfileInstance.resetValidationSettings.mockReturnValue(newMocks.datasetSessionNode);
        globalMocks.mockProfileInstance.getProfileSetting.mockReturnValue({
            name: newMocks.imperativeProfile.name,
            status: "active",
        });
        globalMocks.mockProfileInstance.checkCurrentProfile.mockReturnValue({
            name: newMocks.imperativeProfile.name,
            status: "active",
        });
        newMocks.testTree.mSessionNodes.push(newMocks.datasetSessionNode);

        return newMocks;
    }

    beforeEach(() => {
        vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
            getCommonApi: () => ({
                getSession: () => createISession(),
            }),
        } as any);
    });

    it("Checking function on favorites", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const addSessionSpy = vi.spyOn(testTree, "addSession");
        const favoriteSearch = new ZoweDatasetNode({
            label: `[${blockMocks.datasetSessionNode.label as string}]: HLQ.PROD1.STUFF`,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });

        vi.spyOn(testTree, "addSingleSession").mockImplementation((() => undefined) as any);
        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue({
            ds: {
                addSingleSession: vi.fn(),
                setStatusForSession: vi.fn(),
                mSessionNodes: [blockMocks.datasetSessionNode],
                refresh: vi.fn(),
            } as any,
            uss: {
                addSingleSession: vi.fn(),
                setStatusForSession: vi.fn(),
                mSessionNodes: [blockMocks.datasetSessionNode],
                refresh: vi.fn(),
            } as any,
            jobs: {
                addSingleSession: vi.fn(),
                setStatusForSession: vi.fn(),
                mSessionNodes: [blockMocks.datasetSessionNode],
                refresh: vi.fn(),
            } as any,
        } as any);

        await testTree.datasetFilterPrompt(favoriteSearch);
        expect(addSessionSpy).toHaveBeenLastCalledWith({ sessionName: blockMocks.datasetSessionNode.label.toString().trim() });
    });
    it("Checking adding of new filter", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(new FilterDescriptor("\uFF0B " + "Create a new filter"));
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.PROD1.STUFF");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.PROD2.STUFF",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        node.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        node.contextValue = Constants.FILTER_SEARCH;
        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockResolvedValueOnce([node]);

        await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

        expect(testTree.mSessionNodes[1].pattern).toEqual("HLQ.PROD1.STUFF");
    });
    it("Checking adding of new filter of multiple ds search", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(new FilterDescriptor("\uFF0B " + "Create a new filter"));
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.PROD(STUF*),HLQ.PROD1*");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.mSessionNodes[1].collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        const node = new ZoweDatasetNode({
            label: "STUFF",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        node.pattern = undefined as any;
        node.contextValue += "pds";

        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockReturnValueOnce([node] as any);
        vi.spyOn(testTree, "checkFilterPattern").mockReturnValue(true);

        await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);
        expect(testTree.mSessionNodes[1].pattern).toEqual("HLQ.PROD, HLQ.PROD1*");
        // member patterns are stored on the session node itself and not in the pattern,
        // as the member pattern needs to be passed to a different API (allMembers) and not the list data set (dataSet/dataSetsMatchingPattern) API
        expect(testTree.mSessionNodes[1].patternMatches).toEqual([{ dsn: "HLQ.PROD", member: "STUF*" }, { dsn: "HLQ.PROD1*" }]);
    });
    it("Checking adding of new filter with data set member", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(new FilterDescriptor("\uFF0B " + "Create a new filter"));
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.PROD1(MEMBER)");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);
        expect(testTree.mSessionNodes[1].pattern).toEqual("HLQ.PROD1");
    });
    it("Checking adding of new filter with Unverified profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    loadNamedProfile: vi.fn().mockImplementationOnce((_name, _type) => blockMocks.imperativeProfile),
                    getBaseProfile: vi.fn(),
                    checkCurrentProfile: blockMocks.mockCheckCurrentProfile.mockReturnValueOnce({
                        name: blockMocks.imperativeProfile.name,
                        status: "unverified",
                    }),
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
        });

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(new FilterDescriptor("\uFF0B " + "Create a new filter"));
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.PROD1.STUFF");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

        expect(testTree.mSessionNodes[1].pattern).toEqual("HLQ.PROD1.STUFF");
    });
    it("Checking cancelled attempt to add a filter", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(new FilterDescriptor("\uFF0B " + "Create a new filter"));
        mocked(vscode.window.showInputBox).mockResolvedValueOnce(undefined);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("You must enter a pattern.");
    });
    it("Checking usage of existing filter from filterPrompt", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const quickPickItem = new FilterDescriptor("HLQ.PROD1.STUFF");
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(
            createQuickPickContent("HLQ.PROD1.STUFF", [quickPickItem], blockMocks.qpPlaceholder)
        );
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(quickPickItem);
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.PROD1.STUFF");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const resolveQuickPickSpy = vi.spyOn(Gui, "resolveQuickPick");
        resolveQuickPickSpy.mockResolvedValueOnce(quickPickItem);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.addSearchHistory("test");

        await testTree.filterPrompt(testTree.mSessionNodes[1]);

        expect(testTree.mSessionNodes[1].pattern).toEqual("HLQ.PROD1.STUFF");
    });
    it("Checking cancelling of filter prompt with available filters", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const quickPickItem = undefined;
        mocked(vscode.window.createQuickPick).mockReturnValueOnce(createQuickPickContent("HLQ.PROD1.STUFF", quickPickItem, blockMocks.qpPlaceholder));
        mocked(vscode.window.showQuickPick).mockResolvedValueOnce(quickPickItem);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const resolveQuickPickSpy = vi.spyOn(Gui, "resolveQuickPick");
        resolveQuickPickSpy.mockResolvedValueOnce(quickPickItem);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.addSearchHistory("test");

        await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

        expect(mocked(Gui.showMessage)).toHaveBeenCalledWith("No selection made. Operation cancelled.");
    });

    it("should return early if profile is invalid", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);

        const testTree = new DatasetTree();
        const mockNode = blockMocks.datasetSessionNode;
        mockNode.getProfileName = vi.fn().mockReturnValue("sestest");

        const profilesInstance = Profiles.getInstance();
        const checkCurrentProfileMock = vi.spyOn(profilesInstance, "checkCurrentProfile").mockResolvedValueOnce({
            name: "sestest",
            status: "inactive",
        });
        const mockValidProfile = vi.spyOn(profilesInstance, "validProfile" as any, "get").mockReturnValue(Validation.ValidationType.INVALID as any);

        const loggerWarnSpy = vi.spyOn(ZoweLogger, "warn");
        const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockClear();

        await testTree.datasetFilterPrompt(mockNode);

        expect(loggerWarnSpy).toHaveBeenCalledWith(
            `[DatasetTree.datasetFilterPrompt] Cancelled because profile ${mockNode.getProfileName()} is not validated`
        );
        // Ensure subsequent steps like prompting are skipped
        expect(showInputBoxSpy).not.toHaveBeenCalled();

        loggerWarnSpy.mockRestore();
        checkCurrentProfileMock.mockRestore();
        showInputBoxSpy.mockRestore();
        mockValidProfile.mockRestore();
    });

    it("should call nodeDataChanged when node is already expanded", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);

        const testTree = new DatasetTree();
        const mockNode = blockMocks.datasetSessionNode;

        const profilesInstance = Profiles.getInstance();
        const mockValidProfile = vi.spyOn(profilesInstance, "validProfile" as any, "get").mockReturnValue(Validation.ValidationType.VALID as any);
        const checkCurrentProfileMock = vi.spyOn(profilesInstance, "checkCurrentProfile").mockResolvedValue({ name: "sestest", status: "active" });

        // Mock user input
        const testPattern = "TEST.PATTERN.*";
        const showInputBoxMock = vi.spyOn(Gui, "showInputBox").mockResolvedValue(testPattern);

        mockNode.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;

        const nodeDataChangedSpy = vi.spyOn(testTree, "nodeDataChanged");
        const expandNodeSpy = vi.spyOn(TreeViewUtils, "expandNode");

        await testTree.datasetFilterPrompt(mockNode);

        expect(showInputBoxMock).toHaveBeenCalled();
        expect(mockNode.pattern).toBe(testPattern.toUpperCase());
        // Verify that node is repainted to show new data set nodes
        expect(nodeDataChangedSpy).toHaveBeenCalledWith(mockNode);
        // Ensure that node is not expanded as its already open
        expect(expandNodeSpy).not.toHaveBeenCalled();

        checkCurrentProfileMock.mockRestore();
        showInputBoxMock.mockRestore();
        mockValidProfile.mockRestore();
    });

    it("updates stats with modified date and user ID if provided in API", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        vi.spyOn(DatasetFSProvider.instance, "writeFile").mockImplementation((() => undefined) as any);
        vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
        vi.spyOn(DatasetFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const newNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        testTree.mSessionNodes[1].children = [newNode];
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(testTree);

        const updateStatsSpy = vi.spyOn(ZoweDatasetNode.prototype, "updateStats");
        const getDatasetsSpy = vi.spyOn((ZoweDatasetNode as any).prototype, "getDatasets");
        getDatasetsSpy.mockResolvedValueOnce([
            {
                success: true,
                commandResponse: null,
                apiResponse: {
                    items: [
                        {
                            m4date: "2023-10-31",
                            mtime: "12:00",
                            msec: "30",
                            member: "HI",
                            user: "SOMEUSR",
                        },
                        {
                            changed: "2023-10-31 03:00:00",
                            member: "BYE",
                            id: "SOMEUSR",
                        },
                    ],
                },
            },
        ]);
        await testTree.mSessionNodes[1].children[0].getChildren();

        expect(updateStatsSpy).toHaveBeenCalled();
    });

    describe("Filter preview functionality", () => {
        it("should update create filter option with user input preview and use input when selected", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "TEST.PATTERN",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            const filterDescriptor = new FilterDescriptor('$(plus) Create a new filter: "TEST.PATTERN"');
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterDescriptor);

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            expect(mockQuickPick.onDidChangeValue).toHaveBeenCalled();
            expect(testTree.mSessionNodes[1].pattern).toEqual("TEST.PATTERN");
        });

        it("should fall back to input box when FilterDescriptor is selected but no value is entered", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "", // Empty value
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            const filterDescriptor = new FilterDescriptor("Create a new filter");
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterDescriptor);

            vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("INPUT.BOX.PATTERN");

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            expect(Gui.showInputBox).toHaveBeenCalledWith({
                prompt: expect.stringContaining("Search data sets: use a comma to separate multiple patterns"),
            });
            expect(testTree.mSessionNodes[1].pattern).toEqual("INPUT.BOX.PATTERN");
        });

        it("should use trimmed quickpick value when FilterDescriptor is selected with whitespace", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "  TRIM.ME  ",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            const filterDescriptor = new FilterDescriptor("Create a new filter");
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterDescriptor);

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);
            expect(testTree.mSessionNodes[1].pattern).toEqual("TRIM.ME");
        });

        it("should handle selection of existing filter from history", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "USER.TYPED.BUT.SELECTED.HISTORY",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            // Example of existing filter from user history
            const filterItem = { label: "EXISTING.FILTER", description: "" };
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterItem);
            // Confirm user selection of existing filter
            vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("EXISTING.FILTER");

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["EXISTING.FILTER"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);
            expect(testTree.mSessionNodes[1].pattern).toEqual("EXISTING.FILTER");
        });

        it("should update placeholder text to indicate new behavior", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(undefined); // Cancel

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);
            expect(mockQuickPick.placeholder).toContain("Select a filter or type to create a new one");
        });

        it("should dynamically update the create filter option when user types", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(undefined);

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            // Verify that onDidChangeValue callback was registered
            expect(mockQuickPick.onDidChangeValue).toHaveBeenCalled();

            // Test the callback function directly
            const onDidChangeCallback = mockQuickPick.onDidChangeValue.mock.calls[0][0];

            // Test with empty input - should show default text
            onDidChangeCallback("");
            expect(mockQuickPick.items[0].label).toContain("Create a new filter. For example: HLQ.*, HLQ.aaa.bbb, HLQ.ccc.ddd(member)");

            // Test with user input - should show preview with user input
            onDidChangeCallback("USER.INPUT");
            expect(mockQuickPick.items[0].label).toContain('$(plus) Create a new filter: "USER.INPUT"');

            // Test with whitespace input - should show preview
            onDidChangeCallback("  WHITESPACE.INPUT  ");
            expect(mockQuickPick.items[0].label).toContain('$(plus) Create a new filter: "WHITESPACE.INPUT"');
        });

        it("should skip input box when user types filter and selects FilterDescriptor", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "USER.TYPED.FILTER",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            const filterDescriptor = new FilterDescriptor('$(plus) Create a new filter: "USER.TYPED.FILTER"');
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterDescriptor);

            // Ensure input box is never called when user has typed a filter
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockReset();

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            // Verify input box was not called (prompt was skipped)
            expect(showInputBoxSpy).not.toHaveBeenCalled();
            expect(testTree.mSessionNodes[1].pattern).toEqual("USER.TYPED.FILTER");
        });

        it("should cancel operation when user dismisses quickpick without selection", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "USER.TYPED.BUT.CANCELLED",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(undefined); // User cancelled

            const showMessageSpy = vi.spyOn(Gui, "showMessage");

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            expect(showMessageSpy).toHaveBeenCalledWith("No selection made. Operation cancelled.");
            expect(testTree.mSessionNodes[1].pattern).toBe("");
        });

        it("should maintain session node tooltip when filtering with user input", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "FILTER.PATTERN",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            const filterDescriptor = new FilterDescriptor('$(plus) Create a new filter: "FILTER.PATTERN"');
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterDescriptor);

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            // Set initial tooltip
            blockMocks.datasetSessionNode.tooltip = "Initial tooltip";

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            expect(testTree.mSessionNodes[1].tooltip).toContain("Pattern: FILTER.PATTERN");
        });

        it("should handle whitespace-only input correctly", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "   ",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            const filterDescriptor = new FilterDescriptor("$(plus) Create a new filter");
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterDescriptor);

            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("INPUT.BOX.PATTERN");

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            // Should fall back to input box when value is only whitespace
            expect(showInputBoxSpy).toHaveBeenCalled();
            expect(testTree.mSessionNodes[1].pattern).toEqual("INPUT.BOX.PATTERN");
        });

        it("should handle input box cancellation when falling back from FilterDescriptor", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

            const filterDescriptor = new FilterDescriptor("$(plus) Create a new filter");
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(filterDescriptor);

            // User cancels input box
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);
            const showMessageSpy = vi.spyOn(Gui, "showMessage");

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["PREVIOUS.SEARCH"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            expect(showInputBoxSpy).toHaveBeenCalled();
            expect(testTree.mSessionNodes[1].pattern).toBe("");
        });

        it("should preserve quickpick items structure when updating create filter option", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(undefined);

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            const searchHistory = ["HISTORY.FILTER.1", "HISTORY.FILTER.2"];
            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValue(searchHistory);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            // Get the callback and test it preserves items structure
            const onDidChangeCallback = mockQuickPick.onDidChangeValue.mock.calls[0][0];

            onDidChangeCallback("NEW.FILTER");

            // Should have the create filter option, separator, and history items
            expect(mockQuickPick.items).toHaveLength(4); // createPick + separator + 2 history items
            expect(mockQuickPick.items[0]).toBeInstanceOf(FilterDescriptor);
            expect(mockQuickPick.items[0].label).toContain('$(plus) Create a new filter: "NEW.FILTER"');
            expect(mockQuickPick.items[1].label).toContain("Recent Filters");
        });

        it("should not modify items when callback is called with same value repeatedly", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);

            const mockQuickPick = {
                value: "",
                placeholder: "",
                items: [],
                show: vi.fn(),
                hide: vi.fn(),
                onDidAccept: vi.fn(),
                onDidChangeValue: vi.fn(),
                ignoreFocusOut: false,
                onDidHide: vi.fn(),
            };

            vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);
            vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(undefined);

            const testTree = new DatasetTree();
            testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

            vi.spyOn(testTree.mPersistence, "getSearchHistory").mockReturnValueOnce(["HISTORY.FILTER"]);

            await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

            const onDidChangeCallback = mockQuickPick.onDidChangeValue.mock.calls[0][0];

            // Call multiple times with same value
            onDidChangeCallback("SAME.VALUE");
            const firstItems = [...mockQuickPick.items];

            onDidChangeCallback("SAME.VALUE");
            const secondItems = [...mockQuickPick.items];

            // Items should be the same
            expect(firstItems).toEqual(secondItems);
            expect(mockQuickPick.items[0].label).toContain('$(plus) Create a new filter: "SAME.VALUE"');
        });
    });

    it("should return early when user selects existing filter but cancels the edit input box", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Add search history to trigger quick pick
        const existingFilter = "HLQ.EXISTING.FILTER";
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        testTree.addSearchHistory(existingFilter);

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);

        // Mock the quick pick functionality following the existing pattern
        const mockQuickPick = {
            placeholder: "",
            activeItems: [],
            ignoreFocusOut: true,
            items: [],
            value: "",
            show: vi.fn(),
            hide: vi.fn(),
            onDidAccept: vi.fn(),
            onDidChangeValue: vi.fn(),
            onDidHide: vi.fn(),
        };

        vi.spyOn(Gui, "createQuickPick").mockReturnValueOnce(mockQuickPick as any);

        const existingFilterItem = new FilterItem({ text: existingFilter });
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(existingFilterItem);

        // Mock the input box to return undefined (simulate user cancelling)
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);

        const filterTreeSpy = vi.spyOn(testTree, "filterTreeByPattern").mockImplementation((() => undefined) as any);

        await testTree.datasetFilterPrompt(testTree.mSessionNodes[1]);

        expect(Gui.showInputBox).toHaveBeenCalledWith({
            prompt: expect.any(String),
            value: existingFilter,
        });
        expect(filterTreeSpy).not.toHaveBeenCalled();
    });

    describe("inFilterPrompt flag management", () => {
        it("should set inFilterPrompt to true when prompt opens and false when user cancels", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Mock the QuickPick to simulate user cancellation
            const mockQuickPick = {
                placeholder: "",
                ignoreFocusOut: true,
                items: [],
                value: "",
                show: vi.fn(),
                hide: vi.fn(),
                onDidChangeValue: vi.fn(),
            };

            mocked(Gui.createQuickPick).mockReturnValue(mockQuickPick);
            mocked(Gui.resolveQuickPick).mockResolvedValue(undefined); // User cancels

            // Spy on node.inFilterPrompt changes
            const originalInFilterPrompt = node.inFilterPrompt;
            expect(originalInFilterPrompt).toBe(false);

            // Mock search history to trigger QuickPick path
            vi.spyOn(blockMocks.testTree.mPersistence, "getSearchHistory").mockReturnValue(["HLQ.*"]);

            await blockMocks.testTree.datasetFilterPrompt(node);

            // Verify that inFilterPrompt was set to false after cancellation
            expect(node.inFilterPrompt).toBe(false);
            expect(Gui.showMessage).toHaveBeenCalledWith("No selection made. Operation cancelled.");
        });

        it("should set inFilterPrompt to false when user enters invalid input", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Mock the QuickPick to simulate user selecting "Create new filter" but providing no input
            const mockQuickPick = {
                placeholder: "",
                ignoreFocusOut: true,
                items: [],
                value: "",
                show: vi.fn(),
                hide: vi.fn(),
                onDidChangeValue: vi.fn(),
            };

            mocked(Gui.createQuickPick).mockReturnValue(mockQuickPick);
            mocked(Gui.resolveQuickPick).mockResolvedValue(new FilterDescriptor("Create a new filter"));
            mocked(Gui.showInputBox).mockResolvedValue(undefined); // User provides no input

            // Mock search history to trigger QuickPick path
            vi.spyOn(blockMocks.testTree.mPersistence, "getSearchHistory").mockReturnValue(["HLQ.*"]);

            await blockMocks.testTree.datasetFilterPrompt(node);

            // Verify that inFilterPrompt was set to false after invalid input
            expect(node.inFilterPrompt).toBe(false);
        });

        it("should set inFilterPrompt to false when successful filter is applied", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Mock the QuickPick to simulate successful filter creation
            const mockQuickPick = {
                placeholder: "",
                ignoreFocusOut: true,
                items: [],
                value: "HLQ.TEST.*",
                show: vi.fn(),
                hide: vi.fn(),
                onDidChangeValue: vi.fn(),
            };

            mocked(Gui.createQuickPick).mockReturnValue(mockQuickPick);
            mocked(Gui.resolveQuickPick).mockResolvedValue(new FilterDescriptor("Create a new filter"));

            // Mock TreeViewUtils.expandNode to avoid actual tree expansion
            vi.spyOn(TreeViewUtils, "expandNode").mockResolvedValue();
            vi.spyOn(blockMocks.testTree, "nodeDataChanged").mockImplementation((() => undefined) as any);
            vi.spyOn(blockMocks.testTree, "addSearchHistory").mockImplementation((() => undefined) as any);

            // Mock search history to trigger QuickPick path
            vi.spyOn(blockMocks.testTree.mPersistence, "getSearchHistory").mockReturnValue(["HLQ.*"]);

            const originalInFilterPrompt = node.inFilterPrompt;
            expect(originalInFilterPrompt).toBe(false);

            await blockMocks.testTree.datasetFilterPrompt(node);

            // Verify that inFilterPrompt was set to false after successful filter application
            expect(node.inFilterPrompt).toBe(false);
            expect(node.pattern).toEqual("HLQ.TEST.*");
        });

        it("should set dirty flag to true and trigger refresh when successful filter is applied", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Set up successful filter application
            const mockQuickPick = {
                placeholder: "",
                ignoreFocusOut: true,
                items: [],
                value: "HLQ.TEST.*",
                show: vi.fn(),
                hide: vi.fn(),
                onDidChangeValue: vi.fn(),
            };

            mocked(Gui.createQuickPick).mockReturnValue(mockQuickPick);
            mocked(Gui.resolveQuickPick).mockResolvedValue(new FilterDescriptor("Create a new filter"));

            // Mock TreeViewUtils.expandNode and nodeDataChanged to track calls
            const expandNodeSpy = vi.spyOn(TreeViewUtils, "expandNode").mockResolvedValue();
            const nodeDataChangedSpy = vi.spyOn(blockMocks.testTree, "nodeDataChanged").mockImplementation((() => undefined) as any);
            vi.spyOn(blockMocks.testTree, "addSearchHistory").mockImplementation((() => undefined) as any);

            // Mock search history
            vi.spyOn(blockMocks.testTree.mPersistence, "getSearchHistory").mockReturnValue(["HLQ.*"]);

            // Set initial state
            node.dirty = false;
            node.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;

            await blockMocks.testTree.datasetFilterPrompt(node);

            // Verify dirty flag was set to true
            expect(node.dirty).toBe(true);
            expect(node.inFilterPrompt).toBe(false);

            // Verify refresh was triggered for expanded node
            expect(nodeDataChangedSpy).toHaveBeenCalledWith(node);
            expect(expandNodeSpy).not.toHaveBeenCalled(); // Should not expand already expanded node
        });

        it("should expand node when it's not already expanded after filter application", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Set up successful filter application
            const mockQuickPick = {
                placeholder: "",
                ignoreFocusOut: true,
                items: [],
                value: "HLQ.TEST.*",
                show: vi.fn(),
                hide: vi.fn(),
                onDidChangeValue: vi.fn(),
            };

            mocked(Gui.createQuickPick).mockReturnValue(mockQuickPick);
            mocked(Gui.resolveQuickPick).mockResolvedValue(new FilterDescriptor("Create a new filter"));

            // Mock TreeViewUtils.expandNode and nodeDataChanged to track calls
            const expandNodeSpy = vi.spyOn(TreeViewUtils, "expandNode").mockResolvedValue();
            const nodeDataChangedSpy = vi.spyOn(blockMocks.testTree, "nodeDataChanged").mockImplementation((() => undefined) as any);
            vi.spyOn(blockMocks.testTree, "addSearchHistory").mockImplementation((() => undefined) as any);

            // Mock search history
            vi.spyOn(blockMocks.testTree.mPersistence, "getSearchHistory").mockReturnValue(["HLQ.*"]);

            // Set initial state - node is NOT expanded
            node.dirty = false;
            node.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;

            await blockMocks.testTree.datasetFilterPrompt(node);

            // Verify dirty flag was set to true
            expect(node.dirty).toBe(true);
            expect(node.inFilterPrompt).toBe(false);

            // Verify expand was called instead of nodeDataChanged
            expect(expandNodeSpy).toHaveBeenCalledWith(node, blockMocks.testTree);
            expect(nodeDataChangedSpy).not.toHaveBeenCalled();
        });

        it("should not interfere with dirty flag when user cancels filter prompt", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Mock user cancellation
            const mockQuickPick = {
                placeholder: "",
                ignoreFocusOut: true,
                items: [],
                value: "",
                show: vi.fn(),
                hide: vi.fn(),
                onDidChangeValue: vi.fn(),
            };

            mocked(Gui.createQuickPick).mockReturnValue(mockQuickPick);
            mocked(Gui.resolveQuickPick).mockResolvedValue(undefined); // User cancels

            // Mock search history
            vi.spyOn(blockMocks.testTree.mPersistence, "getSearchHistory").mockReturnValue(["HLQ.*"]);

            // Set initial state
            const originalDirtyState = true;
            node.dirty = originalDirtyState;

            await blockMocks.testTree.datasetFilterPrompt(node);

            // Verify dirty flag was not modified during cancellation
            expect(node.dirty).toBe(originalDirtyState);
            expect(node.inFilterPrompt).toBe(false);
        });

        it("should return early from getChildren when inFilterPrompt is true", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Set up node state
            node.pattern = "HLQ.*";
            node.dirty = true;
            node.inFilterPrompt = true; // Simulate being in filter prompt
            node.children = [
                new ZoweDatasetNode({
                    label: "EXISTING.CHILD",
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode: node,
                }),
            ];

            // Mock SharedContext.isSessionNotFav to return true for session node
            vi.spyOn(SharedContext, "isSessionNotFav").mockReturnValue(true);

            const result = await node.getChildren();

            // Should return existing children without fetching new data
            expect(result).toBe(node.children);
            expect(result).toHaveLength(1);
            expect(result[0].label).toBe("EXISTING.CHILD");
        });

        it("should reset inFilterPrompt when selecting existing filter but canceling input", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            // Mock selecting existing filter from history
            const mockQuickPick = {
                placeholder: "",
                ignoreFocusOut: true,
                items: [],
                value: "",
                show: vi.fn(),
                hide: vi.fn(),
                onDidChangeValue: vi.fn(),
            };

            mocked(Gui.createQuickPick).mockReturnValue(mockQuickPick);
            mocked(Gui.resolveQuickPick).mockResolvedValue(new FilterItem({ text: "HLQ.EXISTING.*" }));
            mocked(Gui.showInputBox).mockResolvedValue(undefined); // User cancels input

            // Mock search history
            vi.spyOn(blockMocks.testTree.mPersistence, "getSearchHistory").mockReturnValue(["HLQ.EXISTING.*"]);

            await blockMocks.testTree.datasetFilterPrompt(node);

            // Verify inFilterPrompt was reset to false
            expect(node.inFilterPrompt).toBe(false);
            expect(Gui.showMessage).toHaveBeenCalledWith("You must enter a pattern.");
        });

        it("should return early and not open a prompt if inFilterPrompt is already true", async () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            const node = blockMocks.datasetSessionNode;

            node.inFilterPrompt = true;

            const createQuickPickSpy = vi.spyOn(Gui, "createQuickPick").mockClear();
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockClear();

            await blockMocks.testTree.datasetFilterPrompt(node);

            expect(createQuickPickSpy).not.toHaveBeenCalled();
            expect(showInputBoxSpy).not.toHaveBeenCalled();
            expect(node.inFilterPrompt).toBe(true); // Should remain true
        });
    });
});
describe("Dataset Tree Unit Tests - Function editSession", () => {
    async function createBlockMocks() {
        const newMocks = {
            log: imperative.Logger.getAppLogger(),
            session: createISession(),
            imperativeProfile: createIProfile(),
            mockDefaultProfile: vi.fn(),
            treeView: createTreeView(),
            datasetSessionNode: null as any as ZoweDatasetNode,
            profile: null,
            mockGetProfileSetting: vi.fn(),
            mockEditSession: vi.fn(),
            mockCheckCurrentProfile: vi.fn(),
        };

        newMocks.datasetSessionNode = await createDatasetSessionNode(newMocks.session, newMocks.imperativeProfile);
        newMocks.profile = createInstanceOfProfile(newMocks.imperativeProfile);

        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    allProfiles: [newMocks.imperativeProfile, { name: "firstName" }, { name: "secondName" }],
                    getDefaultProfile: newMocks.mockDefaultProfile,
                    getBaseProfile: vi.fn(),
                    validProfile: Validation.ValidationType.VALID,
                    getProfileSetting: newMocks.mockGetProfileSetting.mockReturnValue({
                        name: newMocks.imperativeProfile.name,
                        status: "active",
                    }),
                    editSession: newMocks.mockEditSession.mockReturnValueOnce("testProfile"),
                    checkCurrentProfile: newMocks.mockCheckCurrentProfile.mockReturnValue({
                        status: "active",
                        name: "testProfile",
                    }),
                };
            }),
        });

        return newMocks;
    }

    it("Checking common run of function", async () => {
        createGlobalMocks();
        const blockMocks = await createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "EditSession",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });

        await testTree.editSession(node);

        expect(node.getProfile().profile).toEqual(blockMocks.imperativeProfile.profile);
    });
});
describe("Dataset Tree Unit Tests - Function getAllLoadedItems", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.PROD2.STUFF",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        testTree.mSessionNodes[1].children.push(node);

        const items = await testTree.getAllLoadedItems();

        expect(items).toEqual([node]);
    });
});
describe("Dataset Tree Unit Tests - Function onDidConfiguration", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const workspaceConfiguration = createWorkspaceConfiguration();

        return {
            session,
            datasetSessionNode,
            treeView,
            workspaceConfiguration,
        };
    }

    it("Checking common run of function", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.workspace.getConfiguration).mockReturnValue(blockMocks.workspaceConfiguration);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        const event = {
            affectsConfiguration: vi.fn(),
        };
        event.affectsConfiguration.mockReturnValue(true);
        mocked(vscode.workspace.getConfiguration).mockClear();

        await testTree.onDidChangeConfiguration(event);

        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenCalledTimes(3);
    });

    it("Refreshes session nodes when pagination page size setting has changed", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.workspace.getConfiguration).mockReturnValue(blockMocks.workspaceConfiguration);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes = [blockMocks.datasetSessionNode];
        const pdsNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            profile: globalMocks.testProfileLoaded,
        });
        testTree.mSessionNodes[0].children = [pdsNode];
        const refreshElement = vi.spyOn(testTree, "refreshElement").mockImplementation((() => undefined) as any);
        const event = {
            affectsConfiguration: vi.fn().mockImplementation((key) => key === Constants.SETTINGS_DATASETS_PER_PAGE),
        };
        event.affectsConfiguration.mockReturnValue(true);
        mocked(vscode.workspace.getConfiguration).mockClear();

        await testTree.onDidChangeConfiguration(event);

        expect(mocked(vscode.workspace.getConfiguration)).toHaveBeenCalledTimes(3);
        // verify that session node was refreshed after the page size was changed
        expect(refreshElement).toHaveBeenCalledTimes(2);
        expect(refreshElement).toHaveBeenCalledWith(blockMocks.datasetSessionNode);
        expect(refreshElement).toHaveBeenCalledWith(pdsNode);
    });

    it("Refreshes expanded favorited PDS nodes when pagination page size setting has changed", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.workspace.getConfiguration).mockReturnValue(blockMocks.workspaceConfiguration);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes = [blockMocks.datasetSessionNode];

        // Set up a favorite profile node with an expanded PDS child
        const favProfileNode = new ZoweDatasetNode({
            label: globalMocks.testProfileLoaded.name,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favPdsNode = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: favProfileNode,
            profile: globalMocks.testProfileLoaded,
            contextOverride: Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX,
        });
        favProfileNode.children = [favPdsNode];
        testTree.mFavorites.push(favProfileNode);

        const refreshElement = vi.spyOn(testTree, "refreshElement").mockImplementation((() => undefined) as any);
        const event = {
            affectsConfiguration: vi.fn().mockImplementation((key) => key === Constants.SETTINGS_DATASETS_PER_PAGE),
        };
        event.affectsConfiguration.mockReturnValue(true);

        await testTree.onDidChangeConfiguration(event);

        // verify that the expanded favorited PDS was also refreshed
        expect(refreshElement).toHaveBeenCalledWith(favPdsNode);
    });
});

describe("Dataset Tree Unit Tests - Function findFavoritedNode", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const datasetFavoritesNode = createDatasetFavoritesNode();

        return {
            session,
            imperativeProfile,
            datasetSessionNode,
            datasetFavoritesNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });
        const favProfileNode = new ZoweDatasetNode({
            label: blockMocks.imperativeProfile.name,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoritesNode,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favoriteNode = new ZoweDatasetNode({
            label: node.label?.toString(),
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
        });
        favoriteNode.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        favProfileNode.children.push(favoriteNode);
        testTree.mFavorites.push(favProfileNode);

        const foundNode = testTree.findFavoritedNode(node);

        expect(foundNode).toBe(favoriteNode);
    });
    it("Checking that function does not error when there is no favorite or matching profile node in Favorites", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
        });

        expect(() => {
            testTree.findFavoritedNode(node);
        }).not.toThrow();
    });
});
describe("Dataset Tree Unit Tests - Function findNonFavoritedNode", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            imperativeProfile,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking common run of function", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        const favoriteNode = new ZoweDatasetNode({
            label: "node",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        favoriteNode.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        testTree.mSessionNodes[1].children.push(node);

        const foundNode = testTree.findNonFavoritedNode(favoriteNode);

        expect(foundNode).toBe(node);
    });
});

describe("Dataset Tree Unit Tests - Function openItemFromPath", () => {
    function createBlockMocks(): { [key: string]: any } {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);

        return {
            session,
            datasetSessionNode,
            treeView,
        };
    }

    it("Checking opening of PS Dataset", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "TEST.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetSessionNode,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        testTree.mSessionNodes[1].children.push(node);
        testTree.mSessionNodes[1].pattern = "test";
        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockReturnValue(Promise.resolve([node]));

        await testTree.openItemFromPath(
            `[${blockMocks.datasetSessionNode.label as string}]: ${node.label?.toString()}`,
            blockMocks.datasetSessionNode
        );
        expect(testTree.getSearchHistory()).toEqual([node.label]);
    });

    it("Checking opening of PDS Member", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        const child = new ZoweDatasetNode({ label: "TESTMEMB", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        testTree.mSessionNodes[1].children.push(parent);
        testTree.mSessionNodes[1].pattern = "test";
        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockReturnValue(Promise.resolve([parent]));
        vi.spyOn(parent, "getChildren").mockReturnValue(Promise.resolve([child]));

        await testTree.openItemFromPath(
            `[${blockMocks.datasetSessionNode.label as string}]: ${parent.label?.toString()}(${child.label?.toString()})`,
            blockMocks.datasetSessionNode
        );
        expect(testTree.getSearchHistory()).toEqual([`${parent.label?.toString()}(${child.label?.toString()})`]);
    });
});

describe("Dataset Tree Unit Tests - Function renameNode", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const node = new ZoweDatasetNode({
            label: "TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: datasetSessionNode,
        });
        const testTree = new DatasetTree();
        datasetSessionNode.children.push(node);
        testTree.mSessionNodes.push(datasetSessionNode);
        vi.spyOn(datasetSessionNode, "getChildren").mockReturnValue(Promise.resolve([datasetSessionNode]));

        return {
            imperativeProfile,
            node,
            datasetSessionNode,
            testTree,
        };
    }

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("Checking opening of PS Dataset", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        await blockMocks.testTree.renameNode(blockMocks.imperativeProfile.name, blockMocks.node.label.toString(), "newLabel");

        expect(blockMocks.node.label).toEqual("newLabel");
    });

    it("Checking opening of seq ds when rename operation is performed from Favorited seq ds", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        vi.spyOn(SharedContext, "isPds").mockReturnValue(false);
        blockMocks.testTree.mSessionNodes[1].children[0].contextValue = Constants.DS_DS_CONTEXT;
        await blockMocks.testTree.renameNode(blockMocks.imperativeProfile.name, blockMocks.node.label.toString(), "newLabel");
        expect(blockMocks.testTree.mSessionNodes[1].children[0].command.command).toBe("vscode.open");
    });

    it("Checking opening of PDS when rename operation is performed from Favorited PDS", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        vi.spyOn(SharedContext, "isPds").mockReturnValue(true);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: blockMocks.testTree.mSessionNodes[1].getProfile(),
        });
        node.resourceUri = vscode.Uri.from({
            scheme: ZoweScheme.DS,
            path: "/sestest/RENAME.PDS",
        });
        blockMocks.testTree.mSessionNodes[1].children[0].children = [node];
        await blockMocks.testTree.renameNode(blockMocks.imperativeProfile.name, blockMocks.node.label.toString(), "newLabel");
        expect(blockMocks.testTree.mSessionNodes[1].children[0].children[0].command.command).toBe("vscode.open");
    });
});

describe("Dataset Tree Unit Tests - Function createFilterString", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: datasetSessionNode,
            session,
        });
        const testTree = new DatasetTree();
        const historySpy = vi.spyOn(testTree, "getSearchHistory");

        node.pattern = "filter1,filter2";
        datasetSessionNode.children.push(node);
        testTree.mSessionNodes.push(datasetSessionNode);
        vi.spyOn(datasetSessionNode, "getChildren").mockReturnValue(Promise.resolve([node]));
        historySpy.mockReturnValue(["filter1, filter2"]);

        return {
            imperativeProfile,
            node,
            testTree,
            historySpy,
        };
    }

    it("Tests that createFilterString() creates a new filter from a string and a node's old filter", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const newFilterString = await blockMocks.testTree.createFilterString("newFilter", blockMocks.node);

        expect(newFilterString).toEqual("filter1,filter2,newFilter");
    });

    it("Tests that createFilterString() doesn't add a filter twice", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        const newFilterString = await blockMocks.testTree.createFilterString("filter2", blockMocks.node);

        expect(newFilterString).toEqual("filter1,filter2");
    });

    it("Tests that createFilterString() works if the node has no filter applied", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        blockMocks.node.pattern = "";
        blockMocks.historySpy.mockReturnValue([]);

        const newFilterString = await blockMocks.testTree.createFilterString("newFilter", blockMocks.node);

        expect(newFilterString).toEqual("newFilter");
    });
});

describe("Dataset Tree Unit Tests - Function rename", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const datasetFavoritesNode = createDatasetFavoritesNode();
        const mvsApi = createMvsApi(imperativeProfile);
        const mockCheckCurrentProfile = vi.fn();
        bindMvsApi(mvsApi);

        return {
            session,
            imperativeProfile,
            datasetSessionNode,
            datasetFavoritesNode,
            treeView,
            mvsApi,
            profileInstance,
            mockCheckCurrentProfile,
            rename: vi.spyOn(vscode.workspace.fs, "rename").mockImplementation((() => undefined) as any),
        };
    }

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("returns early if errorForUnsavedResource was true", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
        });
        blockMocks.rename.mockClear();
        const errorForUnsavedResource = vi.spyOn(TreeViewUtils, "errorForUnsavedResource").mockResolvedValueOnce(true);
        await testTree.rename(node);
        expect(errorForUnsavedResource).toHaveBeenCalled();
        expect(blockMocks.rename).not.toHaveBeenLastCalledWith(
            { path: "/sestest/HLQ.TEST.RENAME.NODE", scheme: ZoweScheme.DS },
            { path: "/sestest/HLQ.TEST.RENAME.NODE.NEW", scheme: ZoweScheme.DS },
            { overwrite: false }
        );
    });

    it("Tests that rename() renames a node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.NEW");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
        });
        const fav_node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
            contextValue: Constants.DS_FAV_CONTEXT,
        });
        vi.spyOn(testTree, "findFavoritedNode").mockReturnValue(fav_node);
        await testTree.rename(node);
        expect(blockMocks.rename).toHaveBeenLastCalledWith(
            { path: "/sestest/HLQ.TEST.RENAME.NODE", scheme: ZoweScheme.DS },
            { path: "/sestest/HLQ.TEST.RENAME.NODE.NEW", scheme: ZoweScheme.DS },
            { overwrite: false }
        );
    });

    it("Checking function with PS Dataset using Unverified profile", async () => {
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
                    getBaseProfile: vi.fn(),
                };
            }),
        });
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.NEW");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });
        const renameDataSetSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSet");

        await testTree.rename(node);
        expect(renameDataSetSpy).toHaveBeenLastCalledWith(node);
    });

    it("Checking function with PS Dataset given lowercase name", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.new");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });
        const renameDataSetSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSet");

        await testTree.rename(node);
        expect(renameDataSetSpy).toHaveBeenLastCalledWith(node);
    });

    it("Checking function with Favorite PS Dataset", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.NEW");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });
        node.contextValue = "ds_fav";
        testTree.mSessionNodes[1].children.push(node);
        const renameDataSetSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSet");

        await testTree.rename(node);
        expect(renameDataSetSpy).toHaveBeenLastCalledWith(node);
    });
    it("Checking failed attempt to rename PS Dataset", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const defaultError = new Error("Default error message");
        const renameDataSetSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSet").mockRejectedValueOnce(defaultError);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.NEW");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });

        let error;
        try {
            await testTree.rename(node);
        } catch (err) {
            error = err;
        }

        expect(renameDataSetSpy).toHaveBeenLastCalledWith(node);
        expect(error).toBe(defaultError);
    });
    it("Checking function with PDS Member", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("MEM2");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        // Create nodes in Session section
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });
        const child = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            session: blockMocks.session,
        });
        child.contextValue = Constants.DS_MEMBER_CONTEXT;
        // Simulate corresponding nodes in favorites
        const favProfileNode = new ZoweDatasetNode({
            label: blockMocks.imperativeProfile.name,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoritesNode,
            session: blockMocks.session,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favParent = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favProfileNode,
            session: blockMocks.session,
        });
        const favChild = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favParent,
            session: blockMocks.session,
        });
        favParent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        favChild.contextValue = Constants.DS_MEMBER_CONTEXT;
        // Push test nodes to respective arrays
        parent.children.push(child);
        testTree.mSessionNodes[1].children.push(parent);
        favParent.children.push(favChild);
        favProfileNode.children.push(favParent);
        testTree.mFavorites.push(favProfileNode);

        const findEquivalentNodeSpy = vi.spyOn(testTree, "findEquivalentNode");
        const refreshElementSpy = vi.spyOn(testTree, "refreshElement");

        const renameDataSetMemberSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSetMember");

        mocked(Gui.showInputBox).mockImplementation((options) => {
            options.validateInput("HLQ.TEST.RENAME.NODE");
            return Promise.resolve("HLQ.TEST.RENAME.NODE");
        });
        await testTree.rename(child);
        expect(renameDataSetMemberSpy).toHaveBeenLastCalledWith(child);
        expect(findEquivalentNodeSpy).toHaveBeenCalledWith(child.getParent(), false);
        expect(findEquivalentNodeSpy).toHaveBeenCalledWith(child.getParent(), false);
        expect(refreshElementSpy).toHaveBeenCalledWith(child.getParent());
    });

    it("Checking function with PDS", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        // Create nodes in Session section
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.OLDNAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_PDS_CONTEXT,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
            session: blockMocks.session,
        });
        const child = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
            parentNode: parent,
        });
        // Simulate corresponding nodes in favorites
        // Push test nodes to respective arrays
        parent.children.push(child);
        testTree.mSessionNodes[1].children.push(parent);

        const refreshElementSpy = vi.spyOn(testTree, "refreshElement");

        const renameDataSetSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSet");

        mocked(Gui.showInputBox).mockImplementation((options) => {
            return Promise.resolve("HLQ.TEST.NEWNAME.NODE");
        });
        const fav_node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
            contextValue: Constants.DS_FAV_CONTEXT,
        });
        vi.spyOn(testTree, "findFavoritedNode").mockReturnValue(fav_node);
        await testTree.rename(parent);
        expect(renameDataSetSpy).toHaveBeenLastCalledWith(parent);
        expect(parent.resourceUri?.path).toBe("/sestest/HLQ.TEST.NEWNAME.NODE");
        expect(child.resourceUri?.path).toBe("/sestest/HLQ.TEST.NEWNAME.NODE/mem1");
        expect(refreshElementSpy).toHaveBeenCalled();
    });

    it("Tests that rename() restores focus to renamed dataset and shows confirmation message", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.TEST.NEWNAME");
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const revealSpy = vi.spyOn(blockMocks.treeView, "reveal");

        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.OLDNAME",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
        });
        testTree.mSessionNodes[1].children.push(node);

        await testTree.rename(node);

        expect(revealSpy).toHaveBeenCalledWith(node, { select: true, focus: true });
        expect(showMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Data set renamed from HLQ.TEST.OLDNAME to HLQ.TEST.NEWNAME"));
    });

    it("Tests that rename() restores focus to renamed member and shows confirmation message", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(Gui.showInputBox).mockResolvedValueOnce("NEWMEM");
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const revealSpy = vi.spyOn(blockMocks.treeView, "reveal");

        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.DS_PDS_CONTEXT,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
            session: blockMocks.session,
        });
        const member = new ZoweDatasetNode({
            label: "OLDMEM",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
            parentNode: parent,
        });
        parent.children.push(member);
        testTree.mSessionNodes[1].children.push(parent);

        await testTree.rename(member);

        expect(revealSpy).toHaveBeenCalledWith(member, { select: true, focus: true });
        expect(showMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Member renamed from OLDMEM to NEWMEM"));
    });

    it("Checking function with PDS Member given in lowercase", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("mem2");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        // Create nodes in Session section
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });
        const child = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            session: blockMocks.session,
        });
        child.contextValue = Constants.DS_MEMBER_CONTEXT;
        // Simulate corresponding nodes in favorites
        const favProfileNode = new ZoweDatasetNode({
            label: blockMocks.imperativeProfile.name,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoritesNode,
            session: blockMocks.session,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favParent = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favProfileNode,
            session: blockMocks.session,
        });
        const favChild = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favParent,
            session: blockMocks.session,
        });
        favParent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        favChild.contextValue = Constants.DS_MEMBER_CONTEXT;
        // Push test nodes to respective arrays
        parent.children.push(child);
        testTree.mSessionNodes[1].children.push(parent);
        favParent.children.push(favChild);
        favProfileNode.children.push(favParent);
        testTree.mFavorites.push(favProfileNode);
        const renameDataSetMemberSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSetMember");
        const renameMock = vi.spyOn(vscode.workspace.fs, "rename").mockImplementation((() => undefined) as any);
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.NEW");

        await testTree.rename(child);

        expect(renameDataSetMemberSpy).toHaveBeenLastCalledWith(child);
        expect(renameMock).toHaveBeenCalled();
        renameMock.mockRestore();
    });
    it("Checking function with favorite PDS Member", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("MEM2");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        // Create nodes in Session section
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            contextOverride: Constants.PDS_FAV_CONTEXT,
        });
        const child = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            session: blockMocks.session,
        });
        child.contextValue = Constants.DS_MEMBER_CONTEXT;
        // Simulate corresponding nodes in favorites
        const favProfileNode = new ZoweDatasetNode({
            label: blockMocks.imperativeProfile.name,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.datasetFavoritesNode,
            session: blockMocks.session,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
        });
        const favParent = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        const favChild = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favParent,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        favParent.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        favChild.contextValue = Constants.DS_MEMBER_CONTEXT;
        // Push test nodes to respective arrays
        parent.children.push(child);
        testTree.mSessionNodes[1].children.push(parent);
        favParent.children.push(favChild);
        favProfileNode.children.push(favParent);
        testTree.mFavorites.push(favProfileNode);
        const renameDataSetMemberSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSetMember");

        await testTree.rename(favChild);

        expect(renameDataSetMemberSpy).toHaveBeenLastCalledWith(favChild);
    });
    it("Checking failed attempt to rename PDS Member", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const defaultError = new Error("Default error message");
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        const renameDataSetMemberSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSetMember");
        renameDataSetMemberSpy.mockImplementation(() => {
            throw defaultError;
        });
        mocked(vscode.window.showInputBox).mockResolvedValueOnce("MEM2");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });
        const child = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: parent,
            session: blockMocks.session,
        });
        child.contextValue = Constants.DS_MEMBER_CONTEXT;

        let error;
        try {
            await testTree.rename(child);
        } catch (err) {
            error = err;
        }

        expect(renameDataSetMemberSpy).toHaveBeenLastCalledWith(child);
        expect(error).toBe(defaultError);
    });

    it("Tests that rename() validates the dataset name", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
        });
        const renameDataSetSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSet");
        const testValidDsName = async (text: string) => {
            mocked(vscode.window.showInputBox).mockImplementation((options) => {
                options.validateInput(text);
                return Promise.resolve(text);
            });
            await testTree.rename(node);
            expect(renameDataSetSpy).toHaveBeenLastCalledWith(node);
        };

        await testValidDsName("HLQ.TEST.RENAME.NODE.NEW.TEST");
        await testValidDsName("INVALID-DATASET-NAME");
    });

    it("To check if rename of favorited seq ds is performed correctly when the rename operation is performed on the seq ds from the ds tree view ", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.NEW");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
        });
        const fav_node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
        });
        fav_node.contextValue = Constants.DS_FAV_CONTEXT;
        vi.spyOn(testTree, "findFavoritedNode").mockReturnValue(fav_node);
        await testTree.rename(node);
        expect(blockMocks.rename).toHaveBeenLastCalledWith(
            { path: "/sestest/HLQ.TEST.RENAME.NODE", scheme: ZoweScheme.DS },
            { path: "/sestest/HLQ.TEST.RENAME.NODE.NEW", scheme: ZoweScheme.DS },
            { overwrite: false }
        );
    });

    it("Checking rename functionality with favorited PDS ", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        // Create nodes in Session section
        const parent = new ZoweDatasetNode({
            label: "HLQ.TEST.OLDNAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.PDS_FAV_CONTEXT,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
            session: blockMocks.session,
        });
        const child = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
            parentNode: parent,
        });
        // Simulate corresponding nodes in favorites
        // Push test nodes to respective arrays
        parent.children.push(child);
        testTree.mSessionNodes[1].children.push(parent);

        const refreshElementSpy = vi.spyOn(testTree, "refreshElement");

        const renameDataSetSpy = vi.spyOn((DatasetTree as any).prototype, "renameDataSet");

        mocked(Gui.showInputBox).mockImplementation((options) => {
            return Promise.resolve("HLQ.TEST.NEWNAME.NODE");
        });
        vi.spyOn(SharedContext, "isFavorite").mockReturnValue(true);
        await testTree.rename(parent);
        expect(renameDataSetSpy).toHaveBeenLastCalledWith(parent);
        expect(parent.resourceUri?.path).toBe("/sestest/HLQ.TEST.NEWNAME.NODE");
        expect(child.resourceUri?.path).toBe("/sestest/HLQ.TEST.NEWNAME.NODE/mem1");
        expect(refreshElementSpy).toHaveBeenCalled();
    });

    it("Checking rename functionality of favorited pds after renaming the pds from the ds tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.NODE.NEW");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
        });
        const fav_node = new ZoweDatasetNode({
            label: "HLQ.TEST.NEW.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
            contextValue: Constants.PDS_FAV_CONTEXT,
        });
        const child = new ZoweDatasetNode({
            label: "MEM.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            contextOverride: Constants.PDS_FAV_CONTEXT,
            parentNode: fav_node,
            profile: blockMocks.imperativeProfile,
            session: blockMocks.session,
        });
        fav_node.children = [child];
        vi.spyOn(testTree, "findFavoritedNode").mockReturnValue(fav_node);
        vi.spyOn(SharedContext, "isPds").mockReturnValue(true);
        await testTree.rename(node);
        expect(blockMocks.rename).toHaveBeenLastCalledWith(
            { path: "/sestest/HLQ.TEST.RENAME.NODE", scheme: ZoweScheme.DS },
            { path: "/sestest/HLQ.TEST.RENAME.NODE.NEW", scheme: ZoweScheme.DS },
            { overwrite: false }
        );
    });

    it("Tests that rename() of member preserves extension in new URI", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(Gui.showInputBox).mockResolvedValueOnce("NEWMEM");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const node = new ZoweDatasetNode({
            label: "OLDMEM",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });
        node.resourceUri = vscode.Uri.from({
            scheme: ZoweScheme.DS,
            path: "/sestest/HLQ.TEST.PDS/OLDMEM.jcl",
        });

        await testTree.rename(node);

        expect(blockMocks.rename).toHaveBeenLastCalledWith(
            expect.objectContaining({ path: "/sestest/HLQ.TEST.PDS/OLDMEM.jcl", scheme: ZoweScheme.DS }),
            expect.objectContaining({ path: "/sestest/HLQ.TEST.PDS/NEWMEM.jcl", scheme: ZoweScheme.DS }),
            { overwrite: false }
        );
    });

    it("Tests that rename() of ps adds extension in new URI", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
        mocked(Gui.showInputBox).mockResolvedValueOnce("HLQ.TEST.RENAME.COBOL");
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const node = new ZoweDatasetNode({
            label: "HLQ.TEST.RENAME.NODE",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            session: blockMocks.session,
            profile: testTree.mSessionNodes[1].getProfile(),
        });
        node.resourceUri = vscode.Uri.from({
            scheme: ZoweScheme.DS,
            path: "/sestest/HLQ.TEST.RENAME.NODE",
        });

        await testTree.rename(node);

        expect(blockMocks.rename).toHaveBeenLastCalledWith(
            expect.objectContaining({ path: "/sestest/HLQ.TEST.RENAME.NODE", scheme: ZoweScheme.DS }),
            expect.objectContaining({ path: "/sestest/HLQ.TEST.RENAME.COBOL.cbl", scheme: ZoweScheme.DS }),
            { overwrite: false }
        );
    });
});

describe("Dataset Tree Unit Tests - Function checkFilterPattern", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const testTree = new DatasetTree();

        testTree.mSessionNodes.push(datasetSessionNode);

        return {
            session,
            imperativeProfile,
            datasetSessionNode,
            testTree,
        };
    }

    it("should return true when pattern is *", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        expect(blockMocks.testTree.checkFilterPattern("*", "*")).toEqual(true);
    });

    it("should return true when pattern ends with *", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        expect(blockMocks.testTree.checkFilterPattern("SAMPLE*", "SAMPLE*")).toEqual(true);
    });

    it("should return true when pattern starts with *", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        expect(blockMocks.testTree.checkFilterPattern("*SAMPLE", "*SAMPLE")).toEqual(true);
    });

    it("should return true when pattern is of word*word*", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        expect(blockMocks.testTree.checkFilterPattern("SAMPLE*TEST*", "SAMPLE*TEST*")).toEqual(true);
    });

    it("should return true when pattern is of *word*word", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        expect(blockMocks.testTree.checkFilterPattern("*SAMPLE*TEST", "*SAMPLE*TEST")).toEqual(true);
    });

    it("should return true when pattern is of *word*word*", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        expect(blockMocks.testTree.checkFilterPattern("*SAMPLE*TEST*", "*SAMPLE*TEST*")).toEqual(true);
    });

    it("should return true for single char qualifier", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        expect(blockMocks.testTree.checkFilterPattern("A", "A")).toEqual(true);
    });

    it("should return true for 4 qualifier dataset name", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        expect(blockMocks.testTree.checkFilterPattern("A.B.C.D", "A.B.C.D")).toEqual(true);
    });

    it("should return false for wildcard pattern when dataset segment is missing", () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        expect(blockMocks.testTree.checkFilterPattern(undefined as any, "T*")).toEqual(false);
    });
});

describe("Member favorites across successive configuration editor saves", () => {
    beforeEach(() => vi.restoreAllMocks());
    afterEach(() => vi.restoreAllMocks());

    it.each([
        { expanded: false, target: "third", write: "none" },
        { expanded: true, target: "sestest", write: "none" },
        { expanded: true, target: "third", write: "before rebuild" },
        { expanded: false, target: "third", write: "during rebuild" },
        { expanded: true, target: "sestest", write: "during rebuild" },
    ])("keeps the member when expanded=$expanded, target=$target, overlapping write=$write", async ({ expanded, target, write }) => {
        createGlobalMocks();
        const profiles = Profiles.getInstance();
        const initial = createIProfile();
        const storage = new Map<string, unknown>([[PersistenceSchemaEnum.Dataset, { persistence: true, sessions: [initial.name] }]]);
        vi.spyOn(ZoweLocalStorage, "getValue").mockImplementation((key) => structuredClone(storage.get(key)));
        vi.spyOn(ZoweLocalStorage, "setValue").mockImplementation(async (key, value) => {
            storage.set(key, structuredClone(value));
        });
        const tree = new DatasetTree();
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(tree);
        vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(undefined);
        vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(undefined);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "registeredMvsApiTypes").mockReturnValue(["zosmf"]);
        const api = createMvsApi(initial);
        vi.spyOn(api, "getSession").mockReturnValue(createISession());
        vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(api);
        const session = createDatasetSessionNode(createISession(), initial);
        tree.mSessionNodes.push(session);
        const pds = new ZoweDatasetNode({ label: "TEST.PDS", parentNode: session, collapsibleState: vscode.TreeItemCollapsibleState.Collapsed });
        const member = new ZoweDatasetNode({ label: "MEM1", parentNode: pds, collapsibleState: vscode.TreeItemCollapsibleState.None });
        pds.children = [member];
        session.children = [pds];
        await tree.addFavorite(member);

        const rename = async (originalKey: string, newKey: string) => {
            const batch = [{ originalKey, newKey, configPath: "/mock/team.json" }];
            await ProfileRenameGuard.run(batch, vi.fn(), async () => {
                await FavoritePersistenceUtils.applyProfileRenameToStoredTreePersistence(batch);
                profiles.allProfiles = [{ ...initial, name: newKey }];
                await FavoritePersistenceUtils.rebuildSessionNodesAfterProfileRename(batch);
                if (newKey === target && write === "before rebuild") tree.updateFavorites();
                if (newKey === target && write === "during rebuild") {
                    const create = tree.createProfileNodeForFavs.bind(tree);
                    vi.spyOn(tree, "createProfileNodeForFavs").mockImplementationOnce(async (name) => {
                        tree.updateFavorites();
                        return create(name);
                    });
                }
                await FavoritePersistenceUtils.rebuildFavoritesTreesFromPersistence(batch);
            });
            expect(tree.getFavorites()).toEqual([`[${newKey}]: TEST.PDS(MEM1){pds}`]);
            expect(tree.mFavorites.map((node) => node.label)).toEqual([newKey]);
            expect(tree.mFavorites[0].children[0]).toMatchObject({
                label: "TEST.PDS",
                pdsFavoriteState: Definitions.PdsFavoriteState.SpecificMembers,
                favoritedMemberNames: ["MEM1"],
            });
        };

        await rename("sestest", "second");
        const state = expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed;
        tree.onCollapsibleStateChange(tree.mFavorites[0], state);
        tree.onCollapsibleStateChange(tree.mFavorites[0].children[0], state);
        if (expanded) {
            vi.spyOn(DatasetFSProvider.instance, "stat").mockResolvedValue({ type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 });
            expect(await tree.getChildren(tree.mFavorites[0])).toHaveLength(1);
        }
        await rename("second", target);

        const reopened = new DatasetTree();
        await reopened.refreshFavorites();
        expect(reopened.mFavorites.map((node) => node.label)).toEqual([target]);
        const restored = reopened.mFavorites[0].children[0];
        expect(restored).toMatchObject({ label: "TEST.PDS", favoritedMemberNames: ["MEM1"] });
        expect(restored.getProfileName()).toBe(target);
        await reopened.removeFavorite(
            new ZoweDatasetNode({
                label: "MEM1",
                parentNode: restored,
                collapsibleState: vscode.TreeItemCollapsibleState.None,
            })
        );
        expect(reopened.getFavorites()).toEqual([]);
        expect(reopened.mFavorites).toEqual([]);
    });
});

describe("Dataset Tree Unit Tests - Function initializeFavorites", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const datasetFavoritesNode = createDatasetFavoritesNode();

        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(datasetSessionNode);

        return {
            session,
            imperativeProfile,
            datasetSessionNode,
            datasetFavoritesNode,
            testTree,
            log: imperative.Logger.getAppLogger(),
        };
    }

    it("successfully initializes favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: SAMPLE.PO.DS{pds}", "[test]: SAMPLE.PS.DS{ds}", "INVALID*"],
            readVsamFavorites: () => [],
            readMemberFavorites: () => [],
            readMigratedFavorites: () => [],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.label)).toEqual(["SAMPLE.PO.DS", "SAMPLE.PS.DS"]);
    });

    it("refreshes favorite nodes without duplicating items", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: SAMPLE.DS{ds}"],
            readVsamFavorites: () => [],
            readMemberFavorites: () => [],
            readMigratedFavorites: () => [],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.label)).toEqual(["SAMPLE.DS"]);

        await blockMocks.testTree.refreshFavorites();
        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.label)).toEqual(["SAMPLE.DS"]);
    });

    it.each(["pds", "pds.profile=ssh.", "pds.profile=zftp.", "pds.profile=custom."])(
        "restores member-specific PDS favorites with context %s from persistence",
        async (context) => {
            createGlobalMocks();
            const blockMocks = createBlockMocks();

            const persistence = blockMocks.testTree["mPersistence"];
            vi.spyOn(persistence, "readFavorites").mockReturnValue(["[test]: SAMPLE.PS.DS{ds}"]);
            vi.spyOn(persistence, "readVsamFavorites").mockReturnValue([]);
            vi.spyOn(persistence, "readMemberFavorites").mockReturnValue([
                `[test]: SAMPLE.PDS(MEM1){${context}}`,
                `[test]: SAMPLE.PDS(MEM2){${context}}`,
            ]);
            vi.spyOn(persistence, "readMigratedFavorites").mockReturnValue([]);
            await blockMocks.testTree.initializeFavorites(blockMocks.log);

            expect(blockMocks.testTree.mFavorites.length).toBe(1);
            const profileNode = blockMocks.testTree.mFavorites[0];
            expect(profileNode.children?.map((item) => item.label)).toEqual(["SAMPLE.PDS", "SAMPLE.PS.DS"]);

            // Check that the PDS node has the correct member favorites
            const pdsNode = profileNode.children[0] as ZoweDatasetNode;
            expect(pdsNode.pdsFavoriteState).toBe(Definitions.PdsFavoriteState.SpecificMembers);
            expect(pdsNode.favoritedMemberNames).toEqual(["MEM1", "MEM2"]);
            expect(pdsNode.description).toBeUndefined();
            expect(pdsNode.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Collapsed);
            expect(pdsNode.resourceUri.path).toMatch(/\/SAMPLE\.PDS$/);
            expect(SharedContext.isFavoritePds(pdsNode)).toBe(true);
        }
    );

    it.each(["pds", "pds.profile=ssh.", "pds.profile=zftp.", "pds.profile=custom."])(
        "does not duplicate member favorites with context %s when refreshing",
        async (context) => {
            createGlobalMocks();
            const blockMocks = createBlockMocks();

            const persistence = blockMocks.testTree["mPersistence"];
            vi.spyOn(persistence, "readFavorites").mockReturnValue([`[test]: SAMPLE.PDS(MEM1){${context}}`, `[test]: SAMPLE.PDS(MEM2){${context}}`]);
            vi.spyOn(persistence, "readVsamFavorites").mockReturnValue([]);
            vi.spyOn(persistence, "readMemberFavorites").mockReturnValue([]);
            vi.spyOn(persistence, "readMigratedFavorites").mockReturnValue([]);
            await blockMocks.testTree.initializeFavorites(blockMocks.log);

            const profileNode = blockMocks.testTree.mFavorites[0];
            const pdsNode = profileNode.children[0] as ZoweDatasetNode;
            expect(pdsNode.favoritedMemberNames).toEqual(["MEM1", "MEM2"]);

            // Refresh should not duplicate members
            await blockMocks.testTree.refreshFavorites();
            expect(blockMocks.testTree.mFavorites[0].children).toHaveLength(1);
            const pdsNodeAfterRefresh = blockMocks.testTree.mFavorites[0].children[0] as ZoweDatasetNode;
            expect(pdsNodeAfterRefresh.favoritedMemberNames).toEqual(["MEM1", "MEM2"]);
            expect(pdsNodeAfterRefresh.description).toBeUndefined();
        }
    );

    it("successfully initializes migrated favorites from the main favorites list alongside non-migrated favorites, sorted alphabetically", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: Z.SAMPLE.PS.MIGR{ds_migr}", "[test]: A.SAMPLE.PDS.NONMIGR{pds}", "[test]: M.SAMPLE.PDS.MIGR{pds_migr}"],
            readVsamFavorites: () => [],
            readMemberFavorites: () => [],
            readMigratedFavorites: () => [],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        const profileNode = blockMocks.testTree.mFavorites[0];
        expect(profileNode.children?.map((item) => item.label)).toEqual(["A.SAMPLE.PDS.NONMIGR", "M.SAMPLE.PDS.MIGR", "Z.SAMPLE.PS.MIGR"]);

        const nonMigrNode = profileNode.children[0] as ZoweDatasetNode;
        expect(SharedContext.isMigrated(nonMigrNode)).toBe(false);

        const pdsNode = profileNode.children[1] as ZoweDatasetNode;
        expect(SharedContext.isMigrated(pdsNode)).toBe(true);
        expect(pdsNode.wasPds).toBe(true);

        const dsNode = profileNode.children[2] as ZoweDatasetNode;
        expect(SharedContext.isMigrated(dsNode)).toBe(true);
        expect(dsNode.wasPds).toBe(false);
    });

    it("successfully initializes migrated favorites from the migrated favorites list alongside non-migrated favorites, sorted alphabetically", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: A.SAMPLE.PDS.NONMIGR{pds}"],
            readVsamFavorites: () => [],
            readMemberFavorites: () => [],
            readMigratedFavorites: () => ["[test]: Z.SAMPLE.PS.MIGR{ds_migr}", "[test]: M.SAMPLE.PDS.MIGR{pds_migr}"],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        const profileNode = blockMocks.testTree.mFavorites[0];
        expect(profileNode.children?.map((item) => item.label)).toEqual(["A.SAMPLE.PDS.NONMIGR", "M.SAMPLE.PDS.MIGR", "Z.SAMPLE.PS.MIGR"]);

        const nonMigrNode = profileNode.children[0] as ZoweDatasetNode;
        expect(SharedContext.isMigrated(nonMigrNode)).toBe(false);

        const pdsNode = profileNode.children[1] as ZoweDatasetNode;
        expect(SharedContext.isMigrated(pdsNode)).toBe(true);
        expect(pdsNode.wasPds).toBe(true);

        const dsNode = profileNode.children[2] as ZoweDatasetNode;
        expect(SharedContext.isMigrated(dsNode)).toBe(true);
        expect(dsNode.wasPds).toBe(false);
    });
});

describe("Dataset Tree Unit Tests - Function updateFavorites with member favorites", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const fspStat = vi.spyOn(DatasetFSProvider.instance, "stat").mockReturnValue({
            etag: "123ABC",
        } as any);

        return {
            session,
            datasetSessionNode,
            treeView,
            imperativeProfile,
            fspStat,
        };
    }

    it("persists member favorites as separate entries with parenthesized member names", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const parent = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        parent.contextValue = Constants.DS_PDS_CONTEXT;
        const child1 = new ZoweDatasetNode({ label: "MEM1", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        const child2 = new ZoweDatasetNode({ label: "MEM2", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: parent });
        child1.contextValue = Constants.DS_MEMBER_CONTEXT;
        child2.contextValue = Constants.DS_MEMBER_CONTEXT;

        // Add member favorites
        await testTree.addFavorite(child1);
        await testTree.addFavorite(child2);

        // Spy on persistence to verify what gets saved
        const updateFavSpy = vi.spyOn(testTree["mPersistence"], "updateFavorites");
        testTree.updateFavorites();

        const profileLabel = blockMocks.datasetSessionNode.label?.toString();
        expect(updateFavSpy).toHaveBeenCalledWith({
            favorites: [],
            vsamFavorites: [],
            memberFavorites: [`[${profileLabel}]: MY.PDS(MEM1){pds}`, `[${profileLabel}]: MY.PDS(MEM2){pds}`],
            migratedFavorites: [],
        });
    });

    it("persists full PDS favorite as single entry without member names", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);
        const pds = new ZoweDatasetNode({
            label: "MY.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        pds.contextValue = Constants.DS_PDS_CONTEXT;

        // Add entire PDS
        await testTree.addFavorite(pds);

        const updateFavSpy = vi.spyOn(testTree["mPersistence"], "updateFavorites");
        testTree.updateFavorites();

        const profileLabel = blockMocks.datasetSessionNode.label?.toString();
        expect(updateFavSpy).toHaveBeenCalledWith({
            favorites: [`[${profileLabel}]: MY.PDS{pds}`],
            vsamFavorites: [],
            memberFavorites: [],
            migratedFavorites: [],
        });
    });

    it("persists mix of full PDS and member-specific PDS favorites correctly", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const pds1 = new ZoweDatasetNode({
            label: "FULL.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        pds1.contextValue = Constants.DS_PDS_CONTEXT;

        const pds2 = new ZoweDatasetNode({
            label: "MEMBER.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        pds2.contextValue = Constants.DS_PDS_CONTEXT;
        const mem = new ZoweDatasetNode({ label: "MYMEM", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: pds2 });
        mem.contextValue = Constants.DS_MEMBER_CONTEXT;

        // Add entire PDS and a member favorite for different PDS
        await testTree.addFavorite(pds1);
        await testTree.addFavorite(mem);

        const updateFavSpy = vi.spyOn(testTree["mPersistence"], "updateFavorites");
        testTree.updateFavorites();

        const profileLabel = blockMocks.datasetSessionNode.label?.toString();
        expect(updateFavSpy).toHaveBeenCalledWith({
            favorites: [`[${profileLabel}]: FULL.PDS{pds}`],
            vsamFavorites: [],
            memberFavorites: [`[${profileLabel}]: MEMBER.PDS(MYMEM){pds}`],
            migratedFavorites: [],
        });
    });

    it("persists migrated favorites to the migratedFavorites list", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const migratedNode = new ZoweDatasetNode({
            label: "MY.MIGRATED.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        migratedNode.contextValue = Constants.DS_MIGRATED_FILE_CONTEXT;

        await testTree.addFavorite(migratedNode);

        const updateFavSpy = vi.spyOn(testTree["mPersistence"], "updateFavorites");
        testTree.updateFavorites();

        const profileLabel = blockMocks.datasetSessionNode.label?.toString();
        expect(updateFavSpy).toHaveBeenCalledWith({
            favorites: [],
            vsamFavorites: [],
            memberFavorites: [],
            migratedFavorites: [`[${profileLabel}]: MY.MIGRATED.DS{migr}`],
        });
    });
});

describe("Dataset Tree Unit Tests - getChildren marks favorite members in search tree", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const profile = createInstanceOfProfile(imperativeProfile);
        const mvsApi = createMvsApi(imperativeProfile);
        bindMvsApi(mvsApi);

        return {
            session,
            datasetSessionNode,
            treeView,
            profile,
            imperativeProfile,
            mvsApi,
        };
    }

    it("sets _fav context on members of a fully-favorited PDS in the search tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create PDS in search tree with members
        const searchPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        searchPds.contextValue = Constants.DS_PDS_CONTEXT;
        const searchMember = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: searchPds,
            profile: blockMocks.imperativeProfile,
        });
        searchMember.contextValue = Constants.DS_MEMBER_CONTEXT;

        // Mock getChildren to return the member
        vi.spyOn(searchPds, "getChildren").mockResolvedValue([searchMember]);

        // Add entire PDS to favorites (favoritedMemberNames = undefined)
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        // favoritedMemberNames is undefined = fully favorited

        // Set up favorites structure
        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(searchPds);

        // Member should have _fav context since entire PDS is favorited
        const member = children.find((c) => c.label === "MEM1");
        expect(member).toBeDefined();
        expect(SharedContext.isFavorite(member)).toBe(true);
    });

    it("sets _fav context only on specific favorited members in the search tree", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create PDS in search tree with multiple members
        const searchPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        searchPds.contextValue = Constants.DS_PDS_CONTEXT;
        const mem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: searchPds,
            profile: blockMocks.imperativeProfile,
        });
        mem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        const mem2 = new ZoweDatasetNode({
            label: "MEM2",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: searchPds,
            profile: blockMocks.imperativeProfile,
        });
        mem2.contextValue = Constants.DS_MEMBER_CONTEXT;

        vi.spyOn(searchPds, "getChildren").mockResolvedValue([mem1, mem2]);

        // Add only MEM1 to favorites
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        (favPds as ZoweDatasetNode).favoritedMemberNames = ["MEM1"];

        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(searchPds);

        // MEM1 should be favorited, MEM2 should not
        const retMem1 = children.find((c) => c.label === "MEM1");
        const retMem2 = children.find((c) => c.label === "MEM2");
        expect(SharedContext.isFavorite(retMem1)).toBe(true);
        expect(SharedContext.isFavorite(retMem2)).toBe(false);
    });

    it("does not set _fav context when PDS has no favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const searchPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        searchPds.contextValue = Constants.DS_PDS_CONTEXT;
        const mem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: searchPds,
            profile: blockMocks.imperativeProfile,
        });
        mem1.contextValue = Constants.DS_MEMBER_CONTEXT;
        vi.spyOn(searchPds, "getChildren").mockResolvedValue([mem1]);

        // No favorites at all
        testTree.mFavorites = [];

        const children = await testTree.getChildren(searchPds);

        const retMem1 = children.find((c) => c.label === "MEM1");
        expect(SharedContext.isFavorite(retMem1)).toBe(false);
    });

    it("does not set _fav context on members inside a filtered PDS even when the PDS is in favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const filteredPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        filteredPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FILTER_SEARCH;

        const mem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: filteredPds,
            profile: blockMocks.imperativeProfile,
        });
        mem1.contextValue = Constants.DS_MEMBER_CONTEXT;

        vi.spyOn(filteredPds, "getChildren").mockResolvedValue([mem1]);

        // The same PDS is fully favorited
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(filteredPds);
        const retMem = children.find((c) => c.label === "MEM1");

        expect(retMem).toBeDefined();
        expect(SharedContext.isFavorite(retMem)).toBe(false);
        expect(retMem.contextValue).not.toContain(Constants.FAV_SUFFIX);
    });

    it("strips _fav from reused member nodes when PDS becomes filtered", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const filteredPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        filteredPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FILTER_SEARCH;
        filteredPds.memberPattern = "MEM*";

        // Create a member that was reused from a prior non-filtered expansion
        // and carries a stale _fav in its context
        const mem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: filteredPds,
            profile: blockMocks.imperativeProfile,
        });
        mem1.contextValue = Constants.DS_MEMBER_CONTEXT + Constants.FAV_SUFFIX;

        vi.spyOn(filteredPds, "getChildren").mockResolvedValue([mem1]);

        // The same PDS is fully favorited
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(filteredPds);

        // Reused member must have _fav stripped; filtered PDS members are not favoritable
        const retMem = children.find((c) => c.label === "MEM1");
        expect(retMem).toBeDefined();
        expect(SharedContext.isFavorite(retMem)).toBe(false);
        expect(retMem.contextValue).not.toContain(Constants.FAV_SUFFIX);
        expect(retMem.contextValue).toContain(Constants.FILTER_SEARCH);
    });

    it("strips _fav from unfavorited members even when PDS itself has _fav", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const searchPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        searchPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        // Members - MEM1 has stale _fav (was previously unfavorited but _fav persists)
        const mem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: searchPds,
            profile: blockMocks.imperativeProfile,
        });
        mem1.contextValue = Constants.DS_MEMBER_CONTEXT + Constants.FAV_SUFFIX;
        const mem2 = new ZoweDatasetNode({
            label: "MEM2",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: searchPds,
            profile: blockMocks.imperativeProfile,
        });
        mem2.contextValue = Constants.DS_MEMBER_CONTEXT + Constants.FAV_SUFFIX;

        vi.spyOn(searchPds, "getChildren").mockResolvedValue([mem1, mem2]);

        // Favorites: PDS has SpecificMembers - only MEM2 is favorited
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;
        (favPds as ZoweDatasetNode).pdsFavoriteState = Definitions.PdsFavoriteState.SpecificMembers;
        (favPds as ZoweDatasetNode).favoritedMemberNames = ["MEM2"];
        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(searchPds);

        // MEM1 should not have _fav
        const retMem1 = children.find((c) => c.label === "MEM1");
        expect(retMem1).toBeDefined();
        expect(SharedContext.isFavorite(retMem1)).toBe(false);

        // MEM2 should still have _fav
        const retMem2 = children.find((c) => c.label === "MEM2");
        expect(retMem2).toBeDefined();
        expect(SharedContext.isFavorite(retMem2)).toBe(true);
    });

    it("strips stale isFilterSearch from members when PDS filter is reset", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // PDS is not filtered
        const searchPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        searchPds.contextValue = Constants.DS_PDS_CONTEXT;
        searchPds.memberPattern = "";

        // Member carries stale isFilterSearch from the previous filtered expansion
        const mem1 = new ZoweDatasetNode({
            label: "MEM1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: searchPds,
            profile: blockMocks.imperativeProfile,
        });
        mem1.contextValue = Constants.DS_MEMBER_CONTEXT + Constants.FILTER_SEARCH;

        vi.spyOn(searchPds, "getChildren").mockResolvedValue([mem1]);
        testTree.mFavorites = [];

        const children = await testTree.getChildren(searchPds);

        // Member should not have isFilterSearch anymore
        const retMem = children.find((c) => c.label === "MEM1");
        expect(retMem).toBeDefined();
        expect(retMem.contextValue).not.toContain(Constants.FILTER_SEARCH);
        // Member should be eligible for Add to Favorites (no _fav, no isFilterSearch)
        expect(SharedContext.isFavorite(retMem)).toBe(false);
    });
});

describe("Dataset Tree Unit Tests - getChildren marks favorited PDS/DS nodes in search tree", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const profile = createInstanceOfProfile(imperativeProfile);
        const mvsApi = createMvsApi(imperativeProfile);
        bindMvsApi(mvsApi);

        return {
            session,
            datasetSessionNode,
            treeView,
            profile,
            imperativeProfile,
            mvsApi,
        };
    }

    it("marks PDS node with _fav context when it is in favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create a PDS child in the session
        const pdsNode = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT;

        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockResolvedValue([pdsNode]);

        // Add PDS to favorites
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);

        const retPds = children.find((c) => c.label === "SAMPLE.PDS");
        expect(retPds).toBeDefined();
        expect(SharedContext.isFavorite(retPds)).toBe(true);
    });

    it("marks DS node with _fav context when it is in favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Create a DS child in the session
        const dsNode = new ZoweDatasetNode({
            label: "SAMPLE.SEQ.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_DS_CONTEXT;

        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockResolvedValue([dsNode]);

        // Add DS to favorites
        const favDs = new ZoweDatasetNode({
            label: "SAMPLE.SEQ.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
        });
        favDs.contextValue = Constants.DS_DS_CONTEXT + Constants.FAV_SUFFIX;

        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favDs];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);

        const retDs = children.find((c) => c.label === "SAMPLE.SEQ.DS");
        expect(retDs).toBeDefined();
        expect(SharedContext.isFavorite(retDs)).toBe(true);
    });

    it("does not mark PDS/DS nodes when they are not in favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const pdsNode = new ZoweDatasetNode({
            label: "OTHER.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT;
        const dsNode = new ZoweDatasetNode({
            label: "OTHER.DS",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        dsNode.contextValue = Constants.DS_DS_CONTEXT;

        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockResolvedValue([pdsNode, dsNode]);
        testTree.mFavorites = [];

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);

        expect(SharedContext.isFavorite(children.find((c) => c.label === "OTHER.PDS"))).toBe(false);
        expect(SharedContext.isFavorite(children.find((c) => c.label === "OTHER.DS"))).toBe(false);
    });

    it("does not mark filtered PDS with _fav even when the same PDS is in favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        const pdsNode = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT + Constants.FILTER_SEARCH;

        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockResolvedValue([pdsNode]);

        // Add the same unfiltered PDS to favorites
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);
        const retPds = children.find((c) => c.label === "SAMPLE.PDS");

        expect(retPds).toBeDefined();
        expect(SharedContext.isFavorite(retPds)).toBe(false);
        expect(retPds.contextValue).not.toContain(Constants.FAV_SUFFIX);
    });

    it("strips _fav from a reused PDS node that already had _fav before becoming filtered", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        mocked(Profiles.getInstance).mockReturnValue(blockMocks.profile);
        const testTree = new DatasetTree();
        testTree.mSessionNodes.push(blockMocks.datasetSessionNode);

        // Simulate a reused PDS node that already has _fav and isFilterSearch
        const pdsNode = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
            profile: blockMocks.imperativeProfile,
        });
        // simulates the buggy state: _fav before isFilterSearch
        pdsNode.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX + Constants.FILTER_SEARCH;

        vi.spyOn(testTree.mSessionNodes[1], "getChildren").mockResolvedValue([pdsNode]);

        // Add the same PDS to favorites
        const favPds = new ZoweDatasetNode({
            label: "SAMPLE.PDS",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testTree.mSessionNodes[1],
        });
        favPds.contextValue = Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX;

        const profileNodeInFavs = new ZoweDatasetNode({
            label: blockMocks.datasetSessionNode.label as string,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        });
        profileNodeInFavs.contextValue = Constants.FAV_PROFILE_CONTEXT;
        profileNodeInFavs.children = [favPds];
        testTree.mFavorites = [profileNodeInFavs];

        const children = await testTree.getChildren(testTree.mSessionNodes[1]);
        const retPds = children.find((c) => c.label === "SAMPLE.PDS");

        expect(retPds).toBeDefined();
        // Even a reused node with stale _fav must not be favorited when it's filtered
        expect(SharedContext.isFavorite(retPds)).toBe(false);
        expect(retPds.contextValue).not.toContain(Constants.FAV_SUFFIX);
    });
});

describe("Dataset Tree Unit Tests - Sorting and Filtering operations", () => {
    createGlobalMocks();
    mocked(vscode.window.createTreeView).mockReturnValueOnce(createTreeView());
    const tree = new DatasetTree();
    const nodesForSuite = (): Record<string, IZoweDatasetTreeNode> => {
        const session = new ZoweDatasetNode({
            label: "testSession",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: createISession(),
        });
        session.contextValue = Constants.DS_SESSION_CONTEXT;
        const pds = new ZoweDatasetNode({
            label: "testPds",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: session,
        });
        pds.contextValue = Constants.DS_PDS_CONTEXT;

        const nodeA = new ZoweDatasetNode({
            label: "A",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: pds,
        });
        vi.spyOn(nodeA, "getStats").mockReturnValue({ user: "someUser", createdDate: new Date(), modifiedDate: new Date() });
        const nodeB = new ZoweDatasetNode({
            label: "B",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: pds,
        });
        vi.spyOn(nodeB, "getStats").mockReturnValue({
            user: "anotherUser",
            createdDate: new Date("2021-01-01T12:00:00"),
            modifiedDate: new Date("2022-01-01T12:00:00"),
        });
        const nodeC = new ZoweDatasetNode({
            label: "C",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: pds,
        });
        vi.spyOn(nodeC, "getStats").mockReturnValue({
            user: "someUser",
            createdDate: new Date("2022-02-01T12:00:00"),
            modifiedDate: new Date("2022-03-15T16:30:00"),
        });
        pds.children = [nodeA, nodeB, nodeC];
        pds.sort = {
            method: Sorting.DatasetSortOpts.Name,
            direction: Sorting.SortDirection.Ascending,
        };
        session.children = [pds];

        return {
            session,
            pds,
        };
    };

    const getBlockMocks = (): Record<string, MockInstance> => ({
        nodeDataChanged: vi.spyOn(DatasetTree.prototype, "nodeDataChanged"),
        refreshElement: vi.spyOn(DatasetTree.prototype, "refreshElement"),
        showQuickPick: vi.spyOn(Gui, "showQuickPick"),
        showInputBox: vi.spyOn(Gui, "showInputBox"),
    });

    beforeEach(() => {
        const mocks = getBlockMocks();
        vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(undefined);

        for (const mock of Object.values(mocks)) {
            mock.mockClear();
        }
    });

    afterEach(() => {
        const mocks = getBlockMocks();
        for (const mock of Object.values(mocks)) {
            mock.mockClear();
        }

        vi.spyOn(DatasetTree.prototype, "getSortSetting").mockRestore();
    });

    afterAll(() => {
        const mocks = getBlockMocks();
        for (const mock of Object.values(mocks)) {
            mock.mockRestore();
        }
    });

    describe("sortBy & sortPdsMembersDialog", () => {
        // for sorting, we shouldn't need to refresh since all nodes
        // should be intact, just in a different order
        it("does nothing if no children exist", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            // case 1: called on PDS node
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });
            nodes.pds.children = [];
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).not.toHaveBeenCalled();

            // case 2: called on session node
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });
            nodes.session.children = [];
            await tree.sortPdsMembersDialog(nodes.session);
            expect(mocks.nodeDataChanged).not.toHaveBeenCalled();
        });

        it("sorts by name", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "B", "C"]);
            expect(nodes.pds.children?.reduce((val, cur) => val + (cur.description as string), "")).toBe("");
        });

        it("sorts by created date", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            nodes.pds.sort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Descending,
            };
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Created" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "C", "B"]);
        });

        it("sorts by created date: handling 2 nodes with same date", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            nodes.pds.sort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Descending,
            };
            // insert node with same date modified
            const nodeD = new ZoweDatasetNode({
                label: "D",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: nodes.pds,
                session: createISession(),
            });
            vi.spyOn(nodeD, "getStats").mockReturnValue({
                user: "someUser",
                createdDate: new Date("2021-01-01T12:00:00"),
                modifiedDate: new Date("2022-03-15T16:30:00"),
            });
            nodes.pds.children = [...(nodes.pds.children ?? []), nodeD];
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Created" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "C", "D", "B"]);
        });

        it("sorts by created date: handling a invalid date", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            // insert node with same date modified
            const nodeD = new ZoweDatasetNode({
                label: "D",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: nodes.pds,
                session: createISession(),
            });
            vi.spyOn(nodeD, "getStats").mockReturnValue({
                user: "someUser",
                createdDate: new Date("not a valid date"),
                modifiedDate: new Date("2022-03-15T16:30:00"),
            });
            nodes.pds.children = [...(nodes.pds.children ?? []), nodeD];
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Created" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
        });

        it("sorts by created date: handling node with undefined property", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            delete (nodes.pds.children as any)[1].getStats().createdDate;
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Created" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["C", "A", "B"]);
        });

        it("sorts by last modified date", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Modified" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["B", "C", "A"]);
        });

        it("sorts by last modified date: handling 2 nodes with same date", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(fold) Sort Direction" });
            mocks.showQuickPick.mockResolvedValueOnce({ label: "Descending" });
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Modified" });
            // insert node with same date modified
            const nodeD = new ZoweDatasetNode({
                label: "D",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: nodes.pds,
                session: createISession(),
            });
            vi.spyOn(nodeD, "getStats").mockReturnValue({
                user: "someUser",
                createdDate: new Date("2021-01-01T12:00:00"),
                modifiedDate: new Date("2022-03-15T16:30:00"),
            });
            nodes.pds.children = [...(nodes.pds.children ?? []), nodeD];
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "D", "C", "B"]);
        });

        it("sorts by last modified date: handling node with undefined property", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            delete (nodes.pds.children as any)[1].getStats().modifiedDate;
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Modified" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["C", "A", "B"]);
        });

        it("sorts by user ID", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(account) User ID" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["B", "A", "C"]);
        });

        it("sorts by user ID: handling node with undefined property", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            delete (nodes.pds.children as any)[0].getStats().user;
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(account) User ID" });
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["B", "C", "A"]);
        });

        it("returns to sort selection dialog when sort direction selection is canceled", async () => {
            const sortPdsMembersDialog = vi.spyOn(tree, "sortPdsMembersDialog");
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(fold) Sort Direction" });
            mocks.showQuickPick.mockResolvedValueOnce(undefined);
            await tree.sortPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).not.toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(sortPdsMembersDialog).toHaveBeenCalledTimes(2);
        });

        it("sorting by session: descriptions are reset when sorted by name", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });
            await tree.sortPdsMembersDialog(nodes.session);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "B", "C"]);
            expect(nodes.pds.children?.reduce((val, cur) => val + (cur.description as string), "")).toBe("");
        });

        it("loads sort settings from persistence when available", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            nodes.pds.sort = undefined;

            const persistedSort = {
                method: Sorting.DatasetSortOpts.DateCreated,
                direction: Sorting.SortDirection.Descending,
            };
            vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(persistedSort);

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });
            await tree.sortPdsMembersDialog(nodes.pds);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect((nodes.pds.sort as any)?.method).toBe(Sorting.DatasetSortOpts.Name);
            expect((nodes.pds.sort as any)?.direction).toBe(Sorting.SortDirection.Descending);
        });

        it("falls back to default sort options when no persistence available", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            nodes.pds.sort = undefined;

            vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(undefined);

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Created" });
            await tree.sortPdsMembersDialog(nodes.pds);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect((nodes.pds.sort as any)?.method).toBe(Sorting.DatasetSortOpts.DateCreated);
            expect((nodes.pds.sort as any)?.direction).toBe(Sorting.SortDirection.Ascending);
        });

        it("saves sort settings to persistence after sorting", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            const addSortSettingSpy = vi.spyOn(DatasetTree.prototype, "addSortSetting");

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(account) User ID" });
            await tree.sortPdsMembersDialog(nodes.pds);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(addSortSettingSpy).toHaveBeenCalledWith(
                nodes.pds,
                expect.objectContaining({
                    method: Sorting.DatasetSortOpts.UserId,
                    direction: expect.any(Number),
                })
            );
        });

        it("preserves existing sort direction when changing sort method", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            nodes.pds.sort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Descending,
            };

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Modified" });
            await tree.sortPdsMembersDialog(nodes.pds);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(nodes.pds.sort?.method).toBe(Sorting.DatasetSortOpts.LastModified);
            expect(nodes.pds.sort?.direction).toBe(Sorting.SortDirection.Descending);
        });

        it("updates sort direction and persists when sort direction option is selected", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            const addSortSettingSpy = vi.spyOn(DatasetTree.prototype, "addSortSetting");

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(fold) Sort Direction" });
            mocks.showQuickPick.mockResolvedValueOnce("Ascending");
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });

            await tree.sortPdsMembersDialog(nodes.pds);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(nodes.pds.sort?.direction).toBe(Sorting.SortDirection.Ascending);
            expect(addSortSettingSpy).toHaveBeenCalledWith(
                nodes.pds,
                expect.objectContaining({
                    direction: Sorting.SortDirection.Ascending,
                })
            );
        });

        it("applies persisted sort settings to session nodes", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            nodes.session.sort = undefined;

            const persistedSessionSort = {
                method: Sorting.DatasetSortOpts.LastModified,
                direction: Sorting.SortDirection.Descending,
            };
            vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(persistedSessionSort);

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(account) User ID" });
            await tree.sortPdsMembersDialog(nodes.session);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect((nodes.session.sort as any)?.method).toBe(Sorting.DatasetSortOpts.UserId);
            expect((nodes.session.sort as any)?.direction).toBe(Sorting.SortDirection.Descending);
        });

        it("does not interfere with sort when getSortSetting returns undefined", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(undefined);

            nodes.pds.sort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Ascending,
            };

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Created" });
            await tree.sortPdsMembersDialog(nodes.pds);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(nodes.pds.sort?.method).toBe(Sorting.DatasetSortOpts.DateCreated);
            expect(nodes.pds.sort?.direction).toBe(Sorting.SortDirection.Ascending);
        });

        it("persists sort settings across session closure and reopening", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            const customSort = {
                method: Sorting.DatasetSortOpts.LastModified,
                direction: Sorting.SortDirection.Descending,
            };

            const addSortSettingSpy = vi.spyOn(DatasetTree.prototype, "addSortSetting");

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(fold) Sort Direction" });
            mocks.showQuickPick.mockResolvedValueOnce("Descending");
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(calendar) Date Modified" });

            await tree.sortPdsMembersDialog(nodes.pds);

            expect(addSortSettingSpy).toHaveBeenCalledWith(
                nodes.pds,
                expect.objectContaining({
                    method: Sorting.DatasetSortOpts.LastModified,
                    direction: Sorting.SortDirection.Descending,
                })
            );

            nodes.pds.sort = undefined;

            vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(customSort);

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(account) User ID" });
            await tree.sortPdsMembersDialog(nodes.pds);

            expect((nodes.pds.sort as any)?.method).toBe(Sorting.DatasetSortOpts.UserId);
            expect((nodes.pds.sort as any)?.direction).toBe(Sorting.SortDirection.Descending);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
        });

        it("uses persisted sort settings in favorites tree when session node is favorited", async () => {
            const mocks = getBlockMocks();

            const persistedSort = {
                method: Sorting.DatasetSortOpts.DateCreated,
                direction: Sorting.SortDirection.Descending,
            };

            const testTree = new DatasetTree();
            const favProfileNode = new ZoweDatasetNode({
                label: "testProfile",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testTree.mFavoriteSession,
                contextOverride: Constants.FAV_PROFILE_CONTEXT,
            });

            const favPdsNode = new ZoweDatasetNode({
                label: "testPds",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: favProfileNode,
                contextOverride: Constants.PDS_FAV_CONTEXT,
            });

            const favNodeA = new ZoweDatasetNode({
                label: "A",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: favPdsNode,
            });
            vi.spyOn(favNodeA, "getStats").mockReturnValue({ user: "someUser", createdDate: new Date(), modifiedDate: new Date() });

            const favNodeB = new ZoweDatasetNode({
                label: "B",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: favPdsNode,
            });
            vi.spyOn(favNodeB, "getStats").mockReturnValue({
                user: "anotherUser",
                createdDate: new Date("2021-01-01T12:00:00"),
                modifiedDate: new Date("2022-01-01T12:00:00"),
            });

            const favNodeC = new ZoweDatasetNode({
                label: "C",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: favPdsNode,
            });
            vi.spyOn(favNodeC, "getStats").mockReturnValue({
                user: "someUser",
                createdDate: new Date("2022-02-01T12:00:00"),
                modifiedDate: new Date("2022-03-15T16:30:00"),
            });

            favPdsNode.children = [favNodeA, favNodeB, favNodeC];
            favProfileNode.children.push(favPdsNode);
            testTree.mFavorites.push(favProfileNode);

            vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(persistedSort);

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });
            await tree.sortPdsMembersDialog(favPdsNode);

            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();

            expect(favPdsNode.sort?.method).toBe(Sorting.DatasetSortOpts.Name);
            expect(favPdsNode.sort?.direction).toBe(Sorting.SortDirection.Descending);

            expect(favPdsNode.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["C", "B", "A"]);
        });

        it("allows changing sort direction when node already has sort set and persistence exists", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            nodes.pds.sort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Descending,
            };

            const persistedSort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Descending,
            };
            const getSortSettingSpy = vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(persistedSort);

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(fold) Sort Direction" });
            mocks.showQuickPick.mockResolvedValueOnce("Ascending");
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });

            await tree.sortPdsMembersDialog(nodes.pds);

            expect(nodes.pds.sort?.direction).toBe(Sorting.SortDirection.Ascending);
            expect(nodes.pds.sort?.method).toBe(Sorting.DatasetSortOpts.Name);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();

            getSortSettingSpy.mockRestore();
        });

        it("does not let persistence override sort direction changes by user", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            nodes.pds.sort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Ascending,
            };

            const persistedSort = {
                method: Sorting.DatasetSortOpts.Name,
                direction: Sorting.SortDirection.Ascending,
            };
            vi.spyOn(DatasetTree.prototype, "getSortSetting").mockReturnValue(persistedSort);
            const addSortSettingSpy = vi.spyOn(DatasetTree.prototype, "addSortSetting");

            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(fold) Sort Direction" });
            mocks.showQuickPick.mockResolvedValueOnce("Descending");
            mocks.showQuickPick.mockResolvedValueOnce({ label: "$(case-sensitive) Name" });

            await tree.sortPdsMembersDialog(nodes.pds);

            expect(nodes.pds.sort?.direction).toBe(Sorting.SortDirection.Descending);

            expect(addSortSettingSpy).toHaveBeenCalledWith(
                nodes.pds,
                expect.objectContaining({
                    method: Sorting.DatasetSortOpts.Name,
                    direction: Sorting.SortDirection.Descending,
                })
            );
        });
    });

    describe("filterBy & filterPdsMembersDialog", () => {
        afterEach(() => {
            const mocks = getBlockMocks();
            for (const mock of Object.values(mocks)) {
                mock.mockReset();
            }
        });

        afterAll(() => {
            const mocks = getBlockMocks();
            for (const mock of Object.values(mocks)) {
                mock.mockRestore();
            }
        });

        it("calls refreshElement if PDS children were removed from a previous filter", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(calendar) Date Modified" as any);
            mocks.showInputBox.mockResolvedValueOnce("2022-01-01");

            nodes.pds.filter = { method: Sorting.DatasetFilterOpts.UserId, value: "invalidUserId" };
            nodes.pds.children = [];
            await tree.filterPdsMembersDialog(nodes.pds);
            // nodeDataChanged called once to show new description
            expect(mocks.nodeDataChanged).toHaveBeenCalledWith(nodes.pds);
            expect(mocks.refreshElement).toHaveBeenCalledWith(nodes.pds);
        });

        it("returns to filter selection dialog when filter entry is canceled", async () => {
            const filterPdsMembersSpy = vi.spyOn(tree, "filterPdsMembersDialog");
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(calendar) Date Modified" as any);
            mocks.showInputBox.mockResolvedValueOnce(undefined);
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).not.toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(filterPdsMembersSpy).toHaveBeenCalledTimes(2);
        });

        it("filters single PDS by last modified date", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(calendar) Date Modified" as any);
            mocks.showInputBox.mockResolvedValueOnce("2022-03-15");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["C"]);
        });

        it("filters single PDS by user ID", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(account) User ID" as any);
            mocks.showInputBox.mockResolvedValueOnce("anotherUser");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["B"]);
        });

        it("filters single PDS by date created", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(calendar) Date Created" as any);
            mocks.showInputBox.mockResolvedValueOnce("2022-02-01");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["C"]);
        });

        it("filters single PDS by name", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(case-sensitive) Name" as any);
            mocks.showInputBox.mockResolvedValueOnce("A");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A"]);
        });

        it("filters single PDS by name with wildcard", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(case-sensitive) Name" as any);
            mocks.showInputBox.mockResolvedValueOnce("*");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "B", "C"]);
        });

        it("filters PDS by name prefix wildcard returning only matching members", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();

            const mem1 = new ZoweDatasetNode({
                label: "MEM1",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: nodes.pds,
            });
            const mem2 = new ZoweDatasetNode({
                label: "MEM2",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: nodes.pds,
            });
            const other = new ZoweDatasetNode({
                label: "OTHER",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: nodes.pds,
            });
            nodes.pds.children = [mem1, mem2, other];

            mocks.showQuickPick.mockResolvedValueOnce("$(case-sensitive) Name" as any);
            mocks.showInputBox.mockResolvedValueOnce("MEM*");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["MEM1", "MEM2"]);
        });

        it("filters PDS by comma-separated names returning matching members", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(case-sensitive) Name" as any);
            mocks.showInputBox.mockResolvedValueOnce("A,C");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "C"]);
        });

        it("filters PDS by comma-separated user IDs returning matching members", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(account) User ID" as any);
            mocks.showInputBox.mockResolvedValueOnce("someUser,anotherUser");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["A", "B", "C"]);
        });

        it("filters PDS by comma-separated modified dates returning matching members", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            mocks.showQuickPick.mockResolvedValueOnce("$(calendar) Date Modified" as any);
            mocks.showInputBox.mockResolvedValueOnce("2022-01-01,2022-03-15");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(nodes.pds.children?.map((c: IZoweDatasetTreeNode) => c.label)).toStrictEqual(["B", "C"]);
        });

        it("filters PDS members using the session node filter", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            const uidString = "$(account) User ID" as any;
            const anotherUser = "anotherUser";
            mocks.showQuickPick.mockResolvedValueOnce(uidString).mockResolvedValueOnce(uidString);
            mocks.showInputBox.mockResolvedValueOnce(anotherUser).mockResolvedValueOnce(anotherUser);

            // case 1: old filter was set on session, just refresh PDS to use new filter
            nodes.session.filter = {
                method: Sorting.DatasetFilterOpts.LastModified,
                value: "2020-01-01",
            };
            await tree.filterPdsMembersDialog(nodes.session);
            expect(mocks.refreshElement).toHaveBeenCalled();

            // case 2: no old filter present, PDS has children to be filtered
            nodes.session.filter = undefined;
            await tree.filterPdsMembersDialog(nodes.session);
            expect(mocks.nodeDataChanged).toHaveBeenCalled();
        });

        it("clears filter for a PDS when selected in dialog", async () => {
            const mocks = getBlockMocks();
            const nodes = nodesForSuite();
            const resp = "$(clear-all) Clear filter for PDS" as any;
            mocks.showQuickPick.mockResolvedValueOnce(resp);
            const updateFilterForNode = vi.spyOn(DatasetTree.prototype, "updateFilterForNode");
            await tree.filterPdsMembersDialog(nodes.pds);
            expect(mocks.refreshElement).not.toHaveBeenCalled();
            expect(updateFilterForNode).toHaveBeenCalledWith(nodes.pds, null, false);
        });

        it("filterBy returns true for LastModified when value is not a valid date", () => {
            const nodes = nodesForSuite();
            const filterFn = ZoweDatasetNode.filterBy({ method: Sorting.DatasetFilterOpts.LastModified, value: "not-a-date" });
            for (const child of nodes.pds.children) {
                expect(filterFn(child)).toBe(true);
            }
        });

        it("filterBy returns true for DateCreated when value is not a valid date", () => {
            const nodes = nodesForSuite();
            const filterFn = ZoweDatasetNode.filterBy({ method: Sorting.DatasetFilterOpts.DateCreated, value: "not-a-date" });
            for (const child of nodes.pds.children) {
                expect(filterFn(child)).toBe(true);
            }
        });

        it("filterBy excludes members with no modified date when filtering by Date Modified", () => {
            const nodes = nodesForSuite();
            (nodes.pds.children[0].getStats as Mock).mockReturnValue({ user: "someUser" });

            const filterFn = ZoweDatasetNode.filterBy({ method: Sorting.DatasetFilterOpts.LastModified, value: "2022-03-15" });
            expect(filterFn(nodes.pds.children[0])).toBe(false);
            expect(filterFn(nodes.pds.children[1])).toBe(false);
            expect(filterFn(nodes.pds.children[2])).toBe(true);
        });

        it("filterBy excludes members with no creation date when filtering by Date Created", () => {
            const nodes = nodesForSuite();
            (nodes.pds.children[0].getStats as Mock).mockReturnValue({ user: "someUser" });

            const filterFn = ZoweDatasetNode.filterBy({ method: Sorting.DatasetFilterOpts.DateCreated, value: "2022-02-01" });
            expect(filterFn(nodes.pds.children[0])).toBe(false);
            expect(filterFn(nodes.pds.children[1])).toBe(false);
            expect(filterFn(nodes.pds.children[2])).toBe(true);
        });

        it("filterBy returns true for an unrecognised filter method", () => {
            const nodes = nodesForSuite();
            // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
            const filterFn = ZoweDatasetNode.filterBy({ method: 99 as Sorting.DatasetFilterOpts, value: "anything" });
            for (const child of nodes.pds.children) {
                expect(filterFn(child)).toBe(true);
            }
        });

        it("filterBy returns true for nodes whose parent is not a PDS", () => {
            const nodes = nodesForSuite();
            const filterFn = ZoweDatasetNode.filterBy({ method: Sorting.DatasetFilterOpts.Name, value: "testPds" });
            expect(filterFn(nodes.pds)).toBe(true);
            expect(filterFn(nodes.session)).toBe(true);
        });

        it("filterBy matches user ID regardless of letter case", () => {
            const nodes = nodesForSuite();
            // nodeB has user ID "anotherUser"; filtering should not be case-sensitive
            for (const filterValue of ["anotheruser", "ANOTHERUSER", "AnotherUser"]) {
                const filterFn = ZoweDatasetNode.filterBy({ method: Sorting.DatasetFilterOpts.UserId, value: filterValue });
                expect(filterFn(nodes.pds.children[0])).toBe(false);
                expect(filterFn(nodes.pds.children[1])).toBe(true);
                expect(filterFn(nodes.pds.children[2])).toBe(false);
            }
        });

        it("filterBy does not match any member for an unknown user ID", () => {
            const nodes = nodesForSuite();
            const filterFn = ZoweDatasetNode.filterBy({ method: Sorting.DatasetFilterOpts.UserId, value: "unknownUser" });
            for (const child of nodes.pds.children) {
                expect(filterFn(child)).toBe(false);
            }
        });

        it("validates date filter input correctly via validateInput callback", async () => {
            const mocks = getBlockMocks();
            let capturedValidateInput: ((v: string) => string) | undefined;
            mocks.showQuickPick.mockResolvedValueOnce("$(calendar) Date Modified" as any);
            mocks.showInputBox.mockImplementation((opts: vscode.InputBoxOptions) => {
                capturedValidateInput = opts.validateInput as (v: string) => string;
                return Promise.resolve("2022-03-15") as any;
            });
            await tree.filterPdsMembersDialog(nodesForSuite().pds);
            expect(capturedValidateInput).toBeDefined();
            expect(capturedValidateInput("2022-03-15")).toBeNull();
            expect(capturedValidateInput("2022-03-15,2022-01-01")).toBeNull();
            expect(capturedValidateInput("not-a-date")).toBeTruthy();
            expect(capturedValidateInput("2022-03-15,not-a-date")).toBeTruthy();
        });
    });

    describe("removeSearchHistory", () => {
        it("removes the search item passed in from the current history", () => {
            tree.addSearchHistory("test");
            expect(tree.getSearchHistory().length).toEqual(1);
            tree.removeSearchHistory("test");
            expect(tree.getSearchHistory().length).toEqual(0);
        });
    });

    describe("resetSearchHistory", () => {
        it("clears the entire search history", () => {
            tree.addSearchHistory("test1");
            tree.addSearchHistory("test2");
            tree.addSearchHistory("test3");
            tree.addSearchHistory("test4");
            expect(tree.getSearchHistory().length).toEqual(4);
            tree.resetSearchHistory();
            expect(tree.getSearchHistory().length).toEqual(0);
        });
    });

    describe("resetSearchedKeywordHistory", () => {
        it("clears the entire search keyword history", () => {
            tree.addSearchedKeywordHistory("test1");
            tree.addSearchedKeywordHistory("test2");
            tree.addSearchedKeywordHistory("test3");
            tree.addSearchedKeywordHistory("test4");
            expect(tree["mPersistence"]["mSearchedKeywordHistory"].length).toEqual(4);
            tree.resetSearchedKeywordHistory();
            expect(tree["mPersistence"]["mSearchedKeywordHistory"].length).toEqual(0);
        });
    });

    describe("resetFileHistory", () => {
        it("clears the entire file history", () => {
            tree.addFileHistory("test1");
            tree.addFileHistory("test2");
            tree.addFileHistory("test3");
            tree.addFileHistory("test4");
            expect(tree["mPersistence"]["mFileHistory"].length).toEqual(4);
            tree.resetFileHistory();
            expect(tree["mPersistence"]["mFileHistory"].length).toEqual(0);
        });
    });

    describe("addDsTemplate", () => {
        it("adds a new DS template to the persistent object", async () => {
            const mockTemplates = [{ test1: {} }, { test2: {} }, { test3: {} }];
            const newTemplate = { test: {} };
            mockTemplates.unshift(newTemplate as any);
            vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
                inspect: vi.fn().mockReturnValue({ globalValue: mockTemplates }),
            } as any);
            Object.defineProperty(vscode.workspace, "workspaceFolders", { value: [], configurable: true });
            const infoLoggerSpy = vi.spyOn(ZoweLogger, "info");
            const setValueSpy = vi.spyOn(SettingsConfig, "setDirectValue").mockImplementation((() => undefined) as any);
            // Object.defineProperty(SettingsConfig, "setDirectValue", { value: vi.fn(), configurable: true });

            await tree.addDsTemplate(newTemplate as any);
            expect(infoLoggerSpy).toHaveBeenCalledWith("Adding new data set template {0}.");
            expect(setValueSpy).toHaveBeenCalled();
            infoLoggerSpy.mockClear();
            setValueSpy.mockClear();
        });
    });

    describe("getSessions", () => {
        it("gets all the available sessions from persistent object", () => {
            tree["mPersistence"]["mSessions"] = ["sestest"];
            expect(tree.getSessions()).toEqual(["sestest"]);
        });
    });

    describe("getDsTemplates", () => {
        it("gets all the DS templates from persistent object", () => {
            const mockTemplates = [{ test1: {} }, { test2: {} }, { test3: {} }];
            Object.defineProperty(SettingsConfig, "getDirectValue", {
                value: vi.fn().mockReturnValue(mockTemplates),
                configurable: true,
            });
            expect(tree.getDsTemplates()).toEqual(mockTemplates);
        });
    });

    describe("getFavorites", () => {
        it("gets all the favorites from persistent object", () => {
            vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue({
                favorites: ["test1"],
                vsamFavorites: ["test2"],
                memberFavorites: ["test3"],
                migratedFavorites: ["test4"],
            } as any);
            expect(tree.getFavorites()).toEqual(["test1", "test2", "test3", "test4"]);
        });
    });
});

describe("Dataset Tree Unit Tests - Function openWithEncoding", () => {
    it("sets binary encoding if selection was made", async () => {
        const node = new ZoweDatasetNode({ label: "encodingTest", collapsibleState: vscode.TreeItemCollapsibleState.None });
        const setEncodingMock = vi.spyOn(node, "setEncoding").mockImplementation((() => undefined) as any);
        node.openDs = vi.fn();
        vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValueOnce({ kind: "binary" });
        await DatasetTree.prototype.openWithEncoding(node);
        expect(setEncodingMock).toHaveBeenCalledWith({ kind: "binary" });
        expect(node.openDs).toHaveBeenCalledTimes(1);
        setEncodingMock.mockRestore();
    });

    it("sets text encoding if selection was made", async () => {
        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(true);
        const node = new ZoweDatasetNode({ label: "encodingTest", collapsibleState: vscode.TreeItemCollapsibleState.None });
        const setEncodingMock = vi.spyOn(node, "setEncoding").mockImplementation((() => undefined) as any);
        node.openDs = vi.fn();
        vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValueOnce({ kind: "text" });
        await DatasetTree.prototype.openWithEncoding(node);
        expect(setEncodingMock).toHaveBeenCalledWith({ kind: "text" });
        expect(node.openDs).toHaveBeenCalledTimes(1);
        setEncodingMock.mockRestore();
    });

    it("does not set encoding if prompt was cancelled", async () => {
        const node = new ZoweDatasetNode({ label: "encodingTest", collapsibleState: vscode.TreeItemCollapsibleState.None });
        const setEncodingSpy = vi.spyOn(node, "setEncoding");
        node.openDs = vi.fn();
        vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValueOnce(undefined);
        await DatasetTree.prototype.openWithEncoding(node);
        expect(setEncodingSpy).not.toHaveBeenCalled();
        expect(node.openDs).toHaveBeenCalledTimes(0);
    });
});

describe("Dataset Tree Unit Tests - Function createProfileNodeForFavs", () => {
    it("Tests that profile grouping node is created correctly - project-level profile", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new DatasetTree();
        const expectedFavProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
            parentNode: testTree.mFavoriteSession,
            profile: globalMocks.testProfileLoaded,
        });

        // Assume test node is a project-level, favorited profile
        expectedFavProfileNode.contextValue = Constants.DS_SESSION_CONTEXT;
        const icon = IconGenerator.getIconByNode(expectedFavProfileNode);
        if (icon) {
            expectedFavProfileNode.iconPath = icon.path;
        }
        expectedFavProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;

        const createDirMock = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
        const existsMock = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(false);

        const createdFavProfileNode = await testTree.createProfileNodeForFavs("testProfile");
        expect(createdFavProfileNode).toEqual(expectedFavProfileNode);
        expect(existsMock).toHaveBeenCalledWith(expectedFavProfileNode.resourceUri);
        expect(createDirMock).toHaveBeenCalledWith(expectedFavProfileNode.resourceUri);
        createDirMock.mockRestore();
        existsMock.mockRestore();
    });

    it("Tests that profile grouping node is created correctly - global profile", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new DatasetTree();
        const expectedFavProfileNode = new ZoweDatasetNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
            parentNode: testTree.mFavoriteSession,
            profile: globalMocks.testProfileLoaded,
        });

        const isGlobalProfNodeMock = vi.spyOn(testTree as any, "isGlobalProfileNode").mockResolvedValueOnce(true);
        const icon = IconGenerator.getIconById(IconUtils.IconId.home);
        expectedFavProfileNode.iconPath = icon.path;

        const createDirMock = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
        const existsMock = vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValueOnce(false);

        const registeredApiTypesMock = vi
            .spyOn(ZoweExplorerApiRegister.getInstance(), "registeredMvsApiTypes")
            .mockReturnValueOnce([globalMocks.testProfileLoaded.type]);

        const createdFavProfileNode = await testTree.createProfileNodeForFavs("testProfile", globalMocks.testProfileLoaded.type);
        expect(createdFavProfileNode).toEqual(expectedFavProfileNode);
        expect(existsMock).toHaveBeenCalledWith(expectedFavProfileNode.resourceUri);
        expect(createDirMock).toHaveBeenCalledWith(expectedFavProfileNode.resourceUri);
        expect(isGlobalProfNodeMock).toHaveBeenCalled();
        createDirMock.mockRestore();
        existsMock.mockRestore();
        isGlobalProfNodeMock.mockRestore();
        registeredApiTypesMock.mockRestore();
    });
});

describe("Dataset Tree Unit Tests - Function extractPatterns", () => {
    it("Handles member wildcards that match the regex", () => {
        const testTree = new DatasetTree();
        expect(testTree.extractPatterns("HLQ.PROD.STUFF(TEST*)")).toStrictEqual([
            {
                dsn: "HLQ.PROD.STUFF",
                member: "TEST*",
            },
        ]);
    });
    it("Handles data set wildcards that do not match the regex", () => {
        const testTree = new DatasetTree();
        expect(testTree.extractPatterns("HLQ.PROD.*")).toStrictEqual([
            {
                dsn: "HLQ.PROD.*",
            },
        ]);
    });
    it("Handles multiple comma-separated member patterns inside parentheses", () => {
        const testTree = new DatasetTree();
        expect(testTree.extractPatterns("HLQ.PROD.PDS(A*,B*)")).toStrictEqual([
            {
                dsn: "HLQ.PROD.PDS",
                member: "A*,B*",
            },
        ]);
    });
    it("Handles dataset.name with multiple member patterns", () => {
        const testTree = new DatasetTree();
        expect(testTree.extractPatterns("dataset.name(a*,b*)")).toStrictEqual([
            {
                dsn: "dataset.name",
                member: "a*,b*",
            },
        ]);
    });
    it("Handles data.set.name with multiple member patterns", () => {
        const testTree = new DatasetTree();
        expect(testTree.extractPatterns("data.set.name(a*,b*)")).toStrictEqual([
            {
                dsn: "data.set.name",
                member: "a*,b*",
            },
        ]);
    });
    it("Handles mixed multi-member and single-member patterns separated by comma", () => {
        const testTree = new DatasetTree();
        expect(testTree.extractPatterns("HLQ.PDS(A*,B*), HLQ.OTHER(C*)")).toStrictEqual([
            {
                dsn: "HLQ.PDS",
                member: "A*,B*",
            },
            {
                dsn: "HLQ.OTHER",
                member: "C*",
            },
        ]);
    });
    it("Handles multi-member pattern mixed with dataset-only pattern", () => {
        const testTree = new DatasetTree();
        expect(testTree.extractPatterns("HLQ.PDS(A*,B*), HLQ.DEV.*")).toStrictEqual([
            {
                dsn: "HLQ.PDS",
                member: "A*,B*",
            },
            {
                dsn: "HLQ.DEV.*",
            },
        ]);
    });
});

describe("Dataset Tree Unit Tests - Function buildFinalPattern", () => {
    it("Handles both patterns with member wildcards and normal patterns", () => {
        const testTree = new DatasetTree();
        const patterns = testTree.extractPatterns("HLQ.PROD.STUFF*(TEST*), HLQ.DEV.STUFF.*");
        // The member wildcard will not appear in the final pattern, but the member pattern is attached to the PDS nodes
        expect(testTree.buildFinalPattern(patterns)).toStrictEqual("HLQ.PROD.STUFF*, HLQ.DEV.STUFF.*");
    });
});

describe("Dataset Tree Unit Tests - Function applyPatternsToChildren", () => {
    it("applies the filter search context value to a PDS that matches the given patterns", () => {
        const testTree = new DatasetTree();
        const fakeSessionNode = { dirty: false, contextValue: Constants.DS_SESSION_CONTEXT };
        const fakeChildren = [{ label: "HLQ.PROD.PDS", contextValue: Constants.DS_PDS_CONTEXT }];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));
        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.PROD.PDS", member: "A*" }], fakeSessionNode as any);
        expect(SharedContext.isFilterFolder(fakeChildren[0])).toBe(true);
        withProfileMock.mockRestore();
    });
    it("applies a closed filter folder icon to the PDS if collapsed", () => {
        const testTree = new DatasetTree();
        const fakeSessionNode = { dirty: false, contextValue: Constants.DS_SESSION_CONTEXT };
        const fakeChildren = [
            {
                label: "HLQ.PROD.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));
        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.PROD.PDS", member: "A*" }], fakeSessionNode as any);
        expect(fakeChildren[0].iconPath).toBe(IconGenerator.getIconById(IconUtils.IconId.filterFolder).path);
        withProfileMock.mockRestore();
    });
    it("applies an open filter folder icon to the PDS if expanded", () => {
        const testTree = new DatasetTree();
        const fakeSessionNode = { dirty: false, contextValue: Constants.DS_SESSION_CONTEXT };
        const fakeChildren = [
            {
                label: "HLQ.PROD.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));
        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.PROD.PDS", member: "A*" }], fakeSessionNode as any);
        expect(fakeChildren[0].iconPath).toBe(IconGenerator.getIconById(IconUtils.IconId.filterFolderOpen).path);
        withProfileMock.mockRestore();
    });
    it("accumulates member patterns when multiple patterns match the same PDS", () => {
        const testTree = new DatasetTree();
        const fakeSessionNode = { dirty: false, contextValue: Constants.DS_SESSION_CONTEXT };
        const fakeChildren = [
            {
                label: "HLQ.PROD.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
                pattern: "",
                memberPattern: "",
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));
        testTree.applyPatternsToChildren(
            fakeChildren as any[],
            [
                { dsn: "HLQ.PROD.PDS", member: "A*" },
                { dsn: "HLQ.PROD.PDS", member: "B*" },
            ],
            fakeSessionNode as any
        );
        expect(fakeChildren[0].memberPattern).toBe("A*,B*");
        withProfileMock.mockRestore();
    });
    it("sets comma-separated member pattern from a single DatasetMatch with multiple members", () => {
        const testTree = new DatasetTree();
        const fakeSessionNode = { dirty: false, contextValue: Constants.DS_SESSION_CONTEXT };
        const fakeChildren = [
            {
                label: "HLQ.PROD.PDS",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
                pattern: "",
                memberPattern: "",
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));
        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.PROD.PDS", member: "A*,B*" }], fakeSessionNode as any);
        expect(fakeChildren[0].memberPattern).toBe("A*,B*");
        withProfileMock.mockRestore();
    });
    it("strips _fav from a PDS node that already has _fav before adding isFilterSearch", () => {
        const testTree = new DatasetTree();
        const fakeChildren = [
            {
                label: "HLQ.PROD.PDS",
                contextValue: Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX,
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));
        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.PROD.PDS", member: "A*" }]);
        // The filtered PDS should have isFilterSearch but NOT _fav
        expect(SharedContext.isFilterFolder(fakeChildren[0])).toBe(true);
        expect(SharedContext.isFavorite(fakeChildren[0])).toBe(false);
        expect(fakeChildren[0].contextValue).not.toContain(Constants.FAV_SUFFIX);
        withProfileMock.mockRestore();
    });
    it("strips _fav from a reused PDS node with profile suffix before adding isFilterSearch", () => {
        const testTree = new DatasetTree();
        // Simulate a reused node that already had _fav and a profile suffix from a previous search
        const fakeChildren = [
            {
                label: "HLQ.PROD.PDS",
                contextValue: Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX + ".profile=zosmf.",
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));
        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.PROD.PDS", member: "A*" }]);
        // The filtered PDS should have isFilterSearch but NOT _fav
        expect(SharedContext.isFilterFolder(fakeChildren[0])).toBe(true);
        expect(SharedContext.isFavorite(fakeChildren[0])).toBe(false);
        expect(fakeChildren[0].contextValue).not.toContain(Constants.FAV_SUFFIX);
        withProfileMock.mockRestore();
    });

    it("applies member pattern when dataset has four qualifiers, single char qualifier and wildcard member filter", () => {
        const testTree = new DatasetTree();
        const fakeChildren = [
            {
                label: "HLQ.TEST.JCL.A",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
                pattern: "",
                memberPattern: "",
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));

        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.TEST.JCL.A", member: "M*" }]);

        expect(fakeChildren[0].memberPattern).toBe("M*");
        expect(SharedContext.isFilterFolder(fakeChildren[0])).toBe(true);
        withProfileMock.mockRestore();
    });

    it("applies member pattern when dataset has single char trailing qualifier", () => {
        const testTree = new DatasetTree();
        const fakeChildren = [
            {
                label: "HLQ.TEST.TEST.T",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
                pattern: "",
                memberPattern: "",
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));

        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.TEST.TEST.T", member: "BLAH" }]);

        expect(fakeChildren[0].memberPattern).toBe("BLAH");
        expect(SharedContext.isFilterFolder(fakeChildren[0])).toBe(true);
        withProfileMock.mockRestore();
    });

    it("applies member pattern when dataset has single char middle qualifier", () => {
        const testTree = new DatasetTree();
        const fakeChildren = [
            {
                label: "HLQ.T.TEST",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
                pattern: "",
                memberPattern: "",
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));

        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "HLQ.T.TEST", member: "BLAH" }]);

        expect(fakeChildren[0].memberPattern).toBe("BLAH");
        expect(SharedContext.isFilterFolder(fakeChildren[0])).toBe(true);
        withProfileMock.mockRestore();
    });

    it("does not apply member pattern when wildcard qualifier resolves to missing child segment", () => {
        const testTree = new DatasetTree();
        const fakeChildren = [
            {
                label: "IBMUSER.TEST",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextValue: Constants.DS_PDS_CONTEXT,
                iconPath: undefined,
                pattern: "",
                memberPattern: "",
            },
        ];
        const withProfileMock = vi.spyOn(SharedContext, "withProfile").mockImplementation((child) => String(child.contextValue));

        testTree.applyPatternsToChildren(fakeChildren as any[], [{ dsn: "IBMUSER.TEST.T*", member: "BLAH" }]);

        expect(fakeChildren[0].memberPattern).toBe("");
        expect(SharedContext.isFilterFolder(fakeChildren[0])).toBe(false);
        withProfileMock.mockRestore();
    });
});

describe("DataSetTree Unit Tests - Function handleDrag", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        return {
            session,
            imperativeProfile,
            datasetSessionNode,
        };
    }
    it("adds a DataTransferItem containing info about the dragged Data node", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const datasetNode = new ZoweDatasetNode({
            label: "draggedNode",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: blockMocks.datasetSessionNode,
            session: blockMocks.session,
        });
        const dataTransferSetMock = vi.fn();
        const testTree = new DatasetTree();
        testTree.handleDrag([datasetNode], { set: dataTransferSetMock } as any, undefined);
        expect(dataTransferSetMock).toHaveBeenCalledWith(
            "application/vnd.code.tree.zowe.ds.explorer",
            new vscode.DataTransferItem([
                {
                    label: datasetNode.label,
                    uri: datasetNode.resourceUri,
                },
            ])
        );
    });
});

describe("DataSetTree Unit Tests - Function handleDrop", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const draggedNode = new ZoweDatasetNode({
            label: "draggedNode",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: datasetSessionNode,
            session: session,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        const draggedPdsNode = new ZoweDatasetNode({
            label: "draggedPdsNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: datasetSessionNode.getProfile(),
            parentNode: datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });
        const datasetPdsNode = new ZoweDatasetNode({
            label: "pdsnode",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: datasetSessionNode.getProfile(),
            parentNode: datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });
        const memberNode = new ZoweDatasetNode({
            label: "mem1",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: datasetSessionNode.getProfile(),
            parentNode: datasetPdsNode,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });
        datasetPdsNode.children = [memberNode];
        const datasetSeqNode = new ZoweDatasetNode({
            label: "seqnode",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: datasetPdsNode.getProfile(),
            parentNode: datasetSessionNode,
            contextOverride: Constants.DS_DS_CONTEXT,
        });
        return {
            session,
            imperativeProfile,
            datasetSessionNode,
            datasetPdsNode,
            datasetSeqNode,
            memberNode,
            draggedNode,
            draggedPdsNode,
        };
    }

    function makeDraggedMemberNode(blockMocks: ReturnType<typeof createBlockMocks>, label: string, parentNode?: IZoweDatasetTreeNode) {
        return new ZoweDatasetNode({
            label,
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: blockMocks.datasetSessionNode.getProfile(),
            parentNode: parentNode ?? blockMocks.draggedPdsNode,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });
    }

    // helper returning { value: [...] })
    function makeDataTransfer(items: Array<{ label: string; uri?: vscode.Uri }>) {
        return {
            get: vi.fn().mockReturnValueOnce({
                value: items,
            }),
        } as unknown as vscode.DataTransfer;
    }

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("returns early if there are no items in the dataTransfer object", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const statusBarMsgSpy = vi.spyOn(Gui, "setStatusBarMessage");
        vi.spyOn(vscode.DataTransfer.prototype, "get").mockReturnValueOnce(undefined);
        const testTree = new DatasetTree();
        await testTree.handleDrop(blockMocks.datasetSeqNode, new vscode.DataTransfer(), undefined);
        expect(statusBarMsgSpy).not.toHaveBeenCalled();
    });

    it("returns early if target node is undefined", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();
        const statusBarMsgSpy = vi.spyOn(Gui, "setStatusBarMessage");
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.draggedNode.label as string,
                uri: blockMocks.draggedNode.resourceUri,
            },
        ]);
        const testTree = new DatasetTree();
        await testTree.handleDrop(undefined, dataTransfer, undefined);
        expect(statusBarMsgSpy).not.toHaveBeenCalled();
    });

    it("handle moving of pds to different profiles dropping on seq - should throw error", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const datasetSession = blockMocks.datasetSessionNode;

        datasetSession.children = [blockMocks.datasetPdsNode, blockMocks.datasetSeqNode];
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.datasetPdsNode.label as string,
                uri: blockMocks.datasetPdsNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.datasetPdsNode.resourceUri.path]: blockMocks.datasetPdsNode,
        });
        const crossLparMoveMock = vi.spyOn(DatasetTree.prototype as any, "crossLparMove").mockResolvedValue(undefined);
        vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
            createDataSet: vi.fn(),
            createDataSetMember: vi.fn(),
        } as any);
        await testTree.handleDrop(blockMocks.datasetSeqNode, dataTransfer, undefined);
        expect(crossLparMoveMock).not.toHaveBeenCalled();
        expect(Gui.errorMessage).toHaveBeenCalledWith("Cannot drop a partitioned dataset or member into a sequential dataset.");
        draggedNodeMock[Symbol.dispose]();
    });

    it("Dragging a pds onto another pds on different LPAR should throw error", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();

        const apiStub = {
            allMembers: vi.fn().mockResolvedValue({ apiResponse: { items: [] } }),
            dataSet: vi.fn().mockResolvedValue({ apiResponse: { items: [] } }),
        };
        const getMvsApiSpy = vi.spyOn(ZoweExplorerApiRegister as any, "getMvsApi").mockImplementation(() => apiStub);

        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.datasetPdsNode.label as string,
                uri: blockMocks.datasetPdsNode.resourceUri,
            },
        ]);

        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.datasetPdsNode.resourceUri.path]: blockMocks.datasetPdsNode,
        });

        await testTree.handleDrop(blockMocks.datasetPdsNode, dataTransfer as any, undefined);

        expect(Gui.errorMessage).toHaveBeenCalledWith("Cannot drop a sequential dataset or a partitioned dataset into another partitioned dataset.");

        draggedNodeMock[Symbol.dispose]();
        getMvsApiSpy.mockRestore();
    });

    it("If a member is dropped on a sequential ds, should throw error", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.memberNode.label as string,
                uri: blockMocks.memberNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.memberNode.resourceUri.path]: blockMocks.memberNode,
        });
        await testTree.handleDrop(blockMocks.datasetSeqNode, dataTransfer, undefined);
        expect(Gui.errorMessage).toHaveBeenCalledWith("Cannot drop a partitioned dataset or member into a sequential dataset.");
        draggedNodeMock[Symbol.dispose]();
    });

    it("If a member is dropped on a session node, should throw error", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.memberNode.label as string,
                uri: blockMocks.memberNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.memberNode.resourceUri.path]: blockMocks.memberNode,
        });
        await testTree.handleDrop(blockMocks.datasetSessionNode, dataTransfer, undefined);
        expect(Gui.errorMessage).toHaveBeenCalledWith("Cannot drop a dataset member into a profile node.");
        draggedNodeMock[Symbol.dispose]();
    });

    it("Member being dropped on parent pds should show error", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.memberNode.label as string,
                uri: blockMocks.memberNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.memberNode.resourceUri.path]: blockMocks.memberNode,
        });
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce(null as any);
        // Vitest does not auto-load the manual mock at
        // `__tests__/__mocks__/@zowe/zos-files-for-zowe-sdk.ts` the way Jest
        // did, so the real `mvsApi.dataSet` calls inside
        // `SharedUtils.isSamePhysicalDataset` would fail. Stub the comparison
        // to return true so the same-object-drop branch is exercised.
        const isSamePhysicalDatasetSpy = vi.spyOn(SharedUtils, "isSamePhysicalDataset").mockResolvedValueOnce(true);
        await testTree.handleDrop(blockMocks.datasetPdsNode, dataTransfer, undefined);
        expect(Gui.errorMessage).toHaveBeenCalledWith(SharedUtils.ERROR_SAME_OBJECT_DROP);
        draggedNodeMock[Symbol.dispose]();
        isSamePhysicalDatasetSpy.mockRestore();
    });

    it("Member being dropped on another pds should show overwrite warning", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const otherMemberNode = makeDraggedMemberNode(blockMocks, "mem1");
        const dataTransfer = makeDataTransfer([
            {
                label: otherMemberNode.label as string,
                uri: otherMemberNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [otherMemberNode.resourceUri.path]: otherMemberNode,
        });
        vi.spyOn(Gui, "warningMessage").mockResolvedValueOnce(null as any);
        const handleOverwriteSpy = vi.spyOn(SharedUtils, "handleDragAndDropOverwrite");
        const statusBarMsgSpy = vi.spyOn(Gui, "setStatusBarMessage");
        await testTree.handleDrop(blockMocks.datasetPdsNode, dataTransfer, undefined);
        expect(Gui.warningMessage).toHaveBeenCalledTimes(1);
        expect(handleOverwriteSpy).toHaveBeenCalledWith(blockMocks.datasetPdsNode, testTree.draggedNodes);
        // Because overwrite returned false, we should NOT begin a move
        expect(statusBarMsgSpy).not.toHaveBeenCalled();
        draggedNodeMock[Symbol.dispose]();
    });

    it("Member being dropped on child node of empty pds should target its parent", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.memberNode.label as string,
                uri: blockMocks.memberNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.memberNode.resourceUri.path]: blockMocks.memberNode,
        });
        const handleOverwriteSpy = vi.spyOn(SharedUtils, "handleDragAndDropOverwrite");
        const crossLparMoveSpy = vi.spyOn(testTree as any, "crossLparMove").mockResolvedValue(undefined);
        const emptyPdsNode = blockMocks.draggedPdsNode;
        emptyPdsNode.children = [
            new ZoweDatasetNode({
                label: "No data sets found",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: emptyPdsNode,
                contextOverride: Constants.INFORMATION_CONTEXT,
            }),
        ];
        await testTree.handleDrop(emptyPdsNode.children[0], dataTransfer, undefined);
        expect(handleOverwriteSpy).toHaveBeenCalledWith(emptyPdsNode, draggedNodeMock.value);
        expect(crossLparMoveSpy).toHaveBeenCalledTimes(1);
        draggedNodeMock[Symbol.dispose]();
    });

    it("Member being dropped on another member node should target its parent", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const otherMemberNode = makeDraggedMemberNode(blockMocks, "mem2");
        const dataTransfer = makeDataTransfer([
            {
                label: otherMemberNode.label as string,
                uri: otherMemberNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [otherMemberNode.resourceUri.path]: otherMemberNode,
        });
        const handleOverwriteSpy = vi.spyOn(SharedUtils, "handleDragAndDropOverwrite");
        const crossLparMoveSpy = vi.spyOn(testTree as any, "crossLparMove").mockResolvedValue(undefined);
        await testTree.handleDrop(blockMocks.memberNode, dataTransfer, undefined);
        expect(handleOverwriteSpy).toHaveBeenCalledWith(blockMocks.datasetPdsNode, draggedNodeMock.value);
        expect(crossLparMoveSpy).toHaveBeenCalledTimes(1);
        draggedNodeMock[Symbol.dispose]();
    });

    it("shows an error when a PDS is dropped onto another PDS's parent", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        blockMocks.draggedNode.contextValue = Constants.DS_PDS_CONTEXT;
        blockMocks.datasetPdsNode.contextValue = "context";

        vi.spyOn(SharedContext, "isPds").mockImplementation((node) => {
            if (node === blockMocks.draggedNode) return true;
            if (node === blockMocks.datasetPdsNode) return false;
            if (node === blockMocks.datasetSessionNode) return true;
            return false;
        });

        vi.spyOn(blockMocks.datasetPdsNode, "getParent").mockReturnValue(blockMocks.datasetSessionNode);
        vi.spyOn(blockMocks.draggedNode, "getParent").mockReturnValue(blockMocks.datasetSessionNode);

        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.draggedNode.label as string,
                uri: blockMocks.draggedNode.resourceUri,
            },
        ]);

        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.draggedNode.resourceUri.path]: blockMocks.draggedNode,
        });

        const errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce(undefined as any);

        await testTree.handleDrop(blockMocks.datasetPdsNode, dataTransfer, undefined);

        expect(errorMessageSpy).toHaveBeenCalledWith(vscode.l10n.t("Cannot drop a partitioned dataset into another partitioned dataset."));

        draggedNodeMock[Symbol.dispose]();
    });

    it("shows an error and skips deletion when writeFile throws", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const statusBarMsgSpy = vi.spyOn(Gui, "setStatusBarMessage");
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce(undefined as any);
        const blockMocks = createBlockMocks();
        const datasetSession = blockMocks.datasetSessionNode;
        datasetSession.children = [blockMocks.datasetPdsNode, blockMocks.datasetSeqNode];
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.draggedNode.label as string,
                uri: blockMocks.draggedNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.draggedNode.resourceUri.path]: blockMocks.draggedNode,
        });
        const createDataSetMock = vi.fn();
        const createDataSetMemberMock = vi.fn();
        vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
            createDataSet: createDataSetMock,
            createDataSetMember: createDataSetMemberMock,
        } as any);

        vi.spyOn(DatasetFSProvider.instance as any, "createDirectory").mockResolvedValueOnce(undefined);
        vi.spyOn(DatasetFSProvider.instance, "readFile").mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
        vi.spyOn(DatasetFSProvider.instance, "writeFile").mockImplementationOnce(() => {
            throw Error("Write file error");
        });
        const fsDeleteSpy = vi.spyOn(vscode.workspace.fs, "delete");
        await testTree.handleDrop(blockMocks.datasetSeqNode, dataTransfer, undefined);
        expect(statusBarMsgSpy).toHaveBeenCalledWith("$(sync~spin) Moving MVS files...");
        expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to move"));
        expect(fsDeleteSpy).not.toHaveBeenCalled();
        draggedNodeMock[Symbol.dispose]();
    });

    it("blocks drop and shows error when isSamePhysicalDataset returns true", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const otherMemberNode = makeDraggedMemberNode(blockMocks, "mem2", blockMocks.datasetPdsNode);
        const dataTransfer = makeDataTransfer([
            {
                label: otherMemberNode.label as string,
                uri: otherMemberNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [otherMemberNode.resourceUri.path]: otherMemberNode,
        });

        // Force same-physical-dataset detection -> block
        const isSamePhysicalDatasetSpy = vi.spyOn(SharedUtils, "isSamePhysicalDataset").mockResolvedValueOnce(true);
        const errorSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined as any);
        await testTree.handleDrop(blockMocks.datasetPdsNode, dataTransfer, undefined);

        expect(isSamePhysicalDatasetSpy).toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(SharedUtils.ERROR_SAME_OBJECT_DROP);
        draggedNodeMock[Symbol.dispose]();
    });

    it("blocks drop and shows error when PDS member name collision is detected", async () => {
        createGlobalMocks();
        const testTree = new DatasetTree();
        const blockMocks = createBlockMocks();
        const dataTransfer = makeDataTransfer([
            {
                label: blockMocks.draggedPdsNode.label as string,
                uri: blockMocks.draggedPdsNode.resourceUri,
            },
        ]);
        const draggedNodeMock = new MockedProperty(testTree, "draggedNodes", undefined, {
            [blockMocks.draggedPdsNode.resourceUri.path]: blockMocks.draggedPdsNode,
        });

        // per-test API responses (there is a name collision)
        const srcMembersResp = { apiResponse: { items: [{ name: "MEM1" }, { name: "MEM2" }] } };
        const dstMembersResp = { apiResponse: { items: [{ name: "MEM2" }, { name: "MEM3" }] } };
        const srcApi = { allMembers: vi.fn().mockResolvedValue(srcMembersResp) };
        const dstApi = { allMembers: vi.fn().mockResolvedValue(dstMembersResp) };

        // override the factory for only this test (first call -> srcApi, second -> dstApi)
        (ZoweExplorerApiRegister as any).getMvsApi = vi
            .fn()
            .mockImplementationOnce(() => srcApi)
            .mockImplementationOnce(() => dstApi);

        const errorSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined as any);
        await testTree.handleDrop(blockMocks.datasetPdsNode, dataTransfer, undefined);

        expect(srcApi.allMembers).toHaveBeenCalled();
        expect(dstApi.allMembers).toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("One or more members already exist in the target PDS"));
        draggedNodeMock[Symbol.dispose]();
    });
});

describe("Dataset Tree Unit Tests - Function focusOnDsInTree", () => {
    let testTree: DatasetTree;
    let mockTreeView: any;
    let mockSessionNode: any;
    let mockFavNode: any;
    let sessProfile: any;

    beforeEach(() => {
        testTree = new DatasetTree();
        mockTreeView = { reveal: vi.fn().mockResolvedValue(undefined) };
        vi.spyOn(testTree, "getTreeView").mockReturnValue(mockTreeView);

        mockSessionNode = {
            label: "SESSION1",
            getChildren: vi.fn(),
            children: [],
        };
        // Favorites profile node label must match the session profile name
        mockFavNode = {
            label: "SESSION1",
            children: [],
        };
        sessProfile = { name: "SESSION1" };
        testTree.mSessionNodes = [mockSessionNode];
        testTree.mFavorites = [mockFavNode];
    });

    it("returns true and reveals node if dataset is found in session nodes", async () => {
        const dsNode = { label: "MY.DATA.SET" };
        mockSessionNode.getChildren.mockResolvedValue([dsNode]);
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", sessProfile);
        expect(result).toBe(true);
        expect(mockTreeView.reveal).toHaveBeenCalledWith(dsNode, { select: true, focus: true, expand: true });
    });

    it("returns true and reveals node if dataset is found in favorites", async () => {
        mockSessionNode.getChildren.mockResolvedValue([]);
        const favChild = { label: "MY.DATA.SET" };
        mockFavNode.children = [favChild];
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", sessProfile);
        expect(result).toBe(true);
        expect(mockTreeView.reveal).toHaveBeenCalledWith(mockFavNode, { expand: true });
        expect(mockTreeView.reveal).toHaveBeenCalledWith(favChild, { select: true, focus: true, expand: true });
    });

    it("sets filter and reveals node if dataset is not found in session or favorites", async () => {
        const pdsNode = { label: "MY.DATA.SET" };
        mockSessionNode.getChildren.mockResolvedValueOnce([]).mockResolvedValueOnce([pdsNode]);
        mockFavNode.children = [];
        vi.spyOn(testTree, "filterTreeByPattern").mockResolvedValue(undefined);
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", sessProfile);
        expect(testTree.filterTreeByPattern).toHaveBeenCalledWith(mockSessionNode, sessProfile, "MY.DATA.SET");
        expect(mockTreeView.reveal).toHaveBeenCalledWith(pdsNode, { select: true, focus: true, expand: true });
        expect(result).toBe(true);
    });

    it("returns false if dataset is not found anywhere", async () => {
        mockSessionNode.getChildren.mockResolvedValue([]);
        mockFavNode.children = [];
        mockSessionNode.children = [];
        vi.spyOn(testTree, "filterTreeByPattern").mockResolvedValue(undefined);
        const result = await testTree.focusOnDsInTree("NOT.FOUND", sessProfile);
        expect(result).toBe(false);
    });

    it("returns false if filterTreeByPattern throws", async () => {
        mockSessionNode.getChildren.mockResolvedValue([]);
        mockFavNode.children = [];
        mockSessionNode.children = [];
        vi.spyOn(testTree, "filterTreeByPattern").mockRejectedValue(new Error("fail"));
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", sessProfile);
        expect(result).toBe(false);
    });

    it("returns true even if reveal/expand fails for found node in session", async () => {
        const dsNode = { label: "MY.DATA.SET" };
        mockSessionNode.getChildren.mockResolvedValue([dsNode]);
        mockTreeView.reveal.mockRejectedValue(new Error("Expansion failed"));
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", sessProfile);
        expect(result).toBe(true);
        expect(mockTreeView.reveal).toHaveBeenCalledWith(dsNode, { select: true, focus: true, expand: true });
    });

    it("returns true even if reveal/expand fails for found node in favorites", async () => {
        mockSessionNode.getChildren.mockResolvedValue([]);
        const favChild = { label: "MY.DATA.SET" };
        mockFavNode.children = [favChild];
        mockTreeView.reveal.mockRejectedValue(new Error("Expansion failed"));
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", sessProfile);
        expect(result).toBe(true);
    });

    it("returns true even if reveal/expand fails after successful filtering", async () => {
        const pdsNode = { label: "MY.DATA.SET" };
        mockSessionNode.getChildren.mockResolvedValueOnce([]).mockResolvedValueOnce([pdsNode]);
        mockFavNode.children = [];
        vi.spyOn(testTree, "filterTreeByPattern").mockResolvedValue(undefined);
        mockTreeView.reveal.mockRejectedValue(new Error("Expansion failed for large PDS"));
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", sessProfile);
        expect(testTree.filterTreeByPattern).toHaveBeenCalledWith(mockSessionNode, sessProfile, "MY.DATA.SET");
        expect(result).toBe(true);
    });

    it("does not reveal dataset in a non-matching session node (cross-profile regression)", async () => {
        // Simulate z/OSMF session node that already has the dataset loaded
        const zosmfSessionNode = {
            label: "zosmf",
            getChildren: vi.fn().mockResolvedValue([{ label: "MY.DATA.SET" }]),
            children: [{ label: "MY.DATA.SET" }],
        };
        // RSE session node without the dataset cached yet
        const rseSessionNode = {
            label: "rse",
            getChildren: vi
                .fn()
                .mockResolvedValueOnce([])
                .mockResolvedValue([{ label: "MY.DATA.SET" }]),
            children: [{ label: "MY.DATA.SET" }],
        };
        testTree.mSessionNodes = [zosmfSessionNode, rseSessionNode];
        testTree.mFavorites = [];
        vi.spyOn(testTree, "filterTreeByPattern").mockResolvedValue(undefined);
        const rseProfile = { name: "rse" };
        const result = await testTree.focusOnDsInTree("MY.DATA.SET", rseProfile);
        // Should NOT reveal in the zosmf session; should use the rse session node
        expect(zosmfSessionNode.getChildren).not.toHaveBeenCalled();
        expect(result).toBe(true);
        expect(testTree.filterTreeByPattern).toHaveBeenCalledWith(rseSessionNode, rseProfile, "MY.DATA.SET");
        expect(mockTreeView.reveal).toHaveBeenCalledWith(rseSessionNode.children[0], { select: true, focus: true, expand: true });
    });
});

describe("DatasetTree.crossLparMove", () => {
    let tree: any;
    let fakeNode: Partial<IZoweDatasetTreeNode>;
    let srcUri: vscode.Uri;
    let dstUri: vscode.Uri;
    let apiMock: any;

    beforeEach(() => {
        if (!(zosfiles as any).Copy) {
            (zosfiles as any).Copy = {};
        }
        (zosfiles as any).Copy["generateDatasetOptions"] = vi.fn().mockReturnValue({});
        vi.clearAllMocks();
        vi.spyOn(DatasetFSProvider.instance, "writeFile").mockResolvedValue();
        vi.spyOn(vscode.workspace.fs, "delete").mockResolvedValue();
        vi.spyOn(DatasetFSProvider.instance, "delete").mockResolvedValue(undefined);
        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue({});
        vi.spyOn(DatasetFSProvider.instance, "readFile").mockResolvedValue(Buffer.from("hello"));
        vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation(() => {});

        apiMock = {
            createDataSet: vi.fn().mockResolvedValue({}),
            createDataSetMember: vi.fn().mockResolvedValue({}),
            dataSet: vi.fn(),
        };
        vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(apiMock);
        // make dataSet return a dummy attributes response so PDS branch runs
        (apiMock.dataSet as Mock).mockResolvedValue({
            apiResponse: { items: [{ dsname: "DST_PROFILE/BAR" }] },
        });
        (FsAbstractUtils as any).getInfoForUri = vi.fn().mockReturnValue({
            profile: { profile: {}, name: "" },
            slashAfterProfilePos: 0,
        });

        tree = new DatasetTree();

        srcUri = vscode.Uri.from({ scheme: "ds", path: "/SRC_PROFILE/FOO" });
        dstUri = vscode.Uri.from({ scheme: "ds", path: "/DST_PROFILE/BAR" });

        fakeNode = {
            resourceUri: srcUri,
            contextValue: "ds",
        };

        (fakeNode as any).getEncoding = vi.fn().mockResolvedValue({ kind: "text" });
    });

    it("should copy a sequential dataset and delete the source", async () => {
        await tree["crossLparMove"](fakeNode, srcUri, dstUri, false);
        expect(DatasetFSProvider.instance.createDirectory).not.toHaveBeenCalled(); // sequential ds shouldn't create directory
        expect(DatasetFSProvider.instance.writeFile).toHaveBeenCalledWith(
            expect.objectContaining({ path: "/DST_PROFILE/BAR", query: "forceUpload=true" }),
            Buffer.from("hello"),
            { create: true, overwrite: true }
        );
        expect(vscode.workspace.fs.delete).toHaveBeenCalledWith(srcUri, { recursive: false });
    });

    it("should create a new PDS then recurse children", async () => {
        // only the root fakeNode is a PDS; its single child is a member
        vi.spyOn(SharedContext, "isPds").mockImplementation((node) => node === fakeNode);
        fakeNode.contextValue = "ds.pds";

        const childNode: Partial<IZoweDatasetTreeNode> = {
            getLabel: () => "M1",
            resourceUri: srcUri.with({ path: `${srcUri.path}/M1` }),
            contextValue: "member",
            getEncoding: vi.fn().mockResolvedValue({ kind: "text" }),
            getChildren: vi.fn().mockResolvedValue([]),
        };

        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        fakeNode.getChildren = vi.fn().mockResolvedValue([childNode]);

        await tree["crossLparMove"](fakeNode, srcUri, dstUri, false);

        expect(apiMock.createDataSet).toHaveBeenCalled();
        expect(DatasetFSProvider.instance.createDirectory).toHaveBeenCalledWith(dstUri);
        expect(DatasetFSProvider.instance.writeFile).toHaveBeenCalledWith(
            expect.objectContaining({ path: "/DST_PROFILE/BAR/M1" }),
            expect.any(Buffer),
            expect.objectContaining({ overwrite: true })
        );
        expect(vscode.workspace.fs.delete).toHaveBeenCalledWith(srcUri, { recursive: true });
    });

    it("should handle error when creating a new PDS if it already exists", async () => {
        // only the root fakeNode is a PDS; its single child is a member
        vi.spyOn(SharedContext, "isPds").mockImplementation((node) => node === fakeNode);
        fakeNode.contextValue = Constants.DS_PDS_CONTEXT;

        const childNode: Partial<IZoweDatasetTreeNode> = {
            getLabel: () => "M1",
            resourceUri: srcUri.with({ path: `${srcUri.path}/M1` }),
            contextValue: Constants.DS_MEMBER_CONTEXT,
            getEncoding: vi.fn().mockResolvedValue({ kind: "text" }),
            getChildren: vi.fn().mockResolvedValue([]),
        };

        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const createDataSetSpy = vi
            .spyOn(apiMock, "createDataSet")
            .mockRejectedValue(new imperative.ImperativeError({ msg: "Failed to create data set", errorCode: "500" }));
        fakeNode.getChildren = vi.fn().mockResolvedValue([childNode]);

        await tree["crossLparMove"](fakeNode, srcUri, dstUri, false);

        expect(apiMock.createDataSet).toHaveBeenCalled();
        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_BLANK, dstUri.path.slice(1), {});
        expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringContaining("Failed to move"));
        expect(vscode.workspace.fs.delete).not.toHaveBeenCalled();
    });

    it("should handle unknown error when creating a new PDS", async () => {
        // only the root fakeNode is a PDS; its single child is a member
        vi.spyOn(SharedContext, "isPds").mockImplementation((node) => node === fakeNode);
        fakeNode.contextValue = Constants.DS_PDS_CONTEXT;

        const childNode: Partial<IZoweDatasetTreeNode> = {
            getLabel: () => "M1",
            resourceUri: srcUri.with({ path: `${srcUri.path}/M1` }),
            contextValue: Constants.DS_MEMBER_CONTEXT,
            getEncoding: vi.fn().mockResolvedValue({ kind: "text" }),
            getChildren: vi.fn().mockResolvedValue([]),
        };

        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const createDataSetSpy = vi.spyOn(apiMock, "createDataSet").mockRejectedValue(new Error("Failed to create data set"));
        fakeNode.getChildren = vi.fn().mockResolvedValue([childNode]);

        await expect(tree["crossLparMove"](fakeNode, srcUri, dstUri, false)).rejects.toThrow("Failed to create data set");
        expect(apiMock.createDataSet).toHaveBeenCalled();
        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_BLANK, dstUri.path.slice(1), {});
        expect(vscode.workspace.fs.delete).not.toHaveBeenCalled();
    });

    it("should handle error when creating a new PS if it already exists", async () => {
        const fakeNode: Partial<IZoweDatasetTreeNode> = {
            getLabel: () => "DS1",
            contextValue: Constants.DS_DS_CONTEXT,
            getEncoding: vi.fn().mockResolvedValue({ kind: "text" }),
            getChildren: vi.fn().mockResolvedValue([]),
        };

        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const createDataSetSpy = vi
            .spyOn(apiMock, "createDataSet")
            .mockRejectedValue(new imperative.ImperativeError({ msg: "Failed to create data set", errorCode: "500" }));

        await tree["crossLparMove"](fakeNode, srcUri, dstUri, false);

        expect(apiMock.createDataSet).toHaveBeenCalled();
        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, fakeNode.getLabel!(), {});
        expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringContaining("Failed to move"));
        expect(vscode.workspace.fs.delete).not.toHaveBeenCalled();
    });

    it("should handle unknown error when creating a new PS", async () => {
        const fakeNode: Partial<IZoweDatasetTreeNode> = {
            getLabel: () => "DS1",
            contextValue: Constants.DS_DS_CONTEXT,
            getEncoding: vi.fn().mockResolvedValue({ kind: "text" }),
            getChildren: vi.fn().mockResolvedValue([]),
        };

        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        const createDataSetSpy = vi.spyOn(apiMock, "createDataSet").mockRejectedValue(new Error("Failed to create data set"));

        await expect(tree["crossLparMove"](fakeNode, srcUri, dstUri, false)).rejects.toThrow("Failed to create data set");
        expect(apiMock.createDataSet).toHaveBeenCalled();
        expect(createDataSetSpy).toHaveBeenCalledWith(zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL, fakeNode.getLabel!(), {});
        expect(vscode.workspace.fs.delete).not.toHaveBeenCalled();
    });

    it("should continue moving members of PDS if the label is not 'No data sets found'", async () => {
        vi.spyOn(SharedContext, "isPds").mockImplementation((node) => node === fakeNode);
        fakeNode.contextValue = "ds.pds";

        const childNode: Partial<IZoweDatasetTreeNode> = {
            getLabel: () => "No data sets found",
            resourceUri: srcUri.with({
                path: `${srcUri.path}/${vscode.l10n.t("No data sets found")}`,
            }),
            contextValue: "information",
            getEncoding: vi.fn().mockResolvedValue({ kind: "text" }),
            getChildren: vi.fn().mockResolvedValue([]),
        };

        vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(false);
        vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);

        fakeNode.getChildren = vi.fn().mockResolvedValue([childNode]);

        await tree["crossLparMove"](fakeNode, srcUri, dstUri, false);

        expect(apiMock.createDataSet).toHaveBeenCalled();
        expect(DatasetFSProvider.instance.createDirectory).toHaveBeenCalledWith(dstUri);

        expect(DatasetFSProvider.instance.writeFile).not.toHaveBeenCalled();
        expect(vscode.workspace.fs.delete).toHaveBeenCalledWith(srcUri, { recursive: true });
    });

    describe("when a member fails to move", () => {
        const member = (name: string): Partial<IZoweDatasetTreeNode> => ({
            getLabel: () => name,
            resourceUri: srcUri.with({ path: `${srcUri.path}/${name}` }),
            contextValue: Constants.DS_MEMBER_CONTEXT,
            getEncoding: vi.fn().mockResolvedValue({ kind: "text" }),
            getChildren: vi.fn().mockResolvedValue([]),
        });

        beforeEach(() => {
            vi.spyOn(SharedContext, "isPds").mockImplementation((node) => node === fakeNode);
            fakeNode.contextValue = Constants.DS_PDS_CONTEXT;
            fakeNode.getChildren = vi.fn().mockResolvedValue([member("HELLO"), member("PRODJOB"), member("WORLD")]);
            vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
            vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
        });

        it("keeps the source PDS when writing a member fails", async () => {
            vi.spyOn(DatasetFSProvider.instance, "writeFile").mockImplementation(async (uri: vscode.Uri) => {
                if (uri.path.endsWith("/PRODJOB")) {
                    throw new Error("BAR(PRODJOB) is read-only.");
                }
            });

            await expect(tree["crossLparMove"](fakeNode, srcUri, dstUri, false)).resolves.toBe(false);

            // The other members are still moved, but the PDS holding the member that failed is not deleted
            expect(DatasetFSProvider.instance.writeFile).toHaveBeenCalledTimes(3);
            expect(vscode.workspace.fs.delete).not.toHaveBeenCalled();
            expect(Gui.errorMessage).toHaveBeenCalledWith("{0} was not deleted because some of its members could not be moved.");
        });

        it("keeps the source PDS when creating a member fails", async () => {
            apiMock.createDataSetMember.mockImplementation(async (name: string) => {
                if (name.endsWith("(PRODJOB)")) {
                    throw new imperative.ImperativeError({ msg: "Not authorized", errorCode: "500" });
                }
            });

            await expect(tree["crossLparMove"](fakeNode, srcUri, dstUri, false)).resolves.toBe(false);

            expect(vscode.workspace.fs.delete).not.toHaveBeenCalled();
        });

        it("keeps the move's result and reports the error when deleting the source PDS fails", async () => {
            vi.spyOn(vscode.workspace.fs, "delete").mockRejectedValue(new Error("FOO(PRODJOB) is read-only."));

            await expect(tree["crossLparMove"](fakeNode, srcUri, dstUri, false)).resolves.toBe(false);

            expect(DatasetFSProvider.instance.writeFile).toHaveBeenCalledTimes(3);
            expect(Gui.errorMessage).toHaveBeenCalledWith("Failed to move {0}: {1}");
        });

        it("deletes the source PDS once every member has moved", async () => {
            await expect(tree["crossLparMove"](fakeNode, srcUri, dstUri, false)).resolves.toBe(true);
            expect(vscode.workspace.fs.delete).toHaveBeenCalledWith(srcUri, { recursive: true });
            expect(vscode.workspace.fs.delete).toHaveBeenCalledTimes(1);
        });
    });
});

describe("syncFavoriteMigrationStatus", () => {
    let tree: DatasetTree;
    let mockFavorite: any;

    beforeEach(() => {
        vi.clearAllMocks();
        tree = new DatasetTree();
        mockFavorite = Object.create(ZoweDatasetNode.prototype);
        mockFavorite.resourceUri = vscode.Uri.file("/sestest/USER.DATA.SET");
        mockFavorite.label = "USER.DATA.SET";
        mockFavorite.datasetMigrated = vi.fn();
        mockFavorite.datasetRecalled = vi.fn().mockResolvedValue(undefined);
        mockFavorite.wasPds = false;

        vi.spyOn(tree, "updateFavorites").mockImplementation(() => {});
    });

    it("should return early if favorite has no resourceUri", async () => {
        mockFavorite.resourceUri = undefined;
        const statSpy = vi.spyOn(DatasetFSProvider.instance, "stat");

        await (tree as any).syncFavoriteMigrationStatus(mockFavorite);

        expect(statSpy).not.toHaveBeenCalled();
    });

    it("should migrate favorite if it is migrated on mainframe but not locally", async () => {
        vi.spyOn(DatasetFSProvider.instance, "stat").mockResolvedValue({} as any);
        vi.spyOn(DatasetFSProvider.instance, "lookup").mockReturnValue({
            stats: { migr: "YES" },
        } as any);
        vi.spyOn(SharedContext, "isMigrated").mockReturnValue(false);

        await (tree as any).syncFavoriteMigrationStatus(mockFavorite);

        expect(mockFavorite.datasetMigrated).toHaveBeenCalled();
        expect(tree.updateFavorites).toHaveBeenCalled();
    });

    it("should recall favorite if it is recalled on mainframe but migrated locally", async () => {
        vi.spyOn(DatasetFSProvider.instance, "stat").mockResolvedValue({} as any);
        vi.spyOn(DatasetFSProvider.instance, "lookup").mockReturnValue({
            type: vscode.FileType.File,
            stats: { migr: "NO", dsorg: "PS" },
        } as any);
        vi.spyOn(SharedContext, "isMigrated").mockReturnValue(true);

        await (tree as any).syncFavoriteMigrationStatus(mockFavorite);

        expect(mockFavorite.datasetRecalled).toHaveBeenCalledWith(false);
        expect(tree.updateFavorites).toHaveBeenCalled();
    });

    it("should handle error gracefully and log warning if stat fails", async () => {
        vi.spyOn(DatasetFSProvider.instance, "stat").mockRejectedValue(new Error("stat failed"));
        const warnSpy = vi.spyOn(ZoweLogger, "warn").mockImplementation(() => {});

        await (tree as any).syncFavoriteMigrationStatus(mockFavorite);

        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to stat favorite"));
    });

    it("should not migrate favorite if isMigrated is true but favorite.justRecalled is true", async () => {
        vi.spyOn(DatasetFSProvider.instance, "stat").mockResolvedValue({} as any);
        vi.spyOn(DatasetFSProvider.instance, "lookup").mockReturnValue({
            stats: { migr: "YES" },
        } as any);
        vi.spyOn(SharedContext, "isMigrated").mockReturnValue(false);
        mockFavorite.justRecalled = true;

        await (tree as any).syncFavoriteMigrationStatus(mockFavorite);

        expect(mockFavorite.datasetMigrated).not.toHaveBeenCalled();
        expect(mockFavorite.justRecalled).toBe(true);
    });

    it("should clear justRecalled flag if isMigrated is false", async () => {
        vi.spyOn(DatasetFSProvider.instance, "stat").mockResolvedValue({} as any);
        vi.spyOn(DatasetFSProvider.instance, "lookup").mockReturnValue({
            stats: { migr: "NO" },
        } as any);
        vi.spyOn(SharedContext, "isMigrated").mockReturnValue(false);
        mockFavorite.justRecalled = true;

        await (tree as any).syncFavoriteMigrationStatus(mockFavorite);

        expect(mockFavorite.justRecalled).toBe(false);
    });
});

describe("Dataset Tree Unit Tests - read-only data sets", () => {
    let errorMessageSpy: MockInstance;
    const makeReadOnly = (...paths: string[]): MockInstance =>
        vi.spyOn(ReadOnlyManagement, "isReadOnly").mockImplementation((uri: vscode.Uri) => paths.includes(uri?.path));

    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const profileInstance = createInstanceOfProfile(imperativeProfile);
        const treeView = createTreeView();
        const datasetSessionNode = createDatasetSessionNode(session, imperativeProfile);
        const sourcePds = new ZoweDatasetNode({
            label: "ZXP.PUBLIC.JCL",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: datasetSessionNode.getProfile(),
            parentNode: datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });
        const member = new ZoweDatasetNode({
            label: "README",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: datasetSessionNode.getProfile(),
            parentNode: sourcePds,
            contextOverride: Constants.DS_MEMBER_CONTEXT,
        });
        sourcePds.children = [member];
        const targetPds = new ZoweDatasetNode({
            label: "IBMUSER.JCL",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: datasetSessionNode.getProfile(),
            parentNode: datasetSessionNode,
            contextOverride: Constants.DS_PDS_CONTEXT,
        });
        return { session, imperativeProfile, profileInstance, treeView, datasetSessionNode, sourcePds, member, targetPds };
    }

    beforeEach(() => {
        createGlobalMocks();
        errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("rename", () => {
        let blockMocks: ReturnType<typeof createBlockMocks>;
        let testTree: DatasetTree;

        beforeEach(() => {
            blockMocks = createBlockMocks();
            mocked(Profiles.getInstance).mockReturnValue(blockMocks.profileInstance);
            mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
            testTree = new DatasetTree();
            vi.spyOn(TreeViewUtils, "errorForUnsavedResource").mockResolvedValue(false);
        });

        it("does not ask for a new name for a read-only data set", async () => {
            makeReadOnly(blockMocks.sourcePds.resourceUri.path);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox");
            const renameSpy = vi.spyOn(vscode.workspace.fs, "rename");

            await testTree.rename(blockMocks.sourcePds);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL is read-only.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
            expect(renameSpy).not.toHaveBeenCalled();
        });

        it("does not ask for a new name for a member that inherits read-only from its PDS", async () => {
            makeReadOnly(blockMocks.sourcePds.resourceUri.path, blockMocks.member.resourceUri.path);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox");

            await testTree.rename(blockMocks.member);

            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL(README) is read-only.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
        });

        it("asks for a new name for a writable member of a read-only PDS", async () => {
            makeReadOnly(blockMocks.sourcePds.resourceUri.path);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValue(undefined);

            await testTree.rename(blockMocks.member);

            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(inputBoxSpy).toHaveBeenCalled();
        });
    });

    describe("handleDrop", () => {
        let blockMocks: ReturnType<typeof createBlockMocks>;
        let testTree: DatasetTree;
        let draggedNodesMock: MockedProperty;
        let overwriteSpy: MockInstance;
        let crossLparMoveSpy: MockInstance;

        const dropMember = (): Promise<void> =>
            testTree.handleDrop(
                blockMocks.targetPds,
                {
                    get: vi.fn().mockReturnValueOnce({ value: [{ label: blockMocks.member.label, uri: blockMocks.member.resourceUri }] }),
                } as unknown as vscode.DataTransfer,
                undefined
            );

        beforeEach(() => {
            blockMocks = createBlockMocks();
            testTree = new DatasetTree();
            draggedNodesMock = new MockedProperty(testTree, "draggedNodes", undefined, {
                [blockMocks.member.resourceUri.path]: blockMocks.member,
            });
            overwriteSpy = vi.spyOn(SharedUtils, "handleDragAndDropOverwrite").mockResolvedValue(false);
            crossLparMoveSpy = vi.spyOn(testTree as any, "crossLparMove").mockResolvedValue(undefined);
        });

        afterEach(() => {
            draggedNodesMock[Symbol.dispose]();
        });

        it("does not move a member that inherits read-only from its PDS", async () => {
            makeReadOnly(blockMocks.sourcePds.resourceUri.path, blockMocks.member.resourceUri.path);
            await dropMember();
            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL(README) is read-only.");
            expect(overwriteSpy).not.toHaveBeenCalled();
            expect(crossLparMoveSpy).not.toHaveBeenCalled();
        });

        it("moves a writable member out of a read-only PDS", async () => {
            makeReadOnly(blockMocks.sourcePds.resourceUri.path);
            await dropMember();
            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(overwriteSpy).toHaveBeenCalled();
        });

        it("names the target PDS when the member would inherit read-only from it", async () => {
            const destMemberPath = `${blockMocks.targetPds.resourceUri.path}/README`;
            makeReadOnly(blockMocks.targetPds.resourceUri.path, destMemberPath);
            await dropMember();
            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL is read-only.");
            expect(overwriteSpy).not.toHaveBeenCalled();
        });

        it("names the target PDS when moving a writable member out of one read-only PDS into another", async () => {
            const destMemberPath = `${blockMocks.targetPds.resourceUri.path}/README`;
            makeReadOnly(blockMocks.sourcePds.resourceUri.path, blockMocks.targetPds.resourceUri.path, destMemberPath);
            await dropMember();
            expect(errorMessageSpy).toHaveBeenCalledTimes(1);
            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL is read-only.");
            expect(overwriteSpy).not.toHaveBeenCalled();
        });

        it("does not move a member into a read-only PDS", async () => {
            makeReadOnly(blockMocks.targetPds.resourceUri.path);
            await dropMember();
            expect(errorMessageSpy).toHaveBeenCalledWith("IBMUSER.JCL is read-only.");
            expect(overwriteSpy).not.toHaveBeenCalled();
            expect(crossLparMoveSpy).not.toHaveBeenCalled();
        });

        it("does not move a read-only member", async () => {
            makeReadOnly(blockMocks.member.resourceUri.path);
            await dropMember();
            expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL(README) is read-only.");
            expect(overwriteSpy).not.toHaveBeenCalled();
        });

        it("continues to the overwrite prompt when nothing is read-only", async () => {
            makeReadOnly();
            await dropMember();
            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(overwriteSpy).toHaveBeenCalled();
        });

        describe("moving a PDS", () => {
            let otherSession: ZoweDatasetNode;
            let prodJob: ZoweDatasetNode;
            const destPath = (member?: string): string => `/other/ZXP.PUBLIC.JCL${member ? `/${member}` : ""}`;

            const dropPds = (): Promise<void> => {
                draggedNodesMock[Symbol.dispose]();
                draggedNodesMock = new MockedProperty(testTree, "draggedNodes", undefined, {
                    [blockMocks.sourcePds.resourceUri.path]: blockMocks.sourcePds,
                });
                return testTree.handleDrop(
                    otherSession,
                    {
                        get: vi.fn().mockReturnValueOnce({ value: [{ label: blockMocks.sourcePds.label, uri: blockMocks.sourcePds.resourceUri }] }),
                    } as unknown as vscode.DataTransfer,
                    undefined
                );
            };

            beforeEach(() => {
                otherSession = createDatasetSessionNode(blockMocks.session, { ...blockMocks.imperativeProfile, name: "other" });
                otherSession.resourceUri = vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/other" });
                prodJob = new ZoweDatasetNode({
                    label: "PRODJOB",
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    profile: blockMocks.datasetSessionNode.getProfile(),
                    parentNode: blockMocks.sourcePds,
                    contextOverride: Constants.DS_MEMBER_CONTEXT,
                });
                vi.spyOn(blockMocks.sourcePds, "getChildren").mockResolvedValue([blockMocks.member, prodJob]);
            });

            it("does not move a PDS when one of its members would be read-only at the destination", async () => {
                const readOnlySpy = makeReadOnly(destPath("PRODJOB"));
                await dropPds();
                expect(errorMessageSpy).toHaveBeenCalledTimes(1);
                expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL(PRODJOB) is read-only.");
                expect(readOnlySpy).toHaveBeenCalledWith(expect.objectContaining({ path: destPath("PRODJOB") }));
                expect(overwriteSpy).not.toHaveBeenCalled();
                expect(crossLparMoveSpy).not.toHaveBeenCalled();
            });

            it("does not move a writable PDS that contains a read-only member, as the move would delete it", async () => {
                makeReadOnly(prodJob.resourceUri.path);
                await dropPds();
                expect(errorMessageSpy).toHaveBeenCalledWith("ZXP.PUBLIC.JCL(PRODJOB) is read-only.");
                expect(overwriteSpy).not.toHaveBeenCalled();
                expect(crossLparMoveSpy).not.toHaveBeenCalled();
            });

            it("ignores the placeholder shown for an empty PDS", async () => {
                const placeholder = new ZoweDatasetNode({
                    label: "No data sets found",
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode: blockMocks.sourcePds,
                    contextOverride: Constants.INFORMATION_CONTEXT,
                });
                vi.spyOn(blockMocks.sourcePds, "getChildren").mockResolvedValue([placeholder]);
                const readOnlySpy = makeReadOnly();
                await dropPds();
                expect(readOnlySpy).not.toHaveBeenCalledWith(expect.objectContaining({ path: destPath("No data sets found") }));
                expect(overwriteSpy).toHaveBeenCalled();
            });

            it("moves a PDS whose members are all writable in both places", async () => {
                makeReadOnly();
                await dropPds();
                expect(errorMessageSpy).not.toHaveBeenCalled();
                expect(overwriteSpy).toHaveBeenCalled();
            });
        });
    });
});
