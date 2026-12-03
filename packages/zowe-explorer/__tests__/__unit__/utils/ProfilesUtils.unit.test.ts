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

import * as fs from "fs";
import * as path from "path";
import * as util from "util";
import * as vscode from "vscode";
import {
    AuthHandler,
    ErrorCorrelator,
    Gui,
    IZoweTreeNode,
    imperative,
    ProfilesCache,
    ZoweVsCodeExtension,
    FsAbstractUtils,
    FileManagement,
} from "@zowe/zowe-explorer-api";
import {
    createAltTypeIProfile,
    createInstanceOfProfile,
    createIProfile,
    createISession,
    createValidIProfile,
} from "../../__mocks__/mockCreators/shared";
import { MockedProperty } from "../../__mocks__/mockUtils";
import { Constants } from "../../../src/configuration/Constants";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";
import { SettingsConfig } from "../../../src/configuration/SettingsConfig";
import { Profiles } from "../../../src/configuration/Profiles";
import { ZoweExplorerExtender } from "../../../src/extending/ZoweExplorerExtender";
import { FilterItem } from "../../../src/management/FilterManagement";
import { ProfilesUtils } from "../../../src/utils/ProfilesUtils";
import { AuthUtils } from "../../../src/utils/AuthUtils";
import { ZoweLocalStorage } from "../../../src/tools/ZoweLocalStorage";
import { Definitions } from "../../../src/configuration/Definitions";
import { createDatasetSessionNode } from "../../__mocks__/mockCreators/datasets";
import { SharedTreeProviders } from "../../../src/trees/shared/SharedTreeProviders";
import { IProfAttrs, SessConstants } from "@zowe/imperative";

vi.mock("../../../src/tools/ZoweLogger");
vi.mock("../../../src/tools/ZoweLocalStorage");
vi.mock("fs");

// `createBlockMocks` permanently replaces this static, so keep a reference to the real implementation for the
// test cases that exercise it directly.
const realCheckDefaultCredentialManager = ProfilesUtils.checkDefaultCredentialManager;

