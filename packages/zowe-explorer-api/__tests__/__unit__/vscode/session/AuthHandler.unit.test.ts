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

import { Mutex } from "async-mutex";
import { AuthHandler, AuthCancelledError, Gui, ZoweVsCodeExtension, ProfilesCache, imperative } from "../../../../src";
import { FileManagement } from "../../../../src/utils/FileManagement";
import { ImperativeError, IProfileLoaded, Session, SessConstants, RestConstants } from "@zowe/imperative";
import { AuthPromptParams } from "../../../../src/vscode/session/AuthHandler";
import * as vscode from "vscode";

const TEST_PROFILE_NAME = "lpar.zosmf";

describe("AuthHandler", () => {
    beforeEach(() => {
        vi.spyOn(ProfilesCache.prototype, "loadNamedProfile").mockImplementation((name, type, _optional) => {
            return {
                message: "",
                type: type || "",
                failNotFound: false,
                profile: {
                    name,
                    allowedLoginMethod: undefined,
                },
            };
        });
        vi.clearAllMocks();
    });
    describe("disableLocksForType", () => {
        it("removes the profile type from the list of profile types w/ locks enabled", () => {
            AuthHandler.disableLocksForType("zosmf");
            expect((AuthHandler as any).enabledProfileTypes.has("zosmf")).toBe(false);
        });
    });

    describe("enableLocksForType", () => {
        it("adds the profile type to the list of profile types w/ locks enabled", () => {
            AuthHandler.enableLocksForType("sample-type");
            expect((AuthHandler as any).enabledProfileTypes.has("sample-type")).toBe(true);

            // cleanup for other tests
            (AuthHandler as any).enabledProfileTypes.delete("sample-type");
        });
    });

    describe("wasAuthCancelled", () => {
        beforeEach(() => {
            // Since wasAuthCancelled relies on internal state, we clear it.
            (AuthHandler as any).authCancelledProfiles.clear();
            (AuthHandler as any).authFlows.clear();
        });

        it("should return true when auth has been cancelled for a profile name", () => {
            AuthHandler.setAuthCancelled(TEST_PROFILE_NAME, true);
            expect(AuthHandler.wasAuthCancelled(TEST_PROFILE_NAME)).toBe(true);
        });

        it("should return true when auth has been cancelled for a profile object", () => {
            const profile = { name: TEST_PROFILE_NAME, type: "zosmf" } as IProfileLoaded;
            AuthHandler.setAuthCancelled(profile, true);
            expect(AuthHandler.wasAuthCancelled(profile)).toBe(true);
        });

        it("should return false when auth has not been cancelled", () => {
            expect(AuthHandler.wasAuthCancelled(TEST_PROFILE_NAME)).toBe(false);
        });

        it("should return false when auth was cancelled and then un-cancelled", () => {
            AuthHandler.setAuthCancelled(TEST_PROFILE_NAME, true);
            AuthHandler.setAuthCancelled(TEST_PROFILE_NAME, false);
            expect(AuthHandler.wasAuthCancelled(TEST_PROFILE_NAME)).toBe(false);
        });
    });

    describe("waitForUnlock", () => {
        it("calls Mutex.waitForUnlock if the profile lock is present", async () => {
            // Used so that `setTimeout` can be invoked from 30sec timeout promise
            vi.useFakeTimers();
            const mutex = new Mutex();
            const isLockedMock = vi.spyOn(mutex, "isLocked").mockReturnValueOnce(true);
            const waitForUnlockMock = vi.spyOn(mutex, "waitForUnlock").mockResolvedValueOnce(undefined);
            (AuthHandler as any).profileLocks.set(TEST_PROFILE_NAME, mutex);
            await AuthHandler.waitForUnlock(TEST_PROFILE_NAME);
            expect(isLockedMock).toHaveBeenCalled();
            expect(waitForUnlockMock).toHaveBeenCalled();
            (AuthHandler as any).profileLocks.clear();
        });
        it("does nothing if the profile lock is not in the profileLocks map", async () => {
            const waitForUnlockMock = vi.spyOn(Mutex.prototype, "waitForUnlock");
            await AuthHandler.waitForUnlock(TEST_PROFILE_NAME);
            expect(waitForUnlockMock).not.toHaveBeenCalled();
        });
    });

    describe("waitForAuthFlow", () => {
        beforeEach(() => {
            (AuthHandler as any).authCancelledProfiles.clear();
            (AuthHandler as any).authFlows.clear();
            (AuthHandler as any).profileLocks.clear();
        });

        afterEach(() => {
            // Shared/hoisted mock history is not cleared :'(
            vi.restoreAllMocks();
        });

        it("returns immediately if the profile is not locked and there is no active auth flow", async () => {
            const waitForUnlockSpy = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);

            await expect(AuthHandler.waitForAuthFlow(TEST_PROFILE_NAME)).resolves.toBeUndefined();

            expect(waitForUnlockSpy).toHaveBeenCalledTimes(1);
            expect(waitForUnlockSpy).toHaveBeenCalledWith(TEST_PROFILE_NAME);
        });

        it("throws AuthCancelledError if authentication was cancelled while waiting", async () => {
            vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);
            AuthHandler.setAuthCancelled(TEST_PROFILE_NAME, true);

            await expect(AuthHandler.waitForAuthFlow(TEST_PROFILE_NAME)).rejects.toMatchObject({
                profileName: TEST_PROFILE_NAME,
                message: "Authentication was cancelled by the user",
            });
        });

        it("awaits the active auth flow before returning", async () => {
            const waitForUnlockSpy = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);
            let resolveFlow: (value: boolean) => void;
            const flow = new Promise<boolean>((resolve) => {
                resolveFlow = resolve;
            });
            (AuthHandler as any).authFlows.set(TEST_PROFILE_NAME, flow);

            const waitPromise = AuthHandler.waitForAuthFlow(TEST_PROFILE_NAME);

            // Give the pending flow a chance to be awaited before resolving it.
            await Promise.resolve();
            await Promise.resolve();
            expect(waitForUnlockSpy).toHaveBeenCalledTimes(1);

            // Simulate getOrCreateAuthFlow's cleanup once the flow settles.
            (AuthHandler as any).authFlows.delete(TEST_PROFILE_NAME);
            resolveFlow(true);

            await expect(waitPromise).resolves.toBeUndefined();
            expect(waitForUnlockSpy).toHaveBeenCalledTimes(2);
        });

        it("keeps waiting on unlock while the profile remains locked with no active flow", async () => {
            const waitForUnlockSpy = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);
            const isProfileLockedSpy = vi
                .spyOn(AuthHandler, "isProfileLocked")
                .mockReturnValueOnce(true)
                .mockReturnValueOnce(true)
                .mockReturnValueOnce(false);

            await expect(AuthHandler.waitForAuthFlow(TEST_PROFILE_NAME)).resolves.toBeUndefined();

            expect(waitForUnlockSpy).toHaveBeenCalledTimes(3);
            expect(isProfileLockedSpy).toHaveBeenCalledTimes(3);
        });

        it("stops after maxIterations attempts without throwing if the profile is still locked", async () => {
            const waitForUnlockSpy = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);
            const isProfileLockedSpy = vi.spyOn(AuthHandler, "isProfileLocked").mockReturnValueOnce(true).mockReturnValueOnce(true);

            await expect(AuthHandler.waitForAuthFlow(TEST_PROFILE_NAME, 2)).resolves.toBeUndefined();

            expect(waitForUnlockSpy).toHaveBeenCalledTimes(2);
            expect(isProfileLockedSpy).toHaveBeenCalledTimes(2);
        });
    });

    describe("unlockAllProfiles", () => {
        it("unlocks all profiles in the AuthHandler.profileLocks map", () => {
            const mutexAuthPrompt = new Mutex();
            const mutexProfile = new Mutex();
            const releaseAuthPromptMutex = vi.spyOn(mutexAuthPrompt, "release");
            const releaseProfileMutex = vi.spyOn(mutexProfile, "release");
            (AuthHandler as any).authPromptLocks.set(TEST_PROFILE_NAME, mutexAuthPrompt);
            (AuthHandler as any).profileLocks.set(TEST_PROFILE_NAME, mutexProfile);

            AuthHandler.unlockAllProfiles();
            expect(releaseAuthPromptMutex).toHaveBeenCalledTimes(1);
            expect(releaseProfileMutex).toHaveBeenCalledTimes(1);
            (AuthHandler as any).authPromptLocks.clear();
            (AuthHandler as any).profileLocks.clear();
        });
    });

    describe("isProfileLocked", () => {
        it("returns true if the profile is locked", async () => {
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            expect(AuthHandler.isProfileLocked(TEST_PROFILE_NAME)).toBe(true);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
        });

        it("returns false if the profile is not locked", () => {
            expect(AuthHandler.isProfileLocked(TEST_PROFILE_NAME)).toBe(false);
        });

        it("returns false if no mutex is present for the given profile", () => {
            expect(AuthHandler.isProfileLocked("unused_lpar.zosmf")).toBe(false);
        });
    });

    describe("lockProfile", () => {
        it("does not acquire a Mutex if the profile type doesn't have locks enabled", async () => {
            const acquireMutex = vi.spyOn(Mutex.prototype, "acquire");
            await AuthHandler.lockProfile({
                profile: {},
                type: "sample-type",
                message: "",
                failNotFound: false,
            });
            expect(acquireMutex).not.toHaveBeenCalled();
        });

        it("assigns and acquires a Mutex to the profile in the profile map", async () => {
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            expect((AuthHandler as any).profileLocks.has(TEST_PROFILE_NAME)).toBe(true);
            expect((AuthHandler as any).profileLocks.get(TEST_PROFILE_NAME)).toBeInstanceOf(Mutex);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
        });

        it("handle promptForAuthentication call if error and options are given", async () => {
            const promptForAuthenticationMock = vi.spyOn(AuthHandler, "promptForAuthentication").mockResolvedValueOnce(true);
            const imperativeError = new ImperativeError({ msg: "Example auth error" });
            const authOpts: AuthPromptParams = {
                authMethods: {
                    promptCredentials: vi.fn(),
                    ssoLogin: vi.fn(),
                },
                imperativeError,
            };
            const result = await AuthHandler.lockProfile(TEST_PROFILE_NAME, authOpts);
            expect(result).toBe(false);
            expect(promptForAuthenticationMock).toHaveBeenCalledTimes(1);
            expect(promptForAuthenticationMock).toHaveBeenCalledWith(TEST_PROFILE_NAME, authOpts);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
        });

        it("reuses the same Mutex for the profile if it already exists", async () => {
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            expect((AuthHandler as any).profileLocks.has(TEST_PROFILE_NAME)).toBe(true);
            // cache initial mutex for comparison
            const mutex = (AuthHandler as any).profileLocks.get(TEST_PROFILE_NAME);
            expect(mutex).toBeInstanceOf(Mutex);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);

            // same mutex is still present in map since lock/unlock sequence was used
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            expect(mutex).toBe((AuthHandler as any).profileLocks.get(TEST_PROFILE_NAME));
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
        });
    });

    describe("promptForAuthentication", () => {
        it("handles a token-based authentication error - login successful, profile is string", async () => {
            const tokenNotValidMsg = "Token is not valid or expired.";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn().mockResolvedValue(true);
            const promptCredentials = vi.fn();
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockResolvedValueOnce("Log in to Authentication Service");
            const unlockProfileSpy = vi.spyOn(AuthHandler, "unlockProfile");
            await expect(
                AuthHandler.promptForAuthentication("lpar.zosmf", { authMethods: { promptCredentials, ssoLogin }, imperativeError })
            ).resolves.toBe(true);
            expect(promptCredentials).not.toHaveBeenCalled();
            expect(ssoLogin).toHaveBeenCalledTimes(1);
            expect(ssoLogin).toHaveBeenCalledWith(undefined, "lpar.zosmf");
            expect(unlockProfileSpy).toHaveBeenCalledTimes(1);
            expect(unlockProfileSpy).toHaveBeenCalledWith("lpar.zosmf", true);
            expect(showMessageMock).toHaveBeenCalledTimes(1);
        });

        it("handles a standard authentication error - credentials provided, profile is string", async () => {
            const tokenNotValidMsg = "Invalid credentials";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn().mockResolvedValue(true);
            const promptCredentials = vi.fn().mockResolvedValue(["us3r", "p4ssw0rd"]);
            const errorMessageMock = vi.spyOn(Gui, "errorMessage").mockResolvedValueOnce("Update Credentials");
            const unlockProfileSpy = vi.spyOn(AuthHandler, "unlockProfile").mockClear();
            await expect(
                AuthHandler.promptForAuthentication("lpar.zosmf", { authMethods: { promptCredentials, ssoLogin }, imperativeError })
            ).resolves.toBe(true);
            expect(unlockProfileSpy).toHaveBeenCalledTimes(1);
            expect(unlockProfileSpy).toHaveBeenCalledWith("lpar.zosmf", true);
            expect(ssoLogin).not.toHaveBeenCalled();
            expect(errorMessageMock).toHaveBeenCalledTimes(1);
            expect(promptCredentials).toHaveBeenCalledTimes(1);
            expect(promptCredentials).toHaveBeenCalledWith("lpar.zosmf", true);
        });

        it("throws AuthCancelledError when user cancels SSO login", async () => {
            const tokenNotValidMsg = "Token is not valid or expired.";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn().mockResolvedValue(true);
            const promptCredentials = vi.fn();
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockClear().mockResolvedValueOnce(undefined); // User cancels

            await expect(
                AuthHandler.promptForAuthentication("lpar.zosmf", {
                    authMethods: { promptCredentials, ssoLogin },
                    imperativeError,
                    throwErrorOnCancel: true,
                })
            ).rejects.toThrow(AuthCancelledError);

            expect(promptCredentials).not.toHaveBeenCalled();
            expect(ssoLogin).not.toHaveBeenCalled();
            expect(showMessageMock).toHaveBeenCalledTimes(1);
        });

        it("throws AuthCancelledError when user cancels credential prompt", async () => {
            const tokenNotValidMsg = "Invalid credentials";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn();
            const promptCredentials = vi.fn();
            const errorMessageMock = vi.spyOn(Gui, "errorMessage").mockClear().mockResolvedValueOnce(undefined); // User cancels

            await expect(
                AuthHandler.promptForAuthentication("lpar.zosmf", {
                    authMethods: { promptCredentials, ssoLogin },
                    imperativeError,
                    throwErrorOnCancel: true,
                })
            ).rejects.toThrow(AuthCancelledError);

            expect(ssoLogin).not.toHaveBeenCalled();
            expect(errorMessageMock).toHaveBeenCalledTimes(1);
            expect(promptCredentials).not.toHaveBeenCalled();
        });

        it("throws AuthCancelledError when credential input is cancelled", async () => {
            const tokenNotValidMsg = "Invalid credentials";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn();
            const promptCredentials = vi.fn().mockResolvedValue(undefined); // User cancels credential input
            const errorMessageMock = vi.spyOn(Gui, "errorMessage").mockClear().mockResolvedValueOnce("Update Credentials");

            await expect(
                AuthHandler.promptForAuthentication("lpar.zosmf", {
                    authMethods: { promptCredentials, ssoLogin },
                    imperativeError,
                    throwErrorOnCancel: true,
                })
            ).rejects.toThrow(AuthCancelledError);

            expect(ssoLogin).not.toHaveBeenCalled();
            expect(errorMessageMock).toHaveBeenCalledTimes(1);
            expect(promptCredentials).toHaveBeenCalledTimes(1);
        });

        it("returns false when user cancels SSO login and throwErrorOnCancel is false", async () => {
            const tokenNotValidMsg = "Token is not valid or expired.";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn().mockResolvedValue(true);
            const promptCredentials = vi.fn();
            const showMessageMock = vi.spyOn(Gui, "showMessage").mockClear().mockResolvedValueOnce(undefined); // User cancels

            const result = await AuthHandler.promptForAuthentication("lpar.zosmf", {
                authMethods: { promptCredentials, ssoLogin },
                imperativeError,
            });

            expect(result).toBe(false);
            expect(promptCredentials).not.toHaveBeenCalled();
            expect(ssoLogin).not.toHaveBeenCalled();
            expect(showMessageMock).toHaveBeenCalledTimes(1);
        });

        it("returns false when user cancels credential prompt and throwErrorOnCancel is false", async () => {
            const tokenNotValidMsg = "Invalid credentials";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn();
            const promptCredentials = vi.fn();
            const errorMessageMock = vi.spyOn(Gui, "errorMessage").mockClear().mockResolvedValueOnce(undefined); // User cancels

            const result = await AuthHandler.promptForAuthentication("lpar.zosmf", {
                authMethods: { promptCredentials, ssoLogin },
                imperativeError,
            });

            expect(result).toBe(false);
            expect(ssoLogin).not.toHaveBeenCalled();
            expect(errorMessageMock).toHaveBeenCalledTimes(1);
            expect(promptCredentials).not.toHaveBeenCalled();
        });

        it("returns false when credential input is cancelled and throwErrorOnCancel is false", async () => {
            const tokenNotValidMsg = "Invalid credentials";
            const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
            const ssoLogin = vi.fn();
            const promptCredentials = vi.fn().mockResolvedValue(undefined); // User cancels credential input
            const errorMessageMock = vi.spyOn(Gui, "errorMessage").mockClear().mockResolvedValueOnce("Update Credentials");

            const result = await AuthHandler.promptForAuthentication("lpar.zosmf", {
                authMethods: { promptCredentials, ssoLogin },
                imperativeError,
            });

            expect(result).toBe(false);
            expect(ssoLogin).not.toHaveBeenCalled();
            expect(errorMessageMock).toHaveBeenCalledTimes(1);
            expect(promptCredentials).toHaveBeenCalledTimes(1);
        });

        it(
            "prompts for certificate if the profile has allowedLoginMethod=direct-cert-pem" + " and unlocks the profile on successful cert prompt",
            async () => {
                vi.spyOn(ProfilesCache.prototype, "loadNamedProfile").mockImplementation((name, type, _optional) => {
                    return {
                        message: "",
                        type: type || "",
                        failNotFound: false,
                        profile: {
                            name,
                            allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM,
                        },
                    };
                });
                const updateCachedProfileSpy = vi.spyOn(ProfilesCache.prototype, "updateCachedProfile").mockReturnValue(undefined);
                const promptCertificateSpy = vi.spyOn(ProfilesCache.prototype, "promptCertificate").mockResolvedValue({
                    certKey: "good",
                    cert: "good",
                    action: "save",
                });
                const unlockSpy = vi.spyOn(AuthHandler, "unlockProfile");
                const tokenNotValidMsg = "Invalid credentials";
                const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
                const ssoLogin = vi.fn();
                const errorMessageMock = vi.spyOn(Gui, "errorMessage").mockClear().mockResolvedValueOnce("Update Certificate");

                const result = await AuthHandler.promptForAuthentication("lpar.zosmf", {
                    authMethods: { promptCredentials: vi.fn(), ssoLogin },
                    imperativeError,
                });

                expect(result).toBe(true);
                expect(ssoLogin).not.toHaveBeenCalled();
                expect(errorMessageMock).toHaveBeenCalledTimes(1);
                expect(promptCertificateSpy).toHaveBeenCalledTimes(1);
                expect(unlockSpy).toHaveBeenCalledTimes(1);
                expect(updateCachedProfileSpy).toHaveBeenCalledTimes(1);
            }
        );

        it(
            "prompts for certificate if the profile has allowedLoginMethod=direct-cert-pem" +
                " and does NOT unlock the profile if the cert prompt is canceled",
            async () => {
                vi.spyOn(ProfilesCache.prototype, "loadNamedProfile").mockImplementation((name, type, _optional) => {
                    return {
                        message: "",
                        type: type || "",
                        failNotFound: false,
                        profile: {
                            name,
                            allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM,
                        },
                    };
                });
                // cert prompt canceled
                const promptCertificateSpy = vi.spyOn(ProfilesCache.prototype, "promptCertificate").mockResolvedValue(undefined);
                const unlockSpy = vi.spyOn(AuthHandler, "unlockProfile");
                const tokenNotValidMsg = "Invalid credentials";
                const imperativeError = new ImperativeError({ additionalDetails: tokenNotValidMsg, msg: tokenNotValidMsg });
                const ssoLogin = vi.fn();
                const errorMessageMock = vi.spyOn(Gui, "errorMessage").mockClear().mockResolvedValueOnce("Update Certificate");

                const result = await AuthHandler.promptForAuthentication("lpar.zosmf", {
                    authMethods: { promptCredentials: vi.fn(), ssoLogin },
                    imperativeError,
                });

                expect(result).toBe(false);
                expect(ssoLogin).not.toHaveBeenCalled();
                expect(errorMessageMock).toHaveBeenCalledTimes(1);
                expect(promptCertificateSpy).toHaveBeenCalledTimes(1);
                expect(unlockSpy).toHaveBeenCalledTimes(0);
            }
        );
    });

    describe("AuthCancelledError", () => {
        it("extends FileSystemError", () => {
            const error = new AuthCancelledError("testProfile");
            expect(error).toBeInstanceOf(vscode.FileSystemError);
            expect(error).toBeInstanceOf(AuthCancelledError);
        });

        it("sets profileName and message correctly", () => {
            const profileName = "testProfile";
            const customMessage = "Custom cancellation message";
            const error = new AuthCancelledError(profileName, customMessage);

            expect(error.profileName).toBe(profileName);
            expect(error.message).toBe(customMessage);
            expect(error.name).toBe("AuthCancelledError");
        });

        it("uses default message when none provided", () => {
            const profileName = "testProfile";
            const error = new AuthCancelledError(profileName);

            expect(error.profileName).toBe(profileName);
            expect(error.message).toBe(`Authentication cancelled for profile: ${profileName}`);
            expect(error.name).toBe("AuthCancelledError");
        });
    });

    describe("unlockProfile", () => {
        it("releases the Mutex for the profile in the profile map", async () => {
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
            expect((AuthHandler as any).profileLocks.get(TEST_PROFILE_NAME)!.isLocked()).toBe(false);
        });

        it("does nothing if there is no mutex in the profile map", () => {
            const releaseSpy = vi.spyOn(Mutex.prototype, "release").mockClear();
            AuthHandler.unlockProfile("unused_lpar.zosmf");
            expect(releaseSpy).not.toHaveBeenCalled();
        });

        it("deletes auth flow and releases auth prompt lock when unlocking", async () => {
            // Setup mutexes for the profile
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);

            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
            const authPromptLock = AuthHandler.authPromptLocks.get(TEST_PROFILE_NAME);
            expect(authPromptLock).not.toBeUndefined();
            expect(authPromptLock.isLocked()).toBe(false);
            expect(AuthHandler.getActiveAuthFlow(TEST_PROFILE_NAME)).toBe(undefined);
        });

        it("reuses the same Mutex for the profile if it already exists", async () => {
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
            expect((AuthHandler as any).profileLocks.has(TEST_PROFILE_NAME)).toBe(true);
            // cache initial mutex for comparison
            const mutex = (AuthHandler as any).profileLocks.get(TEST_PROFILE_NAME);

            // same mutex is still present in map since lock/unlock sequence was used
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME);
            expect(mutex).toBe((AuthHandler as any).profileLocks.get(TEST_PROFILE_NAME));
        });

        it("refreshes resources if refreshResources parameter is true", async () => {
            const reloadTabsMock = vi.spyOn(FileManagement, "reloadTabsForProfile").mockResolvedValueOnce(undefined);
            const reloadWorkspaceMock = vi.spyOn(FileManagement, "reloadWorkspacesForProfile").mockResolvedValueOnce(undefined);
            await AuthHandler.lockProfile(TEST_PROFILE_NAME);
            AuthHandler.unlockProfile(TEST_PROFILE_NAME, true);
            expect(reloadTabsMock).toHaveBeenCalledWith(TEST_PROFILE_NAME);
            expect(reloadWorkspaceMock).toHaveBeenCalledWith(TEST_PROFILE_NAME);
        });
    });

    describe("getOrCreateAuthFlow", () => {
        const authOpts: AuthPromptParams = {
            authMethods: {
                promptCredentials: vi.fn(),
                ssoLogin: vi.fn(),
            },
            imperativeError: new ImperativeError({
                msg: "Username or password is invalid or expired",
                errorCode: RestConstants.HTTP_STATUS_401.toString(),
            }),
        };

        beforeEach(() => {
            (AuthHandler as any).authFlows.clear();
            (AuthHandler as any).authPromptLocks.clear();
            (AuthHandler as any).profileLocks.clear();
        });

        it("reuses the same promise for concurrent requests", async () => {
            let resolveFlow: ((value: boolean | PromiseLike<boolean>) => void) | undefined;
            const lockProfileMock = vi.spyOn(AuthHandler, "lockProfile").mockImplementation(
                () =>
                    new Promise<boolean>((resolve) => {
                        resolveFlow = resolve;
                    })
            );

            const flowOne = AuthHandler.getOrCreateAuthFlow(TEST_PROFILE_NAME, authOpts);
            const flowTwo = AuthHandler.getOrCreateAuthFlow(TEST_PROFILE_NAME, authOpts);

            expect(flowOne).toStrictEqual(flowTwo);
            expect(lockProfileMock).toHaveBeenCalledTimes(1);

            resolveFlow?.(true);
            await expect(flowOne).resolves.toBe(true);
            expect(AuthHandler.getActiveAuthFlow(TEST_PROFILE_NAME)).toBeUndefined();
            lockProfileMock.mockRestore();
        });

        it("clears the cached promise when authentication fails with AuthCancelledError", async () => {
            const cancellationError = new AuthCancelledError(TEST_PROFILE_NAME, "cancelled");
            const lockProfileMock = vi.spyOn(AuthHandler, "lockProfile").mockRejectedValueOnce(cancellationError);

            await expect(AuthHandler.getOrCreateAuthFlow(TEST_PROFILE_NAME, authOpts)).rejects.toBe(cancellationError);
            expect(lockProfileMock).toHaveBeenCalledTimes(1);
            expect(AuthHandler.getActiveAuthFlow(TEST_PROFILE_NAME)).toBeUndefined();
            lockProfileMock.mockRestore();
        });

        it("starts a new flow after the previous one resolves", async () => {
            const lockProfileMock = vi.spyOn(AuthHandler, "lockProfile").mockClear().mockResolvedValueOnce(true).mockResolvedValueOnce(true);

            await expect(AuthHandler.getOrCreateAuthFlow(TEST_PROFILE_NAME, authOpts)).resolves.toBe(true);
            expect(AuthHandler.getActiveAuthFlow(TEST_PROFILE_NAME)).toBeUndefined();

            await expect(AuthHandler.getOrCreateAuthFlow(TEST_PROFILE_NAME, authOpts)).resolves.toBe(true);
            expect(lockProfileMock).toHaveBeenCalledTimes(2);
            lockProfileMock.mockRestore();
        });
    });

    describe("sequential request management", () => {
        beforeEach(() => {
            (AuthHandler as any).parallelEnabledProfiles.clear();
            (AuthHandler as any).sequentialLocks.clear();
        });

        it("runs sequentially by default until a request completes successfully", async () => {
            const order: number[] = [];
            let resolveFirst: (() => void) | undefined;

            const first = AuthHandler.runSequentialIfEnabled(TEST_PROFILE_NAME, async () => {
                order.push(1);
                await new Promise<void>((resolve) => {
                    resolveFirst = resolve;
                });
                order.push(2);
            });

            // eslint-disable-next-line @typescript-eslint/require-await
            const second = AuthHandler.runSequentialIfEnabled(TEST_PROFILE_NAME, async () => {
                order.push(3);
            });

            await Promise.resolve();
            expect(order).toEqual([1]);

            resolveFirst?.();
            await Promise.all([first, second]);
            expect(order).toEqual([1, 2, 3]);
        });

        it("enables and disables sequential handling for a profile", () => {
            AuthHandler.enableSequentialRequests(TEST_PROFILE_NAME);
            expect(AuthHandler.areSequentialRequestsEnabled(TEST_PROFILE_NAME)).toBe(true);

            AuthHandler.disableSequentialRequests(TEST_PROFILE_NAME);
            expect(AuthHandler.areSequentialRequestsEnabled(TEST_PROFILE_NAME)).toBe(false);
        });

        it("does not enforce sequential order when disabled", async () => {
            AuthHandler.disableSequentialRequests(TEST_PROFILE_NAME);

            const order: number[] = [];
            let resolveFirst: (() => void) | undefined;

            // eslint-disable-next-line @typescript-eslint/require-await
            const first = AuthHandler.runSequentialIfEnabled(TEST_PROFILE_NAME, async () => {
                order.push(1);
                await new Promise<void>((resolve) => {
                    resolveFirst = resolve;
                });
                order.push(2);
            });

            // eslint-disable-next-line @typescript-eslint/require-await
            const second = AuthHandler.runSequentialIfEnabled(TEST_PROFILE_NAME, async () => {
                order.push(3);
            });

            await Promise.resolve();
            expect(order).toEqual([1, 3]);

            resolveFirst?.();
            await Promise.all([first, second]);
            expect(order).toEqual([1, 3, 2]);
        });

        it("releases queued actions once parallel mode is re-enabled", async () => {
            const order: string[] = [];
            let resolveFirst: (() => void) | undefined;

            const first = AuthHandler.runSequentialIfEnabled(TEST_PROFILE_NAME, async () => {
                order.push("first-start");
                await new Promise<void>((resolve) => {
                    resolveFirst = resolve;
                });
                order.push("first-end");
            });

            await Promise.resolve();

            // eslint-disable-next-line @typescript-eslint/require-await
            const second = AuthHandler.runSequentialIfEnabled(TEST_PROFILE_NAME, async () => {
                order.push("second-run");
            });

            await Promise.resolve();
            expect(order).toEqual(["first-start"]);

            AuthHandler.disableSequentialRequests(TEST_PROFILE_NAME);

            await Promise.resolve();
            await Promise.resolve();

            expect(order).toEqual(["first-start", "second-run"]);

            resolveFirst?.();
            await Promise.all([first, second]);
            expect(order).toEqual(["first-start", "second-run", "first-end"]);
        });
    });

    describe("getSessFromProfile", () => {
        it("should return a session from a profile", () => {
            const mockSession = {} as Session;
            const getSessionMock = vi.fn().mockReturnValue(mockSession);
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockImplementation(() => {
                return {
                    getCommonApi: () => ({
                        getSession: getSessionMock,
                    }),
                } as any;
            });

            const profile = { name: "test-profile", type: "zosmf" } as IProfileLoaded;
            const session = AuthHandler.getSessFromProfile(profile);

            expect(getSessionMock).toHaveBeenCalledTimes(1);
            expect(session).toBe(mockSession);
        });

        it("should supply the extender token type when authOrder leads with token and the token was removed by a logout", () => {
            const getSessionMock = vi.fn().mockReturnValue({} as Session);
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockImplementation(() => {
                return {
                    getCommonApi: () => ({
                        getSession: getSessionMock,
                        getTokenTypeName: () => "jwtToken",
                    }),
                } as any;
            });

            const profile = { name: "rseWithToken", type: "rse", profile: { authOrder: "token, bearer" } } as unknown as IProfileLoaded;
            AuthHandler.getSessFromProfile(profile);

            expect(getSessionMock).toHaveBeenCalledWith(expect.objectContaining({ profile: { authOrder: "token, bearer", tokenType: "jwtToken" } }));
            expect(profile.profile.tokenType).toBeUndefined();
        });

        it("should not change the profile when authOrder does not lead with token or bearer", () => {
            const getSessionMock = vi.fn().mockReturnValue({} as Session);
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockImplementation(() => {
                return {
                    getCommonApi: () => ({
                        getSession: getSessionMock,
                        getTokenTypeName: () => "jwtToken",
                    }),
                } as any;
            });

            const profile = { name: "p", type: "rse", profile: { authOrder: "basic, token" } } as unknown as IProfileLoaded;
            AuthHandler.getSessFromProfile(profile);

            expect(getSessionMock).toHaveBeenCalledWith(profile);
        });
    });

    describe("sessTypeFromSession", () => {
        it("should return the session type when it exists", () => {
            const session = {
                ISession: {
                    type: SessConstants.AUTH_TYPE_TOKEN,
                },
            } as Session;
            expect(AuthHandler.sessTypeFromSession(session)).toBe(SessConstants.AUTH_TYPE_TOKEN);
        });

        it("should return AUTH_TYPE_NONE if session is null", () => {
            expect(AuthHandler.sessTypeFromSession(null as any)).toBe(SessConstants.AUTH_TYPE_NONE);
        });

        it("should return AUTH_TYPE_NONE if ISession is undefined", () => {
            const session = {
                ISession: undefined,
            } as unknown as Session;
            expect(AuthHandler.sessTypeFromSession(session)).toBe(SessConstants.AUTH_TYPE_NONE);
        });

        it("should return AUTH_TYPE_NONE if ISession is null", () => {
            const session = {
                ISession: null,
            } as any as Session;
            expect(AuthHandler.sessTypeFromSession(session)).toBe(SessConstants.AUTH_TYPE_NONE);
        });

        it("should return AUTH_TYPE_NONE if ISession type is undefined", () => {
            const session = {
                ISession: {
                    type: undefined,
                },
            } as Session;
            expect(AuthHandler.sessTypeFromSession(session)).toBe(SessConstants.AUTH_TYPE_NONE);
        });
    });

    describe("sessTypeFromProfile", () => {
        it("should return the session type from a profile", () => {
            const profile = { name: "test-profile", type: "zosmf" } as IProfileLoaded;
            const mockSession = {
                ISession: {
                    type: SessConstants.AUTH_TYPE_BASIC,
                },
            } as Session;
            const getSessFromProfileMock = vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue(mockSession);

            const sessionType = AuthHandler.sessTypeFromProfile(profile);

            expect(getSessFromProfileMock).toHaveBeenCalledWith(profile);
            expect(sessionType).toBe(SessConstants.AUTH_TYPE_BASIC);

            getSessFromProfileMock.mockRestore();
        });

        it("should resolve credentials onto the session if the session has no type yet", () => {
            const profile = { name: "test-profile", type: "zosmf", profile: { host: "fake.host", user: "fakeUser", password: "fakePass" } } as any;
            const mockSession = { ISession: { type: undefined } } as any as Session;
            const getSessFromProfileMock = vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue(mockSession);
            const addCredsToSessionMock = vi.spyOn(imperative.AuthOrder, "addCredsToSession").mockImplementation((sess: any) => {
                sess.type = SessConstants.AUTH_TYPE_BASIC;
            });

            expect(AuthHandler.sessTypeFromProfile(profile)).toBe(SessConstants.AUTH_TYPE_BASIC);
            expect(addCredsToSessionMock).toHaveBeenCalledTimes(1);
            expect(addCredsToSessionMock.mock.calls[0][0]).toBe(mockSession.ISession);
            expect(addCredsToSessionMock.mock.calls[0][1]).toMatchObject({ $0: "zowe", _: [""], user: "fakeUser", password: "fakePass" });

            getSessFromProfileMock.mockRestore();
            addCredsToSessionMock.mockRestore();
        });

        it("should not resolve credentials if the session already has a type", () => {
            const profile = { name: "test-profile", type: "zosmf" } as IProfileLoaded;
            const getSessFromProfileMock = vi
                .spyOn(AuthHandler, "getSessFromProfile")
                .mockReturnValue({ ISession: { type: SessConstants.AUTH_TYPE_TOKEN } } as Session);
            const addCredsToSessionMock = vi.spyOn(imperative.AuthOrder, "addCredsToSession");

            expect(AuthHandler.sessTypeFromProfile(profile)).toBe(SessConstants.AUTH_TYPE_TOKEN);
            expect(addCredsToSessionMock).not.toHaveBeenCalled();

            getSessFromProfileMock.mockRestore();
            addCredsToSessionMock.mockRestore();
        });

        it("should return AUTH_TYPE_NONE if the session has no ISession", () => {
            const profile = { name: "test-profile", type: "zosmf" } as IProfileLoaded;
            const getSessFromProfileMock = vi.spyOn(AuthHandler, "getSessFromProfile").mockReturnValue({} as Session);

            expect(AuthHandler.sessTypeFromProfile(profile)).toBe(SessConstants.AUTH_TYPE_NONE);

            getSessFromProfileMock.mockRestore();
        });

        it("should return AUTH_TYPE_NONE if the session cannot be retrieved from the profile", () => {
            const profile = { name: "test-profile", type: "unsupported" } as IProfileLoaded;
            const getSessFromProfileMock = vi.spyOn(AuthHandler, "getSessFromProfile").mockImplementation(() => {
                throw new Error("unsupported profile type");
            });

            expect(AuthHandler.sessTypeFromProfile(profile)).toBe(SessConstants.AUTH_TYPE_NONE);

            getSessFromProfileMock.mockRestore();
        });
    });

    describe("isUsingTokenAuth", () => {
        it("should return true when profileProps contains tokenValue and not user/password", () => {
            const profileProps = ["tokenValue", "host", "port"];
            // eslint-disable-next-line deprecation/deprecation
            expect(AuthHandler.isUsingTokenAuth(profileProps)).toBe(true);
        });

        it("should return false when profileProps contains tokenValue and user/password", () => {
            const profileProps = ["tokenValue", "user", "password"];
            // eslint-disable-next-line deprecation/deprecation
            expect(AuthHandler.isUsingTokenAuth(profileProps)).toBe(false);
        });

        it("should return true when baseProfileProps contains tokenValue and profileProps does not have user/password", () => {
            const profileProps = ["host", "port"];
            const baseProfileProps = ["tokenValue"];
            // eslint-disable-next-line deprecation/deprecation
            expect(AuthHandler.isUsingTokenAuth(profileProps, baseProfileProps)).toBe(true);
        });

        it("should return false when profileProps has user/password and tokenValue", () => {
            const profileProps = ["user", "password", "tokenValue"];
            // eslint-disable-next-line deprecation/deprecation
            expect(AuthHandler.isUsingTokenAuth(profileProps)).toBe(false);
        });

        it("should return false when baseProfileProps is not provided and profileProps lacks tokenValue", () => {
            const profileProps = ["user", "password"];
            // eslint-disable-next-line deprecation/deprecation
            expect(AuthHandler.isUsingTokenAuth(profileProps)).toBe(false);
        });

        it("should return false for empty properties", () => {
            // eslint-disable-next-line deprecation/deprecation
            expect(AuthHandler.isUsingTokenAuth([], [])).toBe(false);
        });
    });
});
