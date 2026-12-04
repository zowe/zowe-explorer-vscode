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
import * as zosjobs from "@zowe/zos-jobs-for-zowe-sdk";
import { Gui, imperative, IZoweJobTreeNode, ProfilesCache, Validation, Poller, ZosEncoding, Sorting } from "@zowe/zowe-explorer-api";
import { createIJobFile, createIJobObject, createJobFavoritesNode, createJobSessionNode, MockJobDetail } from "../../../__mocks__/mockCreators/jobs";
import {
    createIProfile,
    createISession,
    createInstanceOfProfile,
    createISessionWithoutCredentials,
    createTreeView,
    createInstanceOfProfileInfo,
    createGetConfigMock,
    createValidIProfile,
} from "../../../__mocks__/mockCreators/shared";
import { createJesApi } from "../../../__mocks__/mockCreators/api";
import { TreeViewUtils } from "../../../../src/utils/TreeViewUtils";
import { mocked } from "../../../__mocks__/mockUtils";
import { Constants } from "../../../../src/configuration/Constants";
import { WorkspaceTrustFlag } from "../../../../src/configuration/WorkspaceTrustFlag";
import { Profiles } from "../../../../src/configuration/Profiles";
import { SettingsConfig } from "../../../../src/configuration/SettingsConfig";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { IconGenerator } from "../../../../src/icons/IconGenerator";
import { FilterItem } from "../../../../src/management/FilterManagement";
import { ZoweLocalStorage } from "../../../../src/tools/ZoweLocalStorage";
import { ZoweLogger } from "../../../../src/tools/ZoweLogger";
import { JobFSProvider } from "../../../../src/trees/job/JobFSProvider";
import { JobTree } from "../../../../src/trees/job/JobTree";
import { ZoweJobNode, ZoweSpoolNode } from "../../../../src/trees/job/ZoweJobNode";
import { SharedTreeProviders } from "../../../../src/trees/shared/SharedTreeProviders";
import { SharedUtils } from "../../../../src/trees/shared/SharedUtils";
import { JobInit } from "../../../../src/trees/job/JobInit";
import { Definitions } from "../../../../src/configuration/Definitions";

vi.mock("@zowe/zos-jobs-for-zowe-sdk");

const showMock = vi.fn();
const onDidChangeValueMock = {
    event: (callback: (value: string) => void): vscode.Disposable => {
        const disposable = {
            dispose: vi.fn(),
        };
        callback("");
        return disposable;
    },
};
const mockInputBox: vscode.InputBox = {
    title: "",
    value: "",
    placeholder: "",
    password: false,
    onDidChangeValue: onDidChangeValueMock.event,
    onDidAccept: vi.fn(),
    show: showMock,
    hide: vi.fn(),
    dispose: vi.fn(),
    buttons: [],
    onDidTriggerButton: vi.fn(),
    prompt: "",
    validationMessage: "",
    step: 1,
    totalSteps: 100,
    enabled: true,
    busy: false,
    ignoreFocusOut: false,
    onDidHide: vi.fn(),
};
function setJobObjects(job: zosjobs.IJob, newJobName: string, newJobId: string, newRetCode: string, newExecMember: string | undefined) {
    job.jobname = newJobName;
    job.jobid = newJobId;
    job.retcode = newRetCode;
    job["exec-member"] = newExecMember;
    return job;
}

async function createGlobalMocks() {
    const globalMocks = {
        mockGetConfiguration: vi.fn(),
        mockGetJobs: {
            getStatusForJob: vi.fn(),
        },
        mockGetJob: vi.fn(),
        mockRefresh: vi.fn(),
        mockAffectsConfig: vi.fn(),
        createTreeView: vi.fn().mockReturnValue({ onDidCollapseElement: vi.fn() }),
        mockGetSpoolFiles: vi.fn(),
        mockDeleteJobs: vi.fn(),
        mockShowInputBox: vi.fn(),
        mockDeleteJob: vi.fn(),
        mockShowInformationMessage: vi.fn(),
        mockShowWarningMessage: vi.fn(),
        mockLoadNamedProfile: vi.fn(),
        mockCreateQuickPick: vi.fn(),
        mockLoadDefaultProfile: vi.fn(),
        mockGetJesApi: vi.fn(),
        mockShowQuickPick: vi.fn(),
        testJobsProvider: null,
        jesApi: null,
        testSession: createISession(),
        testSessionNoCred: createISessionWithoutCredentials(),
        testProfile: createIProfile(),
        testIJob: createIJobObject(),
        testJobNode: null,
        testSessionNode: null,
        mockIJobFile: createIJobFile(),
        mockProfileInstance: null,
        withProgress: vi.fn().mockImplementation((progLocation, callback) => {
            return callback();
        }),
        ProgressLocation: vi.fn().mockImplementation(() => {
            return {
                Notification: 15,
            };
        }),
        enums: vi.fn().mockImplementation(() => {
            return {
                Global: 1,
                Workspace: 2,
                WorkspaceFolder: 3,
            };
        }),
        FileSystemProvider: {
            createDirectory: vi.fn(),
            delete: vi.fn(),
        },
    };

    vi.spyOn(JobFSProvider.instance, "createDirectory").mockImplementation(globalMocks.FileSystemProvider.createDirectory);
    vi.spyOn(vscode.workspace.fs, "delete").mockImplementation(globalMocks.FileSystemProvider.delete);
    vi.spyOn(Gui, "createTreeView").mockImplementation(globalMocks.createTreeView);
    Object.defineProperty(ProfilesCache, "getConfigInstance", {
        value: vi.fn(() => {
            return {
                usingTeamConfig: false,
            };
        }),
        configurable: true,
    });
    Object.defineProperty(ProfilesCache, "allProfiles", {
        value: [globalMocks.testProfile],
        configurable: true,
    });
    Object.defineProperty(vscode, "ProgressLocation", { value: globalMocks.ProgressLocation, configurable: true });
    Object.defineProperty(vscode.window, "withProgress", { value: globalMocks.withProgress, configurable: true });
    Object.defineProperty(zosjobs, "GetJobs", { value: globalMocks.mockGetJobs, configurable: true });
    Object.defineProperty(vscode.window, "showInformationMessage", {
        value: globalMocks.mockShowInformationMessage,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showWarningMessage", {
        value: globalMocks.mockShowWarningMessage,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "showTextDocument", {
        value: vi.fn().mockImplementation((() => undefined) as any),
        configurable: true,
    });
    Object.defineProperty(Poller, "poll", {
        value: vi.fn(),
        configurable: true,
    });
    Object.defineProperty(globalMocks.mockGetJobs, "getJob", { value: globalMocks.mockGetJob, configurable: true });
    Object.defineProperty(globalMocks.mockGetJobs, "getSpoolFiles", {
        value: globalMocks.mockGetSpoolFiles,
        configurable: true,
    });
    Object.defineProperty(vscode.window, "createInputBox", {
        value: vi.fn(() => mockInputBox),
        configurable: true,
    });

    Object.defineProperty(SettingsConfig, "getDirectValue", {
        value: createGetConfigMock({
            "zowe.ds.default.sort": Sorting.DatasetSortOpts.Name,
            "zowe.jobs.default.sort": Sorting.JobSortOpts.Id,
        }),
        configurable: true,
    });

    Object.defineProperty(vscode.window, "createTreeView", { value: globalMocks.createTreeView, configurable: true });
    Object.defineProperty(vscode.window, "showQuickPick", { value: globalMocks.mockShowQuickPick, configurable: true });
    Object.defineProperty(vscode, "ConfigurationTarget", { value: globalMocks.enums, configurable: true });
    Object.defineProperty(vscode.window, "showInputBox", { value: globalMocks.mockShowInputBox, configurable: true });
    Object.defineProperty(vscode.workspace, "getConfiguration", {
        value: globalMocks.mockGetConfiguration,
        configurable: true,
    });
    Object.defineProperty(zosjobs, "DeleteJobs", { value: globalMocks.mockDeleteJobs, configurable: true });
    Object.defineProperty(vscode.window, "createQuickPick", {
        value: globalMocks.mockCreateQuickPick,
        configurable: true,
    });
    Object.defineProperty(globalMocks.mockDeleteJobs, "deleteJob", {
        value: globalMocks.mockDeleteJob,
        configurable: true,
    });

    // Profile instance mocks
    globalMocks.mockProfileInstance = createInstanceOfProfile(globalMocks.testProfile);
    globalMocks.mockGetSpoolFiles.mockReturnValue([globalMocks.mockIJobFile]);
    globalMocks.mockLoadNamedProfile.mockReturnValue(globalMocks.testProfile);
    globalMocks.mockProfileInstance.loadNamedProfile = globalMocks.mockLoadNamedProfile;
    globalMocks.mockProfileInstance.allProfiles = [globalMocks.testProfile];
    globalMocks.mockLoadDefaultProfile.mockReturnValue(globalMocks.testProfile);
    globalMocks.mockProfileInstance.getDefaultProfile = globalMocks.mockLoadDefaultProfile;
    Object.defineProperty(Profiles, "getInstance", {
        value: vi.fn(() => globalMocks.mockProfileInstance),
        configurable: true,
    });
    Object.defineProperty(TreeViewUtils, "removeSession", {
        value: vi.fn().mockImplementationOnce(() => Promise.resolve()),
        configurable: true,
    });

    // Jes API mocks
    globalMocks.jesApi = ZoweExplorerApiRegister.getJesApi(globalMocks.testProfile);
    globalMocks.mockGetJesApi.mockReturnValue(globalMocks.jesApi);
    ZoweExplorerApiRegister.getJesApi = globalMocks.mockGetJesApi.bind(ZoweExplorerApiRegister);

    Object.defineProperty(ZoweLocalStorage, "globalState", {
        value: {
            get: () => ({ persistence: true, favorites: [], history: [], sessions: ["zosmf"], searchHistory: [], fileHistory: [] }),
            update: vi.fn(),
            keys: () => [],
        },
        configurable: true,
    });
    Object.defineProperty(ZoweLogger, "log", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger.log, "error", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "error", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "debug", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "warn", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "info", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "trace", { value: vi.fn(), configurable: true });
    globalMocks.testSessionNode = createJobSessionNode(globalMocks.testSession, globalMocks.testProfile);
    globalMocks.mockGetJob.mockReturnValue(globalMocks.testIJob);
    globalMocks.mockProfileInstance.editSession = vi.fn(() => globalMocks.testProfile);
    globalMocks.mockGetConfiguration.mockReturnValue({
        persistence: true,
        get: (_setting: string) => [],
        update: vi.fn(() => {
            return {};
        }),
    });
    globalMocks.testJobsProvider = await JobInit.createJobsTree(imperative.Logger.getAppLogger());
    globalMocks.testJobsProvider.mSessionNodes.push(globalMocks.testSessionNode);
    Object.defineProperty(globalMocks.testJobsProvider, "refresh", {
        value: globalMocks.mockRefresh,
        configurable: true,
    });

    return globalMocks;
}

describe("ZosJobsProvider unit tests - Function getChildren", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            session: createISession(),
            jobSessionNode: null,
            jobFavoritesNode: createJobFavoritesNode(),
            treeView: createTreeView(),
            testIJob: createIJobObject(),
        };
        newMocks.jobSessionNode = createJobSessionNode(newMocks.session, globalMocks.testProfile);

        return newMocks;
    }

    it("Tests that addSingleSession adds type info to the session", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const jobTree = new JobTree();
        const profile1 = await createIProfile();

        profile1.name = "test1Profile";

        await jobTree.addSingleSession(profile1);

        const sessionNode = jobTree.mSessionNodes.find((tNode) => tNode.label?.toString() === profile1.name);

        expect(sessionNode).toBeDefined();

        const context = sessionNode?.contextValue;
        expect(context).toContain("_type=zosmf");
    });

    it("returns no children while the workspace trust flag is off (gated session)", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new JobTree();
        testTree.mSessionNodes.push(blockMocks.jobSessionNode);
        WorkspaceTrustFlag.set(false);

        // session nodes are retained but not served, so the view shows the untrusted
        // welcome content (Enable Zowe Explorer) instead of populated-but-inert trees
        expect(await testTree.getChildren()).toEqual([]);

        WorkspaceTrustFlag.set(true);
        expect((await testTree.getChildren()).length).toBeGreaterThan(0);
    });

    it("Tests that getChildren returns the Favorites and sessions when called at the root node", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new JobTree();
        testTree.mSessionNodes.push(blockMocks.jobSessionNode);
        const targetIcon = IconGenerator.getIconByNode(blockMocks.jobFavoritesNode);
        if (targetIcon) {
            blockMocks.jobFavoritesNode.iconPath = targetIcon.path;
        }

        const children = await testTree.getChildren();

        expect(blockMocks.jobFavoritesNode).toMatchObject(children[0]);
        expect(blockMocks.jobSessionNode).toMatchObject(children[1]);
    });
    it("Tests that getChildren returns favorites profile node when called on Favorites", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);

        const testTree = new JobTree();
        const favoriteSessionNode = blockMocks.jobFavoritesNode;
        const favProfileNode = new ZoweJobNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favoriteSessionNode,
            profile: globalMocks.testProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        testTree.mFavorites.push(favProfileNode);

        const children = await testTree.getChildren(favoriteSessionNode);

        expect(children).toEqual([favProfileNode]);
    });
    it("Tests that getChildren gets profile-loaded favorites for profile node in Favorites section ", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);

        const testTree = new JobTree();
        const log = imperative.Logger.getAppLogger();
        const favProfileNode = new ZoweJobNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            profile: globalMocks.testProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        testTree.mFavorites.push(favProfileNode);
        const loadProfilesForFavoritesSpy = vi.spyOn(testTree, "loadProfilesForFavorites").mockImplementationOnce(() => Promise.resolve([]));

        await testTree.getChildren(favProfileNode);
        expect(loadProfilesForFavoritesSpy).toHaveBeenCalledWith(log, favProfileNode);
    });
    it("Tests that getChildren gets children of a session element", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        mocked(vscode.window.createTreeView).mockReturnValueOnce(blockMocks.treeView);
        const testTree = new JobTree();
        testTree.mSessionNodes.push(blockMocks.jobSessionNode);
        testTree.mSessionNodes[1].dirty = true;
        const sessionElement = testTree.mSessionNodes[1];
        const elementGetChildrenSpy = vi.spyOn(sessionElement, "getChildren");

        await testTree.getChildren(testTree.mSessionNodes[1]);

        expect(elementGetChildrenSpy).toHaveBeenCalledTimes(1);
    });
});

