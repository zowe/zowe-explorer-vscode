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
import * as zosmf from "@zowe/zosmf-for-zowe-sdk";
import { Logout } from "@zowe/core-for-zowe-sdk";
import {
    createISessionWithoutCredentials,
    createTreeView,
    createValidIProfile,
    createISession,
    createInstanceOfProfileInfo,
    createQuickPickItem,
    createQuickPickInstance,
    createConfigInstance,
    createConfigLoad,
    createTeamConfigMock,
    createUnsecureTeamConfigMock,
    createMockNode,
    createGetConfigMock,
} from "../../__mocks__/mockCreators/shared";
import { createDatasetSessionNode, createDatasetTree } from "../../__mocks__/mockCreators/datasets";
import {
    imperative,
    Gui,
    ZoweTreeNode,
    ZoweVsCodeExtension,
    IZoweTree,
    IZoweTreeNode,
    Validation,
    FileManagement,
    ProfilesCache,
    Sorting,
    AuthHandler,
    PersistenceSchemaEnum,
    ZoweExplorerZosmf,
} from "@zowe/zowe-explorer-api";
import { Profiles } from "../../../src/configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../../src/extending/ZoweExplorerApiRegister";
import { createUSSNode, createUSSSessionNode, createUSSTree } from "../../__mocks__/mockCreators/uss";
import { SettingsConfig } from "../../../src/configuration/SettingsConfig";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";
import { ZoweLocalStorage } from "../../../src/tools/ZoweLocalStorage";
import { SharedTreeProviders } from "../../../src/trees/shared/SharedTreeProviders";
import { UssFSProvider } from "../../../src/trees/uss/UssFSProvider";
import { JobFSProvider } from "../../../src/trees/job/JobFSProvider";
import { DatasetFSProvider } from "../../../src/trees/dataset/DatasetFSProvider";
import { Constants } from "../../../src/configuration/Constants";
import { Definitions } from "../../../src/configuration/Definitions";
import { AuthUtils } from "../../../src/utils/AuthUtils";
import { FilterDescriptor, FilterItem } from "../../../src/management/FilterManagement";
import { ZoweDatasetNode } from "../../../src/trees/dataset/ZoweDatasetNode";
import { USSTree } from "../../../src/trees/uss/USSTree";
import { ZoweExplorerExtender } from "../../../src/extending/ZoweExplorerExtender";

vi.mock("child_process");
vi.mock("fs");
vi.mock("fs-extra");
vi.mock("../../../src/tools/ZoweLogger");

vi.mock("vscode", async (importOriginal) => {
    const original: any = await importOriginal();
    return {
        ...original,
        Disposable: vi.fn(),
        workspace: {
            ...original.workspace,
            workspaceFolders: [
                {
                    uri: { fsPath: "projectPath/zowe.config.user.json", scheme: "file" },
                    name: "zowe.config.user.json",
                    index: 0,
                },
            ],
        },
        ConfigurationTarget: {
            Global: 1,
            Workspace: 2,
            WorkspaceFolder: 3,
        },
    };
});
function createGlobalMocks(): { [key: string]: any } {
    const newMocks = {
        log: imperative.Logger.getAppLogger(),
        mockShowInputBox: vi.fn(),
        mockGetConfiguration: vi.fn(),
        mockCreateQuickPick: createQuickPickInstance(),
        mockShowQuickPick: vi.fn(),
        mockShowInformationMessage: vi.fn(),
        mockShowErrorMessage: vi.fn(),
        mockLog: vi.fn(),
        mockDebug: vi.fn(),
        mockError: vi.fn(),
        mockConfigurationTarget: vi.fn(),
        mockCreateSessCfgFromArgs: vi.fn(),
        testProfile: createValidIProfile(),
        testTeamConfigProfile: createTeamConfigMock(),
        testUnsecureTeamConfigProfile: createUnsecureTeamConfigMock(),
        testUSSTree: null as any as USSTree,
        testNode: createMockNode("test", Constants.DS_SESSION_CONTEXT),
        testSession: createISession(),
        ProgressLocation: vi.fn().mockImplementation(() => {
            return {
                Notification: 15,
            };
        }),
        mockUrlInfo: {
            valid: true,
            protocol: "https",
            host: "fake.com",
            port: 143,
        },
        mockProfileInstance: null as any as Profiles,
        mockConfigInstance: createConfigInstance(),
        mockConfigLoad: null as any as typeof imperative.Config,
        FileSystemProvider: {
            createDirectory: vi.fn(),
        },
        mockZoweExplorerApi: vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi"),
        mockGetExplorerExtenderApi: vi.fn(),
        mockGetProfilesCache: vi.fn(),
    };
    newMocks.mockCreateSessCfgFromArgs.mockReturnValue(newMocks.testSession);
    newMocks.mockGetExplorerExtenderApi.mockReturnValue({
        getProfilesCache: newMocks.mockGetProfilesCache,
    });

    newMocks.mockZoweExplorerApi.mockReturnValue({
        onProfileUpdatedEmitter: new vscode.EventEmitter<imperative.IProfileLoaded>(),
        onProfileUpdatedEmitterEvent: vi.fn().mockReturnValue(new vscode.Disposable(vi.fn())),
        getExplorerExtenderApi: newMocks.mockGetExplorerExtenderApi,
    } as any);

    vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation(newMocks.FileSystemProvider.createDirectory);
    vi.spyOn(JobFSProvider.instance, "createDirectory").mockImplementation(newMocks.FileSystemProvider.createDirectory);
    vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation(newMocks.FileSystemProvider.createDirectory);

    vi.spyOn(vscode.window, "withProgress").mockImplementation((_progLocation, callback) => {
        const progress = {
            report: vi.fn(),
        };
        const token = {
            isCancellationRequested: false,
            onCancellationRequested: vi.fn(),
        };
        return callback(progress, token);
    });

    vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation(
        createGetConfigMock({
            "zowe.ds.default.sort": Sorting.DatasetSortOpts.Name,
            "zowe.jobs.default.sort": Sorting.JobSortOpts.Id,
            [Constants.SETTINGS_SECURE_CREDENTIALS_ENABLED]: false,
        })
    );

    vi.spyOn(vscode.window, "showInformationMessage").mockImplementation(newMocks.mockShowInformationMessage);
    vi.spyOn(vscode.window, "showInputBox").mockImplementation(newMocks.mockShowInputBox);
    vi.spyOn(ZoweLogger, "trace");
    vi.spyOn(vscode.window, "showErrorMessage").mockImplementation(newMocks.mockShowErrorMessage);
    vi.spyOn(Gui, "showQuickPick").mockImplementation(newMocks.mockShowQuickPick);

    vi.spyOn(Gui, "createQuickPick").mockReturnValue(newMocks.mockCreateQuickPick);
    vi.spyOn(zosmf.ZosmfSession, "createSessCfgFromArgs").mockImplementation(newMocks.mockCreateSessCfgFromArgs);
    vi.spyOn(vscode.window, "createTreeView").mockReturnValue({ onDidCollapseElement: vi.fn() } as any);
    vi.spyOn(vscode.workspace, "getConfiguration").mockImplementation(newMocks.mockGetConfiguration);

    vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue({ persistence: true });
    vi.spyOn(ZoweLocalStorage, "setValue").mockResolvedValue(undefined);
    newMocks.mockProfileInstance = new Profiles(newMocks.log);
    vi.spyOn(Profiles, "getInstance").mockReturnValue(newMocks.mockProfileInstance);
    newMocks.mockProfileInstance.allProfiles = [{ name: "sestest" }, { name: "profile1" }, { name: "profile2" }] as any;
    vi.spyOn(newMocks.mockProfileInstance, "getAllowedLoginMethod").mockReturnValue("prompt");
    vi.spyOn(newMocks.mockProfileInstance, "getProfileInfo").mockImplementation(() => {
        return createInstanceOfProfileInfo();
    });

    Object.defineProperty(imperative, "Config", { value: () => newMocks.mockConfigInstance, configurable: true });
    newMocks.mockConfigLoad = Object.defineProperty(imperative.Config, "load", {
        value: vi.fn(() => {
            return createConfigLoad();
        }),
        configurable: true,
    });
    vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({} as any);
    vi.spyOn(vscode.window, "showTextDocument").mockResolvedValue({} as any);

    vi.spyOn(ProfilesCache, "getProfileSessionWithVscProxy").mockImplementation((args: any) => args ?? newMocks.testSession);

    newMocks.testUSSTree = createUSSTree(undefined as any, [createUSSNode(newMocks.testSession, newMocks.testProfile)], createTreeView());

    return newMocks;
}

afterEach(() => {
    vi.clearAllMocks();
});

describe("Profiles Unit Tests - Function getProfileInfo", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const zoweDir = (require("@zowe/imperative") as typeof import("@zowe/imperative")).ConfigUtils.getZoweDir();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const realFs = require("fs") as typeof import("fs");
    let fsSpies: ReturnType<typeof vi.spyOn>[] = [];

    beforeAll(() => {
        // Disable Imperative mock to use real Config API
        vi.doUnmock("@zowe/imperative");
    });

    beforeEach(async () => {
        // Reset module cache and re-require the Profiles API in each test
        // below. This ensures that the tests cover static properties defined
        // at import time in the zowe-explorer-api package.
        vi.resetModules();
        vi.doMock("fs", () => import("../../__mocks__/fs"));
        fsSpies = [
            vi.spyOn(realFs, "existsSync").mockImplementation((p) => Boolean(p)),
            vi.spyOn(realFs, "readFileSync").mockImplementation(() => "{}" as any),
        ];
        const imperativeModule = await import("@zowe/imperative");
        vi.spyOn(imperativeModule.ConfigUtils, "readExtendersJson").mockReturnValue({ profileTypes: {} });
    });

    afterEach(() => {
        for (const spy of fsSpies) {
            spy.mockRestore();
        }
        fsSpies = [];
    });

    afterAll(() => {
        vi.doUnmock("fs");
        vi.restoreAllMocks();
    });

    it("should load profiles from both home directory and current directory", async () => {
        const { ProfilesCache, ...zeApi } = await import("@zowe/zowe-explorer-api");
        Object.defineProperty(zeApi.imperative.ProfileCredentials.prototype, "isSecured", { get: () => false });
        const profilesCache = new ProfilesCache(imperative.Logger.getAppLogger(), __dirname);
        const config = (await profilesCache.getProfileInfo()).getTeamConfig();
        expect(config.layers[0].path).toContain(__dirname);
        expect(config.layers[1].path).toContain(__dirname);
        expect(config.layers[2].path).toContain(zoweDir);
        expect(config.layers[3].path).toContain(zoweDir);
        expect(config.layers.map((layer) => layer.exists)).toEqual([true, true, true, true]);
    });

    it("should not load project profiles from same directory as global profiles", async () => {
        const { ProfilesCache, ...zeApi } = await import("@zowe/zowe-explorer-api");
        Object.defineProperty(zeApi.imperative.ProfileCredentials.prototype, "isSecured", { get: () => false });
        const profilesCache = new ProfilesCache(imperative.Logger.getAppLogger(), zoweDir);
        const config = (await profilesCache.getProfileInfo()).getTeamConfig();
        expect(config.layers[0].path).not.toContain(zoweDir);
        expect(config.layers[1].path).not.toContain(zoweDir);
        expect(config.layers.map((layer) => layer.exists)).toEqual([true, true, true, true]);
    });
});

describe("Profiles Unit Test - Function createInstance", () => {
    const mockWorkspaceFolders = vi.fn().mockReturnValue([]);

    beforeAll(async () => {
        // We need to create a persistent "vscode" mock that will apply for the
        // deferred requires in this test suite.
        const originalVscodeMock = await import("vscode");
        vi.doMock("vscode", () => {
            Object.defineProperty(originalVscodeMock.workspace, "workspaceFolders", {
                get: mockWorkspaceFolders,
                configurable: true,
            });
            return originalVscodeMock;
        });
        vi.doMock("@zowe/imperative");
        vi.doMock("fs", async () => {
            const actualFs = (await vi.importActual("fs")) as any;
            return {
                ...actualFs,
                existsSync: vi
                    .fn()
                    .mockImplementation((p) => p === "fakePath" || p === "projectPath/zowe.config.user.json" || actualFs.existsSync(p)),
            };
        });
    });

    beforeEach(() => {
        // Reset module cache and re-require the Profiles API in each test
        // below. This ensures that the tests cover static properties defined
        // at import time in the zowe-explorer-api package.
        vi.resetModules();
    });

    afterAll(() => {
        vi.restoreAllMocks();
    });

    it("should create instance when there is no workspace", async () => {
        mockWorkspaceFolders.mockClear().mockReturnValue([]);

        /* eslint-disable-next-line @typescript-eslint/no-var-requires */
        const { Profiles: testProfiles } = await import("../../../src/configuration/Profiles");
        vi.spyOn(testProfiles.prototype, "refresh").mockResolvedValueOnce(undefined);
        const profilesInstance = await testProfiles.createInstance(undefined);
        expect(mockWorkspaceFolders).toHaveBeenCalledTimes(1);
        expect(profilesInstance.cwd).toBeUndefined();
    });

    it("should create instance when there is empty workspace", async () => {
        mockWorkspaceFolders.mockClear().mockReturnValue([]);

        /* eslint-disable-next-line @typescript-eslint/no-var-requires */
        const { Profiles: testProfiles } = await import("../../../src/configuration/Profiles");
        vi.spyOn(testProfiles.prototype, "refresh").mockResolvedValueOnce(undefined);
        const profilesInstance = await testProfiles.createInstance(undefined);
        expect(mockWorkspaceFolders).toHaveBeenCalledTimes(1);
        expect(profilesInstance.cwd).toBeUndefined();
    });

    it("should create instance when there is non-empty workspace", async () => {
        mockWorkspaceFolders.mockClear().mockReturnValue([
            {
                uri: { fsPath: "fakePath", scheme: "file" },
            },
        ]);

        /* eslint-disable-next-line @typescript-eslint/no-var-requires */
        const { Profiles: testProfiles } = await import("../../../src/configuration/Profiles");
        const { FileManagement } = await import("@zowe/zowe-explorer-api");
        vi.spyOn(FileManagement, "getFullPath").mockImplementation((p) => p);
        vi.spyOn(testProfiles.prototype, "refresh").mockResolvedValueOnce(undefined);
        const profilesInstance = await testProfiles.createInstance(undefined);
        expect(mockWorkspaceFolders).toHaveBeenCalledTimes(1);
        expect(profilesInstance.cwd).toBe("fakePath");
    });

    it("Tests that createInstance catches error and logs it", async () => {
        const globalMocks = await createGlobalMocks();
        vi.spyOn(Profiles.prototype, "refresh").mockRejectedValueOnce(new Error("test error"));
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("");
        const errorSpy = vi.spyOn(ZoweLogger, "error");
        await expect(Profiles.createInstance(globalMocks.log)).resolves.not.toThrow();
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(Error("test error"));
        errorSpy.mockClear();
    });
});

