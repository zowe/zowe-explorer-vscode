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

import * as sharedMock from "../../__mocks__/mockCreators/shared";
import * as dsMock from "../../__mocks__/mockCreators/datasets";
import * as unixMock from "../../__mocks__/mockCreators/uss";
import * as vscode from "vscode";
import { AuthHandler, Gui, imperative } from "@zowe/zowe-explorer-api";
import { Constants } from "../../../src/configuration/Constants";
import { Profiles } from "../../../src/configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../../src/extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";
import { ZoweDatasetNode } from "../../../src/trees/dataset/ZoweDatasetNode";
import { ZoweJobNode } from "../../../src/trees/job/ZoweJobNode";
import { SharedTreeProviders } from "../../../src/trees/shared/SharedTreeProviders";
import { UssFSProvider } from "../../../src/trees/uss/UssFSProvider";
import { ZoweUSSNode } from "../../../src/trees/uss/ZoweUSSNode";
import { ProfileManagement } from "../../../src/management/ProfileManagement";
import { ProfilesUtils } from "../../../src/utils/ProfilesUtils";
import { Definitions } from "../../../src/configuration/Definitions";
import { MockedProperty } from "../../__mocks__/mockUtils";

vi.mock("fs");
vi.mock("../../../src/tools/ZoweLocalStorage");