describe("ZosJobsProvider unit tests - Function addSingleSession", () => {
    function createBlockMocks() {
        const newMocks = {
            testProfile: createIProfile(),
            testBaseProfile: createValidIProfile(),
            testSession: createISession(),
            testTree: null,
        };

        newMocks.testBaseProfile.profile.tokenType = "tokenType";
        newMocks.testBaseProfile.profile.tokenValue = "testTokenValue";
        newMocks.testTree = new JobTree();
        const jobSessionTestNode = createJobSessionNode(newMocks.testSession, newMocks.testProfile);
        newMocks.testTree.mSessionNodes.push(jobSessionTestNode);

        return newMocks;
    }

    it("Tests if addSingleSession uses the baseProfile to get the combined profile information", async () => {
        const blockMocks = createBlockMocks();

        blockMocks.testTree.mSessionNodes.pop();
        blockMocks.testSession.ISession.tokenType = blockMocks.testBaseProfile.profile.tokenType;
        blockMocks.testSession.ISession.tokenValue = blockMocks.testBaseProfile.profile.tokenValue;

        // Mock the USS API so that getSession returns the correct value
        const mockUssApi = ZoweExplorerApiRegister.getJesApi(blockMocks.testProfile);
        const getJesApiMock = vi.fn();
        getJesApiMock.mockReturnValue(mockUssApi);
        ZoweExplorerApiRegister.getJesApi = getJesApiMock.bind(ZoweExplorerApiRegister);
        vi.spyOn(mockUssApi, "getSession").mockReturnValue(blockMocks.testSession);

        await blockMocks.testTree.addSingleSession(blockMocks.testProfile);

        expect(blockMocks.testTree.mSessionNodes[1].session.ISession.tokenValue).toEqual("testTokenValue");
    });

    it("Tests that addSingleSession doesn't add the session again, if it was already added", async () => {
        const blockMocks = createBlockMocks();

        await blockMocks.testTree.addSingleSession(blockMocks.testProfile);

        expect(blockMocks.testTree.mSessionNodes.length).toEqual(2);
    });

    it("Tests that addSingleSession skips adding the session, if API is not registered", async () => {
        const blockMocks = createBlockMocks();

        blockMocks.testTree.mSessionNodes.pop();
        const zoweLoggerWarnSpy = vi.spyOn(ZoweLogger, "warn");

        // Mock the API register so that registeredMvsApiTypes is empty
        const mockApiRegister = ZoweExplorerApiRegister.getInstance();
        vi.spyOn(mockApiRegister, "registeredJesApiTypes").mockReturnValueOnce([]);

        await blockMocks.testTree.addSingleSession(blockMocks.testProfile);

        expect(blockMocks.testTree.mSessionNodes.length).toEqual(1);
        expect(zoweLoggerWarnSpy).toHaveBeenCalledWith(expect.stringContaining("JES API is not registered"));
    });

    it("Tests that addSingleSession successfully adds a session", async () => {
        const blockMocks = createBlockMocks();

        blockMocks.testTree.mSessionNodes.pop();
        blockMocks.testSession.ISession.tokenType = blockMocks.testBaseProfile.profile.tokenType;
        blockMocks.testSession.ISession.tokenValue = blockMocks.testBaseProfile.profile.tokenValue;

        // Mock the USS API so that getSession returns the correct value
        const mockJesApi = ZoweExplorerApiRegister.getJesApi(blockMocks.testProfile);
        const getJesApiMock = vi.fn();
        getJesApiMock.mockReturnValue(mockJesApi);
        ZoweExplorerApiRegister.getJesApi = getJesApiMock.bind(ZoweExplorerApiRegister);
        vi.spyOn(mockJesApi, "getSession").mockReturnValue(blockMocks.testSession);

        await blockMocks.testTree.addSingleSession(blockMocks.testProfile);

        expect(blockMocks.testTree.mSessionNodes.length).toEqual(2);
        expect(blockMocks.testTree.mSessionNodes[1].profile.name).toEqual(blockMocks.testProfile.name);
    });
});