describe("Profiles Unit Tests - Function createZoweSession", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            session: createISessionWithoutCredentials(),
            treeView: createTreeView(),
            testDatasetSessionNode: null as any as ZoweDatasetNode,
            testDatasetTree: null as any as IZoweTree<IZoweTreeNode>,
            quickPickItem: createQuickPickItem(),
            qpPlaceholder: 'Choose "Create new..." to define a new profile or select an existing profile to add to the Data Set Explorer',
        };
        newMocks.testDatasetSessionNode = createDatasetSessionNode(newMocks.session, globalMocks.mockProfileInstance);
        newMocks.testDatasetTree = createDatasetTree(newMocks.testDatasetSessionNode, newMocks.treeView);

        return newMocks;
    }

    beforeEach(() => {
        // Some tests queue quick pick values they never consume, so drop them before the next test.
        vi.restoreAllMocks();
    });

    it("Tests that createZoweSession presents correct message when escaping selection of quickpick", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const spy = vi.spyOn(Gui, "createQuickPick");
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(undefined);
        await Profiles.getInstance().createZoweSession(blockMocks.testDatasetTree);
        expect(spy).toHaveBeenCalled();
        expect(globalMocks.mockShowInformationMessage.mock.calls[0][0]).toBe("Profile selection has been cancelled.");
        expect(ZoweLogger.debug).toHaveBeenCalledWith("Profile selection has been cancelled.");
        spy.mockClear();
    });

    it.each([
        [PersistenceSchemaEnum.Dataset, "DATA SETS tree."],
        [PersistenceSchemaEnum.Job, "JOBS tree."],
        [PersistenceSchemaEnum.USS, "USS tree."],
    ])("Tests that createZoweSession sets quickpick title and placeholder for %s tree", async (treeType, expectedTreeLabel) => {
        createGlobalMocks();
        const showQuickPick = vi.fn();
        const hideQuickPick = vi.fn();
        const quickPick = {
            items: [],
            placeholder: "",
            title: "",
            show: showQuickPick,
            hide: hideQuickPick,
            ignoreFocusOut: false,
        } as any;

        vi.spyOn(Gui, "createQuickPick").mockReturnValue(quickPick);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(undefined);

        const treeProvider = {
            getTreeType: vi.fn().mockReturnValue(treeType),
            mSessionNodes: [],
            addSession: vi.fn(),
        } as any;

        await Profiles.getInstance().createZoweSession(treeProvider);

        expect(quickPick.title).toBe("Add Profile to Tree");
        expect(quickPick.placeholder).toContain("Create a New Team Configuration File");
        expect(quickPick.placeholder).toContain("Edit Team Configuration File");
        expect(quickPick.placeholder).toContain(expectedTreeLabel);
        expect(quickPick.ignoreFocusOut).toBe(true);
        expect(showQuickPick).toHaveBeenCalledTimes(1);
        expect(hideQuickPick).toHaveBeenCalledTimes(1);
    });

    it("Tests that createZoweSession runs successfully", async () => {
        const globalMocks = createGlobalMocks();
        const spyConfig = vi.spyOn(Profiles.getInstance(), "openConfigFile");
        vi.spyOn(Gui, "createQuickPick").mockReturnValue({
            show: vi.fn(),
            hide: vi.fn(),
            value: "test",
        } as any);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(new FilterDescriptor("Test"));
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValueOnce(createInstanceOfProfileInfo());
        vi.spyOn(Gui, "showInputBox").mockResolvedValue("test");

        await expect(Profiles.getInstance().createZoweSession(globalMocks.testUSSTree)).resolves.not.toThrow();
        expect(spyConfig).toHaveBeenCalled();
        spyConfig.mockClear();
    });

    it("Tests that createZoweSession catches error and logs it", async () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(Gui, "createQuickPick").mockReturnValue({
            show: vi.fn(),
            hide: vi.fn(),
            value: "test",
        } as any);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(new FilterDescriptor("Test"));
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockRejectedValueOnce(new Error("test error"));
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("");
        const errorSpy = vi.spyOn(ZoweLogger, "error");
        await expect(Profiles.getInstance().createZoweSession(globalMocks.testUSSTree)).resolves.not.toThrow();
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(Error("test error"));
        errorSpy.mockClear();
    });

    it("Tests that createZoweSession does not add the profile when the apply-to-all-trees prompt is cancelled", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const addSessionSpy = vi.spyOn(blockMocks.testDatasetTree, "addSession");
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(new FilterItem({ text: "sestest" }));
        vi.spyOn(Profiles, "handleChangeForAllTrees").mockResolvedValueOnce(undefined);
        await Profiles.getInstance().createZoweSession(blockMocks.testDatasetTree);
        expect(addSessionSpy).not.toHaveBeenCalled();
        expect(globalMocks.mockShowInformationMessage.mock.calls[0][0]).toBe("Profile selection has been cancelled.");
    });

    it("Tests that createZoweSession adds the profile with the answer from the apply-to-all-trees prompt", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);
        const addSessionSpy = vi.spyOn(blockMocks.testDatasetTree, "addSession");
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValueOnce(new FilterItem({ text: "sestest" }));
        vi.spyOn(Profiles, "handleChangeForAllTrees").mockResolvedValueOnce(false);
        await Profiles.getInstance().createZoweSession(blockMocks.testDatasetTree);
        expect(addSessionSpy).toHaveBeenCalledWith({ sessionName: "sestest", addToAllTrees: false });
    });
});

describe("Profiles Unit Tests - Function editZoweConfigFile", () => {
    it("Tests that editZoweConfigFile presents correct message when escaping selection of quickpick", async () => {
        const globalMocks = createGlobalMocks();

        const spy = vi.spyOn(Gui, "showQuickPick");
        spy.mockResolvedValueOnce(undefined);
        await Profiles.getInstance().editZoweConfigFile();
        expect(spy).toHaveBeenCalled();
        expect(globalMocks.mockShowInformationMessage.mock.calls[0][0]).toBe("Operation cancelled");
        spy.mockClear();
    });
    it("Tests that editZoweConfigFile opens correct file when Global is selected", async () => {
        const globalMocks = createGlobalMocks();

        const spyQuickPick = vi.spyOn(Gui, "showQuickPick");
        spyQuickPick.mockResolvedValueOnce("Global: in the Zowe home directory" as any);
        vi.spyOn(FileManagement, "getZoweDir").mockReturnValue("file://globalPath/.zowe");
        const spyOpenFile = vi.spyOn(globalMocks.mockProfileInstance, "openConfigFile");
        await Profiles.getInstance().editZoweConfigFile();
        expect(spyQuickPick).toHaveBeenCalled();
        expect(spyOpenFile).toHaveBeenCalledWith("file://globalPath/.zowe/zowe.config.json");
        spyQuickPick.mockClear();
        spyOpenFile.mockClear();
    });
    it("Tests that editZoweConfigFile opens correct file when only Global config available", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.mockConfigLoad.load.mockResolvedValueOnce({
            layers: [
                {
                    path: "globalPath",
                    exists: true,
                    properties: undefined,
                    global: true,
                    user: false,
                },
            ],
        } as any);
        const spyOpenFile = vi.spyOn(globalMocks.mockProfileInstance, "openConfigFile");
        await Profiles.getInstance().editZoweConfigFile();
        expect(spyOpenFile).toHaveBeenCalledWith("globalPath");
        spyOpenFile.mockClear();
    });
    it("Tests that editZoweConfigFile opens correct file when Project is selected", async () => {
        const globalMocks = createGlobalMocks();

        const spyQuickPick = vi.spyOn(Gui, "showQuickPick");
        spyQuickPick.mockResolvedValueOnce("Project: in the current working directory" as any);
        const spyOpenFile = vi.spyOn(globalMocks.mockProfileInstance, "openConfigFile");
        await Profiles.getInstance().editZoweConfigFile();
        expect(spyQuickPick).toHaveBeenCalled();
        expect(spyOpenFile).toHaveBeenCalledWith("file://projectPath/zowe.config.user.json");
        spyQuickPick.mockClear();
        spyOpenFile.mockClear();
    });
    it("Tests that editZoweConfigFile opens correct file when only Project config available", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.mockConfigLoad.load.mockResolvedValueOnce({
            layers: [
                {
                    path: "projectPath",
                    exists: true,
                    properties: undefined,
                    global: false,
                    user: true,
                },
            ],
        } as any);
        const spyOpenFile = vi.spyOn(globalMocks.mockProfileInstance, "openConfigFile");
        await Profiles.getInstance().editZoweConfigFile();
        expect(spyOpenFile).toHaveBeenCalledWith("projectPath");
        spyOpenFile.mockClear();
    });
});

describe("Profiles Unit Tests - Function createZoweSchema", () => {
    function createBlockMocks(globalMocks) {
        const newMocks = {
            session: createISessionWithoutCredentials(),
            treeView: createTreeView(),
            testDatasetSessionNode: null as any as ZoweDatasetNode,
            testDatasetTree: null as any as IZoweTree<IZoweTreeNode>,
            quickPickItem: createQuickPickItem(),
            mockWsFolder: null,
            qpPlaceholder: 'Choose "Create new..." to define a new profile or select an existing profile to add to the Data Set Explorer',
        };
        newMocks.testDatasetSessionNode = createDatasetSessionNode(newMocks.session, globalMocks.mockProfileInstance);
        newMocks.testDatasetTree = createDatasetTree(newMocks.testDatasetSessionNode, newMocks.treeView);
        vi.spyOn(imperative.ConfigUtils, "getZoweDir").mockReturnValue("file://globalPath/.zowe");

        vi.spyOn(ZoweVsCodeExtension, "workspaceRoot", "get").mockReturnValue({
            uri: { fsPath: "projectPath/zowe.config.user.json" } as any,
            name: "zowe.config.user.json",
            index: 0,
        });
        // Removes any loaded config
        imperative.ImperativeConfig.instance.loadedConfig = undefined as any;

        return newMocks;
    }

    afterAll(() => {
        vi.restoreAllMocks();
    });
    it("Tests that createZoweSchema presents correct message when escaping selection of config location prompt", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const spy = vi.spyOn(Gui, "showQuickPick");
        spy.mockResolvedValueOnce(undefined);
        await globalMocks.mockProfileInstance.createZoweSchema(blockMocks.testDatasetTree);
        expect(spy).toHaveBeenCalled();
        expect(globalMocks.mockShowInformationMessage.mock.calls[0][0]).toBe("Operation cancelled");
        spy.mockClear();
    });
    it("Tests that createZoweSchema completes successfully", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const zeapiCreateSpy = vi.spyOn(ZoweVsCodeExtension, "createTeamConfiguration");
        await globalMocks.mockProfileInstance.createZoweSchema(blockMocks.testDatasetTree);
        expect(zeapiCreateSpy).toHaveBeenCalled();
        zeapiCreateSpy.mockClear();
    });
    it("Tests that createZoweSchema catches and handles thrown error", async () => {
        const globalMocks = createGlobalMocks();
        const blockMocks = createBlockMocks(globalMocks);

        const zeapiCreateSpy = vi.spyOn(ZoweVsCodeExtension, "createTeamConfiguration").mockRejectedValue(new Error("fake error"));
        const spyZoweConfigError = vi.spyOn(ZoweExplorerExtender, "showZoweConfigError");
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("Show config");
        await globalMocks.mockProfileInstance.createZoweSchema(blockMocks.testDatasetTree);
        expect(spyZoweConfigError).toHaveBeenCalled();
        zeapiCreateSpy.mockClear();
        spyZoweConfigError.mockClear();
    });
});
describe("Profiles Unit Tests - function getProfileIcon", () => {
    it("should retrieve the profile icon successfully", () => {
        const privateProfile = Profiles.getInstance() as any;
        expect(
            privateProfile.getProfileIcon([
                {
                    global: "test",
                },
                {
                    user: "test",
                },
            ])
        ).toEqual(["$(home)", "$(folder)"]);
    });
});

describe("Profiles Unit Tests - function promptCredentials", () => {
    it("should return the user credentials", async () => {
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            isSecured: () => false,
        } as any);
        vi.spyOn(ZoweVsCodeExtension, "updateCredentials").mockResolvedValue({
            profile: {
                user: "test",
                password: "12345",
            } as imperative.IProfile,
        } as imperative.IProfileLoaded);
        vi.spyOn(Profiles.getInstance(), "updateProfilesArrays").mockImplementation((() => undefined) as any);
        await expect(Profiles.getInstance().promptCredentials("secure_config_props")).resolves.toEqual(["test", "12345"]);
    });

    it("should omit the 'leave blank' hint from the prompts when re-prompting", async () => {
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            isSecured: () => false,
        } as any);
        const updateCredentialsSpy = vi.spyOn(ZoweVsCodeExtension, "updateCredentials").mockResolvedValue({
            profile: {
                user: "test",
                password: "12345",
            } as imperative.IProfile,
        } as imperative.IProfileLoaded);
        vi.spyOn(Profiles.getInstance(), "updateProfilesArrays").mockImplementation((() => undefined) as any);
        await Profiles.getInstance().promptCredentials("secure_config_props", true);
        const opts = updateCredentialsSpy.mock.calls[0][0];
        expect(opts.userInputBoxOptions?.prompt).toBe("Enter the user name for the secure_config_props connection.");
        expect(opts.passwordInputBoxOptions?.prompt).toBe("Enter the password for the secure_config_props connection.");
    });

    it("should include the 'leave blank to cancel' hint in the prompts when not re-prompting", async () => {
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            isSecured: () => false,
        } as any);
        const updateCredentialsSpy = vi.spyOn(ZoweVsCodeExtension, "updateCredentials").mockResolvedValue({
            profile: {
                user: "test",
                password: "12345",
            } as imperative.IProfile,
        } as imperative.IProfileLoaded);
        vi.spyOn(Profiles.getInstance(), "updateProfilesArrays").mockImplementation((() => undefined) as any);
        await Profiles.getInstance().promptCredentials("secure_config_props");
        const opts = updateCredentialsSpy.mock.calls[0][0];
        expect(opts.userInputBoxOptions?.prompt).toBe("Enter the user name for the secure_config_props connection. Leave blank to cancel.");
        expect(opts.passwordInputBoxOptions?.prompt).toBe("Enter the password for the secure_config_props connection. Leave blank to cancel.");
    });

    it("Tests that promptCredentials catches error and logs it", async () => {
        const globalMocks = await createGlobalMocks();
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockRejectedValueOnce(new Error("test error"));
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("");
        const errorSpy = vi.spyOn(ZoweLogger, "error");
        await expect(Profiles.getInstance().promptCredentials(globalMocks.testProfile)).resolves.not.toThrow();
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(Error("test error"));
        errorSpy.mockClear();
    });
});