describe("ProfileManagement unit tests", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });
    function createGlobalMocks(): any {
        const newMocks = {
            mockSession: sharedMock.createISession(),
            mockBasicAuthProfile: sharedMock.createValidIProfile(),
            mockTokenAuthProfile: sharedMock.createTokenAuthIProfile(),
            mockNoAuthProfile: sharedMock.createNoAuthIProfile(),
            opCancelledSpy: vi.spyOn(Gui, "infoMessage"),
            mockDsSessionNode: ZoweDatasetNode,
            mockUnixSessionNode: ZoweUSSNode,
            mockJobSessionNode: ZoweJobNode,
            mockResolveQp: vi.fn(),
            mockUpdateChosen: ProfileManagement.basicAuthUpdateQpItems[ProfileManagement.AuthQpLabels.update],
            mockChangePasswordChosen: ProfileManagement.changePasswordQpItems[ProfileManagement.AuthQpLabels.changePassword],
            mockAddBasicChosen: ProfileManagement.basicAuthAddQpItems[ProfileManagement.AuthQpLabels.add],
            mockLoginChosen: ProfileManagement.tokenAuthLoginQpItem[ProfileManagement.AuthQpLabels.login],
            mockSwitchChosen: ProfileManagement.switchAuthenticationQpItems[ProfileManagement.AuthQpLabels.switch],
            mockLogoutChosen: ProfileManagement.tokenAuthLogoutQpItem[ProfileManagement.AuthQpLabels.logout],
            mockEditProfChosen: ProfileManagement.editProfileQpItems[ProfileManagement.AuthQpLabels.edit],
            mockHideProfChosen: ProfileManagement.hideProfileQpItems[ProfileManagement.AuthQpLabels.hide],
            mockEnableValidationChosen: ProfileManagement.enableProfileValildationQpItem[ProfileManagement.AuthQpLabels.enable],
            mockDisableValidationChosen: ProfileManagement.disableProfileValildationQpItem[ProfileManagement.AuthQpLabels.disable],
            mockUseGlobalValidationChosen: ProfileManagement.useGlobalValidationQpItem[ProfileManagement.AuthQpLabels.resetValidation],
            mockProfileInfo: { getTeamConfig: () => ({ exists: true }) },
            mockProfileInstance: null as any,
            mockTreeProviders: sharedMock.createTreeProviders(),
            debugLogSpy: null as any,
            promptSpy: null as any,
            changePasswordSpy: null as any,
            editSpy: null as any,
            loginSpy: null as any,
            handleSwitchAuthenticationSpy: null as any,
            logoutSpy: null as any,
            logMsg: null as any,
            commandSpy: null as any,
            mockTreeProviderNodes: (): void => {
                newMocks.mockTreeProviders.ds.mSessionNodes.push(newMocks.mockDsSessionNode);
                newMocks.mockTreeProviders.uss.mSessionNodes.push(newMocks.mockUnixSessionNode);
                newMocks.mockTreeProviders.job.mSessionNodes.push(newMocks.mockJobSessionNode);
            },
            FileSystemProvider: {
                createDirectory: vi.fn(),
            },
        };

        vi.spyOn(UssFSProvider.instance, "createDirectory").mockImplementation(newMocks.FileSystemProvider.createDirectory);
        Object.defineProperty(ProfilesUtils, "promptCredentials", { value: vi.fn(), configurable: true });
        newMocks.promptSpy = vi.spyOn(ProfilesUtils, "promptCredentials");
        Object.defineProperty(ZoweLogger, "debug", { value: vi.fn(), configurable: true });
        newMocks.debugLogSpy = vi.spyOn(ZoweLogger, "debug");
        Object.defineProperty(Gui, "resolveQuickPick", { value: newMocks.mockResolveQp, configurable: true });

        vi.spyOn(Gui, "createQuickPick").mockReturnValue({
            show: vi.fn(() => {
                return {};
            }),
            hide: vi.fn(() => {
                return {};
            }),
            onDidAccept: vi.fn(() => {
                return {};
            }),
        } as any);
        newMocks.mockDsSessionNode = dsMock.createDatasetSessionNode(newMocks.mockSession, newMocks.mockBasicAuthProfile) as any;
        newMocks.mockProfileInstance = sharedMock.createInstanceOfProfile(newMocks.mockBasicAuthProfile);
        Object.defineProperty(Profiles, "getInstance", {
            value: vi.fn().mockReturnValue(newMocks.mockProfileInstance),
            configurable: true,
        });
        Object.defineProperty(newMocks.mockProfileInstance, "promptCertificate", { value: vi.fn(), configurable: true });
        Object.defineProperty(newMocks.mockProfileInstance, "editSession", { value: vi.fn(), configurable: true });
        newMocks.editSpy = vi.spyOn(newMocks.mockProfileInstance, "editSession");
        Object.defineProperty(newMocks.mockProfileInstance, "ssoLogin", { value: vi.fn(), configurable: true });
        newMocks.loginSpy = vi.spyOn(newMocks.mockProfileInstance, "ssoLogin");
        Object.defineProperty(newMocks.mockProfileInstance, "handleSwitchAuthentication", { value: vi.fn(), configurable: true });
        newMocks.handleSwitchAuthenticationSpy = vi.spyOn(newMocks.mockProfileInstance, "handleSwitchAuthentication");
        Object.defineProperty(newMocks.mockProfileInstance, "ssoLogout", { value: vi.fn(), configurable: true });
        Object.defineProperty(newMocks.mockProfileInstance, "getAllowedLoginMethod", {
            value: vi.fn().mockReturnValue("prompt"),
            configurable: true,
        });
        newMocks.logoutSpy = vi.spyOn(newMocks.mockProfileInstance, "ssoLogout");
        Object.defineProperty(vscode.commands, "executeCommand", { value: vi.fn(), configurable: true });
        newMocks.commandSpy = vi.spyOn(vscode.commands, "executeCommand");
        vi.spyOn(SharedTreeProviders, "providers", "get").mockReturnValue(newMocks.mockTreeProviders);

        return newMocks;
    }

    describe("unit tests around basic auth selections", () => {
        beforeEach(() => {
            vi.resetModules();
        });

        afterAll(() => {
            vi.restoreAllMocks();
        });

        function createBlockMocks(globalMocks): any {
            globalMocks.logMsg =
                `Building profile management quickpick for profile ${globalMocks.mockBasicAuthProfile.name as string}` +
                ` with managementType=basic, allowedLoginMethod=prompt`;
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);
            globalMocks.mockDsSessionNode.getProfile = vi.fn().mockReturnValue(globalMocks.mockBasicAuthProfile);
            return globalMocks;
        }
        it("profile using basic authentication should see Operation Cancelled when escaping quick pick", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(undefined);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.opCancelledSpy).toHaveBeenCalledWith("Operation cancelled");
        });
        it("profile using basic authentication should see promptCredentials called when Update Credentials chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockUpdateChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.promptSpy).toHaveBeenCalled();
        });
        it("profile using basic authentication should see changePassword called when Change Password chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.changePasswordSpy = new MockedProperty(ProfilesUtils, "changePassword", { value: vi.fn(), configurable: true });
            mocks.changePasswordSpy = vi.spyOn(ProfilesUtils, "changePassword");
            vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
                getCommonApi: () => ({ changePassword: vi.fn() }),
            } as any);
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockChangePasswordChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp.mock.calls[0][0].items).toContain(mocks.mockChangePasswordChosen);
            expect(mocks.changePasswordSpy).toHaveBeenCalled();
        });
        it("profile using basic authentication should not see Change Password when the API does not support it", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
                getCommonApi: () => ({}),
            } as any);
            mocks.mockResolveQp.mockResolvedValueOnce(undefined);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp.mock.calls[0][0].items).not.toContain(mocks.mockChangePasswordChosen);
        });
        it("profile using basic authentication should see handleSwitchAuthentication called when Change the Authentication method chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockSwitchAuthChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
        });
        it("profile using basic authentication should see editSession called when Edit Profile chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockEditProfChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.editSpy).toHaveBeenCalled();
        });
        it("profile using basic authentication should see hide session command called for profile in data set tree view", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            Object.defineProperty(mocks.mockProfileInstance, "getProfileInfo", {
                value: vi.fn().mockResolvedValue(mocks.mockProfileInfo as imperative.ProfileInfo),
                configurable: true,
            });
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockHideProfChosen);
            mocks.mockResolveQp.mockResolvedValueOnce(Profiles["getPromptChangeForAllTreesOptions"]()[1]);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.removeSession", mocks.mockDsSessionNode, null, false);
        });
        it("profile using basic authentication should see use global validation option and reset command when an explicit setting exists", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockProfileInstance.getExplicitValidationSetting.mockReturnValue(false);
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockUseGlobalValidationChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp.mock.calls[0][0].items).toContain(mocks.mockUseGlobalValidationChosen);
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.resetValidation", mocks.mockDsSessionNode);
        });
        it("profile using basic authentication should not see use global validation option when no explicit setting exists", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(undefined);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp.mock.calls[0][0].items).not.toContain(mocks.mockUseGlobalValidationChosen);
        });
    });
    describe("unit tests around unknown auth selections", () => {
        afterAll(() => {
            vi.restoreAllMocks();
        });
        it("should still allow hiding the profile when getting the session fails (e.g., undefined host)", async () => {
            const mocks = createGlobalMocks();
            vi.spyOn(AuthHandler, "getSessFromProfile").mockImplementation(() => {
                throw new Error("Required parameter 'hostname' must be defined");
            });
            const warnSpy = vi.spyOn(ZoweLogger, "warn").mockImplementation(vi.fn());
            mocks.mockDsSessionNode.getProfile = vi.fn().mockReturnValue(mocks.mockBasicAuthProfile);
            mocks.mockResolveQp.mockResolvedValueOnce(ProfileManagement.hideProfileQpItems[ProfileManagement.AuthQpLabels.hide]);
            mocks.mockResolveQp.mockResolvedValueOnce(Profiles["getPromptChangeForAllTreesOptions"]()[1]);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Unable to determine authentication method"));
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.removeSession", mocks.mockDsSessionNode, null, false);
        });
    });
    describe("unit tests around token auth selections", () => {
        beforeEach(() => {
            vi.resetModules();
        });

        afterAll(() => {
            vi.restoreAllMocks();
        });
        function createBlockMocks(globalMocks): any {
            globalMocks.logMsg =
                `Building profile management quickpick for profile ${globalMocks.mockTokenAuthProfile.name as string}` +
                ` with managementType=token, allowedLoginMethod=prompt`;
            globalMocks.mockUnixSessionNode = unixMock.createUSSSessionNode(globalMocks.mockSession, globalMocks.mockBasicAuthProfile) as any;
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "token" } } as any);
            globalMocks.mockDsSessionNode.getProfile = vi.fn().mockReturnValue(globalMocks.mockTokenAuthProfile);
            globalMocks.mockUnixSessionNode.getProfile = vi.fn().mockReturnValue(globalMocks.mockTokenAuthProfile);
            return globalMocks;
        }
        it("profile using token authentication should see Operation Cancelled when escaping quick pick", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(undefined);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.opCancelledSpy).toHaveBeenCalledWith("Operation cancelled");
        });
        it("profile using token authentication should see ssoLogin called when Log in to authentication service chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockLoginChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.loginSpy).toHaveBeenCalled();
        });
        it("profile using token authentication should see ssoLogout called when Log out from authentication service chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockLogoutChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.logoutSpy).toHaveBeenCalled();
        });
        it("profile using token authentication should see correct command called for hiding a unix tree session node", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockHideProfChosen);
            mocks.mockResolveQp.mockResolvedValueOnce(Profiles["getPromptChangeForAllTreesOptions"]()[1]);
            await ProfileManagement.manageProfile(mocks.mockUnixSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.removeSession", mocks.mockUnixSessionNode, null, false);
        });
        it("profile using token authentication should see correct command called for enabling validation a unix tree session node", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockEnableValidationChosen);
            mocks.mockResolveQp.mockResolvedValueOnce(Profiles["getPromptChangeForAllTreesOptions"]()[1]);
            await ProfileManagement.manageProfile(mocks.mockTreeProviders.uss.mSessionNodes[0]);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg.replace("sestest", "zosmf"));
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.enableValidation", mocks.mockTreeProviders.uss.mSessionNodes[0]);
        });
        it("profile using token authentication should see correct command called for disabling validation a unix tree session node", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockDisableValidationChosen);
            mocks.mockResolveQp.mockResolvedValueOnce(Profiles["getPromptChangeForAllTreesOptions"]()[1]);
            await ProfileManagement.manageProfile(mocks.mockUnixSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.disableValidation", mocks.mockUnixSessionNode);
        });
        it("profile using token authentication should see handleSwitchAuthentication called when Change the Authentication method chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "token" } } as any);
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockSwitchAuthChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
        });
    });
    describe("unit tests around no auth declared selections", () => {
        function createBlockMocks(globalMocks): any {
            globalMocks.logMsg =
                `Building profile management quickpick for profile ${globalMocks.mockNoAuthProfile.name as string} ` +
                `with managementType=none, allowedLoginMethod=prompt`;
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "none" } } as any);
            globalMocks.mockDsSessionNode.getProfile = vi.fn().mockReturnValue(globalMocks.mockNoAuthProfile);
            return globalMocks;
        }
        it("profile with no authentication method should see Operation Cancelled when escaping quick pick", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(undefined);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.opCancelledSpy).toHaveBeenCalledWith("Operation cancelled");
        });
        it("profile with no authentication method should see promptCredentials called when Add Basic Credentials chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockAddBasicChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.promptSpy).toHaveBeenCalled();
        });
        it("profile with no authentication method should see ssoLogin called when Log in to authentication service chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockLoginChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.loginSpy).toHaveBeenCalled();
        });
        it("profile with no authentication method should see editSession called when Edit Profile chosen", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockEditProfChosen);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg);
            expect(mocks.editSpy).toHaveBeenCalled();
        });
        it("profile using token authentication should see correct command called for enabling validation a data set tree session node", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockEnableValidationChosen);
            mocks.mockResolveQp.mockResolvedValueOnce(Profiles["getPromptChangeForAllTreesOptions"]()[0]);

            await ProfileManagement.manageProfile(mocks.mockTreeProviders.ds.mSessionNodes[1]);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg.replace("sestest", "zosmf2"));
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.enableValidation", mocks.mockTreeProviders.ds.mSessionNodes[1]);
        });
        it("profile using token authentication should see correct command called for disabling validation a data set tree session node", async () => {
            const mocks = createBlockMocks(createGlobalMocks());
            mocks.mockResolveQp.mockResolvedValueOnce(mocks.mockDisableValidationChosen);
            mocks.mockResolveQp.mockResolvedValueOnce(Profiles["getPromptChangeForAllTreesOptions"]()[0]);
            await ProfileManagement.manageProfile(mocks.mockTreeProviders.ds.mSessionNodes[0]);
            expect(mocks.debugLogSpy).toHaveBeenCalledWith(mocks.logMsg.replace("sestest", "zosmf"));
            expect(mocks.commandSpy).toHaveBeenLastCalledWith("zowe.disableValidation", mocks.mockTreeProviders.ds.mSessionNodes[0]);
        });
    });

    describe("handleHideProfiles unit tests", () => {
        it("should display 'operation cancelled' if no option is selected for hiding a profile", async () => {
            const mocks = createGlobalMocks();
            const infoMessageSpy = vi.spyOn(Gui, "infoMessage");
            vi.spyOn(Profiles as any, "promptChangeForAllTrees").mockReturnValue(undefined);
            await expect(ProfileManagement["handleHideProfiles"](mocks.mockDsSessionNode)).resolves.toEqual(undefined);
            expect(infoMessageSpy).toHaveBeenCalledTimes(1);
        });
        it("should hide the job session", async () => {
            const mocks = createGlobalMocks();
            const commandSpy = vi.spyOn(vscode.commands, "executeCommand");
            vi.spyOn(Profiles as any, "promptChangeForAllTrees").mockReturnValue(Profiles["getPromptChangeForAllTreesOptions"]()[1]);
            mocks.mockJobSessionNode.contextValue = Constants.JOBS_SESSION_CONTEXT;
            mocks.mockJobSessionNode.getLabel = vi.fn(() => "test");
            await expect(ProfileManagement["handleHideProfiles"](mocks.mockJobSessionNode)).resolves.toEqual(undefined);
            expect(commandSpy).toHaveBeenCalledWith("zowe.removeSession", mocks.mockJobSessionNode, null, false);
        });
    });

    describe("getRegisteredProfileNameList unit tests", () => {
        function createBlockMocks(globalMocks): any {
            const theMocks = {
                registry: {
                    registeredMvsApiTypes: vi.fn(),
                    registeredUssApiTypes: vi.fn(),
                    registeredJesApiTypes: vi.fn(),
                },
            };
            globalMocks.mockProfileInstance.allProfiles = [{ name: "sestest" }];
            vi.spyOn(globalMocks.mockProfileInstance, "loadNamedProfile").mockReturnValue(sharedMock.createValidIProfile());
            Object.defineProperty(ZoweExplorerApiRegister, "getInstance", {
                value: vi.fn().mockReturnValue(theMocks.registry),
                configurable: true,
            });
            return theMocks;
        }
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
        });
        it("should return zosmf profile registered with the MVS tree", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredMvsApiTypes = vi.fn().mockReturnValueOnce("zosmf");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.MVS)).toEqual(["sestest"]);
        });
        it("should return zosmf profile registered with the USS tree", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredUssApiTypes = vi.fn().mockReturnValueOnce("zosmf");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.USS)).toEqual(["sestest"]);
        });
        it("should return zosmf profile registered with the JES tree", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredJesApiTypes = vi.fn().mockReturnValueOnce("zosmf");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual(["sestest"]);
        });
        it("should return empty array with no profiles in allProfiles", () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            globalMocks.mockProfileInstance.allProfiles = [];
            const regSpy = vi.spyOn(blockMocks.registry, "registeredJesApiTypes");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
            expect(regSpy).not.toHaveBeenCalled();
        });
        it("should return empty array when profile in allProfiles doesn't load", () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            vi.spyOn(globalMocks.mockProfileInstance, "loadNamedProfile").mockReturnValue(undefined);
            const regSpy = vi.spyOn(blockMocks.registry, "registeredJesApiTypes");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
            expect(regSpy).not.toHaveBeenCalled();
        });
        it("should return empty array when profile type isn't registered", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredJesApiTypes = vi.fn().mockReturnValueOnce("zftp");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
        });
        it("should return empty array when unknown tree is forcefully passed", () => {
            createBlockMocks(createGlobalMocks());
            expect(ProfileManagement.getRegisteredProfileNameList("fake" as any)).toEqual([]);
        });
        it("should catch error and log a warning then return empty array", () => {
            const globalMocks = createGlobalMocks();
            createBlockMocks(globalMocks);
            const thrownError = new Error("fake error");
            const warnSpy = vi.spyOn(ZoweLogger, "warn");
            Object.defineProperty(Profiles, "getInstance", {
                value: vi.fn().mockImplementationOnce(() => {
                    throw thrownError;
                }),
                configurable: true,
            });
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
            expect(warnSpy).toHaveBeenCalledWith(thrownError);
        });
    });

    describe("getRegisteredProfileNameList unit tests", () => {
        function createBlockMocks(globalMocks): any {
            const theMocks = {
                registry: {
                    registeredMvsApiTypes: vi.fn(),
                    registeredUssApiTypes: vi.fn(),
                    registeredJesApiTypes: vi.fn(),
                },
            };
            globalMocks.mockProfileInstance.allProfiles = [{ name: "sestest" }];
            vi.spyOn(globalMocks.mockProfileInstance, "loadNamedProfile").mockReturnValue(sharedMock.createValidIProfile());
            Object.defineProperty(ZoweExplorerApiRegister, "getInstance", {
                value: vi.fn().mockReturnValue(theMocks.registry),
                configurable: true,
            });
            return theMocks;
        }
        afterEach(() => {
            vi.clearAllMocks();
            vi.resetAllMocks();
        });
        it("should return zosmf profile registered with the MVS tree", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredMvsApiTypes = vi.fn().mockReturnValueOnce("zosmf");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.MVS)).toEqual(["sestest"]);
        });
        it("should return zosmf profile registered with the USS tree", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredUssApiTypes = vi.fn().mockReturnValueOnce("zosmf");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.USS)).toEqual(["sestest"]);
        });
        it("should return zosmf profile registered with the JES tree", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredJesApiTypes = vi.fn().mockReturnValueOnce("zosmf");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual(["sestest"]);
        });
        it("should return empty array with no profiles in allProfiles", () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            globalMocks.mockProfileInstance.allProfiles = [];
            const regSpy = vi.spyOn(blockMocks.registry, "registeredJesApiTypes");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
            expect(regSpy).not.toHaveBeenCalled();
        });
        it("should return empty array when profile in allProfiles doesn't load", () => {
            const globalMocks = createGlobalMocks();
            const blockMocks = createBlockMocks(globalMocks);
            vi.spyOn(globalMocks.mockProfileInstance, "loadNamedProfile").mockReturnValue(undefined);
            const regSpy = vi.spyOn(blockMocks.registry, "registeredJesApiTypes");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
            expect(regSpy).not.toHaveBeenCalled();
        });
        it("should return empty array when profile type isn't registered", () => {
            const blockMocks = createBlockMocks(createGlobalMocks());
            blockMocks.registry.registeredJesApiTypes = vi.fn().mockReturnValueOnce("zftp");
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
        });
        it("should return empty array when unknown tree is forcefully passed", () => {
            createBlockMocks(createGlobalMocks());
            expect(ProfileManagement.getRegisteredProfileNameList("fake" as any)).toEqual([]);
        });
        it("should catch error and log a warning then return empty array", () => {
            const globalMocks = createGlobalMocks();
            createBlockMocks(globalMocks);
            const thrownError = new Error("fake error");
            const warnSpy = vi.spyOn(ZoweLogger, "warn");
            Object.defineProperty(Profiles, "getInstance", {
                value: vi.fn().mockImplementationOnce(() => {
                    throw thrownError;
                }),
                configurable: true,
            });
            expect(ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES)).toEqual([]);
            expect(warnSpy).toHaveBeenCalledWith(thrownError);
        });
    });

    describe("allowedLoginMethod in setupProfileManagementQp", () => {
        let mocks;
        beforeEach(() => {
            mocks = createGlobalMocks();
            vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({ ISession: { type: "basic" } } as any);

            mocks.mockProfileInstance.allProfiles = [{ name: "sestest" }];
            vi.spyOn(mocks.mockProfileInstance, "loadNamedProfile").mockReturnValue(sharedMock.createValidIProfile());
            vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
                registeredMvsApiTypes: vi.fn(),
                registeredUssApiTypes: vi.fn(),
                registeredJesApiTypes: vi.fn(),
                getCommonApi: vi.fn().mockReturnValue({
                    getTokenTypeName: () => {
                        throw new Error("test error.");
                    },
                    login: () => "ajshdlfkjshdalfjhas",
                    supportsCertAuth: vi.fn().mockReturnValue(true),
                }),
            } as any);
        });
        it("should show the update certificate option when allowed login method is direct-cert-pem and call promptCertificate", async () => {
            mocks.mockProfileInstance.getAllowedLoginMethod.mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM);
            // mock the user selecting the update certificate option
            mocks.mockResolveQp.mockResolvedValue(ProfileManagement.certUpdateQpItems[ProfileManagement.AuthQpLabels.updateCert]);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.arrayContaining([ProfileManagement.certUpdateQpItems[ProfileManagement.AuthQpLabels.updateCert]]),
                })
            );
            // "switch auth" should not be shown if there is any explicit allowedLoginMethod
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.not.arrayContaining([ProfileManagement.switchAuthenticationQpItems[ProfileManagement.AuthQpLabels.switch]]),
                })
            );
            expect(mocks.mockProfileInstance.promptCertificate).toHaveBeenCalled();
        });
        it("should show the log in to authentication service option when allowed login method is apiml-cert-pem", async () => {
            mocks.mockProfileInstance.getAllowedLoginMethod.mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_CERT_PEM);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.arrayContaining([ProfileManagement.tokenAuthLoginQpItem[ProfileManagement.AuthQpLabels.login]]),
                })
            );
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.not.arrayContaining([ProfileManagement.switchAuthenticationQpItems[ProfileManagement.AuthQpLabels.switch]]),
                })
            );
        });
        it("should show the log in to authentication service option when allowed login method is apiml-basic", async () => {
            mocks.mockProfileInstance.getAllowedLoginMethod.mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.arrayContaining([ProfileManagement.tokenAuthLoginQpItem[ProfileManagement.AuthQpLabels.login]]),
                })
            );
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.not.arrayContaining([ProfileManagement.switchAuthenticationQpItems[ProfileManagement.AuthQpLabels.switch]]),
                })
            );
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.not.arrayContaining([ProfileManagement.switchAuthenticationQpItems[ProfileManagement.AuthQpLabels.switch]]),
                })
            );
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.not.arrayContaining([ProfileManagement.basicAuthAddQpItems[ProfileManagement.AuthQpLabels.add]]),
                })
            );
        });
        it("should show the update credentials option when allowed login method is direct-basic", async () => {
            mocks.mockProfileInstance.getAllowedLoginMethod.mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_BASIC);
            await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.arrayContaining([ProfileManagement.basicAuthUpdateQpItems[ProfileManagement.AuthQpLabels.update]]),
                })
            );
            expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                expect.objectContaining({
                    items: expect.not.arrayContaining([ProfileManagement.switchAuthenticationQpItems[ProfileManagement.AuthQpLabels.switch]]),
                })
            );
        });

        it(
            "should  fall back to the default basic auth case if allowed login method is direct-cert-pem," +
                " but the extender API throws an error when checking for cert auth support",
            async () => {
                (ZoweExplorerApiRegister.getInstance().getCommonApi({} as any).supportsCertAuth as any).mockImplementation(() => {
                    throw new Error("Eek!");
                });
                mocks.mockProfileInstance.getAllowedLoginMethod.mockReturnValue(imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM);
                await ProfileManagement.manageProfile(mocks.mockDsSessionNode);
                expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                    expect.objectContaining({
                        items: expect.arrayContaining([ProfileManagement.basicAuthUpdateQpItems[ProfileManagement.AuthQpLabels.update]]),
                    })
                );
                expect(mocks.mockResolveQp).toHaveBeenCalledWith(
                    expect.objectContaining({
                        items: expect.not.arrayContaining([ProfileManagement.switchAuthenticationQpItems[ProfileManagement.AuthQpLabels.switch]]),
                    })
                );
            }
        );
    });
});
