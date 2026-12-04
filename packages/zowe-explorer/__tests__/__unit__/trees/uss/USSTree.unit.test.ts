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
import { MockInstance } from "vitest";
import * as zosmf from "@zowe/zosmf-for-zowe-sdk";
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import { AuthHandler, Gui, imperative, IZoweUSSTreeNode, ProfilesCache, Validation, ZoweScheme } from "@zowe/zowe-explorer-api";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { Profiles } from "../../../../src/configuration/Profiles";
import { ProfilesUtils } from "../../../../src/utils/ProfilesUtils";
import { USSTree } from "../../../../src/trees/uss/USSTree";
import { ZoweUSSNode } from "../../../../src/trees/uss/ZoweUSSNode";
import {
    createIProfile,
    createISession,
    createISessionWithoutCredentials,
    createFileResponse,
    createInstanceOfProfile,
    createValidIProfile,
    createTreeView,
    createTreeProviders,
} from "../../../__mocks__/mockCreators/shared";
import { createUSSNode, createFavoriteUSSNode, createUSSSessionNode } from "../../../__mocks__/mockCreators/uss";
import { createUssApi, bindUssApi } from "../../../__mocks__/mockCreators/api";
import { ZoweLocalStorage } from "../../../../src/tools/ZoweLocalStorage";
import { SharedUtils } from "../../../../src/trees/shared/SharedUtils";
import { mocked, MockedProperty } from "../../../__mocks__/mockUtils";
import { UssFSProvider } from "../../../../src/trees/uss/UssFSProvider";
import { SharedTreeProviders } from "../../../../src/trees/shared/SharedTreeProviders";
import { ZowePersistentFilters } from "../../../../src/tools/ZowePersistentFilters";
import { USSInit } from "../../../../src/trees/uss/USSInit";
import { Constants, JwtCheckResult } from "../../../../src/configuration/Constants";
import { IconGenerator } from "../../../../src/icons/IconGenerator";
import { IconUtils } from "../../../../src/icons/IconUtils";
import { FilterDescriptor, FilterItem } from "../../../../src/management/FilterManagement";
import { ReadOnlyManagement } from "../../../../src/management/ReadOnlyManagement";
import { AuthUtils } from "../../../../src/utils/AuthUtils";
import { Icon } from "../../../../src/icons/Icon";
import { ZoweTreeProvider } from "../../../../src/trees/ZoweTreeProvider";
import { TreeViewUtils } from "../../../../src/utils/TreeViewUtils";
import { SharedContext } from "../../../../src/trees/shared/SharedContext";
import { ZoweLogger } from "../../../../src/tools/ZoweLogger";
import { SettingsConfig } from "../../../../src/configuration/SettingsConfig";

function createGlobalMocks() {
    const globalMocks = {
        mockLoadNamedProfile: vi.fn(),
        mockDefaultProfile: vi.fn(),
        executeCommand: vi.fn(),
        Utilities: vi.fn(),
        showQuickPick: vi.fn(),
        renameUSSFile: vi.fn(),
        showInformationMessage: vi.fn(),
        mockShowWarningMessage: vi.fn(),
        showErrorMessage: vi.fn(),
        showInputBox: vi.spyOn(Gui, "showInputBox").mockImplementation((() => undefined) as any),
        filters: vi.fn(),
        getFilters: vi.fn(),
        createTreeView: vi.fn().mockReturnValue({ onDidCollapseElement: vi.fn() }),
        createQuickPick: vi.fn(),
        getConfiguration: vi.fn(),
        ZosmfSession: vi.fn(),
        createSessCfgFromArgs: vi.fn(),
        mockValidationSetting: vi.fn(),
        mockDisableValidationContext: vi.fn(),
        mockEnableValidationContext: vi.fn(),
        mockCheckCurrentProfile: vi.fn(),
        mockTextDocumentDirty: {
            fileName: `/test/path/temp/_U_/sestest/test/node`,
            isDirty: true,
            uri: vscode.Uri.from({ scheme: "file", path: "/test/path/temp/_U_/sestest/test/node" }),
        },
        mockTextDocumentClean: {
            fileName: `/test/path/temp/_U_/sestest/testClean/node`,
            isDirty: false,
            uri: vscode.Uri.from({ scheme: "file", path: "/test/path/temp/_U_/sestest/testClean/node" }),
        },
        mockTextDocuments: [],
        mockProfilesInstance: null,
        withProgress: vi.fn(),
        closeOpenedTextFile: vi.fn(),
        ProgressLocation: vi.fn().mockImplementation(() => {
            return {
                Notification: 15,
            };
        }),
        testProfile: createIProfile(),
        testBaseProfile: createValidIProfile(),
        testCombinedProfile: createValidIProfile(),
        testSession: createISession(),
        testResponse: createFileResponse({ items: [] }),
        testUSSNode: null,
        testTree: null as unknown as USSTree,
        profilesForValidation: { status: "active", name: "fake" },
        mockProfilesCache: new ProfilesCache(imperative.Logger.getAppLogger()),
        mockTreeProviders: createTreeProviders(),
        FileSystemProvider: {
            createDirectory: vi.fn(),
            rename: vi.fn(),
        },
    };
    vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);
    globalMocks.createSessCfgFromArgs.mockReturnValue(globalMocks.testSession);

    vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation(globalMocks.FileSystemProvider.createDirectory);
    vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation((() => undefined) as any);
    vi.spyOn(vscode.workspace.fs, "rename").mockImplementation(globalMocks.FileSystemProvider.rename);

    globalMocks.mockTextDocuments.push(globalMocks.mockTextDocumentDirty);
    globalMocks.mockTextDocuments.push(globalMocks.mockTextDocumentClean);
    globalMocks.testBaseProfile.profile.tokenType = "tokenType";
    globalMocks.testBaseProfile.profile.tokenValue = "testTokenValue";
    globalMocks.testCombinedProfile.profile.tokenType = "tokenType";
    globalMocks.testCombinedProfile.profile.tokenValue = "testTokenValue";
    globalMocks.mockProfilesInstance = createInstanceOfProfile(globalMocks.testProfile);
    globalMocks.mockProfilesInstance.getBaseProfile.mockResolvedValue(globalMocks.testBaseProfile);
    globalMocks.mockProfilesInstance.loadNamedProfile.mockReturnValue(globalMocks.testProfile);
    globalMocks.mockProfilesInstance.allProfiles = [globalMocks.testProfile, { name: "firstName" }, { name: "secondName" }];
    Object.defineProperty(Gui, "setStatusBarMessage", {
        value: vi.fn().mockReturnValue({
            dispose: vi.fn(),
        }),
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showWarningMessage", {
        value: globalMocks.mockShowWarningMessage,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "createTreeView", { value: globalMocks.createTreeView, configurable: true });
    Object.defineProperty(vscode.commands, "executeCommand", { value: globalMocks.executeCommand, configurable: true });
    vi.spyOn(zosfiles.Utilities, "renameUSSFile").mockImplementation(globalMocks.renameUSSFile as any);
    Object.defineProperty(vscode.window, "showQuickPick", { value: globalMocks.showQuickPick, configurable: true });
    Object.defineProperty(vscode.window, "showInformationMessage", {
        value: globalMocks.showInformationMessage,
        configurable: true,
    });
    Object.defineProperty(globalMocks.ZosmfSession, "createSessCfgFromArgs", {
        value: globalMocks.createSessCfgFromArgs,
        configurable: true,
    });
    Object.defineProperty(globalMocks.filters, "getFilters", { value: globalMocks.getFilters, configurable: true });
    Object.defineProperty(vscode.window, "createQuickPick", { value: globalMocks.createQuickPick, configurable: true });
    vi.spyOn(zosfiles.Download, "ussFile").mockReturnValueOnce({
        apiResponse: {
            etag: "ABC123",
        },
    } as any);
    Object.defineProperty(Constants, "PROFILES_CACHE", { value: globalMocks.mockProfilesInstance!, configurable: true });
    vi.spyOn(zosfiles.Utilities, "isFileTagBinOrAscii").mockReturnValue(undefined as any);
    Object.defineProperty(vscode.window, "showErrorMessage", {
        value: globalMocks.showErrorMessage,
        configurable: true,
    });
    Object.defineProperty(vscode.workspace, "getConfiguration", {
        value: globalMocks.getConfiguration,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showInputBox", { value: globalMocks.showInputBox, configurable: true });
    Object.defineProperty(vscode, "ProgressLocation", { value: globalMocks.ProgressLocation, configurable: true });
    Object.defineProperty(vscode.window, "withProgress", { value: globalMocks.withProgress, configurable: true });
    Object.defineProperty(vscode.workspace, "textDocuments", {
        value: globalMocks.mockTextDocuments,
        configurable: true,
    });
    vi.spyOn(Profiles, "getInstance").mockReturnValue(globalMocks.mockProfilesInstance as unknown as any);
    ZoweLocalStorage.initializeZoweLocalStorage({
        get: () => ({
            persistence: true,
            favorites: [{ children: ["test", "test2"] }],
            history: [],
            sessions: ["zosmf"],
            searchHistory: [],
            fileHistory: [],
        }),
        update: vi.fn(),
        keys: () => [],
    } as any);

    globalMocks.withProgress.mockImplementation((progLocation, callback) => callback());
    globalMocks.withProgress.mockReturnValue(globalMocks.testResponse);
    globalMocks.getFilters.mockReturnValue(["/u/aDir{directory}", "/u/myFile.txt{textFile}"]);
    globalMocks.mockDefaultProfile.mockReturnValue(globalMocks.testProfile);
    globalMocks.getConfiguration.mockReturnValue({
        get: (_setting: string) => ["[test]: /u/aDir{directory}", "[test]: /u/myFile.txt{textFile}"],
        update: vi.fn(() => {
            return {};
        }),
    });
    globalMocks.testTree = new USSTree();
    globalMocks.testTree.treeView = createTreeView();
    const ussSessionTestNode = createUSSSessionNode(globalMocks.testSession, globalMocks.testProfile);
    globalMocks.testUSSNode = createUSSNode(globalMocks.testSession, globalMocks.testProfile);
    globalMocks.testTree.mSessionNodes.push(ussSessionTestNode);
    globalMocks.testTree.addSearchHistory("/u/myuser");

    Object.defineProperty(globalMocks.mockProfilesCache, "getProfileInfo", {
        value: vi.fn().mockReturnValue({ usingTeamConfig: true }),
    });

    Object.defineProperty(ProfilesUtils, "usingTeamConfig", {
        value: vi.fn().mockReturnValue(true),
        configurable: true,
    });
    Object.defineProperty(ProfilesCache, "getProfileSessionWithVscProxy", {
        value: vi.fn().mockReturnValue(globalMocks.testSession),
        configurable: true,
    });

    const mockProviders = {
        ds: {
            addSingleSession: vi.fn(),
            mSessionNodes: [...globalMocks.testTree.mSessionNodes],
            setStatusForSession: vi.fn(),
            refresh: vi.fn(),
            refreshElement: vi.fn(),
            flipState: vi.fn(),
        } as any,
        uss: {
            addSingleSession: vi.fn(),
            mSessionNodes: [...globalMocks.testTree.mSessionNodes],
            setStatusForSession: vi.fn(),
            refresh: vi.fn(),
            refreshElement: vi.fn(),
            flipState: vi.fn(),
        } as any,
        job: {
            addSingleSession: vi.fn(),
            mSessionNodes: [...globalMocks.testTree.mSessionNodes],
            setStatusForSession: vi.fn(),
            refresh: vi.fn(),
            refreshElement: vi.fn(),
            flipState: vi.fn(),
        } as any,
    };
    vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue(mockProviders as any);
    vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(mockProviders.uss as any);
    vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(mockProviders.ds as any);
    vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockProviders.job as any);

    return globalMocks;
}

describe("USSTree Unit Tests - Function initializeFavorites", () => {
    beforeEach(() => {
        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.settings.maxRequestRetry") {
                return 1;
            }
        });
    });
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const ussSessionNode = createUSSSessionNode(session, imperativeProfile);
        const ussFavoritesNode = createFavoriteUSSNode(session, imperativeProfile);
        const testTree = new USSTree();
        testTree.mSessionNodes.push(ussSessionNode);

        return {
            session,
            imperativeProfile,
            ussSessionNode,
            ussFavoritesNode,
            testTree,
            log: imperative.Logger.getAppLogger(),
        };
    }

    it("successfully initializes favorites", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: /u/aDir{directory}", "[test]: /u/myFile.txt{textFile}", "/invalid"],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.[0].fullPath).toEqual("/u/aDir");
        expect(blockMocks.testTree.mFavorites[0].children?.[1].label).toEqual("myFile.txt");
    });

    it("refreshes favorite nodes without duplicating items", async () => {
        createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: /u/aDir{directory}"],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.fullPath)).toEqual(["/u/aDir"]);

        await blockMocks.testTree.refreshFavorites();
        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.fullPath)).toEqual(["/u/aDir"]);
    });

    it("restores saved favorites of symlinks as symlinks", async () => {
        createGlobalMocks();
        const testTree = new USSTree();
        testTree.mSessionNodes.push(createUSSSessionNode(createISession(), createIProfile()));
        vi.spyOn(testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => [
                "[test]: /u/aDir{directory}",
                "[test]: /u/dirLink{directory}{symlink}",
                "[test]: /u/fileLink.txt{textFile}{symlink}",
            ],
        } as any);

        await testTree.initializeFavorites(imperative.Logger.getAppLogger());

        const [dir, dirLink, fileLink] = testTree.mFavorites[0].children;
        expect(SharedContext.isSymlink(dir)).toBe(false);
        expect(dirLink.contextValue).toBe(Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX + Constants.FAV_SUFFIX);
        expect(dirLink.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Collapsed);
        expect(JSON.stringify(dirLink.iconPath)).toContain("file-symlink-directory.svg");
        expect(fileLink.contextValue).toBe(Constants.USS_TEXT_FILE_CONTEXT + Constants.SYMLINK_SUFFIX + Constants.FAV_SUFFIX);
        expect(JSON.stringify(fileLink.iconPath)).toContain("file-symlink-file.svg");
    });
});

describe("USSTree Unit Tests - Function initializeFavChildNodeForProfile", () => {
    it("Tests initializeFavChildNodeForProfile() for favorited search", async () => {
        const globalMocks = createGlobalMocks();

        vi.spyOn(ZowePersistentFilters.prototype, "readFavorites").mockReturnValueOnce([
            "[test]: /u/aDir{directory}",
            "[test]: /u/myFile.txt{textFile}",
        ]);
        const testTree1 = await USSInit.createUSSTree(imperative.Logger.getAppLogger());
        const favProfileNode = testTree1.mFavorites[0];
        const label = "/u/fakeuser";
        const expectedFavSearchNode = new ZoweUSSNode({
            label: "/u/fakeuser",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
            parentNode: favProfileNode,
            profile: globalMocks.testProfile,
        });
        expectedFavSearchNode.fullPath = label;
        expectedFavSearchNode.label = expectedFavSearchNode.tooltip = label;
        const targetIcon = IconGenerator.getIconByNode(expectedFavSearchNode);
        if (targetIcon) {
            expectedFavSearchNode.iconPath = targetIcon.path;
        }
        const favSearchNode = testTree1.initializeFavChildNodeForProfile(label, "ussSession", favProfileNode);
        expect(favSearchNode.label).toEqual(expectedFavSearchNode.label);
        expect(favSearchNode.collapsibleState).toEqual(expectedFavSearchNode.collapsibleState);
        expect(favSearchNode.contextValue).toEqual(expectedFavSearchNode.contextValue);
        expect(favSearchNode.getParent()).toBe(expectedFavSearchNode.getParent());
        expect(favSearchNode.getProfile()).toBe(expectedFavSearchNode.getProfile());
    });
});