describe("Profiles Unit Tests - function getDeleteProfile", () => {
    it("should return the list of profiles cached excluding the now deleted profile", async () => {
        const privateProfile = Profiles.getInstance() as any;
        Object.defineProperty(Profiles.getInstance(), "allProfiles", {
            value: [
                {
                    name: "test1",
                    user: "test1",
                    password: "123",
                    message: "",
                    type: "",
                    failNotFound: false,
                } as imperative.IProfileLoaded,
                {
                    name: "test2",
                    user: "test2",
                    password: "123",
                    message: "",
                    type: "",
                    failNotFound: false,
                } as imperative.IProfileLoaded,
            ],
            configurable: true,
        });
        vi.spyOn(Gui, "showQuickPick").mockResolvedValue("test2" as any);
        await expect(privateProfile.getDeleteProfile()).resolves.toEqual({
            name: "test2",
            user: "test2",
            password: "123",
            message: "",
            type: "",
            failNotFound: false,
        });
    });
    it("should show a message saying 'No profiles available'", async () => {
        const privateProfile = Profiles.getInstance() as any;
        Object.defineProperty(Profiles.getInstance(), "allProfiles", {
            value: [],
            configurable: true,
        });
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        await expect(privateProfile.getDeleteProfile()).resolves.toEqual(undefined);
        expect(showMessageSpy).toHaveBeenCalledWith("No profiles available");
    });
    it("should show a message saying 'Operation Cancelled'", async () => {
        const privateProfile = Profiles.getInstance() as any;
        Object.defineProperty(Profiles.getInstance(), "allProfiles", {
            value: [
                {
                    name: "test1",
                    user: "test1",
                    password: "123",
                    message: "",
                    type: "",
                    failNotFound: false,
                } as imperative.IProfileLoaded,
                {
                    name: "test2",
                    user: "test2",
                    password: "123",
                    message: "",
                    type: "",
                    failNotFound: false,
                } as imperative.IProfileLoaded,
            ],
            configurable: true,
        });
        const showMessageSpy = vi.spyOn(Gui, "showMessage");
        vi.spyOn(Gui, "showQuickPick").mockResolvedValue(undefined);
        await expect(privateProfile.getDeleteProfile()).resolves.toEqual(undefined);
        expect(showMessageSpy).toHaveBeenCalledWith("Operation cancelled");
    });
});

describe("Profiles Unit Tests - function validateProfile", () => {
    function createBlockMocks() {
        createGlobalMocks();
        const newMocks = {
            profilesForValidation: [] as Validation.IValidationProfile[],
            getStatusSpy: vi.fn(),
        };

        Object.defineProperty(Profiles.getInstance(), "profilesForValidation", {
            get: () => newMocks.profilesForValidation,
            configurable: true,
        });
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValueOnce({
            getStatus: newMocks.getStatusSpy,
        } as never);

        return newMocks;
    }

    it("should return an object with profile validation status if validated profiles exist", async () => {
        const blockMocks = createBlockMocks();
        blockMocks.profilesForValidation.push({
            name: "test1",
            status: "active",
        });
        await expect(
            Profiles.getInstance().validateProfiles({
                name: "test1",
                message: "",
                type: "",
                failNotFound: false,
            })
        ).resolves.toEqual({
            name: "test1",
            status: "active",
        });
        expect(blockMocks.getStatusSpy).not.toHaveBeenCalled();
    });
    it("should return an object with profile validation status of 'active' from session status if validated profiles does not exist", async () => {
        const blockMocks = createBlockMocks();
        blockMocks.getStatusSpy.mockResolvedValue("active");
        await expect(
            Profiles.getInstance().validateProfiles({
                name: "test1",
                message: "",
                type: "",
                failNotFound: false,
            })
        ).resolves.toEqual({
            name: "test1",
            status: "active",
        });
        expect(blockMocks.getStatusSpy).toHaveBeenCalledTimes(1);
    });
    it("should fire onProfileValidated when the profile is validated as 'active'", async () => {
        const blockMocks = createBlockMocks();
        blockMocks.getStatusSpy.mockResolvedValue("active");
        const validatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter, "fire");
        const invalidatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter, "fire");
        const profile = { name: "test1", message: "", type: "", failNotFound: false };
        await Profiles.getInstance().validateProfiles(profile);
        expect(validatedSpy).toHaveBeenCalledTimes(1);
        expect(validatedSpy).toHaveBeenCalledWith(profile);
        expect(invalidatedSpy).not.toHaveBeenCalled();
    });
    it("should not fire onProfileValidated when the profile was already validated as 'active'", async () => {
        const blockMocks = createBlockMocks();
        blockMocks.profilesForValidation.push({ name: "test1", status: "active" });
        const validatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter, "fire");
        await Profiles.getInstance().validateProfiles({ name: "test1", message: "", type: "", failNotFound: false });
        expect(validatedSpy).not.toHaveBeenCalled();
    });
    it("should fire onProfileInvalidated when the profile is validated as 'inactive'", async () => {
        const blockMocks = createBlockMocks();
        blockMocks.getStatusSpy.mockResolvedValue("inactive");
        const validatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter, "fire");
        const invalidatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter, "fire");
        const profile = { name: "test1", message: "", type: "", failNotFound: false };
        await Profiles.getInstance().validateProfiles(profile);
        expect(invalidatedSpy).toHaveBeenCalledTimes(1);
        expect(invalidatedSpy).toHaveBeenCalledWith(profile);
        expect(validatedSpy).not.toHaveBeenCalled();
    });
    it("should fire onProfileInvalidated when getStatus fails and the error is not resolved", async () => {
        const blockMocks = createBlockMocks();
        blockMocks.getStatusSpy.mockImplementation(() => {
            throw new Error("failed to validate profile");
        });
        vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(false);
        const invalidatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter, "fire");
        const profile = { name: "test1", message: "", type: "", failNotFound: false };
        await Profiles.getInstance().validateProfiles(profile);
        expect(invalidatedSpy).toHaveBeenCalledWith(profile);
    });
    it("should return an object with profile validation status of 'inactive' from session status if validated profiles does not exist", async () => {
        const blockMocks = createBlockMocks();
        blockMocks.getStatusSpy.mockResolvedValue("inactive");
        await expect(
            Profiles.getInstance().validateProfiles({
                name: "test1",
                message: "",
                type: "",
                failNotFound: false,
            })
        ).resolves.toEqual({
            name: "test1",
            status: "inactive",
        });
        expect(blockMocks.getStatusSpy).toHaveBeenCalledTimes(1);
    });
    it("should handle the error if call to getStatus fails", async () => {
        const blockMocks = createBlockMocks();
        const testError = new Error("failed to validate profile");
        blockMocks.getStatusSpy.mockImplementation(() => {
            throw testError;
        });
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling");
        const profile = {
            name: "test1",
            message: "",
            type: "",
            failNotFound: false,
        };
        await Profiles.getInstance().validateProfiles(profile);
        expect(errorHandlingSpy).toHaveBeenCalledWith(testError, { profile });
    });
    it("should retry checkCurrentProfile if errorHandling returns true", async () => {
        createGlobalMocks();
        const profilesForValidation: Validation.IValidationProfile[] = [];
        const getStatusSpy = vi.fn();
        Object.defineProperty(Profiles.getInstance(), "profilesForValidation", {
            get: () => profilesForValidation,
            set: (value) => {
                profilesForValidation.length = 0;
                profilesForValidation.push(...value);
            },
            configurable: true,
        });
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValueOnce({
            getStatus: getStatusSpy,
        } as never);
        const testError = new Error("failed to validate profile");
        const testProfile = {
            name: "test1",
            message: "",
            type: "",
            failNotFound: false,
        };
        getStatusSpy.mockImplementation(() => {
            throw testError;
        });
        vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(true);
        profilesForValidation.push({ name: "test1", status: "unverified" });
        const checkCurrentProfileSpy = vi.spyOn(Profiles.getInstance(), "checkCurrentProfile").mockResolvedValue({
            name: "test1",
            status: "active",
        });
        await expect(Profiles.getInstance().validateProfiles(testProfile)).resolves.toEqual({
            name: "test1",
            status: "active",
        });
        expect(checkCurrentProfileSpy).toHaveBeenCalledWith(testProfile);
    });
    it("should return an object with profile validation status of 'unverified' from session status if validated profiles doesn't exist", async () => {
        createBlockMocks();
        await expect(
            Profiles.getInstance().validateProfiles({
                name: "test1",
                message: "",
                type: "",
                failNotFound: false,
            })
        ).resolves.toEqual({
            name: "test1",
            status: "unverified",
        });
    });
});

describe("Profiles Unit Tests - function deleteProfile", () => {
    it("should delete profile", async () => {
        const globalMocks = createGlobalMocks();

        const datasetSessionNode = createDatasetSessionNode(globalMocks.testSession, globalMocks.testProfile);
        const datasetTree = createDatasetTree(datasetSessionNode, globalMocks.testProfile);
        const ussSessionNode = [createUSSSessionNode(globalMocks.testSession, globalMocks.testProfile)];
        const ussTree = createUSSTree([], ussSessionNode);

        vi.spyOn(datasetTree, "getFileHistory").mockReturnValue(["[SESTEST]: TEST.LIST"]);
        vi.spyOn(ussTree, "getFileHistory").mockReturnValue(["[SESTEST]: /u/test/test.txt"]);

        const testNode = new (ZoweTreeNode as any)("test", vscode.TreeItemCollapsibleState.None, undefined);
        testNode.setProfileToChoice(globalMocks.testProfile);
        testNode.contextValue = "session server";

        vi.spyOn(SettingsConfig, "setDirectValue").mockImplementation((() => undefined) as any);

        // mock DS call to vs code settings
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce({
            persistence: true,
            favorites: ["test"],
            history: [],
            sessions: ["test", "test1", "test2"],
            fileHistory: ["[TEST]: TEST.LIST"],
            searchHistory: ["TEST.*"],
            "zowe.ds.default.sort": Sorting.DatasetSortOpts.Name,
            "zowe.jobs.default.sort": Sorting.JobSortOpts.Id,
        });

        // mock USS call to vs code settings
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce({
            persistence: true,
            favorites: ["test"],
            history: [],
            sessions: ["test", "test1", "test2"],
            fileHistory: ["[TEST]: /u/test/test.txt"],
            searchHistory: ["/u/test"],
            "zowe.ds.default.sort": Sorting.DatasetSortOpts.Name,
            "zowe.jobs.default.sort": Sorting.JobSortOpts.Id,
        });

        // mock Jobs call to vs code settings
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce({
            persistence: true,
            favorites: ["test"],
            history: [],
            sessions: ["test", "test1", "test2"],
            fileHistory: ["TEST"],
            searchHistory: ["Owner:TEST Prefix:*"],
            "zowe.ds.default.sort": Sorting.DatasetSortOpts.Name,
            "zowe.jobs.default.sort": Sorting.JobSortOpts.Id,
        });

        await expect(Profiles.getInstance().deleteProfile(datasetTree)).resolves.not.toThrow();
    });

    it("Tests that deleteProfile catches error and logs it", async () => {
        const globalMocks = await createGlobalMocks();
        const datasetSessionNode = createDatasetSessionNode(globalMocks.testSession, globalMocks.testProfile);

        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockRejectedValueOnce(new Error("test error"));
        vi.spyOn(Profiles.getInstance(), "getDeleteProfile").mockResolvedValue(globalMocks.testProfile);
        vi.spyOn(Profiles.getInstance(), "getProfileFromConfig").mockImplementation(Profiles.getInstance().getProfileInfo as any);
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("");

        const errorSpy = vi.spyOn(ZoweLogger, "error");
        await expect(Profiles.getInstance().deleteProfile(datasetSessionNode)).resolves.not.toThrow();
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(Error("test error"));
        errorSpy.mockClear();
    });
});