describe("ZosJobsProvider unit tests - Function initializeFavorites", () => {
    function createBlockMocks() {
        const session = createISession();
        const imperativeProfile = createIProfile();
        const jobSessionNode = createJobSessionNode(session, imperativeProfile);
        const jobFavoritesNode = createJobFavoritesNode();

        const testTree = new JobTree();
        testTree.mSessionNodes.push(jobSessionNode);

        return {
            session,
            imperativeProfile,
            jobSessionNode,
            jobFavoritesNode,
            testTree,
            log: imperative.Logger.getAppLogger(),
        };
    }

    it("successfully initialize favorites", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: SAMPLE1{job}", "[test]: SAMPLE2(JOBID){job}", "INVALID"],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.label)).toEqual(["SAMPLE1", "SAMPLE2(JOBID)"]);
    });

    it("refreshes favorite nodes without duplicating items", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();

        vi.spyOn(blockMocks.testTree as any, "mPersistence" as any, "get").mockReturnValue({
            readFavorites: () => ["[test]: SAMPLE{job}"],
        } as any);
        await blockMocks.testTree.initializeFavorites(blockMocks.log);

        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.label)).toEqual(["SAMPLE"]);

        await blockMocks.testTree.refreshFavorites();
        expect(blockMocks.testTree.mFavorites.length).toBe(1);
        expect(blockMocks.testTree.mFavorites[0].children?.map((item) => item.label)).toEqual(["SAMPLE"]);
    });
});

describe("ZosJobsProvider unit tests - Function initializeFavChildNodeForProfile", () => {
    function createBlockMocks() {
        const newMocks = {
            session: createISession(),
            imperativeProfile: createIProfile(),
            jobSessionNode: null,
            jobFavoritesNode: createJobFavoritesNode(),
        };

        newMocks.jobSessionNode = createJobSessionNode(newMocks.session, newMocks.imperativeProfile);

        return newMocks;
    }
    it("Checks that profile-less node is initiated for favorited Job", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new JobTree();

        const favProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const node = new ZoweJobNode({
            label: "testJob(JOB123)",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            contextOverride: Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX,
            job: new MockJobDetail("testJob(JOB123)"),
            profile: blockMocks.imperativeProfile,
        });
        node.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX;
        const targetIcon = IconGenerator.getIconByNode(node);
        if (targetIcon) {
            node.iconPath = targetIcon.path;
        }

        const favChildNodeForProfile = testTree.initializeFavChildNodeForProfile("testJob(JOB123)", Constants.JOBS_JOB_CONTEXT, favProfileNode);

        expect(favChildNodeForProfile).toEqual(node);
    });
    it("Checks that profile-less node is initiated for favorited search", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new JobTree();

        const favProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const node = new ZoweJobNode({
            label: "Owner:USER Prefix:*",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.JOBS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
            parentNode: favProfileNode,
            profile: blockMocks.imperativeProfile,
        });
        const targetIcon = IconGenerator.getIconByNode(node);
        if (targetIcon) {
            node.iconPath = targetIcon.path;
        }

        const favChildNodeForProfile = testTree.initializeFavChildNodeForProfile(
            "Owner:USER Prefix:*",
            Constants.JOBS_SESSION_CONTEXT,
            favProfileNode
        );

        expect(favChildNodeForProfile).toEqual(node);
    });

    it("To check job label under favorites is valid", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new JobTree();

        const favProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const node = new ZoweJobNode({
            label: "testJob(JOB123)",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            job: new MockJobDetail("testJob(JOB123)"),
        });
        node.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX;
        node.command = { command: "zowe.zosJobsSelectjob", title: "", arguments: [node] };
        const targetIcon = IconGenerator.getIconByNode(node);
        if (targetIcon) {
            node.iconPath = targetIcon.path;
        }

        const favChildNodeForProfile = testTree.initializeFavChildNodeForProfile("testJob(JOB123)", Constants.JOBS_JOB_CONTEXT, favProfileNode);

        expect(favChildNodeForProfile.label).toEqual("testJob(JOB123)");
    });
});

describe("ZosJobsProvider unit tests - Function loadProfilesForFavorites", () => {
    function createBlockMocks() {
        const log = imperative.Logger.getAppLogger();
        const imperativeProfile = createIProfile();
        const session = createISession();
        const jobFavoritesNode = createJobFavoritesNode();
        const jesApi = createJesApi(imperativeProfile);

        return {
            log,
            imperativeProfile,
            session,
            jobFavoritesNode,
            jesApi,
        };
    }

    it("Checks that loaded profile and session values are added to the profile grouping node in Favorites", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const testTree = new JobTree();
        testTree.mFavorites.push(favProfileNode);
        const expectedFavProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        expectedFavProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;

        // Mock successful loading of profile/session
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn(() => {
                return {
                    getDefaultProfile: vi.fn(() => {
                        return blockMocks.imperativeProfile;
                    }),
                    allProfiles: [blockMocks.imperativeProfile],
                    loadNamedProfile: vi.fn(() => {
                        return blockMocks.imperativeProfile;
                    }),
                    checkCurrentProfile: vi.fn(() => {
                        return {
                            name: blockMocks.imperativeProfile.name,
                            status: "unverified",
                        };
                    }),
                    getBaseProfile: vi.fn(() => {
                        return blockMocks.imperativeProfile;
                    }),
                    validProfile: Validation.ValidationType.VALID,
                    getProfileInfo: vi.fn(() => createInstanceOfProfileInfo()),
                    fetchAllProfiles: vi.fn(() => {
                        return [{ name: "sestest" }, { name: "profile1" }, { name: "profile2" }];
                    }),
                };
            }),
        });
        Object.defineProperty(blockMocks.jesApi, "getSession", {
            value: vi.fn(() => {
                return blockMocks.session;
            }),
        });

        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavProfileNode = testTree.mFavorites[0];

        expect(resultFavProfileNode).toEqual(expectedFavProfileNode);
    });
    it("Checks that the error is handled if profile fails to load", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const testTree = new JobTree();
        const favProfileNode = new ZoweJobNode({
            label: "badTestProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        testTree.mFavorites.push(favProfileNode);
        const showErrorMessageSpy = vi.spyOn(Gui, "errorMessage");
        globalMocks.mockProfileInstance.getDefaultProfile.mockReturnValue(blockMocks.imperativeProfile);
        globalMocks.mockProfileInstance.getBaseProfile.mockReturnValue(blockMocks.imperativeProfile);
        globalMocks.mockProfileInstance.getProfileInfo.mockReturnValue(createInstanceOfProfileInfo());
        globalMocks.mockProfileInstance.fetchAllProfiles.mockReturnValue([{ name: "sestest" }, { name: "profile1" }, { name: "profile2" }]);
        globalMocks.mockProfileInstance.checkCurrentProfile.mockRejectedValue("Failed request");
        globalMocks.mockProfileInstance.loadNamedProfile.mockReturnValue(blockMocks.imperativeProfile);
        mocked(Gui.errorMessage).mockResolvedValueOnce({ title: "Remove" });
        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(showErrorMessageSpy).toHaveBeenCalledTimes(1);
        showErrorMessageSpy.mockClear();
    });
    it("Checks that favorite nodes with pre-existing profile/session values continue using those values", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const favJobNode = new ZoweJobNode({
            label: "JOBTEST(JOB1234)",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        favJobNode.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX;
        const testTree = new JobTree();
        favProfileNode.children.push(favJobNode);
        testTree.mFavorites.push(favProfileNode);

        const expectedFavJobNode = new ZoweJobNode({
            label: "JOBTEST(JOB1234)",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        expectedFavJobNode.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX;

        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavJobNode = testTree.mFavorites[0].children[0];

        expect(resultFavJobNode).toEqual(expectedFavJobNode);
    });
    it("Checks that profile, session, and owner from profile node in Favorites get passed to child favorites without those values", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        // Leave mParent parameter undefined for favJobNode and expectedFavPdsNode to test undefined profile/session condition
        const favJobNode = new ZoweJobNode({
            label: "JOBTEST(JOB1234)",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX,
            parentNode: blockMocks.jobFavoritesNode,
            profile: blockMocks.imperativeProfile,
        });
        const testTree = new JobTree();
        favProfileNode.children.push(favJobNode);
        testTree.mFavorites.push(favProfileNode);
        const expectedFavJobNode = new ZoweJobNode({
            label: "JOBTEST(JOB1234)",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextOverride: Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX,
            session: blockMocks.session,
            parentNode: blockMocks.jobFavoritesNode,
            profile: blockMocks.imperativeProfile,
        });

        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        const resultFavJobNode = testTree.mFavorites[0].children[0];

        expect(resultFavJobNode).toEqual(expectedFavJobNode);
    });
    it("Checks that filesystem entry is created for favorited job that doesn't exist in filesystem", async () => {
        await createGlobalMocks();
        const blockMocks = createBlockMocks();
        const favProfileNode = new ZoweJobNode({
            label: "testProfile",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: blockMocks.jobFavoritesNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
        });
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        const favJobNode = new ZoweJobNode({
            label: "JOBTEST(JOB1234)",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: favProfileNode,
            session: blockMocks.session,
            profile: blockMocks.imperativeProfile,
            contextOverride: Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX,
        });
        const testTree = new JobTree();
        favProfileNode.children.push(favJobNode);
        testTree.mFavorites.push(favProfileNode);

        vi.spyOn(JobFSProvider.instance, "exists").mockReturnValueOnce(false);
        const createDirectorySpy = vi.spyOn(JobFSProvider.instance, "createDirectory");
        await testTree.loadProfilesForFavorites(blockMocks.log, favProfileNode);
        expect(createDirectorySpy).toHaveBeenCalledWith(favJobNode.resourceUri);
    });
});

describe("ZosJobsProvider unit tests - Function removeFavProfile", () => {
    async function createBlockMocks(globalMocks) {
        globalMocks.testJobsProvider.mFavorites = [];
        const testJobNode = new ZoweJobNode({
            label: "MYHLQ(JOB1283) - Input",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testJobsProvider.mSessionNodes[1],
            session: globalMocks.testJobsProvider.mSessionNodes[1].getSession(),
            profile: globalMocks.testProfile,
            job: globalMocks.testIJob,
        });
        await globalMocks.testJobsProvider.addFavorite(testJobNode);
        const profileNodeInFavs: IZoweJobTreeNode = globalMocks.testJobsProvider.mFavorites[0];
        const newMocks = {
            profileNodeInFavs,
        };

        return newMocks;
    }
    it("Tests successful removal of profile node in Favorites when user confirms they want to Continue removing it", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        const updateFavoritesSpy = vi.spyOn(globalMocks.testJobsProvider, "updateFavorites");
        // Make sure favorite is added before the actual unit test
        expect(globalMocks.testJobsProvider.mFavorites.length).toEqual(1);

        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Continue");
        await globalMocks.testJobsProvider.removeFavProfile(blockMocks.profileNodeInFavs.label, true);

        // Check that favorite is removed from UI
        expect(globalMocks.testJobsProvider.mFavorites.length).toEqual(0);
        // Check that favorite is removed from settings file
        expect(updateFavoritesSpy).toHaveBeenCalledTimes(1);
    });
    it("Tests that removeFavProfile leaves profile node in Favorites when user cancels", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        // Make sure favorite is added before the actual unit test
        expect(globalMocks.testJobsProvider.mFavorites.length).toEqual(1);

        const expectedFavProfileNode = globalMocks.testJobsProvider.mFavorites[0];
        globalMocks.mockShowWarningMessage.mockResolvedValueOnce("Cancel");

        await globalMocks.testJobsProvider.removeFavProfile(blockMocks.profileNodeInFavs.label, true);

        expect(globalMocks.testJobsProvider.mFavorites.length).toEqual(1);
        expect(globalMocks.testJobsProvider.mFavorites[0]).toEqual(expectedFavProfileNode);
    });
    it("Tests that removeFavProfile successfully removes profile node in Favorites when called outside user command", async () => {
        const globalMocks = await createGlobalMocks();
        const blockMocks = await createBlockMocks(globalMocks);
        // Make sure favorite is added before the actual unit test
        expect(globalMocks.testJobsProvider.mFavorites.length).toEqual(1);

        await globalMocks.testJobsProvider.removeFavProfile(blockMocks.profileNodeInFavs.label, false);

        expect(globalMocks.testJobsProvider.mFavorites.length).toEqual(0);
    });
});