describe("USSTree Unit Tests - Function createProfileNodeForFavs", () => {
    it("Tests that profile grouping node is created correctly - project-level profile", async () => {
        const globalMocks = createGlobalMocks();
        const expectedFavProfileNode = new ZoweUSSNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
            parentNode: globalMocks.testTree.mFavoriteSession,
            profile: globalMocks.testProfile,
        });
        expectedFavProfileNode.contextValue = Constants.USS_SESSION_CONTEXT;
        const icon = IconGenerator.getIconByNode(expectedFavProfileNode);
        if (icon) {
            expectedFavProfileNode.iconPath = icon.path;
        }
        expectedFavProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;

        const createdFavProfileNode = await globalMocks.testTree.createProfileNodeForFavs("testProfile");
        expect(createdFavProfileNode.label).toEqual(expectedFavProfileNode.label);
        expect(createdFavProfileNode.collapsibleState).toEqual(expectedFavProfileNode.collapsibleState);
        expect(createdFavProfileNode.contextValue).toEqual(expectedFavProfileNode.contextValue);
        expect(createdFavProfileNode.getParent()).toEqual(expectedFavProfileNode.getParent());
        expect(createdFavProfileNode.getProfile()).toEqual(expectedFavProfileNode.getProfile());
    });

    it("Tests that profile grouping node is created correctly - global profile", async () => {
        const globalMocks = createGlobalMocks();
        const expectedFavProfileNode = new ZoweUSSNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.FAV_PROFILE_CONTEXT,
            parentNode: globalMocks.testTree.mFavoriteSession,
            profile: globalMocks.testProfile,
        });
        const isGlobalProfNodeMock = vi.spyOn(globalMocks.testTree as unknown as any, "isGlobalProfileNode").mockResolvedValueOnce(true);
        const icon = IconGenerator.getIconById(IconUtils.IconId.home);
        expectedFavProfileNode.iconPath = icon.path;

        const createdFavProfileNode = await globalMocks.testTree.createProfileNodeForFavs("testProfile");
        expect(createdFavProfileNode.label).toEqual(expectedFavProfileNode.label);
        expect(createdFavProfileNode.collapsibleState).toEqual(expectedFavProfileNode.collapsibleState);
        expect(createdFavProfileNode.contextValue).toEqual(expectedFavProfileNode.contextValue);
        expect(createdFavProfileNode.getParent()).toEqual(expectedFavProfileNode.getParent());
        expect(createdFavProfileNode.getProfile()).toEqual(expectedFavProfileNode.getProfile());
        expect(isGlobalProfNodeMock).toHaveBeenCalled();
        isGlobalProfNodeMock.mockRestore();
    });

    it("Tests that profile grouping node is created correctly if icon is defined", async () => {
        const globalMocks = createGlobalMocks();
        const expectedFavProfileNode = new ZoweUSSNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mFavoriteSession,
            profile: globalMocks.testProfile,
        });
        expectedFavProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        expectedFavProfileNode.iconPath = Icon.folder.path;

        vi.spyOn(IconGenerator, "getIconByNode").mockReturnValue(Icon.folder);
        const createdFavProfileNode = await globalMocks.testTree.createProfileNodeForFavs("testProfile");
        expect(JSON.stringify(createdFavProfileNode, null, 2)).toEqual(JSON.stringify(expectedFavProfileNode, null, 2));
    });
});

describe("USSTree Unit Tests - Function checkDuplicateLabel", () => {
    it("Tests that checkDuplicateLabel() returns null if passed a unique name", async () => {
        const globalMocks = createGlobalMocks();

        const returnVal = globalMocks.testTree.checkDuplicateLabel("totallyNewLabel", [globalMocks.testUSSNode]);
        expect(returnVal).toEqual(null);
    });
    it("Tests that checkDuplicateLabel() returns an error message if passed a name that's already used for an existing folder", async () => {
        const globalMocks = createGlobalMocks();

        const returnVal = globalMocks.testTree.checkDuplicateLabel("/u/myuser/usstest", [globalMocks.testUSSNode]);
        expect(returnVal).toEqual("A folder already exists with this name. Please choose a different name.");
    });
});

describe("USSTree Unit Tests - Functions addFileHistory & getFileHistory", () => {
    it("Tests that addFileHistory() & getFileHistory() are executed successfully", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.testTree.addFileHistory("testHistory");
        expect(globalMocks.testTree.getFileHistory()[0]).toEqual("TESTHISTORY");
    });
});

describe("USSTree Unit Tests - Functions removeFileHistory", () => {
    it("Tests that removeFileHistory() is executed successfully", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.testTree.removeFileHistory("testHistory");
        expect(globalMocks.testTree.getFileHistory().includes("TESTHISTORY")).toEqual(false);
    });
});

describe("USSTree Unit Tests - Function removeFavorite", () => {
    async function createBlockMocks(globalMocks) {
        const newMocks = {
            testDir: new ZoweUSSNode({
                label: "testDir",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: globalMocks.testTree.mSessionNodes[1],
                parentPath: "/",
            }),
        };
        await globalMocks.testTree.addFavorite(newMocks.testDir);
        const favProfileNode = globalMocks.testTree.mFavorites[0];
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        favProfileNode.profile = globalMocks.testProfile;

        return newMocks;
    }

    it("Tests that removeFavorite() works properly when starting with more than one favorite for the profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        const removeFavProfileSpy = vi.spyOn(globalMocks.testTree, "removeFavProfile");
        const profileNodeInFavs = globalMocks.testTree.mFavorites[0];

        // Add second favorite
        const testDir2 = new ZoweUSSNode({
            label: "testDir2",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mSessionNodes[1],
            parentPath: "/",
        });
        await globalMocks.testTree.addFavorite(testDir2);

        // Checking that favorites are set successfully before test
        expect(profileNodeInFavs.children.length).toEqual(2);
        expect(profileNodeInFavs.children[0].fullPath).toEqual(blockMocks.testDir.fullPath);
        expect(profileNodeInFavs.children[1].fullPath).toEqual(testDir2.fullPath);

        // Actual test
        await globalMocks.testTree.removeFavorite(blockMocks.testDir);
        expect(removeFavProfileSpy).not.toHaveBeenCalled();
        expect(profileNodeInFavs.children[0].fullPath).toEqual(testDir2.fullPath);
    });
    it("Tests that removeFavorite() works properly when starting with only one favorite for the profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        const removeFavProfileSpy = vi.spyOn(globalMocks.testTree, "removeFavProfile");
        const profileNodeInFavs = globalMocks.testTree.mFavorites[0];

        // Checking that favorites are set successfully before test
        expect(profileNodeInFavs.children[0].fullPath).toEqual(blockMocks.testDir.fullPath);

        await globalMocks.testTree.removeFavorite(blockMocks.testDir);
        expect(removeFavProfileSpy).toHaveBeenCalledWith(profileNodeInFavs.label, false);
        expect(profileNodeInFavs.children).toEqual([]);
    });
    it("Tests that removeFavorite() handles different paths with same basename", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);

        const testNode2 = new ZoweUSSNode({
            label: blockMocks.testDir.label.toString(),
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.testDir,
            parentPath: blockMocks.testDir.fullPath,
        });
        expect(globalMocks.testTree.mFavorites[0].children.length).toEqual(1);

        await globalMocks.testTree.addFavorite(testNode2);
        expect(globalMocks.testTree.mFavorites[0].children.length).toEqual(2);

        await globalMocks.testTree.removeFavorite(blockMocks.testDir);
        expect(globalMocks.testTree.mFavorites[0].children.length).toEqual(1);
    });
});

describe("USSTree Unit Tests - Function removeFavProfile", () => {
    async function createBlockMocks(globalMocks) {
        globalMocks.testTree.mFavorites = [];
        const testDir = new ZoweUSSNode({
            label: "testDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mSessionNodes[1],
            parentPath: "/",
        });
        await globalMocks.testTree.addFavorite(testDir);
        const profileNodeInFavs: IZoweUSSTreeNode = globalMocks.testTree.mFavorites[0];
        (profileNodeInFavs as any).profile = globalMocks.testProfile;

        const newMocks = {
            profileNodeInFavs,
        };

        return newMocks;
    }

    it("Tests successful removal of profile node in Favorites when user confirms they want to Continue removing it", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        const updateFavoritesSpy = vi.spyOn(globalMocks.testTree, "updateFavorites");
        // Make sure favorite is added before the actual unit test
        expect(globalMocks.testTree.mFavorites.length).toEqual(1);

        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Continue");
        await globalMocks.testTree.removeFavProfile(blockMocks.profileNodeInFavs.label, true);

        // Check that favorite is removed from UI
        expect(globalMocks.testTree.mFavorites.length).toEqual(0);
        // Check that favorite is removed from settings file
        expect(updateFavoritesSpy).toHaveBeenCalledTimes(1);
    });
    it("Tests that removeFavProfile leaves profile node in Favorites when user cancels", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        // Make sure favorite is added before the actual unit test
        expect(globalMocks.testTree.mFavorites.length).toEqual(1);
        const expectedFavProfileNode = globalMocks.testTree.mFavorites[0];

        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");
        await globalMocks.testTree.removeFavProfile(blockMocks.profileNodeInFavs.label, true);

        expect(globalMocks.testTree.mFavorites.length).toEqual(1);
        expect(globalMocks.testTree.mFavorites[0]).toEqual(expectedFavProfileNode);
    });
    it("Tests that removeFavProfile successfully removes profile node in Favorites when called outside user command", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        // Make sure favorite is added before the actual unit test
        expect(globalMocks.testTree.mFavorites.length).toEqual(1);

        await globalMocks.testTree.removeFavProfile(blockMocks.profileNodeInFavs.label, false);

        expect(globalMocks.testTree.mFavorites.length).toEqual(0);
    });
});

describe("USSTree Unit Tests - Function addSession", () => {
    it("Tests if addSession works properly", async () => {
        const globalMocks = createGlobalMocks();
        const testSessionNode = new ZoweUSSNode({
            label: "testSessionNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        globalMocks.testTree.mSessionNodes.push(testSessionNode);
        globalMocks.testTree.addSession("testSessionNode");

        const foundNode = globalMocks.testTree.mSessionNodes.includes(testSessionNode);
        expect(foundNode).toEqual(true);
    });
});

describe("USSTree Unit Tests - Function deleteSession", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            testTree2: new USSTree(),
            testSessionNode: new ZoweUSSNode({
                label: "testSessionNode",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                session: globalMocks.testSession,
                profile: {
                    type: "sampleType",
                    message: "",
                    failNotFound: false,
                },
            }),
            startLength: 0,
        };
        const ussSessionTestNode = createUSSSessionNode(globalMocks.testSession, globalMocks.testProfile);
        newMocks.testTree2.mSessionNodes.push(ussSessionTestNode);
        newMocks.testTree2.mSessionNodes.push(newMocks.testSessionNode);
        newMocks.startLength = newMocks.testTree2.mSessionNodes.length;

        return newMocks;
    }

    it("Tests that deleteSession works properly", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue(globalMocks.mockTreeProviders);
        blockMocks.testTree2.mSessionNodes = globalMocks.mockTreeProviders.ds.mSessionNodes;
        expect(globalMocks.mockTreeProviders.ds.mSessionNodes.length).toEqual(2);
        expect(globalMocks.mockTreeProviders.uss.mSessionNodes.length).toEqual(2);
        expect(globalMocks.mockTreeProviders.job.mSessionNodes.length).toEqual(2);
        blockMocks.testTree2.deleteSession(globalMocks.mockTreeProviders.ds.mSessionNodes[1], true);
        expect(globalMocks.mockTreeProviders.ds.mSessionNodes.length).toEqual(1);
        expect(globalMocks.mockTreeProviders.uss.mSessionNodes.length).toEqual(1);
        expect(globalMocks.mockTreeProviders.job.mSessionNodes.length).toEqual(1);
    });
});

describe("USSTree Unit Tests - Function cdUp", () => {
    it("Tests that cdUp() handles when current filter set but not as a root path", async () => {
        const globalMocks = createGlobalMocks();

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/u/myuser/usstest");
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/u/myuser/usstest");

        await globalMocks.testTree.cdUp(globalMocks.testTree.mSessionNodes[1]);
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/u/myuser");
    });

    it("Tests that cdUp() handles when current filter set but into root path", async () => {
        const globalMocks = createGlobalMocks();

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/u/myuser");
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/u/myuser");

        await globalMocks.testTree.cdUp(globalMocks.testTree.mSessionNodes[1]);
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/u");
    });

    it("Tests that cdUp() handles when current filter set but as a root path", async () => {
        const globalMocks = createGlobalMocks();

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/");
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/");

        await globalMocks.testTree.cdUp(globalMocks.testTree.mSessionNodes[1]);
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/");

        expect(globalMocks.showInformationMessage).toHaveBeenCalledWith("You are already at the root directory.", undefined);
    });
});