describe("Profiles Unit Tests - function profileHasSecureToken", () => {
    const globalMocks = createGlobalMocks();

    const environmentSetup = (globalMocks): void => {
        globalMocks.testProfile.profile.password = null;
        globalMocks.testProfile.profile.tokenType = "";
        Object.defineProperty(Profiles.getInstance(), "profilesForValidation", {
            value: [
                {
                    name: "sestest",
                    message: "",
                    type: "",
                    status: "active",
                    failNotFound: false,
                },
            ],
            configurable: true,
        });
        Object.defineProperty(Profiles.getInstance(), "profilesValidationSetting", {
            value: [
                {
                    name: "otherSestest",
                    setting: false,
                },
            ],
            configurable: true,
        });
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValueOnce(imperative.SessConstants.AUTH_TYPE_TOKEN);
    };

    beforeEach(() => {
        vi.clearAllMocks();
        environmentSetup(globalMocks);
    });

    it("should extract parent profiles", async () => {
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: "test4" });
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: () => "profiles.test1.profiles.test2.profiles.test3",
                    },
                    secure: {
                        secureFields: () => ["test1.test2.test3"],
                    },
                },
            }),
            isSecured: () => true,
        } as any);
        vi.spyOn(Profiles.getInstance(), "getDefaultProfile").mockReturnValue({} as any);
        expect((Profiles.getInstance() as any).profileHasSecureToken("test1.test2.test3")).toBeTruthy();
    });

    it("should return false when no secure fields match any profile paths", async () => {
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: { getDefaultProfile: () => null } });
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: () => "profiles.test1.profiles.test2",
                    },
                    secure: {
                        secureFields: () => ["someother.field.tokenValue"],
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test2" });
        expect(result).toBeFalsy();
    });

    it("should return true when base profile has secure token", async () => {
        const mockBaseProfile = { name: "base" };
        Object.defineProperty(Constants, "PROFILES_CACHE", {
            value: { getDefaultProfile: () => mockBaseProfile },
        });

        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: (name) => {
                            if (name === "base") return "profiles.base";
                            return "profiles.test1.profiles.test2";
                        },
                    },
                    secure: {
                        secureFields: () => ["profiles.base.properties.tokenValue"],
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test2" });
        expect(result).toBeTruthy();
    });

    it("should return false when profile has user and password in secure properties even if base profile has secure token", async () => {
        const mockBaseProfile = { name: "base" };
        Object.defineProperty(Constants, "PROFILES_CACHE", {
            value: { getDefaultProfile: () => mockBaseProfile },
        });

        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: (name) => {
                            if (name === "base") return "profiles.base";
                            return "profiles.test1.profiles.test2";
                        },
                    },
                    secure: {
                        secureFields: () => ["profiles.base.properties.tokenValue"],
                        securePropsForProfile: (name) => {
                            if (name === "test2") return ["user", "password"];
                            return [];
                        },
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test2" });
        expect(result).toBeFalsy();
    });

    it("should return false when profile object has user and password in secure array even if base profile has secure token", async () => {
        const mockBaseProfile = { name: "base" };
        Object.defineProperty(Constants, "PROFILES_CACHE", {
            value: { getDefaultProfile: () => mockBaseProfile },
        });

        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: (name) => {
                            if (name === "base") return "profiles.base";
                            return "profiles.test1.profiles.test2";
                        },
                    },
                    secure: {
                        secureFields: () => ["profiles.base.properties.tokenValue"],
                        securePropsForProfile: () => [],
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({
            name: "test2",
            secure: ["user", "password"],
        });
        expect(result).toBeFalsy();
    });

    it("should handle empty secure fields array", async () => {
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: { getDefaultProfile: () => null } });
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: () => "profiles.test1.profiles.test2",
                    },
                    secure: {
                        secureFields: () => [],
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test2" });
        expect(result).toBeFalsy();
    });

    it("should handle complex nested profile hierarchy", async () => {
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: { getDefaultProfile: () => null } });
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: () => "profiles.level1.profiles.level2.profiles.level3.profiles.level4",
                    },
                    secure: {
                        secureFields: () => ["profiles.level1.profiles.level2.properties.tokenValue", "other.field"],
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "level4" });
        expect(result).toBeTruthy();
    });

    it("should not include duplicate paths in allPaths array", async () => {
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: { getDefaultProfile: () => null } });
        const secureFieldsSpy = vi.fn().mockReturnValue(["profiles.test1.properties.tokenValue"]);

        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: () => "profiles.test1.profiles.test1", // duplicate segment
                    },
                    secure: {
                        secureFields: secureFieldsSpy,
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test1" });

        // Should still work correctly even with duplicate segments
        expect(result).toBeTruthy();
        expect(secureFieldsSpy).toHaveBeenCalledTimes(1);
    });

    it("should handle base profile when it matches an existing path", async () => {
        const mockBaseProfile = { name: "test1" };
        Object.defineProperty(Constants, "PROFILES_CACHE", {
            value: { getDefaultProfile: () => mockBaseProfile },
        });

        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                api: {
                    profiles: {
                        getProfilePathFromName: (name) => {
                            if (name === "test1") return "profiles.test1";
                            return "profiles.test1.profiles.test2";
                        },
                    },
                    secure: {
                        secureFields: () => ["profiles.test1.properties.tokenValue"],
                    },
                },
            }),
            isSecured: () => true,
        } as any);

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test2" });
        expect(result).toBeTruthy();
    });

    it("should return false when session type from profile is basic auth", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReset().mockReturnValueOnce(imperative.SessConstants.AUTH_TYPE_BASIC);
        const getProfileInfoSpy = vi.spyOn(Profiles.getInstance(), "getProfileInfo");

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test2" });
        expect(result).toBeFalsy();
        expect(getProfileInfoSpy).not.toHaveBeenCalled();
    });

    it("should return false when session type from profile is certificate auth", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReset().mockReturnValueOnce(imperative.SessConstants.AUTH_TYPE_CERT_PEM);
        const getProfileInfoSpy = vi.spyOn(Profiles.getInstance(), "getProfileInfo");

        const result = await (Profiles.getInstance() as any).profileHasSecureToken({ name: "test2" });
        expect(result).toBeFalsy();
        expect(getProfileInfoSpy).not.toHaveBeenCalled();
    });
});