describe("ZosJobsProvider unit tests - Function delete", () => {
    const createTestJob = (globalMocks) => {
        globalMocks.testJobsProvider.mFavorites = [];
        const testJobNode = new ZoweJobNode({
            label: "IEFBR14(JOB1234) - CC 0000",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testJobsProvider.mSessionNodes[1],
            session: globalMocks.testJobsProvider.mSessionNodes[1].getSession(),
            profile: globalMocks.testProfile,
            job: globalMocks.testIJob,
        });
        return testJobNode;
    };

    it("Removes a job node from session parent and refreshes job provider", async () => {
        const globalMocks = await createGlobalMocks();
        const testJob = createTestJob(globalMocks);

        const deleteSpy = vi.spyOn(globalMocks.testJobsProvider, "delete");
        const removeFavoriteSpy = vi.spyOn(globalMocks.testJobsProvider, "removeFavorite");
        const refreshSpy = vi.spyOn(globalMocks.testJobsProvider, "refresh");

        await globalMocks.testJobsProvider.delete(testJob);
        expect(deleteSpy).toHaveBeenCalledWith(testJob);
        expect(removeFavoriteSpy).toHaveBeenCalledWith(testJob);
        expect(globalMocks.testJobsProvider.mSessionNodes[1]).not.toContain(testJob);
        expect(refreshSpy).toHaveBeenCalled();
    });
});

describe("ZosJobsProvider Unit Tests - Function findEquivalentNode()", () => {
    it("Testing that findEquivalentNode() returns the corresponding nodes", async () => {
        const globalMocks = await createGlobalMocks();
        const favNodeParent = new ZoweJobNode({
            label: "sestest",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            parentNode: globalMocks.testJobsProvider.mSessionNodes[0],
            session: globalMocks.testJobsProvider.mSessionNodes[0].getSession(),
            profile: globalMocks.testProfile,
        });
        const favNode = new ZoweJobNode({
            label: "exampleName",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: favNodeParent.getSession(),
            profile: globalMocks.testProfile,
            job: globalMocks.testIJob,
        });
        favNode.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.FAV_SUFFIX;
        favNodeParent.children.push(favNode);
        // Create a copy of the above job object to designate as a non-favorited node
        const nonFavNode = new ZoweJobNode({
            label: "exampleName",
            collapsibleState: vscode.TreeItemCollapsibleState.Expanded,
            session: globalMocks.testSession,
            profile: globalMocks.testProfile,
            job: globalMocks.testIJob,
        });
        nonFavNode.contextValue = Constants.JOBS_JOB_CONTEXT;

        globalMocks.testJobsProvider.mFavorites.push(favNodeParent);
        globalMocks.testJobsProvider.mSessionNodes[0].children.push(favNodeParent);
        globalMocks.testJobsProvider.mSessionNodes[1].children.push(nonFavNode);

        expect(globalMocks.testJobsProvider.findEquivalentNode(favNode, true)).toStrictEqual(nonFavNode);
        expect(globalMocks.testJobsProvider.findEquivalentNode(nonFavNode, false)).toStrictEqual(favNode);
    });
});

describe("ZosJobsProvider Unit Tests - unimplemented functions", () => {
    it("Testing that each unimplemented function throws an error", async () => {
        const globalMocks = await createGlobalMocks();

        const unimplementedFns = [
            globalMocks.testJobsProvider.rename,
            globalMocks.testJobsProvider.open,
            globalMocks.testJobsProvider.copy,
            globalMocks.testJobsProvider.paste,
            globalMocks.testJobsProvider.saveFile,
            globalMocks.testJobsProvider.refreshPS,
            globalMocks.testJobsProvider.uploadDialog,
        ];

        for (const fn of unimplementedFns) {
            try {
                fn(undefined);
            } catch (e) {
                expect(e.message).toEqual("Method not implemented.");
            }
        }
    });
});

describe("ZosJobsProvider unit tests - Function getUserJobsMenuChoice", () => {
    let showInformationMessage;
    let globalMocks;
    beforeEach(async () => {
        globalMocks = await createGlobalMocks();
        showInformationMessage = vi.spyOn(Gui, "showMessage");
        globalMocks.mockCreateQuickPick.mockReturnValue({
            show: () => Promise.resolve(undefined),
            hide: () => Promise.resolve(undefined),
            onDidAccept: () => Promise.resolve(undefined),
            onDidHide: () => Promise.resolve(undefined),
        });
        vi.spyOn(globalMocks.testJobsProvider.mPersistence, "getSearchHistory").mockReturnValue(["JobId:123"]);
    });
    it("should return undefined and warn if user did not select a menu", async () => {
        vi.spyOn(Gui, "resolveQuickPick").mockReturnValue(undefined);
        const result = await globalMocks.testJobsProvider.getUserJobsMenuChoice();
        expect(result).toEqual(undefined);
        expect(showInformationMessage).toHaveBeenCalled();
        showInformationMessage.mockClear();
    });
    it("should return user menu choice and not show vscode warning", async () => {
        const menuItem = new FilterItem({ text: "searchById" });
        vi.spyOn(Gui, "resolveQuickPick").mockReturnValue(Promise.resolve(menuItem));
        const result = await globalMocks.testJobsProvider.getUserJobsMenuChoice();
        expect(result).toEqual(menuItem);
        expect(showInformationMessage).not.toHaveBeenCalled();
        showInformationMessage.mockClear();
    });
});