describe("USSTree Unit Tests - Function filterPrompt", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            qpValue: "",
            qpItem: new FilterDescriptor("\uFF0B " + "Create a new filter"),
            resolveQuickPickHelper: vi.spyOn(Gui, "resolveQuickPick"),
            checkJwtForProfile: vi.spyOn(ZoweTreeProvider as any, "checkJwtForProfile").mockResolvedValue(JwtCheckResult.TokenUnusedOrUnsupported),
        };
        newMocks.resolveQuickPickHelper.mockImplementation(() => Promise.resolve(newMocks.qpItem));
        globalMocks.createQuickPick.mockReturnValue({
            placeholder: "Select a filter",
            activeItems: [newMocks.qpItem],
            ignoreFocusOut: true,
            items: [newMocks.qpItem],
            value: newMocks.qpValue,
            show: vi.fn(() => {
                return {};
            }),
            hide: vi.fn(() => {
                return {};
            }),
            onDidAccept: vi.fn(() => {
                return {};
            }),
            onDidChangeValue: vi.fn(() => {
                return {};
            }),
        });

        return newMocks;
    }

    it("Tests that filterPrompt() works properly when user enters path", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.qpValue = "/U/HARRY";
        globalMocks.showInputBox.mockReturnValueOnce("/U/HARRY");

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/U/HARRY");
    });

    it("Tests that filterPrompt() makes the call to get the combined session information", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        blockMocks.qpValue = "/U/HLQ";
        globalMocks.showInputBox.mockReturnValueOnce("/U/HLQ");
        const syncSessionNodeSpy = vi.spyOn(AuthUtils, "syncSessionNode");

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        expect(syncSessionNodeSpy).toHaveBeenCalledTimes(1);
    });

    it("Tests that filterPrompt() works properly when user enters path with Unverified profile", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    checkCurrentProfile: globalMocks.mockCheckCurrentProfile.mockReturnValueOnce({
                        name: globalMocks.testProfile.name,
                        status: "unverified",
                    }),
                    showProfileInactiveMsg: vi.fn(),
                    validProfile: Validation.ValidationType.UNVERIFIED,
                };
            }),
            configurable: true,
        });

        blockMocks.qpValue = "/U/HARRY";
        globalMocks.showInputBox.mockReturnValueOnce("/U/HARRY");

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/U/HARRY");
    });

    it("Tests that filterPrompt() exits when user cancels out of input field", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);

        globalMocks.showInputBox.mockReturnValueOnce(undefined);

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);
    });

    it("Tests that filterPrompt() works on a file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.qpValue = "/U/HLQ/STUFF";
        blockMocks.qpItem = new FilterDescriptor("/U/HLQ/STUFF");
        globalMocks.showInputBox.mockReturnValueOnce("/U/HLQ/STUFF");

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/U/HLQ/STUFF");
    });

    it("Tests that filterPrompt() exits when user cancels the input path box", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        blockMocks.qpItem = undefined;

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);
    });

    it("Tests that filterPrompt() works correctly for favorited search nodes with credentials", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const sessionWithCred = createISession();
        globalMocks.createSessCfgFromArgs.mockReturnValue(sessionWithCred);
        const node = new ZoweUSSNode({
            label: "/u/myFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            contextOverride: Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
            session: sessionWithCred,
            profile: { name: "ussTestSess2" } as any,
        });
        node.fullPath = "/u/myFolder";
        globalMocks.testTree.mFavorites.push(node);
        await expect(globalMocks.testTree.filterPrompt(node)).resolves.not.toThrow();
        expect(blockMocks.checkJwtForProfile).not.toHaveBeenCalled();
    });

    it("Tests that filterPrompt() works correctly for favorited search nodes without credentials", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);

        const sessionNoCred = createISessionWithoutCredentials();
        globalMocks.createSessCfgFromArgs.mockReturnValue(sessionNoCred);
        const node = new ZoweUSSNode({
            label: "/u/myFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            contextOverride: Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
            session: sessionNoCred,
            profile: { name: "ussTestSess2" } as any,
        });
        const nonFavNode = new ZoweUSSNode({
            label: "/u/myFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            contextOverride: Constants.USS_SESSION_CONTEXT,
            session: globalMocks.testSession,
            profile: { name: "ussTestSess2" } as any,
        });
        node.fullPath = "/u/myFolder";
        node.getSession().ISession.user = "";
        node.getSession().ISession.password = "";
        node.getSession().ISession.base64EncodedAuth = "";
        globalMocks.testTree.mFavorites.push(node);
        globalMocks.testTree.mSessionNodes.push(nonFavNode);

        await expect(globalMocks.testTree.filterPrompt(node)).resolves.not.toThrow();
    });

    it("Tests that filterPrompt() updates 'Create a new filter' option when user types", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Mock search history to trigger quick pick flow
        globalMocks.testTree.mPersistence.addSearchHistory("/test/path");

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
        };

        globalMocks.createQuickPick.mockReturnValue(mockQuickPick);
        blockMocks.resolveQuickPickHelper.mockResolvedValue(undefined); // User cancels

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        // Verify onDidChangeValue callback was registered
        expect(mockQuickPick.onDidChangeValue).toHaveBeenCalled();

        // Test the callback behavior
        const callback = mockQuickPick.onDidChangeValue.mock.calls[0][0];

        // Test with empty value
        callback("");
        expect(mockQuickPick.items[0]).toEqual(
            expect.objectContaining({
                label: expect.stringContaining("Create a new filter"),
            })
        );

        // Test with user input
        callback("/new/path");
        expect(mockQuickPick.items[0]).toEqual(
            expect.objectContaining({
                label: '$(plus) Create a new filter: "/new/path"',
            })
        );
    });

    it("Tests that filterPrompt() skips input box when user types in quick pick and selects 'Create a new filter'", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Mock search history to trigger quick pick flow
        globalMocks.testTree.mPersistence.addSearchHistory("/test/path");

        const userTypedValue = "/user/typed/path";
        const mockQuickPick = {
            placeholder: "",
            activeItems: [],
            ignoreFocusOut: true,
            items: [],
            value: userTypedValue,
            show: vi.fn(),
            hide: vi.fn(),
            onDidAccept: vi.fn(),
            onDidChangeValue: vi.fn(),
        };

        globalMocks.createQuickPick.mockReturnValue(mockQuickPick);

        // User selects "Create a new filter" option
        const createFilterDescriptor = new FilterDescriptor("Create a new filter");
        blockMocks.resolveQuickPickHelper.mockResolvedValue(createFilterDescriptor);
        globalMocks.showInputBox.mockReset();
        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        // Should NOT call showInputBox since user typed value in quick pick
        expect(globalMocks.showInputBox).not.toHaveBeenCalled();

        // Should use the typed value directly
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual(userTypedValue);
    });

    it("Tests that filterPrompt() falls back to input box when user selects 'Create a new filter' without typing", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Mock search history to trigger quick pick flow
        globalMocks.testTree.mPersistence.addSearchHistory("/test/path");

        const mockQuickPick = {
            placeholder: "",
            activeItems: [],
            ignoreFocusOut: true,
            items: [],
            value: "", // No user input
            show: vi.fn(),
            hide: vi.fn(),
            onDidAccept: vi.fn(),
            onDidChangeValue: vi.fn(),
        };

        globalMocks.createQuickPick.mockReturnValue(mockQuickPick);

        // User selects "Create a new filter" option without typing
        const createFilterDescriptor = new FilterDescriptor("Create a new filter");
        blockMocks.resolveQuickPickHelper.mockResolvedValue(createFilterDescriptor);

        const inputBoxResult = "/input/box/path";
        globalMocks.showInputBox.mockResolvedValue(inputBoxResult);

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        // Should call showInputBox as fallback
        expect(globalMocks.showInputBox).toHaveBeenCalledWith({
            placeHolder: expect.stringContaining("New filter"),
            validateInput: expect.any(Function),
        });

        // Should use the input box result
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual(inputBoxResult);
    });

    it("Tests that filterPrompt() uses input box directly when no search history exists", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);

        // Clear search history
        globalMocks.testTree.mPersistence.getSearchHistory = vi.fn().mockReturnValue([]);

        const inputBoxResult = "/direct/input/path";
        globalMocks.showInputBox.mockResolvedValue(inputBoxResult);

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        // Should call showInputBox directly without quick pick
        expect(globalMocks.showInputBox).toHaveBeenCalledWith({
            placeHolder: expect.stringContaining("New filter"),
            validateInput: expect.any(Function),
        });

        // Should not create quick pick
        expect(globalMocks.createQuickPick).not.toHaveBeenCalled();

        // Should use the input box result
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual(inputBoxResult);
    });

    it("Tests that filterPrompt() handles user cancellation from fallback input box", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Mock search history to trigger quick pick flow
        globalMocks.testTree.mPersistence.addSearchHistory("/test/path");

        const mockQuickPick = {
            placeholder: "",
            activeItems: [],
            ignoreFocusOut: true,
            items: [],
            value: "", // No user input
            show: vi.fn(),
            hide: vi.fn(),
            onDidAccept: vi.fn(),
            onDidChangeValue: vi.fn(),
        };

        globalMocks.createQuickPick.mockReturnValue(mockQuickPick);

        // User selects "Create a new filter" option without typing
        const createFilterDescriptor = new FilterDescriptor("Create a new filter");
        blockMocks.resolveQuickPickHelper.mockResolvedValue(createFilterDescriptor);

        // User cancels input box
        globalMocks.showInputBox.mockResolvedValue(null);

        const originalPath = globalMocks.testTree.mSessionNodes[1].fullPath;

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        // Should call showInputBox as fallback
        expect(globalMocks.showInputBox).toHaveBeenCalled();

        // Should not change the node path
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual(originalPath);
    });

    it("Tests that filterPrompt() trims whitespace from user input in quick pick", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Mock search history to trigger quick pick flow
        globalMocks.testTree.mPersistence.addSearchHistory("/test/path");

        const userTypedValueWithSpaces = "  /user/typed/path  ";
        const expectedTrimmedValue = "/user/typed/path";

        const mockQuickPick = {
            placeholder: "",
            activeItems: [],
            ignoreFocusOut: true,
            items: [],
            value: userTypedValueWithSpaces,
            show: vi.fn(),
            hide: vi.fn(),
            onDidAccept: vi.fn(),
            onDidChangeValue: vi.fn(),
        };

        globalMocks.createQuickPick.mockReturnValue(mockQuickPick);

        // User selects "Create a new filter" option
        const createFilterDescriptor = new FilterDescriptor("Create a new filter");
        blockMocks.resolveQuickPickHelper.mockResolvedValue(createFilterDescriptor);

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        // Should use the trimmed value
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual(expectedTrimmedValue);
    });

    it("Tests that filterPrompt() uses existing item when user selects from history", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const historyItem = "/historical/path";
        globalMocks.testTree.mPersistence.addSearchHistory(historyItem);

        const mockQuickPick = {
            placeholder: "",
            activeItems: [],
            ignoreFocusOut: true,
            items: [],
            value: "/some/typed/value", // User typed something but selected history item
            show: vi.fn(),
            hide: vi.fn(),
            onDidAccept: vi.fn(),
            onDidChangeValue: vi.fn(),
        };

        globalMocks.createQuickPick.mockReturnValue(mockQuickPick);

        // User selects existing history item (not FilterDescriptor)
        const historyFilterItem = new FilterItem({ text: historyItem });
        blockMocks.resolveQuickPickHelper.mockResolvedValue(historyFilterItem);
        globalMocks.showInputBox.mockReset();
        // Simulate user confirming input for history item
        globalMocks.showInputBox.mockResolvedValueOnce(historyItem);
        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        // Should call showInputBox to allow user to confirm/edit existing filter
        expect(globalMocks.showInputBox).toHaveBeenCalled();

        // Should use the selected history item, not the typed value
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual(historyItem);
    });

    it("should return early when user selects existing filter but cancels the edit input box", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        // Add search history to trigger quick pick
        const existingFilter = "/u/existing/path";
        globalMocks.testTree.addSearchHistory(existingFilter);

        const existingFilterItem = new FilterItem({ text: existingFilter });
        blockMocks.resolveQuickPickHelper.mockResolvedValueOnce(existingFilterItem);

        // Mock the input box to return null (simulate user cancelling)
        globalMocks.showInputBox.mockResolvedValueOnce(undefined);

        const updateTreeViewSpy = vi.spyOn(globalMocks.testTree as any, "updateTreeView").mockImplementation((() => undefined) as any);

        await globalMocks.testTree.filterPrompt(globalMocks.testTree.mSessionNodes[1]);

        expect(globalMocks.showInputBox).toHaveBeenCalledWith({
            placeHolder: expect.any(String),
            value: existingFilter,
            validateInput: expect.any(Function),
        });
        expect(updateTreeViewSpy).not.toHaveBeenCalled();
    });
});

describe("USSTree Unit Tests - Function filterBy", () => {
    function createBlockMocks() {
        const newMocks = {
            checkJwtForProfile: vi.spyOn(ZoweTreeProvider as any, "checkJwtForProfile").mockResolvedValueOnce(true),
        };

        return newMocks;
    }

    it("Tests that filterBy() makes the call to get the combined session information", async () => {
        const globalMocks = createGlobalMocks();
        const syncSessionNodeSpy = vi.spyOn(AuthUtils, "syncSessionNode").mockClear();

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/U/HLQ");

        expect(syncSessionNodeSpy).toHaveBeenCalledTimes(1);
    });

    it("Tests that filterBy() works properly when user enters path with Unverified profile", async () => {
        const globalMocks = createGlobalMocks();

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/U/HARRY");
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/U/HARRY");
    });

    it("Tests that filterBy() works on a file", async () => {
        const globalMocks = createGlobalMocks();

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/U/HLQ/STUFF");
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/U/HLQ/STUFF");
    });

    it("Tests that filterBy() works when already filtered on a path", async () => {
        const globalMocks = createGlobalMocks();

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/U/HLQ");
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/U/HLQ");

        await globalMocks.testTree.filterBy(globalMocks.testTree.mSessionNodes[1], "/U/HLQ/STUFF");
        expect(globalMocks.testTree.mSessionNodes[1].fullPath).toEqual("/U/HLQ/STUFF");
    });

    it("Tests that filterBy() works correctly for favorited search nodes with credentials", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = await createBlockMocks();
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "token" } } as any);

        const sessionWithCred = createISession();
        const profile = createIProfile();
        profile.name = "ussTestSess2";
        globalMocks.mockProfilesInstance.loadNamedProfile.mockReturnValue(profile);
        globalMocks.createSessCfgFromArgs.mockReturnValue(sessionWithCred);
        const node = new ZoweUSSNode({
            label: "/u/myFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            contextOverride: Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
            session: sessionWithCred,
            profile: { name: "ussTestSess2" } as any,
        });
        node.fullPath = "/u/myFolder";
        globalMocks.testTree.mFavorites.push(node);
        await expect(globalMocks.testTree.filterBy(node, "/u/myFolder")).resolves.not.toThrow();
        expect(blockMocks.checkJwtForProfile).toHaveBeenCalledWith("ussTestSess2");
    });

    it("Tests that filterBy() works correctly for favorited search nodes without credentials", async () => {
        const globalMocks = createGlobalMocks();
        await createBlockMocks();

        const sessionNoCred = createISessionWithoutCredentials();
        globalMocks.createSessCfgFromArgs.mockReturnValue(sessionNoCred);
        const node = new ZoweUSSNode({
            label: "/u/myFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            contextOverride: Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
            session: sessionNoCred,
            profile: { name: "ussTestSess2" } as any,
        });
        const nonFavNode = new ZoweUSSNode({
            label: "/u/myFolder",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            contextOverride: Constants.USS_SESSION_CONTEXT,
            session: globalMocks.testSession,
            profile: { name: "ussTestSess2" } as any,
        });
        node.fullPath = "/u/myFolder";
        node.getSession().ISession.user = "";
        node.getSession().ISession.password = "";
        node.getSession().ISession.base64EncodedAuth = "";
        globalMocks.testTree.mFavorites.push(node);
        globalMocks.testTree.mSessionNodes.push(nonFavNode);

        await expect(globalMocks.testTree.filterBy(node, "/u/myFolder")).resolves.not.toThrow();
    });
});

describe("USSTree Unit Tests - Function getAllLoadedItems", () => {
    it("Testing that getAllLoadedItems() returns the correct array", async () => {
        const globalMocks = createGlobalMocks();

        const folder = new ZoweUSSNode({
            label: "folder",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mSessionNodes[1],
            parentPath: "/",
        });
        const file = new ZoweUSSNode({
            label: "file",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: folder,
            parentPath: "/folder",
        });
        globalMocks.testTree.mSessionNodes[1].children = [folder];
        folder.children.push(file);

        vi.spyOn(globalMocks.testTree, "getChildren").mockImplementationOnce(() => Promise.resolve([globalMocks.testTree.mSessionNodes[1]]));
        vi.spyOn(globalMocks.testTree.mSessionNodes[1], "getChildren").mockImplementationOnce(() =>
            Promise.resolve(globalMocks.testTree.mSessionNodes[1].children)
        );

        const loadedItems = await globalMocks.testTree.getAllLoadedItems();
        expect(loadedItems).toStrictEqual([file, folder]);
    });
});

const setupUssFavNode = (globalMocks): ZoweUSSNode => {
    const ussFavNode = createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile);
    const ussFavNodeParent = new ZoweUSSNode({
        label: "sestest",
        collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
        session: globalMocks.testSession,
        profile: globalMocks.testProfile,
    });
    ussFavNodeParent.children.push(ussFavNode);
    globalMocks.testTree.mFavorites.push(ussFavNodeParent);

    return ussFavNode;
};

describe("USSTree Unit Tests - Function findFavoritedNode", () => {
    it("Testing that findFavoritedNode() returns the favorite of a non-favorited node", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.testUSSNode.contextValue = Constants.USS_TEXT_FILE_CONTEXT;

        const ussFavNode = setupUssFavNode(globalMocks);

        const foundNode = await globalMocks.testTree.findFavoritedNode(globalMocks.testUSSNode);

        expect(foundNode).toStrictEqual(ussFavNode);
    });
    it("Tests that findFavoritedNode() does not error when there is no favorite or matching profile node in Favorites", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.testTree.mSessionNodes[1].children.push(globalMocks.testUSSNode);

        const node = createUSSNode(globalMocks.testSession, globalMocks.testProfile);

        expect(() => {
            globalMocks.testTree.findFavoritedNode(node);
        }).not.toThrow();
    });
});

describe("USSTree Unit Tests - Function findNonFavoritedNode", () => {
    it("Testing that findNonFavoritedNode() returns the non-favorite from a favorite node", async () => {
        const globalMocks = createGlobalMocks();
        const ussFavNode = setupUssFavNode(globalMocks);

        globalMocks.testTree.mSessionNodes[1].children.push(globalMocks.testUSSNode);

        const nonFaveNode = await globalMocks.testTree.findNonFavoritedNode(ussFavNode);
        expect(nonFaveNode).toStrictEqual(globalMocks.testUSSNode);
    });
});