describe("Profiles Unit Tests - function checkCurrentProfile", () => {
    const environmentSetup = (globalMocks): void => {
        globalMocks.testProfile.profile.password = null;
        globalMocks.testProfile.profile.tokenType = "";
        Object.defineProperty(Profiles.getInstance(), "profilesForValidation", {
            value: [
                {
                    name: "sestest",
                    message: "",
                    type: "",
                    status: "active",
                    failNotFound: false,
                },
            ],
            configurable: true,
        });
        Object.defineProperty(Profiles.getInstance(), "profilesValidationSetting", {
            value: [
                {
                    name: "otherSestest",
                    setting: false,
                },
            ],
            configurable: true,
        });
    };

    const setupProfilesCheck = (globalMocks, autoStore: boolean = true): void => {
        vi.spyOn(Profiles.getInstance(), "getDefaultProfile").mockReturnValue({ name: "base" } as any);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                properties: {
                    profiles: {
                        sestest: { ...globalMocks.testProfile.profile, secure: [] },
                        base: {
                            type: "base",
                            host: "test",
                            port: 1443,
                            rejectUnauthorized: false,
                            name: "base",
                            tokenType: "",
                            secure: [],
                        },
                    },
                },
                api: {
                    profiles: {
                        getProfilePathFromName: () => "sestest",
                    },
                    secure: {
                        secureFields: () => [],
                    },
                },
                autoStore,
            }),
            isSecured: () => true,
            getAllProfiles: () => [],
        } as any);
        vi.spyOn(Profiles.getInstance(), "getLoadedProfConfig").mockResolvedValue(globalMocks.testProfile);
        vi.spyOn(Profiles.getInstance(), "getPropsForProfile").mockResolvedValue([]);
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: Profiles.getInstance(), configurable: true });
    };

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: null }, isUsingApiml: vi.fn() } as any);
    });
    it("should show as active in status of profile using basic auth", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        globalMocks.mockCreateSessCfgFromArgs.mockImplementation((args: any) => new imperative.Session(args));
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
        expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
    });
    it("should succeed without error when autoStore property is missing", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks, undefined);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
        expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
    });
    it("should show as active in status of profile using token auth", async () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "token" }, isUsingApiml: vi.fn() } as any);
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin").mockResolvedValueOnce(true);
        vi.spyOn(Profiles.getInstance(), "loadNamedProfile").mockReturnValueOnce(globalMocks.testProfile);
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
        expect(ssoLoginSpy).toHaveBeenCalledTimes(1);
    });
    it("should show as unverified in status of profile", async () => {
        const globalMocks = createGlobalMocks();
        setupProfilesCheck(globalMocks);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "unverified", name: "sestest" });
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "unverified" });
    });
    it("should show as inactive in status of profile", async () => {
        const globalMocks = createGlobalMocks();
        setupProfilesCheck(globalMocks);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "inactive", name: "sestest" });
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" }, isUsingApiml: vi.fn() } as any);
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "inactive" });
    });
    it("should show as unverified if using basic auth and has expired password", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockImplementation((() => undefined) as any);
        vi.spyOn(Profiles.getInstance(), "promptCredentials").mockRejectedValueOnce(new Error("Failed to login"));
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "unverified" });
        expect(errorHandlingSpy).toHaveBeenCalledTimes(1);
    });
    it("should show as unverified if using token auth and is logged out or has expired token", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockImplementation((() => undefined) as any);
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "token" }, isUsingApiml: vi.fn() } as any);
        vi.spyOn(Profiles.getInstance(), "ssoLogin").mockRejectedValue(false);
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "unverified" });
        expect(errorHandlingSpy).toHaveBeenCalledTimes(1);
    });
    it.each([imperative.SessConstants.AUTH_TYPE_TOKEN, imperative.SessConstants.AUTH_TYPE_BEARER])(
        "should use SSO login instead of prompting for credentials if no credentials are stored and authOrder starts with %s",
        async (authType) => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({
                ISession: { type: null, authTypeOrder: [authType, "basic"] },
                isUsingApiml: vi.fn(),
            } as any);
            vi.spyOn(imperative.AuthOrder, "addCredsToSession").mockImplementation((() => undefined) as any);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin").mockResolvedValueOnce(true);
            const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials");
            vi.spyOn(Profiles.getInstance(), "loadNamedProfile").mockReturnValueOnce(globalMocks.testProfile);

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(ssoLoginSpy).toHaveBeenCalledTimes(1);
            expect(promptCredentialsSpy).not.toHaveBeenCalled();
        }
    );
    it("should show as inactive if no credentials are stored, authOrder starts with token, and SSO login is unsuccessful", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({
            ISession: { type: null, authTypeOrder: ["token", "basic"] },
            isUsingApiml: vi.fn(),
        } as any);
        vi.spyOn(imperative.AuthOrder, "addCredsToSession").mockImplementation((() => undefined) as any);
        vi.spyOn(Profiles.getInstance(), "ssoLogin").mockResolvedValueOnce(false);
        vi.spyOn(Profiles.getInstance(), "loadNamedProfile").mockReturnValueOnce(globalMocks.testProfile);
        const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials");

        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "inactive" });
        expect(promptCredentialsSpy).not.toHaveBeenCalled();
    });
    it("should prompt for credentials if no credentials are stored and authOrder does not start with token or bearer", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({
            ISession: { type: null, authTypeOrder: ["basic", "token"] },
            isUsingApiml: vi.fn(),
        } as any);
        vi.spyOn(imperative.AuthOrder, "addCredsToSession").mockImplementation((() => undefined) as any);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin");
        const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);

        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
        expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
        expect(ssoLoginSpy).not.toHaveBeenCalled();
    });
    describe("token auth detection via APIML and allowedLoginMethod", () => {
        const mockTokenType = (tokenType?: string): void => {
            vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({ getTokenTypeName: () => tokenType } as any);
        };
        const mockSession = (type: string | null, isUsingApiml: boolean): void => {
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({
                ISession: { type },
                isUsingApiml: vi.fn().mockReturnValue(isUsingApiml),
            } as any);
            vi.spyOn(imperative.AuthOrder, "addCredsToSession").mockImplementation((() => undefined) as any);
        };

        it("should use SSO login if allowedLoginMethod is apiml-basic", async () => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            mockTokenType("apimlAuthenticationToken");
            mockSession(null, true);
            vi.spyOn(Profiles.getInstance(), "getAllowedLoginMethod").mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin").mockResolvedValueOnce(true);
            const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials");
            vi.spyOn(Profiles.getInstance(), "loadNamedProfile").mockReturnValueOnce(globalMocks.testProfile);

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(ssoLoginSpy).toHaveBeenCalledTimes(1);
            expect(promptCredentialsSpy).not.toHaveBeenCalled();
        });

        it("should prompt for credentials if the session has no auth type and profile does not have a secure token, even if using APIML", async () => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            mockTokenType("apimlAuthenticationToken");
            mockSession(null, true);
            vi.spyOn(Profiles.getInstance(), "profileHasSecureToken").mockResolvedValue(false);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin");
            const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
            expect(ssoLoginSpy).not.toHaveBeenCalled();
        });

        it("should not use SSO login if the session is using basic auth, even if a token type exists and the session is using APIML", async () => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            mockTokenType("apimlAuthenticationToken");
            mockSession(imperative.SessConstants.AUTH_TYPE_BASIC, true);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin");
            const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials");

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(ssoLoginSpy).not.toHaveBeenCalled();
            expect(promptCredentialsSpy).not.toHaveBeenCalled();
        });

        it("should still use SSO login if the session is using token auth and is not using APIML", async () => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            mockTokenType("jwtToken");
            mockSession(imperative.SessConstants.AUTH_TYPE_TOKEN, false);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin").mockResolvedValueOnce(true);
            vi.spyOn(Profiles.getInstance(), "loadNamedProfile").mockReturnValueOnce(globalMocks.testProfile);

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(ssoLoginSpy).toHaveBeenCalledTimes(1);
        });

        it("should prompt for credentials if the session has no auth type and a token type exists but the session is not using APIML", async () => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            mockTokenType("jwtToken");
            mockSession(null, false);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin");
            const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
            expect(ssoLoginSpy).not.toHaveBeenCalled();
        });

        it("should not use SSO login or prompt for credentials if allowedLoginMethod is direct basic and credentials are present", async () => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            mockTokenType("apimlAuthenticationToken");
            mockSession(imperative.SessConstants.AUTH_TYPE_BASIC, true);
            vi.spyOn(Profiles.getInstance(), "getAllowedLoginMethod").mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_BASIC);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin");
            const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials");

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(ssoLoginSpy).not.toHaveBeenCalled();
            expect(promptCredentialsSpy).not.toHaveBeenCalled();
        });

        it("should prompt for credentials if allowedLoginMethod is direct basic and credentials are not present", async () => {
            const globalMocks = createGlobalMocks();
            environmentSetup(globalMocks);
            setupProfilesCheck(globalMocks);
            mockTokenType("apimlAuthenticationToken");
            mockSession(null, true);
            delete globalMocks.testProfile.profile.user;
            delete globalMocks.testProfile.profile.password;
            vi.spyOn(Profiles.getInstance(), "getAllowedLoginMethod").mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_BASIC);
            vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
            const ssoLoginSpy = vi.spyOn(Profiles.getInstance(), "ssoLogin");
            const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);

            await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
            expect(ssoLoginSpy).not.toHaveBeenCalled();
            expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
        });
    });

    it("should throw an error if the session provided does not implement isUsingApiml", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "token" }, isUsingApiml: undefined } as any);
        vi.spyOn(Profiles.getInstance(), "ssoLogin").mockRejectedValue(false);
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).rejects.toThrow(
            "The session provided to checkCurrentProfile has no isUsingApiml function. " +
                "The extension providing the session must be updated to implement isUsingApiml() on the session object"
        );
    });
    it("should not prompt for password if a valid private key is provided", async () => {
        const globalMocks = await createGlobalMocks();
        setupProfilesCheck(globalMocks);
        vi.spyOn(Profiles.getInstance(), "getPropsForProfile").mockImplementationOnce(Profiles.getInstance().getProfileInfo as any);
        vi.spyOn(AuthUtils, "isUsingTokenAuth").mockResolvedValueOnce(false);
        vi.spyOn(Profiles.getInstance(), "getProfileSetting").mockResolvedValue({} as Validation.IValidationProfile);
        const promptSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockImplementationOnce(Profiles.getInstance().getProfileInfo as any);

        await Profiles.getInstance().checkCurrentProfile({
            name: "sestest",
            profile: {
                type: "ssh",
                host: "test",
                port: 22,
                user: "test",
                name: "testName",
                privateKey: "/path/to/private/key",
            },
            type: "ssh",
            message: "",
            failNotFound: false,
        });
        expect(promptSpy).not.toHaveBeenCalled();
    });
    it("should prompt for password if a private key is not provided", async () => {
        const globalMocks = await createGlobalMocks();
        setupProfilesCheck(globalMocks);
        vi.spyOn(Profiles.getInstance(), "getPropsForProfile").mockImplementationOnce(Profiles.getInstance().getProfileInfo as any);
        vi.spyOn(AuthUtils, "isUsingTokenAuth").mockResolvedValueOnce(false);
        vi.spyOn(Profiles.getInstance(), "getProfileSetting").mockResolvedValue({} as Validation.IValidationProfile);
        const promptSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockImplementationOnce(Profiles.getInstance().getProfileInfo as any);

        await Profiles.getInstance().checkCurrentProfile({
            name: "sestest",
            profile: {
                type: "ssh",
                host: "test",
                port: 22,
                user: "test",
                name: "testName",
            },
            type: "ssh",
            message: "",
            failNotFound: false,
        });
        expect(promptSpy).toHaveBeenCalled();
    });
    it("should prompt for password if a private key is provided but type is not ssh", async () => {
        const globalMocks = await createGlobalMocks();
        setupProfilesCheck(globalMocks);
        vi.spyOn(Profiles.getInstance(), "getPropsForProfile").mockImplementationOnce(Profiles.getInstance().getProfileInfo as any);
        vi.spyOn(AuthUtils, "isUsingTokenAuth").mockResolvedValueOnce(false);
        vi.spyOn(Profiles.getInstance(), "getProfileSetting").mockResolvedValue({} as Validation.IValidationProfile);
        const promptSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockImplementationOnce(Profiles.getInstance().getProfileInfo as any);

        await Profiles.getInstance().checkCurrentProfile({
            name: "sestest",
            profile: {
                type: "base",
                host: "test",
                port: 22,
                user: "test",
                name: "testName",
                privateKey: "/path/to/private/key",
            },
            type: "base",
            message: "",
            failNotFound: false,
        });
        expect(promptSpy).toHaveBeenCalled();
    });
    it("should show as unverified if profiles fail to load", async () => {
        const globalMocks = await createGlobalMocks();
        setupProfilesCheck(globalMocks);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockRejectedValue(new Error("test error"));
        vi.spyOn(Profiles.getInstance(), "getPropsForProfile").mockImplementation(Profiles.getInstance().getProfileInfo as any);
        vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("");
        const errorSpy = vi.spyOn(ZoweLogger, "error");
        vi.spyOn(AuthHandler, "getSessFromProfile").mockImplementation(() => {
            throw new Error("test error");
        });
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile)).resolves.toEqual({ name: "sestest", status: "unverified" });
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(Error("test error"));
        errorSpy.mockClear();
    });
    it("should show as active in status of profile using certificate auth", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testProfile = {
            name: "sestest",
            profile: {
                type: "zosmf",
                host: "test",
                port: 1443,
                certFile: "test",
                certKeyFile: "test",
                rejectUnauthorized: false,
                name: "testName",
            },
            type: "zosmf",
            message: "",
            failNotFound: false,
        };
        vi.spyOn(Profiles.getInstance(), "isCertFileValid").mockReturnValueOnce(true);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "cert-pem" }, isUsingApiml: vi.fn() } as any);
        await expect(Profiles.getInstance().checkCurrentProfile(testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
    });
    describe("certificate validation", () => {
        let testProfile: imperative.IProfileLoaded;
        let commonApi: ZoweExplorerZosmf.CommonApi;

        beforeEach(() => {
            const globalMocks = createGlobalMocks();
            setupProfilesCheck(globalMocks);
            testProfile = createValidIProfile();
            testProfile.profile = {
                ...testProfile.profile,
                user: undefined,
                password: undefined,
                certFile: "test.cert",
                certKeyFile: "test.key",
            };
            commonApi = new ZoweExplorerZosmf.CommonApi(testProfile);
            vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue(commonApi);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue(
                Object.assign(new imperative.Session({ type: imperative.SessConstants.AUTH_TYPE_CERT_PEM }), {
                    isUsingApiml: vi.fn().mockReturnValue(false),
                })
            );
            vi.spyOn(Profiles.getInstance(), "isCertFileValid").mockReturnValue(true);
            vi.spyOn(commonApi, "getStatus");
            vi.spyOn(Gui, "withProgress");
            vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter, "fire");
            vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter, "fire");
        });

        const expectValidationStatus = async (status: "active" | "inactive" | "unverified"): Promise<void> => {
            const profiles = Profiles.getInstance();
            const validity = {
                active: Validation.ValidationType.VALID,
                inactive: Validation.ValidationType.INVALID,
                unverified: Validation.ValidationType.UNVERIFIED,
            };
            const register = ZoweExplorerApiRegister.getInstance();

            await expect(profiles.checkCurrentProfile(testProfile)).resolves.toEqual({ name: testProfile.name, status });

            expect(commonApi.getStatus).toHaveBeenCalledExactlyOnceWith(testProfile, testProfile.type);
            expect(Gui.withProgress).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({ location: vscode.ProgressLocation.Notification, title: "Validating sestest Profile." }),
                expect.any(Function)
            );
            expect(profiles.validProfile).toBe(validity[status]);
            expect(profiles.profilesForValidation).toEqual([{ name: testProfile.name, status }]);
            expect(register.onProfileValidatedEmitter.fire).toHaveBeenCalledTimes(status === "active" ? 1 : 0);
            expect(register.onProfileInvalidatedEmitter.fire).toHaveBeenCalledTimes(status === "inactive" ? 1 : 0);
            if (status === "active") {
                expect(register.onProfileValidatedEmitter.fire).toHaveBeenCalledWith(testProfile);
            } else if (status === "inactive") {
                expect(register.onProfileInvalidatedEmitter.fire).toHaveBeenCalledWith(testProfile);
            }
        };

        const expectDisabledValidation = async (): Promise<void> => {
            const profiles = Profiles.getInstance();
            profiles.profilesValidationSetting = [{ name: testProfile.name, setting: false }];

            await expect(profiles.checkCurrentProfile(testProfile)).resolves.toEqual({ name: testProfile.name, status: "unverified" });

            expect(profiles.validProfile).toBe(Validation.ValidationType.UNVERIFIED);
            expect(profiles.profilesForValidation).toEqual([{ name: testProfile.name, status: "unverified" }]);
            expect(commonApi.getStatus).not.toHaveBeenCalled();
            expect(Gui.withProgress).not.toHaveBeenCalled();
            expect(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter.fire).not.toHaveBeenCalled();
            expect(ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter.fire).not.toHaveBeenCalled();
        };

        describe("PEM files", () => {
            it("reports active from getStatus", async () => {
                vi.spyOn(commonApi, "getStatus").mockResolvedValueOnce("active");

                await expectValidationStatus("active");
            });

            it("reports inactive when the server rejects the certificate", async () => {
                const error = new Error("Certificate rejected by server");
                vi.spyOn(commonApi, "getStatus").mockRejectedValueOnce(error);
                const errorHandlingSpy = vi.spyOn(AuthUtils, "errorHandling").mockResolvedValue(false);

                await expectValidationStatus("inactive");

                expect(errorHandlingSpy).toHaveBeenCalledExactlyOnceWith(error, { profile: testProfile });
            });

            it("reports inactive from getStatus with authOrder", async () => {
                testProfile.profile.authOrder = "cert-pem,basic";
                vi.spyOn(commonApi, "getStatus").mockResolvedValueOnce("inactive");

                await expectValidationStatus("inactive");
            });

            it("reports unverified from getStatus with authOrder", async () => {
                testProfile.profile.authOrder = "cert-pem,basic";
                vi.spyOn(commonApi, "getStatus").mockResolvedValueOnce("unverified");

                await expectValidationStatus("unverified");
            });

            it("remains unverified without requests or events when validation is disabled with authOrder", async () => {
                testProfile.profile.authOrder = "cert-pem,basic";
                await expectDisabledValidation();
            });

            it("reuses a successful validation without another request or duplicate event", async () => {
                const profiles = Profiles.getInstance();
                vi.spyOn(commonApi, "getStatus").mockResolvedValue("active");

                await profiles.checkCurrentProfile(testProfile);
                await expect(profiles.checkCurrentProfile(testProfile)).resolves.toEqual({ name: testProfile.name, status: "active" });

                expect(commonApi.getStatus).toHaveBeenCalledTimes(1);
                expect(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter.fire).toHaveBeenCalledExactlyOnceWith(testProfile);
                expect(profiles.profilesForValidation).toEqual([{ name: testProfile.name, status: "active" }]);
            });
        });

        describe("OS keychain", () => {
            beforeEach(() => {
                testProfile.profile.certFile = undefined;
                testProfile.profile.certKeyFile = undefined;
                testProfile.profile.certAccount = "test-account";
            });

            it("reports active from getStatus", async () => {
                vi.spyOn(commonApi, "getStatus").mockResolvedValueOnce("active");

                await expectValidationStatus("active");

                expect(Profiles.getInstance().isCertFileValid).not.toHaveBeenCalled();
            });

            it("reports inactive from getStatus", async () => {
                vi.spyOn(commonApi, "getStatus").mockResolvedValueOnce("inactive");

                await expectValidationStatus("inactive");
            });

            it("remains unverified without requests or events when validation is disabled", async () => {
                await expectDisabledValidation();
            });
        });
    });

    it("should show as active in status of profile using certificate auth and open cert wizard if cert is not valid", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testProfile = {
            name: "sestest",
            profile: {
                type: "zosmf",
                host: "test",
                port: 1443,
                rejectUnauthorized: false,
                name: "testName",
                allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM,
            },
            type: "zosmf",
            message: "",
            failNotFound: false,
        };
        Profiles.getInstance().allProfiles = [testProfile];
        vi.spyOn(Profiles.getInstance(), "isCertFileValid").mockReturnValueOnce(false);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        vi.spyOn(Profiles.getInstance(), "promptCertificate").mockResolvedValue({ cert: "cool", certKey: "dog", action: "save" });
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "cert-pem" }, isUsingApiml: vi.fn() } as any);
        await expect(Profiles.getInstance().checkCurrentProfile(testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
    });

    it("should return inactive if using cert auth but the cert wizard returns no response", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testProfile = {
            name: "sestest",
            profile: {
                type: "zosmf",
                host: "test",
                port: 1443,
                rejectUnauthorized: false,
                name: "testName",
                allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM,
            },
            type: "zosmf",
            message: "",
            failNotFound: false,
        };
        Profiles.getInstance().allProfiles = [testProfile];
        vi.spyOn(Profiles.getInstance(), "isCertFileValid").mockReturnValueOnce(false);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        vi.spyOn(Profiles.getInstance(), "promptCertificate").mockResolvedValue(undefined);
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "cert-pem" }, isUsingApiml: vi.fn() } as any);
        const invalidatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter, "fire");
        await expect(Profiles.getInstance().checkCurrentProfile(testProfile)).resolves.toEqual({ name: "sestest", status: "inactive" });
        expect(invalidatedSpy).toHaveBeenCalledWith(testProfile);
    });

    it("should show as unverified and not fire onProfileValidated for cert profile when validation is disabled", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        Object.defineProperty(Profiles.getInstance(), "profilesValidationSetting", {
            value: [
                {
                    name: "sestest",
                    setting: false,
                },
            ],
            configurable: true,
        });
        const testProfile = {
            name: "sestest",
            profile: {
                type: "zosmf",
                host: "test",
                port: 1443,
                certFile: "test",
                certKeyFile: "test",
                rejectUnauthorized: false,
                name: "testName",
            },
            type: "zosmf",
            message: "",
            failNotFound: false,
        };
        vi.spyOn(Profiles.getInstance(), "isCertFileValid").mockReturnValueOnce(true);
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "cert-pem" }, isUsingApiml: vi.fn() } as any);
        const validatedSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter, "fire");

        await expect(Profiles.getInstance().checkCurrentProfile(testProfile)).resolves.toEqual({ name: "sestest", status: "unverified" });
        expect(validatedSpy).not.toHaveBeenCalled();
    });

    it("should show as inactive in status of profile using invalid certificate auth", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testProfile = {
            name: "sestest",
            profile: {
                type: "zosmf",
                host: "test",
                port: 1443,
                certFile: "test",
                certKeyFile: "test",
                rejectUnauthorized: false,
                name: "testName",
            },
            type: "zosmf",
            message: "",
            failNotFound: false,
        };
        vi.spyOn(Profiles.getInstance(), "isCertFileValid").mockReturnValueOnce(false);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "inactive", name: "sestest" });
        await expect(Profiles.getInstance().checkCurrentProfile(testProfile)).resolves.toEqual({ name: "sestest", status: "inactive" });
    });
    it("should skip certificate file checks for profile using certificate auth loaded from OS keychain", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testProfile = {
            name: "sestest",
            profile: {
                type: "zosmf",
                host: "test",
                port: 1443,
                certAccount: "test",
                rejectUnauthorized: false,
                name: "testName",
            },
            type: "zosmf",
            message: "",
            failNotFound: false,
        };
        const isCertFileValidSpy = vi.spyOn(Profiles.getInstance(), "isCertFileValid");
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "cert-pem" }, isUsingApiml: vi.fn() } as any);
        await expect(Profiles.getInstance().checkCurrentProfile(testProfile)).resolves.toEqual({ name: "sestest", status: "active" });
        expect(isCertFileValidSpy).not.toHaveBeenCalled();
    });

    it("To check updated autoStore value", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testNode = new (ZoweTreeNode as any)(
            "test",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                properties: {
                    autoStore: false,
                },
                set: vi.fn(),
                delete: vi.fn(),
                save: vi.fn(),
            }),
            getAllProfiles: vi.fn(),
            mergeArgsForProfile: vi.fn(),
        } as any);
        vi.spyOn(Profiles.prototype as any, "profileHasSecureToken").mockResolvedValue(false);
        const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);
        testNode.tooltip = "Auto Store: true\n";
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile, testNode)).resolves.toEqual({
            name: "sestest",
            status: "active",
        });
        expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
        expect(testNode.tooltip).toContain("Auto Store: false");
    });

    it("To check updated Config File Location", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testNode = new (ZoweTreeNode as any)(
            "test",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );

        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                properties: {
                    autoStore: false,
                },
                set: vi.fn(),
                delete: vi.fn(),
                save: vi.fn(),
            }),
            layers: [
                {
                    path: "file://projectPath/zowe.config.user.json",
                    exists: true,
                    properties: undefined,
                    global: false,
                    user: true,
                },
                {
                    path: "file://globalPath/.zowe/zowe.config.json",
                    exists: true,
                    properties: undefined,
                    global: true,
                    user: false,
                },
            ],
            getAllProfiles: vi.fn(),
            mergeArgsForProfile: vi.fn(),
        } as any);
        vi.spyOn(Profiles.prototype as any, "profileHasSecureToken").mockResolvedValue(false);
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);
        testNode.tooltip = "Auto Store: true\nConfig File: Global";
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile, testNode)).resolves.toEqual({
            name: "sestest",
            status: "active",
        });
        expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
        expect(testNode.tooltip).toContain("Config File: Global");
    });

    it("To check updated Secure Credentials value", async () => {
        const globalMocks = createGlobalMocks();
        environmentSetup(globalMocks);
        setupProfilesCheck(globalMocks);
        const testNode = new (ZoweTreeNode as any)(
            "test",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );
        vi.spyOn(Profiles.getInstance(), "validateProfiles").mockResolvedValue({ status: "active", name: "sestest" });
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => ({
                properties: {
                    autoStore: false,
                },
                set: vi.fn(),
                delete: vi.fn(),
                save: vi.fn(),
            }),
            getAllProfiles: vi.fn(),
            mergeArgsForProfile: vi.fn(),
        } as any);
        vi.spyOn(Profiles.prototype as any, "profileHasSecureToken").mockResolvedValue(false);
        const promptCredentialsSpy = vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValueOnce(["sestest", "12345"]);
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(true);
        testNode.tooltip = "Auto Store: true\nSecure Credentials Enabled: false";
        await expect(Profiles.getInstance().checkCurrentProfile(globalMocks.testProfile, testNode)).resolves.toEqual({
            name: "sestest",
            status: "active",
        });
        expect(promptCredentialsSpy).toHaveBeenCalledTimes(1);
        expect(testNode.tooltip).toContain("Auto Store: false");
        expect(testNode.tooltip).toContain("Secure Credentials Enabled: true");
    });
});

