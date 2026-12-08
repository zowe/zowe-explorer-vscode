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

import {
    AuthHandler,
    AuthCancelledError,
    DsEntry,
    DsEntryMetadata,
    ErrorCorrelator,
    FilterEntry,
    FsAbstractUtils,
    Gui,
    imperative,
    PdsEntry,
    ZoweExplorerApiType,
    ZoweVsCodeExtension,
    ZoweScheme,
} from "@zowe/zowe-explorer-api";
import { AuthUtils } from "../../../src/utils/AuthUtils";
import { Constants } from "../../../src/configuration/Constants";
import { MockedProperty } from "../../__mocks__/mockUtils";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";
import { createDatasetSessionNode } from "../../__mocks__/mockCreators/datasets";
import { createIProfile, createISession } from "../../__mocks__/mockCreators/shared";
import { SharedTreeProviders } from "../../../src/trees/shared/SharedTreeProviders";
import { MarkdownString, TreeItemCollapsibleState, Uri } from "vscode";
import { ZoweUSSNode } from "../../../src/trees/uss/ZoweUSSNode";
import { UssFSProvider } from "../../../src/trees/uss/UssFSProvider";
import { SettingsConfig } from "../../../src/configuration/SettingsConfig";
import { ZoweExplorerApiRegister } from "../../../src/extending/ZoweExplorerApiRegister";
import { Profiles } from "../../../src/configuration/Profiles";
import { DatasetFSProvider } from "../../../src/trees/dataset/DatasetFSProvider";

vi.mock("../../../src/tools/ZoweLocalStorage");
const testProfile = createIProfile();
const testUris = {
    ps: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS" }),
    pds: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" }),
    pdsMember: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS/MEMBER1" }),
    session: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest" }),
};
const testEntries = {
    ps: {
        ...new DsEntry("USER.DATA.PS", false),
        metadata: new DsEntryMetadata({
            profile: testProfile,
            path: "/USER.DATA.PS",
        }),
        etag: "OLDETAG",
        isMember: false,
    } as DsEntry,
    pds: {
        ...new PdsEntry("USER.DATA.PDS"),
        metadata: new DsEntryMetadata({
            profile: testProfile,
            path: "/USER.DATA.PDS",
        }),
    } as PdsEntry,
    pdsMember: {
        ...new DsEntry("MEMBER1", true),
        metadata: new DsEntryMetadata({
            profile: testProfile,
            path: "/USER.DATA.PDS/MEMBER1",
        }),
        isMember: true,
    } as DsEntry,
    session: {
        ...new FilterEntry("sestest"),
        metadata: {
            profile: testProfile,
            path: "/",
        },
    },
};