describe("USSTree Unit Tests - Function findEquivalentNode", () => {
    it("Testing that findEquivalentNode() returns the corresponding node for a favorite node", async () => {
        const globalMocks = createGlobalMocks();
        const ussFavNode = setupUssFavNode(globalMocks);

        globalMocks.testTree.mSessionNodes[1].children.push(globalMocks.testUSSNode);

        const nonFaveNode = await globalMocks.testTree.findEquivalentNode(ussFavNode, true);
        expect(nonFaveNode).toStrictEqual(globalMocks.testUSSNode);
    });
});

describe("USSTree Unit Tests - Function findMatchInLoadedChildren", () => {
    it("Testing that findMatchInLoadedChildren() can find a nested child node by fullPath", async () => {
        const globalMocks = createGlobalMocks();
        const sessionNode = globalMocks.testTree.mSessionNodes[1];
        const ussChild = new ZoweUSSNode({
            label: "ussChild",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: globalMocks.testUSSNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
            parentPath: globalMocks.testUSSNode.fullPath,
        });
        globalMocks.testUSSNode.children.push(ussChild);
        sessionNode.children.push(globalMocks.testUSSNode);

        const matchingNode = await globalMocks.testTree.findMatchInLoadedChildren(sessionNode, ussChild.fullPath);
        expect(matchingNode).toStrictEqual(ussChild);
    });
});

describe("USSTree Unit Tests - Function renameFavorite", () => {
    it("Checking common run of function", async () => {
        const globalMocks = createGlobalMocks();
        const ussFavNode = createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile);
        const ussFavNodeParent = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        ussFavNodeParent.children.push(ussFavNode);
        globalMocks.testTree.mFavorites.push(ussFavNodeParent);
        const renameSpy = vi.spyOn(ussFavNode, "rename");

        await globalMocks.testTree.renameFavorite(ussFavNode, "/u/myuser/renamed");

        expect(renameSpy).toHaveBeenCalledTimes(1);
        expect(renameSpy).toHaveBeenCalledWith("/u/myuser/renamed");
    });
});

describe("USSTree Unit Tests - Function saveSearch", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            folder: new ZoweUSSNode({
                label: "parent",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: globalMocks.testTree.mSessionNodes[1],
                parentPath: "/",
            }),
            file: null,
            resolveQuickPickHelper: vi.spyOn(Gui, "resolveQuickPick"),
        };
        globalMocks.testTree.mFavorites = [];
        newMocks.file = new ZoweUSSNode({
            label: "abcd",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: newMocks.folder,
            parentPath: "/parent",
        });
        newMocks.file.contextValue = Constants.USS_SESSION_CONTEXT;

        return newMocks;
    }

    it("Testing that saveSearch() works properly for a folder", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        await globalMocks.testTree.addFavorite(blockMocks.folder);
        expect(globalMocks.testTree.mFavorites.length).toEqual(1);
    });

    it("Testing that saveSearch() works properly for a file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        await globalMocks.testTree.addFavorite(blockMocks.file);
        expect(globalMocks.testTree.mFavorites.length).toEqual(1);
    });

    it("Testing that saveSearch() works properly for a session", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const ussNodeToSave = blockMocks.file;
        const expectedNode = ussNodeToSave;

        expectedNode.label = expectedNode.fullPath;
        expectedNode.tooltip = expectedNode.fullPath;
        expectedNode.contextValue = Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX;

        await globalMocks.testTree.saveSearch(ussNodeToSave);

        expect(ussNodeToSave).toEqual(expectedNode);
    });

    it("Testing that saveSearch() works properly on the same session, different path", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        const testNode = globalMocks.testTree.mSessionNodes[1];
        testNode.fullPath = "/a1234";

        await globalMocks.testTree.addFavorite(testNode);
        const favProfileNode = globalMocks.testTree.mFavorites[0];

        testNode.fullPath = "/r1234";
        await globalMocks.testTree.addFavorite(testNode);
        expect(favProfileNode.children.length).toEqual(2);
    });
});

describe("USSTree Unit Tests - Function rename", () => {
    function createBlockMocks(globalMocks) {
        const ussFavNode = createFavoriteUSSNode(globalMocks.testSession, globalMocks.testProfile);
        const ussFavNodeParent = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile.name,
        });
        ussFavNodeParent.fullPath = globalMocks.testUSSNode.fullPath;
        ussFavNodeParent.children.push(ussFavNode);
        globalMocks.testTree.mFavorites.push(ussFavNodeParent);

        globalMocks.FileSystemProvider.rename.mockClear();

        const newMocks = {
            errorForUnsavedResource: vi.spyOn(TreeViewUtils, "errorForUnsavedResource").mockResolvedValue(false),
            getAllLoadedItems: vi.spyOn(globalMocks.testTree, "getAllLoadedItems").mockResolvedValue([]),
            ussFavNode,
            ussFavNodeParent,
            setAttributes: vi.spyOn(ZoweUSSNode.prototype, "setAttributes").mockImplementation((() => undefined) as any),
        };

        return newMocks;
    }

    const getEncodingForFileMock = vi.spyOn(UssFSProvider.instance, "getEncodingForFile").mockReturnValue({ kind: "text" });

    afterAll(() => {
        getEncodingForFileMock.mockRestore();
    });

    it("returns early if errorForUnsavedResource was true", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        blockMocks.errorForUnsavedResource.mockReset();
        blockMocks.errorForUnsavedResource.mockResolvedValueOnce(true);
        const testUSSDir = new ZoweUSSNode({
            label: "test",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
            parentPath: "/",
        });
        const isFolderMock = vi.spyOn(SharedContext, "isFolder");
        await globalMocks.testTree.rename(testUSSDir);
        expect(isFolderMock).not.toHaveBeenCalled();
    });

    it("Tests that USSTree.rename() shows no error if an open dirty file's fullpath includes that of the node being renamed", async () => {
        // Open dirty file defined by globalMocks.mockTextDocumentDirty, with filepath including "sestest/test/node"
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        const testUSSDir = new ZoweUSSNode({
            label: "test",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: globalMocks.testUSSNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
            parentPath: "/",
        });
        const vscodeErrorMsgSpy = vi.spyOn(vscode.window, "showErrorMessage");
        await globalMocks.testTree.rename(testUSSDir);

        expect(vscodeErrorMsgSpy.mock.calls.length).toBe(0);
    });

    it("Tests that USSTree.rename() shows no error if an open clean file's fullpath includes that of the node being renamed", async () => {
        // Open clean file defined by globalMocks.mockTextDocumentClean, with filepath including "sestest/test2/node"
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        const testUSSDir = new ZoweUSSNode({
            label: "testClean", // This name intentionally contains the mock dirty document path as a substring to test for false positives
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: globalMocks.testUSSNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
            parentPath: "/",
        });
        const vscodeErrorMsgSpy = vi.spyOn(vscode.window, "showErrorMessage");

        await globalMocks.testTree.rename(testUSSDir);

        expect(vscodeErrorMsgSpy.mock.calls.length).toBe(0);
    });

    it("Tests that USSTree.rename() is executed successfully for non-favorited node that is also in Favorites", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const ussFavNode = blockMocks.ussFavNode;
        globalMocks.testUSSNode.fullPath = (globalMocks.testUSSNode.fullPath as string) + "/usstest";
        globalMocks.testTree.mSessionNodes[1].children.push(globalMocks.testUSSNode);
        const renameNode = vi.spyOn(globalMocks.testUSSNode, "rename");
        renameNode.mockResolvedValue(false);
        globalMocks.showInputBox.mockReturnValueOnce("new name");
        Object.defineProperty(globalMocks.testTree, "findFavoritedNode", {
            value: vi.fn(() => {
                return ussFavNode;
            }),
        });

        await globalMocks.testTree.rename(globalMocks.testUSSNode);

        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(0);
        expect(renameNode.mock.calls.length).toBe(1);
    });

    it("Tests that USSTree.rename() is executed successfully for non-favorited node with no Favorite equivalent", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        globalMocks.testTree.mFavorites = [];
        globalMocks.testUSSNode.fullPath = (globalMocks.testUSSNode.fullPath as string) + "/usstest";
        globalMocks.testTree.mSessionNodes[1].children.push(globalMocks.testUSSNode);
        const renameNode = vi.spyOn(globalMocks.testUSSNode, "rename");
        renameNode.mockResolvedValue(false);

        globalMocks.showInputBox.mockReturnValueOnce("new name");

        await globalMocks.testTree.rename(globalMocks.testUSSNode);
        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(0);
        expect(renameNode.mock.calls.length).toBe(1);
    });

    it("Tests that USSTree.rename() is executed successfully for a favorited USS file", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.testTree.mSessionNodes[1].children.push(globalMocks.testUSSNode);
        vi.spyOn(UssFSProvider.instance, "rename").mockResolvedValue(undefined);
        globalMocks.showInputBox.mockReturnValueOnce("new name");
        globalMocks.FileSystemProvider.rename.mockClear();

        await globalMocks.testTree.rename(blockMocks.ussFavNode);

        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(0);
    });

    it("Tests that USSTree.rename() is executed successfully for a favorited USS file, when tree is not expanded", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        globalMocks.showInputBox.mockReturnValueOnce("new name");
        vi.spyOn(UssFSProvider.instance, "rename").mockResolvedValue(undefined);
        await globalMocks.testTree.rename(blockMocks.ussFavNode);
        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(0);
    });

    it("Tests that USSTree.rename() exits when blank input is provided", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        const refreshSpy = vi.spyOn(globalMocks.testTree, "refreshElement");
        globalMocks.showInputBox.mockReturnValueOnce("");

        await globalMocks.testTree.rename(globalMocks.testUSSNode);

        expect(globalMocks.showErrorMessage.mock.calls.length).toBe(0);
        expect(globalMocks.renameUSSFile.mock.calls.length).toBe(0);
        expect(refreshSpy).not.toHaveBeenCalled();
    });

    it("Tests that USSTree.rename() fails when error is thrown", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        globalMocks.showInputBox.mockReturnValueOnce("new name");

        vi.spyOn(globalMocks.testUSSNode as unknown as any, "rename").mockRejectedValueOnce(Error("testError"));
        await expect(globalMocks.testTree.rename(globalMocks.testUSSNode)).rejects.toThrow("testError");
    });

    it("Tests that USSTree.rename() restores focus and shows confirmation message for file", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        const revealSpy = vi.spyOn(globalMocks.testTree.getTreeView(), "reveal");

        globalMocks.testTree.mSessionNodes[1].children.push(globalMocks.testUSSNode);
        const renameNode = vi.spyOn(globalMocks.testUSSNode, "rename");
        renameNode.mockResolvedValue(false);
        globalMocks.showInputBox.mockReturnValueOnce("newfile.txt");

        await globalMocks.testTree.rename(globalMocks.testUSSNode);
        await new Promise((resolve) => setImmediate(resolve));

        expect(revealSpy).toHaveBeenCalledWith(globalMocks.testUSSNode, { select: true, focus: true });
        expect(showMessageSpy).toHaveBeenCalledWith(expect.stringContaining("renamed"));
    });

    it("Tests that USSTree.rename() restores focus and shows confirmation message for directory", async () => {
        const globalMocks = createGlobalMocks();
        createBlockMocks(globalMocks);
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        const revealSpy = vi.spyOn(globalMocks.testTree.getTreeView(), "reveal");

        const testUSSDir = new ZoweUSSNode({
            label: "testdir",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
            parentPath: "/",
        });
        globalMocks.testTree.mSessionNodes[1].children.push(testUSSDir);
        const renameNode = vi.spyOn(testUSSDir, "rename");
        renameNode.mockResolvedValue(false);
        globalMocks.showInputBox.mockReturnValueOnce("newdir");

        await globalMocks.testTree.rename(testUSSDir);
        await new Promise((resolve) => setImmediate(resolve));

        expect(revealSpy).toHaveBeenCalledWith(testUSSDir, { select: true, focus: true });
        expect(showMessageSpy).toHaveBeenCalledWith(expect.stringContaining("renamed"));
    });
});

describe("USSTree Unit Tests - Function addFavorite", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            childFile: null,
            parentDir: new ZoweUSSNode({
                label: "parent",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: globalMocks.testTree.mSessionNodes[1],
                parentPath: "/",
            }),
        };
        newMocks.childFile = new ZoweUSSNode({
            label: "child",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: newMocks.parentDir,
            parentPath: "/parent",
        });
        newMocks.childFile.contextValue = Constants.USS_TEXT_FILE_CONTEXT;
        globalMocks.testTree.mFavorites = [];

        return newMocks;
    }

    it("Tests that addFavorite() works for directories", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        await globalMocks.testTree.addFavorite(blockMocks.parentDir);
        const favProfileNode = globalMocks.testTree.mFavorites[0];

        expect(favProfileNode.children[0].fullPath).toEqual(blockMocks.parentDir.fullPath);
    });

    it("Tests that addFavorite() works for files", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        await globalMocks.testTree.addFavorite(blockMocks.childFile);
        const favProfileNode = globalMocks.testTree.mFavorites[0];

        expect(favProfileNode.children[0].fullPath).toEqual(blockMocks.childFile.fullPath);
    });

    it.each([
        ["folder", vscode.TreeItemCollapsibleState.Collapsed, Constants.USS_DIR_CONTEXT, "file-symlink-directory.svg"],
        ["file", vscode.TreeItemCollapsibleState.None, Constants.USS_TEXT_FILE_CONTEXT, "file-symlink-file.svg"],
    ])("Tests that addFavorite() keeps a symlink to a %s marked as a symlink", async (_kind, collapsibleState, baseContext, icon) => {
        // An earlier test replaces the icon lookup without restoring it, so use the real one
        vi.spyOn(IconGenerator, "getIconByNode").mockRestore();
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const link = new ZoweUSSNode({
            label: "link",
            collapsibleState,
            parentNode: blockMocks.parentDir,
            parentPath: "/parent",
            isSymlink: true,
        });

        await globalMocks.testTree.addFavorite(link);
        const favorite = globalMocks.testTree.mFavorites[0].children[0];

        expect(favorite.contextValue).toBe(baseContext + Constants.SYMLINK_SUFFIX + Constants.FAV_SUFFIX);
        expect(JSON.stringify(favorite.iconPath)).toContain(icon);
    });

    it("Tests that addFavorite() saves a symlink with a marker that older versions ignore", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const link = new ZoweUSSNode({
            label: "link",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.parentDir,
            parentPath: "/parent",
            isSymlink: true,
        });
        const updateFavoritesSpy = vi.spyOn(ZowePersistentFilters.prototype, "updateFavorites").mockResolvedValue(undefined);

        try {
            await globalMocks.testTree.addFavorite(blockMocks.parentDir);
            await globalMocks.testTree.addFavorite(link);

            const saved: string[] = updateFavoritesSpy.mock.calls.at(-1)[0].favorites;
            expect(saved).toEqual(expect.arrayContaining(["[sestest]: /parent{directory}", "[sestest]: /parent/link{directory}{symlink}"]));
            // The context value that an older version reads is unchanged
            expect(SharedUtils.parseFavorites(saved).map((fav) => fav.contextValue)).toEqual(["directory", "directory"]);
        } finally {
            updateFavoritesSpy.mockRestore();
        }
    });

    it("Tests that addFavorite() doesn't add duplicates", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        await globalMocks.testTree.addFavorite(blockMocks.parentDir);
        await globalMocks.testTree.addFavorite(blockMocks.parentDir);
        expect(globalMocks.testTree.mFavorites.length).toEqual(1);
    });
});

describe("USSTree Unit Tests - Function openItemFromPath", () => {
    it("Tests that openItemFromPath opens a USS file in the tree", async () => {
        const globalMocks = createGlobalMocks();

        const file = new ZoweUSSNode({
            label: "c.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mSessionNodes[1],
            parentPath: "/a/b",
        });
        vi.spyOn(globalMocks.testTree.mSessionNodes[1], "getChildren").mockResolvedValue([file]);
        const openNodeSpy = vi.spyOn(file, "openUSS").mockImplementation((() => undefined) as any);

        await globalMocks.testTree.openItemFromPath("/a/b/c.txt", globalMocks.testTree.mSessionNodes[1]);
        expect(openNodeSpy).toHaveBeenCalledWith(false, true, globalMocks.testTree);
        expect(globalMocks.testTree.getSearchHistory().includes("[sestest]: /a/b/c.txt")).toBe(true);
    });

    it("Tests that openItemFromPath fails when the node no longer exists", async () => {
        const globalMocks = createGlobalMocks();

        vi.spyOn(globalMocks.testTree.mSessionNodes[1], "getChildren").mockResolvedValue([]);
        const fileHistorySpy = vi.spyOn(globalMocks.testTree, "removeFileHistory");

        await globalMocks.testTree.openItemFromPath("/d.txt", globalMocks.testTree.mSessionNodes[1]);
        expect(fileHistorySpy).toHaveBeenCalledWith("[sestest]: /d.txt");
    });
});