describe("Profiles Unit Tests - function getProfileSetting", () => {
    it("should retrive the profile with a status of unverified", async () => {
        const globalMocks = createGlobalMocks();
        Object.defineProperty(Profiles.getInstance(), "profilesValidationSetting", {
            value: [
                {
                    name: "sestest",
                    setting: false,
                },
                {
                    name: "sestest2",
                    setting: false,
                },
            ],
            configurable: true,
        });
        Object.defineProperty(Profiles.getInstance(), "profilesForValidation", {
            value: [
                {
                    name: "sestest",
                    message: "",
                    type: "",
                    status: "active",
                    failNotFound: false,
                },
                {
                    name: "sestest",
                    message: "",
                    type: "",
                    status: "unverified",
                    failNotFound: false,
                },
            ],
            configurable: true,
        });

        await expect(Profiles.getInstance().getProfileSetting(globalMocks.testProfile)).resolves.toEqual({
            name: "sestest",
            status: "unverified",
        });
    });
});

describe("Profiles Unit Tests - function disableValidationContext", () => {
    it("should disable validation context and return updated node", async () => {
        const globalMocks = createGlobalMocks();
        const testNode = new (ZoweTreeNode as any)(
            "test",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );

        // Mimic scenario for toggling validation (branch 1)
        testNode.contextValue = Constants.VALIDATE_SUFFIX;
        await Profiles.getInstance().disableValidationContext(testNode);
        expect(testNode.contextValue).toContain(Constants.NO_VALIDATE_SUFFIX);

        // Mimic scenario where validation is already disabled, but function was called again (branch 2)
        const prevContext = testNode.contextValue;
        await Profiles.getInstance().disableValidationContext(testNode);
        expect(prevContext).toBe(testNode.contextValue);
    });

    it("should append the noValidate suffix when the node has no validation suffix yet", async () => {
        createGlobalMocks();
        const testNode = createMockNode("test", Constants.DS_SESSION_CONTEXT);
        Profiles.getInstance().disableValidationContext(testNode);
        expect(testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
    });

    it("should strip a stale validation status from the context value", async () => {
        createGlobalMocks();
        const testNode = createMockNode("test", Constants.DS_SESSION_CONTEXT + "_Active");
        Profiles.getInstance().disableValidationContext(testNode);
        expect(testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
    });

    it("should strip the unverified suffix from the context value", () => {
        createGlobalMocks();
        const testNode = createMockNode("test", Constants.DS_SESSION_CONTEXT + Constants.UNVERIFIED_CONTEXT);
        Profiles.getInstance().disableValidationContext(testNode);
        expect(testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
    });
});

describe("Profiles Unit Tests - function enableValidationContext", () => {
    it("should enable validation context and return updated node", async () => {
        const globalMocks = createGlobalMocks();
        const testNode = new (ZoweTreeNode as any)(
            "test",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );
        // Mimic scenario for toggling validation (branch 1)
        testNode.contextValue = Constants.NO_VALIDATE_SUFFIX;
        await Profiles.getInstance().enableValidationContext(testNode);
        expect(testNode.contextValue).toContain(Constants.VALIDATE_SUFFIX);

        // Mimic scenario where validation is already enabled, but function was called again (branch 2)
        const prevContext = testNode.contextValue;
        await Profiles.getInstance().enableValidationContext(testNode);
        expect(prevContext).toBe(testNode.contextValue);
    });

    it("should strip the unverified suffix from the context value", () => {
        createGlobalMocks();
        const testNode = createMockNode("test", Constants.DS_SESSION_CONTEXT + Constants.UNVERIFIED_CONTEXT);
        Profiles.getInstance().enableValidationContext(testNode);
        expect(testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.VALIDATE_SUFFIX);
    });
});

describe("Profiles Unit Tests - function ssoLogin", () => {
    let testNode;
    let globalMocks;
    beforeEach(() => {
        vi.restoreAllMocks();
        globalMocks = createGlobalMocks();
        testNode = new (ZoweTreeNode as any)(
            "fake",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );
        testNode.profile.profile.password = undefined;
        testNode.profile.profile.user = "fake";
        Object.defineProperty(Profiles.getInstance(), "allProfiles", {
            value: [
                {
                    name: "fake",
                },
            ],
            configurable: true,
        });
        Object.defineProperty(AuthUtils, "isProfileUsingBasicAuth", { value: vi.fn(), configurable: true });
        vi.spyOn(Gui, "showMessage").mockImplementation(vi.fn());
    });
    it("should perform an SSOLogin successfully while fetching the base profile", async () => {
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => imperative.SessConstants.TOKEN_TYPE_APIML,
            login: () => "ajshdlfkjshdalfjhas",
        } as never);
        vi.spyOn(Profiles.getInstance() as any, "updateBaseProfileFileLogin").mockImplementation((() => undefined) as any);
        await expect(Profiles.getInstance().ssoLogin(testNode, "fake")).resolves.not.toThrow();
    });
    it("should perform an SSOLogin successfully while fetching from session", async () => {
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "tokenType",
            login: () => "ajshdlfkjshdalfjhas",
            getSession: () => globalMocks.testSession,
        } as never);
        await expect(Profiles.getInstance().ssoLogin(testNode, "fake")).resolves.not.toThrow();
    });
    it("should catch error getting token type and log warning", async () => {
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValueOnce({
            getTokenTypeName: () => {
                throw new Error("test error.");
            },
            login: () => "ajshdlfkjshdalfjhas",
        } as never);
        await expect(Profiles.getInstance().ssoLogin(testNode, "fake")).resolves.not.toThrow();
        expect(ZoweLogger.warn).toHaveBeenCalledWith(Error("test error."));
    });
    it("should catch error during login and log error", async () => {
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => imperative.SessConstants.TOKEN_TYPE_APIML,
            login: vi.fn(),
        } as never);
        const loginBaseProfMock = vi.spyOn(ZoweVsCodeExtension, "ssoLogin").mockRejectedValueOnce(new Error("test error."));
        await expect(Profiles.getInstance().ssoLogin(testNode, "fake")).resolves.not.toThrow();
        expect(ZoweLogger.error).toHaveBeenCalled();
        loginBaseProfMock.mockRestore();
    });
    it("should call onProfileUpdatedEmitter.fire and unlockProfile", async () => {
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => imperative.SessConstants.TOKEN_TYPE_APIML,
            login: vi.fn(),
        } as never);
        const profileUpdatedEmitterSpy = vi.spyOn(ZoweVsCodeExtension.onProfileUpdatedEmitter, "fire");
        const unlockProfileSpy = vi.spyOn(AuthHandler, "unlockProfile");
        const loginBaseProfMock = vi.spyOn(ZoweVsCodeExtension, "ssoLogin").mockResolvedValueOnce(true);
        await expect(Profiles.getInstance().ssoLogin(testNode, "fake")).resolves.not.toThrow();
        expect(profileUpdatedEmitterSpy).toHaveBeenCalledTimes(1);
        expect(profileUpdatedEmitterSpy).toHaveBeenCalledWith(globalMocks.testProfile);
        expect(unlockProfileSpy).toHaveBeenCalledTimes(1);
        expect(unlockProfileSpy).toHaveBeenCalledWith(globalMocks.testProfile, true);
        loginBaseProfMock.mockRestore();
    });
});

describe("Profiles Unit Tests - function handleSwitchAuthentication", () => {
    let testNode;
    let globalMocks;
    let modifiedTestNode;
    let basicTeamConfig;

    afterEach(() => {
        vi.resetAllMocks();
        vi.clearAllMocks();
    });

    beforeEach(async () => {
        vi.restoreAllMocks();
        globalMocks = await createGlobalMocks();
        testNode = new (ZoweTreeNode as any)(
            "test",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );

        modifiedTestNode = new (ZoweTreeNode as any)(
            "test",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );
        basicTeamConfig = {
            properties: {
                autoStore: true,
            },
            set: vi.fn(),
            delete: vi.fn(),
            save: vi.fn(),
            api: {
                layers: {
                    get: () => ({
                        user: false,
                        global: false,
                    }),
                    find: vi.fn(),
                    activate: vi.fn(),
                },
                profiles: {
                    exists: () => true,
                    get: () => ({
                        authOrder: "token",
                    }),
                    getProfilePathFromName: vi.fn(),
                },
            },
        };
        vi.spyOn(Gui, "showMessage").mockImplementation(vi.fn());
        vi.spyOn(Gui, "errorMessage").mockImplementation(vi.fn());
        vi.spyOn(Profiles.prototype as any, "profileHasSecureToken").mockResolvedValue(false);
    });

    it("To switch from Basic to Token-based authentication using Base Profile", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("basic" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                    },
                },
            ],
            mergeArgsForProfile: vi.fn().mockReturnValue({
                knownArgs: [
                    {
                        argName: "user",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                    {
                        argName: "password",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                ],
            }),
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "***",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        testNode.tootTip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testToken",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "apimlAuthenticationToken",
        } as never);

        vi.spyOn(ZoweVsCodeExtension, "ssoLogin").mockResolvedValue(true);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.showMessage).toHaveBeenCalled();
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.user).toBeUndefined();
        expect(testNode.profile.profile.password).toBeUndefined();
    });

    it("To check login fail's when trying to switch from Basic to Token-based authentication using Base Profile", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("basic" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                    },
                },
            ],
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "***",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        testNode.tootTip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "***",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        testNode.tooltip = "";
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(Gui, "errorMessage").mockImplementation((() => undefined) as any);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "apimlAuthenticationToken",
        } as never);

        vi.spyOn(ZoweVsCodeExtension, "ssoLogin").mockResolvedValue(false);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.errorMessage).toHaveBeenCalled();
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.tokenType).toBeUndefined();
        expect(testNode.profile.profile.tokenValue).toBeUndefined();
    });

    it("To switch from Basic to Token-based authentication using Regular Profile", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("basic" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                    },
                },
            ],
            mergeArgsForProfile: vi.fn().mockReturnValue({
                knownArgs: [
                    {
                        argName: "user",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                    {
                        argName: "password",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                ],
            }),
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "***",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        testNode.toolTip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testToken",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "jwtToken",
        } as never);
        vi.spyOn(ZoweVsCodeExtension as any, "directConnectLogin").mockResolvedValue(true);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.showMessage).toHaveBeenCalled();
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.user).toBeUndefined();
        expect(testNode.profile.profile.password).toBeUndefined();
    });

    it("To check login fail's when trying to switch from Basic to Token-based authentication using Regular Profile", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("basic" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                    },
                },
            ],
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "***",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        testNode.tooltip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "***",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(Gui, "errorMessage").mockImplementation((() => undefined) as any);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "jwtToken",
        } as never);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.errorMessage).toHaveBeenCalled();
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.tokenType).toBeUndefined();
        expect(testNode.profile.profile.tokenValue).toBeUndefined();
    });

    it("To switch from Token-based to Basic authentication when cred values are passed involving base profile", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("token" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                        jsonLoc: "jsonLoc",
                    },
                },
                {
                    profName: "base",
                    profLoc: { locType: 0, osLoc: ["location"], jsonLoc: "jsonLoc" },
                },
            ],
            mergeArgsForProfile: vi.fn().mockReturnValue({
                knownArgs: [
                    {
                        argName: "user",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                    {
                        argName: "password",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                ],
            }),
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testTokenType",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        testNode.tooltip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "6789",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "apimlAuthenticationToken",
        } as never);
        vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValue(["testUser", "6789"]);
        const ssoLogoutSpy = vi.spyOn(ZoweVsCodeExtension, "ssoLogout").mockResolvedValueOnce(true);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.showMessage).toHaveBeenCalled();
        expect(ssoLogoutSpy).toHaveBeenCalledTimes(1);
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.tokenType).toBeUndefined();
        expect(testNode.profile.profile.tokenValue).toBeUndefined();
    });

    it("To not switch from Token-based to Basic authentication involving base profile when logout fails", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("token" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                        jsonLoc: "jsonLoc",
                    },
                },
                {
                    profName: "base",
                    profLoc: { locType: 0, osLoc: ["location"], jsonLoc: "jsonLoc" },
                },
            ],
            mergeArgsForProfile: vi.fn().mockReturnValue({
                knownArgs: [
                    {
                        argName: "user",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                    {
                        argName: "password",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                ],
            }),
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testTokenType",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        testNode.tooltip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "6789",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "apimlAuthenticationToken",
        } as never);
        vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValue(["testUser", "6789"]);
        const ssoLogoutSpy = vi.spyOn(ZoweVsCodeExtension, "ssoLogout").mockRejectedValue(false);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(ssoLogoutSpy).toHaveBeenCalledTimes(1);
        expect(Gui.errorMessage).toHaveBeenCalled();
    });

    it("To switch from Token-based to Basic authentication when cred values are passed involving regular profile", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("token" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                    },
                },
            ],
            mergeArgsForProfile: vi.fn().mockReturnValue({
                knownArgs: [
                    {
                        argName: "user",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                    {
                        argName: "password",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                ],
            }),
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testTokenType",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        testNode.toolTip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: "testUser",
            password: "6789",
            tokenType: undefined,
            tokenValue: undefined,
            secure: ["user", "password"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "jwtToken",
        } as never);
        vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValue(["testUser", "6789"]);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.showMessage).toHaveBeenCalled();
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.tokenType).toBeUndefined();
        expect(testNode.profile.profile.tokenValue).toBeUndefined();
    });

    it("To not switch from Token-based to Basic authentication when cred values are not passed", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("token" as never);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                    },
                },
            ],
        } as any);
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testTokenType",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        testNode.tooltip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testTokenType",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("token" as never);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "apimlAuthenticationToken",
        } as never);
        vi.spyOn(Gui, "errorMessage").mockImplementation((() => undefined) as any);
        vi.spyOn(Profiles.getInstance(), "promptCredentials").mockResolvedValue(undefined as any);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.errorMessage).toHaveBeenCalled();
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.user).toBeUndefined();
        expect(testNode.profile.profile.password).toBeUndefined();
    });

    it("To not perform switching the authentication for a profile which does not support token-based authentication", async () => {
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("basic" as never);
        vi.spyOn(Gui, "errorMessage").mockImplementation((() => undefined) as any);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => {
                throw new Error("test error.");
            },
        } as never);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.errorMessage).toHaveBeenCalled();
    });

    it("To not perform switching the authentication when authentication method is unknown", async () => {
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValue({
            getTeamConfig: () => basicTeamConfig,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                    profLoc: {
                        osLoc: ["test"],
                    },
                },
            ],
            getDefaultProfile: () => ({ name: "base" }) as any,
            mergeArgsForProfile: vi.fn().mockReturnValue({
                knownArgs: [
                    {
                        argName: "user",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                    {
                        argName: "password",
                        dataType: "string",
                        argValue: "fake",
                        argLoc: { jsonLoc: "jsonLoc" },
                    },
                ],
            }),
        } as any);
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "Yes" } as vscode.QuickPickItem);
        vi.spyOn(Gui, "errorMessage").mockImplementation((() => undefined) as any);
        vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue("basic" as never);

        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockReturnValue({
            getTokenTypeName: () => "apimlAuthenticationToken",
        } as never);
        testNode.tooltip = "";
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.errorMessage).toHaveBeenCalled();
    });

    it("To not perform switching the authentication when user wants to cancel the authentication switch", async () => {
        testNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testTokenType",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        testNode.tootTip = "";
        modifiedTestNode.profile.profile = {
            type: "zosmf",
            host: "test",
            port: 1443,
            name: "base",
            rejectUnauthorized: false,
            user: undefined,
            password: undefined,
            tokenType: "testTokenType",
            tokenValue: "12345",
            secure: ["tokenType"],
        };
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue({ label: "No" } as vscode.QuickPickItem);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(testNode.profile.profile.tokenType).toBe(modifiedTestNode.profile.profile.tokenType);
        expect(testNode.profile.profile.tokenValue).toBe(modifiedTestNode.profile.profile.tokenValue);
        expect(testNode.profile.profile.secure.length).toBe(modifiedTestNode.profile.profile.secure.length);
        expect(testNode.profile.profile.secure).toEqual(modifiedTestNode.profile.profile.secure);
        expect(testNode.profile.profile.user).toBeUndefined();
        expect(testNode.profile.profile.password).toBeUndefined();
    });

    it("To not perform switching the authentication when user wants escapes the quick pick of authentication switch", async () => {
        vi.spyOn(Gui, "resolveQuickPick").mockResolvedValue(undefined);
        vi.spyOn(Gui, "infoMessage").mockImplementation((() => undefined) as any);
        await Profiles.getInstance().handleSwitchAuthentication(testNode);
        expect(Gui.infoMessage).toHaveBeenCalled();
    });
});