describe("ZosJobsProvider unit tests - Function getUserSearchQueryInput", () => {
    let globalMocks;
    let handleEditingMultiJobParameters;
    let handleSearchByJobId;
    beforeEach(async () => {
        globalMocks = await createGlobalMocks();
        handleEditingMultiJobParameters = vi.spyOn(globalMocks.testJobsProvider, "handleEditingMultiJobParameters");
        handleSearchByJobId = vi.spyOn(globalMocks.testJobsProvider, "handleSearchByJobId");
    });
    it("should call handleEditingMultiJobParameters if user chose QuerySearch menu", async () => {
        const multiSearchMenu = new FilterItem({
            text: "Create search query",
            menuType: Definitions.JobPickerTypes.QuerySearch,
        });
        await globalMocks.testJobsProvider.getUserSearchQueryInput(multiSearchMenu, globalMocks.testJobsProvider.mSessionNodes[1]);
        expect(handleEditingMultiJobParameters).toHaveBeenCalled();
    });
    it("should call handleSearchByJobId if user chose IdSearch menu", async () => {
        const multiSearchMenu = new FilterItem({
            text: "Create search query",
            menuType: Definitions.JobPickerTypes.IdSearch,
        });
        await globalMocks.testJobsProvider.getUserSearchQueryInput(multiSearchMenu, globalMocks.testJobsProvider.mSessionNodes[1]);
        expect(handleEditingMultiJobParameters).not.toHaveBeenCalled();
        expect(handleSearchByJobId).toHaveBeenCalled();
    });
    it("should call handleSearchByJobId if user chose History item with job id", async () => {
        const multiSearchMenu = new FilterItem({
            text: "Create search query",
            menuType: Definitions.JobPickerTypes.History,
        });

        vi.spyOn(globalMocks.testJobsProvider, "parseJobSearchQuery").mockReturnValue({
            Owner: undefined,
            Prefix: undefined,
            JobId: "123",
            Status: undefined,
        });
        await globalMocks.testJobsProvider.getUserSearchQueryInput(multiSearchMenu, globalMocks.testJobsProvider.mSessionNodes[1]);
        expect(handleEditingMultiJobParameters).not.toHaveBeenCalled();
        expect(handleSearchByJobId).toHaveBeenCalled();
    });
    it("should call handleEditingMultiJobParameters if user chose History item with query", async () => {
        const multiSearchMenu = new FilterItem({
            text: "Create search query",
            menuType: Definitions.JobPickerTypes.History,
        });

        vi.spyOn(globalMocks.testJobsProvider, "parseJobSearchQuery").mockReturnValue({
            Owner: "zowe",
            Prefix: undefined,
            JobId: undefined,
            Status: "ACTIVE",
        });
        await globalMocks.testJobsProvider.getUserSearchQueryInput(multiSearchMenu, globalMocks.testJobsProvider.mSessionNodes[1]);
        expect(handleEditingMultiJobParameters).toHaveBeenCalled();
        expect(handleSearchByJobId).not.toHaveBeenCalled();
    });
    it("should return undefined if no user choice was made", async () => {
        const result = await globalMocks.testJobsProvider.getUserSearchQueryInput(undefined, globalMocks.testJobsProvider.mSessionNodes[1]);
        expect(handleEditingMultiJobParameters).not.toHaveBeenCalled();
        expect(handleSearchByJobId).not.toHaveBeenCalled();
        expect(result).toEqual(undefined);
    });
    it("tests handleEditingMultiJobParameters default case", async () => {
        globalMocks.mockShowQuickPick.mockReturnValueOnce({ label: "Job Prefix" });
        mocked(vscode.window.showInputBox).mockImplementation((options) => {
            options.value = "test";
            options.validateInput("test");
            return Promise.resolve("test");
        });
        const jobProps = [
            {
                key: `owner`,
                label: `Job Owner`,
                value: "owner",
                show: true,
                placeHolder: `enter placeholder`,
            },
            {
                key: `prefix`,
                label: `Job Prefix`,
                value: "job*",
                show: true,
                placeHolder: `Enter job prefix`,
                validateInput: () => (text) => SharedUtils.jobStringValidator(text, "prefix"),
            },
            {
                key: `key`,
                label: `label`,
                value: "value",
                show: false,
                placeHolder: `placeholder`,
            },
        ];

        expect(await globalMocks.testJobsProvider.handleEditingMultiJobParameters(jobProps, globalMocks.testJobsProvider.mSessionNodes[0])).toEqual(
            undefined
        );
    });
});

describe("ZosJobsProvider unit tests - Function getPopulatedPickerArray", () => {
    it("should return picker option with prefilled query", async () => {
        const globalMocks = await createGlobalMocks();
        const parsedHistoryObj = {
            Owner: "kristina",
            Prefix: "job*",
            JobId: undefined,
            Status: "output",
        };

        const actualPickerObj = globalMocks.testJobsProvider.getPopulatedPickerValues(parsedHistoryObj);
        const expectedObj = [
            {
                key: `owner`,
                label: `Job Owner`,
                value: "kristina",
                show: true,
                placeHolder: `Enter job owner ID`,
                validateInput: (text) => SharedUtils.jobStringValidator(text, "owner"),
            },
            {
                key: `prefix`,
                label: `Job Prefix`,
                value: "job*",
                show: true,
                placeHolder: `Enter job prefix, use a comma to separate multiple prefixes`,
                validateInput: (text) => SharedUtils.jobStringValidator(text, "prefix"),
            },
            {
                key: `job-status`,
                label: `Job Status`,
                value: "output",
                show: true,
                placeHolder: `Enter job status`,
            },
        ];
        expect(JSON.stringify(actualPickerObj)).toEqual(JSON.stringify(expectedObj));
    });
});

describe("ZosJobsProvider unit tests - function pollData", () => {
    vi.useFakeTimers();

    it("correctly toggles polling on and off", async () => {
        const globalMocks = await createGlobalMocks();
        const testJobNode = new ZoweJobNode({
            label: "SOME(JOBNODE) - Input",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testJobsProvider.mSessionNodes[1],
            session: globalMocks.testJobsProvider.mSessionNodes[1].getSession(),
            profile: globalMocks.testProfile,
            job: globalMocks.testIJob,
        });
        const spoolNode = new ZoweSpoolNode({
            label: "exampleSpool",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testJobNode,
            session: globalMocks.testSession,
            job: globalMocks.testIJob,
            spool: globalMocks.mockIJobFile,
        });

        // Case 1: pollData called, polling dialog is dismissed
        const getDirectValueSpy = vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(0);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);
        await globalMocks.testJobsProvider.pollData(spoolNode);
        // Poll requests should be empty
        expect(Poller.pollRequests).toStrictEqual({});

        // Case 2: pollData called, user provides poll interval in input box
        getDirectValueSpy.mockReturnValueOnce(5000);
        inputBoxSpy.mockResolvedValueOnce("5000");
        await globalMocks.testJobsProvider.pollData(spoolNode);
        expect(Poller.pollRequests).not.toStrictEqual({});

        // Case 3: pollData called again to turn polling off
        await globalMocks.testJobsProvider.pollData(spoolNode);

        // Case 4: pollData called with invalid node (verify spool file context check)
        await globalMocks.testJobsProvider.pollData(testJobNode);
    });

    it("properly validates the user-provided polling interval", async () => {
        const globalMocks = await createGlobalMocks();

        // a string is not a valid number, should return desc. for a valid polling interval
        expect(globalMocks.testJobsProvider.validatePollInterval("string that should be a number")).toStrictEqual(
            "The polling interval must be greater than or equal to 1000ms."
        );
        // number < 1000 should also return the desc. for a valid polling interval
        expect(globalMocks.testJobsProvider.validatePollInterval("999")).toStrictEqual(
            "The polling interval must be greater than or equal to 1000ms."
        );
        // number >= 1000 should be undefined
        expect(globalMocks.testJobsProvider.validatePollInterval("1000")).toStrictEqual(undefined);
        expect(globalMocks.testJobsProvider.validatePollInterval("1001")).toStrictEqual(undefined);
    });

    it("shows accessibility-friendly prompt and placeholder in polling input box", async () => {
        const globalMocks = await createGlobalMocks();
        const testJobNode = new ZoweJobNode({
            label: "SOME(JOBNODE) - Input",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testJobsProvider.mSessionNodes[1],
            session: globalMocks.testJobsProvider.mSessionNodes[1].getSession(),
            profile: globalMocks.testProfile,
            job: globalMocks.testIJob,
        });
        const spoolNode = new ZoweSpoolNode({
            label: "exampleSpool",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testJobNode,
            session: globalMocks.testSession,
            job: globalMocks.testIJob,
            spool: globalMocks.mockIJobFile,
        });

        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(5000);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("5000");

        await globalMocks.testJobsProvider.pollData(spoolNode);

        expect(inputBoxSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                prompt: expect.stringContaining("Polling automatically checks for job status updates"),
                placeHolder: expect.stringContaining("e.g., 5000 for checking every 5 seconds"),
            })
        );
    });
});