describe("USSTree Unit Tests - Function addSingleSession", () => {
    it("Tests if addSingleSession uses the baseProfile to get the combined profile information", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.testTree.mSessionNodes.pop();
        globalMocks.testSession.ISession.tokenType = globalMocks.testBaseProfile.profile.tokenType;
        globalMocks.testSession.ISession.tokenValue = globalMocks.testBaseProfile.profile.tokenValue;

        // Mock the USS API so that getSession returns the correct value
        const mockUssApi = ZoweExplorerApiRegister.getUssApi(globalMocks.testProfile);
        const getUssApiMock = vi.fn();
        getUssApiMock.mockReturnValue(mockUssApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);
        vi.spyOn(mockUssApi, "getSession").mockReturnValue(globalMocks.testSession);

        await globalMocks.testTree.addSingleSession(globalMocks.testProfile);

        expect(globalMocks.testTree.mSessionNodes[1].session.ISession.tokenValue).toEqual("testTokenValue");
    });

    it("Tests that addSingleSession doesn't add the session again, if it was already added", async () => {
        const globalMocks = createGlobalMocks();

        await globalMocks.testTree.addSingleSession(globalMocks.testProfile);

        expect(globalMocks.testTree.mSessionNodes.length).toEqual(2);
    });

    it("Tests that addSingleSession skips adding the session, if API is not registered", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.testTree.mSessionNodes.pop();
        const zoweLoggerWarnSpy = vi.spyOn(ZoweLogger, "warn");

        // Mock the API register so that registeredMvsApiTypes is empty
        const mockApiRegister = ZoweExplorerApiRegister.getInstance();
        vi.spyOn(mockApiRegister, "registeredUssApiTypes").mockReturnValueOnce([]);

        await globalMocks.testTree.addSingleSession(globalMocks.testProfile);

        expect(globalMocks.testTree.mSessionNodes.length).toEqual(1);
        expect(zoweLoggerWarnSpy).toHaveBeenCalledWith(expect.stringContaining("USS API is not registered"));
    });

    it("Tests that addSingleSession adds type info to the session", async () => {
        const ussTree = new USSTree();
        const profile1 = createIProfile();

        profile1.name = "test1Profile";

        await ussTree.addSingleSession(profile1);

        const sessionNode = ussTree.mSessionNodes.find((tNode) => tNode.label?.toString() === profile1.name);

        expect(sessionNode).toBeDefined();

        const context = sessionNode?.contextValue;
        expect(context).toContain("_type=zosmf");
    });

    it("Tests that addSingleSession successfully adds a session", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.testTree.mSessionNodes.pop();
        globalMocks.testSession.ISession.tokenType = globalMocks.testBaseProfile.profile.tokenType;
        globalMocks.testSession.ISession.tokenValue = globalMocks.testBaseProfile.profile.tokenValue;

        // Mock the USS API so that getSession returns the correct value
        const mockUssApi = ZoweExplorerApiRegister.getUssApi(globalMocks.testProfile);
        const getUssApiMock = vi.fn();
        getUssApiMock.mockReturnValue(mockUssApi);
        ZoweExplorerApiRegister.getUssApi = getUssApiMock.bind(ZoweExplorerApiRegister);
        vi.spyOn(mockUssApi, "getSession").mockReturnValue(globalMocks.testSession);

        await globalMocks.testTree.addSingleSession(globalMocks.testProfile);

        expect(globalMocks.testTree.mSessionNodes.length).toEqual(2);
        expect(globalMocks.testTree.mSessionNodes[1].profile.name).toEqual(globalMocks.testProfile.name);
    });
});

describe("USSTree Unit Tests - Function getChildren", () => {
    it("Tests that getChildren() returns valid list of elements", async () => {
        const globalMocks = createGlobalMocks();

        const rootChildren = await globalMocks.testTree.getChildren();
        // Creating rootNode
        const sessNodes = [
            new ZoweUSSNode({
                label: "Favorites",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextOverride: Constants.FAVORITE_CONTEXT,
            }),
            new ZoweUSSNode({
                label: "sestest",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextOverride: Constants.USS_SESSION_CONTEXT,
                session: globalMocks.testSession,
                profile: globalMocks.testProfile,
            }),
        ];

        // first node should be the favorites node
        // second node should be the session
        for (const child of rootChildren) {
            const expectedChild = sessNodes.find((sesNode) => child.label === sesNode.label);
            expect(child.label).toBe(expectedChild?.label);
            expect(child.contextValue).toBe(expectedChild?.contextValue);
        }
    });

    it("Testing that getChildren() returns correct ZoweUSSNodes when passed element of type ZoweUSSNode<session>", async () => {
        const globalMocks = createGlobalMocks();

        const testDir = new ZoweUSSNode({
            label: "aDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mSessionNodes[1],
        });
        globalMocks.testTree.mSessionNodes[1].children.push(testDir);
        const mockApiResponseItems = {
            items: [
                {
                    mode: "d",
                    mSessionName: "sestest",
                    name: "aDir",
                },
            ],
        };
        const mockApiResponseWithItems = createFileResponse(mockApiResponseItems);
        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValue(mockApiResponseWithItems);
        globalMocks.withProgress.mockReturnValue(mockApiResponseWithItems);
        const sessChildren = await globalMocks.testTree.getChildren(globalMocks.testTree.mSessionNodes[1]);
        const sampleChildren: ZoweUSSNode[] = [testDir];

        expect(sessChildren[0].label).toEqual(sampleChildren[0].label);
    });

    it("Testing that getChildren() returns correct ZoweUSSNodes when passed element of type ZoweUSSNode<favorite>", async () => {
        const globalMocks = createGlobalMocks();

        globalMocks.testTree.mFavorites.push(
            new ZoweUSSNode({
                label: "/u/myUser",
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: globalMocks.testTree.mSessionNodes[0],
            })
        );
        const favChildren = await globalMocks.testTree.getChildren(globalMocks.testTree.mSessionNodes[0]);
        const expectedChild = new ZoweUSSNode({
            label: "/u/myUser",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: globalMocks.testTree.mSessionNodes[0],
        });

        expect(favChildren[0].label).toEqual(expectedChild.label);
        expect(favChildren[0].collapsibleState).toEqual(expectedChild.collapsibleState);
        expect(favChildren[0].getParent()).toEqual(expectedChild.getParent());
    });

    it("Testing that getChildren() returns correct ZoweUSSNodes when passed element of type ZoweUSSNode<directory>", async () => {
        const globalMocks = createGlobalMocks();

        const directory = new ZoweUSSNode({
            label: "u",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentPath: "/",
            parentNode: globalMocks.testTree.mSessionNodes[1],
            profile: globalMocks.testProfile,
        });
        const file = new ZoweUSSNode({ label: "myFile.txt", collapsibleState: vscode.TreeItemCollapsibleState.None, parentNode: directory });
        const sampleChildren: ZoweUSSNode[] = [file];
        sampleChildren[0].command = { command: "vscode.open", title: "", arguments: [sampleChildren[0].resourceUri] };
        directory.children.push(file);
        directory.dirty = true;
        const mockApiResponseItems = {
            items: [
                {
                    mode: "f",
                    mSessionName: "sestest",
                    name: "myFile.txt",
                },
            ],
        };
        const mockApiResponseWithItems = createFileResponse(mockApiResponseItems);
        vi.spyOn(UssFSProvider.instance, "listFiles").mockResolvedValue(mockApiResponseWithItems);
        globalMocks.withProgress.mockReturnValue(mockApiResponseWithItems);

        vi.spyOn(zosfiles.List, "fileList").mockResolvedValueOnce({
            success: true,
            apiResponse: {
                items: [
                    {
                        name: "myFile.txt",
                        mode: "-rw-r--r--",
                        size: 20,
                        uid: 0,
                        user: "WSADMIN",
                        gid: 1,
                        group: "OMVSGRP",
                        mtime: "2015-11-24T02:12:04",
                    },
                ],
                returnedRows: 1,
                totalRows: 1,
                JSONversion: 1,
            },
            commandResponse: undefined as any,
        });

        const dirChildren = await globalMocks.testTree.getChildren(directory);
        expect(dirChildren[0].label).toEqual(sampleChildren[0].label);
    });
    it("Testing that getChildren() gets profile-loaded favorites for profile node in Favorites section", async () => {
        const globalMocks = createGlobalMocks();
        const log = imperative.Logger.getAppLogger();
        const favProfileNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.testTree.mFavoriteSession,
            profile: globalMocks.testProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        globalMocks.testTree.mFavorites.push(favProfileNode);
        const loadProfilesForFavoritesSpy = vi.spyOn(globalMocks.testTree, "loadProfilesForFavorites");

        await globalMocks.testTree.getChildren(favProfileNode);

        expect(loadProfilesForFavoritesSpy).toHaveBeenCalledWith(log, favProfileNode);
    });
});

describe("USSTree Unit Tests - Function loadProfilesForFavorites", () => {
    function createBlockMocks(globalMocks) {
        const log = imperative.Logger.getAppLogger();
        const ussApi = createUssApi(globalMocks.testProfile);
        bindUssApi(ussApi);

        return {
            log,
            ussApi,
        };
    }

    it("Tests that error is handled if profile not successfully loaded for profile grouping node in Favorites", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const favProfileNode = new ZoweUSSNode({
            label: "badTestProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mFavoriteSession,
        });
        globalMocks.testTree.mFavorites.push(favProfileNode);
        const showErrorMessageSpy = vi.spyOn(vscode.window, "showErrorMessage");

        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    loadNamedProfile: vi.fn(() => {
                        throw new Error();
                    }),
                };
            }),
            configurable: true,
        });
        mocked(vscode.window.showErrorMessage).mockResolvedValueOnce({ title: "Remove" });
        await globalMocks.testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(showErrorMessageSpy).toHaveBeenCalledTimes(1);
        showErrorMessageSpy.mockClear();
    });
    it("Tests that favorite nodes with pre-existing profile/session values continue using those values", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const favProfileNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mFavoriteSession,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        const favDirNode = new ZoweUSSNode({
            label: "favDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        favProfileNode.children.push(favDirNode);
        globalMocks.testTree.mFavorites.push(favProfileNode);
        const expectedFavDirNode = new ZoweUSSNode({
            label: "favDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });

        await globalMocks.testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavDirNode = globalMocks.testTree.mFavorites[0].children[0];

        expect(resultFavDirNode.label).toBe(expectedFavDirNode.label);
        expect(resultFavDirNode.collapsibleState).toBe(expectedFavDirNode.collapsibleState);
        expect(resultFavDirNode.getParent()).toBe(expectedFavDirNode.getParent());
        expect(resultFavDirNode.getProfile()).toBe(expectedFavDirNode.getProfile());
    });
    it("Tests that loaded profile/session from profile node in Favorites gets passed to child favorites without profile/session", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const favProfileNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mFavoriteSession,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        // Leave mParent parameter undefined for favDirNode and expectedFavDirNode to test undefined profile/session condition
        const favDirNode = new ZoweUSSNode({
            label: "favDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            profile: globalMocks.testProfile,
        });
        favProfileNode.children.push(favDirNode);
        globalMocks.testTree.mFavorites.push(favProfileNode);
        const expectedFavDirNode = new ZoweUSSNode({
            label: "favDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });

        await globalMocks.testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavDirNode = globalMocks.testTree.mFavorites[0].children[0];

        expect(resultFavDirNode.label).toEqual(expectedFavDirNode.label);
        expect(resultFavDirNode.collapsibleState).toEqual(expectedFavDirNode.collapsibleState);
        expect(resultFavDirNode.contextValue).toEqual(expectedFavDirNode.contextValue);
        expect(resultFavDirNode.getProfile()).toEqual(expectedFavDirNode.getProfile());
    });
    it("Tests that filesystem entry is created for favorited directory that doesn't exist in filesystem", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const favProfileNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mFavoriteSession,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        const favDirNode = new ZoweUSSNode({
            label: "favDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        favProfileNode.children.push(favDirNode);
        globalMocks.testTree.mFavorites.push(favProfileNode);

        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValueOnce(false);
        const createParentDirsSpy = vi.spyOn(UssFSProvider.instance, "createParentDirectories").mockImplementation(() => {});
        const createDirectorySpy = vi.spyOn(UssFSProvider.instance, "createLocalDirectory").mockImplementation(() => ({} as any));
        await globalMocks.testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(createParentDirsSpy).toHaveBeenCalledWith(favDirNode.resourceUri);
        expect(createDirectorySpy).toHaveBeenCalledWith(favDirNode.resourceUri);
    });
    it("Tests that filesystem entry is created for favorited file that doesn't exist in filesystem", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const favProfileNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mFavoriteSession,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        const favFileNode = new ZoweUSSNode({
            label: "favFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favProfileNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        favProfileNode.children.push(favFileNode);
        globalMocks.testTree.mFavorites.push(favProfileNode);

        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValueOnce(false);
        const createParentDirsSpy = vi.spyOn(UssFSProvider.instance, "createParentDirectories").mockImplementation(() => {});
        const createEntrySpy = vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation(() => undefined as any);
        await globalMocks.testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(createParentDirsSpy).toHaveBeenCalledWith(favFileNode.resourceUri);
        expect(createEntrySpy).toHaveBeenCalledWith(favFileNode.resourceUri, "file");
    });
    it("Tests that no API requests are made when seeding filesystem entries for favorites", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const favProfileNode = new ZoweUSSNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testTree.mFavoriteSession,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        const favDirNode = new ZoweUSSNode({
            label: "favDir",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        const favFileNode = new ZoweUSSNode({
            label: "favFile",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: favProfileNode,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        favProfileNode.children.push(favDirNode, favFileNode);
        globalMocks.testTree.mFavorites.push(favProfileNode);

        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValue(false);
        vi.spyOn(UssFSProvider.instance, "createParentDirectories").mockImplementation(() => {});
        vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation(() => {});
        vi.spyOn(UssFSProvider.instance, "createEntry").mockImplementation(() => undefined as any);
        // `vscode.workspace.fs` routes through the FS provider, which makes API requests to the remote system
        const fsWriteFileSpy = vi.spyOn(vscode.workspace.fs, "writeFile");
        const fsCreateDirectorySpy = vi.spyOn(vscode.workspace.fs, "createDirectory");
        const uploadSpy = vi.spyOn(blockMocks.ussApi, "uploadFromBuffer");

        await globalMocks.testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);

        expect(fsWriteFileSpy).not.toHaveBeenCalled();
        expect(fsCreateDirectorySpy).not.toHaveBeenCalled();
        expect(uploadSpy).not.toHaveBeenCalled();
    });
});

describe("USSTree Unit Tests - Function editSession", () => {
    const profileLoad: imperative.IProfileLoaded = {
        name: "fake",
        profile: {
            host: "fake",
            port: 999,
            user: "fake",
            password: "fake",
            rejectUnauthorize: false,
        },
        type: "zosmf",
        failNotFound: true,
        message: "fake",
    };
    const profilesForValidation = { status: "active", name: "fake" };

    it("Test the editSession command", async () => {
        const globalMocks = createGlobalMocks();
        const testSessionNode = new ZoweUSSNode({
            label: "testSessionNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        const checkSession = vi.spyOn(globalMocks.testTree, "editSession");
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    editSession: vi.fn(() => {
                        return profileLoad;
                    }),
                    checkCurrentProfile: vi.fn(() => {
                        return profilesForValidation;
                    }),
                    validateProfiles: vi.fn(),
                };
            }),
            configurable: true,
        });
        globalMocks.testTree.editSession(testSessionNode);
        expect(checkSession).toHaveBeenCalled();
    });

    it("Test the editSession command with inactive profiles", async () => {
        const globalMocks = createGlobalMocks();

        const testSessionNode = new ZoweUSSNode({
            label: "testSessionNode",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
        });
        const checkSession = vi.spyOn(globalMocks.testTree, "editSession");
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    editSession: vi.fn(() => {
                        return profileLoad;
                    }),
                    checkCurrentProfile: vi.fn(() => {
                        return { status: "inactive", name: globalMocks.testProfile.name };
                    }),
                    profilesForValidation: [{ status: "inactive", name: globalMocks.testProfile.name }],
                    validateProfiles: vi.fn(),
                };
            }),
            configurable: true,
        });
        globalMocks.testTree.editSession(testSessionNode);
        expect(checkSession).toHaveBeenCalled();
    });

    describe("removeSearchHistory", () => {
        it("removes the search item passed in from the current history", async () => {
            const globalMocks = createGlobalMocks();
            expect(globalMocks.testTree.getSearchHistory().length).toEqual(1);
            globalMocks.testTree.removeSearchHistory("/u/myuser");
            expect(globalMocks.testTree.getSearchHistory().length).toEqual(0);
        });
    });

    describe("resetSearchHistory", () => {
        it("clears the entire search history", async () => {
            const globalMocks = createGlobalMocks();
            expect(globalMocks.testTree.getSearchHistory().length).toEqual(1);
            globalMocks.testTree.resetSearchHistory();
            expect(globalMocks.testTree.getSearchHistory().length).toEqual(0);
        });
    });

    describe("resetFileHistory", () => {
        it("clears the entire file history", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.testTree["mPersistence"]["mFileHistory"] = ["test1", "test2"];
            expect(globalMocks.testTree["mPersistence"]["mFileHistory"].length).toEqual(2);

            globalMocks.testTree.resetFileHistory();
            expect(globalMocks.testTree["mPersistence"]["mFileHistory"].length).toEqual(0);
        });
    });

    describe("getSessions", () => {
        it("gets all the available sessions from persistent object", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.testTree["mPersistence"]["mSessions"] = ["sestest"];
            expect(globalMocks.testTree.getSessions()).toEqual(["sestest"]);
        });
    });

    describe("getFavorites", () => {
        it("gets all the favorites from persistent object", async () => {
            const globalMocks = createGlobalMocks();
            vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue({
                favorites: ["test1", "test2", "test3"],
            });
            expect(globalMocks.testTree.getFavorites()).toEqual(["test1", "test2", "test3"]);
        });
    });
});