describe("Profiles Unit Tests - function ssoLogout", () => {
    let testNode;
    let globalMocks;

    afterEach(() => {
        vi.resetAllMocks();
        vi.clearAllMocks();
    });

    beforeEach(() => {
        vi.restoreAllMocks();
        globalMocks = createGlobalMocks();
        testNode = new (ZoweTreeNode as any)(
            "fake",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );
        testNode.profile.profile.password = undefined;
        testNode.profile.profile.user = "fake";
        Object.defineProperty(Profiles.getInstance(), "allProfiles", {
            value: [
                {
                    name: "fake",
                },
            ],
            configurable: true,
        });
        vi.spyOn(Gui, "showMessage").mockImplementation((() => undefined) as any);
    });

    it("logs out a base-profile session without a registered service API or stored token type", async () => {
        const profiles = Profiles.getInstance();
        const baseProfile: imperative.IProfileLoaded = {
            name: "lpar.apiml",
            type: "base",
            profile: { host: "fake", port: 1234, tokenValue: "baseToken" },
            failNotFound: false,
            message: "",
        };
        profiles.allProfiles.splice(0, profiles.allProfiles.length, baseProfile);
        vi.spyOn(profiles, "updateBaseProfileFileLogout").mockResolvedValue(undefined);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockImplementation(() => {
            throw new Error("No service API is registered for base profiles");
        });
        const logoutSpy = vi.spyOn(Logout, "apimlLogout").mockResolvedValueOnce(undefined);
        const onProfileUpdatedSpy = vi.spyOn(ZoweVsCodeExtension.onProfileUpdatedEmitter, "fire");
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage");

        const logoutOk = await profiles.ssoLogout(undefined, baseProfile.name);

        expect(errorMessageSpy).not.toHaveBeenCalled();
        expect(logoutOk).toBe(true);

        expect(logoutSpy.mock.calls[0][0].ISession).toMatchObject({
            tokenType: imperative.SessConstants.TOKEN_TYPE_APIML,
            tokenValue: "baseToken",
        });
        expect(profiles.loadNamedProfile(baseProfile.name).profile.tokenValue).toBeUndefined();
        expect(profiles.loadNamedProfile(baseProfile.name).profile.tokenType).toBeUndefined();
        expect(onProfileUpdatedSpy).toHaveBeenCalledWith(baseProfile);
    });
    it("should logout successfully and refresh zowe explorer", async () => {
        const mockTreeProvider = {
            mSessionNodes: [testNode],
            onCollapsibleStateChange: vi.fn(),
            refreshElement: vi.fn(),
        } as any;
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockTreeProvider);
        const getTokenTypeNameMock = vi.fn();
        const logoutMock = vi.spyOn(ZoweVsCodeExtension, "ssoLogout").mockResolvedValueOnce(true);
        const onProfileUpdatedEmitterSpy = vi.spyOn(ZoweVsCodeExtension.onProfileUpdatedEmitter, "fire");
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockImplementation(() => ({
            logout: logoutMock,
            getSession: vi.fn(),
            getProfileTypeName: vi.fn(),
            getTokenTypeName: getTokenTypeNameMock,
        }));
        await expect(Profiles.getInstance().ssoLogout(testNode)).resolves.not.toThrow();
        expect(getTokenTypeNameMock).toHaveBeenCalledTimes(1);
        expect(logoutMock).toHaveBeenCalledTimes(1);
        expect(onProfileUpdatedEmitterSpy).toHaveBeenCalledTimes(1);
        expect(onProfileUpdatedEmitterSpy).toHaveBeenCalledWith(globalMocks.testProfile);
    });

    it("should logout without a tree node by resolving the profile name", async () => {
        const clearFiltersSpy = vi.spyOn(Profiles.getInstance(), "clearFilterFromAllTrees");
        const loadNamedProfileSpy = vi.spyOn(Profiles.getInstance(), "loadNamedProfile");
        const getTokenTypeNameMock = vi.fn();
        const logoutMock = vi.spyOn(ZoweVsCodeExtension, "ssoLogout").mockResolvedValueOnce(true);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockImplementation(() => ({
            logout: logoutMock,
            getSession: vi.fn(),
            getProfileTypeName: vi.fn(),
            getTokenTypeName: getTokenTypeNameMock,
        }));
        await expect(Profiles.getInstance().ssoLogout(undefined, "fake")).resolves.toBe(true);
        expect(loadNamedProfileSpy).toHaveBeenCalledWith("fake");
        expect(clearFiltersSpy).not.toHaveBeenCalled();
        expect(logoutMock).toHaveBeenCalledTimes(1);
    });
    it("should resolve false when logout does not succeed", async () => {
        const mockTreeProvider = {
            mSessionNodes: [testNode],
            onCollapsibleStateChange: vi.fn(),
            refreshElement: vi.fn(),
        } as any;
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockTreeProvider);
        const logoutMock = vi.spyOn(ZoweVsCodeExtension, "ssoLogout").mockResolvedValueOnce(false);
        vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getCommonApi").mockImplementation(() => ({
            logout: logoutMock,
            getSession: vi.fn(),
            getProfileTypeName: vi.fn(),
            getTokenTypeName: vi.fn(),
        }));
        await expect(Profiles.getInstance().ssoLogout(testNode)).resolves.toBe(false);
        expect(Gui.showMessage).not.toHaveBeenCalled();
    });
    it("should resolve false when an error occurs during logout", async () => {
        const mockTreeProvider = {
            mSessionNodes: [testNode],
            onCollapsibleStateChange: vi.fn(),
            refreshElement: vi.fn(),
        } as any;
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(ZoweVsCodeExtension, "ssoLogout").mockRejectedValueOnce(new Error("test error."));
        const errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockImplementation((() => undefined) as any);
        await expect(Profiles.getInstance().ssoLogout(testNode)).resolves.toBe(false);
        expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Unable to log out with"));
    });
});

describe("Profiles Unit Tests - function updateBaseProfileFileLogin", () => {
    it("should update the property of mProfileInfo", async () => {
        const privateProfile = Profiles.getInstance() as any;
        const globalMocks = createGlobalMocks();
        const updatePropertyMock = vi.fn();
        vi.spyOn(privateProfile, "getProfileInfo").mockReturnValue({
            isSecured: () => true,
            updateProperty: updatePropertyMock,
        });
        await expect(privateProfile.updateBaseProfileFileLogin(globalMocks.testProfile, globalMocks.testProfile.profile)).resolves.not.toThrow();
        expect(updatePropertyMock).toHaveBeenCalledTimes(2);
    });
});

describe("Profiles Unit Tests - function updateBaseProfileFileLogout", () => {
    it("should update the property of mProfileInfo", async () => {
        const privateProfile = Profiles.getInstance() as any;
        const globalMocks = createGlobalMocks();
        const updateKnownPropertyMock = vi.fn();
        vi.spyOn(privateProfile, "getProfileInfo").mockReturnValue({
            isSecured: () => true,
            getAllProfiles: () => [
                {
                    profName: "sestest",
                },
            ],
            mergeArgsForProfile: vi.fn(),
            updateKnownProperty: updateKnownPropertyMock,
        });
        await expect(privateProfile.updateBaseProfileFileLogout(globalMocks.testProfile, globalMocks.testProfile.profile)).resolves.not.toThrow();
        expect(updateKnownPropertyMock).toHaveBeenCalledTimes(2);
    });
});
describe("Profiles Unit Tests - function validationArraySetup", () => {
    it("should setup the validation array", () => {
        const globalMocks = createGlobalMocks();
        Object.defineProperty(Profiles.getInstance(), "profilesValidationSetting", {
            value: [
                {
                    name: globalMocks.testProfile.name,
                    setting: true,
                },
                {
                    name: globalMocks.testProfile.name,
                    setting: false,
                },
            ],
        });
        expect(Profiles.getInstance().validationArraySetup(globalMocks.testProfile, true)).toEqual({
            name: globalMocks.testProfile.name,
            setting: true,
        });
    });
});

describe("Profiles Unit Tests - function getPropsForProfile", () => {
    afterEach(() => {
        vi.clearAllMocks();
        vi.resetAllMocks();
    });
    it("should retrieve the secure properties of a profile", async () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValueOnce({
            mergeArgsForProfile: () => ({
                knownArgs: [
                    {
                        argName: "tokenValue",
                        secure: true,
                    } as any,
                    {
                        argName: "password",
                        secure: true,
                    } as any,
                    {
                        argName: "user",
                        secure: false,
                    },
                ],
                missingArgs: [],
            }),
            getAllProfiles: () => [],
            getTeamConfig: () => ({
                api: { secure: { securePropsForProfile: vi.fn().mockReturnValue([]) } },
            }),
        } as any);
        await expect(Profiles.getInstance().getPropsForProfile(globalMocks.testProfile.name ?? "")).resolves.toEqual(["tokenValue", "password"]);
    });

    it("should return empty array if profileName is undefined", async () => {
        createGlobalMocks();
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValueOnce({
            mergeArgsForProfile: () => ({
                knownArgs: [
                    {
                        argName: "tokenValue",
                        secure: true,
                    } as any,
                ],
                missingArgs: [],
            }),
            getAllProfiles: () => [],
            getTeamConfig: () => ({
                api: { secure: { securePropsForProfile: vi.fn().mockReturnValue([]) } },
            }),
        } as any);
        await expect(Profiles.getInstance().getPropsForProfile("")).resolves.toEqual([]);
    });

    it("should return all props if invoked with invoked with onlySecure as false", async () => {
        createGlobalMocks();
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValueOnce({
            mergeArgsForProfile: () => ({
                knownArgs: [
                    {
                        argName: "tokenValue",
                        secure: false,
                    } as any,
                ],
                missingArgs: [],
            }),
            getAllProfiles: () => [],
            getTeamConfig: () => ({
                api: { secure: { securePropsForProfile: vi.fn().mockReturnValue([]) } },
            }),
        } as any);
        await expect(Profiles.getInstance().getPropsForProfile("dummyProfile", false)).resolves.toEqual(["tokenValue"]);
    });

    it("should return only secure props if onlySecure and usingSecureCreds are true", async () => {
        createGlobalMocks();
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(true);
        vi.spyOn(Profiles.getInstance(), "getProfileInfo").mockResolvedValueOnce({
            mergeArgsForProfile: () => ({
                knownArgs: [
                    {
                        argName: "tokenValue",
                        secure: true,
                    } as any,
                ],
                missingArgs: [],
            }),
            getAllProfiles: () => [],
            getTeamConfig: () => ({
                api: { secure: { securePropsForProfile: vi.fn().mockReturnValue(["tokenValue"]) } },
                exists: true,
            }),
        } as any);
        await expect(Profiles.getInstance().getPropsForProfile("dummyProfile", true)).resolves.toEqual(["tokenValue"]);
    });
});