describe("AuthUtils", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
            getCommonApi: () => ({
                getSession: () => createISession(),
            }),
        } as any);
        AuthHandler.enableSequentialRequests(testProfile);
    });

    describe("handleProfileAuthOnError", () => {
        const createImperativeAuthError = () =>
            new imperative.ImperativeError({
                errorCode: Number(401).toString(),
                msg: "All configured authentication methods failed",
            });

        it("delegates authentication handling to the shared auth flow", async () => {
            const imperativeError = createImperativeAuthError();
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin: vi.fn(),
                    promptCredentials: vi.fn(),
                    profileHasSecureToken: vi.fn().mockResolvedValue(false),
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                } as any,
                configurable: true,
            });
            const correlateErrorMock = vi.spyOn(ErrorCorrelator.getInstance(), "correlateError");
            const enableSequentialRequestsMock = vi.spyOn(AuthHandler, "enableSequentialRequests");
            const getOrCreateAuthFlowMock = vi.spyOn(AuthHandler, "getOrCreateAuthFlow").mockResolvedValueOnce(undefined);
            vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValueOnce(imperative.SessConstants.AUTH_TYPE_BASIC);

            await AuthUtils.handleProfileAuthOnError(imperativeError, profile);

            expect(correlateErrorMock).toHaveBeenCalledWith(ZoweExplorerApiType.All, imperativeError, {
                templateArgs: { profileName: profile.name },
            });
            expect(getOrCreateAuthFlowMock).toHaveBeenCalledTimes(1);
            expect(getOrCreateAuthFlowMock).toHaveBeenCalledWith(
                profile,
                expect.objectContaining({
                    imperativeError,
                    isUsingTokenAuth: false,
                })
            );
            expect(enableSequentialRequestsMock).toHaveBeenCalledWith(profile);

            profilesCacheMock[Symbol.dispose]();
        });

        it("propagates AuthCancelledError thrown by the shared auth flow", async () => {
            const imperativeError = createImperativeAuthError();
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin: vi.fn(),
                    promptCredentials: vi.fn(),
                    profileHasSecureToken: vi.fn().mockResolvedValue(false),
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                } as any,
                configurable: true,
            });
            vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValueOnce(imperative.SessConstants.AUTH_TYPE_BASIC);
            const authError = new AuthCancelledError(profile.name);
            vi.spyOn(AuthHandler, "getOrCreateAuthFlow").mockRejectedValueOnce(authError);

            await expect(AuthUtils.handleProfileAuthOnError(imperativeError, profile)).rejects.toBe(authError);
            profilesCacheMock[Symbol.dispose]();
        });

        it("unlocks the profile when the error is not authentication-related", async () => {
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const unlockProfileMock = vi.spyOn(AuthHandler, "unlockProfile");
            vi.spyOn(AuthHandler, "isProfileLocked").mockReturnValueOnce(true);

            await AuthUtils.handleProfileAuthOnError(new Error("Some other error"), profile);

            expect(unlockProfileMock).toHaveBeenCalledWith(profile);
        });
    });

    describe("promptForMissingCredentials", () => {
        const setupProfilesCache = (hasSecureToken: boolean) =>
            new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin: vi.fn(),
                    promptCredentials: vi.fn(),
                    profileHasSecureToken: vi.fn().mockResolvedValue(hasSecureToken),
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                } as any,
                configurable: true,
            });

        it("starts the auth flow with an error that reuses the expired token summary", async () => {
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = setupProfilesCache(true);
            vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue(imperative.SessConstants.AUTH_TYPE_NONE);
            const getOrCreateAuthFlowMock = vi.spyOn(AuthHandler, "getOrCreateAuthFlow").mockResolvedValueOnce(undefined);

            await AuthUtils.promptForMissingCredentials(profile);

            expect(getOrCreateAuthFlowMock).toHaveBeenCalledWith(
                profile,
                expect.objectContaining({
                    isUsingTokenAuth: true,
                    errorCorrelation: expect.objectContaining({
                        // the same summary shown when a token expires, rather than a bespoke message
                        message: expect.stringContaining(
                            "Your connection is no longer active for profile aProfile. " +
                                "Please log in to an authentication service to restore the connection."
                        ),
                    }),
                })
            );
            const { imperativeError } = getOrCreateAuthFlowMock.mock.calls[0][1];
            expect(imperativeError.message).toBe("Token value is missing for profile aProfile");
            expect(imperativeError.errorCode).toBe("401");
            // additional details are required for the login prompt to be offered
            expect(imperativeError.additionalDetails).toBeTruthy();

            profilesCacheMock[Symbol.dispose]();
        });

        it("reports missing credentials when the profile does not use token authentication", async () => {
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = setupProfilesCache(false);
            vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue(imperative.SessConstants.AUTH_TYPE_NONE);
            const getOrCreateAuthFlowMock = vi.spyOn(AuthHandler, "getOrCreateAuthFlow").mockResolvedValueOnce(undefined);

            await AuthUtils.promptForMissingCredentials(profile);

            expect(getOrCreateAuthFlowMock).toHaveBeenCalledWith(profile, expect.objectContaining({ isUsingTokenAuth: false }));
            expect(getOrCreateAuthFlowMock.mock.calls[0][1].imperativeError.message).toBe("No credentials are available for profile aProfile");

            profilesCacheMock[Symbol.dispose]();
        });

        it("propagates AuthCancelledError when the user dismisses the prompt", async () => {
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = setupProfilesCache(true);
            vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue(imperative.SessConstants.AUTH_TYPE_TOKEN);
            const cancelledError = new AuthCancelledError(profile.name, "User cancelled authentication");
            vi.spyOn(AuthHandler, "getOrCreateAuthFlow").mockRejectedValueOnce(cancelledError);

            await expect(AuthUtils.promptForMissingCredentials(profile)).rejects.toThrow(cancelledError);

            profilesCacheMock[Symbol.dispose]();
        });
    });

    describe("profileUsesTokenAuth", () => {
        it.each([
            [imperative.SessConstants.AUTH_TYPE_TOKEN, false, true],
            [imperative.SessConstants.AUTH_TYPE_BEARER, false, true],
            [imperative.SessConstants.AUTH_TYPE_NONE, true, true],
            [imperative.SessConstants.AUTH_TYPE_BASIC, false, false],
        ])("returns %s for session type %s with secure token %s", async (sessType, hasSecureToken, expected) => {
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                    profileHasSecureToken: vi.fn().mockResolvedValue(hasSecureToken),
                } as any,
                configurable: true,
            });
            vi.spyOn(AuthHandler, "sessTypeFromProfile").mockReturnValue(sessType as any);

            await expect(AuthUtils.profileUsesTokenAuth(profile)).resolves.toBe(expected);

            profilesCacheMock[Symbol.dispose]();
        });
    });

    describe("retryRequest", () => {
        let loadNamedProfileMock;
        let mockMvsApi;
        let promptForAuthErrorMock;
        let profilesCacheMock: MockedProperty;
        beforeEach(() => {
            vi.clearAllMocks();
            vi.restoreAllMocks();

            profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    getProfileFromConfig: vi.fn().mockResolvedValue({
                        profType: "zosmf",
                        profName: "sestest",
                    }),
                    ssoLogin: vi.fn(),
                    promptCredentials: vi.fn(),
                    profileHasSecureToken: vi.fn().mockResolvedValue(false),
                } as any,
                configurable: true,
            });

            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getCommonApi: () => ({
                    getSession: () => createISession(),
                }),
            } as any);

            // Setup common mocks
            loadNamedProfileMock = vi.fn().mockReturnValue(createIProfile());
            vi.spyOn(Profiles, "getInstance").mockReturnValue({
                loadNamedProfile: loadNamedProfileMock,
                allProfiles: [{ name: "test", type: "zosmf" }],
            } as any);

            mockMvsApi = {
                dataSet: vi.fn(() => {
                    throw new imperative.ImperativeError({
                        msg: "All configured authentication methods failed",
                    });
                }),
            };

            promptForAuthErrorMock = vi.spyOn(AuthUtils, "handleProfileAuthOnError").mockImplementation((() => undefined) as any);

            // Common spies setup
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.ps);

            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testEntries.ps.metadata.profile,
            });
            AuthHandler.enableSequentialRequests(testEntries.ps.metadata.profile);
        });

        afterEach(() => {
            if (profilesCacheMock) {
                profilesCacheMock[Symbol.dispose]();
            }
            vi.clearAllMocks();
        });

        it("processes requests sequentially when sequential mode is enabled", async () => {
            const profile = createIProfile();
            vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(0);
            const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);
            AuthHandler.enableSequentialRequests(profile);

            const order: string[] = [];
            let resolveFirst: (() => void) | undefined;

            const first = AuthUtils.retryRequest(profile, async () => {
                order.push("first-start");
                await new Promise<void>((resolve) => {
                    resolveFirst = resolve;
                });
                order.push("first-end");
            });

            const second = AuthUtils.retryRequest(profile, async () => {
                order.push("second");
            });

            await new Promise((resolve) => setImmediate(resolve));
            expect(order).toEqual(["first-start"]);

            resolveFirst?.();
            await Promise.all([first, second]);

            expect(order).toEqual(["first-start", "first-end", "second"]);
            expect(AuthHandler.areSequentialRequestsEnabled(profile)).toBe(false);
            AuthHandler.disableSequentialRequests(profile);

            waitForUnlockMock.mockRestore();
        });

        describe("successful authentication retry", () => {
            it("should return stat value when handleProfileAuthOnError receives correct credentials", async () => {
                const successfulMvsApi = {
                    dataSet: vi.fn(() => ({
                        success: true,
                        apiResponse: { items: [{ dsname: "USER.DATA.PS", dsorg: "PS" }] },
                    })),
                };

                // Mock sequence: fail twice, then succeed
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi")
                    .mockReturnValueOnce(mockMvsApi as any)
                    .mockReturnValueOnce(mockMvsApi as any)
                    .mockReturnValue(successfulMvsApi as any);

                // Act
                const runSequentialMock = vi.spyOn(AuthHandler, "runSequentialIfEnabled").mockImplementation((_profile, action) => action());
                try {
                    const statResult = await DatasetFSProvider.instance.stat(
                        testUris.ps.with({
                            query: "fetch=true",
                        })
                    );
                    const fetchResult = await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

                    expect(statResult).toBeDefined();
                    expect(fetchResult).toBeDefined();
                    expect(promptForAuthErrorMock).toHaveBeenCalledTimes(2);
                } finally {
                    runSequentialMock.mockRestore();
                }
            });
        });
    });
    describe("isUsingTokenAuth", () => {
        it("should return false if shouldRemoveTokenFromProfile() returns true", async () => {
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin: vi.fn().mockImplementation((() => undefined) as any),
                    promptCredentials: vi.fn().mockImplementation((() => undefined) as any),
                    getDefaultProfile: vi.fn().mockReturnValue("sestest"),
                    shouldRemoveTokenFromProfile: vi.fn().mockReturnValue(true),
                    loadNamedProfile: vi.fn(),
                    getProfileFromConfig: vi.fn(),
                    getPropsForProfile: vi.fn().mockReturnValue([]),
                } as any,
                configurable: true,
            });

            const usingTokenAuth = await AuthUtils.isUsingTokenAuth(profile.name);
            expect(usingTokenAuth).toBe(false);
            profilesCacheMock[Symbol.dispose]();
        });
        it("should return true if getPropsForProfile() returns tokenValue", async () => {
            const profile = { name: "aProfile", type: "zosmf" } as any;
            const profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin: vi.fn().mockImplementation((() => undefined) as any),
                    promptCredentials: vi.fn().mockImplementation((() => undefined) as any),
                    getDefaultProfile: vi.fn().mockReturnValue("sestest"),
                    shouldRemoveTokenFromProfile: vi.fn().mockReturnValue(false),
                    loadNamedProfile: vi.fn(),
                    getPropsForProfile: vi.fn().mockReturnValue(["tokenValue"]),
                } as any,
                configurable: true,
            });

            const usingTokenAuth = await AuthUtils.isUsingTokenAuth(profile.name);
            expect(usingTokenAuth).toBe(true);
            profilesCacheMock[Symbol.dispose]();
        });
    });
    describe("promptForSsoLogin", () => {
        it("should return false if SSO login fails", async () => {
            const ssoLogin = vi.fn().mockResolvedValueOnce(false);
            const profilesCacheMockedProp = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin,
                },
                configurable: true,
            });
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Log in to Authentication Service");
            expect(await AuthUtils.promptForSsoLogin("aProfileName")).toBe(false);
            expect(showMessageMock).toHaveBeenCalledWith(
                "Your connection is no longer active for profile 'aProfileName'. " +
                    "Please log in to an authentication service to restore the connection.",
                { items: ["Log in to Authentication Service"], vsCodeOpts: { modal: true } }
            );
            expect(ssoLogin).toHaveBeenCalledWith(null, "aProfileName");
            profilesCacheMockedProp[Symbol.dispose]();
        });

        it("should return true if SSO login was successful", async () => {
            const ssoLogin = vi.fn().mockResolvedValueOnce(true);
            const unlockProfile = vi.spyOn(AuthHandler, "unlockProfile").mockImplementation((() => undefined) as any);
            const profilesCacheMockedProp = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin,
                },
                configurable: true,
            });
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Log in to Authentication Service");
            expect(await AuthUtils.promptForSsoLogin("aProfileName")).toBe(true);
            expect(showMessageMock).toHaveBeenCalledWith(
                "Your connection is no longer active for profile 'aProfileName'. " +
                    "Please log in to an authentication service to restore the connection.",
                { items: ["Log in to Authentication Service"], vsCodeOpts: { modal: true } }
            );
            expect(ssoLogin).toHaveBeenCalledWith(null, "aProfileName");
            expect(unlockProfile).toHaveBeenCalledWith("aProfileName");
            unlockProfile.mockRestore();
            profilesCacheMockedProp[Symbol.dispose]();
        });

        it("should unlock profile if SSO login was successful", async () => {
            const unlockProfile = vi.spyOn(AuthHandler, "unlockProfile").mockImplementation((() => undefined) as any);
            const profilesCacheMockedProp = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin: vi.fn().mockResolvedValueOnce(true),
                },
                configurable: true,
            });
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Log in to Authentication Service");
            await AuthUtils.promptForSsoLogin("aProfileName");
            expect(showMessageMock).toHaveBeenCalledWith(
                "Your connection is no longer active for profile 'aProfileName'. " +
                    "Please log in to an authentication service to restore the connection.",
                { items: ["Log in to Authentication Service"], vsCodeOpts: { modal: true } }
            );
            expect(unlockProfile).toHaveBeenCalledWith("aProfileName");
            unlockProfile.mockRestore();
            profilesCacheMockedProp[Symbol.dispose]();
        });

        it("should call ProfilesCache.ssoLogin when 'Log In' option is selected", async () => {
            const ssoLogin = vi.fn();
            const profilesCacheMockedProp = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin,
                },
                configurable: true,
            });
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Log in to Authentication Service");
            await AuthUtils.promptForSsoLogin("aProfileName");
            expect(showMessageMock).toHaveBeenCalledWith(
                "Your connection is no longer active for profile 'aProfileName'. " +
                    "Please log in to an authentication service to restore the connection.",
                { items: ["Log in to Authentication Service"], vsCodeOpts: { modal: true } }
            );
            expect(ssoLogin).toHaveBeenCalledWith(null, "aProfileName");
            profilesCacheMockedProp[Symbol.dispose]();
        });
        it("should not call SSO login if prompt dismissed", async () => {
            const ssoLogin = vi.fn();
            const profilesCacheMockedProp = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    ssoLogin,
                },
                configurable: true,
            });
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce(undefined);
            await AuthUtils.promptForSsoLogin("aProfileName");
            expect(showMessageMock).toHaveBeenCalledWith(
                "Your connection is no longer active for profile 'aProfileName'. " +
                    "Please log in to an authentication service to restore the connection.",
                { items: ["Log in to Authentication Service"], vsCodeOpts: { modal: true } }
            );
            expect(ssoLogin).not.toHaveBeenCalledWith(null, "aProfileName");
            profilesCacheMockedProp[Symbol.dispose]();
        });
    });

    describe("syncSessionNode", () => {
        let profilesCacheMock: MockedProperty;
        const loadNamedProfileMock = vi.fn().mockReturnValue(createIProfile());
        beforeAll(() => {
            profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    loadNamedProfile: loadNamedProfileMock,
                    promptCredentials: vi.fn().mockImplementation((() => undefined) as any),
                } as any,
                configurable: true,
            });
        });

        afterAll(() => {
            profilesCacheMock[Symbol.dispose]();
        });

        const serviceProfile = {
            name: "sestest",
            profile: {},
            type: "zosmf",
            message: "",
            failNotFound: false,
        };

        it("should update a session and a profile in the provided node", async () => {
            const session = createISession();
            const sessionNode = createDatasetSessionNode(undefined as any, serviceProfile);
            const getSessionMock = vi.fn().mockReturnValue(session);
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode);
            expect(sessionNode.getSession()).toEqual(session);
            expect(sessionNode.getProfile()).toEqual(createIProfile());
        });

        it("should update session node and refresh tree node if provided", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(refreshElementMock).toHaveBeenCalledWith(sessionNode);
        });

        it("should do nothing if there is no profile for the provided node", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const initialSession = sessionNode.getSession();
            const initialProfile = sessionNode.getProfile();
            loadNamedProfileMock.mockClear().mockImplementation(() => {
                throw new Error(`There is no such profile with name: ${serviceProfile.name}`);
            });
            const dummyFn = (_profile) =>
                ({
                    getSession: () => new imperative.Session({}),
                }) as any;
            await AuthUtils.syncSessionNode(dummyFn, sessionNode);
            expect(sessionNode.getSession()).toEqual(initialSession);
            expect(sessionNode.getProfile()).toEqual(initialProfile);
        });

        it("handles an error if getCommonAPI function fails", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());
            const errorLoggerSpy = vi.spyOn(ZoweLogger, "error");
            const errorText = "Failed to retrieve common API for profile";
            await AuthUtils.syncSessionNode(
                () => {
                    throw new Error(errorText);
                },
                sessionNode,
                sessionNode
            );
            expect(errorLoggerSpy).toHaveBeenCalledTimes(1);
            expect(errorLoggerSpy).toHaveBeenCalledWith(`Error syncing session for sestest: ${errorText}`);
        });

        it("To check for node tooltip when profile is using Token based authentication and when Auth Method is not initially present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for node tooltip when profile is using Basic authentication and when Auth Method is not initially present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;

            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: "testuser",
                    password: "testPassword",
                    rejectUnauthorize: false,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "basic" } } as any);
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Auth Method: Basic Authentication");
        });

        it("To check for node tooltip when profile is using SSH Key authentication", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValue({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;

            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 22,
                    user: "testuser",
                    privateKey: "/path/to/key",
                },
                type: "ssh",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(sessionNode.tooltip).toContain("Auth Method: SSH Key");
            expect(sessionNode.tooltip).toContain("User: testuser");
        });
        it("To check for node tooltip when profile is using SSH Key authentication and Auth Method is already present", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            sessionNode.tooltip = "Auth Method: Unknown\nUser: olduser";
            vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValue({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;

            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 22,
                    user: "testuser",
                    privateKey: "/path/to/key",
                },
                type: "ssh",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(sessionNode.tooltip).toContain("Auth Method: SSH Key");
            expect(sessionNode.tooltip).toContain("User: testuser");
            expect(sessionNode.tooltip).not.toContain("User: olduser");
        });

        it("To check for node tooltip when profile is using SSH Key authentication and Auth Method is present but User is not", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            sessionNode.tooltip = "Auth Method: Unknown";
            vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValue({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;

            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 22,
                    user: "testuser",
                    privateKey: "/path/to/key",
                },
                type: "ssh",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(sessionNode.tooltip).toContain("Auth Method: SSH Key");
            expect(sessionNode.tooltip).toContain("User: testuser");
        });

        it("To check for node tooltip when profile is using SSH Key authentication and Auth Method and User is already present", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            sessionNode.tooltip = "Auth Method: Unknown\nUser: olduser";
            vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValue({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;

            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 22,
                    user: "testuser",
                    privateKey: "/path/to/key",
                },
                type: "ssh",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(sessionNode.tooltip).toContain("Auth Method: SSH Key");
            expect(sessionNode.tooltip).toContain("User: testuser");
            expect(sessionNode.tooltip).not.toContain("User: olduser");
        });

        it("To check for node tooltip when profile is using Certificate based authentication and when Auth Method is not initially present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;

            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: undefined,
                    password: undefined,
                    rejectUnauthorize: false,
                    certFile: "/testDir/certFile.crt",
                    certKeyFile: "testDir/certKeyFile.crt",
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "cert-pem" } } as any);
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Auth Method: Certificate Authentication");
        });

        it("To check for node tooltip when profile is using Token based authentication and when Auth Method is initially present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Unknown`;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for node tooltip when profile is using Basic authentication and when Auth Method is initially present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: "testuser",
                    password: "testPassword",
                    rejectUnauthorize: false,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "basic" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Unknown`;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Auth Method: Basic Authentication");
        });

        it("To check for node tooltip when profile is using Certificate authentication and when Auth Method is initially present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: undefined,
                    password: undefined,
                    rejectUnauthorize: false,
                    certFile: "/testDir/certFile.crt",
                    certKeyFile: "testDir/certKeyFile.crt",
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "cert-pem" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Unknown`;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Auth Method: Certificate Authentication");
        });

        it("To check for node tooltip when profile is not in any authentication and when Auth Method is initially present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: undefined,
                    password: undefined,
                    rejectUnauthorize: false,
                    certFile: undefined,
                    certKeyFile: undefined,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "none" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Unknown`;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Auth Method: Unknown");
        });

        it("To check for ZoweUSSNode tooltip ", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.fullPath = "/a/user/fileName";
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain(`Path: ${sessionNode.fullPath}`);
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for ZoweJobNode tooltip containing search pattern", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.tooltip = `Auth Method: Token Authentication\nJobId: JOB0001`;
            sessionNode.description = "Owner: * | Prefix: * | Status: *";
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain(`${sessionNode.description}`);
            expect(sessionNode.tooltip).not.toContain("JobId: JOB0001");
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for ZoweJobNode tooltip containing jobID", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.tooltip = `Auth Method: Token Authentication\nOwner: * | Prefix: * | Status: *`;
            sessionNode.description = "JobId: JOB0001";
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain(`${sessionNode.description}`);
            expect(sessionNode.tooltip).not.toContain("Owner: * | Prefix: * | Status: *");
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for node tooltip when profile is using Basic authentication and User ID is present in the toolTip", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: "testuser",
                    password: "testPassword",
                    rejectUnauthorize: false,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "basic" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Unknown\nUser: sampleUser`;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain(testProfile.profile.user);
            expect(sessionNode.tooltip).toContain("Auth Method: Basic Authentication");
        });

        it("To check for ZoweDatasetNode tooltip when profile is not in any authentication", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: undefined,
                    password: undefined,
                    rejectUnauthorize: false,
                    certFile: undefined,
                    certKeyFile: undefined,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "none" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Basic Authentication\nPattern: USER.*`;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).not.toContain("Pattern: ");
            expect(sessionNode.tooltip).toContain("Auth Method: Unknown");
        });

        it("To check for ZoweUSSNode tooltip when profile is not in any authentication", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: undefined,
                    password: undefined,
                    rejectUnauthorize: false,
                    certFile: undefined,
                    certKeyFile: undefined,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "none" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Basic Authentication\nPath: /a/user/fileName.txt`;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).not.toContain("Path: ");
            expect(sessionNode.tooltip).toContain("Auth Method: Unknown");
        });

        it("To check for ZoweJobNode tooltip when profile is not in any authentication and it is filtered based on a job search pattern", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: undefined,
                    password: undefined,
                    rejectUnauthorize: false,
                    certFile: undefined,
                    certKeyFile: undefined,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "none" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Basic Authentication\nOwner: * | Prefix: * | Status: *\n `;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).not.toContain("Owner: * | Prefix: * | Status: *");
            expect(sessionNode.tooltip).toContain("Auth Method: Unknown");
        });

        it("To check for ZoweJobNode tooltip when profile is not in any authentication and it is filtered based on a Job ID", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            const testProfile = {
                name: "sestest",
                profile: {
                    host: "fake",
                    port: 999,
                    user: undefined,
                    password: undefined,
                    rejectUnauthorize: false,
                    certFile: undefined,
                    certKeyFile: undefined,
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            loadNamedProfileMock.mockClear().mockReturnValue(testProfile);
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "none" } } as any);
            sessionNode.tooltip = `Profile: ${sessionNode.label}\nAuth Method: Basic Authentication\nJobId: JOB0001\n `;
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).not.toContain("JobId: JOB0001");
            expect(sessionNode.tooltip).toContain("Auth Method: Unknown");
        });

        it("To check for node tooltip when profile is switched to Token based authentication from Basic authentication", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.tooltip = "Auth Method: Basic Authentication\nUser: sampleUser";
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).not.toContain("User: sampleUser");
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for ZoweUSSNode tooltip when path is updated", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.tooltip = `Auth Method: Token Authentication\nPath: /a/user/fileNameOne`;
            sessionNode.fullPath = "/a/user/fileNameTwo";
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain(`Path: /a/user/fileNameTwo`);
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for ZoweJobNode tooltip when job search pattern is updated", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.tooltip = `Auth Method: Token Authentication\nOwner: * | Prefix: * | Status: *`;
            sessionNode.description = "Owner: * | Prefix: * | Status: ACTIVE";
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("Owner: * | Prefix: * | Status: ACTIVE");
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });

        it("To check for ZoweJobNode tooltip when job id is updated", async () => {
            const sessionNode = createDatasetSessionNode(createISession(), serviceProfile);
            const getChildrenSpy = vi.spyOn(sessionNode, "getChildren").mockResolvedValueOnce([]);
            const refreshElementMock = vi.fn();
            vi.spyOn(SharedTreeProviders, "getProviderForNode").mockReturnValueOnce({
                refreshElement: refreshElementMock,
            } as any);
            const getSessionMock = vi.fn().mockReturnValue(createISession());
            const sessionForProfile = (_profile) =>
                ({
                    getSession: getSessionMock,
                }) as any;
            loadNamedProfileMock.mockClear().mockReturnValue(createIProfile());

            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValueOnce({ ISession: { type: "token" } } as any);
            sessionNode.tooltip = `Auth Method: Token Authentication\nJobId: JOB0001`;
            sessionNode.description = "JobId: JOB0002";
            await AuthUtils.syncSessionNode(sessionForProfile, sessionNode, sessionNode);
            expect(getSessionMock).toHaveBeenCalled();
            expect(sessionNode.dirty).toBe(true);
            // await the promise since its result is discarded in the called function
            await getChildrenSpy;
            expect(getChildrenSpy).toHaveBeenCalled();
            expect(sessionNode.tooltip).toContain("JobId: JOB0002");
            expect(sessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
        });
    });

    describe("ensureAuthNotCancelled", () => {
        const profile = { name: "test-profile", type: "zosmf" } as any;
        let isProfileLockedMock: MockInstance;
        let wasAuthCancelledMock: MockInstance;
        let handleProfileAuthOnErrorMock: MockInstance;

        beforeEach(() => {
            isProfileLockedMock = vi.spyOn(AuthHandler, "isProfileLocked");
            wasAuthCancelledMock = vi.spyOn(AuthHandler, "wasAuthCancelled");
            handleProfileAuthOnErrorMock = vi.spyOn(AuthUtils, "handleProfileAuthOnError").mockResolvedValue(undefined);
        });

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("should do nothing if profile is unlocked and auth was not cancelled", () => {
            isProfileLockedMock.mockReturnValue(false);
            wasAuthCancelledMock.mockReturnValue(false);

            AuthUtils.ensureAuthNotCancelled(profile);

            expect(handleProfileAuthOnErrorMock).not.toHaveBeenCalled();
        });

        it("should do nothing if profile is locked and auth was not cancelled", () => {
            isProfileLockedMock.mockReturnValue(true);
            wasAuthCancelledMock.mockReturnValue(false);

            AuthUtils.ensureAuthNotCancelled(profile);

            expect(handleProfileAuthOnErrorMock).not.toHaveBeenCalled();
        });

        it("should throw auth cancelled error if user just cancelled auth prompt", () => {
            wasAuthCancelledMock.mockReturnValue(true);
            expect(() => AuthUtils.ensureAuthNotCancelled(profile)).toThrow("User cancelled previous authentication");
        });
    });

    describe("updateNodeToolTip", () => {
        let mockProfile: imperative.IProfileLoaded;

        beforeEach(() => {
            mockProfile = {
                name: "testProfile",
                profile: {
                    user: "testUser",
                    password: "testPassword",
                },
                type: "zosmf",
                message: "",
                failNotFound: false,
            };
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);
            vi.spyOn(ZoweLogger, "error").mockImplementation((() => undefined) as any);
            vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
        });

        afterEach(() => {
            vi.clearAllMocks();
        });

        it("should not throw when sessionNode has an undefined tooltip", () => {
            const mockSessionNode = new ZoweUSSNode({
                label: "sestest",
                collapsibleState: TreeItemCollapsibleState.Collapsed,
                contextOverride: Constants.USS_SESSION_CONTEXT,
                parentNode: undefined,
                session: createISession(),
                profile: mockProfile,
            });
            mockSessionNode.fullPath = "/test/path";

            AuthUtils.updateNodeToolTip(mockSessionNode, mockProfile);
            expect(mockSessionNode.tooltip).toBeDefined();
            expect(typeof mockSessionNode.tooltip).toBe("string");
            expect(mockSessionNode.tooltip).toContain("Auth Method: Basic Authentication");
            expect(mockSessionNode.tooltip).toContain("User: testUser");
            expect(mockSessionNode.tooltip).toContain("Path: /test/path");
        });

        it("should not throw when sessionNode has a MarkdownString tooltip", () => {
            const mockMarkdownString = new MarkdownString("Existing tooltip content");
            const mockSessionNode = new ZoweUSSNode({
                label: "sestest",
                collapsibleState: TreeItemCollapsibleState.Collapsed,
                contextOverride: Constants.USS_SESSION_CONTEXT,
                parentNode: undefined,
                session: createISession(),
                profile: mockProfile,
            });
            mockSessionNode.tooltip = mockMarkdownString;
            mockSessionNode.fullPath = "/test/path";

            AuthUtils.updateNodeToolTip(mockSessionNode, mockProfile);
            expect(mockSessionNode.tooltip).toBeDefined();
            expect(typeof mockSessionNode.tooltip).toBe("string");
            expect(mockSessionNode.tooltip).toContain("Existing tooltip content");
            expect(mockSessionNode.tooltip).toContain("Auth Method: Basic Authentication");
            expect(mockSessionNode.tooltip).toContain("User: testUser");
            expect(mockSessionNode.tooltip).toContain("Path: /test/path");
        });

        it("should not throw when sessionNode has a string tooltip", () => {
            const mockSessionNode = new ZoweUSSNode({
                label: "sestest",
                collapsibleState: TreeItemCollapsibleState.Collapsed,
                contextOverride: Constants.USS_SESSION_CONTEXT,
                parentNode: undefined,
                session: createISession(),
                profile: mockProfile,
            });
            mockSessionNode.fullPath = "/test/path";
            mockSessionNode.tooltip = "Existing string tooltip";

            AuthUtils.updateNodeToolTip(mockSessionNode, mockProfile);
            expect(mockSessionNode.tooltip).toBeDefined();
            expect(typeof mockSessionNode.tooltip).toBe("string");
            expect(mockSessionNode.tooltip).toContain("Existing string tooltip");
            expect(mockSessionNode.tooltip).toContain("Auth Method: Basic Authentication");
            expect(mockSessionNode.tooltip).toContain("User: testUser");
            expect(mockSessionNode.tooltip).toContain("Path: /test/path");
        });

        describe("authOrder with no resolved credential type", () => {
            const createSessionNode = (): ZoweUSSNode => {
                const node = new ZoweUSSNode({
                    label: "sestest",
                    collapsibleState: TreeItemCollapsibleState.Collapsed,
                    contextOverride: Constants.USS_SESSION_CONTEXT,
                    parentNode: undefined,
                    session: createISession(),
                    profile: mockProfile,
                });
                node.fullPath = "/test/path";
                return node;
            };

            beforeEach(() => {
                vi.spyOn(imperative.AuthOrder, "addCredsToSession").mockImplementation((() => undefined) as any);
            });

            it.each([imperative.SessConstants.AUTH_TYPE_TOKEN, imperative.SessConstants.AUTH_TYPE_BEARER])(
                "should show token-based authentication when authOrder starts with %s",
                (authType) => {
                    vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({
                        ISession: { type: undefined, authTypeOrder: [authType, "basic"] },
                    } as any);
                    const mockSessionNode = createSessionNode();

                    AuthUtils.updateNodeToolTip(mockSessionNode, mockProfile);
                    expect(mockSessionNode.tooltip).toContain("Auth Method: Token-based Authentication");
                }
            );

            it("should show unknown authentication when authOrder starts with basic", () => {
                vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({
                    ISession: { type: undefined, authTypeOrder: ["basic", "token"] },
                } as any);
                const mockSessionNode = createSessionNode();

                AuthUtils.updateNodeToolTip(mockSessionNode, mockProfile);
                expect(mockSessionNode.tooltip).toContain("Auth Method: Unknown");
            });

            it("should show unknown authentication when authOrder is not defined", () => {
                vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: undefined } } as any);
                const mockSessionNode = createSessionNode();

                AuthUtils.updateNodeToolTip(mockSessionNode, mockProfile);
                expect(mockSessionNode.tooltip).toContain("Auth Method: Unknown");
            });
        });
    });

    describe("errorHandling", () => {
        let profilesCacheMock: MockedProperty;
        const loadNamedProfileMock = vi.fn().mockReturnValue(createIProfile());
        beforeAll(() => {
            profilesCacheMock = new MockedProperty(Constants, "PROFILES_CACHE", {
                value: {
                    loadNamedProfile: loadNamedProfileMock,
                    promptCredentials: vi.fn().mockImplementation((() => undefined) as any),
                    getAllowedLoginMethod: () => imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT,
                    profileHasSecureToken: vi.fn().mockResolvedValue(false),
                } as any,
                configurable: true,
            });
        });

        afterAll(() => {
            profilesCacheMock[Symbol.dispose]();
        });
        it("only logs errors raised because Zowe Explorer is disabled: no toast, profile lookup or error correlation", async () => {
            // Zowe Explorer already tells the user once that it is disabled. An error toast for
            // every blocked operation on top of that would make each click noisy.
            const gateError = new Error("getProfiles is unavailable: Zowe Explorer is disabled");
            gateError.name = "TrustPendingError";
            loadNamedProfileMock.mockClear();

            await expect(AuthUtils.errorHandling(gateError, { profile: "testProfile" })).resolves.toBe(false);
            expect(loadNamedProfileMock).not.toHaveBeenCalled();
        });

        it("should properly format Imperative errors with additional details", async () => {
            const testError = new imperative.ImperativeError({
                msg: "Test error message",
                errorCode: "401",
                additionalDetails: "\nAuth order: token,basic\nAuth type: token\nAvailable creds: token,basic\n",
            });
            const promptForAuthenticationMock = vi.spyOn(AuthHandler, "promptForAuthentication").mockResolvedValue(true);
            const moreInfo = {
                profile: "testProfile",
                apiType: ZoweExplorerApiType.Mvs,
            };
            await expect(AuthUtils.errorHandling(testError, moreInfo)).resolves.toBe(true);
            expect(promptForAuthenticationMock.mock.calls[0][1]).toEqual(
                expect.objectContaining({
                    imperativeError: testError,
                })
            );
        });
    });
});