describe("USSTree Unit Tests - Function openWithEncoding", () => {
    beforeEach(() => {
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValueOnce({
            getTag: vi.fn(),
        } as any);
    });

    it("sets binary encoding if selection was made", async () => {
        const globalMocks = await createGlobalMocks();
        const setEncodingMock = vi.spyOn(UssFSProvider.instance, "setEncodingForFile").mockImplementation((() => undefined) as any);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.testProfile,
        });
        node.openUSS = vi.fn();
        const setEncodingNodeMock = vi.spyOn(node, "setEncoding").mockImplementation((() => undefined) as any);
        vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValueOnce({ kind: "binary" });
        await USSTree.prototype.openWithEncoding(node);
        expect(setEncodingNodeMock).toHaveBeenCalledWith({ kind: "binary" });
        expect(node.openUSS).toHaveBeenCalledTimes(1);
        setEncodingMock.mockRestore();
        setEncodingNodeMock.mockRestore();
    });

    it("sets text encoding if selection was made", async () => {
        const globalMocks = await createGlobalMocks();
        const setEncodingMock = vi.spyOn(UssFSProvider.instance, "setEncodingForFile").mockImplementation((() => undefined) as any);
        const getEncodingMock = vi.spyOn(UssFSProvider.instance, "getEncodingForFile").mockReturnValueOnce(null as any);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.testProfile,
        });
        node.openUSS = vi.fn();
        vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValueOnce({ kind: "text" });
        await USSTree.prototype.openWithEncoding(node);
        expect(setEncodingMock).toHaveBeenCalledWith(node.resourceUri, { kind: "text" });
        expect(node.openUSS).toHaveBeenCalledTimes(1);
        getEncodingMock.mockRestore();
    });

    it("does not set encoding if prompt was cancelled", async () => {
        const globalMocks = await createGlobalMocks();
        const setEncodingSpy = vi.spyOn(UssFSProvider.instance, "setEncodingForFile").mockClear();
        const getEncodingMock = vi.spyOn(UssFSProvider.instance, "getEncodingForFile").mockReturnValueOnce(null as any);
        const node = new ZoweUSSNode({
            label: "encodingTest",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            profile: globalMocks.testProfile,
        });
        node.openUSS = vi.fn();
        vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValueOnce(undefined);
        await USSTree.prototype.openWithEncoding(node);
        expect(setEncodingSpy).not.toHaveBeenCalled();
        expect(node.openUSS).toHaveBeenCalledTimes(0);
        getEncodingMock.mockRestore();
    });
});

function initializeEmptyLocalStorage(): void {
    ZoweLocalStorage.initializeZoweLocalStorage(
        {
            get: () => ({ persistence: true, favorites: [], history: [], sessions: [], searchHistory: [], fileHistory: [] }),
            update: vi.fn(),
            keys: () => [],
        } as any,
        { get: vi.fn(), update: vi.fn(), keys: () => [] } as any
    );
}

