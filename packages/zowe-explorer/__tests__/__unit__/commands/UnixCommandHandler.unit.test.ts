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
import * as profileLoader from "../../../src/configuration/Profiles";
import { SshSession, Shell, SshKnownHosts } from "@zowe/zos-uss-for-zowe-sdk";
import { createInstanceOfProfile, createIProfile, createValidIProfile } from "../../__mocks__/mockCreators/shared";
import { Gui, imperative, Validation, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { FilterDescriptor, FilterItem } from "../../../src/management/FilterManagement";
import { ZoweLocalStorage } from "../../../src/tools/ZoweLocalStorage";
import { ZoweExplorerApiRegister } from "../../../src/extending/ZoweExplorerApiRegister";
import { ProfileManagement } from "../../../src/management/ProfileManagement";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";
import { ZoweDatasetNode } from "../../../src/trees/dataset/ZoweDatasetNode";
import { UnixCommandHandler } from "../../../src/commands/UnixCommandHandler";
import { Constants } from "../../../src/configuration/Constants";
import { Definitions } from "../../../src/configuration/Definitions";
import { SettingsConfig } from "../../../src/configuration/SettingsConfig";

vi.mock("Session");
vi.mock("@zowe/zos-uss-for-zowe-sdk", async () => {
    const actual = await vi.importActual<typeof import("@zowe/zos-uss-for-zowe-sdk")>("@zowe/zos-uss-for-zowe-sdk");
    return {
        ...actual,
        Shell: {
            ...actual.Shell,
            hostVerifier: actual.Shell.hostVerifier.bind(actual.Shell),
            isConnectionValid: vi.fn(),
        },
    };
});

describe("UnixCommand Actions Unit Testing", () => {
    const showErrorMessage = vi.fn();
    const showInputBox = vi.fn();
    const showInformationMessage = vi.fn();
    const showQuickPick = vi.fn();
    const createQuickPick = vi.fn();
    const createTerminal = vi.fn();
    const getConfiguration = vi.fn();
    const createOutputChannel = vi.fn();

    const appendLine = vi.fn();
    const outputChannel: vscode.OutputChannel = {
        append: vi.fn(),
        name: "fakeChannel",
        appendLine,
        clear: vi.fn(),
        show: vi.fn(),
        hide: vi.fn(),
        dispose: vi.fn(),
        replace: vi.fn(),
    };
    createOutputChannel.mockReturnValue(outputChannel);
    const qpItem = new FilterDescriptor("Create a new filter");
    const qpItem2 = new FilterItem({ text: "/d iplinfo0" });

    const mockLoadNamedProfile = vi.fn();
    Object.defineProperty(profileLoader.Profiles, "createInstance", {
        value: vi.fn(() => {
            return {
                allProfiles: [{ name: "firstProfile" }, { name: "secondProfile" }],
                defaultProfile: { name: "firstProfile" },
            };
        }),
    });

    Object.defineProperty(ZoweLocalStorage, "globalState", {
        value: {
            get: () => ({ persistence: true, favorites: [], history: [], sessions: ["zosmf"], searchHistory: [], fileHistory: [] }),
            update: vi.fn(),
            keys: () => [],
        },
        configurable: true,
    });

    createQuickPick.mockReturnValue({
        placeholder: 'Choose "Create new..." to define a new profile or select an existing profile to add to the Data Set Explorer',
        activeItems: [qpItem2],
        ignoreFocusOut: true,
        items: [qpItem, qpItem2],
        value: undefined,
        show: vi.fn(() => {
            return {};
        }),
        hide: vi.fn(() => {
            return {};
        }),
        onDidAccept: vi.fn(() => {
            return {};
        }),
    });

    const ProgressLocation = vi.fn().mockImplementation(() => {
        return {
            Notification: 15,
        };
    });

    const withProgress = vi.fn().mockImplementation((progLocation, callback) => {
        return {
            success: true,
            commandResponse: callback(),
        };
    });

    const session = new imperative.Session({
        user: "fake",
        password: "fake",
        hostname: "fake",
        port: 443,
        protocol: "https",
        type: "basic",
    });

    const profileOne: imperative.IProfileLoaded = {
        name: "aProfile",
        profile: {},
        type: "zosmf",
        message: "",
        failNotFound: false,
    };

    const testNode = new ZoweDatasetNode({
        label: "IBMUSER.DDIR",
        collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
        session,
        profile: profileOne,
    });

    let fetchSshProfiles = [
        {
            name: "ssh",
            type: "ssh",
            profile: {
                host: "host.com",
                port: 123,
                user: "testUser",
            },
            message: "",
            failNotFound: false,
        } as imperative.IProfileLoaded,
    ];

    const profileFromConfig = {
        isDefaultProfile: false,
        profLoc: { osLoc: ["/user/configpath"] },
    };

    Object.defineProperty(vscode.window, "showErrorMessage", { value: showErrorMessage });
    Object.defineProperty(vscode.window, "showInputBox", { value: showInputBox });
    Object.defineProperty(vscode.window, "showInformationMessage", { value: showInformationMessage });
    Object.defineProperty(vscode.window, "showQuickPick", { value: showQuickPick });
    Object.defineProperty(vscode.window, "createQuickPick", { value: createQuickPick });
    Object.defineProperty(vscode.window, "createTerminal", { value: createTerminal });
    Object.defineProperty(vscode.window, "createOutputChannel", { value: createOutputChannel });
    Object.defineProperty(vscode, "ProgressLocation", { value: ProgressLocation });
    Object.defineProperty(vscode.window, "withProgress", { value: withProgress });
    Object.defineProperty(ProfileManagement, "getRegisteredProfileNameList", {
        value: vi.fn().mockReturnValue(["firstProfile", "secondProfile"]),
        configurable: true,
    });

    mockLoadNamedProfile.mockReturnValue({ profile: { name: "aProfile", type: "zosmf" } });
    getConfiguration.mockReturnValue({
        get: () => undefined,
        update: vi.fn(() => {
            return {};
        }),
    });

    const profInstance = createInstanceOfProfile(createValidIProfile());
    const origProfilesCache = Object.getOwnPropertyDescriptor(Constants, "PROFILES_CACHE");

    Object.defineProperty(Constants, "PROFILES_CACHE", {
        value: profInstance,
        configurable: true,
    });

    SshSession.createSshSessCfgFromArgs = vi.fn(() => {
        return { privateKey: undefined, keyPassphrase: undefined, handshakeTimeout: undefined };
    });

    Object.defineProperty(ZoweLogger, "error", { value: vi.fn(), configurable: true });
    Object.defineProperty(ZoweLogger, "trace", { value: vi.fn(), configurable: true });

    Object.defineProperty(profileLoader.Profiles, "getInstance", {
        value: vi.fn(() => {
            return {
                allProfiles: [{ name: "firstProfile", profile: { user: "testUser", password: "testPass" } }, { name: "secondProfile" }],
                defaultProfile: { name: "firstProfile" },
                zosmfProfile: mockLoadNamedProfile,
                checkCurrentProfile: vi.fn(() => {
                    return profilesForValidation;
                }),
                profileValidationHelper: vi.fn().mockReturnValue("active"),
                validateProfiles: vi.fn(),
                getBaseProfile: vi.fn(),
                validProfile: Validation.ValidationType.VALID,
                fetchAllProfilesByType: vi.fn(() => {
                    return fetchSshProfiles;
                }),
                promptCredentials: vi.fn(() => {
                    return ["entered"];
                }),
                getProfileFromConfig: vi.fn(() => {
                    return profileFromConfig;
                }),
                openConfigFile: vi.fn(),
            };
        }),
    });

    let mockCommandApi;
    beforeEach(async () => {
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(false);
        mockCommandApi = await apiRegisterInstance.getCommandApi(profileOne);
        const getCommandApiMock = vi.fn();
        getCommandApiMock.mockReturnValue(mockCommandApi);
        mockCommandApi.sshProfileRequired = vi.fn().mockReturnValueOnce(true);
        apiRegisterInstance.getCommandApi = getCommandApiMock.bind(apiRegisterInstance);
    });

    afterEach(() => {
        (UnixCommandHandler as any).instance = undefined;
        vi.clearAllMocks();
    });

    afterAll(() => {
        if (origProfilesCache) {
            Object.defineProperty(Constants, "PROFILES_CACHE", origProfilesCache);
        }
    });

    const apiRegisterInstance = ZoweExplorerApiRegister.getInstance();
    const profilesForValidation = { status: "active", name: "fake" };
    const getUnixActions = () => {
        return UnixCommandHandler.getInstance();
    };

    it("issueUnixCommand should validate the nodeProfile if a separate ssh profile is not required", async () => {
        const actions = getUnixActions();
        mockCommandApi.sshProfileRequired = vi.fn().mockReturnValueOnce(false);
        vi.spyOn(actions.profileInstance, "checkCurrentProfile").mockResolvedValue({ status: "invalid", name: "fake" } as any);
        actions.profileInstance.validProfile = Validation.ValidationType.INVALID;

        await actions.issueUnixCommand({ getProfile: () => profileOne } as any);

        expect(actions.profileInstance.checkCurrentProfile).toHaveBeenCalled();
        expect(showErrorMessage.mock.calls.length).toBe(1);
        expect(showErrorMessage.mock.calls[0][0]).toEqual("Profile is invalid");
    });

    it("issueUnixCommand should return early if profilestatus is not active", async () => {
        const actions = getUnixActions();
        vi.spyOn(actions.profileInstance, "profileValidationHelper").mockResolvedValue("inactive");

        await actions.issueUnixCommand({ getProfile: () => profileOne } as any);

        expect(showErrorMessage.mock.calls.length).toBe(1);
        expect(showErrorMessage.mock.calls[0][0]).toEqual(
            "Error preparing SSH connection for issuing UNIX commands, please check SSH profile for correctness."
        );
    });

    it("test the issueUnixCommand function", async () => {
        const mockUssApi = await apiRegisterInstance.getUssApi(profileOne);
        const getUssApiMock = vi.fn();
        getUssApiMock.mockReturnValue(mockUssApi);
        apiRegisterInstance.getUssApi = getUssApiMock.bind(apiRegisterInstance);
        vi.spyOn(mockUssApi, "getSession").mockReturnValue(session);

        showQuickPick.mockReturnValueOnce("firstProfile");

        showInputBox.mockReturnValueOnce("/u/directorypath");
        showInputBox.mockReturnValueOnce("/d iplinfo1");

        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });

        vi.spyOn(Gui, "resolveQuickPick").mockImplementation(() => Promise.resolve(qpItem));
        vi.spyOn(mockCommandApi, "issueUnixCommand").mockReturnValue("iplinfo1" as any);
        vi.spyOn(getUnixActions().profileInstance, "profileValidationHelper").mockResolvedValue("active");

        const actions = getUnixActions();
        const sampleSshSession = { ISshSession: { hostname: "host.com" } };
        const sampleSshProfile = { profile: { host: "host.com" } };
        actions.sshSession = sampleSshSession as any;
        actions.sshProfile = sampleSshProfile as any;

        vi.spyOn(ZoweVsCodeExtension, "updateCredentials").mockReturnValue(Promise.resolve(sampleSshProfile as any));

        await actions.issueUnixCommand();

        expect(showQuickPick.mock.calls.length).toBe(1);
        expect(showQuickPick.mock.calls[0][0]).toEqual(["firstProfile", "secondProfile"]);
        expect(showQuickPick.mock.calls[0][1]).toEqual({
            canPickMany: false,
            ignoreFocusOut: true,
            placeHolder: "Select the profile to use to submit the Unix command",
        });

        expect(showInputBox.mock.calls.length).toBe(2);
        expect(appendLine.mock.calls.length).toBe(2);
        expect(appendLine.mock.calls[0][0]).toBe("> testUser@ssh:/u/directorypath $ /d iplinfo1");
        expect(appendLine.mock.calls[1][0]["commandResponse"]).toBe("iplinfo1");
        expect(showInformationMessage.mock.calls.length).toBe(0);
    });

    it("tests the selectServiceProfile function with quickpick", async () => {
        showQuickPick.mockReturnValueOnce("test1" as any);
        await expect(
            getUnixActions().selectServiceProfile([
                {
                    name: "test1",
                },
                {
                    name: "test2",
                },
            ] as any)
        ).resolves.toEqual({
            name: "test1",
        });
    });

    it("tests the issueUnixCommand function user selects a history item", async () => {
        const mockUssApi = await apiRegisterInstance.getUssApi(profileOne);
        const getUssApiMock = vi.fn();
        getUssApiMock.mockReturnValue(mockUssApi);
        apiRegisterInstance.getUssApi = getUssApiMock.bind(apiRegisterInstance);
        vi.spyOn(mockUssApi, "getSession").mockReturnValue(session);

        showQuickPick.mockReturnValueOnce("firstProfile");

        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });

        showInputBox.mockReturnValueOnce("/u/directorypath");

        vi.spyOn(Gui, "resolveQuickPick").mockImplementation(() => Promise.resolve(qpItem2));
        vi.spyOn(mockCommandApi, "issueUnixCommand").mockReturnValue("iplinfo0" as any);

        const actions = getUnixActions();
        (actions.history as any).mSearchHistory = [qpItem2.label];

        await actions.issueUnixCommand();

        expect(showQuickPick.mock.calls.length).toBe(1);
        expect(showQuickPick.mock.calls[0][0]).toEqual(["firstProfile", "secondProfile"]);
        expect(showQuickPick.mock.calls[0][1]).toEqual({
            canPickMany: false,
            ignoreFocusOut: true,
            placeHolder: "Select the profile to use to submit the Unix command",
        });
        expect(showInputBox.mock.calls.length).toBe(1);
        expect(appendLine.mock.calls.length).toBe(2);
        expect(appendLine.mock.calls[0][0]).toBe("> testUser@ssh:/u/directorypath $ /d iplinfo0");
        expect(appendLine.mock.calls[1][0]["commandResponse"]).toBe("iplinfo0");
        expect(showInformationMessage.mock.calls.length).toBe(0);
    });

    it("tests the issueUnixCommand function user escapes the quick pick box", async () => {
        showQuickPick.mockReturnValueOnce("firstProfile");
        showInputBox.mockReturnValueOnce("/u/directorypath");

        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });

        vi.spyOn(Gui, "resolveQuickPick").mockImplementation(() => Promise.resolve(undefined));

        const actions = getUnixActions();
        (actions.history as any).mSearchHistory = [qpItem2.label];

        await actions.issueUnixCommand();

        expect(showQuickPick.mock.calls.length).toBe(1);
        expect(showQuickPick.mock.calls[0][0]).toEqual(["firstProfile", "secondProfile"]);
        expect(showQuickPick.mock.calls[0][1]).toEqual({
            canPickMany: false,
            ignoreFocusOut: true,
            placeHolder: "Select the profile to use to submit the Unix command",
        });
        expect(showInputBox.mock.calls.length).toBe(1);
        expect(showInformationMessage.mock.calls.length).toBe(1);
    });

    it("tests the issueUnixCommand function user escapes the input box", async () => {
        showQuickPick.mockReturnValueOnce("firstProfile");
        showInputBox.mockReturnValueOnce("/directorypath");
        showInputBox.mockReturnValueOnce(undefined);

        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });

        vi.spyOn(Gui, "resolveQuickPick").mockImplementation(() => Promise.resolve(qpItem));

        await getUnixActions().issueUnixCommand();

        expect(showQuickPick.mock.calls.length).toBe(1);
        expect(showQuickPick.mock.calls[0][0]).toEqual(["firstProfile", "secondProfile"]);
        expect(showQuickPick.mock.calls[0][1]).toEqual({
            canPickMany: false,
            ignoreFocusOut: true,
            placeHolder: "Select the profile to use to submit the Unix command",
        });
        expect(showInputBox.mock.calls.length).toBe(2);
        expect(showInformationMessage.mock.calls.length).toBe(1);
    });

    it("tests the issueUnixCommand function - issueUnixCommand throws an error", async () => {
        showQuickPick.mockReturnValueOnce("firstProfile");
        showInputBox.mockReturnValueOnce("/u/directorypath");
        showInputBox.mockReturnValueOnce("/d iplinfo3");
        withProgress.mockRejectedValueOnce(Error("fake testError"));

        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });

        vi.spyOn(Gui, "resolveQuickPick").mockImplementation(() => Promise.resolve(qpItem));
        vi.spyOn(mockCommandApi, "issueUnixCommand").mockReturnValue("iplinfo3" as any);

        await getUnixActions().issueUnixCommand();

        expect(showQuickPick.mock.calls.length).toBe(1);
        expect(showQuickPick.mock.calls[0][0]).toEqual(["firstProfile", "secondProfile"]);
        expect(showQuickPick.mock.calls[0][1]).toEqual({
            canPickMany: false,
            ignoreFocusOut: true,
            placeHolder: "Select the profile to use to submit the Unix command",
        });
        expect(showInputBox.mock.calls.length).toBe(2);
        expect(showErrorMessage.mock.calls.length).toBe(1);
        expect(showErrorMessage.mock.calls[0][0]).toEqual("fake testError");
    });

    it("If nothing is entered in the input box of path", async () => {
        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });
        showQuickPick.mockReturnValueOnce("firstProfile");

        showInputBox.mockReturnValueOnce("");
        showInputBox.mockReturnValue("/d iplinfo0");

        await getUnixActions().issueUnixCommand();

        expect(showInformationMessage.mock.calls[0][0]).toEqual("Redirecting to Home Directory");
    });

    it("User escapes the inputBox of path being entered", async () => {
        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });
        showQuickPick.mockReturnValueOnce("firstProfile");

        showInputBox.mockReturnValueOnce(undefined);

        await getUnixActions().issueUnixCommand();
        expect(showInformationMessage.mock.calls.length).toBe(0);
    });

    it("tests the issueUnixCommand function user starts typing a value in quick pick", async () => {
        createQuickPick.mockReturnValueOnce({
            placeholder: 'Choose "Create new..." to define a new profile or select an existing profile to add to the Data Set Explorer',
            activeItems: [qpItem2],
            ignoreFocusOut: true,
            items: [qpItem, qpItem2],
            value: "/d m=cpu",
            show: vi.fn(() => {
                return {};
            }),
            hide: vi.fn(() => {
                return {};
            }),
            onDidAccept: vi.fn(() => {
                return {};
            }),
        });

        showQuickPick.mockReturnValueOnce("firstProfile");
        showInputBox.mockReturnValueOnce("/u/directorypath");
        showInputBox.mockReturnValueOnce(undefined);

        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });

        vi.spyOn(Gui, "resolveQuickPick").mockImplementation(() => Promise.resolve(qpItem));

        const actions = getUnixActions();
        (actions.history as any).mSearchHistory = [qpItem2.label];

        await actions.issueUnixCommand();

        expect(showQuickPick.mock.calls.length).toBe(1);
        expect(showQuickPick.mock.calls[0][0]).toEqual(["firstProfile", "secondProfile"]);
        expect(showQuickPick.mock.calls[0][1]).toEqual({
            canPickMany: false,
            ignoreFocusOut: true,
            placeHolder: "Select the profile to use to submit the Unix command",
        });
        expect(showInputBox.mock.calls.length).toBe(1);
    });

    it("tests the issueUnixCommand function user does not select a profile", async () => {
        Object.defineProperty(ProfileManagement, "getRegisteredProfileNameList", {
            value: vi.fn().mockReturnValue(["firstProfile"]),
            configurable: true,
        });
        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });
        showQuickPick.mockReturnValueOnce(undefined);

        await getUnixActions().issueUnixCommand();

        expect(showInformationMessage.mock.calls.length).toBe(0);
    });

    it("tests the issueUnixCommand function no profiles error", async () => {
        Object.defineProperty(ProfileManagement, "getRegisteredProfileNameList", {
            value: vi.fn().mockReturnValue([]),
            configurable: true,
        });
        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });
        await getUnixActions().issueUnixCommand();
        expect(showInformationMessage.mock.calls[0][0]).toEqual("No profiles available");
    });

    it("ssh profile not found", async () => {
        fetchSshProfiles = [];
        await (getUnixActions() as any).getSshProfile();
        expect(showErrorMessage.mock.calls.length).toBe(1);
        expect(showErrorMessage.mock.calls[0][0]).toEqual("No SSH profile found. Please create an SSH profile.");
    });

    it("the ssh profile does not have user and password", async () => {
        fetchSshProfiles = [
            {
                name: "ssh",
                type: "ssh",
                profile: {
                    host: "host.com",
                    port: 123,
                    user: "",
                    password: "",
                    privateKey: "",
                },
                message: "",
                failNotFound: false,
            } as imperative.IProfileLoaded,
        ];
        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });
        ((await getUnixActions()) as any).getSshProfile();
    });

    it("the ssh profile does not have port or host or both", async () => {
        fetchSshProfiles = [
            {
                name: "ssh",
                type: "ssh",
                profile: {
                    host: "host.com",
                    user: "testUser",
                },
                message: "",
                failNotFound: false,
            } as imperative.IProfileLoaded,
        ];
        await (getUnixActions() as any).getSshProfile();
        expect(showErrorMessage.mock.calls[0][0]).toEqual("SSH profile missing connection details. Please update.");
    });

    it("tests the selectServiceProfile function", async () => {
        await expect(
            getUnixActions().selectServiceProfile([
                {
                    name: "test1",
                },
            ] as any)
        ).resolves.toEqual({
            name: "test1",
        });
    });

    it("tests the selectServiceProfile function when user escapes", async () => {
        showQuickPick.mockReturnValueOnce(undefined);
        await expect(
            getUnixActions().selectServiceProfile([
                {
                    name: "test1",
                },
                {
                    name: "test2",
                },
            ] as any)
        ).resolves.toBe(undefined);
        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });
        expect(showInformationMessage.mock.calls.length).toBe(0);
    });

    it("uses the SSH profile name if one was selected", () => {
        UnixCommandHandler.getInstance().sshProfile = {
            name: "dev.ssh",
            type: "ssh",
            failNotFound: false,
            message: "",
            profile: { user: "testuser" },
        };
        expect(UnixCommandHandler.getInstance().formatCommandLine("ls -l")).toEqual("> testuser@dev.ssh:~ $ ls -l");
    });

    it("uses the node's profile name if an SSH profile was not selected", () => {
        UnixCommandHandler.getInstance().sshProfile = undefined as any;
        (UnixCommandHandler.getInstance() as any).nodeProfile = createIProfile();
        expect(UnixCommandHandler.getInstance().formatCommandLine("ls -l")).toEqual("> testuser@sestest:~ $ ls -l");
    });

    it("getCommand API is not implemented", async () => {
        Object.defineProperty(ZoweExplorerApiRegister, "getInstance", {
            value: vi.fn(() => {
                return {
                    getCommandApi: vi.fn(() => undefined),
                };
            }),
        });
        await getUnixActions().issueUnixCommand(testNode, null as any);
        expect(showErrorMessage.mock.calls[0][0]).toEqual("Issuing commands is not supported for this profile type, zosmf.");
    });

    it("issueUnixCommand API is not yet implemented", async () => {
        Object.defineProperty(ZoweExplorerApiRegister, "getInstance", {
            value: vi.fn(() => {
                return {
                    getCommandApi: vi.fn(() => ({
                        return: {
                            issueUnixCommand: vi.fn(),
                        },
                    })),
                };
            }),
        });
        await getUnixActions().issueUnixCommand(testNode, null as any);
        expect(showErrorMessage.mock.calls[0][0]).toEqual("Issuing UNIX commands is not supported for this profile type, zosmf.");
    });

    it("tests the issueUnixCommand function user does not select a profile - userSelectProfile", async () => {
        Object.defineProperty(ProfileManagement, "getRegisteredProfileNameList", {
            value: vi.fn().mockReturnValue(["firstProfile"]),
            configurable: true,
        });
        Object.defineProperty(profInstance, "getDefaultProfile", {
            value: vi.fn().mockReturnValueOnce({ profile: { user: "testuser", password: "testpassword" } } as any),
            configurable: true,
        });
        showQuickPick.mockReturnValueOnce(undefined);

        await getUnixActions().selectNodeProfile(Definitions.Trees.USS);

        expect(showInformationMessage.mock.calls.length).toBe(0);
    });

    describe("host key verification (private methods)", () => {
        const keyInfo = { fingerprint: "SHA256:presented", key: "presented-key-b64", changed: false };
        const sshProfile = { name: "ssh", type: "ssh", profile: { host: "host.com", port: 22 } };

        const setup = (autoStore = true) => {
            const actions = getUnixActions();
            const sshSession = { ISshSession: { hostname: "host.com" } } as any;
            const updateProperty = vi.fn().mockResolvedValue(undefined);
            actions.sshProfile = sshProfile as any;
            (actions.profileInstance as any).getProfileInfo = vi.fn().mockResolvedValue({
                getTeamConfig: () => ({ properties: { autoStore } }),
                updateProperty,
            });
            (actions as any).attachHostKeyVerifier(sshSession);
            return { sshSession, updateProperty };
        };

        beforeEach(() => {
            vi.spyOn(ZoweLogger, "warn").mockImplementation(() => undefined);
            vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
            vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
            vi.spyOn(SshKnownHosts, "verify").mockReturnValue({ status: "unknown" });
        });

        it("should reuse terminal SSH trust from known_hosts without prompting or writing to the profile", async () => {
            const { sshSession, updateProperty } = setup();
            const key = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from("server key")]).toString("base64");
            vi.mocked(SshKnownHosts.verify).mockReturnValue({ status: "trusted" });
            const quickPick = vi.spyOn(Gui, "showQuickPick");

            expect(await new Promise<boolean>((resolve) => Shell.hostVerifier(sshSession)(Buffer.from(key, "base64"), resolve))).toBe(true);
            expect(quickPick).not.toHaveBeenCalled();
            expect(updateProperty).not.toHaveBeenCalled();
        });

        it("should trust an unknown key the user accepts and save it to the selected ssh profile", async () => {
            const { sshSession, updateProperty } = setup();
            vi.spyOn(Gui, "showQuickPick").mockResolvedValue("Trust and continue" as any);

            const trusted = await sshSession.hostKeyVerifier(keyInfo);

            expect(trusted).toBe(true);
            expect(sshSession.ISshSession.hostKey).toBe("presented-key-b64");
            expect(updateProperty).toHaveBeenCalledWith({
                profileName: "ssh",
                profileType: "ssh",
                property: "hostKey",
                value: "presented-key-b64",
                setSecure: false,
            });
        });

        it("should reject an unknown key the user declines and save nothing", async () => {
            const { sshSession, updateProperty } = setup();
            vi.spyOn(Gui, "showQuickPick").mockResolvedValue(undefined as any);

            const trusted = await sshSession.hostKeyVerifier(keyInfo);

            expect(trusted).toBe(false);
            expect(sshSession.ISshSession.hostKey).toBeUndefined();
            expect(updateProperty).not.toHaveBeenCalled();
        });

        it("should refuse a changed key without prompting or saving", async () => {
            const { sshSession, updateProperty } = setup();
            const quickPick = vi.spyOn(Gui, "showQuickPick");

            const trusted = await sshSession.hostKeyVerifier({ ...keyInfo, changed: true, pinnedFingerprint: "SHA256:saved" });

            expect(trusted).toBe(false);
            expect(quickPick).not.toHaveBeenCalled();
            expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringContaining("does not match the host key saved in the ssh profile"));
            expect(updateProperty).not.toHaveBeenCalled();
        });

        it("should still trust the key for this connection but warn when autoStore is disabled", async () => {
            const { sshSession, updateProperty } = setup(false);
            vi.spyOn(Gui, "showQuickPick").mockResolvedValue("Trust and continue" as any);

            const trusted = await sshSession.hostKeyVerifier(keyInfo);

            expect(trusted).toBe(true);
            expect(updateProperty).not.toHaveBeenCalled();
            expect(Gui.warningMessage).toHaveBeenCalledWith(expect.stringContaining("autoStore is disabled"));
        });

        it("should still trust the key for this connection but warn when saving it fails", async () => {
            const { sshSession, updateProperty } = setup();
            updateProperty.mockRejectedValue(new Error("cannot write config"));
            vi.spyOn(Gui, "showQuickPick").mockResolvedValue("Trust and continue" as any);

            const trusted = await sshSession.hostKeyVerifier(keyInfo);

            expect(trusted).toBe(true);
            expect(Gui.warningMessage).toHaveBeenCalledWith(expect.stringContaining("Could not save the host key"));
        });

        it("should fail gracefully and log warnings if getProfileInfo throws inside saveHostKey", async () => {
            const { sshSession } = setup();
            const actions = getUnixActions();
            actions.sshProfile = sshProfile as any;
            (actions.profileInstance as any).getProfileInfo = vi.fn().mockRejectedValue(new Error("Database offline"));
            vi.spyOn(Gui, "showQuickPick").mockResolvedValue("Trust and continue" as any);

            const trusted = await sshSession.hostKeyVerifier(keyInfo);

            expect(trusted).toBe(true);
            expect(Gui.warningMessage).toHaveBeenCalledWith(expect.stringContaining("Could not save the host key"));
        });
    });

    describe("validateSshConnection (private method)", () => {
        it("should return 'inactive' when Shell.isConnectionValid returns false", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com", privateKey: "someKey" } };
            const sampleSshProfile = { profile: { host: "host.com" }, type: "ssh" };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleSshProfile as any;

            (Shell.isConnectionValid as Mock).mockResolvedValue(false);

            const result = await (actions as any).validateSshConnection(sampleSshProfile, "ssh");

            expect(result).toBe("inactive");
            expect(Shell.isConnectionValid).toHaveBeenCalledWith(sampleSshSession);
        });

        it("should return 'active' when Shell.isConnectionValid returns true", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com", privateKey: "someKey" } };
            const sampleSshProfile = { profile: { host: "host.com" }, type: "ssh" };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleSshProfile as any;

            (Shell.isConnectionValid as Mock).mockResolvedValue(true);

            const result = await (actions as any).validateSshConnection(sampleSshProfile, "ssh");

            expect(result).toBe("active");
            expect(Shell.isConnectionValid).toHaveBeenCalledWith(sampleSshSession);
        });

        it("should return 'inactive' when Shell.isConnectionValid rejects because the host key was refused", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com", privateKey: "someKey" } };
            const sampleSshProfile = { profile: { host: "host.com" }, type: "ssh" };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleSshProfile as any;

            (Shell.isConnectionValid as Mock).mockRejectedValue(new Error("Host key verification failed"));

            const result = await (actions as any).validateSshConnection(sampleSshProfile, "ssh");

            expect(result).toBe("inactive");
        });

        it("should rethrow the error when Shell.isConnectionValid rejects with other errors", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com", privateKey: "someKey" } };
            const sampleSshProfile = { profile: { host: "host.com" }, type: "ssh" };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleSshProfile as any;

            (Shell.isConnectionValid as Mock).mockRejectedValue(new Error("Connection timeout"));

            await expect((actions as any).validateSshConnection(sampleSshProfile, "ssh")).rejects.toThrow("Connection timeout");
        });

        it("should return 'unverified' when profile type is not ssh", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com" } };
            const sampleProfile = { profile: { host: "host.com" }, type: "zosmf" };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleProfile as any;

            const result = await (actions as any).validateSshConnection(sampleProfile, "zosmf");

            expect(result).toBe("unverified");
        });

        it("should return 'unverified' when profile host does not match session hostname", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com" } };
            const sampleSshProfile = { profile: { host: "different-host.com" }, type: "ssh" };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleSshProfile as any;

            const result = await (actions as any).validateSshConnection(sampleSshProfile, "ssh");

            expect(result).toBe("unverified");
        });

        it("should update credentials and return 'active' when privateKey is null and credentials are updated successfully", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com", privateKey: null } };
            const sampleSshProfile = { profile: { host: "host.com", user: "oldUser" }, type: "ssh" };
            const updatedProfile = { profile: { host: "host.com", user: "newUser", password: "newPassword" } };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleSshProfile as any;

            vi.spyOn(ZoweVsCodeExtension, "updateCredentials").mockResolvedValue(updatedProfile as any);
            (Shell.isConnectionValid as Mock).mockResolvedValue(true);

            const result = await (actions as any).validateSshConnection(sampleSshProfile, "ssh");

            expect(result).toBe("active");
            expect(ZoweVsCodeExtension.updateCredentials).toHaveBeenCalled();
            expect(sampleSshSession.ISshSession.password).toBe("newPassword");
            expect(sampleSshSession.ISshSession.user).toBe("newUser");
        });

        it("should return 'unverified' when privateKey is null and updateCredentials returns undefined", async () => {
            const actions = getUnixActions();
            const sampleSshSession = { ISshSession: { hostname: "host.com", privateKey: null } };
            const sampleSshProfile = { profile: { host: "host.com" }, type: "ssh" };

            actions.sshSession = sampleSshSession as any;
            actions.sshProfile = sampleSshProfile as any;

            vi.spyOn(ZoweVsCodeExtension, "updateCredentials").mockResolvedValue(undefined);

            const result = await (actions as any).validateSshConnection(sampleSshProfile, "ssh");

            expect(result).toBe("unverified");
            expect(ZoweVsCodeExtension.updateCredentials).toHaveBeenCalled();
        });
        it("should return 'active' when user is not set in session and is set in profile", async () => {
            // This workaround can be removed once the following CLI issue is resolved:
            // https://github.com/zowe/zowe-cli/issues/2646
            const actions = getUnixActions();
            const sampleSshSession: any = {
                ISshSession: { hostname: "host.com", privateKey: "someKey", tokenType: "someTokenType", tokenValue: "someTokenValue" },
            };
            const sampleSshProfile = { profile: { host: "host.com", user: "newUser" }, type: "ssh" };

            actions.sshSession = sampleSshSession;
            actions.sshProfile = sampleSshProfile as any;

            (Shell.isConnectionValid as Mock).mockResolvedValue(true);

            const result = await (actions as any).validateSshConnection(sampleSshProfile, "ssh");

            expect(result).toBe("active");
            expect(sampleSshSession.ISshSession.user).toBe("newUser");
            expect(Shell.isConnectionValid).toHaveBeenCalledWith(sampleSshSession);
        });
    });

    describe("getSshCmdArgs and issueUnixCommand integrations", () => {
        it("should pass the profile hostKey to the session configuration and call attachHostKeyVerifier", async () => {
            const actions = getUnixActions();
            const spyAttach = vi.spyOn(actions as any, "attachHostKeyVerifier");
            const profileWithHostKey = {
                name: "ssh-profile",
                type: "ssh",
                profile: {
                    host: "pinnedhost.com",
                    port: 22,
                    user: "pinneduser",
                    hostKey: "my-pinned-key",
                },
                message: "",
                failNotFound: false,
            };

            vi.spyOn(actions.profileInstance, "fetchAllProfilesByType").mockResolvedValue([profileWithHostKey]);
            vi.spyOn(actions, "selectServiceProfile").mockResolvedValue(profileWithHostKey);
            vi.spyOn(actions.profileInstance, "profileValidationHelper").mockResolvedValue("active");

            showQuickPick.mockResolvedValue("ssh-profile");
            showInputBox.mockResolvedValue("/u/path");

            let createdSessCfg: any = null;
            SshSession.createSshSessCfgFromArgs = vi.fn((args: any) => {
                createdSessCfg = args;
                return { hostKey: args.hostKey };
            });

            const originalGetInstance = ZoweExplorerApiRegister.getInstance;
            Object.defineProperty(ZoweExplorerApiRegister, "getInstance", {
                value: vi.fn(() => ({
                    getCommandApi: vi.fn(() => ({
                        sshProfileRequired: vi.fn().mockReturnValue(true),
                        issueUnixCommand: vi.fn().mockReturnValue(Promise.resolve("")),
                    })),
                })),
                configurable: true,
            });

            // Re-mock getCommandApi directly on the register mock
            Object.defineProperty(ZoweExplorerApiRegister, "getCommandApi", {
                value: vi.fn(() => ({
                    sshProfileRequired: vi.fn().mockReturnValue(true),
                    issueUnixCommand: vi.fn().mockReturnValue(Promise.resolve("")),
                })),
                configurable: true,
            });

            // Set nodeProfile so that selection steps are bypassed if appropriate, or ensure it uses a node mock
            (actions as any).nodeProfile = profileOne;

            await actions.issueUnixCommand();

            Object.defineProperty(ZoweExplorerApiRegister, "getInstance", {
                value: originalGetInstance,
                configurable: true,
            });

            expect(spyAttach).toHaveBeenCalled();
            expect(createdSessCfg).not.toBeNull();
            expect(createdSessCfg.hostKey).toBe("my-pinned-key");
        });
    });

    describe("runCommand", () => {
        it("wraps the command with the SSH_TTY redirect when the profile's command API requires SSH", () => {
            const actions = getUnixActions();
            const issueUnixCommand = vi.fn().mockResolvedValue("output");
            vi.spyOn(ZoweExplorerApiRegister, "getCommandApi").mockReturnValue({
                sshProfileRequired: vi.fn().mockReturnValue(true),
                issueUnixCommand,
            } as any);

            actions.runCommand(profileOne, "ls -l");

            expect(issueUnixCommand).toHaveBeenCalledWith(
                `if [ -n "$SSH_TTY" ]; then $SHELL <$SSH_TTY >$SSH_TTY 2>$SSH_TTY | ls -l; else ls -l; fi`,
                actions.sshCwd,
                actions.sshSession
            );
        });

        it("passes the command as-is when the profile's command API does not require SSH (extender profile)", () => {
            const actions = getUnixActions();
            const issueUnixCommand = vi.fn().mockResolvedValue("output");
            vi.spyOn(ZoweExplorerApiRegister, "getCommandApi").mockReturnValue({
                sshProfileRequired: vi.fn().mockReturnValue(false),
                issueUnixCommand,
            } as any);

            actions.runCommand(profileOne, "ls -l");

            expect(issueUnixCommand).toHaveBeenCalledWith("ls -l", actions.sshCwd, actions.sshSession);
        });

        it("passes the command as-is when the command API does not implement sshProfileRequired", () => {
            const actions = getUnixActions();
            const issueUnixCommand = vi.fn().mockResolvedValue("output");
            vi.spyOn(ZoweExplorerApiRegister, "getCommandApi").mockReturnValue({ issueUnixCommand } as any);

            actions.runCommand(profileOne, "ls -l");

            expect(issueUnixCommand).toHaveBeenCalledWith("ls -l", actions.sshCwd, actions.sshSession);
        });

        it("ignores the shared isSshRequiredForProf flag and uses the profile argument's command API", () => {
            const actions = getUnixActions();
            actions.isSshRequiredForProf = false;
            const issueUnixCommand = vi.fn().mockResolvedValue("output");
            vi.spyOn(ZoweExplorerApiRegister, "getCommandApi").mockReturnValue({
                sshProfileRequired: vi.fn().mockReturnValue(true),
                issueUnixCommand,
            } as any);

            actions.runCommand(profileOne, "ls -l");

            expect(issueUnixCommand).toHaveBeenCalledWith(
                `if [ -n "$SSH_TTY" ]; then $SHELL <$SSH_TTY >$SSH_TTY 2>$SSH_TTY | ls -l; else ls -l; fi`,
                actions.sshCwd,
                actions.sshSession
            );
        });

        it("clears nodeProfile and sshProfile when useIntegratedTerminal is false", () => {
            const actions = getUnixActions();
            (actions as any).useIntegratedTerminal = false;
            (actions as any).nodeProfile = profileOne;
            actions.sshProfile = { name: "ssh", type: "ssh", message: "", failNotFound: false } as any;
            actions.isSshRequiredForProf = false;
            const issueUnixCommand = vi.fn().mockResolvedValue("output");
            vi.spyOn(ZoweExplorerApiRegister, "getCommandApi").mockReturnValue({ issueUnixCommand } as any);

            actions.runCommand(profileOne, "pwd");

            expect((actions as any).nodeProfile).toBeUndefined();
            expect(actions.sshProfile).toBeUndefined();
        });

        it("does not clear nodeProfile and sshProfile when useIntegratedTerminal is true", () => {
            const actions = getUnixActions();
            (actions as any).useIntegratedTerminal = true;
            (actions as any).nodeProfile = profileOne;
            actions.sshProfile = { name: "ssh", type: "ssh", message: "", failNotFound: false } as any;
            actions.isSshRequiredForProf = false;
            const issueUnixCommand = vi.fn().mockResolvedValue("output");
            vi.spyOn(ZoweExplorerApiRegister, "getCommandApi").mockReturnValue({ issueUnixCommand } as any);

            actions.runCommand(profileOne, "pwd");

            expect((actions as any).nodeProfile).toBe(profileOne);
            expect(actions.sshProfile).toBeDefined();
        });
    });
});