describe("ProfilesUtils unit tests", () => {
    beforeAll(() => {
        (SessConstants as any).AUTH_TYPE_NONE = "none";
    });
    afterEach(() => {
        vi.clearAllMocks();
    });

    describe("getCredentialManagerOptions", () => {
        it("should call ProfilesCache.getCredentialManagerOptions", () => {
            const getCredMgrOptionsSpy = vi.spyOn(ProfilesCache, "getCredentialManagerOptions").mockReturnValue({ key: "value" });
            const options = ProfilesUtils.getCredentialManagerOptions();
            expect(getCredMgrOptionsSpy).toHaveBeenCalledTimes(1);
            expect(options).toEqual({ key: "value" });
        });
    });

    function createBlockMocks(): { [key: string]: any } {
        const newMocks = {
            mockExistsSync: vi.fn().mockReturnValue(true),
            mockReadFileSync: vi.fn(),
            mockWriteFileSync: vi.fn(),
            mockOpenSync: vi.fn().mockReturnValue(process.stdout.fd),
            mockMkdirSync: vi.fn(),
            mockGetDirectValue: vi.fn(),
            mockFileRead: { overrides: { CredentialManager: "@zowe/cli" } },
            zoweDir: path.normalize("__tests__/.zowe/settings/imperative.json"),
            profInstance: createInstanceOfProfile(createValidIProfile()),
        };
        Object.defineProperty(Constants, "PROFILES_CACHE", {
            value: newMocks.profInstance,
            configurable: true,
        });

        Object.defineProperty(fs, "existsSync", { value: newMocks.mockExistsSync, configurable: true });
        Object.defineProperty(fs, "readFileSync", { value: newMocks.mockReadFileSync, configurable: true });
        vi.spyOn(fs, "writeFileSync").mockImplementation(newMocks.mockWriteFileSync);
        Object.defineProperty(fs, "openSync", { value: newMocks.mockOpenSync, configurable: true });
        Object.defineProperty(fs, "mkdirSync", { value: newMocks.mockMkdirSync, configurable: true });
        Object.defineProperty(Gui, "errorMessage", { value: vi.fn(), configurable: true });
        Object.defineProperty(Gui, "infoMessage", { value: vi.fn(), configurable: true });
        Object.defineProperty(ZoweLogger, "warn", { value: vi.fn(), configurable: true });
        Object.defineProperty(ZoweLogger, "info", { value: vi.fn(), configurable: true });
        Object.defineProperty(SettingsConfig, "getDirectValue", { value: newMocks.mockGetDirectValue, configurable: true });
        Object.defineProperty(ProfilesUtils, "PROFILE_SECURITY", { value: Constants.ZOWE_CLI_SCM, configurable: true });
        Object.defineProperty(ProfilesUtils, "checkDefaultCredentialManager", { value: vi.fn(), configurable: true });
        return newMocks;
    }

    describe("errorHandling", () => {
        const profileInfoMock = () => ({
            getTeamConfig: () => ({
                properties: {
                    profiles: {
                        sestest: createValidIProfile().profile,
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
            }),
        });
        beforeEach(() => {
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getCommonApi: () => ({
                    getSession: () => createISession(),
                }),
                getExplorerExtenderApi: () => {
                    return {
                        getProfilesCache: () => {
                            return {
                                getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                            };
                        },
                    };
                },
            } as any);
        });

        it("should log error details", async () => {
            createBlockMocks();
            const errorDetails = new Error("i haz error");
            const scenario = "Task failed successfully";
            await AuthUtils.errorHandling(errorDetails, { scenario });
            expect(Gui.errorMessage).toHaveBeenCalledWith(errorDetails.message, { items: ["Show log", "Troubleshoot"] });
            expect(ZoweLogger.error).toHaveBeenCalledWith(
                `${errorDetails.toString()}\n` + util.inspect({ errorDetails, ...{ scenario, profile: undefined } }, { depth: null })
            );
        });

        it("should log error details for object with circular reference", async () => {
            createBlockMocks();
            const errorJson: Record<string, any> = { details: "i haz error" };
            errorJson.details2 = errorJson;
            const errorDetails = new imperative.ImperativeError({
                msg: "Circular reference",
                causeErrors: errorJson,
            });
            const scenario = "Task failed successfully";
            await AuthUtils.errorHandling(errorDetails, { scenario });
            // eslint-disable-next-line @typescript-eslint/restrict-plus-operands
            expect(Gui.errorMessage).toHaveBeenCalledWith(errorDetails.message, { items: ["Show log", "Troubleshoot"] });
            expect(ZoweLogger.error).toHaveBeenCalledWith(
                `Error: ${errorDetails.message}\n` + util.inspect({ errorDetails, ...{ scenario, profile: undefined } }, { depth: null })
            );
        });

        it("should handle error and open config file", async () => {
            const errorDetails = new imperative.ImperativeError({
                msg: "Invalid hostname",
                errorCode: 404 as unknown as string,
            });
            const scenario = "Task failed successfully";
            const openConfigForMissingHostnameMock = vi.spyOn(AuthUtils, "openConfigForMissingHostname");
            Object.defineProperty(Constants, "PROFILES_CACHE", {
                value: {
                    getProfileInfo: () => ({
                        getTeamConfig: () => ({ exists: true }),
                        getAllProfiles: () => [
                            {
                                profName: "test",
                                profLoc: {
                                    osLoc: ["test"],
                                },
                            },
                        ],
                    }),
                    openConfigFile: vi.fn(),
                },
                configurable: true,
            });
            await AuthUtils.errorHandling(errorDetails, { scenario });
            expect(openConfigForMissingHostnameMock).toHaveBeenCalled();
        });

        it("should handle bad hostname error", async () => {
            const errorDetails = new imperative.ImperativeError({
                msg: "protocol should not be included in hostname",
            });
            const scenario = "Task failed successfully";
            const openConfigForMissingHostnameMock = vi.spyOn(AuthUtils, "openConfigForMissingHostname");
            const errorCorrelatorGetInstanceMock = vi.spyOn(ErrorCorrelator, "getInstance");
            await AuthUtils.errorHandling(errorDetails, { scenario });
            expect(openConfigForMissingHostnameMock).not.toHaveBeenCalled();
            expect(errorCorrelatorGetInstanceMock).toHaveBeenCalled();
        });

        it("should handle error for invalid credentials and prompt for authentication - credentials entered", async () => {
            const errorDetails = new imperative.ImperativeError({
                msg: "Invalid credentials",
                errorCode: Number(401).toString(),
                additionalDetails: "Authentication is not valid or expired.",
            });
            const scenario = "Task failed successfully";
            const showMessageSpy = vi.spyOn(Gui, "errorMessage").mockImplementation(() => Promise.resolve("Update Credentials"));
            const promptCredsSpy = vi.fn().mockResolvedValueOnce(["someusername", "pw"]);
            const ssoLoginSpy = vi.fn();
            const profile = createIProfile();
            // disable locking mechanism for this test, will be tested in separate test cases

            Object.defineProperty(Constants, "PROFILES_CACHE", {
                value: {
                    promptCredentials: promptCredsSpy,
                    ssoLogin: ssoLoginSpy,
                    getProfileInfo: profileInfoMock,
                    getLoadedProfConfig: () => profile,
                    getDefaultProfile: () => ({}),
                    getPropsForProfile: () => ["tokenValue"],
                    loadNamedProfile: () => profile,
                    shouldRemoveTokenFromProfile: () => vi.fn(),
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                    profileHasSecureToken: vi.fn().mockResolvedValue(false),
                },
                configurable: true,
            });
            const unlockProfileMock = vi.spyOn(AuthHandler, "unlockProfile").mockImplementation((() => undefined) as any);
            await AuthUtils.errorHandling(errorDetails, { profile, scenario });

            expect(showMessageSpy).toHaveBeenCalledTimes(1);
            expect(promptCredsSpy).toHaveBeenCalledTimes(1);

            expect(ssoLoginSpy).not.toHaveBeenCalled();
            // ensure profile is unlocked after successful credential update
            expect(unlockProfileMock).toHaveBeenCalledWith(profile.name, true);
            showMessageSpy.mockClear();
            promptCredsSpy.mockClear();
            unlockProfileMock.mockRestore();
        });

        it("should handle token error and proceed to login", async () => {
            const errorDetails = new imperative.ImperativeError({
                msg: "Invalid credentials",
                errorCode: "401",
                additionalDetails: "Token is not valid or expired.",
            });
            const scenario = "Task failed successfully";
            const showErrorSpy = vi.spyOn(Gui, "errorMessage");
            const showMessageSpy = vi.spyOn(Gui, "showMessage").mockImplementation(() => Promise.resolve("Log in to Authentication Service"));

            // simulate successful SSO login
            const ssoLoginSpy = vi.fn().mockResolvedValueOnce(true);
            const promptCredentialsSpy = vi.fn();
            const profile = createIProfile();
            const unlockProfileMock = vi.spyOn(AuthHandler, "unlockProfile").mockImplementation((() => undefined) as any);
            const setAuthCancelledMock = vi.spyOn(AuthHandler, "setAuthCancelled").mockImplementation((() => undefined) as any);
            Object.defineProperty(Constants, "PROFILES_CACHE", {
                value: {
                    getProfileInfo: profileInfoMock,
                    getLoadedProfConfig: () => profile,
                    getDefaultProfile: () => ({}),
                    getPropsForProfile: () => ["tokenValue"],
                    loadNamedProfile: () => profile,
                    shouldRemoveTokenFromProfile: () => vi.fn(),
                    ssoLogin: ssoLoginSpy,
                    promptCredentials: promptCredentialsSpy,
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                    profileHasSecureToken: vi.fn().mockResolvedValue(false),
                },
                configurable: true,
            });
            await AuthUtils.errorHandling(errorDetails, { profile, scenario });
            // ensure profile is unlocked after successful SSO login
            expect(unlockProfileMock).toHaveBeenCalledWith(profile.name, true);
            expect(showMessageSpy).toHaveBeenCalledTimes(1);
            expect(ssoLoginSpy).toHaveBeenCalledTimes(1);
            expect(showErrorSpy).not.toHaveBeenCalled();
            expect(promptCredentialsSpy).not.toHaveBeenCalled();
            showErrorSpy.mockClear();
            showMessageSpy.mockClear();
            ssoLoginSpy.mockClear();
            setAuthCancelledMock.mockRestore();
        });
        it("should handle credential error - no selection made for update", async () => {
            const errorDetails = new imperative.ImperativeError({
                msg: "Invalid credentials",
                errorCode: "401",
                additionalDetails: "All configured authentication methods failed",
            });
            const moreInfo = "Task failed successfully";
            Object.defineProperty(vscode, "env", {
                value: {
                    appName: "Visual Studio Code",
                },
                configurable: true,
            });
            const showErrorSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
            const setAuthCancelledMock = vi.spyOn(AuthHandler, "setAuthCancelled").mockImplementation((() => undefined) as any);
            const showMsgSpy = vi.spyOn(Gui, "showMessage");
            const promptCredentialsSpy = vi.fn();
            const ssoLogin = vi.fn();
            const profile = { type: "zosmf" } as any;
            Object.defineProperty(Constants, "PROFILES_CACHE", {
                value: {
                    promptCredentials: promptCredentialsSpy,
                    ssoLogin,
                    getProfileInfo: profileInfoMock,
                    getLoadedProfConfig: () => profile,
                    getDefaultProfile: () => ({}),
                    getPropsForProfile: () => ["tokenValue"],
                    loadNamedProfile: () => profile,
                    shouldRemoveTokenFromProfile: () => vi.fn(),
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                    profileHasSecureToken: vi.fn().mockResolvedValue(false),
                },
                configurable: true,
            });
            await AuthUtils.errorHandling(errorDetails, { profile, scenario: moreInfo });

            expect(showErrorSpy).toHaveBeenCalledTimes(1);
            expect(ssoLogin).not.toHaveBeenCalled();
            // expect(promptCredentialsSpy).not.toHaveBeenCalled();
            // expect(ssoLogin).toHaveBeenCalledTimes(1);

            expect(showMsgSpy).not.toHaveBeenCalledWith("Operation Cancelled");
            showErrorSpy.mockClear();
            showMsgSpy.mockClear();
            promptCredentialsSpy.mockClear();
            setAuthCancelledMock.mockRestore();
        });
    });

    describe("readConfigFromDisk", () => {
        Object.defineProperty(vscode.workspace, "workspaceFolders", {
            value: [
                {
                    uri: {
                        scheme: "file",
                        fsPath: "./test",
                    },
                },
            ],
            configurable: true,
        });

        it("should readConfigFromDisk and find default profiles", async () => {
            const mockReadProfilesFromDisk = vi.fn();
            vi.spyOn(ProfilesUtils, "setupProfileInfo").mockReturnValueOnce({
                readProfilesFromDisk: mockReadProfilesFromDisk,
                getTeamConfig: () => ({
                    exists: true,
                    layers: [
                        {
                            path: "test",
                            exists: true,
                            properties: {
                                defaults: "test",
                            },
                        },
                        {
                            path: "test",
                            exists: true,
                            properties: {},
                        },
                    ],
                }),
            } as never);
            const loggerSpy = vi.spyOn(ZoweLogger, "debug");
            await expect(ProfilesUtils.readConfigFromDisk()).resolves.not.toThrow();
            expect(mockReadProfilesFromDisk).toHaveBeenCalledTimes(1);
            expect(loggerSpy).toHaveBeenLastCalledWith(expect.stringContaining(`Path: test, Found with the following defaults: "test"`));
        });

        it("should readConfigFromDisk and log 'Not Available'", async () => {
            const mockReadProfilesFromDisk = vi.fn();
            vi.spyOn(ProfilesUtils, "setupProfileInfo").mockResolvedValueOnce({
                readProfilesFromDisk: mockReadProfilesFromDisk,
                getTeamConfig: () => ({
                    exists: true,
                    layers: [
                        {
                            path: "test",
                            exists: false,
                            properties: {},
                        },
                    ],
                }),
            } as never);
            const loggerSpy = vi.spyOn(ZoweLogger, "debug");
            await expect(ProfilesUtils.readConfigFromDisk()).resolves.not.toThrow();
            expect(mockReadProfilesFromDisk).toHaveBeenCalledTimes(1);
            expect(loggerSpy).toHaveBeenLastCalledWith(expect.stringContaining("Path: test, Not available"));
        });

        it("should keep Imperative error details if readConfigFromDisk fails", async () => {
            const impErr = new imperative.ImperativeError({ msg: "Unexpected Imperative error" });
            const mockReadProfilesFromDisk = vi.fn().mockRejectedValue(impErr);
            vi.spyOn(ProfilesUtils, "setupProfileInfo").mockResolvedValueOnce({
                readProfilesFromDisk: mockReadProfilesFromDisk,
                getTeamConfig: () => ({ exists: true }),
            } as never);
            (ProfilesUtils as any).mProfileInfo = undefined;
            await expect(ProfilesUtils.readConfigFromDisk()).rejects.toBe(impErr);
            expect(mockReadProfilesFromDisk).toHaveBeenCalledTimes(1);
            expect((ProfilesUtils as any).mProfileInfo).toBeUndefined();
        });

        it("should warn the user when using team config with a missing schema", async () => {
            vi.spyOn(ProfilesUtils, "setupProfileInfo").mockResolvedValueOnce({
                readProfilesFromDisk: vi.fn(),
                hasValidSchema: false,
                getTeamConfig: () => ({
                    exists: true,
                    layers: [
                        {
                            path: "test",
                            exists: true,
                            properties: {
                                defaults: "test",
                            },
                        },
                        {
                            path: "test",
                            exists: true,
                            properties: {},
                        },
                    ],
                }),
            } as never);
            const warnMsgSpy = vi.spyOn(Gui, "warningMessage");
            await ProfilesUtils.readConfigFromDisk(true);
            expect(warnMsgSpy).toHaveBeenCalledWith(
                "No valid schema was found for the active team configuration. This may introduce issues with profiles in Zowe Explorer."
            );
        });
    });

    describe("promptCredentials", () => {
        const prof = {
            getAllProfiles: vi.fn().mockReturnValue([]),
            isSecured: vi.fn().mockReturnValue(true),
            readProfilesFromDisk: vi.fn(),
            getTeamConfig: () => ({ properties: { autoStore: true } }),
        };
        it("calls getProfileInfo", async () => {
            const mockProfileInstance = new Profiles(imperative.Logger.getAppLogger());
            const getProfileInfoSpy = vi.spyOn(Profiles.prototype, "getProfileInfo");
            vi.spyOn(ProfilesCache.prototype, "getProfileInfo").mockResolvedValue(prof as unknown as imperative.ProfileInfo);
            vi.spyOn(ProfilesCache.prototype, "getLoadedProfConfig").mockResolvedValue({
                profile: prof,
            } as unknown as imperative.IProfileLoaded);
            Object.defineProperty(Constants, "PROFILES_CACHE", { value: mockProfileInstance, configurable: true });
            Object.defineProperty(vscode.window, "showInputBox", {
                value: vi.fn().mockResolvedValue("emptyConfig"),
                configurable: true,
            });
            vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue([]);
            await ProfilesUtils.promptCredentials(null as any);
            expect(getProfileInfoSpy).toHaveBeenCalled();
        });

        it("calls unlockProfile once credentials are provided", async () => {
            const mockProfileInstance = new Profiles(imperative.Logger.getAppLogger());
            const promptCredentialsProfilesMock = vi.spyOn(mockProfileInstance, "promptCredentials").mockResolvedValueOnce(["someusername", "pw"]);
            const updateCachedProfileMock = vi.spyOn(mockProfileInstance, "updateCachedProfile").mockResolvedValueOnce(undefined);
            const profile = createIProfile();
            Object.defineProperty(Constants, "PROFILES_CACHE", { value: mockProfileInstance, configurable: true });
            const unlockProfileSpy = vi.spyOn(AuthHandler, "unlockProfile");
            const mockNode = createDatasetSessionNode(createISession(), profile);
            const mockTreeProvider = {
                mSessionNodes: [mockNode],
                flipState: vi.fn(),
                refreshElement: vi.fn(),
            } as any;
            vi.spyOn(SharedTreeProviders, "ds", "get").mockReturnValue(mockTreeProvider);
            vi.spyOn(SharedTreeProviders, "uss", "get").mockReturnValue(mockTreeProvider);
            vi.spyOn(SharedTreeProviders, "job", "get").mockReturnValue(mockTreeProvider);
            await ProfilesUtils.promptCredentials(mockNode);
            expect(promptCredentialsProfilesMock).toHaveBeenCalledTimes(1);
            expect(promptCredentialsProfilesMock).toHaveBeenCalledWith(profile, true);
            expect(unlockProfileSpy).toHaveBeenCalledTimes(1);
            expect(unlockProfileSpy).toHaveBeenCalledWith(profile, true);
            expect(updateCachedProfileMock).toHaveBeenCalledTimes(1);
            expect(updateCachedProfileMock).toHaveBeenCalledWith(profile, mockNode);
        });

        it("shows an error message if the profile input is undefined", async () => {
            const mockProfileInstance = new Profiles(imperative.Logger.getAppLogger());
            vi.spyOn(ProfilesCache.prototype, "getProfileInfo").mockResolvedValue(prof as unknown as imperative.ProfileInfo);
            vi.spyOn(ProfilesCache.prototype, "getLoadedProfConfig").mockResolvedValue({
                profile: prof,
            } as unknown as imperative.IProfileLoaded);
            Object.defineProperty(Constants, "PROFILES_CACHE", { value: mockProfileInstance, configurable: true });
            Object.defineProperty(vscode.window, "showInputBox", {
                value: vi.fn().mockResolvedValue(""),
                configurable: true,
            });
            vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue([]);
            await ProfilesUtils.promptCredentials(null as any);
            expect(Gui.showMessage).toHaveBeenCalledWith("Operation cancelled");
        });

        it("shows an info message if the profile credentials were updated", async () => {
            const mockProfileInstance = new Profiles(imperative.Logger.getAppLogger());
            vi.spyOn(ProfilesCache.prototype, "getProfileInfo").mockResolvedValue(prof as unknown as imperative.ProfileInfo);
            vi.spyOn(ProfilesCache.prototype, "getLoadedProfConfig").mockResolvedValue({
                profile: prof,
            } as unknown as imperative.IProfileLoaded);
            Object.defineProperty(Constants, "PROFILES_CACHE", { value: mockProfileInstance, configurable: true });
            Object.defineProperty(vscode.window, "showInputBox", {
                value: vi.fn().mockResolvedValue("testConfig"),
                configurable: true,
            });
            Object.defineProperty(Gui, "showMessage", {
                value: vi.fn(),
                configurable: true,
            });
            vi.spyOn(Profiles.prototype, "promptCredentials").mockResolvedValue(["some_user", "some_pass", "c29tZV9iYXNlNjRfc3RyaW5n"]);
            await ProfilesUtils.promptCredentials(null as any);
            expect(Gui.showMessage).toHaveBeenCalledWith("Credentials for testConfig were successfully updated");
        });

        it("shows a message if Update Credentials operation is called when autoStore = false", async () => {
            const mockProfileInstance = new Profiles(imperative.Logger.getAppLogger());
            Object.defineProperty(Constants, "PROFILES_CACHE", { value: mockProfileInstance, configurable: true });
            Object.defineProperty(mockProfileInstance, "getProfileInfo", {
                value: vi.fn(() => {
                    return {
                        profileName: "emptyConfig",
                        getTeamConfig: vi.fn().mockReturnValue({
                            exists: true,
                            properties: {
                                autoStore: false,
                            },
                        }),
                    };
                }),
                configurable: true,
            });
            Object.defineProperty(Gui, "showMessage", {
                value: vi.fn(),
                configurable: true,
            });
            const promptCredentialsMock = vi.spyOn(mockProfileInstance, "promptCredentials").mockResolvedValueOnce(undefined as any);
            const dsNode = createDatasetSessionNode(createISession(), createIProfile());
            await ProfilesUtils.promptCredentials(dsNode);
            expect(Gui.showMessage).not.toHaveBeenCalledWith('"Update Credentials" operation not supported when "autoStore" is false');
            expect(promptCredentialsMock).toHaveBeenCalledTimes(1);
            promptCredentialsMock.mockRestore();
        });

        it("fires onProfilesUpdate event if secure credentials are enabled", async () => {
            const mockProfileInstance = new Profiles(imperative.Logger.getAppLogger());
            (mockProfileInstance as any).allProfiles = [
                {
                    name: "testConfig",
                    type: "test-type",
                    profile: {
                        port: 456,
                        host: "example.host",
                    },
                },
            ];
            Object.defineProperty(Constants, "PROFILES_CACHE", { value: mockProfileInstance, configurable: true });
            vi.spyOn(ProfilesCache.prototype, "getProfileInfo").mockResolvedValue(prof as unknown as any);
            vi.spyOn(ProfilesCache.prototype, "getLoadedProfConfig").mockResolvedValue({
                profile: prof,
            } as unknown as imperative.IProfileLoaded);
            Object.defineProperty(vscode.window, "showInputBox", {
                value: vi.fn().mockResolvedValue("testConfig"),
                configurable: true,
            });
            Object.defineProperty(Gui, "showMessage", {
                value: vi.fn(),
                configurable: true,
            });
            const secureCredsMock = vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(true);
            const testConfig = {
                name: "testConfig",
                type: "test-type",
                profile: {
                    user: "user",
                    password: "pass",
                    base64EncodedAuth: "user-pass",
                } as imperative.IProfile,
            } as imperative.IProfileLoaded;
            const updCredsMock = vi.spyOn(Constants.PROFILES_CACHE, "promptCredentials").mockResolvedValueOnce(["test", "test"]);
            await ProfilesUtils.promptCredentials({
                getProfile: () => testConfig,
                setProfileToChoice: vi.fn(),
                getChildren: vi.fn().mockResolvedValue([]),
            } as any);
            expect(updCredsMock).toHaveBeenCalled();
            expect(Gui.showMessage).toHaveBeenCalledWith("Credentials for testConfig were successfully updated");
            secureCredsMock.mockRestore();
        });
    });

    describe("initializeZoweFolder", () => {
        it("should create directories and files that do not exist", async () => {
            const blockMocks = createBlockMocks();
            vi.spyOn(ProfilesUtils, "checkDefaultCredentialManager").mockReturnValue(true);
            blockMocks.mockGetDirectValue.mockReturnValue(true);
            blockMocks.mockExistsSync.mockReturnValue(false);
            vi.spyOn(fs, "readFileSync").mockReturnValue(Buffer.from(JSON.stringify({ overrides: { credentialManager: "@zowe/cli" } }), "utf-8"));
            const createFileSpy = vi.spyOn(ProfilesUtils, "writeOverridesFile");
            await ProfilesUtils.initializeZoweFolder();
            expect(ProfilesUtils.PROFILE_SECURITY).toBe(Constants.ZOWE_CLI_SCM);
            expect(blockMocks.mockMkdirSync).toHaveBeenCalledTimes(2);
            expect(createFileSpy).toHaveBeenCalledTimes(1);
        });

        it("should skip creating directories and files that already exist", async () => {
            const blockMocks = createBlockMocks();
            vi.spyOn(ProfilesUtils, "checkDefaultCredentialManager").mockReturnValue(true);
            vi.spyOn(ProfilesUtils, "getCredentialManagerOverride").mockReturnValue("@zowe/cli");
            blockMocks.mockGetDirectValue.mockReturnValue("@zowe/cli");
            blockMocks.mockExistsSync.mockReturnValue(true);
            const fileJson = blockMocks.mockFileRead;
            vi.spyOn(fs, "readFileSync").mockReturnValue(Buffer.from(JSON.stringify({ overrides: { credentialManager: "@zowe/cli" } }), "utf-8"));
            blockMocks.mockReadFileSync.mockReturnValueOnce(JSON.stringify(fileJson, null, 2));
            await ProfilesUtils.initializeZoweFolder();
            expect(ProfilesUtils.PROFILE_SECURITY).toBe("@zowe/cli");
            expect(blockMocks.mockMkdirSync).toHaveBeenCalledTimes(0);
            expect(blockMocks.mockWriteFileSync).toHaveBeenCalledTimes(0);
        });
    });

    describe("writeOverridesFile", () => {
        it("should have file exist", () => {
            const blockMocks = createBlockMocks();
            blockMocks.mockReadFileSync.mockReturnValueOnce(
                JSON.stringify({ overrides: { CredentialManager: "@zowe/cli", testValue: true } }, null, 2)
            );
            ProfilesUtils.writeOverridesFile();
            expect(blockMocks.mockWriteFileSync).toHaveBeenCalledTimes(0);
        });

        it("should return and have no change to the existing file if PROFILE_SECURITY matches file", () => {
            const blockMocks = createBlockMocks();
            const fileJson = blockMocks.mockFileRead;
            blockMocks.mockReadFileSync.mockReturnValueOnce(JSON.stringify(fileJson, null, 2));
            ProfilesUtils.writeOverridesFile();
            expect(blockMocks.mockWriteFileSync).toHaveBeenCalledTimes(0);
        });

        it("should add credential manager overrides object to existing object", () => {
            const blockMocks = createBlockMocks();
            const fileJson = {
                test: null,
            };
            blockMocks.mockReadFileSync.mockReturnValueOnce(JSON.stringify(fileJson, null, 2));
            const mergedJson = { ...blockMocks.mockFileRead, ...fileJson };
            const mergedString = JSON.stringify(mergedJson, null, 2);
            ProfilesUtils.writeOverridesFile();
            expect(blockMocks.mockWriteFileSync).toHaveBeenCalledTimes(1);
            expect(blockMocks.mockWriteFileSync).toHaveBeenCalledWith(blockMocks.zoweDir, mergedString, { encoding: "utf-8", flag: "w" });
        });

        it("should have not exist and create default file", () => {
            const blockMocks = createBlockMocks();
            Object.defineProperty(fs, "readFileSync", {
                value: vi.fn().mockImplementationOnce(() => {
                    throw new Error("ENOENT");
                }),
                configurable: true,
            });
            const loggerSpy = vi.spyOn(ZoweLogger, "debug");
            const content = JSON.stringify(blockMocks.mockFileRead, null, 2);
            ProfilesUtils.writeOverridesFile();
            expect(loggerSpy).toHaveBeenCalledWith("Reading imperative.json failed. Will try to create file.");
            expect(blockMocks.mockWriteFileSync).toHaveBeenCalledWith(blockMocks.zoweDir, content, { encoding: "utf-8", flag: "w" });
            expect(blockMocks.mockWriteFileSync).not.toThrow();
        });

        it("should re-create file if overrides file contains invalid JSON", () => {
            const blockMocks = createBlockMocks();
            const fileJson = {
                test: null,
            };
            blockMocks.mockReadFileSync.mockReturnValueOnce(JSON.stringify(fileJson, null, 2).slice(1));
            const writeFileSpy = vi.spyOn(fs, "writeFileSync");
            expect(ProfilesUtils.writeOverridesFile).not.toThrow();
            expect(writeFileSpy).toHaveBeenCalled();
        });
    });

    describe("initializeZoweProfiles", () => {
        it("should successfully initialize Zowe folder and read config from disk", async () => {
            const initZoweFolderSpy = vi.spyOn(ProfilesUtils, "initializeZoweFolder");
            vi.spyOn(ProfilesUtils, "getCredentialManagerOverride").mockReturnValueOnce("@zowe/cli");
            const readConfigFromDiskSpy = vi.spyOn(ProfilesUtils, "readConfigFromDisk").mockResolvedValueOnce();
            await ProfilesUtils.initializeZoweProfiles((msg) => ZoweExplorerExtender.showZoweConfigError(msg));
            expect(initZoweFolderSpy).toHaveBeenCalledTimes(1);
            expect(readConfigFromDiskSpy).toHaveBeenCalledTimes(1);
            expect(ZoweLogger.error).not.toHaveBeenCalled();
        });

        it("should handle error thrown on initialize Zowe folder", async () => {
            const testError = new Error("initializeZoweFolder failed");
            const initZoweFolderSpy = vi.spyOn(ProfilesUtils, "initializeZoweFolder").mockImplementationOnce(() => {
                throw testError;
            });
            const readConfigFromDiskSpy = vi.spyOn(ProfilesUtils, "readConfigFromDisk").mockResolvedValueOnce();
            await ProfilesUtils.initializeZoweProfiles((msg) => ZoweExplorerExtender.showZoweConfigError(msg));
            expect(initZoweFolderSpy).toHaveBeenCalledTimes(1);
            expect(readConfigFromDiskSpy).toHaveBeenCalledTimes(1);
            expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringContaining("initializeZoweFolder failed"));
        });

        it("should handle Imperative error thrown on read config from disk", async () => {
            const testError = new imperative.ImperativeError({ msg: "readConfigFromDisk failed" });
            const initZoweFolderSpy = vi.spyOn(ProfilesUtils, "initializeZoweFolder").mockResolvedValueOnce();
            const readConfigFromDiskSpy = vi.spyOn(ProfilesUtils, "readConfigFromDisk").mockRejectedValueOnce(testError);
            await ProfilesUtils.initializeZoweProfiles((msg) => ZoweExplorerExtender.showZoweConfigError(msg));
            expect(initZoweFolderSpy).toHaveBeenCalledTimes(1);
            expect(readConfigFromDiskSpy).toHaveBeenCalledTimes(1);
            expect(Gui.errorMessage).toHaveBeenCalledWith(testError.message, { items: ["Show log", "Troubleshoot"] });
        });

        it("should handle JSON parse error thrown on read config from disk", async () => {
            const testError = new Error("readConfigFromDisk failed");
            const initZoweFolderSpy = vi.spyOn(ProfilesUtils, "initializeZoweFolder").mockResolvedValueOnce();
            const readConfigFromDiskSpy = vi.spyOn(ProfilesUtils, "readConfigFromDisk").mockRejectedValueOnce(testError);
            const showZoweConfigErrorSpy = vi.spyOn(ZoweExplorerExtender, "showZoweConfigError").mockReturnValueOnce();
            await ProfilesUtils.initializeZoweProfiles((msg) => ZoweExplorerExtender.showZoweConfigError(msg));
            expect(initZoweFolderSpy).toHaveBeenCalledTimes(1);
            expect(readConfigFromDiskSpy).toHaveBeenCalledTimes(1);
            expect(showZoweConfigErrorSpy).toHaveBeenCalledWith(testError.message);
        });
    });

    it("filterItem should get label if the filterItem icon exists", () => {
        const testFilterItem = new FilterItem({
            icon: "test",
        } as any);
        expect(testFilterItem.label).toEqual("test undefined");
    });

    describe("activateCredentialManagerOverride", () => {
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
        });

        it("should successfully activate the extension passed in for a credential manager override", async () => {
            const activateSpy = vi.fn(() => ({}));
            const credentialManagerExtension: vscode.Extension<any> = {
                exports: {} as imperative.ICredentialManagerConstructor,
                activate: activateSpy,
                isActive: true,
            } as any;

            await expect((ProfilesUtils as any).activateCredentialManagerOverride(credentialManagerExtension)).resolves.toEqual(
                {} as imperative.ICredentialManagerConstructor
            );
            expect(activateSpy).toHaveBeenCalledTimes(1);
        });

        it("should successfully activate the extension passed in but return undefined if no exports are found", async () => {
            const activateSpy = vi.fn(() => undefined);
            const credentialManagerExtension: vscode.Extension<any> = {
                exports: undefined,
                activate: activateSpy,
                isActive: true,
            } as any;

            await expect((ProfilesUtils as any).activateCredentialManagerOverride(credentialManagerExtension)).resolves.toEqual(undefined);
            expect(activateSpy).toHaveBeenCalledTimes(1);
        });

        it("should throw an error if the extension fails to activate", async () => {
            const credentialManagerExtension: vscode.Extension<any> = {
                exports: undefined,
                activate: () => {
                    throw new Error("failed to activate extension");
                },
                isActive: true,
            } as any;

            await expect((ProfilesUtils as any).activateCredentialManagerOverride(credentialManagerExtension)).rejects.toThrow(
                "Custom credential manager failed to activate"
            );
        });
    });

    describe("updateCredentialManagerSetting", () => {
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
        });

        it("should update the credential manager setting if secure value is true", () => {
            ProfilesUtils.PROFILE_SECURITY = false;
            vi.spyOn(SettingsConfig, "isConfigSettingSetByUser").mockReturnValue(false);
            vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(true);
            vi.spyOn(ProfilesUtils, "checkDefaultCredentialManager").mockReturnValue(true);
            const loggerInfoSpy = vi.spyOn(ZoweLogger, "info");
            const recordCredMgrInConfigSpy = vi.spyOn(imperative.CredentialManagerOverride, "recordCredMgrInConfig").mockImplementation(() => {});
            ProfilesUtils.updateCredentialManagerSetting();
            expect(ProfilesUtils.PROFILE_SECURITY).toBe(Constants.ZOWE_CLI_SCM);
            expect(loggerInfoSpy).toHaveBeenCalledTimes(1);
            expect(recordCredMgrInConfigSpy).toHaveBeenCalledWith(Constants.ZOWE_CLI_SCM);
        });

        it("should update the credential manager setting if specific credential manager is passed", () => {
            ProfilesUtils.PROFILE_SECURITY = false;
            vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(true);
            vi.spyOn(ProfilesUtils, "checkDefaultCredentialManager").mockReturnValue(true);
            const loggerInfoSpy = vi.spyOn(ZoweLogger, "info");
            const recordCredMgrInConfigSpy = vi.spyOn(imperative.CredentialManagerOverride, "recordCredMgrInConfig").mockImplementation(() => {});
            ProfilesUtils.updateCredentialManagerSetting("customCredentialManager");
            expect(ProfilesUtils.PROFILE_SECURITY).toBe("customCredentialManager");
            expect(loggerInfoSpy).toHaveBeenCalledTimes(1);
            expect(recordCredMgrInConfigSpy).toHaveBeenCalledWith("customCredentialManager");
        });

        it("if setting is not enabled and default credential manager not found", () => {
            ProfilesUtils.PROFILE_SECURITY = Constants.ZOWE_CLI_SCM;
            vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(false);
            vi.spyOn(ProfilesUtils, "checkDefaultCredentialManager").mockReturnValue(false);
            const loggerInfoSpy = vi.spyOn(ZoweLogger, "info");
            const recordCredMgrInConfigSpy = vi.spyOn(imperative.CredentialManagerOverride, "recordCredMgrInConfig").mockImplementation(() => {});
            ProfilesUtils.updateCredentialManagerSetting();
            expect(ProfilesUtils.PROFILE_SECURITY).toBe(false);
            expect(loggerInfoSpy).toHaveBeenCalledTimes(1);
            expect(loggerInfoSpy.mock.calls[0][0]).toEqual("Zowe Explorer profiles are being set as unsecured.");
            // `false` is not a credential manager name, so it must not be recorded in imperative.json
            expect(recordCredMgrInConfigSpy).not.toHaveBeenCalled();
        });

        it("does not throw when falling back to unsecured profiles", () => {
            // `recordCredMgrInConfig` is intentionally left unmocked here: it rejects any value that is not a known
            // credential manager display name, so passing `false` to it would throw and break activation.
            ProfilesUtils.PROFILE_SECURITY = Constants.ZOWE_CLI_SCM;
            vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValueOnce(false);
            vi.spyOn(ProfilesUtils, "checkDefaultCredentialManager").mockReturnValue(false);
            expect(() => ProfilesUtils.updateCredentialManagerSetting()).not.toThrow();
            expect(ProfilesUtils.PROFILE_SECURITY).toBe(false);
        });
    });

    describe("checkDefaultCredentialManager", () => {
        beforeEach(() => {
            Object.defineProperty(ProfilesUtils, "checkDefaultCredentialManager", {
                value: realCheckDefaultCredentialManager,
                configurable: true,
            });
        });

        it("returns true when the keyring loads", () => {
            vi.spyOn(ProfilesCache, "requireKeyring").mockReturnValue({} as any);
            expect(ProfilesUtils.checkDefaultCredentialManager()).toBe(true);
        });

        it("returns false and logs the underlying error when the keyring fails to load", () => {
            const loadError = new Error("Cannot read properties of undefined (reading 'getReport')");
            vi.spyOn(ProfilesCache, "requireKeyring").mockImplementation(() => {
                throw loadError;
            });
            const loggerErrorSpy = vi.spyOn(ZoweLogger, "error");

            expect(ProfilesUtils.checkDefaultCredentialManager()).toBe(false);

            // The real cause has to reach the log, otherwise the only breadcrumb left is the generic
            // "not found on current platform" message, which does not say why the keyring was unavailable.
            expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
            expect(loggerErrorSpy.mock.calls[0][0]).toContain("getReport");
        });
    });

    describe("isUsingTokenAuth", () => {
        it("should check the profile in use if using token based auth instead of the base profile", async () => {
            const mocks = createBlockMocks();
            Object.defineProperty(mocks.profInstance, "getDefaultProfile", {
                value: vi.fn().mockReturnValueOnce({} as any),
                configurable: true,
            });
            vi.spyOn(Constants.PROFILES_CACHE, "getLoadedProfConfig").mockResolvedValue({ type: "test" } as any);
            vi.spyOn(Constants.PROFILES_CACHE, "getPropsForProfile").mockResolvedValue([]);
            vi.spyOn(Constants.PROFILES_CACHE, "shouldRemoveTokenFromProfile").mockResolvedValue(false as never);
            await expect(AuthUtils.isUsingTokenAuth("test")).resolves.toEqual(false);
        });
    });

    describe("setupProfileInfo", () => {
        let isVSCodeCredentialPluginInstalledSpy: MockInstance;
        let getDirectValueSpy: MockInstance;
        let fetchRegisteredPluginsSpy: MockInstance;
        let getCredentialManagerOverrideSpy: MockInstance;
        let getCredentialManagerMapSpy: MockInstance;
        let setupCustomCredentialManagerSpy: MockInstance;
        let profileManagerWillLoadSpy: MockInstance;
        let disableCredentialManagementSpy: MockInstance;
        let checkDefaultCredentialManagerSpy: MockInstance;

        beforeEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
            vi.restoreAllMocks();
            getDirectValueSpy = vi.spyOn(SettingsConfig, "getDirectValue");
            isVSCodeCredentialPluginInstalledSpy = vi.spyOn(ProfilesUtils, "isVSCodeCredentialPluginInstalled");
            fetchRegisteredPluginsSpy = vi.spyOn(ProfilesUtils as any, "fetchRegisteredPlugins");
            getCredentialManagerOverrideSpy = vi.spyOn(ProfilesUtils, "getCredentialManagerOverride");
            getCredentialManagerMapSpy = vi.spyOn(ProfilesUtils, "getCredentialManagerMap");
            setupCustomCredentialManagerSpy = vi.spyOn(ProfilesUtils, "setupCustomCredentialManager");
            profileManagerWillLoadSpy = vi.spyOn(imperative.ProfileInfo.prototype, "profileManagerWillLoad");
            disableCredentialManagementSpy = vi.spyOn(ProfilesUtils, "disableCredentialManagement");
            checkDefaultCredentialManagerSpy = vi.spyOn(ProfilesUtils, "checkDefaultCredentialManager");
        });

        it("should retrieve the custom credential manager", async () => {
            getDirectValueSpy.mockReturnValueOnce(true);
            fetchRegisteredPluginsSpy.mockImplementation((() => undefined) as any);
            getCredentialManagerOverrideSpy.mockReturnValue("test");
            isVSCodeCredentialPluginInstalledSpy.mockReturnValueOnce(true);
            getDirectValueSpy.mockReturnValueOnce(true);
            getCredentialManagerMapSpy.mockReturnValueOnce({
                credMgrDisplayName: "test",
                credMgrPluginName: "test",
                credMgrZEName: "test",
            });
            setupCustomCredentialManagerSpy.mockReturnValueOnce({});
            await expect(ProfilesUtils.setupProfileInfo()).resolves.toBeInstanceOf(imperative.ProfileInfo);
        });

        it("should retrieve the default credential manager if no custom credential manager is found", async () => {
            getDirectValueSpy.mockReturnValueOnce(false);
            getCredentialManagerOverrideSpy.mockReturnValue("@zowe/cli");
            isVSCodeCredentialPluginInstalledSpy.mockReturnValueOnce(false);
            getDirectValueSpy.mockReturnValueOnce(true);
            getCredentialManagerMapSpy.mockReturnValueOnce(undefined);
            setupCustomCredentialManagerSpy.mockReturnValueOnce({});
            await expect(ProfilesUtils.setupProfileInfo()).resolves.toBeInstanceOf(imperative.ProfileInfo);
        });

        it("should retrieve the default credential manager and disable credential management if environment not supported", async () => {
            checkDefaultCredentialManagerSpy.mockReturnValue(true);
            getDirectValueSpy.mockReturnValueOnce(false);
            getCredentialManagerOverrideSpy.mockReturnValue("@zowe/cli");
            isVSCodeCredentialPluginInstalledSpy.mockReturnValueOnce(false);
            getDirectValueSpy.mockReturnValueOnce(true);
            getCredentialManagerMapSpy.mockReturnValueOnce(undefined);
            setupCustomCredentialManagerSpy.mockReturnValueOnce({});
            profileManagerWillLoadSpy.mockReturnValueOnce(false);
            await expect(ProfilesUtils.setupProfileInfo()).resolves.toBeInstanceOf(imperative.ProfileInfo);
            expect(disableCredentialManagementSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe("isVSCodeCredentialPluginInstalled", () => {
        beforeEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
            vi.restoreAllMocks();
        });

        it("should return false if an error is thrown when getting extension from available VS Code extensions", () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");
            vi.spyOn(imperative.CredentialManagerOverride, "getCredMgrInfoByDisplayName").mockReturnValue({
                credMgrDisplayName: "test",
                credMgrPluginName: "test",
                credMgrZEName: "test",
            });
            vi.spyOn(vscode.extensions, "getExtension").mockImplementation(() => {
                throw new Error("test error");
            });
            expect(ProfilesUtils.isVSCodeCredentialPluginInstalled("test")).toBe(false);
            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe("getCredentialManagerOverride", () => {
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
            vi.restoreAllMocks();
        });

        it("should return the custom credential manager override if of type string", () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");

            vi.spyOn(fs, "readFileSync").mockReturnValueOnce(
                Buffer.from(
                    JSON.stringify({
                        overrides: {
                            credentialManager: "My Custom credential manager",
                        },
                    })
                )
            );
            Object.defineProperty(imperative.CredentialManagerOverride, "CRED_MGR_SETTING_NAME", {
                value: "credentialManager",
                configurable: true,
            });

            expect(ProfilesUtils.getCredentialManagerOverride()).toBe("My Custom credential manager");
            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(1);
        });

        it("should return default manager if the override file does not exist", () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");
            const zoweLoggerInfoSpy = vi.spyOn(ZoweLogger, "info");

            vi.spyOn(fs, "readFileSync").mockImplementation(() => {
                throw new Error("test");
            });
            try {
                ProfilesUtils.getCredentialManagerOverride();
            } catch (err) {
                expect(err).toBe("test");
            }

            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(1);
            expect(zoweLoggerInfoSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe("setupCustomCredentialManager", () => {
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
            vi.restoreAllMocks();
        });

        it("should return the credential manager override with the custom credential manager constructor", async () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");
            const zoweLoggerInfoSpy = vi.spyOn(ZoweLogger, "info");

            vi.spyOn(vscode.extensions, "getExtension").mockImplementation((() => undefined) as any);
            vi.spyOn(ProfilesUtils as any, "activateCredentialManagerOverride").mockResolvedValue(vi.fn());

            await expect(
                ProfilesUtils["setupCustomCredentialManager"]({
                    credMgrDisplayName: "test",
                    credMgrPluginName: "test",
                    credMgrZEName: "test",
                })
            ).resolves.toMatchObject({ service: "test" });
            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(2);
            expect(zoweLoggerInfoSpy).toHaveBeenCalledTimes(2);
        });
    });

    describe("fetchRegisteredPlugins", () => {
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
            vi.restoreAllMocks();
        });

        it("should not find any registered plugins and simply return", async () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");
            const updateCredentialManagerSettingSpy = vi.spyOn(ProfilesUtils, "updateCredentialManagerSetting");
            const setDirectValueSpy = vi.spyOn(SettingsConfig, "setDirectValue");

            vi.spyOn(imperative.CredentialManagerOverride, "getKnownCredMgrs").mockReturnValue([
                {
                    credMgrDisplayName: "test",
                    credMgrPluginName: "test",
                    credMgrZEName: "test",
                },
            ]);
            vi.spyOn(vscode.extensions, "getExtension").mockImplementation(() => {
                throw new Error("test error");
            });

            await expect(ProfilesUtils["fetchRegisteredPlugins"]()).resolves.not.toThrow();
            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(1);
            expect(updateCredentialManagerSettingSpy).toHaveBeenCalledTimes(0);
            expect(setDirectValueSpy).toHaveBeenCalledTimes(0);
        });

        it("suggest changing the override setting after finding a registered custom credential manager and selecting 'yes'", async () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");
            const updateCredentialManagerSettingSpy = vi.spyOn(ProfilesUtils, "updateCredentialManagerSetting");
            const setDirectValueSpy = vi.spyOn(SettingsConfig, "setDirectValue");

            vi.spyOn(imperative.CredentialManagerOverride, "getKnownCredMgrs").mockReturnValue([
                {
                    credMgrDisplayName: "test",
                    credMgrPluginName: "test",
                    credMgrZEName: "test",
                },
            ]);
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValue({
                credMgrDisplayName: "test",
            } as any);
            vi.spyOn(Gui, "infoMessage").mockResolvedValue("Yes");

            await expect(ProfilesUtils["fetchRegisteredPlugins"]()).resolves.not.toThrow();
            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(2);
            expect(updateCredentialManagerSettingSpy).toHaveBeenCalledTimes(1);
            expect(setDirectValueSpy).toHaveBeenCalledTimes(1);
        });

        it("suggest changing the override setting and selecting 'no' and should keep the default manager", async () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");
            const updateCredentialManagerSettingSpy = vi.spyOn(ProfilesUtils, "updateCredentialManagerSetting");
            const setDirectValueSpy = vi.spyOn(SettingsConfig, "setDirectValue");

            vi.spyOn(imperative.CredentialManagerOverride, "getKnownCredMgrs").mockReturnValue([
                {
                    credMgrDisplayName: "test",
                    credMgrPluginName: "test",
                    credMgrZEName: "test",
                },
            ]);
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValue({
                credMgrDisplayName: "test",
            } as any);
            vi.spyOn(Gui, "infoMessage").mockResolvedValue("Don't ask again");

            await expect(ProfilesUtils["fetchRegisteredPlugins"]()).resolves.not.toThrow();
            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(1);
            expect(updateCredentialManagerSettingSpy).toHaveBeenCalledTimes(0);
            expect(setDirectValueSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe("promptAndHandleMissingCredentialManager", () => {
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
            vi.restoreAllMocks();
        });

        it("should prompt to install missing custom credential manager defined in 'imperative.json'", async () => {
            const zoweLoggerTraceSpy = vi.spyOn(ZoweLogger, "trace");
            const reloadWindowSpy = vi.spyOn(vscode.commands, "executeCommand");

            vi.spyOn(Gui, "infoMessage").mockResolvedValue("Install");
            Object.defineProperty(vscode.env, "openExternal", {
                value: () => true,
                configurable: true,
            });
            vi.spyOn(Gui, "showMessage").mockResolvedValue("Reload");

            await expect(
                ProfilesUtils["promptAndHandleMissingCredentialManager"]({
                    credMgrDisplayName: "test",
                    credMgrPluginName: "test",
                    credMgrZEName: "test",
                })
            ).resolves.not.toThrow();
            expect(zoweLoggerTraceSpy).toHaveBeenCalledTimes(1);
            expect(reloadWindowSpy).toHaveBeenCalledWith("workbench.action.reloadWindow");
        });
    });

    describe("disableCredentialManagement", () => {
        let setDirectValueSpy: MockInstance;
        let warningMessageSpy: MockInstance;
        let executeCommandSpy: MockInstance;
        let getDirectValueSpy: MockInstance;

        beforeEach(() => {
            vi.clearAllMocks();
            vi.resetModules();
            vi.restoreAllMocks();
            setDirectValueSpy = vi.spyOn(SettingsConfig, "setDirectValue");
            warningMessageSpy = vi.spyOn(Gui, "warningMessage");
            executeCommandSpy = vi.spyOn(vscode.commands, "executeCommand");
            getDirectValueSpy = vi.spyOn(SettingsConfig, "getDirectValue");
        });

        it("should show warning that credential management was disabled", async () => {
            warningMessageSpy.mockResolvedValue("Yes, globally");
            getDirectValueSpy.mockReturnValueOnce(true);
            await expect(ProfilesUtils.disableCredentialManagement()).resolves.not.toThrow();
            expect(setDirectValueSpy).toHaveBeenCalledWith(Constants.SETTINGS_SECURE_CREDENTIALS_ENABLED, false, vscode.ConfigurationTarget.Global);
            expect(executeCommandSpy).toHaveBeenCalledWith("workbench.action.reloadWindow");
        });
    });

    describe("v1ProfileOptions", () => {
        it("should prompt user if v1 profiles detected and Convert Existing Profiles chosen", async () => {
            const mockReadProfilesFromDisk = vi.fn();
            const profInfoSpy = vi.spyOn(ProfilesUtils, "setupProfileInfo").mockResolvedValue({
                readProfilesFromDisk: mockReadProfilesFromDisk,
                getTeamConfig: vi.fn().mockReturnValue({ configName: "zowe.config.json" }),
                getAllProfiles: vi.fn().mockReturnValue([createValidIProfile(), createAltTypeIProfile()]),
                onlyV1ProfilesExist: true,
            } as never);
            const infoMsgSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce("Convert existing profiles" as any);
            Object.defineProperty(imperative, "ConvertMsgFmt", {
                value: vi.fn().mockReturnValue({
                    REPORT_LINE: 1,
                    ERROR_LINE: 2,
                    PARAGRAPH: 4,
                    INDENT: 8,
                }),
                configurable: true,
            });
            vi.spyOn(ProfilesCache, "convertV1ProfToConfig").mockResolvedValueOnce({
                msgs: [
                    { msgFormat: imperative.ConvertMsgFmt.PARAGRAPH, msgText: "message text for testing." },
                    { msgFormat: imperative.ConvertMsgFmt.INDENT, msgText: "message text for testing." },
                ],
                profilesConverted: { zosmf: ["myzosmf"] },
                profilesFailed: [
                    { name: "zosmf2", type: "zosmf", error: "failed" as any },
                    { name: null, type: "zosmf", error: "failed" as any },
                ],
            } as any);
            vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue(Definitions.V1MigrationStatus.JustMigrated);
            vi.spyOn(ZoweLocalStorage, "setValue").mockImplementation((() => undefined) as any);
            Object.defineProperty(vscode.workspace, "openTextDocument", { value: vi.fn().mockReturnValue({}), configurable: true });
            Object.defineProperty(Gui, "showTextDocument", { value: vi.fn(), configurable: true });

            await (ProfilesUtils as any).v1ProfileOptions();
            expect(ZoweLocalStorage.setValue).toHaveBeenCalled();

            expect(infoMsgSpy).toHaveBeenCalledTimes(2);
            infoMsgSpy.mockRestore();
            profInfoSpy.mockRestore();
        });

        it("should prompt user if v1 profiles detected and return if nothing chosen", async () => {
            const mockReadProfilesFromDisk = vi.fn();
            const profInfoSpy = vi.spyOn(ProfilesUtils, "setupProfileInfo").mockResolvedValue({
                readProfilesFromDisk: mockReadProfilesFromDisk,
                getTeamConfig: vi.fn().mockReturnValue([]),
                getAllProfiles: vi.fn().mockReturnValue([createValidIProfile(), createAltTypeIProfile()]),
                onlyV1ProfilesExist: true,
            } as never);
            const infoMsgSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce(undefined);

            await expect((ProfilesUtils as any).v1ProfileOptions()).resolves.not.toThrow();

            infoMsgSpy.mockRestore();
            profInfoSpy.mockRestore();
        });

        it("should prompt user if v1 profiles detected and Create New is selected", async () => {
            const mockReadProfilesFromDisk = vi.fn();
            vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
                persistent: true,
                get: vi.fn(),
                has: vi.fn(),
                inspect: vi.fn(),
                update: vi.fn(),
            });
            const profInfoSpy = vi.spyOn(ProfilesUtils, "setupProfileInfo").mockResolvedValue({
                readProfilesFromDisk: mockReadProfilesFromDisk,
                getTeamConfig: vi.fn().mockReturnValue([]),
                getAllProfiles: vi.fn().mockReturnValue([createValidIProfile(), createAltTypeIProfile()]),
                onlyV1ProfilesExist: true,
            } as never);
            const infoMsgSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce("Create New");

            vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue(Definitions.V1MigrationStatus.JustMigrated);
            vi.spyOn(ZoweLocalStorage, "setValue").mockImplementation((() => undefined) as any);
            await (ProfilesUtils as any).v1ProfileOptions();
            expect(ZoweLocalStorage.setValue).toHaveBeenCalled();

            expect(infoMsgSpy).toHaveBeenCalledTimes(1);
            infoMsgSpy.mockRestore();
            profInfoSpy.mockRestore();
        });
    });

    describe("handleV1MigrationStatus", () => {
        function getBlockMocks() {
            return {
                getValueMock: vi.spyOn(ZoweLocalStorage, "getValue"),
                setValueMock: vi.spyOn(ZoweLocalStorage, "setValue"),
            };
        }

        it("should return early if profileInfo is nullish", async () => {
            const blockMocks = getBlockMocks();
            blockMocks.getValueMock.mockReturnValueOnce(Definitions.V1MigrationStatus.JustMigrated);
            blockMocks.setValueMock.mockImplementation((() => undefined) as any);
            const v1ProfileOptsMock = vi.spyOn(ProfilesUtils as any, "v1ProfileOptions");
            const profInfoMock = vi.fn();
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                get: profInfoMock,
            });
            await ProfilesUtils.handleV1MigrationStatus();
            expect(profInfoMock).toHaveBeenCalled();
            expect(v1ProfileOptsMock).not.toHaveBeenCalled();
            blockMocks.getValueMock.mockRestore();
            blockMocks.setValueMock.mockRestore();
        });

        it("should call executeCommand with zowe.ds.addSession if the migration status is CreateConfigSelected", async () => {
            const blockMocks = getBlockMocks();
            const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
            blockMocks.getValueMock.mockReturnValueOnce(Definitions.V1MigrationStatus.JustMigrated);
            blockMocks.setValueMock.mockImplementation((() => undefined) as any);
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                value: {
                    getTeamConfig: vi.fn().mockReturnValue({ exists: false }),
                    onlyV1ProfilesExist: true,
                },
            });
            const v1ProfileOptsMock = vi.spyOn(ProfilesUtils as any, "v1ProfileOptions");
            await ProfilesUtils.handleV1MigrationStatus();
            expect(v1ProfileOptsMock).toHaveBeenCalled();
            blockMocks.getValueMock.mockRestore();
            blockMocks.setValueMock.mockRestore();
        });

        it("should reload the window once if the user just migrated from v1", async () => {
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                value: {
                    readProfilesFromDisk: vi.fn(),
                    hasValidSchema: false,
                    getTeamConfig: () => ({
                        exists: false,
                    }),
                    onlyV1ProfilesExist: true,
                },
            });
            const getConfigurationMock = vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
                persistent: true,
                get: vi.fn(),
                has: vi.fn(),
                inspect: vi.fn(),
                update: vi.fn(),
            });
            const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
            const getValueMock = vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue(undefined);
            const setValueMock = vi.spyOn(ZoweLocalStorage, "setValue").mockImplementation((() => undefined) as any);
            await ProfilesUtils.handleV1MigrationStatus();
            expect(getConfigurationMock).toHaveBeenCalledWith("Zowe-USS-Persistent");
            expect(getValueMock).toHaveBeenCalledWith(Definitions.LocalStorageKey.V1_MIGRATION_STATUS);
            expect(setValueMock).toHaveBeenCalledWith(Definitions.LocalStorageKey.V1_MIGRATION_STATUS, Definitions.V1MigrationStatus.JustMigrated);
            expect(executeCommandMock).toHaveBeenCalledWith("workbench.action.reloadWindow");
            executeCommandMock.mockRestore();
            getConfigurationMock.mockRestore();
            getValueMock.mockRestore();
            setValueMock.mockRestore();
        });

        it("should not reload the window during migration if imperative.ProfileInfo.onlyV1ProfilesExist is false", async () => {
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                value: {
                    readProfilesFromDisk: vi.fn(),
                    hasValidSchema: false,
                    getTeamConfig: () => ({
                        exists: false,
                    }),
                    onlyV1ProfilesExist: false,
                },
            });
            const getConfigurationMock = vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
                persistent: true,
                get: vi.fn(),
                has: vi.fn(),
                inspect: vi.fn(),
                update: vi.fn(),
            });
            const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
            const getValueMock = vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue(undefined);
            const setValueMock = vi.spyOn(ZoweLocalStorage, "setValue").mockImplementation((() => undefined) as any);
            await ProfilesUtils.handleV1MigrationStatus();
            expect(getConfigurationMock).toHaveBeenCalledWith("Zowe-USS-Persistent");
            expect(getValueMock).toHaveBeenCalledWith(Definitions.LocalStorageKey.V1_MIGRATION_STATUS);
            expect(executeCommandMock).not.toHaveBeenCalledWith("workbench.action.reloadWindow");
            executeCommandMock.mockRestore();
            getConfigurationMock.mockRestore();
            getValueMock.mockRestore();
            setValueMock.mockRestore();
        });

        it("should call v1ProfileOptions if team config does not exist and only v1 profiles exist", async () => {
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                value: {
                    readProfilesFromDisk: vi.fn(),
                    hasValidSchema: false,
                    getTeamConfig: () => ({
                        exists: false,
                    }),
                    onlyV1ProfilesExist: true,
                },
            });
            const getConfigurationMock = vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
                persistent: true,
                get: vi.fn(),
                has: vi.fn(),
                inspect: vi.fn(),
                update: vi.fn(),
            });
            const v1ProfileOptionsMock = vi.spyOn(ProfilesUtils as any, "v1ProfileOptions").mockImplementation((() => undefined) as any);
            const getValueMock = vi.spyOn(ZoweLocalStorage, "getValue").mockReturnValue(Definitions.V1MigrationStatus.JustMigrated);
            await ProfilesUtils.handleV1MigrationStatus();
            expect(getConfigurationMock).toHaveBeenCalledWith("Zowe-USS-Persistent");
            expect(getValueMock).toHaveBeenCalledWith(Definitions.LocalStorageKey.V1_MIGRATION_STATUS);
            expect(v1ProfileOptionsMock).toHaveBeenCalled();
            getConfigurationMock.mockRestore();
            getValueMock.mockRestore();
            v1ProfileOptionsMock.mockRestore();
        });

        it("should show the Create Config prompt when Create New is chosen", async () => {
            const blockMocks = getBlockMocks();
            blockMocks.setValueMock.mockImplementation((() => undefined) as any);
            const mockReadProfilesFromDisk = vi.fn();
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                value: {
                    readProfilesFromDisk: mockReadProfilesFromDisk,
                    getTeamConfig: vi.fn().mockReturnValue([]),
                    getAllProfiles: vi.fn().mockReturnValue([createValidIProfile(), createAltTypeIProfile()]),
                    onlyV1ProfilesExist: true,
                },
            });
            const msgSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValueOnce("Create New" as any);

            await expect((ProfilesUtils as any).v1ProfileOptions()).resolves.not.toThrow();
            expect(msgSpy).toHaveBeenCalled();
        });
    });

    describe("promptUserWithNoConfigs", () => {
        it("returns early if user was already prompted in this session", () => {
            const noConfigDialogShownMock = new MockedProperty(ProfilesUtils, "noConfigDialogShown", { value: true });
            const profInfoMock = vi.fn();
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                get: profInfoMock,
            });
            ProfilesUtils.promptUserWithNoConfigs();
            expect(profInfoMock).not.toHaveBeenCalled();
            noConfigDialogShownMock[Symbol.dispose]();
        });
        it("returns early if profileInfo is nullish", () => {
            const noConfigDialogShownMock = new MockedProperty(ProfilesUtils, "noConfigDialogShown", { value: false });
            const profInfoMock = vi.fn();
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                get: profInfoMock,
            });
            const showMessageSpy = vi.spyOn(Gui, "showMessage");
            ProfilesUtils.promptUserWithNoConfigs();
            expect(profInfoMock).toHaveBeenCalled();
            expect(showMessageSpy).not.toHaveBeenCalled();
            noConfigDialogShownMock[Symbol.dispose]();
        });
        it("prompts the user if they don't have any Zowe client configs", () => {
            const noConfigDialogShownMock = new MockedProperty(ProfilesUtils, "noConfigDialogShown", { value: false });
            const profInfoMock = vi.fn().mockReturnValue({
                getTeamConfig: () => ({ exists: false }),
                onlyV1ProfilesExist: false,
            });
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                get: profInfoMock,
            });
            const showMessageSpy = vi.spyOn(Gui, "showMessage");
            ProfilesUtils.promptUserWithNoConfigs();
            expect(showMessageSpy).toHaveBeenCalledWith(
                "No Zowe client configurations were detected. Click 'Create New' to create a new Zowe team configuration.",
                { items: ["Create New"] }
            );
            expect(profInfoMock).toHaveBeenCalled();
            noConfigDialogShownMock[Symbol.dispose]();
        });
        it("executes zowe.ds.addSession if the user selects 'Create New' in the prompt", async () => {
            const profInfoMock = vi.fn().mockReturnValue({
                getTeamConfig: () => ({ exists: false }),
                onlyV1ProfilesExist: false,
            });
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                get: profInfoMock,
            });
            const noConfigDialogShownMock = new MockedProperty(ProfilesUtils, "noConfigDialogShown", {
                configurable: true,
                value: false,
            });
            const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue("Create New");
            const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
            ProfilesUtils.promptUserWithNoConfigs();
            expect(await showMessageSpy).toHaveBeenCalledWith(
                "No Zowe client configurations were detected. Click 'Create New' to create a new Zowe team configuration.",
                { items: ["Create New"] }
            );
            expect(profInfoMock).toHaveBeenCalled();
            expect(executeCommandMock).toHaveBeenCalledWith("zowe.ds.addSession");
            executeCommandMock.mockRestore();
            noConfigDialogShownMock[Symbol.dispose]();
        });
        it("does not prompt the user if they have a Zowe team config", () => {
            const profInfoMock = vi.fn().mockReturnValue({
                getTeamConfig: () => ({ exists: true }),
                onlyV1ProfilesExist: false,
            });
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                get: profInfoMock,
            });
            const noConfigDialogShownMock = new MockedProperty(ProfilesUtils, "noConfigDialogShown", {
                configurable: true,
                value: false,
            });
            const showMessageSpy = vi.spyOn(Gui, "showMessage");
            ProfilesUtils.promptUserWithNoConfigs();
            expect(showMessageSpy).not.toHaveBeenCalledWith(
                "No Zowe client configurations were detected. Click 'Create New' to create a new Zowe team configuration.",
                { items: ["Create New"] }
            );
            expect(profInfoMock).toHaveBeenCalled();
            noConfigDialogShownMock[Symbol.dispose]();
        });
        it("does not prompt the user if they have v1 profiles", () => {
            const profInfoMock = vi.fn().mockReturnValue({
                getTeamConfig: () => ({ exists: false }),
                onlyV1ProfilesExist: true,
            });
            Object.defineProperty(ProfilesUtils, "mProfileInfo", {
                get: profInfoMock,
            });
            const noConfigDialogShownMock = new MockedProperty(ProfilesUtils, "noConfigDialogShown", {
                configurable: true,
                value: false,
            });
            const showMessageSpy = vi.spyOn(Gui, "showMessage");
            ProfilesUtils.promptUserWithNoConfigs();
            expect(showMessageSpy).not.toHaveBeenCalledWith(
                "No Zowe client configurations were detected. Click 'Create New' to create a new Zowe team configuration.",
                { items: ["Create New"] }
            );
            expect(profInfoMock).toHaveBeenCalled();
            noConfigDialogShownMock[Symbol.dispose]();
        });
    });

    describe("setupDefaultCredentialManager", () => {
        it("calls profileManagerWillLoad to load default credential manager", async () => {
            const profileManagerWillLoadSpy = vi.spyOn(imperative.ProfileInfo.prototype, "profileManagerWillLoad");
            await ProfilesUtils.setupDefaultCredentialManager();
            expect(profileManagerWillLoadSpy).toHaveBeenCalled();
        });

        it("prompts user to disable credential manager if default fails to load", async () => {
            const profileManagerWillLoadSpy = vi.spyOn(imperative.ProfileInfo.prototype, "profileManagerWillLoad").mockResolvedValueOnce(false);
            const disableCredMgmtSpy = vi.spyOn(ProfilesUtils, "disableCredentialManagement").mockImplementation((() => undefined) as any);
            await ProfilesUtils.setupDefaultCredentialManager();
            expect(profileManagerWillLoadSpy).toHaveBeenCalled();
            expect(disableCredMgmtSpy).toHaveBeenCalled();
        });

        it("should apply credential manager options if they exist", async () => {
            const mockOptions = { someOption: "someValue" };
            vi.spyOn(ProfilesUtils, "getCredentialManagerOptions").mockReturnValue(mockOptions);

            const mockDefaultCredMgr = { options: {} };
            vi.spyOn(imperative.ProfileCredentials, "defaultCredMgrWithKeytar").mockReturnValue(mockDefaultCredMgr as any);

            const loggerDebugSpy = vi.spyOn(ZoweLogger, "debug");

            vi.spyOn(imperative.ProfileInfo.prototype, "profileManagerWillLoad").mockResolvedValueOnce(true);

            await ProfilesUtils.setupDefaultCredentialManager();

            expect(mockDefaultCredMgr.options).toBe(mockOptions);
            expect(loggerDebugSpy).toHaveBeenCalledWith("Applied credential manager options from imperative.json to default credential manager");
        });
    });

    describe("Profiles unit tests - function awaitExtenderType", () => {
        it("should create deferred promise for registered profile type", async () => {
            const mockProfilesCache = {
                allProfiles: [],
                getProfileFromConfig: () => {
                    return { profName: "test", profType: "zosmf" } as IProfAttrs;
                },
            } as unknown as ProfilesCache;
            const extenderProfileReadyGetSpy = vi.spyOn((ProfilesUtils as any).extenderProfileReady, "get");
            const extenderProfileReadySetSpy = vi.spyOn((ProfilesUtils as any).extenderProfileReady, "set");

            const getInfoSpy = vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                profile: { name: "testName", type: "testType" },
            } as any);
            const mockApiReg = {
                registeredApiTypes: vi.fn().mockReturnValue([]),
            };
            ProfilesUtils.setApiRegister(mockApiReg as any);

            const uri = vscode.Uri.parse("zowe://test/file");

            // First time create a deferred promise, second time reuse it
            await ProfilesUtils.awaitExtenderType(uri, mockProfilesCache);
            await ProfilesUtils.awaitExtenderType(uri, mockProfilesCache);

            expect(extenderProfileReadyGetSpy).toHaveBeenCalledTimes(2);
            expect(extenderProfileReadySetSpy).toHaveBeenCalledTimes(1);

            getInfoSpy.mockRestore();
        });
    });

    describe("Profiles unit tests - function resolveTypePromise", () => {
        it("should resolve deferred promises for matching profile type", () => {
            const mockResolve = vi.spyOn(imperative.DeferredPromise.prototype, "resolve").mockReturnValueOnce();
            const mockProfilesCache = {
                getProfiles: vi.fn(() => [
                    { name: "test1", type: "zftp" },
                    { name: "test2", type: "zftp" },
                ]),
            } as unknown as ProfilesCache;
            (ProfilesUtils as any).extenderProfileReady.set("test1", { resolve: mockResolve });
            (ProfilesUtils as any).extenderProfileReady.set("test2", { resolve: mockResolve });
            ProfilesUtils.resolveTypePromise("zftp", mockProfilesCache);
            expect(mockResolve).toHaveBeenCalledTimes(2);
        });

        it("should invoke vscode command to setup remote workspace folders", () => {
            const mockResolve = vi.spyOn(imperative.DeferredPromise.prototype, "resolve").mockReturnValueOnce();
            const executeCommandMock = vi.spyOn(vscode.commands, "executeCommand").mockImplementation((() => undefined) as any);
            const mockProfilesCache = { getProfiles: vi.fn(() => []) } as unknown as ProfilesCache;
            ProfilesUtils.resolveTypePromise("test", mockProfilesCache);
            expect(mockResolve).not.toHaveBeenCalled();
            expect(executeCommandMock).toHaveBeenCalledWith("zowe.setupRemoteWorkspaceFolders", "test");
        });
    });
    describe("Profiles unit tests - function isMissingToken", () => {
        const tokenProfile = (tokenValue?: string) =>
            ({ name: "profile123", type: "zosmf", message: "", failNotFound: false, profile: { tokenValue } }) as any;

        it("returns true when the session uses token auth without a token value", () => {
            expect(ProfilesUtils.isMissingToken({ type: "token" } as any, tokenProfile())).toBe(true);
        });

        it("returns false when the profile has a token value", () => {
            expect(ProfilesUtils.isMissingToken({ type: "token" } as any, tokenProfile("aToken"))).toBe(false);
        });

        it("returns false when the session does not use token auth", () => {
            expect(ProfilesUtils.isMissingToken({ type: "basic" } as any, tokenProfile())).toBe(false);
        });
    });

    describe("Profiles unit tests - function hasNoCredentials", () => {
        const profile = { name: "profile123", type: "zosmf", message: "", failNotFound: false, profile: {} } as any;

        it("returns true when the profile has no auth type", () => {
            expect(ProfilesUtils.hasNoCredentials({ type: "none" } as any, profile)).toBe(true);
        });

        it("returns true when the profile uses token auth but has no token", () => {
            expect(ProfilesUtils.hasNoCredentials({ type: "token" } as any, profile)).toBe(true);
        });

        it("returns false when the profile can authenticate", () => {
            expect(ProfilesUtils.hasNoCredentials({ type: "basic" } as any, profile)).toBe(false);
        });
    });

    describe("Profiles unit tests - function hasNoAuthType", () => {
        it("should determine if an ssh profile has an auth type", () => {
            const session = {
                hostname: "example.com",
                port: 22,
                privateKey: "path/to/id_rsa",
                type: "none",
                user: "user123",
            } as any;
            const profile = {
                name: "ssh123",
                type: "ssh",
                message: "",
                failNotFound: false,
                profile: {},
            };
            expect(ProfilesUtils.hasNoAuthType(session, profile)).toBeFalsy();
        });

        it("should determine if a profile has an auth type", () => {
            const session = {
                hostname: "example.com",
                port: 443,
                type: "none",
                user: "user123",
            } as any;
            const profile = {
                name: "profile123",
                type: "",
                message: "",
                failNotFound: false,
                profile: {},
            };
            expect(ProfilesUtils.hasNoAuthType(session, profile)).toBeTruthy();
        });
    });

    describe("changePassword", () => {
        function createChangePasswordMocks() {
            const fakeProfile: imperative.IProfileLoaded = {
                name: "testProfile",
                type: "zosmf",
                message: "",
                failNotFound: false,
                profile: { user: "IBMUSER", password: "oldPass1" },
            };
            const fakeSession = {
                ISession: { user: "IBMUSER", password: "oldPass1" },
            } as unknown as imperative.Session;
            const mockNode = {
                getProfile: vi.fn().mockReturnValue(fakeProfile),
                setSessionToChoice: vi.fn(),
            } as unknown as IZoweTreeNode;

            const changePasswordFn = vi.fn().mockResolvedValue({ success: true, returnCode: 0, reasonCode: 0, message: "" });
            const mockCommonApi = {
                changePassword: changePasswordFn,
                getSession: vi.fn().mockReturnValue(fakeSession),
            };

            const mockApiRegister = {
                getCommonApi: vi.fn().mockReturnValue(mockCommonApi),
            };
            ProfilesUtils.setApiRegister(mockApiRegister as any);
            new MockedProperty(Constants, "PROFILES_CACHE", {
                value: { getProfileInfo: vi.fn().mockResolvedValue({ isSecured: vi.fn().mockReturnValue(true) }) },
                configurable: true,
            });

            const unlockProfileSpy = vi.spyOn(AuthHandler, "unlockProfile").mockImplementation(() => {});
            const profileUpdatedEmitter = { fire: vi.fn() };
            vi.spyOn(ZoweVsCodeExtension, "onProfileUpdatedEmitter", "get").mockReturnValue(profileUpdatedEmitter as any);
            vi.spyOn(imperative.AuthOrder, "addCredsToSession").mockImplementation(() => {});

            const errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
            const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);
            const warningMessageSpy = vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
            const showMessageSpy = vi.spyOn(Gui, "showMessage").mockResolvedValue(undefined);
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox");

            return {
                fakeProfile,
                fakeSession,
                mockNode,
                mockCommonApi,
                mockApiRegister,
                changePasswordFn,
                unlockProfileSpy,
                profileUpdatedEmitter,
                errorMessageSpy,
                infoMessageSpy,
                warningMessageSpy,
                showMessageSpy,
                showInputBoxSpy,
            };
        }

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("should show error if node has no profile", async () => {
            const mocks = createChangePasswordMocks();
            const nodeWithoutProfile = { getProfile: vi.fn().mockReturnValue(null) } as unknown as IZoweTreeNode;
            await ProfilesUtils.changePassword(nodeWithoutProfile);
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith("No profile found for the selected node.");
        });

        it("should show error if no API is found for the profile", async () => {
            const mocks = createChangePasswordMocks();
            ProfilesUtils.setApiRegister({
                getCommonApi: vi.fn().mockImplementation(() => {
                    throw new Error("No API");
                }),
            } as any);
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith("No API found for the selected profile.");
        });

        it("should show error if changePassword is not supported by the API", async () => {
            const mocks = createChangePasswordMocks();
            ProfilesUtils.setApiRegister({
                getCommonApi: vi.fn().mockReturnValue({
                    getSession: vi.fn().mockReturnValue(mocks.fakeSession),
                }),
            } as any);
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Change Password is not supported"));
        });

        it("should show error if unable to create a session", async () => {
            const mocks = createChangePasswordMocks();
            mocks.mockCommonApi.getSession = vi.fn().mockReturnValue(undefined);
            ProfilesUtils.setApiRegister({
                getCommonApi: vi.fn().mockReturnValue(mocks.mockCommonApi),
            } as any);
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith("Unable to create a session for the selected profile.");
        });

        it("should prefill the user name from the session", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy.mockResolvedValueOnce(undefined); // user name cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.showInputBoxSpy.mock.calls[0][0]).toEqual(expect.objectContaining({ value: "IBMUSER" }));
        });

        it("should cancel if user name input is dismissed", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy.mockResolvedValueOnce(undefined); // user name cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.infoMessageSpy).toHaveBeenCalledWith("Operation cancelled");
            expect(mocks.changePasswordFn).not.toHaveBeenCalled();
        });

        it("should cancel if old password input is dismissed", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce(undefined); // old password cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.infoMessageSpy).toHaveBeenCalledWith("Operation cancelled");
            expect(mocks.changePasswordFn).not.toHaveBeenCalled();
        });

        it("should reject a blank user name in the input box", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy.mockResolvedValueOnce(undefined); // user name cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            const { validateInput } = mocks.showInputBoxSpy.mock.calls[0][0];
            expect(validateInput("   ")).toBe("User name cannot be empty");
            expect(validateInput("IBMUSER")).toBeNull();
        });

        it("should reject an empty password in each password input box", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // current password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce(undefined); // confirm cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            for (const [options] of mocks.showInputBoxSpy.mock.calls.slice(1)) {
                expect(options.validateInput("")).toBe("Password cannot be empty");
            }
            expect(mocks.showInputBoxSpy).toHaveBeenCalledTimes(4);
        });

        it("should reject a new password that matches the current password in the input box", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // current password
                .mockResolvedValueOnce(undefined); // new password cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            const { validateInput } = mocks.showInputBoxSpy.mock.calls[2][0];
            expect(validateInput("oldPass1")).toBe("New password cannot be the same as the current password");
            expect(validateInput("OLDPASS1")).toBeNull();
            expect(validateInput("newPass456")).toBeNull();
        });

        it("should reject a confirm password that does not match the new password in the input box", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // current password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce(undefined); // confirm cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            const { validateInput } = mocks.showInputBoxSpy.mock.calls[3][0];
            expect(validateInput("differentPass")).toBe("Passwords do not match");
            expect(validateInput("NEWPASS456")).toBe("Passwords do not match");
            expect(validateInput("newPass456")).toBeNull();
        });

        it("should build a separate session from the entered credentials for the request", async () => {
            const mocks = createChangePasswordMocks();
            const changeSession = { ISession: { user: "NEWUSER", password: "differentToStored" } } as unknown as imperative.Session;
            mocks.mockCommonApi.getSession.mockReturnValueOnce(mocks.fakeSession).mockReturnValueOnce(changeSession);
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("NEWUSER") // user name
                .mockResolvedValueOnce("differentToStored") // current password, left for the host to verify
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            mocks.changePasswordFn.mockRejectedValueOnce(new Error("Authentication failed"));
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.mockCommonApi.getSession).toHaveBeenLastCalledWith(
                expect.objectContaining({ profile: expect.objectContaining({ user: "NEWUSER", password: "differentToStored" }) })
            );
            expect(mocks.changePasswordFn).toHaveBeenCalledWith(changeSession, "newPass456");
        });

        it("should not modify the cached session or profile when the server rejects the change", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("OTHERUSR") // user name
                .mockResolvedValueOnce("wrongOldPass") // current password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            mocks.changePasswordFn.mockRejectedValueOnce(new Error("Authentication failed"));
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.fakeSession.ISession).toEqual({ user: "IBMUSER", password: "oldPass1" });
            expect(mocks.fakeProfile.profile).toEqual({ user: "IBMUSER", password: "oldPass1" });
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to change password: Authentication failed"));
        });

        it("should show error if a session cannot be created from the entered credentials", async () => {
            const mocks = createChangePasswordMocks();
            mocks.mockCommonApi.getSession.mockReturnValueOnce(mocks.fakeSession).mockReturnValueOnce(undefined);
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // current password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.changePasswordFn).not.toHaveBeenCalled();
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Unable to create a session for the selected profile."));
        });

        it("should cancel if new password input is dismissed", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce(undefined); // new password cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.infoMessageSpy).toHaveBeenCalledWith("Operation cancelled");
            expect(mocks.changePasswordFn).not.toHaveBeenCalled();
        });

        it("should cancel if confirm password input is dismissed", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce(undefined); // confirm cancelled
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.infoMessageSpy).toHaveBeenCalledWith("Operation cancelled");
            expect(mocks.changePasswordFn).not.toHaveBeenCalled();
        });

        it("should show error if changePassword API call fails", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            mocks.changePasswordFn.mockRejectedValueOnce(new Error("Server rejected request"));
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to change password: Server rejected request"));
        });

        it("should show error if the changePassword response is unsuccessful", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            mocks.changePasswordFn.mockResolvedValueOnce({ success: false, returnCode: 8, reasonCode: 2, message: "Change password failed." });
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to change password: Change password failed."));
        });

        it("should show warning if credentials update locally fails after server change", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    getProfileInfo: vi.fn().mockResolvedValue({
                        isSecured: vi.fn().mockReturnValue(true),
                        updateProperty: vi.fn().mockRejectedValue(new Error("Disk write error")),
                    }),
                },
                configurable: true,
            });
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.changePasswordFn).toHaveBeenCalledWith(mocks.fakeSession, "newPass456");
            expect(mocks.warningMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Password changed on the server but failed"));
        });

        it("should not change the password if the profile configuration cannot be loaded", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            new MockedProperty(Constants, "PROFILES_CACHE", {
                value: { getProfileInfo: vi.fn().mockRejectedValue(new Error("Config read error")) },
                configurable: true,
            });
            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.changePasswordFn).not.toHaveBeenCalled();
            expect(mocks.errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to change password: Config read error"));
        });

        function mockSuccessfulLocalUpdate() {
            const mockProfInfo = {
                updateProperty: vi.fn().mockResolvedValue(undefined),
                isSecured: vi.fn().mockReturnValue(true),
            };
            const updateCachedProfileMock = vi.fn().mockResolvedValue(undefined);
            new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    getProfileInfo: vi.fn().mockResolvedValue(mockProfInfo),
                    updateCachedProfile: updateCachedProfileMock,
                },
                configurable: true,
            });
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValue({ refreshElement: vi.fn() } as any);
            return { mockProfInfo, updateCachedProfileMock };
        }

        it("should successfully change password and show success message", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("IBMUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            const { mockProfInfo, updateCachedProfileMock } = mockSuccessfulLocalUpdate();

            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mocks.changePasswordFn).toHaveBeenCalledWith(mocks.fakeSession, "newPass456");
            expect(mockProfInfo.updateProperty).toHaveBeenCalledTimes(1);
            expect(mockProfInfo.updateProperty).toHaveBeenCalledWith({
                profileName: "testProfile",
                profileType: "zosmf",
                property: "password",
                value: "newPass456",
                setSecure: true,
            });
            expect(mocks.fakeProfile.profile.password).toBe("newPass456");
            expect(mocks.mockNode.setSessionToChoice).toHaveBeenCalledWith(mocks.fakeSession);
            expect(updateCachedProfileMock).toHaveBeenCalledWith(mocks.fakeProfile, mocks.mockNode);
            expect(mocks.unlockProfileSpy).toHaveBeenCalledWith(mocks.fakeProfile, true);
            expect(mocks.profileUpdatedEmitter.fire).toHaveBeenCalledWith(mocks.fakeProfile);
            expect(mocks.showMessageSpy).toHaveBeenCalledWith("Password for testProfile was successfully changed");
        });

        it("should also store the user name when a different one was entered", async () => {
            const mocks = createChangePasswordMocks();
            mocks.showInputBoxSpy
                .mockResolvedValueOnce("NEWUSER") // user name
                .mockResolvedValueOnce("oldPass1") // old password
                .mockResolvedValueOnce("newPass456") // new password
                .mockResolvedValueOnce("newPass456"); // confirm
            const { mockProfInfo } = mockSuccessfulLocalUpdate();

            await ProfilesUtils.changePassword(mocks.mockNode);
            expect(mockProfInfo.updateProperty).toHaveBeenCalledWith(expect.objectContaining({ property: "user", value: "NEWUSER" }));
            expect(mocks.fakeProfile.profile.user).toBe("NEWUSER");
        });

        describe("when secure credentials are disabled", () => {
            function setUpUnsecured(autoStore: boolean) {
                const mocks = createChangePasswordMocks();
                mocks.showInputBoxSpy
                    .mockResolvedValueOnce("IBMUSER") // user name
                    .mockResolvedValueOnce("oldPass1") // current password
                    .mockResolvedValueOnce("newPass456") // new password
                    .mockResolvedValueOnce("newPass456"); // confirm
                const { mockProfInfo } = mockSuccessfulLocalUpdate();
                mockProfInfo.isSecured.mockReturnValue(false);
                Object.assign(mockProfInfo, { getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore } }) });
                const promptToSaveSpy = vi.spyOn(ZoweVsCodeExtension, "shouldSaveInPlainTextPrompt");
                return { mocks, mockProfInfo, promptToSaveSpy };
            }

            it("should save the credentials in plain text once the user agrees", async () => {
                const { mocks, mockProfInfo, promptToSaveSpy } = setUpUnsecured(true);
                promptToSaveSpy.mockResolvedValueOnce(true);
                await ProfilesUtils.changePassword(mocks.mockNode);
                expect(promptToSaveSpy).toHaveBeenCalledWith(mocks.fakeProfile);
                expect(promptToSaveSpy.mock.invocationCallOrder[0]).toBeLessThan(mocks.changePasswordFn.mock.invocationCallOrder[0]);
                expect(mockProfInfo.updateProperty).toHaveBeenCalledWith(
                    expect.objectContaining({ property: "password", value: "newPass456", setSecure: false })
                );
            });

            it("should not save the credentials if the user dismisses the prompt, but still use them for this session", async () => {
                const { mocks, mockProfInfo, promptToSaveSpy } = setUpUnsecured(true);
                promptToSaveSpy.mockResolvedValueOnce(false);
                await ProfilesUtils.changePassword(mocks.mockNode);
                expect(mockProfInfo.updateProperty).not.toHaveBeenCalled();
                expect(mocks.fakeProfile.profile.password).toBe("newPass456");
                expect(mocks.unlockProfileSpy).toHaveBeenCalledWith(mocks.fakeProfile, true);
                expect(mocks.showMessageSpy).toHaveBeenCalledWith("Password for testProfile was successfully changed");
            });

            it("should not prompt when autoStore is disabled", async () => {
                const { mocks, promptToSaveSpy } = setUpUnsecured(false);
                await ProfilesUtils.changePassword(mocks.mockNode);
                expect(promptToSaveSpy).not.toHaveBeenCalled();
                expect(mocks.showMessageSpy).toHaveBeenCalledWith("Password for testProfile was successfully changed");
            });
        });
    });
});