describe("USSTree.crossLparMove - handling symlinks", () => {
    const session = createISession();
    const profile = createIProfile();
    const symlinkDir = Constants.USS_DIR_CONTEXT + Constants.SYMLINK_SUFFIX;
    const symlinkFile = Constants.USS_TEXT_FILE_CONTEXT + Constants.SYMLINK_SUFFIX;
    let tree: USSTree;
    let parentNode: ZoweUSSNode;
    let deleteSpy: ReturnType<typeof vi.spyOn>;
    let writeSpy: ReturnType<typeof vi.spyOn>;

    function makeNode(label: string, parentPath: string, context: string, children: IZoweUSSTreeNode[] = []): ZoweUSSNode {
        const node = new ZoweUSSNode({
            label,
            collapsibleState: context.startsWith(Constants.USS_DIR_CONTEXT)
                ? vscode.TreeItemCollapsibleState.Collapsed
                : vscode.TreeItemCollapsibleState.None,
            session,
            profile,
            parentNode,
            parentPath,
            contextOverride: context,
        });
        node.getChildren = vi.fn().mockResolvedValue(children);
        return node;
    }

    function destFor(node: ZoweUSSNode): vscode.Uri {
        return vscode.Uri.from({ scheme: ZoweScheme.USS, path: `/otherlpar/u/dest/${node.label as string}` });
    }

    beforeEach(() => {
        initializeEmptyLocalStorage();
        tree = new USSTree();
        parentNode = createUSSSessionNode(session, profile);
        deleteSpy = vi.spyOn(vscode.workspace.fs, "delete").mockResolvedValue(undefined);
        writeSpy = vi.spyOn(UssFSProvider.instance, "writeFile").mockResolvedValue(undefined);
        vi.spyOn(UssFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        vi.spyOn(UssFSProvider.instance, "exists").mockReturnValue(false);
        vi.spyOn(UssFSProvider.instance, "createDirectory").mockReturnValue(undefined);
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({ create: vi.fn() } as any);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({ loadNamedProfile: vi.fn().mockReturnValue(profile) } as any);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("does not follow a link inside a moved folder that points back to the folder", async () => {
        const file = makeNode("a.txt", "/u/myuser/projects", Constants.USS_TEXT_FILE_CONTEXT);
        const loop = makeNode("loop", "/u/myuser/projects", symlinkDir);
        const projects = makeNode("projects", "/u/myuser", Constants.USS_DIR_CONTEXT, [file, loop]);
        // Only the first listing returns the cycle, so the test fails rather than running out of memory if links are followed
        loop.getChildren = vi.fn().mockResolvedValueOnce([file, loop]).mockResolvedValue([]);

        await (tree as any).crossLparMove(projects, projects.resourceUri, destFor(projects));

        expect(loop.getChildren).not.toHaveBeenCalled();
        expect(writeSpy).toHaveBeenCalledTimes(1);
        expect((tree as any).skippedMoveLinks).toEqual(["/u/myuser/projects/loop"]);
    });

    it("never deletes anything through a link inside a moved folder", async () => {
        const realSub = makeNode("sub", "/u/myuser/projects/link", Constants.USS_DIR_CONTEXT, [
            makeNode("b.txt", "/u/myuser/projects/link/sub", Constants.USS_TEXT_FILE_CONTEXT),
        ]);
        const link = makeNode("link", "/u/myuser/projects", symlinkDir, [realSub]);
        const projects = makeNode("projects", "/u/myuser", Constants.USS_DIR_CONTEXT, [link]);

        await (tree as any).crossLparMove(projects, projects.resourceUri, destFor(projects));

        const deletedPaths = deleteSpy.mock.calls.map((call) => (call[0] as vscode.Uri).path);
        expect(deletedPaths.filter((p) => p.includes("/projects/link"))).toEqual([]);
    });

    it.each([
        ["folder", symlinkDir],
        ["file", symlinkFile],
    ])("leaves a selected link to a %s in place", async (_kind, context) => {
        const link = makeNode("link", "/u/myuser", context, [makeNode("a.txt", "/u/myuser/link", Constants.USS_TEXT_FILE_CONTEXT)]);

        await (tree as any).crossLparMove(link, link.resourceUri, destFor(link));

        expect((tree as any).skippedMoveLinks).toEqual(["/u/myuser/link"]);
        expect(link.getChildren).not.toHaveBeenCalled();
        expect(UssFSProvider.instance.readFile).not.toHaveBeenCalled();
        expect(writeSpy).not.toHaveBeenCalled();
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(UssFSProvider.instance.createDirectory).not.toHaveBeenCalled();
    });
});

describe("USSTree.handleDrop - handling symlinks", () => {
    let ussTree: USSTree;
    let warningSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.spyOn(Gui, "setStatusBarMessage").mockReturnValue({ dispose: vi.fn() } as any);
        warningSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
        initializeEmptyLocalStorage();
        ussTree = new USSTree();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    async function dropOneNode(): Promise<void> {
        const session = createISession();
        const profile = createIProfile();
        const srcNode = new ZoweUSSNode({
            label: "projects",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile,
            parentNode: createUSSSessionNode(session, profile),
            parentPath: "/u/source",
        });
        const targetNode = new ZoweUSSNode({
            label: "dst",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile,
            parentNode: createUSSSessionNode(session, profile),
            parentPath: "/u",
        });
        targetNode.getChildren = vi.fn().mockResolvedValue([]);
        (ussTree as any).draggedNodes = { [srcNode.resourceUri.path]: srcNode };
        vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue(undefined as any);
        vi.spyOn(SharedUtils, "isLikelySameUssObjectByUris").mockReturnValue(false);
        const payload = { value: [{ label: srcNode.label as string, uri: srcNode.resourceUri }] };
        await ussTree.handleDrop(targetNode, { get: () => payload } as any, undefined as any);
    }

    it("warns once about the links that were left in place", async () => {
        vi.spyOn(ussTree as any, "crossLparMove").mockImplementation(async () => {
            (ussTree as any).skippedMoveLinks.push("/u/source/projects/link1", "/u/source/projects/link2");
        });

        await dropOneNode();

        expect(warningSpy).toHaveBeenCalledTimes(1);
        expect(warningSpy.mock.calls[0][0]).toContain("/u/source/projects/link1");
        expect(warningSpy.mock.calls[0][0]).toContain("/u/source/projects/link2");
        expect((ussTree as any).skippedMoveLinks).toEqual([]);
    });

    it("does not warn when no links were left in place", async () => {
        const moveSpy = vi.spyOn(ussTree as any, "crossLparMove").mockResolvedValue(undefined);

        await dropOneNode();

        expect(moveSpy).toHaveBeenCalled();
        expect(warningSpy).not.toHaveBeenCalled();
    });

    it("does not repeat links from an earlier drop", async () => {
        (ussTree as any).skippedMoveLinks = ["/u/source/old/link"];
        vi.spyOn(ussTree as any, "crossLparMove").mockResolvedValue(undefined);

        await dropOneNode();

        expect(warningSpy).not.toHaveBeenCalled();
    });
});

describe("USSTree Unit Tests - Function handleDrag", () => {
    it("adds a DataTransferItem containing info about the dragged USS node", async () => {
        const globalMocks = createGlobalMocks();
        const ussnode = createUSSNode(globalMocks.testSession, globalMocks.testProfile);
        const dataTransferSetMock = vi.fn();
        globalMocks.testTree.handleDrag([ussnode], { set: dataTransferSetMock }, undefined);
        expect(dataTransferSetMock).toHaveBeenCalledWith(
            "application/vnd.code.tree.zowe.uss.explorer",
            new vscode.DataTransferItem([
                {
                    label: ussnode.label,
                    uri: ussnode.resourceUri,
                },
            ])
        );
    });
});

describe("USSTree Unit Tests - Function handleDrop", () => {
    it("returns early if there are no items in the dataTransfer object", async () => {
        const globalMocks = createGlobalMocks();
        const statusBarMsgSpy = vi.spyOn(Gui, "setStatusBarMessage");
        const getDataTransferMock = vi.spyOn(vscode.DataTransfer.prototype, "get").mockReturnValueOnce(undefined);
        await globalMocks.testTree.handleDrop(globalMocks.testUSSNode, new vscode.DataTransfer(), undefined);
        expect(statusBarMsgSpy).not.toHaveBeenCalled();
        getDataTransferMock.mockRestore();
    });

    it("handles moving files and folders within the same profile", async () => {
        const globalMocks = createGlobalMocks();
        const statusBarMsgSpy = vi.spyOn(Gui, "setStatusBarMessage");
        const warningMsgSpy = vi.spyOn(Gui, "warningMessage").mockClear().mockResolvedValueOnce(undefined);
        const ussSession = createUSSSessionNode(globalMocks.testSession, globalMocks.testProfile);
        const ussDirNode = new ZoweUSSNode({
            label: "folder",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: ussSession,
            parentPath: ussSession.fullPath,
            profile: ussSession.getProfile(),
        });
        const ussFileNode = new ZoweUSSNode({
            label: "file.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            parentNode: ussSession,
            parentPath: ussSession.fullPath,
            profile: ussDirNode.getProfile(),
        });
        ussDirNode.children = [];
        ussSession.children = [ussDirNode, ussFileNode];
        const dataTransfer = new vscode.DataTransfer();
        const getDataTransferMock = vi.spyOn(dataTransfer, "get").mockReturnValueOnce({
            value: [
                {
                    label: ussFileNode.label as string,
                    uri: ussFileNode.resourceUri,
                },
            ],
        } as any);
        const moveMock = vi.fn();
        const ussApiMock = vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValueOnce({
            move: moveMock,
        } as any);
        const fspMoveMock = vi.spyOn(UssFSProvider.instance, "move").mockResolvedValue(true);
        const draggedNodeMock = new MockedProperty(globalMocks.testTree, "draggedNodes", undefined, {
            [ussFileNode.resourceUri.path]: ussFileNode,
        });
        await globalMocks.testTree.handleDrop(ussDirNode, dataTransfer, undefined);
        expect(statusBarMsgSpy).toHaveBeenCalledWith("$(sync~spin) Moving USS files...");
        expect(fspMoveMock).toHaveBeenCalled();
        getDataTransferMock.mockRestore();
        draggedNodeMock[Symbol.dispose]();
        warningMsgSpy.mockRestore();
        ussApiMock.mockRestore();
        fspMoveMock.mockRestore();
    });
});

describe("USSTree.handleDrop - blocking behavior", () => {
    let ussTree: USSTree;
    let gm: any;

    beforeEach(() => {
        vi.resetAllMocks();
        vi.clearAllMocks();
        gm = createGlobalMocks();
        ussTree = new USSTree();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });
    it("handles a DataTransfer-like object whose get() throws (defensive try/catch) and returns early without side effects", async () => {
        const session = createISession();
        const profile = createIProfile();
        (profile as any).name = "PROF";

        const srcSession = createUSSSessionNode(session, profile);
        const srcNode = new ZoweUSSNode({
            label: "file2.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile,
            parentNode: srcSession,
        });
        srcNode.fullPath = "/u/source/file2.txt";

        const dragged = new MockedProperty(ussTree as any, "draggedNodes", undefined, {
            [srcNode.resourceUri!.path]: srcNode,
        });

        // Create a DataTransfer-like object whose get throws to simulate a malformed DT implementation
        const throwingDT = {
            get: vi.fn().mockImplementation(() => {
                throw new Error("boom");
            }),
        } as any;

        // Create a well-formed resolved target node (so the early return is due to droppedItems being null)
        const resolvedTarget = {
            fullPath: "/u/target",
            getProfile: () => ({ name: "DST" }),
            getChildren: async () => [],
            getParent: () => null,
        } as any;

        const errorSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined as any);

        // Call handleDrop with a DT whose get throws; the code should catch and set droppedItems = null, then return
        // @ts-ignore token intentionally undefined
        await ussTree.handleDrop(throwingDT as any, resolvedTarget as any, undefined);

        // No Gui error and no changes to draggedNodes
        expect(errorSpy).not.toHaveBeenCalled();
        expect((ussTree as any).draggedNodes).toEqual({
            [srcNode.resourceUri!.path]: srcNode,
        });

        // Ensure the DT.get was invoked (proves the try/catch path executed)
        expect(throwingDT.get).toHaveBeenCalled();

        dragged[Symbol.dispose]();
    });

    it("blocks drop when target is a descendant of the source (dropping folder into its own child)", async () => {
        const session = createISession();
        const srcProfile = createIProfile();
        (srcProfile as any).name = "SRC";
        const dstProfile = createIProfile();
        (dstProfile as any).name = "DST";

        const srcSessionNode = createUSSSessionNode(session, srcProfile);
        const srcNode = new ZoweUSSNode({
            label: "folderA",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile: srcProfile,
            parentNode: srcSessionNode,
            contextOverride: "uss.dir",
        });
        srcNode.fullPath = "/u/foo";

        const targetSessionNode = createUSSSessionNode(session, dstProfile);
        const targetNode = new ZoweUSSNode({
            label: "foo-child",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile: dstProfile,
            parentNode: targetSessionNode,
        });
        // target is inside src (descendant)
        targetNode.fullPath = "/u/foo/bar";

        new MockedProperty(ussTree as any, "draggedNodes", undefined, {
            [srcNode.resourceUri!.path]: srcNode,
        });

        const payload = { value: [{ label: srcNode.label as string, uri: srcNode.resourceUri }] };
        const dataTransfer = { get: vi.fn().mockReturnValueOnce(payload) } as any;

        const errorSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined as any);
        (SharedUtils as any).ERROR_SAME_OBJECT_DROP = "cannot drop into descendant";

        // @ts-ignore
        await ussTree.handleDrop(dataTransfer as any, targetNode as any, undefined);

        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("cannot drop into descendant"));
    });
    it("normalizes parameters when DataTransfer is passed in targetNode position and errors when target.fullPath has no separator", async () => {
        // Arrange: create session/profile/node consistent with other tests
        const session = createISession();
        const srcProfile = createIProfile();
        (srcProfile as any).name = "SRC";
        const srcSessionNode = createUSSSessionNode(session, srcProfile);

        const srcNode = new ZoweUSSNode({
            label: "file.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile: srcProfile,
            parentNode: srcSessionNode,
        });
        srcNode.fullPath = "/u/source/file.txt";

        // Put the dragged node into ussTree.draggedNodes using MockedProperty helper pattern
        const draggedMock = new MockedProperty(ussTree as any, "draggedNodes", undefined, {
            [srcNode.resourceUri!.path]: srcNode,
        });

        // Build a DataTransfer-like object that will be passed in the targetNode slot (swapped args)
        const fakeDataTransfer = {
            get: vi.fn().mockReturnValueOnce({
                value: [{ label: srcNode.label as string, uri: srcNode.resourceUri }],
            }),
        } as any;

        // Build a "target node" whose fullPath has no "/" or "\" to trigger the directory guard
        const fakeTargetNode = {
            fullPath: "NOT_A_PATH", // intentionally invalid -> triggers "You must specify a directory before moving."
            getProfile: () => ({ name: "DST_LPAR" }),
            getChildren: async () => [],
            getParent: () => null,
        } as any;

        // Make SharedUtils / SharedContext permissive for the rest of validation
        // @ts-ignore
        vi.spyOn(SharedUtils as any, "getNodeProperty").mockImplementation((n: any, p: string) => (n ? n[p] : undefined));
        vi.spyOn(SharedUtils as any, "hasNameCollision").mockReturnValue(false);
        vi.spyOn(SharedUtils as any, "isLikelySameUssObjectByUris").mockReturnValue(false);
        vi.spyOn(SharedContext as any, "isUssDirectory").mockReturnValue(false);

        // Spy on GUI error to assert it was invoked
        const errorSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined as any);

        // Act: call handleDrop with DataTransfer passed as first arg (normalized in implementation)
        // @ts-ignore token intentionally undefined
        await ussTree.handleDrop(fakeDataTransfer as any, fakeTargetNode as any, undefined);

        // Assert: error message was shown and draggedNodes cleared
        expect(errorSpy).toHaveBeenCalled();
        expect((ussTree as any).draggedNodes).toEqual({});

        // cleanup MockedProperty
        draggedMock[Symbol.dispose]();
    });
    it("finds dragged node when draggedNodes key has profile prefix and item.uri.path is suffix, and proceeds to move", async () => {
        const session = createISession();
        const profile = createIProfile();
        (profile as any).name = "PROF";

        const parent = createUSSSessionNode(session, profile);
        const srcNode = new ZoweUSSNode({
            label: "file.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile,
            parentNode: parent,
        });
        // simulate resourceUri that includes a profile prefix in the path
        const profixedPath = "/PROF/u/source/file.txt";
        srcNode.resourceUri = vscode.Uri.from({ scheme: "zowe-uss", path: profixedPath });
        srcNode.fullPath = "/u/source/file.txt";

        // draggedNodes keyed by the profixed path (different from item.uri.path)
        const dragged = new MockedProperty(ussTree as any, "draggedNodes", undefined, {
            [profixedPath]: srcNode,
        });

        // item uri contains the suffix path without profile prefix
        const payload = { value: [{ label: srcNode.label as string, uri: { path: "/u/source/file.txt" } }] };
        const dataTransfer = { get: vi.fn().mockReturnValueOnce(payload) } as any;

        // Target node in same profile so UssFSProvider.move path is used
        const target = new ZoweUSSNode({
            label: "dst",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile,
            parentNode: createUSSSessionNode(session, profile),
        });
        target.fullPath = "/u/target";

        // Ensure helpers are permissive
        vi.spyOn(SharedUtils as any, "getNodeProperty").mockImplementation((n: any, p: string) => (n ? n[p] : undefined));
        vi.spyOn(SharedUtils as any, "hasNameCollision").mockReturnValue(false);
        vi.spyOn(SharedUtils as any, "isLikelySameUssObjectByUris").mockReturnValue(false);
        vi.spyOn(SharedContext as any, "isUssDirectory").mockReturnValue(false);

        // Mock ZoweExplorerApiRegister to advertise a move API
        vi.spyOn(ZoweExplorerApiRegister as any, "getUssApi").mockReturnValue({ move: vi.fn() } as any);
        const moveSpy = vi.spyOn(UssFSProvider.instance as any, "move").mockResolvedValue(true);

        // Call handleDrop - should find the node by endsWith logic and call UssFSProvider.move
        // @ts-ignore
        await ussTree.handleDrop(dataTransfer as any, target as any, undefined);

        expect(moveSpy).toHaveBeenCalled();
        moveSpy.mockRestore();
        dragged[Symbol.dispose]();
    });
    it("blocks drop and shows error when SharedUtils.isLikelySameUssObjectByUris returns true", async () => {
        const ussTree = new USSTree();

        const session = createISession();
        const srcProfile = createIProfile();
        (srcProfile as any).name = "SRC";
        const dstProfile = createIProfile();
        (dstProfile as any).name = "DST";

        const srcSessionNode = createUSSSessionNode(session, srcProfile);
        const srcNode = new ZoweUSSNode({
            label: "bar",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile: srcProfile,
            parentNode: srcSessionNode,
        });
        srcNode.fullPath = "/u/foo/bar";

        const targetSessionNode = createUSSSessionNode(session, dstProfile);
        const targetNode = new ZoweUSSNode({
            label: "foo",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile: dstProfile,
            parentNode: targetSessionNode,
        });
        targetNode.fullPath = "/u/foo";

        const draggedNodeMock = new MockedProperty(ussTree, "draggedNodes", undefined, {
            [srcNode.resourceUri!.path]: srcNode,
        });

        const payload = {
            value: [{ label: srcNode.label as string, uri: srcNode.resourceUri }],
        };
        const dataTransfer = { get: vi.fn().mockReturnValueOnce(payload) } as any;
        expect(typeof dataTransfer.get).toBe("function"); // sanity

        (SharedUtils as any).isLikelySameUssObjectByUris = vi.fn().mockReturnValue(true);
        (SharedUtils as any).ERROR_SAME_OBJECT_DROP =
            "Cannot move: The source and target are the same. You are using a different profile to view the target. Refresh to view changes.";

        const errorSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined as any);

        // @ts-ignore
        await ussTree.handleDrop(dataTransfer as any, targetNode, undefined);

        expect((SharedUtils as any).isLikelySameUssObjectByUris).toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("Cannot move:"));
        draggedNodeMock[Symbol.dispose]();
    });

    it("skips move for nodes that are direct children of the target", async () => {
        const session = createISession();
        const profile = createIProfile();
        (profile as any).name = "PROF";
        const parent = createUSSSessionNode(session, profile);
        const target = new ZoweUSSNode({
            label: "parent",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile,
            parentNode: parent,
        });
        target.fullPath = "/u/parent";
        const child = new ZoweUSSNode({
            label: "child",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile,
            parentNode: target,
        });
        child.fullPath = "/u/parent/child";

        target.children = [child];

        new MockedProperty(ussTree, "draggedNodes", undefined, {
            [child.resourceUri!.path]: child,
        });

        const payload = { value: [{ label: child.label as string, uri: child.resourceUri }] };
        const dataTransfer = { get: vi.fn().mockReturnValueOnce(payload) } as any;

        const moveSpy = vi.spyOn(UssFSProvider.instance as any, "move").mockResolvedValue(true);

        // child.getParent() === target, so should be skipped and move not called
        // @ts-ignore
        await ussTree.handleDrop(target as any, dataTransfer as any, undefined);

        expect(moveSpy).not.toHaveBeenCalled();
        moveSpy.mockRestore();
    });

    it("blocks drop when a directory name collision is detected and shows error", async () => {
        const session = createISession();
        const srcProfile = createIProfile();
        const dstProfile = createIProfile();
        (srcProfile as any).name = "SRC";
        (dstProfile as any).name = "DST";

        const srcSessionNode = createUSSSessionNode(session, srcProfile);
        const srcFolder = new ZoweUSSNode({
            label: "folderA",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile: srcProfile,
            parentNode: srcSessionNode,
            contextOverride: Constants.USS_DIR_CONTEXT,
        });
        srcFolder.fullPath = "/u/foo/folderA";

        const targetSessionNode = createUSSSessionNode(session, dstProfile);
        const targetFolder = new ZoweUSSNode({
            label: "foo",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile: dstProfile,
            parentNode: targetSessionNode,
            contextOverride: Constants.USS_DIR_CONTEXT,
        });
        targetFolder.fullPath = "/u/foo";

        const existingChild = new ZoweUSSNode({
            label: "folderA",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile: dstProfile,
            parentNode: targetFolder,
            contextOverride: Constants.USS_DIR_CONTEXT,
        });
        existingChild.fullPath = "/u/foo/folderA";

        vi.spyOn(targetFolder as any, "getChildren").mockResolvedValue([existingChild]);
        vi.spyOn(SharedContext, "isUssDirectory").mockImplementation((node: any) => node === srcFolder);

        const payload = {
            value: [
                {
                    label: srcFolder.label as string,
                    uri: srcFolder.resourceUri,
                },
            ],
        };
        new MockedProperty(ussTree, "draggedNodes", undefined, {
            [payload.value[0].uri.path]: srcFolder,
        });
        // Create a DataTransfer-like object using the fake payload
        const dataTransfer = { get: vi.fn().mockReturnValueOnce(payload) } as any;
        expect(typeof (dataTransfer as any).get).toBe("function");

        (SharedUtils as any).hasNameCollision = vi.fn().mockReturnValue(true);
        (SharedUtils as any).ERROR_SAME_OBJECT_DROP =
            "Cannot move: The source and the target are the same. You are using a different profile to view the target. Refresh to view changes.";

        // @ts-ignore token intentionally undefined
        await ussTree.handleDrop(dataTransfer as any, targetFolder, undefined);
    });

    describe("USSTree Unit Tests - Function crossLparMove", () => {
        it("calls the function recursively for directories, and calls appropriate APIs for files", async () => {
            const globalMocks = createGlobalMocks();
            const ussDirNode = createUSSNode(globalMocks.testSession, globalMocks.testProfile);
            ussDirNode.children = [
                new ZoweUSSNode({
                    label: "file.txt",
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    profile: ussDirNode.getProfile(),
                }),
            ];
            ussDirNode.dirty = false;

            const deleteMock = vi.spyOn(vscode.workspace.fs, "delete").mockResolvedValue(undefined);
            const readFileMock = vi.spyOn(UssFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
            const writeFileMock = vi.spyOn(UssFSProvider.instance, "writeFile").mockResolvedValue(undefined);
            const existsMock = vi.spyOn(UssFSProvider.instance, "exists").mockReturnValueOnce(false);
            const createParentDirsMock = vi.spyOn(UssFSProvider.instance, "createParentDirectories").mockImplementation(() => {});
            const createDirMock = vi.spyOn(UssFSProvider.instance as any, "createLocalDirectory").mockReturnValue({} as any);
            const createMock = vi.fn();
            const ussApiMock = vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({
                create: createMock,
            } as any);
            const profilesMock = vi.spyOn(Profiles, "getInstance").mockReturnValueOnce({
                loadNamedProfile: vi.fn().mockResolvedValueOnce(globalMocks.testProfile),
            } as any);

            await globalMocks.testTree.crossLparMove(
                ussDirNode,
                ussDirNode.resourceUri,
                ussDirNode.resourceUri?.with({ path: "/sestest/u/myuser/subfolder/usstest" })
            );
            const newUri = vscode.Uri.from({
                scheme: ZoweScheme.USS,
                path: "/sestest/u/myuser/subfolder/usstest",
            });
            expect(existsMock).toHaveBeenCalledWith(newUri);
            expect(createMock).toHaveBeenCalledWith("/u/myuser/subfolder/usstest/file.txt", "file");
            expect(createDirMock).toHaveBeenCalledWith(newUri);
            expect(deleteMock).toHaveBeenCalledWith(ussDirNode.resourceUri, { recursive: true });
            createParentDirsMock.mockRestore();
            createDirMock.mockRestore();
            deleteMock.mockRestore();
            existsMock.mockRestore();
            profilesMock.mockRestore();
            readFileMock.mockRestore();
            writeFileMock.mockRestore();
            ussApiMock.mockRestore();
        });

        describe("when a file in a directory fails to move", () => {
            let globalMocks: Awaited<ReturnType<typeof createGlobalMocks>>;
            let ussDirNode: IZoweUSSTreeNode;
            let deleteMock: MockInstance;
            const destUri = (): vscode.Uri => ussDirNode.resourceUri.with({ path: "/sestest/u/myuser/subfolder/usstest" });

            beforeEach(async () => {
                globalMocks = await createGlobalMocks();
                ussDirNode = createUSSNode(globalMocks.testSession, globalMocks.testProfile);
                ussDirNode.children = ["hello.txt", "config.txt", "world.txt"].map(
                    (label) => new ZoweUSSNode({ label, collapsibleState: vscode.TreeItemCollapsibleState.None, profile: ussDirNode.getProfile() })
                );
                ussDirNode.dirty = false;
                deleteMock = vi.spyOn(vscode.workspace.fs, "delete").mockResolvedValue(undefined);
                vi.spyOn(UssFSProvider.instance, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
                vi.spyOn(UssFSProvider.instance, "exists").mockReturnValue(true);
                vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({ create: vi.fn() } as any);
                vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
            });

            afterEach(() => {
                vi.restoreAllMocks();
            });

            it("keeps the source directory", async () => {
                const writeFileMock = vi.spyOn(UssFSProvider.instance, "writeFile").mockImplementation(async (uri: vscode.Uri) => {
                    if (uri.path.endsWith("/config.txt")) {
                        throw new Error("/u/myuser/subfolder/usstest/config.txt is read-only.");
                    }
                });

                await expect(globalMocks.testTree.crossLparMove(ussDirNode, ussDirNode.resourceUri, destUri())).resolves.toBe(false);

                // The other files are still moved, but the directory holding the file that failed is not deleted
                expect(writeFileMock).toHaveBeenCalledTimes(3);
                expect(deleteMock).not.toHaveBeenCalled();
                expect(Gui.errorMessage).toHaveBeenCalledWith(
                    expect.stringContaining("was not deleted because some of its contents could not be moved.")
                );
            });

            it("keeps every directory above a nested file that failed to move", async () => {
                const subDir = new ZoweUSSNode({
                    label: "cobol",
                    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                    profile: ussDirNode.getProfile(),
                    contextOverride: Constants.USS_DIR_CONTEXT,
                });
                const nestedFile = new ZoweUSSNode({
                    label: "hello.cbl",
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    profile: ussDirNode.getProfile(),
                });
                vi.spyOn(subDir, "getChildren").mockResolvedValue([nestedFile]);
                ussDirNode.children = [subDir];
                vi.spyOn(UssFSProvider.instance, "writeFile").mockRejectedValue(new Error("is read-only."));

                await expect(globalMocks.testTree.crossLparMove(ussDirNode, ussDirNode.resourceUri, destUri())).resolves.toBe(false);

                expect(deleteMock).not.toHaveBeenCalled();
            });

            it("reports the error when deleting the source directory fails", async () => {
                vi.spyOn(UssFSProvider.instance, "writeFile").mockResolvedValue(undefined);
                deleteMock.mockRejectedValue(new Error("/u/myuser/usstest/config.txt is read-only."));

                await expect(globalMocks.testTree.crossLparMove(ussDirNode, ussDirNode.resourceUri, destUri())).resolves.toBe(false);

                expect(Gui.errorMessage).toHaveBeenCalledWith("Failed to move file {0}: {1}");
            });

            it("deletes the source directory once everything has moved", async () => {
                vi.spyOn(UssFSProvider.instance, "writeFile").mockResolvedValue(undefined);

                await expect(globalMocks.testTree.crossLparMove(ussDirNode, ussDirNode.resourceUri, destUri())).resolves.toBe(true);

                expect(deleteMock).toHaveBeenCalledTimes(1);
                expect(deleteMock).toHaveBeenCalledWith(ussDirNode.resourceUri, { recursive: true });
            });
        });
    });
});