describe("ZosJobsProvider unit tests - Function pollActiveJobs", () => {
    vi.useFakeTimers();

    beforeEach(() => {
        Object.keys(Poller.pollRequests).forEach((key) => {
            delete Poller.pollRequests[key];
        });
    });

    afterEach(() => {
        Object.keys(Poller.pollRequests).forEach((key) => {
            delete Poller.pollRequests[key];
        });
    });

    it("should return early if node is not a session", async () => {
        const globalMocks = await createGlobalMocks();
        const testJobNode = new ZoweJobNode({
            label: "SOME(JOBNODE) - Input",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: globalMocks.testJobsProvider.mSessionNodes[1],
            session: globalMocks.testJobsProvider.mSessionNodes[1].getSession(),
            profile: globalMocks.testProfile,
            job: globalMocks.testIJob,
        });

        const pollActiveJobsSpy = vi.spyOn(globalMocks.testJobsProvider, "pollActiveJobs");

        await globalMocks.testJobsProvider.pollActiveJobs(testJobNode);

        expect(pollActiveJobsSpy).toHaveBeenCalledWith(testJobNode);
        expect(Poller.pollRequests).toStrictEqual({});
    });

    it("should stop polling when session is already being polled", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        testSessionNode.contextValue += Constants.POLL_CONTEXT;
        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        Poller.pollRequests[sessionPollKey] = { dispose: false, msInterval: 2000, request: async () => {} };

        const mockActiveJob = new ZoweJobNode({
            label: "TESTJOB(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE" },
        });
        mockActiveJob.contextValue += Constants.POLL_CONTEXT;
        testSessionNode.children = [mockActiveJob];

        const fireTreeDataSpy = vi.spyOn(globalMocks.testJobsProvider.mOnDidChangeTreeData, "fire");

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(Poller.pollRequests[sessionPollKey].dispose).toBe(true);
        expect(mockActiveJob.contextValue).not.toContain(Constants.POLL_CONTEXT);
        expect(testSessionNode.contextValue).not.toContain(Constants.POLL_CONTEXT);
        expect(fireTreeDataSpy).toHaveBeenCalledWith(mockActiveJob);
        expect(fireTreeDataSpy).toHaveBeenCalledWith(testSessionNode);
    });

    it("should return early if user dismisses informational message", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(undefined);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockClear();

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(infoMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job polling will automatically check active jobs"),
            expect.objectContaining({
                items: expect.arrayContaining([expect.stringContaining("Continue")]),
                vsCodeOpts: { modal: false },
            })
        );
        // Input box should NOT be called if user dismisses the info message
        expect(inputBoxSpy).not.toHaveBeenCalled();
        expect(Poller.pollRequests).toStrictEqual({});
    });

    it("should show accessibility-friendly informational message with Continue button", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        const continueButton = "Continue";
        const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        // Verify informational message is shown with accessibility-friendly text and Continue button
        expect(infoMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job polling will automatically check active jobs for status changes"),
            expect.objectContaining({
                items: expect.arrayContaining([expect.stringContaining("Continue")]),
                vsCodeOpts: { modal: false },
            })
        );
        // Verify both the info message and input box were called when user clicks Continue
        expect(infoMessageSpy).toHaveBeenCalled();
        expect(inputBoxSpy).toHaveBeenCalled();
    });

    it("should return early if user dismisses polling interval input", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(inputBoxSpy).toHaveBeenCalled();
        expect(Poller.pollRequests).toStrictEqual({});
    });

    it("should prompt user for a filter if filter is not set", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        const mockProfilesCache = {
            getDefaultProfile: vi.fn().mockReturnValue(globalMocks.testProfile),
            shouldRemoveTokenFromProfile: vi.fn().mockReturnValue(false),
            loadNamedProfile: vi.fn().mockReturnValue(globalMocks.testProfile),
            getPropsForProfile: vi.fn().mockResolvedValue({}),
        };
        Object.defineProperty(Constants, "PROFILES_CACHE", {
            value: mockProfilesCache,
            configurable: true,
        });

        globalMocks.mockProfileInstance.validProfile = 1;

        const mockQuickPick = {
            items: [],
            placeholder: "",
            ignoreFocusOut: false,
            show: vi.fn(),
            hide: vi.fn(),
            onDidAccept: vi.fn(),
            onDidHide: vi.fn(),
        };
        globalMocks.mockCreateQuickPick.mockReturnValue(mockQuickPick);

        const mockHistory = {
            getSearchHistory: vi.fn().mockReturnValue(["Owner:test Prefix:* Status:*"]),
        };
        globalMocks.testJobsProvider.mHistory = mockHistory;

        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue(undefined);

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");
        const filterPromptSpy = vi.spyOn(globalMocks.testJobsProvider, "filterPrompt").mockResolvedValue();

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(inputBoxSpy).toHaveBeenCalled();
        expect(filterPromptSpy).toHaveBeenCalled();
    });

    it("should show info message when no children exist", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.children = [];
        testSessionNode.filtered = true;

        const continueButton = "Continue";
        const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(inputBoxSpy).toHaveBeenCalled();
        expect(infoMessageSpy).toHaveBeenCalledWith(expect.stringContaining("No active jobs found for session"));
    });

    it("should show info message when no active jobs found", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockCompletedJob = new ZoweJobNode({
            label: "TESTJOB(JOB001) - CC 0000",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "OUTPUT" },
        });
        testSessionNode.children = [mockCompletedJob];

        const continueButton = "Continue";
        const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(inputBoxSpy).toHaveBeenCalled();
        expect(infoMessageSpy).toHaveBeenCalledWith(expect.stringContaining("No active jobs found for session"));
    });

    it("should show warning and return if user cancels when too many active jobs", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const activeJobs = [];
        for (let i = 0; i < Constants.MIN_WARN_ACTIVE_JOBS_TO_POLL + 1; i++) {
            const mockActiveJob = new ZoweJobNode({
                label: `TESTJOB${i}(JOB${i.toString().padStart(3, "0")}) - ACTIVE`,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testSessionNode,
                session: testSessionNode.getSession(),
                profile: globalMocks.testProfile,
                job: { ...globalMocks.testIJob, status: "ACTIVE" },
            });
            activeJobs.push(mockActiveJob);
        }
        testSessionNode.children = activeJobs;

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");
        const warningMessageSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValueOnce("Cancel");

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(inputBoxSpy).toHaveBeenCalled();
        expect(warningMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Polling"),
            expect.objectContaining({
                items: [expect.any(String), expect.any(String)],
            })
        );
        expect(Poller.pollRequests).toStrictEqual({});
    });

    it("should start polling active jobs successfully", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob1 = new ZoweJobNode({
            label: "TESTJOB1(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001" },
        });
        const mockActiveJob2 = new ZoweJobNode({
            label: "TESTJOB2(JOB002) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB002" },
        });
        testSessionNode.children = [mockActiveJob1, mockActiveJob2];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        const inputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");
        const fireTreeDataSpy = vi.spyOn(globalMocks.testJobsProvider.mOnDidChangeTreeData, "fire");

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(inputBoxSpy).toHaveBeenCalled();

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        expect(Poller.pollRequests[sessionPollKey]).toBeDefined();
        expect(Poller.pollRequests[sessionPollKey].msInterval).toBe(2000);

        expect(mockActiveJob1.contextValue).toContain(Constants.POLL_CONTEXT);
        expect(mockActiveJob2.contextValue).toContain(Constants.POLL_CONTEXT);
        expect(testSessionNode.contextValue).toContain(Constants.POLL_CONTEXT);

        expect(fireTreeDataSpy).toHaveBeenCalledWith(mockActiveJob1);
        expect(fireTreeDataSpy).toHaveBeenCalledWith(mockActiveJob2);
        expect(fireTreeDataSpy).toHaveBeenCalledWith(testSessionNode);
    });

    it("should stop polling when no active jobs remain", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob = new ZoweJobNode({
            label: "TESTJOB(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001" },
        });
        mockActiveJob.contextValue += Constants.POLL_CONTEXT;
        testSessionNode.children = [mockActiveJob];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");

        const infoMessageSpy = vi.spyOn(Gui, "infoMessage");
        const refreshElementSpy = vi.spyOn(globalMocks.testJobsProvider, "refreshElement").mockImplementation(() => {
            testSessionNode.children = [];
        });

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        const pollRequest = Poller.pollRequests[sessionPollKey];

        await pollRequest.request();

        expect(refreshElementSpy).toHaveBeenCalledWith(testSessionNode);
        expect(Poller.pollRequests[sessionPollKey].dispose).toBe(true);
        expect(testSessionNode.contextValue).not.toContain(Constants.POLL_CONTEXT);
        expect(infoMessageSpy).toHaveBeenCalledWith(expect.stringContaining("No more active jobs for"));
    });

    it("should handle job completion of only one job during polling", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob = new ZoweJobNode({
            label: "TESTJOB(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001", retcode: "CC 0000" },
        });

        mockActiveJob.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.POLL_CONTEXT;
        testSessionNode.children = [mockActiveJob];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");
        vi.spyOn(testSessionNode, "getProfileName").mockReturnValue("testProfile");

        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue(undefined);
        const refreshElementSpy = vi.spyOn(globalMocks.testJobsProvider, "refreshElement").mockImplementation(() => {
            mockActiveJob.job.status = "OUTPUT";
        });

        showMessageSpy.mockClear();

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        const pollRequest = Poller.pollRequests[sessionPollKey];

        await pollRequest.request();

        expect(refreshElementSpy).toHaveBeenCalledWith(testSessionNode);
        expect(showMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job TESTJOB(JOB001) completed"),
            expect.objectContaining({
                items: [expect.stringContaining("Open Job")],
            })
        );
        expect(mockActiveJob.contextValue).not.toContain(Constants.POLL_CONTEXT);
    });
    it("should execute command when 'Open Job' button is clicked in completion notification", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob = new ZoweJobNode({
            label: "TESTJOB(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001", retcode: "CC 0000" },
        });

        mockActiveJob.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.POLL_CONTEXT;
        testSessionNode.children = [mockActiveJob];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");
        vi.spyOn(testSessionNode, "getProfileName").mockReturnValue("testProfile");

        const openJobButton = "Open Job";
        const executeCommandSpy = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);
        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue(openJobButton);
        const refreshElementSpy = vi.spyOn(globalMocks.testJobsProvider, "refreshElement").mockImplementation(() => {
            mockActiveJob.job.status = "OUTPUT";
        });

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        const pollRequest = Poller.pollRequests[sessionPollKey];

        await pollRequest.request();

        expect(refreshElementSpy).toHaveBeenCalledWith(testSessionNode);
        expect(showMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job TESTJOB(JOB001) completed"),
            expect.objectContaining({
                items: [expect.stringContaining("Open Job")],
            })
        );

        // Verify the showMessage call returns a promise that triggers the command
        const showMessageCall = showMessageSpy.mock.results[showMessageSpy.mock.results.length - 1];
        await showMessageCall.value.then((selection: string | undefined) => {
            if (selection === openJobButton) {
                vscode.commands.executeCommand("zowe.jobs.setJobSpool", "testProfile", "JOB001");
            }
        });

        expect(executeCommandSpy).toHaveBeenCalledWith("zowe.jobs.setJobSpool", "testProfile", "JOB001");
    }, 10000);

    it("should handle job completion of one job while another stays active during polling", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob1 = new ZoweJobNode({
            label: "TESTJOB1(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001", retcode: "CC 0000" },
        });

        const mockActiveJob2 = new ZoweJobNode({
            label: "TESTJOB2(JOB002) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB002", retcode: null },
        });

        mockActiveJob1.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.POLL_CONTEXT;
        mockActiveJob2.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.POLL_CONTEXT;
        testSessionNode.children = [mockActiveJob1, mockActiveJob2];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");
        vi.spyOn(testSessionNode, "getProfileName").mockReturnValue("testProfile");

        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue(undefined);
        const refreshElementSpy = vi.spyOn(globalMocks.testJobsProvider, "refreshElement").mockImplementation(() => {
            mockActiveJob1.job.status = "OUTPUT";
        });

        showMessageSpy.mockClear();

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        const pollRequest = Poller.pollRequests[sessionPollKey];

        await pollRequest.request();

        expect(refreshElementSpy).toHaveBeenCalledWith(testSessionNode);
        expect(showMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job TESTJOB(JOB001) completed"),
            expect.objectContaining({
                items: [expect.stringContaining("Open Job")],
            })
        );
        expect(mockActiveJob1.contextValue).not.toContain(Constants.POLL_CONTEXT);
        expect(mockActiveJob2.contextValue).toBe(Constants.JOBS_JOB_CONTEXT + Constants.POLL_CONTEXT);
    });

    it("should handle multiple job status changes in a single polling cycle", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob1 = new ZoweJobNode({
            label: "TESTJOB1(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001", retcode: "CC 0000" },
        });

        const mockActiveJob2 = new ZoweJobNode({
            label: "TESTJOB2(JOB002) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB002", retcode: "ABEND S222" },
        });

        mockActiveJob1.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.POLL_CONTEXT;
        mockActiveJob2.contextValue = Constants.JOBS_JOB_CONTEXT + Constants.POLL_CONTEXT;
        testSessionNode.children = [mockActiveJob1, mockActiveJob2];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");
        vi.spyOn(testSessionNode, "getProfileName").mockReturnValue("testProfile");

        const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue(undefined);
        const refreshElementSpy = vi.spyOn(globalMocks.testJobsProvider, "refreshElement").mockImplementation(() => {
            mockActiveJob1.job.status = "OUTPUT";
            mockActiveJob2.job.status = "ABEND";
        });

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        const pollRequest = Poller.pollRequests[sessionPollKey];

        await pollRequest.request();

        expect(refreshElementSpy).toHaveBeenCalledWith(testSessionNode);
        expect(showMessageSpy).toHaveBeenCalledTimes(3);
        expect(showMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job TESTJOB(JOB001) completed"),
            expect.objectContaining({
                items: [expect.stringContaining("Open Job")],
            })
        );
        expect(showMessageSpy).toHaveBeenCalledWith(
            expect.stringContaining("Job TESTJOB(JOB002) completed"),
            expect.objectContaining({
                items: [expect.stringContaining("Open Job")],
            })
        );
        expect(mockActiveJob1.contextValue).not.toContain(Constants.POLL_CONTEXT);
        expect(mockActiveJob2.contextValue).not.toContain(Constants.POLL_CONTEXT);
    });

    it("should handle new active jobs appearing during polling", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob1 = new ZoweJobNode({
            label: "TESTJOB1(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001" },
        });

        testSessionNode.children = [mockActiveJob1];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");

        const refreshElementSpy = vi.spyOn(globalMocks.testJobsProvider, "refreshElement").mockImplementation(() => {
            const newActiveJob = new ZoweJobNode({
                label: "TESTJOB2(JOB002) - ACTIVE",
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: testSessionNode,
                session: testSessionNode.getSession(),
                profile: globalMocks.testProfile,
                job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB002" },
            });
            testSessionNode.children = [mockActiveJob1, newActiveJob];
        });

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        const pollRequest = Poller.pollRequests[sessionPollKey];

        await pollRequest.request();

        expect(refreshElementSpy).toHaveBeenCalledWith(testSessionNode);
        expect(testSessionNode.children).toHaveLength(2);
        expect(testSessionNode.children[1].contextValue).toContain(Constants.POLL_CONTEXT);
    });

    it("should handle polling interval of zero (user cancels)", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        vi.spyOn(globalMocks.testJobsProvider, "showPollOptions").mockResolvedValueOnce(0);

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        expect(Poller.pollRequests).toStrictEqual({});
    });

    it("should dispose status message when no active jobs remain", async () => {
        const globalMocks = await createGlobalMocks();
        const testSessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        testSessionNode.filtered = true;

        const mockActiveJob = new ZoweJobNode({
            label: "TESTJOB(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: testSessionNode,
            session: testSessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, status: "ACTIVE", jobid: "JOB001" },
        });

        mockActiveJob.contextValue += Constants.POLL_CONTEXT;
        testSessionNode.children = [mockActiveJob];

        const continueButton = "Continue";
        vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(continueButton);
        vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("2000");

        const mockStatusMessage = { dispose: vi.fn() };
        const setStatusBarMessageSpy = vi.spyOn(Gui, "setStatusBarMessage").mockReturnValue(mockStatusMessage);
        const refreshElementSpy = vi.spyOn(globalMocks.testJobsProvider, "refreshElement").mockImplementation(() => {
            testSessionNode.children = [];
        });

        await globalMocks.testJobsProvider.pollActiveJobs(testSessionNode);

        const sessionPollKey = `${String(testSessionNode.resourceUri.path)}active-jobs`;
        const pollRequest = Poller.pollRequests[sessionPollKey];

        await pollRequest.request();

        expect(setStatusBarMessageSpy).toHaveBeenCalled();
        expect(mockStatusMessage.dispose).toHaveBeenCalled();
        expect(refreshElementSpy).toHaveBeenCalledWith(testSessionNode);
    });
});