describe("discoverUntrustedConfigDirs", () => {
    it("maps recorded untrusted config files to their directories", async () => {
        Object.defineProperty(ZoweVsCodeExtension, "workspaceRoot", {
            get: () => ({ uri: { fsPath: "/ws/project" } }),
            configurable: true,
        });
        vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p);
        const readProfilesFromDisk = vi.fn().mockResolvedValue(undefined);
        vi.spyOn(ProfilesUtils, "setupProfileInfo").mockResolvedValue({
            readProfilesFromDisk,
            getTeamConfig: () => ({
                untrustedConfigFiles: {
                    "/ws/zowe.config.json": "skipped: /ws is not trusted",
                    "/ws/zowe.config.user.json": "skipped: /ws is not trusted",
                },
                untrustedConfigFilesMessage: "skipped: /ws is not trusted",
            }),
        } as any);

        await expect(ProfilesUtils.discoverUntrustedConfigDirs()).resolves.toEqual(["/ws"]);
        // discovery passes no trust callback, so nothing is prompted or persisted
        expect(readProfilesFromDisk.mock.calls[0][0].trustPromptFn).toBeUndefined();
    });

    it("returns an empty list when no workspace is open or discovery fails", async () => {
        Object.defineProperty(ZoweVsCodeExtension, "workspaceRoot", { get: () => undefined, configurable: true });
        await expect(ProfilesUtils.discoverUntrustedConfigDirs()).resolves.toEqual([]);

        Object.defineProperty(ZoweVsCodeExtension, "workspaceRoot", {
            get: () => ({ uri: { fsPath: "/ws/project" } }),
            configurable: true,
        });
        vi.spyOn(ProfilesUtils, "setupProfileInfo").mockRejectedValue(new Error("no config"));
        await expect(ProfilesUtils.discoverUntrustedConfigDirs()).resolves.toEqual([]);
    });
});