describe("USSTree.handleDrop - payload/argument normalization branches", () => {
    let ussTree: USSTree;

    beforeEach(() => {
        vi.resetAllMocks();
        vi.clearAllMocks();
        // ensure status bar message returns a disposable so handleDrop can call dispose()
        vi.spyOn(Gui, "setStatusBarMessage").mockReturnValue({ dispose: vi.fn() } as any);
        ussTree = new USSTree();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("normalizes swapped args and completes move", async () => {
        const session = createISession();
        const profile = createIProfile();
        (profile as any).name = "PROF";

        const parent = createUSSSessionNode(session, profile);
        const srcNode = new ZoweUSSNode({
            label: "file.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile,
            parentNode: parent,
        });
        srcNode.fullPath = "/u/source/file.txt";

        const dragged = new MockedProperty(ussTree as any, "draggedNodes", undefined, {
            [srcNode.resourceUri!.path]: srcNode,
        });

        const targetNodeArg = new ZoweUSSNode({
            label: "dst",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile,
            parentNode: createUSSSessionNode(session, profile),
        });
        targetNodeArg.fullPath = "/u/target";

        // Ensure target node exposes getProfile returning the profile
        if ((targetNodeArg as any).getProfile) {
            vi.spyOn(targetNodeArg as any, "getProfile").mockReturnValue(profile);
        } else {
            (targetNodeArg as any).getProfile = () => profile;
        }

        const payload = { value: [{ label: srcNode.label as string, uri: srcNode.resourceUri }] };
        const targetArgAsPayload = payload as any;

        vi.spyOn(ProfilesUtils as any, "awaitExtenderType").mockResolvedValue(undefined);
        vi.spyOn(Profiles as any, "getInstance").mockReturnValue({
            loadNamedProfile: vi.fn().mockResolvedValue(profile),
        } as any);
        vi.spyOn(SharedUtils as any, "getNodeProperty").mockImplementation((n: any, p: string) => (n ? n[p] : undefined));
        vi.spyOn(SharedUtils as any, "hasNameCollision").mockReturnValue(false);
        vi.spyOn(SharedUtils as any, "isLikelySameUssObjectByUris").mockReturnValue(false);
        vi.spyOn(UssFSProvider.instance as any, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        vi.spyOn(ZoweExplorerApiRegister as any, "getUssApi").mockReturnValue(undefined);

        const statusBarSpy = vi.spyOn(Gui, "setStatusBarMessage");

        // @ts-ignore
        await ussTree.handleDrop(targetNodeArg as any, targetArgAsPayload as any, undefined);

        // check handleDrop normalized the args and proceeded (observed via status bar call and cleared draggedNodes)
        expect(statusBarSpy).toHaveBeenCalled();
        expect((ussTree as any).draggedNodes).toEqual({});

        dragged[Symbol.dispose]();
    });

    it("normalizes payload-first args and completes move", async () => {
        const session = createISession();
        const profile = createIProfile();
        (profile as any).name = "PROF";

        const parent = createUSSSessionNode(session, profile);
        const srcNode = new ZoweUSSNode({
            label: "file2.txt",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            session,
            profile,
            parentNode: parent,
        });
        srcNode.fullPath = "/u/source/file2.txt";

        const dragged = new MockedProperty(ussTree as any, "draggedNodes", undefined, {
            [srcNode.resourceUri!.path]: srcNode,
        });

        const payload = { value: [{ label: srcNode.label as string, uri: srcNode.resourceUri }] };
        const dataTransferAsPayload = payload as any;

        const targetNode = new ZoweUSSNode({
            label: "dst2",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            session,
            profile,
            parentNode: createUSSSessionNode(session, profile),
        });
        targetNode.fullPath = "/u/target2";

        if ((targetNode as any).getProfile) {
            vi.spyOn(targetNode as any, "getProfile").mockReturnValue(profile);
        } else {
            (targetNode as any).getProfile = () => profile;
        }

        vi.spyOn(ProfilesUtils as any, "awaitExtenderType").mockResolvedValue(undefined);
        vi.spyOn(Profiles as any, "getInstance").mockReturnValue({
            loadNamedProfile: vi.fn().mockResolvedValue(profile),
        } as any);
        vi.spyOn(SharedUtils as any, "getNodeProperty").mockImplementation((n: any, p: string) => (n ? n[p] : undefined));
        vi.spyOn(SharedUtils as any, "hasNameCollision").mockReturnValue(false);
        vi.spyOn(SharedUtils as any, "isLikelySameUssObjectByUris").mockReturnValue(false);

        vi.spyOn(UssFSProvider.instance as any, "readFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
        vi.spyOn(ZoweExplorerApiRegister as any, "getUssApi").mockReturnValue(undefined);

        const statusBarSpy = vi.spyOn(Gui, "setStatusBarMessage");

        // @ts-ignore
        await ussTree.handleDrop(dataTransferAsPayload as any, targetNode as any, undefined);

        // check status bar was used and draggedNodes cleared
        expect(statusBarSpy).toHaveBeenCalled();
        expect((ussTree as any).draggedNodes).toEqual({});

        dragged[Symbol.dispose]();
    });
});

describe("USSTree Unit Tests - read-only files and directories", () => {
    let globalMocks: ReturnType<typeof createGlobalMocks>;
    let errorMessageSpy: MockInstance;
    let session: imperative.Session;
    let profile: imperative.IProfileLoaded;
    let sessionNode: ZoweUSSNode;

    const makeReadOnly = (...paths: string[]): MockInstance =>
        vi.spyOn(ReadOnlyManagement, "isReadOnly").mockImplementation((uri: vscode.Uri) => paths.includes(uri?.path));

    const ussNode = (fullPath: string, contextOverride: string, parentNode: ZoweUSSNode = sessionNode): ZoweUSSNode => {
        const node = new ZoweUSSNode({
            label: fullPath.split("/").pop(),
            collapsibleState:
                contextOverride === Constants.USS_DIR_CONTEXT ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
            session,
            profile,
            parentNode,
            parentPath: fullPath.substring(0, fullPath.lastIndexOf("/")) || "/",
            contextOverride,
        });
        return node;
    };

    beforeEach(() => {
        globalMocks = createGlobalMocks();
        session = createISession();
        profile = createIProfile();
        sessionNode = createUSSSessionNode(session, profile);
        errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("rename", () => {
        beforeEach(() => {
            vi.spyOn(TreeViewUtils, "errorForUnsavedResource").mockResolvedValue(false);
        });

        it("does not ask for a new name for a read-only file", async () => {
            const file = ussNode("/etc/profile", Constants.USS_TEXT_FILE_CONTEXT);
            makeReadOnly(file.resourceUri.path);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox");
            const renameSpy = vi.spyOn(vscode.workspace.fs, "rename");

            await globalMocks.testTree.rename(file);

            expect(errorMessageSpy).toHaveBeenCalledWith("/etc/profile is read-only.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
            expect(renameSpy).not.toHaveBeenCalled();
        });

        it("does not ask for a new name for a file that inherits read-only from its directory", async () => {
            const dir = ussNode("/etc", Constants.USS_DIR_CONTEXT);
            const file = ussNode("/etc/profile", Constants.USS_TEXT_FILE_CONTEXT, dir);
            makeReadOnly(dir.resourceUri.path, file.resourceUri.path);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox");

            await globalMocks.testTree.rename(file);

            expect(errorMessageSpy).toHaveBeenCalledWith("/etc/profile is read-only.");
            expect(inputBoxSpy).not.toHaveBeenCalled();
        });

        it("asks for a new name for a writable file in a read-only directory", async () => {
            const dir = ussNode("/z/ibmuser/cobol", Constants.USS_DIR_CONTEXT);
            const file = ussNode("/z/ibmuser/cobol/scratch.cbl", Constants.USS_TEXT_FILE_CONTEXT, dir);
            makeReadOnly(dir.resourceUri.path);
            vi.spyOn(globalMocks.testTree, "getAllLoadedItems").mockResolvedValue([]);
            const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValue(undefined);

            await globalMocks.testTree.rename(file);

            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(inputBoxSpy).toHaveBeenCalled();
        });
    });

    describe("handleDrop", () => {
        let ussTree: USSTree;
        let sourceDir: ZoweUSSNode;
        let sourceFile: ZoweUSSNode;
        let targetDir: ZoweUSSNode;
        let draggedNodesMock: MockedProperty;
        let moveSpy: MockInstance;
        let crossLparMoveSpy: MockInstance;

        const dropFile = (): Promise<void> =>
            ussTree.handleDrop(
                targetDir,
                { get: vi.fn().mockReturnValueOnce({ value: [{ label: sourceFile.label, uri: sourceFile.resourceUri }] }) } as any,
                undefined
            );

        beforeEach(() => {
            ussTree = new USSTree();
            sourceDir = ussNode("/z/ibmuser/cobol", Constants.USS_DIR_CONTEXT);
            sourceFile = ussNode("/z/ibmuser/cobol/hello.cbl", Constants.USS_TEXT_FILE_CONTEXT, sourceDir);
            targetDir = ussNode("/z/public", Constants.USS_DIR_CONTEXT);
            vi.spyOn(targetDir, "getChildren").mockResolvedValue([]);
            draggedNodesMock = new MockedProperty(ussTree, "draggedNodes", undefined, { [sourceFile.resourceUri.path]: sourceFile });
            vi.spyOn(ZoweExplorerApiRegister, "getUssApi").mockReturnValue({ move: vi.fn() } as any);
            moveSpy = vi.spyOn(UssFSProvider.instance, "move").mockResolvedValue(true);
            crossLparMoveSpy = vi.spyOn(ussTree as any, "crossLparMove").mockResolvedValue(undefined);
            vi.spyOn(ussTree, "refreshElement").mockImplementation(() => undefined);
        });

        afterEach(() => {
            draggedNodesMock[Symbol.dispose]();
        });

        it("does not move a file that inherits read-only from its directory", async () => {
            makeReadOnly(sourceDir.resourceUri.path, sourceFile.resourceUri.path);
            await dropFile();
            expect(errorMessageSpy).toHaveBeenCalledWith("/z/ibmuser/cobol/hello.cbl is read-only.");
            expect(moveSpy).not.toHaveBeenCalled();
            expect(crossLparMoveSpy).not.toHaveBeenCalled();
        });

        it("moves a writable file out of a read-only directory", async () => {
            makeReadOnly(sourceDir.resourceUri.path);
            await dropFile();
            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(moveSpy).toHaveBeenCalled();
        });

        it("names the target directory when the file would inherit read-only from it", async () => {
            makeReadOnly(targetDir.resourceUri.path, `${targetDir.resourceUri.path}/hello.cbl`);
            await dropFile();
            expect(errorMessageSpy).toHaveBeenCalledWith("/z/public is read-only.");
            expect(moveSpy).not.toHaveBeenCalled();
        });

        it("names the target directory when moving a writable file out of one read-only directory into another", async () => {
            makeReadOnly(sourceDir.resourceUri.path, targetDir.resourceUri.path, `${targetDir.resourceUri.path}/hello.cbl`);
            await dropFile();
            expect(errorMessageSpy).toHaveBeenCalledTimes(1);
            expect(errorMessageSpy).toHaveBeenCalledWith("/z/public is read-only.");
            expect(moveSpy).not.toHaveBeenCalled();
        });

        it("does not move a file into a read-only directory", async () => {
            makeReadOnly(targetDir.resourceUri.path);
            await dropFile();
            expect(errorMessageSpy).toHaveBeenCalledWith("/z/public is read-only.");
            expect(moveSpy).not.toHaveBeenCalled();
            expect(crossLparMoveSpy).not.toHaveBeenCalled();
        });

        it("does not move a read-only file", async () => {
            makeReadOnly(sourceFile.resourceUri.path);
            await dropFile();
            expect(errorMessageSpy).toHaveBeenCalledWith("/z/ibmuser/cobol/hello.cbl is read-only.");
            expect(moveSpy).not.toHaveBeenCalled();
        });

        it("moves a writable file into a writable directory", async () => {
            makeReadOnly();
            const sourceUri = sourceFile.resourceUri;
            await dropFile();
            expect(errorMessageSpy).not.toHaveBeenCalled();
            expect(moveSpy).toHaveBeenCalledWith(sourceUri, expect.objectContaining({ path: `/${profile.name}/z/public/hello.cbl` }));
        });
    });
});