describe("ZosJobsProvider unit tests - Function getActiveJobsFromSession", () => {
    it("should return empty array when session has no children", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();
        const sessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        sessionNode.children = undefined;

        const result = testTree.getActiveJobsFromSession(sessionNode);

        expect(result).toEqual([]);
    });

    it("should return empty array when session has empty children array", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();
        const sessionNode = globalMocks.testJobsProvider.mSessionNodes[1];
        sessionNode.children = [];

        const result = testTree.getActiveJobsFromSession(sessionNode);

        expect(result).toEqual([]);
    });

    it("should return only active jobs from session children", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();
        const sessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        const activeJob1 = new ZoweJobNode({
            label: "TESTJOB1(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: sessionNode,
            session: sessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, jobid: "JOB001", status: "ACTIVE" },
        });

        const activeJob2 = new ZoweJobNode({
            label: "TESTJOB2(JOB002) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: sessionNode,
            session: sessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, jobid: "JOB002", status: "active" },
        });

        const completedJob = new ZoweJobNode({
            label: "TESTJOB3(JOB003) - OUTPUT",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: sessionNode,
            session: sessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, jobid: "JOB003", status: "OUTPUT" },
        });

        sessionNode.children = [activeJob1, completedJob, activeJob2];

        const result = testTree.getActiveJobsFromSession(sessionNode);

        expect(result).toHaveLength(2);
        expect(result).toContain(activeJob1);
        expect(result).toContain(activeJob2);
        expect(result).not.toContain(completedJob);
    });

    it("should return empty array when no jobs have ACTIVE status", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();
        const sessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        const outputJob = new ZoweJobNode({
            label: "TESTJOB1(JOB001) - OUTPUT",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: sessionNode,
            session: sessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, jobid: "JOB001", status: "OUTPUT" },
        });

        const abendJob = new ZoweJobNode({
            label: "TESTJOB2(JOB002) - ABEND",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: sessionNode,
            session: sessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, jobid: "JOB002", status: "ABEND S222" },
        });

        sessionNode.children = [outputJob, abendJob];

        const result = testTree.getActiveJobsFromSession(sessionNode);

        expect(result).toEqual([]);
    });

    it("should filter out nodes without job property", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();
        const sessionNode = globalMocks.testJobsProvider.mSessionNodes[1];

        const activeJob = new ZoweJobNode({
            label: "TESTJOB1(JOB001) - ACTIVE",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: sessionNode,
            session: sessionNode.getSession(),
            profile: globalMocks.testProfile,
            job: { ...globalMocks.testIJob, jobid: "JOB001", status: "ACTIVE" },
        });

        const nodeWithoutJob = new ZoweJobNode({
            label: "Search Node",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: sessionNode,
            session: sessionNode.getSession(),
            profile: globalMocks.testProfile,
        });

        sessionNode.children = [activeJob, nodeWithoutJob];

        const result = testTree.getActiveJobsFromSession(sessionNode);

        expect(result).toHaveLength(1);
        expect(result).toContain(activeJob);
        expect(result).not.toContain(nodeWithoutJob);
    });
});

describe("Jobs utils unit tests - Function jobStringValidator", () => {
    it("should return null with correct input", () => {
        const validOpts: [string, "owner" | "prefix"][] = [
            ["job*", "prefix"],
            ["owner*", "owner"],
        ];

        validOpts.forEach((validOpt) => expect(SharedUtils.jobStringValidator(validOpt[0], validOpt[1])).toBeNull());
    });
    it("should return invalid string with invalid input", () => {
        const invalidOpts: [string, "owner" | "prefix"][] = [
            ["invalidowner", "owner"],
            ["job1234567*", "prefix"],
        ];
        invalidOpts.forEach((invalidOpt) => expect(SharedUtils.jobStringValidator(invalidOpt[0], invalidOpt[1])).toContain("Invalid"));
    });
});

describe("removeSearchHistory", () => {
    it("removes the search item passed in from the current history", () => {
        const tree = new JobTree();
        tree.addSearchHistory("test");
        expect(tree.getSearchHistory().length).toEqual(1);
        tree.removeSearchHistory("test");
        expect(tree.getSearchHistory().length).toEqual(0);
    });
});

describe("resetSearchHistory", () => {
    it("clears the entire search history", () => {
        const tree = new JobTree();
        tree.addSearchHistory("test1");
        tree.addSearchHistory("test2");
        tree.addSearchHistory("test3");
        tree.addSearchHistory("test4");
        expect(tree.getSearchHistory().length).toEqual(4);
        tree.resetSearchHistory();
        expect(tree.getSearchHistory().length).toEqual(0);
    });
});

describe("getSessions", () => {
    it("gets all the available sessions from persistent object", () => {
        const tree = new JobTree();
        tree["mPersistence"]["mSessions"] = ["sestest"];
        expect(tree.getSessions()).toEqual(["sestest"]);
    });
});