describe("Profiles Unit Tests - function clearFilterFromAllTrees", () => {
    afterEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        vi.restoreAllMocks();
    });

    it("should fail to clear filter if no session nodes are available", () => {
        const globalMocks = createGlobalMocks();
        const testNode = new (ZoweTreeNode as any)(
            "fake",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );

        const onCollapsibleStateChangeSpy = vi.fn();
        const refreshElementSpy = vi.fn();

        const mockTreeProvider = {
            mSessionNodes: [],
            onCollapsibleStateChange: onCollapsibleStateChangeSpy,
            refreshElement: refreshElementSpy,
        } as any;
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockTreeProvider);

        expect(Profiles.getInstance().clearFilterFromAllTrees(testNode));
        expect(onCollapsibleStateChangeSpy).toHaveBeenCalledTimes(0);
        expect(refreshElementSpy).toHaveBeenCalledTimes(0);
    });

    it("should fail to clear filters if the session node is not listed in the tree", () => {
        const globalMocks = createGlobalMocks();
        const testNode = new (ZoweTreeNode as any)(
            "fake",
            vscode.TreeItemCollapsibleState.None,
            undefined,
            globalMocks.testSession,
            globalMocks.testProfile
        );

        const onCollapsibleStateChangeSpy = vi.fn();
        const refreshElementSpy = vi.fn();
        const getProfileSpy = vi.fn(() => ({ name: "test" }));

        const mockTreeProvider = {
            mSessionNodes: [{ getProfile: getProfileSpy }],
            onCollapsibleStateChange: onCollapsibleStateChangeSpy,
            refreshElement: refreshElementSpy,
        } as any;
        vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(mockTreeProvider);
        vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockTreeProvider);

        expect(Profiles.getInstance().clearFilterFromAllTrees(testNode));
        expect(onCollapsibleStateChangeSpy).toHaveBeenCalledTimes(0);
        expect(refreshElementSpy).toHaveBeenCalledTimes(0);
        expect(getProfileSpy).toHaveBeenCalledTimes(3);
    });
});

describe("Profiles Unit Tests - function disableValidation", () => {
    afterEach(() => {
        vi.clearAllMocks();
        vi.restoreAllMocks();
        vi.resetAllMocks();
    });

    it("should disable validation for the profile on all trees", () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(SharedTreeProviders, "getSessionForAllTrees").mockReturnValue([globalMocks.testNode]);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT);
        expect(Profiles.getInstance().disableValidation(globalMocks.testNode)).toEqual(globalMocks.testNode);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
        expect(Profiles.getInstance().getExplicitValidationSetting("test")).toBe(false);
        expect(Profiles.getInstance().profilesValidationSetting).toContainEqual({ name: "test", setting: false });
        expect(ZoweLocalStorage.setValue).toHaveBeenCalledWith(
            Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS,
            expect.arrayContaining([{ name: "test", setting: false }])
        );
    });

    it("should disable validation for the profile on the current tree", () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(SharedTreeProviders, "getSessionForAllTrees").mockReturnValue([globalMocks.testNode]);
        const disableValidationContextSpy = vi.spyOn(Profiles.getInstance(), "disableValidationContext");
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT);
        expect(Profiles.getInstance().disableValidation(globalMocks.testNode)).toEqual(globalMocks.testNode);
        expect(disableValidationContextSpy).toHaveBeenCalledTimes(1);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
    });

    it("should disable validation on the clicked node when it is not present in any tree", () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(SharedTreeProviders, "getSessionForAllTrees").mockReturnValue([]);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT);
        expect(Profiles.getInstance().disableValidation(globalMocks.testNode)).toEqual(globalMocks.testNode);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
        expect(Profiles.getInstance().getExplicitValidationSetting("test")).toBe(false);
    });
});

describe("Profiles Unit Tests - function enableValidation", () => {
    afterEach(() => {
        vi.clearAllMocks();
        vi.restoreAllMocks();
        vi.resetAllMocks();
    });

    it("should enable validation for the profile on all trees", () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(SharedTreeProviders, "getSessionForAllTrees").mockReturnValue([
            createMockNode("test2", Constants.DS_SESSION_CONTEXT),
            globalMocks.testNode,
        ]);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT);
        expect(Profiles.getInstance().enableValidation(globalMocks.testNode)).toEqual(globalMocks.testNode);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.VALIDATE_SUFFIX);
        expect(Profiles.getInstance().getExplicitValidationSetting("test")).toBe(true);
        expect(Profiles.getInstance().profilesValidationSetting).toContainEqual({ name: "test", setting: true });
        expect(ZoweLocalStorage.setValue).toHaveBeenCalledWith(
            Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS,
            expect.arrayContaining([{ name: "test", setting: true }])
        );
    });

    it("should enable validation for the profile on the current tree", () => {
        const globalMocks = createGlobalMocks();
        const enableValidationContextSpy = vi.spyOn(Profiles.getInstance(), "enableValidationContext");
        vi.spyOn(SharedTreeProviders, "getSessionForAllTrees").mockReturnValue([globalMocks.testNode]);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT);
        expect(Profiles.getInstance().enableValidation(globalMocks.testNode)).toEqual(globalMocks.testNode);
        expect(enableValidationContextSpy).toHaveBeenCalledTimes(1);
        expect(globalMocks.testNode.contextValue).toEqual(Constants.DS_SESSION_CONTEXT + Constants.VALIDATE_SUFFIX);
    });
});

describe("Profiles Unit Tests - explicit validation settings", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("should upsert an explicit validation setting and persist it", () => {
        createGlobalMocks();
        const profiles = Profiles.getInstance();
        profiles.setExplicitValidationSetting("test", false);
        profiles.setExplicitValidationSetting("test", false);
        profiles.setExplicitValidationSetting("test2", true);
        expect(profiles.explicitValidationSettings).toEqual([
            { name: "test", setting: false },
            { name: "test2", setting: true },
        ]);
        expect(profiles.profilesValidationSetting).toEqual([
            { name: "test", setting: false },
            { name: "test2", setting: true },
        ]);
        expect(profiles.getExplicitValidationSetting("test")).toBe(false);
        expect(profiles.getExplicitValidationSetting("test2")).toBe(true);
        expect(profiles.getExplicitValidationSetting("unknown")).toBeUndefined();
        expect(ZoweLocalStorage.setValue).toHaveBeenLastCalledWith(Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS, [
            { name: "test", setting: false },
            { name: "test2", setting: true },
        ]);
    });

    it("should load persisted settings from local storage", () => {
        createGlobalMocks();
        vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue([
            { name: "test", setting: false },
            { name: "invalid", setting: "nope" },
        ] as any);
        const profiles = Profiles.getInstance();
        profiles.loadPersistedValidationSettings();
        expect(profiles.explicitValidationSettings).toEqual([{ name: "test", setting: false }]);
        expect(profiles.profilesValidationSetting).toEqual([{ name: "test", setting: false }]);
        expect(profiles.profilesValidationSetting[0]).not.toBe(profiles.explicitValidationSettings[0]);
        profiles.profilesValidationSetting[0].setting = true;
        expect(profiles.explicitValidationSettings[0].setting).toBe(false);
        expect(profiles.getExplicitValidationSetting("test")).toBe(false);
    });

    it("should default to empty settings when nothing is persisted", () => {
        createGlobalMocks();
        vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue(undefined as any);
        const profiles = Profiles.getInstance();
        profiles.explicitValidationSettings = [{ name: "test", setting: false }];
        profiles.loadPersistedValidationSettings();
        expect(profiles.explicitValidationSettings).toEqual([]);
        expect(profiles.profilesValidationSetting).toEqual([]);
    });

    it("should clear an explicit validation setting and persist the remaining settings", () => {
        createGlobalMocks();
        const profiles = Profiles.getInstance();
        profiles.setExplicitValidationSetting("test", false);
        profiles.setExplicitValidationSetting("test2", true);
        profiles.clearExplicitValidationSetting("test");
        expect(profiles.explicitValidationSettings).toEqual([{ name: "test2", setting: true }]);
        expect(profiles.profilesValidationSetting).toEqual([{ name: "test2", setting: true }]);
        expect(profiles.getExplicitValidationSetting("test")).toBeUndefined();
        expect(ZoweLocalStorage.setValue).toHaveBeenLastCalledWith(Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS, [
            { name: "test2", setting: true },
        ]);
    });

    it("should reset the validation setting to follow the global setting when global validation is enabled", () => {
        const globalMocks = createGlobalMocks();
        const profiles = Profiles.getInstance();
        profiles.setExplicitValidationSetting("test", false);
        const otherNode = createMockNode("test", Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
        vi.spyOn(SharedTreeProviders, "getSessionForAllTrees").mockReturnValue([otherNode]);
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(true);
        const enableValidationContextSpy = vi.spyOn(profiles, "enableValidationContext");
        const disableValidationContextSpy = vi.spyOn(profiles, "disableValidationContext");

        expect(profiles.resetValidationSetting(globalMocks.testNode)).toBe(globalMocks.testNode);
        expect(profiles.getExplicitValidationSetting("test")).toBeUndefined();
        expect(enableValidationContextSpy).toHaveBeenCalledTimes(2);
        expect(enableValidationContextSpy).toHaveBeenCalledWith(globalMocks.testNode);
        expect(enableValidationContextSpy).toHaveBeenCalledWith(otherNode);
        expect(disableValidationContextSpy).not.toHaveBeenCalled();
        expect(globalMocks.testNode.contextValue).toBe(Constants.DS_SESSION_CONTEXT + Constants.VALIDATE_SUFFIX);
        expect(otherNode.contextValue).toBe(Constants.DS_SESSION_CONTEXT + Constants.VALIDATE_SUFFIX);
        expect(profiles.profilesValidationSetting).toContainEqual({ name: "test", setting: true });
        expect(ZoweLocalStorage.setValue).toHaveBeenLastCalledWith(Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS, []);
    });

    it("should reset the validation setting to follow the global setting when global validation is disabled", () => {
        const globalMocks = createGlobalMocks();
        const profiles = Profiles.getInstance();
        profiles.setExplicitValidationSetting("test", true);
        vi.spyOn(SharedTreeProviders, "getSessionForAllTrees").mockReturnValue([]);
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(false);
        const enableValidationContextSpy = vi.spyOn(profiles, "enableValidationContext");
        const disableValidationContextSpy = vi.spyOn(profiles, "disableValidationContext");

        expect(profiles.resetValidationSetting(globalMocks.testNode)).toBe(globalMocks.testNode);
        expect(profiles.getExplicitValidationSetting("test")).toBeUndefined();
        expect(enableValidationContextSpy).not.toHaveBeenCalled();
        expect(disableValidationContextSpy).toHaveBeenCalledTimes(1);
        expect(disableValidationContextSpy).toHaveBeenCalledWith(globalMocks.testNode);
        expect(globalMocks.testNode.contextValue).toBe(Constants.DS_SESSION_CONTEXT + Constants.NO_VALIDATE_SUFFIX);
        expect(profiles.profilesValidationSetting).toContainEqual({ name: "test", setting: false });
        expect(ZoweLocalStorage.setValue).toHaveBeenLastCalledWith(Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS, []);
    });

    it("should prune validation settings for profiles that no longer exist when profiles refresh", async () => {
        createGlobalMocks();
        const profiles = Profiles.getInstance();
        profiles.explicitValidationSettings = [
            { name: "sestest", setting: false },
            { name: "deleted", setting: true },
        ];
        profiles.profilesValidationSetting = [
            { name: "sestest", setting: false },
            { name: "deleted", setting: true },
            { name: "profile1", setting: true },
        ];
        vi.spyOn(ProfilesCache.prototype, "refresh").mockResolvedValue(undefined);

        await profiles.refresh({} as any);

        expect(profiles.explicitValidationSettings).toEqual([{ name: "sestest", setting: false }]);
        expect(profiles.profilesValidationSetting).toEqual([
            { name: "sestest", setting: false },
            { name: "profile1", setting: true },
        ]);
        expect(ZoweLocalStorage.setValue).toHaveBeenLastCalledWith(Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS, [
            { name: "sestest", setting: false },
        ]);
    });
});

describe("Profiles Unit Tests - function promptChangeForAllTrees", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.clearAllMocks();
        vi.restoreAllMocks();
    });

    it("should prompt for applying change to all trees", async () => {
        vi.spyOn(SharedTreeProviders, "sessionIsPresentInOtherTrees").mockReturnValue(false);
        const expectedResult = { label: "test", description: "test" } as vscode.QuickPickItem;
        const createQuickPickSpy = vi.spyOn(Gui, "createQuickPick");
        const resolveQuickPickSpy = vi.spyOn(Gui, "resolveQuickPick");
        const showSpy = vi.fn();
        const hideSpy = vi.fn();
        createQuickPickSpy.mockReturnValue({
            placeholder: "",
            items: [],
            activeItems: [],
            show: showSpy,
            hide: hideSpy,
        } as any);
        resolveQuickPickSpy.mockResolvedValue(expectedResult);
        await expect(Profiles["promptChangeForAllTrees"]("test", true)).resolves.toEqual(expectedResult);
        expect(createQuickPickSpy).toHaveBeenCalledTimes(1);
        expect(resolveQuickPickSpy).toHaveBeenCalledTimes(1);
        expect(showSpy).toHaveBeenCalledTimes(1);
        expect(hideSpy).toHaveBeenCalledTimes(1);
    });
});

describe("Profiles unit tests - function showProfilesInactiveMsg", () => {
    it("should call ZoweLogger.error to log the error", () => {
        const errorSpy = vi.spyOn(ZoweLogger, "error");
        Profiles.getInstance().showProfileInactiveMsg("profName");
        expect(errorSpy).toHaveBeenCalledWith(
            "Profile profName is inactive. Please check if your Zowe server is active or if the URL and port in your profile is correct."
        );
    });
    it("should call Gui.errorMessage to display the message", () => {
        const errorMsgSpy = vi.spyOn(Gui, "errorMessage");
        Profiles.getInstance().showProfileInactiveMsg("profName");
        expect(errorMsgSpy).toHaveBeenCalledWith(
            "Profile profName is inactive. Please check if your Zowe server is active or if the URL and port in your profile is correct."
        );
    });
});

describe("Profiles Unit Tests - Function getAllowedLoginMethod", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.clearAllMocks();
        vi.restoreAllMocks();
    });

    it("should default to prompt if the profile has no value for allowedLoginMethod", () => {
        const method = Profiles.getInstance().getAllowedLoginMethod({
            profile: { allowedLoginMethod: undefined },
            message: "",
            failNotFound: false,
            type: "zosmf",
        });
        expect(method).toBe(imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT);
    });

    it("should default to prompt if the profile has an invalid allowedLoginMethod", () => {
        const method = Profiles.getInstance().getAllowedLoginMethod({
            profile: { allowedLoginMethod: "verybad" },
            message: "",
            failNotFound: false,
            type: "zosmf",
        });
        expect(method).toBe(imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT);
    });
    it("should return an explicitly configured method", () => {
        const expectedMethod = imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_CERT_PEM;
        const method = Profiles.getInstance().getAllowedLoginMethod({
            profile: { allowedLoginMethod: expectedMethod },
            message: "",
            failNotFound: false,
            type: "zosmf",
        });
        expect(method).toBe(expectedMethod);
    });
});
