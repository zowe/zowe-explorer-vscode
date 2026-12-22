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
import { Gui } from "../../../src/globals/Gui";
import { PromptCredentialsOptions, ZoweVsCodeExtension, ProfilesCache, Types } from "../../../src";
import { Login, Logout } from "@zowe/core-for-zowe-sdk";
import * as imperative from "@zowe/imperative";
import { vi } from "vitest";

describe("ZoweVsCodeExtension", () => {
    const fakeLogger = { debug: vi.fn() };
    const fakeVsce = {
        exports: undefined,
        packageJSON: { version: "1.0.1" },
    } as vscode.Extension<unknown>;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("customLoggingPath should return value if defined in VS Code settings", () => {
        const mockGetConfig = vi.fn().mockReturnValueOnce(__dirname);
        const vscodeMock = {
            get: mockGetConfig,
        } as unknown as vscode.WorkspaceConfiguration;
        vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValueOnce(vscodeMock);
        vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValueOnce(vscodeMock);
        expect(ZoweVsCodeExtension.customLoggingPath).toBe(__dirname);
        expect(ZoweVsCodeExtension.customLoggingPath).toBeUndefined();
        expect(mockGetConfig).toHaveBeenCalledTimes(2);
    });

    describe("getZoweExplorerApi", () => {
        it("should return client API", () => {
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(fakeVsce);
            const zeApi = ZoweVsCodeExtension.getZoweExplorerApi();
            expect(zeApi).toBe(fakeVsce.exports);
        });

        it("should return API if required version matches", () => {
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(fakeVsce);
            const zeApi = ZoweVsCodeExtension.getZoweExplorerApi("1.0.0");
            expect(zeApi).toBe(fakeVsce.exports);
        });

        it("should return API if required version is invalid", () => {
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(fakeVsce);
            const zeApi = ZoweVsCodeExtension.getZoweExplorerApi("test");
            expect(zeApi).toBe(fakeVsce.exports);
        });

        it("should return API if extension version is unknown", () => {
            const vsceWithoutVersion = {
                exports: fakeVsce.exports,
                packageJSON: {},
            } as vscode.Extension<unknown>;
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(vsceWithoutVersion);
            const zeApi = ZoweVsCodeExtension.getZoweExplorerApi("1.0.0");
            expect(zeApi).toBe(fakeVsce.exports);
        });

        it("should not return API if extension is not installed", () => {
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(undefined);
            const zeApi = ZoweVsCodeExtension.getZoweExplorerApi();
            expect(zeApi).toBeUndefined();
        });

        it("should not return API if there are no exports", () => {
            const vsceWithoutExports = { packageJSON: fakeVsce.packageJSON as object } as vscode.Extension<unknown>;
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(vsceWithoutExports);
            const zeApi = ZoweVsCodeExtension.getZoweExplorerApi();
            expect(zeApi).toBeUndefined();
        });

        it("should not return API if required version does not match", () => {
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(fakeVsce);
            const zeApi = ZoweVsCodeExtension.getZoweExplorerApi("1.0.2");
            expect(zeApi).toBeUndefined();
        });
    });

    describe("login and logout with base profiles", () => {
        let blockMocks: ReturnType<typeof createBlockMocks>;

        function createBlockMocks() {
            const testProfile: imperative.IProfile = {
                host: "dummy",
                port: 1234,
            };
            const baseProfile: imperative.IProfileLoaded = {
                failNotFound: false,
                message: "",
                name: "base",
                type: "base",
                profile: { ...testProfile },
            };
            const serviceProfile: imperative.IProfileLoaded = {
                failNotFound: false,
                message: "",
                name: "service",
                type: "service",
                profile: { ...testProfile },
            };
            const testCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const testProfInfo = new imperative.ProfileInfo("zowe");
            const configLayer: imperative.IConfigLayer = {
                exists: true,
                path: "zowe.config.json",
                properties: {
                    ...imperative.Config.empty(),
                    profiles: {
                        service: {
                            type: "service",
                            properties: testProfile,
                        },
                        base: {
                            type: "base",
                            properties: testProfile,
                        },
                    },
                },
                global: false,
                user: true,
            };
            const testConfig = new (imperative.Config as any)();
            Object.assign(testConfig, {
                ...new (imperative.Config as any)(),
                layerActive: vi.fn().mockReturnValue(configLayer),
                layerMerge: vi.fn().mockReturnValue(configLayer.properties),
                mLayers: [configLayer],
                mActive: { user: configLayer.user, global: configLayer.global },
                save: vi.fn(),
            });
            Object.assign(testProfInfo, {
                getTeamConfig: vi.fn().mockReturnValue(testConfig),
                loadSchema: vi.fn().mockReturnValue({}),
                mLoadedConfig: testConfig,
                mProfileSchemaCache: new Map(),
                readProfilesFromDisk: vi.fn(),
            });
            testCache.allProfiles = [serviceProfile, baseProfile];
            vi.spyOn(testCache, "getProfileInfo").mockResolvedValue(testProfInfo);
            const expectedSession = new imperative.Session({
                hostname: "dummy",
                password: "Password",
                port: 1234,
                tokenType: "apimlAuthenticationToken",
                type: "token",
                user: "Username",
            });
            return {
                testProfile,
                baseProfile,
                serviceProfile,
                testNode: {
                    setProfileToChoice: vi.fn(),
                    getProfile: vi.fn().mockReturnValue(serviceProfile),
                    getSession: vi.fn().mockReturnValue(expectedSession),
                },
                expectedSession,
                updProfile: { tokenType: "apimlAuthenticationToken", tokenValue: "tokenValue" },
                testRegister: {
                    getCommonApi: () => ({
                        login: vi.fn().mockReturnValue("tokenValue"),
                        logout: vi.fn(),
                        getTokenTypeName: () => "apimlAuthenticationToken",
                    }),
                },
                configLayer,
                testCache,
                testProfInfo,
            };
        }

        beforeEach(() => {
            blockMocks = createBlockMocks();
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue(blockMocks.testCache);
            vi.spyOn(vscode.extensions, "getExtension").mockReturnValueOnce(fakeVsce);
        });

        it("should not login if the base profile cannot be fetched", async () => {
            const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
            const fetchBaseProfileSpy = vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(undefined);
            const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
            await ZoweVsCodeExtension.ssoLogin({ serviceProfile: "service" });
            expect(fetchBaseProfileSpy).toHaveBeenCalledTimes(1);
            expect(updateBaseProfileFileLoginSpy).not.toHaveBeenCalled();
            expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Login failed: No base or parent profile found"));
        });
        it("should not logout if the base profile cannot be fetched", async () => {
            const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
            const fetchBaseProfileSpy = vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(undefined);
            const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
            await ZoweVsCodeExtension.ssoLogout({ serviceProfile: "service" });
            expect(fetchBaseProfileSpy).toHaveBeenCalledTimes(1);
            expect(updateBaseProfileFileLoginSpy).not.toHaveBeenCalled();
            expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("Logout failed: No base or parent profile found"));
        });

        describe("user and password chosen", () => {
            it("should login using the base profile given a simple profile name", async () => {
                vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
                const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
                const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
                vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);
                const loginSpy = vi.spyOn(Login, "apimlLogin").mockResolvedValue("tokenValue");

                const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
                await ZoweVsCodeExtension.ssoLogin({ serviceProfile: "service" });

                expect(loginSpy.mock.calls[0][0].ISession.type).toEqual(imperative.SessConstants.AUTH_TYPE_TOKEN);
                expect(testSpy).toHaveBeenCalledWith(blockMocks.testCache, "service");
                expect(quickPickMock).toHaveBeenCalled();
                expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(blockMocks.baseProfile, blockMocks.updProfile, false);
            });
            it("should logout using the base profile given a simple profile name", async () => {
                vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
                const updateBaseProfileFileLogoutSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogout");
                const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
                testSpy.mockResolvedValue({ ...blockMocks.serviceProfile, profile: { ...blockMocks.testProfile, ...blockMocks.updProfile } });
                const logoutSpy = vi.spyOn(Logout, "apimlLogout").mockImplementation(vi.fn());

                const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
                await ZoweVsCodeExtension.ssoLogout({ serviceProfile: "service" });

                expect(logoutSpy.mock.calls[0][0].ISession.type).toEqual(imperative.SessConstants.AUTH_TYPE_NONE);
                expect(testSpy).toHaveBeenCalledWith(blockMocks.testCache, "service");
                expect(updateBaseProfileFileLogoutSpy).toHaveBeenCalledWith(blockMocks.baseProfile);
                quickPickMock.mockRestore();
            });
            it("should login using the base profile if the base profile does not have a tokenType stored", async () => {
                const tempBaseProfile = JSON.parse(JSON.stringify(blockMocks.baseProfile));
                tempBaseProfile.profile.tokenType = undefined;
                vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(tempBaseProfile);
                const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
                const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
                const newServiceProfile = {
                    ...blockMocks.serviceProfile,
                    profile: { ...blockMocks.testProfile, tokenValue: "tokenValue", host: "service" },
                };
                testSpy.mockResolvedValue(newServiceProfile);
                vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);
                const loginSpy = vi.spyOn(Login, "apimlLogin").mockResolvedValue("tokenValue");

                const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
                await ZoweVsCodeExtension.ssoLogin({ serviceProfile: "service" });

                expect(loginSpy.mock.calls[0][0].ISession.type).toEqual(imperative.SessConstants.AUTH_TYPE_TOKEN);
                expect(testSpy).toHaveBeenCalledWith(blockMocks.testCache, "service");
                expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(tempBaseProfile, blockMocks.updProfile, false);
                quickPickMock.mockRestore();
            });
            it("should login using the service profile given a simple profile name", async () => {
                const tempBaseProfile = JSON.parse(JSON.stringify(blockMocks.baseProfile));
                tempBaseProfile.profile.tokenType = "some-dummy-token-type";
                vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(tempBaseProfile);
                const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
                const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
                const newServiceProfile = {
                    ...blockMocks.serviceProfile,
                    profile: { ...blockMocks.testProfile, tokenValue: "tokenValue", host: "service" },
                };
                testSpy.mockResolvedValue(newServiceProfile);
                vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);
                const loginSpy = vi.spyOn(Login, "apimlLogin").mockResolvedValue("tokenValue");

                const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
                await ZoweVsCodeExtension.ssoLogin({ serviceProfile: "service" });

                expect(loginSpy.mock.calls[0][0].ISession.type).toEqual(imperative.SessConstants.AUTH_TYPE_TOKEN);

                expect(testSpy).toHaveBeenCalledWith(blockMocks.testCache, "service");
                expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(
                    newServiceProfile,
                    {
                        tokenType: tempBaseProfile.profile.tokenType,
                        tokenValue: "tokenValue",
                    },
                    true
                );
                quickPickMock.mockRestore();
            });
            it("should login using the parent profile given a nested profile name", async () => {
                const tempBaseProfile = JSON.parse(JSON.stringify(blockMocks.baseProfile));
                tempBaseProfile.name = "lpar";
                tempBaseProfile.profile.tokenType = "some-dummy-token-type";
                vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(tempBaseProfile);
                const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
                const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
                const newServiceProfile = {
                    ...blockMocks.serviceProfile,
                    name: "lpar.service",
                    profile: { ...blockMocks.testProfile, tokenValue: "tokenValue", host: "dummy" },
                };
                testSpy.mockResolvedValue(newServiceProfile);
                vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);
                const loginSpy = vi.spyOn(Login, "apimlLogin").mockResolvedValue("tokenValue");
                blockMocks.configLayer.properties.profiles = {
                    lpar: {
                        profiles: {
                            service: {
                                type: "service",
                                properties: [],
                            },
                        },
                        properties: [],
                    },
                };

                const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
                await ZoweVsCodeExtension.profilesCache.refresh({
                    registeredApiTypes: vi.fn().mockReturnValue(["service"]),
                } as unknown as Types.IApiRegisterClient);
                await ZoweVsCodeExtension.ssoLogin({ serviceProfile: "lpar.service" });

                expect(loginSpy.mock.calls[0][0].ISession.type).toEqual(imperative.SessConstants.AUTH_TYPE_TOKEN);
                expect(testSpy).toHaveBeenCalledWith(blockMocks.testCache, "lpar.service");
                expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(
                    {
                        ...tempBaseProfile,
                        type: null,
                        profile: {
                            ...blockMocks.serviceProfile.profile,
                            tokenType: tempBaseProfile.profile.tokenType,
                        },
                    },
                    {
                        tokenType: tempBaseProfile.profile.tokenType,
                        tokenValue: "tokenValue",
                    },
                    false
                );
                quickPickMock.mockRestore();
            });
            it("should logout using the service profile given a simple profile name", async () => {
                vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
                const updateBaseProfileFileLogoutSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogout");
                const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
                const newServiceProfile = {
                    ...blockMocks.serviceProfile,
                    profile: { ...blockMocks.testProfile, ...blockMocks.updProfile, host: "service" },
                };
                testSpy.mockResolvedValue(newServiceProfile);
                const logoutSpy = vi.spyOn(Logout, "apimlLogout").mockImplementation(vi.fn());

                const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
                await ZoweVsCodeExtension.ssoLogout({ serviceProfile: "service" });

                expect(logoutSpy.mock.calls[0][0].ISession.type).toEqual(imperative.SessConstants.AUTH_TYPE_NONE);
                expect(testSpy).toHaveBeenCalledWith(blockMocks.testCache, "service");
                expect(updateBaseProfileFileLogoutSpy).toHaveBeenCalledWith(newServiceProfile);
                quickPickMock.mockRestore();
            });
            it("should login using the base profile when provided with a node, register, and cache instance", async () => {
                vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
                const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
                const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
                vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);
                const loginSpy = vi.spyOn(Login, "apimlLogin").mockResolvedValue("tokenValue");

                const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
                await ZoweVsCodeExtension.ssoLogin({
                    serviceProfile: blockMocks.serviceProfile,
                    defaultTokenType: "apimlAuthenticationToken",
                    profileNode: blockMocks.testNode,
                    zeRegister: blockMocks.testRegister,
                    zeProfiles: blockMocks.testCache,
                });

                expect(loginSpy).not.toHaveBeenCalled();
                expect(testSpy).not.toHaveBeenCalled();
                expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(blockMocks.baseProfile, blockMocks.updProfile, false);
                expect(blockMocks.testNode.setProfileToChoice).toHaveBeenCalled();
                quickPickMock.mockRestore();
            });
        });

        it("should logout using the base profile when provided with a node, register, and cache instance", async () => {
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
            const updateBaseProfileFileLogoutSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogout");
            const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
            const logoutSpy = vi.spyOn(Logout, "apimlLogout").mockImplementation(vi.fn());
            const newServiceProfile = { ...blockMocks.serviceProfile, profile: { ...blockMocks.testProfile, ...blockMocks.updProfile } };

            await ZoweVsCodeExtension.ssoLogout({
                serviceProfile: newServiceProfile,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
            });

            expect(logoutSpy).not.toHaveBeenCalled();
            expect(testSpy).not.toHaveBeenCalled();
            expect(updateBaseProfileFileLogoutSpy).toHaveBeenCalledWith(blockMocks.baseProfile);
        });

        describe("SSO logout with explicit base profiles", () => {
            beforeEach(() => {
                Object.assign(blockMocks.baseProfile.profile, blockMocks.updProfile);
                Object.assign(blockMocks.serviceProfile.profile, blockMocks.updProfile);
                blockMocks.configLayer.properties.profiles.base.properties = { ...blockMocks.baseProfile.profile };
                blockMocks.configLayer.properties.defaults.base = "base";
                blockMocks.configLayer.properties.autoStore = true;
                vi.spyOn(blockMocks.testProfInfo, "isSecured").mockReturnValue(false);
            });

            it("logs out an explicit base profile without a default base or registered service API", async () => {
                blockMocks.configLayer.properties.defaults = {};
                vi.spyOn(blockMocks.testRegister, "getCommonApi").mockImplementation(() => {
                    throw new Error("No service API is registered for base profiles");
                });
                const logoutSpy = vi.spyOn(Logout, "apimlLogout").mockResolvedValue(undefined);

                await expect(
                    ZoweVsCodeExtension.ssoLogout({
                        serviceProfile: blockMocks.baseProfile,
                        zeRegister: blockMocks.testRegister,
                        zeProfiles: blockMocks.testCache,
                    })
                ).resolves.toBe(true);

                expect(logoutSpy.mock.calls[0][0].ISession).toMatchObject(blockMocks.updProfile);
                expect(blockMocks.configLayer.properties.profiles.base.properties.tokenValue).toBeUndefined();
                expect(blockMocks.configLayer.properties.profiles.base.properties.tokenType).toBeUndefined();
                expect(blockMocks.testCache.loadNamedProfile("base").profile.tokenValue).toBeUndefined();
            });

            it("uses a named nested base profile's token instead of its parent's or the default base token", async () => {
                const selectedProfile: imperative.IProfileLoaded = {
                    ...blockMocks.baseProfile,
                    name: "lpar.apiml",
                    profile: { ...blockMocks.baseProfile.profile, host: "selected", tokenValue: "selectedToken" },
                };
                blockMocks.baseProfile.profile.tokenValue = "defaultToken";
                blockMocks.configLayer.properties.profiles.base.properties.tokenValue = "defaultToken";
                blockMocks.configLayer.properties.profiles.lpar = {
                    properties: { ...blockMocks.baseProfile.profile, host: "parent", tokenValue: "parentToken" },
                    profiles: {
                        apiml: {
                            type: "base",
                            properties: { ...selectedProfile.profile },
                        },
                    },
                };
                blockMocks.testCache.allProfiles.push(selectedProfile);
                const logoutSpy = vi.spyOn(Logout, "apimlLogout").mockResolvedValue(undefined);

                await expect(
                    ZoweVsCodeExtension.ssoLogout({
                        serviceProfile: "lpar.apiml",
                        zeRegister: blockMocks.testRegister,
                        zeProfiles: blockMocks.testCache,
                        preferBaseToken: true,
                    })
                ).resolves.toBe(true);

                expect(logoutSpy.mock.calls[0][0].ISession).toMatchObject({ hostname: "selected", tokenValue: "selectedToken" });
                expect(blockMocks.configLayer.properties.profiles.lpar.profiles.apiml.properties.tokenValue).toBeUndefined();
                expect(blockMocks.configLayer.properties.profiles.lpar.profiles.apiml.properties.tokenType).toBeUndefined();
                expect(blockMocks.configLayer.properties.profiles.lpar.properties.tokenValue).toBe("parentToken");
                expect(blockMocks.configLayer.properties.profiles.base.properties.tokenValue).toBe("defaultToken");
                expect(blockMocks.testCache.loadNamedProfile("lpar.apiml").profile.tokenValue).toBeUndefined();
                expect(blockMocks.testCache.loadNamedProfile("base").profile.tokenValue).toBe("defaultToken");
            });
        });

        it("calls promptCertificate if 'Certificate' was selected in quick pick", async () => {
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
            const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
            const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "getServiceProfileForAuthPurposes");
            vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);
            let sessionCopy;
            const loginSpy = vi.spyOn(Login, "apimlLogin").mockImplementation((session: imperative.Session) => {
                sessionCopy = Object.assign(Object.create(Object.getPrototypeOf(session)), session);
                return Promise.resolve("tokenValue");
            });

            // Assume user provides proper certificate and keyfile
            const promptCertMock = vi.spyOn(ZoweVsCodeExtension.profilesCache as any, "promptCertificate").mockResolvedValue({
                cert: "cert",
                certKey: "certKey",
                action: "login",
            });
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[1]);
            await ZoweVsCodeExtension.ssoLogin({ serviceProfile: "service" });

            expect(sessionCopy.ISession.type).toBe(imperative.SessConstants.AUTH_TYPE_CERT_PEM);
            expect(testSpy).toHaveBeenCalledWith(blockMocks.testCache, "service");
            expect(loginSpy).toHaveBeenCalledWith(sessionCopy);
            expect(promptCertMock).toHaveBeenCalled();
            expect(quickPickMock).toHaveBeenCalled();
            expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(blockMocks.baseProfile, blockMocks.updProfile, false);
            promptCertMock.mockRestore();
        });

        it("returns false if there's an error from promptCertificate", async () => {
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
            vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);

            // case 1: User selects "user/password" for login quick pick
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[1]);

            const promptCertMock = vi
                .spyOn(ZoweVsCodeExtension.profilesCache as any, "promptCertificate")
                .mockRejectedValueOnce(new Error("invalid certificate"));
            await expect(ZoweVsCodeExtension.ssoLogin({ serviceProfile: "service" })).resolves.toBe(false);
            expect(promptCertMock).toHaveBeenCalled();
            expect(quickPickMock).toHaveBeenCalled();
        });

        it("should not login if the user cancels the operation when selecting the authentication method", async () => {
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation(() => undefined as any);
            const didLogin = await ZoweVsCodeExtension.ssoLogin({
                serviceProfile: blockMocks.serviceProfile,
                defaultTokenType: "apimlAuthenticationToken",
                profileNode: blockMocks.testNode,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
            });

            expect(didLogin).toBeFalsy();
            quickPickMock.mockRestore();
        });

        it("should prefer base profile token type even if the user does not provide credentials to login with", async () => {
            const serviceProfileLoaded = { ...blockMocks.serviceProfile, profile: { ...blockMocks.serviceProfile.profile, tokenType: "SERVICE" } };
            const baseProfileLoaded = { ...blockMocks.baseProfile, profile: { ...blockMocks.baseProfile.profile, tokenType: "BASE" } };
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(baseProfileLoaded);

            const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(undefined);
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
            const didLogin = await ZoweVsCodeExtension.ssoLogin({
                serviceProfile: serviceProfileLoaded,
                defaultTokenType: "apimlAuthenticationToken",
                profileNode: blockMocks.testNode,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
                preferBaseToken: true, // force to use base profile to login
            });

            expect((testSpy.mock.calls[0][0] as any).session.type).toEqual(imperative.SessConstants.AUTH_TYPE_NONE);
            expect(didLogin).toBeFalsy();
            quickPickMock.mockRestore();
        });

        it("should update the cache when autoStore is false after a successful login operation", async () => {
            const serviceProfileLoaded = { ...blockMocks.serviceProfile, profile: { ...blockMocks.serviceProfile.profile, tokenType: "SERVICE" } };
            const baseProfileLoaded = { ...blockMocks.baseProfile, profile: { ...blockMocks.baseProfile.profile, tokenType: "BASE" } };
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(baseProfileLoaded);
            blockMocks.configLayer.properties.autoStore = false;

            vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["user", "pass"]);
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
            const didLogin = await ZoweVsCodeExtension.ssoLogin({
                serviceProfile: serviceProfileLoaded,
                defaultTokenType: "apimlAuthenticationToken",
                profileNode: blockMocks.testNode,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
            });

            const expectedProfile = {
                ...serviceProfileLoaded,
                profile: { ...blockMocks.testProfile, tokenType: "SERVICE", tokenValue: "tokenValue" },
            };
            expect(didLogin).toBeTruthy();
            expect(blockMocks.testCache.allProfiles).toEqual([expectedProfile, blockMocks.baseProfile]);
            quickPickMock.mockRestore();
        });

        it("should prefer base profile when it exists and has tokenType defined", async () => {
            const serviceProfileLoaded = { ...blockMocks.serviceProfile, profile: { ...blockMocks.serviceProfile.profile, tokenType: "SERVICE" } };
            const baseProfileLoaded = { ...blockMocks.baseProfile, profile: { ...blockMocks.baseProfile.profile, tokenType: "BASE" } };
            const fetchBaseProfileSpy = vi.spyOn(blockMocks.testCache, "fetchBaseProfile");
            blockMocks.configLayer.properties.profiles.service.properties.tokenType = "SERVICE";
            blockMocks.configLayer.properties.profiles.base.properties.tokenType = "BASE";
            blockMocks.configLayer.properties.defaults.base = "base";

            const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["abc", "def"]);
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
            const didLogin = await ZoweVsCodeExtension.ssoLogin({
                serviceProfile: serviceProfileLoaded,
                defaultTokenType: "apimlAuthenticationToken",
                profileNode: blockMocks.testNode,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
                preferBaseToken: true, // force to use base profile to login
            });

            expect(testSpy).toHaveBeenCalled();
            expect(didLogin).toBe(true);
            await expect(fetchBaseProfileSpy.mock.results[0].value).resolves.toEqual(baseProfileLoaded);
            quickPickMock.mockRestore();
        });

        it("should prefer base profile when it exists, does not have tokenType defined, and service profile is flat", async () => {
            const serviceProfileLoaded = { ...blockMocks.serviceProfile, profile: { ...blockMocks.serviceProfile.profile, tokenType: "SERVICE" } };
            const baseProfileLoaded = { ...blockMocks.baseProfile, profile: { ...blockMocks.baseProfile.profile } };
            const fetchBaseProfileSpy = vi.spyOn(blockMocks.testCache, "fetchBaseProfile");
            blockMocks.configLayer.properties.profiles.service.properties.tokenType = "SERVICE";
            blockMocks.configLayer.properties.profiles.base.properties.tokenType = undefined;
            blockMocks.configLayer.properties.defaults.base = "base";

            const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["abc", "def"]);
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
            const didLogin = await ZoweVsCodeExtension.ssoLogin({
                serviceProfile: serviceProfileLoaded,
                defaultTokenType: "apimlAuthenticationToken",
                profileNode: blockMocks.testNode,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
                preferBaseToken: true, // force to use base profile to login
            });

            expect(testSpy).toHaveBeenCalled();
            expect(didLogin).toBe(true);
            await expect(fetchBaseProfileSpy.mock.results[0].value).resolves.toEqual(baseProfileLoaded);
            quickPickMock.mockRestore();
        });

        it("should prefer parent profile when base profile does not exist and service profile is nested", async () => {
            const serviceProfileLoaded = {
                ...blockMocks.serviceProfile,
                name: "lpar.service",
                profile: { ...blockMocks.serviceProfile.profile, tokenType: "SERVICE" },
            };
            const baseProfileLoaded = { ...blockMocks.baseProfile, name: "lpar", profile: {} };
            const fetchBaseProfileSpy = vi.spyOn(blockMocks.testCache, "fetchBaseProfile");
            blockMocks.configLayer.properties.profiles = {
                lpar: {
                    profiles: {
                        service: {
                            type: "service",
                            properties: [],
                        },
                    },
                    properties: [],
                },
            };

            const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["abc", "def"]);
            const quickPickMock = vi.spyOn(Gui, "showQuickPick").mockImplementation((items) => items[0]);
            await ZoweVsCodeExtension.profilesCache.refresh({
                registeredApiTypes: vi.fn().mockReturnValue(["service"]),
            } as unknown as Types.IApiRegisterClient);
            const didLogin = await ZoweVsCodeExtension.ssoLogin({
                serviceProfile: serviceProfileLoaded,
                defaultTokenType: "apimlAuthenticationToken",
                profileNode: blockMocks.testNode,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
                preferBaseToken: true, // force to use base profile to login
            });

            expect(testSpy).toHaveBeenCalled();
            expect(didLogin).toBe(true);
            await expect(fetchBaseProfileSpy.mock.results[0].value).resolves.toEqual(baseProfileLoaded);
            quickPickMock.mockRestore();
        });

        it("should cancel the operation if the base profile does not exist and service profile is flat", async () => {
            const serviceProfileLoaded = { ...blockMocks.serviceProfile, profile: { ...blockMocks.serviceProfile.profile, tokenType: "SERVICE" } };
            const fetchBaseProfileSpy = vi.spyOn(blockMocks.testCache, "fetchBaseProfile");
            delete blockMocks.configLayer.properties.profiles.base;

            const testSpy = vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass");
            const errorMessageSpy = vi.spyOn(Gui, "errorMessage");
            const didLogin = await ZoweVsCodeExtension.ssoLogin({
                serviceProfile: serviceProfileLoaded,
                defaultTokenType: "apimlAuthenticationToken",
                profileNode: blockMocks.testNode,
                zeRegister: blockMocks.testRegister,
                zeProfiles: blockMocks.testCache,
                preferBaseToken: true, // force to use base profile to login
            });

            expect(testSpy).not.toHaveBeenCalled();
            expect(errorMessageSpy).toHaveBeenCalledWith(expect.stringContaining("No base or parent profile found"));
            expect(didLogin).toBe(false);
            await expect(fetchBaseProfileSpy.mock.results[0].value).resolves.toBeUndefined();
        });

        it("calls promptCertificate without showing a quick pick if allowedLoginMethod=apiml-cert-pem", async () => {
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
            const serviceProfileWithAllowedLogin = {
                name: "service",
                profile: {
                    host: "example",
                    allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_CERT_PEM,
                },
                type: "zosmf",
                message: "",
                failNotFound: true,
            };
            ZoweVsCodeExtension.profilesCache.allProfiles = [
                serviceProfileWithAllowedLogin,
                { ...serviceProfileWithAllowedLogin, name: "base", type: "base" },
            ];

            const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");

            let sessionCopy;
            const loginSpy = vi.spyOn(Login, "apimlLogin").mockImplementation((session: imperative.Session) => {
                sessionCopy = Object.assign(Object.create(Object.getPrototypeOf(session)), session);
                return Promise.resolve("tokenValue");
            });

            // Assume user provides proper certificate and keyfile
            const promptCertMock = vi.spyOn(ZoweVsCodeExtension.profilesCache as any, "promptCertificate").mockResolvedValue({
                cert: "cert",
                certKey: "certKey",
                action: "login",
            });
            const quickPickMock = vi.spyOn(Gui, "showQuickPick");
            await ZoweVsCodeExtension.ssoLogin({ serviceProfile: serviceProfileWithAllowedLogin });

            expect(sessionCopy.ISession.type).toBe(imperative.SessConstants.AUTH_TYPE_CERT_PEM);
            expect(loginSpy).toHaveBeenCalledWith(sessionCopy);
            expect(promptCertMock).toHaveBeenCalled();
            expect(quickPickMock).not.toHaveBeenCalled();
            expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(blockMocks.baseProfile, blockMocks.updProfile, false);
            promptCertMock.mockRestore();
        });

        it("returns false for allowedLoginMethod = apiml-cert-pem if the certificate wizard returns no response", async () => {
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
            const serviceProfileWithAllowedLogin = {
                name: "service",
                profile: {
                    host: "example",
                    allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_CERT_PEM,
                },
                type: "zosmf",
                message: "",
                failNotFound: true,
            };
            ZoweVsCodeExtension.profilesCache.allProfiles = [
                serviceProfileWithAllowedLogin,
                { ...serviceProfileWithAllowedLogin, name: "base", type: "base" },
            ];

            const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");

            const loginSpy = vi.spyOn(Login, "apimlLogin");

            // user cancelled the cert wizard
            const promptCertMock = vi.spyOn(ZoweVsCodeExtension.profilesCache as any, "promptCertificate").mockResolvedValue(undefined);
            const quickPickMock = vi.spyOn(Gui, "showQuickPick");
            const ssoLoginReturn = await ZoweVsCodeExtension.ssoLogin({ serviceProfile: serviceProfileWithAllowedLogin });

            expect(loginSpy).not.toHaveBeenCalled();
            expect(promptCertMock).toHaveBeenCalled();
            expect(quickPickMock).not.toHaveBeenCalled();
            expect(updateBaseProfileFileLoginSpy).not.toHaveBeenCalled();
            expect(ssoLoginReturn).toBe(false);
            promptCertMock.mockRestore();
        });

        it("prompts for username and password without showing a quick pick if allowedLoginMethod=apiml-basic", async () => {
            vi.spyOn(blockMocks.testCache, "fetchBaseProfile").mockResolvedValue(blockMocks.baseProfile);
            const serviceProfileWithAllowedLogin = {
                name: "service",
                profile: {
                    host: "example",
                    allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC,
                },
                type: "zosmf",
                message: "",
                failNotFound: true,
            };
            ZoweVsCodeExtension.profilesCache.allProfiles = [
                serviceProfileWithAllowedLogin,
                { ...serviceProfileWithAllowedLogin, name: "base", type: "base" },
            ];

            const updateBaseProfileFileLoginSpy = vi.spyOn(blockMocks.testCache, "updateBaseProfileFileLogin");
            const promptUserPassSpy = vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass").mockResolvedValue(["abc", "def"]);
            let sessionCopy;
            const loginSpy = vi.spyOn(Login, "apimlLogin").mockImplementation((session: imperative.Session) => {
                sessionCopy = Object.assign(Object.create(Object.getPrototypeOf(session)), session);
                return Promise.resolve("tokenValue");
            });

            // Assume user provides proper certificate and keyfile
            const promptCertMock = vi.spyOn(ZoweVsCodeExtension.profilesCache as any, "promptCertificate");
            const quickPickMock = vi.spyOn(Gui, "showQuickPick");
            await ZoweVsCodeExtension.ssoLogin({ serviceProfile: serviceProfileWithAllowedLogin });

            expect(sessionCopy.ISession.type).toBe(imperative.SessConstants.AUTH_TYPE_TOKEN);
            expect(loginSpy).toHaveBeenCalledWith(sessionCopy);
            expect(promptCertMock).not.toHaveBeenCalled();
            expect(promptUserPassSpy).toHaveBeenCalled();
            expect(quickPickMock).not.toHaveBeenCalled();
            expect(updateBaseProfileFileLoginSpy).toHaveBeenCalledWith(blockMocks.baseProfile, blockMocks.updProfile, false);
            promptCertMock.mockRestore();
        });
    });
    describe("onProfileUpdated", () => {
        it("returns event defined on API register", () => {
            const eventEmitter = new vscode.EventEmitter<imperative.IProfileLoaded>();
            const apiMock = vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                onProfileUpdatedEmitter: eventEmitter,
                onProfileUpdated: eventEmitter.event,
            } as any);
            expect(ZoweVsCodeExtension.onProfileUpdated).toBe(ZoweVsCodeExtension.getZoweExplorerApi().onProfileUpdatedEmitter?.event);
            apiMock.mockRestore();
        });
    });
    describe("onProfileUpdatedEmitter", () => {
        it("returns instance of an EventEmitter", () => {
            const eventEmitter = new vscode.EventEmitter<imperative.IProfileLoaded>();
            const apiMock = vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                onProfileUpdatedEmitter: eventEmitter,
                onProfileUpdated: eventEmitter.event,
            } as any);
            expect(ZoweVsCodeExtension.onProfileUpdatedEmitter).toBeInstanceOf(vscode.EventEmitter);
            apiMock.mockRestore();
        });
    });
    describe("updateCredentials", () => {
        const promptCredsOptions: PromptCredentialsOptions.ComplexOptions = {
            sessionName: "test",
        };
        const onProfileUpdatedEmitter = new vscode.EventEmitter<imperative.IProfileLoaded>();

        it("should not leak the password value in the input box placeholder", async () => {
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValueOnce({
                onProfileUpdated: onProfileUpdatedEmitter.event,
                onProfileUpdatedEmitter,
            } as any);
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: {},
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore: true } }),
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
                updateCachedProfile: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce("fakePassword");
            const profileLoaded: imperative.IProfileLoaded = await ZoweVsCodeExtension.updateCredentials(
                promptCredsOptions,
                undefined as unknown as Types.IApiRegisterClient
            );
            expect(profileLoaded.profile?.password).toBe("fakePassword");
            expect(showInputBoxSpy).toHaveBeenCalledTimes(2);
            // The placeholder should not contain the raw password value
            expect(showInputBoxSpy.mock.calls[1][0].placeHolder).not.toBe("fakePassword");
        });

        it("should update user and password as secure fields", async () => {
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValueOnce({
                onProfileUpdated: onProfileUpdatedEmitter.event,
                onProfileUpdatedEmitter,
            } as any);
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: {},
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore: true } }),
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
                updateCachedProfile: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce("fakePassword");
            const promptToSaveSpy = vi.spyOn(ZoweVsCodeExtension, "shouldSaveInPlainTextPrompt");
            const addCredsToSessionSpy = vi.spyOn(imperative.AuthOrder, "addCredsToSession");

            const profileLoaded: imperative.IProfileLoaded = await ZoweVsCodeExtension.updateCredentials(
                promptCredsOptions,
                undefined as unknown as Types.IApiRegisterClient
            );
            expect(profileLoaded.profile?.user).toBe("fakeUser");
            expect(profileLoaded.profile?.password).toBe("fakePassword");
            expect(showInputBoxSpy).toHaveBeenCalledTimes(2);
            expect(promptToSaveSpy).toHaveBeenCalledTimes(0);
            expect(mockUpdateProperty).toHaveBeenCalledTimes(2);
            expect(addCredsToSessionSpy).toHaveBeenCalledTimes(1);
            expect(addCredsToSessionSpy.mock.calls[0][0]).toEqual(profileLoaded.profile);
            expect(addCredsToSessionSpy.mock.calls[0][1]).toMatchObject({ $0: "zowe", _: [""] });
            expect(addCredsToSessionSpy.mock.calls[0][1]?.password).toBe("fakePassword");
            expect(addCredsToSessionSpy.mock.calls[0][1]?.user).toBe("fakeUser");
        });

        it("should update user and password as secure fields with rePrompt", async () => {
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValueOnce({
                onProfileUpdated: onProfileUpdatedEmitter.event,
                onProfileUpdatedEmitter,
            } as any);
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: { user: "badUser", password: "badPassword" },
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore: true } }),
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
                updateCachedProfile: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce("fakePassword");
            const promptToSaveSpy = vi.spyOn(ZoweVsCodeExtension, "shouldSaveInPlainTextPrompt");
            const addCredsToSessionSpy = vi.spyOn(imperative.AuthOrder, "addCredsToSession");

            const profileLoaded: imperative.IProfileLoaded = await ZoweVsCodeExtension.updateCredentials(
                {
                    ...promptCredsOptions,
                    rePrompt: true,
                },
                undefined as unknown as Types.IApiRegisterClient
            );
            expect(profileLoaded.profile?.user).toBe("fakeUser");
            expect(profileLoaded.profile?.password).toBe("fakePassword");
            expect(showInputBoxSpy).toHaveBeenCalledTimes(2);
            expect(promptToSaveSpy).toHaveBeenCalledTimes(0);
            expect(mockUpdateProperty).toHaveBeenCalledTimes(2);

            expect(addCredsToSessionSpy).toHaveBeenCalledTimes(1);
            expect(addCredsToSessionSpy.mock.calls[0][0]).toEqual(profileLoaded.profile);
            expect(addCredsToSessionSpy.mock.calls[0][1]).toMatchObject({ $0: "zowe", _: [""] });
            expect(addCredsToSessionSpy.mock.calls[0][1]?.password).toBe("fakePassword");
            expect(addCredsToSessionSpy.mock.calls[0][1]?.user).toBe("fakeUser");
        });

        it("should update user and password as plain text if prompt accepted", async () => {
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValueOnce({
                onProfileUpdated: onProfileUpdatedEmitter.event,
                onProfileUpdatedEmitter,
            } as any);
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: {},
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore: true } }),
                    isSecured: vi.fn().mockReturnValue(false),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
                updateCachedProfile: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce("fakePassword");
            vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("yes");
            const promptToSaveSpy = vi.spyOn(ZoweVsCodeExtension, "shouldSaveInPlainTextPrompt");
            const addCredsToSessionSpy = vi.spyOn(imperative.AuthOrder, "addCredsToSession");

            const profileLoaded: imperative.IProfileLoaded = await ZoweVsCodeExtension.updateCredentials(
                promptCredsOptions,
                undefined as unknown as Types.IApiRegisterClient
            );
            expect(profileLoaded.profile?.user).toBe("fakeUser");
            expect(profileLoaded.profile?.password).toBe("fakePassword");
            expect(showInputBoxSpy).toHaveBeenCalledTimes(2);
            expect(promptToSaveSpy).toHaveBeenCalledTimes(1);
            expect(mockUpdateProperty).toHaveBeenCalledTimes(2);
            expect(addCredsToSessionSpy).toHaveBeenCalledTimes(1);
            expect(addCredsToSessionSpy.mock.calls[0][0]).toEqual(profileLoaded.profile);
            expect(addCredsToSessionSpy.mock.calls[0][1]).toMatchObject({ $0: "zowe", _: [""] });
            expect(addCredsToSessionSpy.mock.calls[0][1]?.password).toBe("fakePassword");
            expect(addCredsToSessionSpy.mock.calls[0][1]?.user).toBe("fakeUser");
        });

        it("should not update user and password as plain text if prompt cancelled", async () => {
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValueOnce({
                onProfileUpdated: onProfileUpdatedEmitter.event,
                onProfileUpdatedEmitter,
            } as any);
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: {},
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore: true } }),
                    isSecured: vi.fn().mockReturnValue(false),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
                updateCachedProfile: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce("fakePassword");
            vi.spyOn(Gui, "showMessage").mockResolvedValueOnce(undefined);
            const promptToSaveSpy = vi.spyOn(ZoweVsCodeExtension, "shouldSaveInPlainTextPrompt");
            const profileLoaded: imperative.IProfileLoaded = await ZoweVsCodeExtension.updateCredentials(
                promptCredsOptions,
                undefined as unknown as Types.IApiRegisterClient
            );
            expect(profileLoaded.profile?.user).toBe("fakeUser");
            expect(profileLoaded.profile?.password).toBe("fakePassword");
            expect(showInputBoxSpy).toHaveBeenCalledTimes(2);
            expect(promptToSaveSpy).toHaveBeenCalledTimes(1);
            expect(mockUpdateProperty).toHaveBeenCalledTimes(0);
        });

        it("should do nothing if user input is cancelled", async () => {
            const fakeProfile = { user: "fakeUser", password: "fakePass" };
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: fakeProfile,
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);
            const profileLoaded = await ZoweVsCodeExtension.updateCredentials(
                { ...promptCredsOptions, rePrompt: true },
                undefined as unknown as Types.IApiRegisterClient
            );
            expect(profileLoaded).toBeUndefined();
            expect(showInputBoxSpy).toHaveBeenCalledTimes(1);
            expect(mockUpdateProperty).toHaveBeenCalledTimes(0);
            expect(fakeProfile.user).toBeDefined();
            expect(fakeProfile.password).toBeDefined();
        });

        it("should validate empty username input when rePrompt is true", async () => {
            const fakeProfile = { user: "fakeUser", password: "fakePass" };
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({ profile: fakeProfile }),
                getProfileInfo: vi.fn().mockReturnValue({ isSecured: vi.fn().mockReturnValue(true), updateProperty: vi.fn() }),
                refresh: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);
            await ZoweVsCodeExtension.updateCredentials({ ...promptCredsOptions, rePrompt: true }, undefined as unknown as Types.IApiRegisterClient);
            const validateInput = showInputBoxSpy.mock.calls[0][0].validateInput;
            expect(validateInput).toBeDefined();
            expect(validateInput("")).toBe("User name cannot be empty");
            expect(validateInput("   ")).toBe("User name cannot be empty");
            expect(validateInput("valid")).toBeUndefined();
        });

        it("should call fallback validateInput if provided in userInputBoxOptions", async () => {
            const fakeProfile = { user: "", password: "fakePass" };
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({ profile: fakeProfile }),
                getProfileInfo: vi.fn().mockReturnValue({
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: vi.fn(),
                    getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore: false } }),
                }),
                refresh: vi.fn(),
            });
            const fallbackValidate = vi.fn().mockReturnValue("Fallback error");
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce(undefined);
            await ZoweVsCodeExtension.updateCredentials(
                { ...promptCredsOptions, rePrompt: false, userInputBoxOptions: { validateInput: fallbackValidate } },
                undefined as unknown as Types.IApiRegisterClient
            );
            const validateInput = showInputBoxSpy.mock.calls[0][0].validateInput;
            expect(validateInput).toBeDefined();
            expect(validateInput("valid")).toBe("Fallback error");
            expect(fallbackValidate).toHaveBeenCalledWith("valid");
        });

        it("should do nothing if password input is cancelled", async () => {
            const fakeProfile = { user: "fakeUser", password: "fakePass" };
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: fakeProfile,
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce(undefined);
            const profileLoaded = await ZoweVsCodeExtension.updateCredentials(
                { ...promptCredsOptions, rePrompt: true },
                undefined as unknown as Types.IApiRegisterClient
            );
            expect(profileLoaded).toBeUndefined();
            expect(showInputBoxSpy).toHaveBeenCalledTimes(2);
            expect(mockUpdateProperty).toHaveBeenCalledTimes(0);
            expect(fakeProfile.user).toBeDefined();
            expect(fakeProfile.password).toBeDefined();
        });

        it("should do nothing if profile and sessionName args are not provided", async () => {
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: {},
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
            });
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce(undefined);
            const profileLoaded = await ZoweVsCodeExtension.updateCredentials({}, undefined as unknown as Types.IApiRegisterClient);
            expect(profileLoaded).toBeUndefined();
            expect(showInputBoxSpy).not.toHaveBeenCalled();
            expect(mockUpdateProperty).not.toHaveBeenCalled();
        });

        it("should not call ProfilesCache.getLoadedProfConfig if profile object is provided", async () => {
            const mockUpdateProperty = vi.fn();
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                getLoadedProfConfig: vi.fn().mockReturnValue({
                    profile: {
                        name: "someExampleProfile",
                        profile: {
                            user: "testUser",
                            password: "testPassword",
                        } as imperative.IProfile,
                    } as imperative.IProfileLoaded,
                }),
                getProfileInfo: vi.fn().mockReturnValue({
                    isSecured: vi.fn().mockReturnValue(true),
                    updateProperty: mockUpdateProperty,
                }),
                refresh: vi.fn(),
            });
            const getLoadedProfConfigSpy = vi.spyOn(ProfilesCache.prototype, "getLoadedProfConfig");
            const showInputBoxSpy = vi.spyOn(Gui, "showInputBox").mockResolvedValueOnce("fakeUser").mockResolvedValueOnce(undefined);
            const profileLoaded = await ZoweVsCodeExtension.updateCredentials({}, undefined as unknown as Types.IApiRegisterClient);
            expect(profileLoaded).toBeUndefined();
            expect(getLoadedProfConfigSpy).not.toHaveBeenCalled();
            expect(showInputBoxSpy).not.toHaveBeenCalled();
        });
    });

    describe("Direct connect token authentication methods", () => {
        let blockMocks: ReturnType<typeof createBlockMocks>;
        const expectedSession = new imperative.Session({
            hostname: "dummy",
            password: "Password",
            port: 1234,
            tokenType: "jwtToken",
            type: "token",
            user: "Username",
        });

        function createBlockMocks() {
            const vals = {
                serviceProfile: {
                    failNotFound: false,
                    message: "",
                    name: "service",
                    type: "service",
                    profile: {
                        host: "dummy",
                        port: 1234,
                    },
                },
                promptSpy: vi.spyOn(ZoweVsCodeExtension as any, "promptUserPass"),
                testNode: undefined,
                testRegister: {
                    getCommonApi: () => ({
                        login: vi.fn().mockReturnValue("tokenValue"),
                        logout: vi.fn(),
                        getSession: vi.fn().mockReturnValue(new imperative.Session(JSON.parse(JSON.stringify(expectedSession.ISession)))),
                    }),
                },
            };
            vi.spyOn(ZoweVsCodeExtension as any, "profilesCache", "get").mockReturnValue({
                updateCachedProfile: vi.fn(),
            });
            vals.testNode = {
                getSession: vi.fn().mockReturnValue(new imperative.Session(JSON.parse(JSON.stringify(expectedSession.ISession)))),
            } as any;
            return vals;
        }
        beforeEach(() => {
            blockMocks = createBlockMocks();
        });
        it("directConnectLogin should obtain a JWT and return true using profile to get session", async () => {
            blockMocks.promptSpy.mockResolvedValue(["user", "pass"]);
            expect(await (ZoweVsCodeExtension as any).directConnectLogin(blockMocks.serviceProfile, blockMocks.testRegister)).toEqual(true);
        });
        it("directConnectLogin should obtain a JWT and return true using node to get session", async () => {
            blockMocks.promptSpy.mockResolvedValue(["user", "pass"]);
            expect(
                await (ZoweVsCodeExtension as any).directConnectLogin(blockMocks.serviceProfile, blockMocks.testRegister, blockMocks.testNode)
            ).toEqual(true);
        });
        it("directConnectLogin should not obtain a JWT and return false due to no credentials entered using profile to get session", async () => {
            blockMocks.promptSpy.mockResolvedValue(undefined);
            expect(await (ZoweVsCodeExtension as any).directConnectLogin(blockMocks.serviceProfile, blockMocks.testRegister)).toEqual(false);
        });
        it("directConnectLogout should retire JWT and return true using profile to get session", async () => {
            expect(await (ZoweVsCodeExtension as any).directConnectLogout(blockMocks.serviceProfile, blockMocks.testRegister)).toEqual(true);
        });
        it("directConnectLogout should retire JWT and return true using node to get session", async () => {
            expect(
                await (ZoweVsCodeExtension as any).directConnectLogout(blockMocks.serviceProfile, blockMocks.testRegister, blockMocks.testNode)
            ).toEqual(true);
        });
    });

    describe("openConfigFileWithProfile", () => {
        const configWithSimpleProfile = `{
  "profiles": {
    "base": {
      "type": "base",
      "properties": {}
    }
  }
}`;

        const configWithNestedProfile = `{
  "profiles": {
    "lpar1": {
      "properties": {
        "host": "example.com"
      },
      "profiles": {
        "zosmf": {
          "type": "zosmf",
          "properties": {}
        }
      }
    }
  }
}`;

        const configWithMultipleProfiles = `{
  "profiles": {
    "base": {
      "type": "base",
      "properties": {}
    },
    "zosmf": {
      "type": "zosmf",
      "properties": {
        "host": "example.com"
      }
    }
  }
}`;

        const mockEditor = {
            selection: {} as vscode.Selection,
            revealRange: vi.fn(),
        };

        beforeEach(() => {
            vi.clearAllMocks();
        });

        it("should open config file and highlight a simple top-level profile", async () => {
            const filePath = "/test/zowe.config.json";
            const mockDocument = {
                getText: () => configWithSimpleProfile,
            };
            const revealRangeSpy = vi.fn();
            const editorWithSpy = { selection: {} as vscode.Selection, revealRange: revealRangeSpy };
            vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue(mockDocument as any);
            vi.spyOn(Gui, "showTextDocument").mockResolvedValue(editorWithSpy as any);
            const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.openConfigFileWithProfile(filePath, "base");

            expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith(filePath);
            expect(Gui.showTextDocument).toHaveBeenCalledWith(mockDocument, { preview: false });
            expect(revealRangeSpy).toHaveBeenCalled();
            expect(infoMessageSpy).not.toHaveBeenCalled();
        });

        it("should open config file and highlight a nested profile", async () => {
            const filePath = "/test/zowe.config.json";
            const mockDocument = {
                getText: () => configWithNestedProfile,
            };
            const revealRangeSpy = vi.fn();
            const editorWithSpy = { selection: {} as vscode.Selection, revealRange: revealRangeSpy };
            vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue(mockDocument as any);
            vi.spyOn(Gui, "showTextDocument").mockResolvedValue(editorWithSpy as any);
            const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.openConfigFileWithProfile(filePath, "lpar1.zosmf");

            expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith(filePath);
            const position = new vscode.Position(7, 15);
            expect(editorWithSpy.selection).toEqual(new vscode.Selection(position, position));
            expect(revealRangeSpy).toHaveBeenCalledWith(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
            expect(infoMessageSpy).not.toHaveBeenCalled();
        });

        it("does not treat a sibling as a child of a profile without nested profiles", async () => {
            const document = { getText: () => configWithMultipleProfiles } as vscode.TextDocument;
            vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue(document);
            vi.spyOn(Gui, "showTextDocument").mockResolvedValue(mockEditor as unknown as vscode.TextEditor);
            const info = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.openConfigFileWithProfile("/test/zowe.config.json", "base.zosmf");

            expect(info).toHaveBeenCalledWith('Profile "base.zosmf" not found in the config file.');
            expect(mockEditor.revealRange).not.toHaveBeenCalled();
        });

        it("should open config file and highlight profile when multiple profiles exist", async () => {
            const filePath = "/test/zowe.config.json";
            const mockDocument = {
                getText: () => configWithMultipleProfiles,
            };
            const revealRangeSpy = vi.fn();
            const editorWithSpy = { selection: {} as vscode.Selection, revealRange: revealRangeSpy };
            vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue(mockDocument as any);
            vi.spyOn(Gui, "showTextDocument").mockResolvedValue(editorWithSpy as any);
            const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.openConfigFileWithProfile(filePath, "zosmf");

            expect(revealRangeSpy).toHaveBeenCalled();
            expect(infoMessageSpy).not.toHaveBeenCalled();
        });

        it("should show info message when profile is not found", async () => {
            const filePath = "/test/zowe.config.json";
            const mockDocument = {
                getText: () => configWithSimpleProfile,
            };
            vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue(mockDocument as any);
            vi.spyOn(Gui, "showTextDocument").mockResolvedValue(mockEditor as any);
            const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.openConfigFileWithProfile(filePath, "nonexistent");

            expect(infoMessageSpy).toHaveBeenCalledWith('Profile "nonexistent" not found in the config file.');
            expect(mockEditor.revealRange).not.toHaveBeenCalled();
        });

        it("should show info message when nested profile is not found", async () => {
            const filePath = "/test/zowe.config.json";
            const mockDocument = {
                getText: () => configWithNestedProfile,
            };
            vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue(mockDocument as any);
            vi.spyOn(Gui, "showTextDocument").mockResolvedValue(mockEditor as any);
            const infoMessageSpy = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.openConfigFileWithProfile(filePath, "lpar1.nonexistent");

            expect(infoMessageSpy).toHaveBeenCalledWith('Profile "lpar1.nonexistent" not found in the config file.');
        });

        it.each([new Error("File not found"), "File not found"])("reports the file path when opening fails with %s", async (openError) => {
            const filePath = "/test/missing.config.json";
            vi.spyOn(vscode.workspace, "openTextDocument").mockRejectedValue(openError);
            const errorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);

            await ZoweVsCodeExtension.openConfigFileWithProfile(filePath, "base");

            expect(errorMessageSpy).toHaveBeenCalledWith(`Error opening file: ${filePath}: File not found`);
        });
    });
});