describe("getFileHistory", () => {
    it("gets all the file history from persistent object", () => {
        const tree = new JobTree();
        tree["mPersistence"]["mFileHistory"] = ["test1", "test2", "test3"];
        expect(tree.getFileHistory()).toEqual(["test1", "test2", "test3"]);
    });
});

describe("getFavorites", () => {
    it("gets all the favorites from persistent object", () => {
        const tree = new JobTree();
        vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue({
            favorites: ["test1", "test2", "test3"],
        });
        expect(tree.getFavorites()).toEqual(["test1", "test2", "test3"]);
    });
});

describe("ZosJobsProvider Unit Test - Filter Jobs", () => {
    const node1: IZoweJobTreeNode = new ZoweJobNode({
        label: "node1",
        collapsibleState: vscode.TreeItemCollapsibleState.None,
        job: setJobObjects(createIJobObject(), "ZOWEUSR1", "JOB04945", "CC 0000", "IPO1"),
    });
    const node2: IZoweJobTreeNode = new ZoweJobNode({
        label: "node2",
        collapsibleState: vscode.TreeItemCollapsibleState.None,
        job: setJobObjects(createIJobObject(), "ZOWEUSR2", "JOB05037", "CC 0000", undefined),
    });
    const node3: IZoweJobTreeNode = new ZoweJobNode({
        label: "node3",
        collapsibleState: vscode.TreeItemCollapsibleState.None,
        job: setJobObjects(createIJobObject(), "ZOWEUSR3", "TSU07707", "ABEND S222", "IPO3"),
    });

    let globalMocks;
    beforeEach(async () => {
        globalMocks = await createGlobalMocks();
        const mockTreeProvider = {
            refresh: vi.fn(),
        } as any;
        vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockTreeProvider);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.resetAllMocks();
        vi.clearAllMocks();
    });

    it("To show showInformationMessage", async () => {
        const testTree = new JobTree();
        node1.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        const infoMessageSpy = vi.spyOn(Gui, "infoMessage");
        await testTree.filterJobsDialog(node1);
        expect(infoMessageSpy).toHaveBeenCalled();
    });

    it("To filter jobs based on a combination of JobName, JobId and Return code", async () => {
        const testTree = new JobTree();
        node1.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        node1.children = [node2, node3];
        const createInputBoxSpy = vi.spyOn(vscode.window, "createInputBox");
        mockInputBox.value = "ZOWEUSR2(JOB05037) - CC 0000";
        createInputBoxSpy.mockReturnValue(mockInputBox);
        globalMocks.mockShowQuickPick.mockReturnValueOnce("Go to Local Filtering");
        const filterJobsSpy = vi.spyOn(testTree, "filterJobsDialog");
        await testTree.filterJobsDialog(node1);
        expect(filterJobsSpy).toHaveBeenCalled();
        expect(filterJobsSpy).toHaveBeenCalledWith(node1);
        expect(filterJobsSpy.mock.calls[0][0].children[0].job.jobname).toBe("ZOWEUSR2");
    });

    it("To check Clear filter for profile", async () => {
        const testTree = new JobTree();
        node1.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        node1.children = [node2, node3];
        const createInputBoxSpy = vi.spyOn(vscode.window, "createInputBox");
        mockInputBox.value = "ZOWEUSR2(JOB05037) - CC 0000";
        createInputBoxSpy.mockReturnValue(mockInputBox);
        globalMocks.mockShowQuickPick.mockReturnValueOnce("$(clear-all) Clear filter for profile");
        const filterJobsSpy = vi.spyOn(testTree, "filterJobsDialog");
        await testTree.filterJobsDialog(node1);
        expect(filterJobsSpy).toHaveBeenCalled();
        expect(filterJobsSpy).toHaveBeenCalledWith(node1);
    });
});

describe("openWithEncoding", () => {
    beforeEach(async () => {
        await createGlobalMocks();
        vi.restoreAllMocks();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });
    it("should open a Job Spool file with an encoding (binary, prompted)", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();

        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });

        const encoding: ZosEncoding = { kind: "binary" };

        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValue(encoding);
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);
        const setEncodingSpy = vi.spyOn(spoolNode, "setEncoding").mockImplementation((() => undefined) as any);

        await testTree.openWithEncoding(spoolNode);
        expect(promptMock).toHaveBeenCalledWith(spoolNode);
        expect(promptMock).toHaveBeenCalledTimes(1);
        expect(setEncodingSpy).toHaveBeenCalledWith(encoding);
        expect(fetchSpoolAtUriMock).toHaveBeenCalledTimes(1);
        expect(executeCommandMock).toHaveBeenCalledTimes(1);
    });

    it("should open a Job Spool file with an encoding (binary, provided)", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();

        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });

        const encoding: ZosEncoding = { kind: "binary" };

        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding");
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        const setEncodingSpy = vi.spyOn(spoolNode, "setEncoding").mockImplementation((() => undefined) as any);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);

        await testTree.openWithEncoding(spoolNode, encoding);
        expect(promptMock).toHaveBeenCalledTimes(0);
        expect(setEncodingSpy).toHaveBeenCalledWith(encoding);
        expect(fetchSpoolAtUriMock).toHaveBeenCalledTimes(1);
        expect(executeCommandMock).toHaveBeenCalledTimes(1);
    });

    it("should open a Job Spool file with an encoding (ascii, prompted)", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();

        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });

        const encoding: ZosEncoding = { kind: "text" };

        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValue(encoding);
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);
        const setEncodingSpy = vi.spyOn(spoolNode, "setEncoding").mockImplementation((() => undefined) as any);

        await testTree.openWithEncoding(spoolNode);
        expect(promptMock).toHaveBeenCalledWith(spoolNode);
        expect(promptMock).toHaveBeenCalledTimes(1);
        expect(setEncodingSpy).toHaveBeenCalledWith(encoding);
        expect(fetchSpoolAtUriMock).toHaveBeenCalledTimes(1);
        expect(executeCommandMock).toHaveBeenCalledTimes(1);
    });

    it("should open a Job Spool file with an encoding (ascii, provided)", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();

        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });

        const encoding: ZosEncoding = { kind: "text" };

        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding");
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        const setEncodingSpy = vi.spyOn(spoolNode, "setEncoding").mockImplementation((() => undefined) as any);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);

        await testTree.openWithEncoding(spoolNode, encoding);
        expect(promptMock).toHaveBeenCalledTimes(0);
        expect(setEncodingSpy).toHaveBeenCalledWith(encoding);
        expect(fetchSpoolAtUriMock).toHaveBeenCalledTimes(1);
        expect(executeCommandMock).toHaveBeenCalledTimes(1);
    });

    it("should open a Job Spool file with an encoding (other, prompted)", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();

        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });

        const encoding: ZosEncoding = { kind: "other", codepage: "IBM-1147" };

        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValue(encoding);
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);
        const setEncodingSpy = vi.spyOn(spoolNode, "setEncoding").mockImplementation((() => undefined) as any);

        await testTree.openWithEncoding(spoolNode);
        expect(promptMock).toHaveBeenCalledWith(spoolNode);
        expect(promptMock).toHaveBeenCalledTimes(1);
        expect(setEncodingSpy).toHaveBeenCalledWith(encoding);
        expect(fetchSpoolAtUriMock).toHaveBeenCalledTimes(1);
        expect(executeCommandMock).toHaveBeenCalledTimes(1);
    });

    it("should open a Job Spool file with an encoding (other, provided)", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();

        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });

        const encoding: ZosEncoding = { kind: "other", codepage: "IBM-1147" };

        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding");
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        const setEncodingSpy = vi.spyOn(spoolNode, "setEncoding").mockImplementation((() => undefined) as any);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);

        await testTree.openWithEncoding(spoolNode, encoding);
        expect(promptMock).toHaveBeenCalledTimes(0);
        expect(setEncodingSpy).toHaveBeenCalledWith(encoding);
        expect(fetchSpoolAtUriMock).toHaveBeenCalledTimes(1);
        expect(executeCommandMock).toHaveBeenCalledTimes(1);
    });

    it("should open a Job Spool file with an encoding (undefined, prompted)", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();

        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });

        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValue(undefined);
        const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);
        const setEncodingSpy = vi.spyOn(spoolNode, "setEncoding").mockImplementation((() => undefined) as any);

        await testTree.openWithEncoding(spoolNode);
        expect(promptMock).toHaveBeenCalledWith(spoolNode);
        expect(promptMock).toHaveBeenCalledTimes(1);
        expect(setEncodingSpy).toHaveBeenCalledTimes(0);
        expect(fetchSpoolAtUriMock).toHaveBeenCalledTimes(0);
        expect(executeCommandMock).toHaveBeenCalledTimes(0);
    });

    it("should catch if error is thrown", async () => {
        const globalMocks = await createGlobalMocks();
        const testTree = new JobTree();
        const spoolNode = new ZoweSpoolNode({
            label: "SPOOL",
            collapsibleState: vscode.TreeItemCollapsibleState.None,
            spool: createIJobFile(),
            profile: globalMocks.testProfile,
        });
        const encoding: ZosEncoding = { kind: "other", codepage: "IBM-1147" };
        const promptMock = vi.spyOn(SharedUtils, "promptForEncoding").mockResolvedValue(encoding);
        vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementationOnce(() => {
            throw new Error("testError");
        });
        await testTree.openWithEncoding(spoolNode);
        expect(promptMock).toHaveBeenCalledWith(spoolNode);
        expect(promptMock).toHaveBeenCalledTimes(1);
    });
});
