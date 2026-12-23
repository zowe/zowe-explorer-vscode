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

import * as path from "path";
import * as fs from "fs";
import * as imperative from "@zowe/imperative";
import * as vscode from "vscode";
import { CertificatePromptOptions, ProfilesCache } from "../../../src/profiles/ProfilesCache";
import { FileManagement, Types, ZoweVsCodeExtension } from "../../../src";
import { mocked } from "../../../__mocks__/mockUtils";
import { VscSettings } from "../../../src/vscode/doc/VscSettings";
import * as crypto from "crypto";
import { ZosmfProfile } from "@zowe/zosmf-for-zowe-sdk";
import { ZosTsoProfile } from "@zowe/zos-tso-for-zowe-sdk";
import { ZosUssProfile } from "@zowe/zos-uss-for-zowe-sdk";
import * as secretsSdkModule from "@zowe/secrets-for-zowe-sdk";

vi.mock("crypto", async () => ({
    ...(await vi.importActual<typeof import("crypto")>("crypto")),
    X509Certificate: vi.fn(() => ({
        subject: "mockedSubject",
        fingerprint256: "mockedFingerprint",
    })),
}));

vi.mock("module", async () => {
    return {
        // createRequire fails with 'Error: Cannot find module'
        createRequire: vi.fn().mockReturnValue(vi.fn().mockReturnValue(await vi.importActual("../../../src/vscode/session/AuthHandler"))),
    };
});

// Explicitly request automocking. Under Vitest, `vi.mock("fs")` without a
// factory does not consistently produce stand-in spies for every export, so
// we hand-roll a mock that wraps the real `fs` module and replaces its
// functions with `vi.fn()` versions. A few path-returning helpers must
// echo their input to mirror the previous Jest behavior the suite relied on.
vi.mock("fs", async () => {
    const actual = await vi.importActual<typeof import("fs")>("fs");
    const mockedRec: Record<string, unknown> = {};
    for (const key of Object.keys(actual) as Array<keyof typeof actual>) {
        const value = actual[key];
        if (key === "promises") {
            const promisesMock: Record<string, unknown> = {};
            for (const pKey of Object.keys(value as object)) {
                const pValue = (value as any)[pKey];
                promisesMock[pKey] = typeof pValue === "function" ? vi.fn() : pValue;
            }
            mockedRec.promises = promisesMock;
        } else {
            mockedRec[key as string] = typeof value === "function" ? vi.fn() : value;
        }
    }
    // `FileManagement.getFullPath` calls `realpathSync` to canonicalize a
    // path; tests pass `__dirname`-style values and expect them back as-is.
    const echoFirstArg = (arg: unknown): unknown => arg;
    const realpathSync = vi.fn(echoFirstArg) as unknown as typeof actual.realpathSync;
    (realpathSync as any).native = vi.fn(echoFirstArg);
    mockedRec.realpathSync = realpathSync;
    const realpathAsync = vi.fn((arg) => Promise.resolve(arg));
    (mockedRec.promises as any).realpath = realpathAsync;
    return mockedRec;
});

const lpar1Profile: Required<Pick<imperative.IProfileLoaded, "name" | "type" | "profile">> = {
    name: "lpar1",
    type: "zosmf",
    profile: {
        host: "example.com",
        port: 443,
    },
};
const lpar2Profile: Required<Pick<imperative.IProfileLoaded, "name" | "type" | "profile">> = {
    name: "lpar2",
    type: "zosmf",
    profile: {
        host: "example2.com",
        port: 1443,
    },
};
const baseProfile: Required<Pick<imperative.IProfileLoaded, "name" | "type" | "profile">> = {
    name: "my_base",
    type: "base",
    profile: lpar1Profile.profile,
};
const zftpProfile: Required<Pick<imperative.IProfileLoaded, "name" | "type" | "profile">> = {
    ...lpar2Profile,
    type: "zftp",
    profile: {
        ...lpar2Profile.profile,
        port: 21,
    },
};
const lpar1ProfileWithToken = {
    ...lpar1Profile,
    profile: {
        ...lpar1Profile.profile,
        tokenType: "apimlAuthenticationToken",
        tokenValue: "zosmfToken1",
    },
};
const lpar2ProfileWithToken = {
    ...lpar2Profile,
    profile: {
        ...lpar2Profile.profile,
        tokenType: "apimlAuthenticationToken",
        tokenValue: "zosmfToken2",
    },
};
const baseProfileWithToken = {
    ...baseProfile,
    profile: {
        ...baseProfile.profile,
        tokenType: "apimlAuthenticationToken",
        tokenValue: "baseToken",
    },
};
const profileMetadata: imperative.ICommandProfileTypeConfiguration[] = [
    {
        type: "acme",
        schema: {
            type: "object",
            title: "acme profile1",
            description: "A profile to execute commands",
            properties: {},
        },
    },
];

function createProfInfoMock(profiles: Partial<imperative.IProfileLoaded>[]): imperative.ProfileInfo {
    const teamConfigApi: Partial<imperative.Config> = {
        api: {
            profiles: {
                get: vi.fn(),
                getProfilePathFromName: vi.fn().mockImplementation((x) => x),
            },
            secure: {
                secureFields: vi.fn().mockReturnValue([]),
                securePropsForProfile: vi.fn().mockReturnValue([]),
                findSecure: vi.fn().mockReturnValue([]),
            },
        } as any,
        exists: true,
        mProperties: {
            profiles: {},
        },
    };
    return {
        getAllProfiles: (profType?: string) =>
            profiles
                .filter((prof) => !profType || prof.type === profType)
                .map((prof) => ({
                    profName: prof.name,
                    profType: prof.type,
                    profLoc: { osLoc: "fakePath" },
                    isDefaultProfile: prof.name === profiles.find((p) => p.type === profType)?.name,
                })),
        getDefaultProfile: (profType: string) => {
            const profile: Partial<imperative.IProfileLoaded> | undefined = profiles.find((prof) => prof.type === profType);
            if (!profile) {
                return undefined;
            }

            return { profName: profile.name, profType: profile.type, profLoc: { osLoc: "fakePath" } };
        },
        mergeArgsForProfile: (profAttrs: imperative.IProfAttrs) => {
            const profile: Partial<imperative.IProfileLoaded> | undefined = profiles.find(
                (prof) => prof.name === profAttrs.profName && prof.type === profAttrs.profType
            );
            if (profile === undefined) {
                return { knownArgs: [] };
            }

            return {
                knownArgs: Object.entries(profile.profile as object).map(([k, v]) => ({ argName: k, argValue: v as unknown })),
            };
        },
        getTeamConfig: () => teamConfigApi,
        updateProperty: vi.fn(),
        updateKnownProperty: vi.fn(),
        isSecured: vi.fn(),
        getZoweDir: vi.fn().mockReturnValue("~/.zowe"),
    } as any;
}

describe("ProfilesCache", () => {
    const fakeLogger = { debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
    const fakeZoweDir = path.join(__dirname, "..");
    const readProfilesFromDiskSpy = vi.spyOn(imperative.ProfileInfo.prototype, "readProfilesFromDisk").mockResolvedValue(undefined);
    const defaultCredMgrWithKeytarSpy = vi.spyOn(imperative.ProfileCredentials, "defaultCredMgrWithKeytar");

    afterEach(() => {
        vi.clearAllMocks();
    });

    it("getProfileInfo should initialize ProfileInfo API", async () => {
        const existsSync = vi.spyOn(fs, "existsSync").mockImplementation((() => undefined) as any);
        vi.spyOn(FileManagement, "getZoweDir").mockReturnValue(fakeZoweDir);
        const profInfo = await new ProfilesCache(fakeLogger as unknown as imperative.Logger, __dirname).getProfileInfo();
        expect(readProfilesFromDiskSpy).toHaveBeenCalledTimes(1);
        expect(defaultCredMgrWithKeytarSpy).toHaveBeenCalledTimes(1);
        expect(defaultCredMgrWithKeytarSpy).toHaveBeenCalledWith(ProfilesCache.requireKeyring);
        expect(profInfo).toBeInstanceOf(imperative.ProfileInfo);
        expect(readProfilesFromDiskSpy).toHaveBeenCalledWith({ homeDir: fakeZoweDir, projectDir: __dirname, lockConfig: false });
        existsSync.mockRestore();
    });

    describe("isConfigLocked", () => {
        it.each([true, false, "true", 1, undefined])("only enables the lock for boolean true (received %j)", (lockConfig) => {
            vi.spyOn(fs, "existsSync").mockReturnValueOnce(true);
            vi.spyOn(fs, "readFileSync").mockReturnValueOnce(JSON.stringify({ lockConfig }));
            expect(ProfilesCache.isConfigLocked()).toBe(lockConfig === true);
        });

        it("applies the latest setting when reloading a cached ProfileInfo", async () => {
            const cache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const lock = vi.spyOn(ProfilesCache, "isConfigLocked").mockReturnValueOnce(false).mockReturnValueOnce(true);
            const info = await cache.getProfileInfo();
            expect(await cache.getProfileInfo()).toBe(info);
            expect(readProfilesFromDiskSpy).toHaveBeenLastCalledWith(expect.objectContaining({ lockConfig: true }));
            lock.mockRestore();
        });
    });

    describe("getCredentialManagerOptions", () => {
        it("should return undefined if imperative.json does not exist", () => {
            vi.spyOn(fs, "existsSync").mockReturnValue(false);
            const options = ProfilesCache.getCredentialManagerOptions();
            expect(options).toBeUndefined();
        });

        it("should return undefined if imperative.json does not contain credentialManagerOptions", () => {
            vi.spyOn(fs, "existsSync").mockReturnValue(true);
            vi.spyOn(fs, "readFileSync").mockReturnValue(JSON.stringify({}));
            const options = ProfilesCache.getCredentialManagerOptions();
            expect(options).toBeUndefined();
        });

        it("should return credentialManagerOptions if they exist in imperative.json", () => {
            const mockOptions = { key: "value" };
            vi.spyOn(fs, "existsSync").mockReturnValue(true);
            vi.spyOn(fs, "readFileSync").mockReturnValue(JSON.stringify({ credentialManagerOptions: mockOptions }));
            const options = ProfilesCache.getCredentialManagerOptions();
            expect(options).toEqual(mockOptions);
        });

        it("should return persistence value from imperative.json if it exists", () => {
            const mockOptions = { persist: "session" };
            vi.spyOn(fs, "existsSync").mockReturnValue(true);
            vi.spyOn(fs, "readFileSync").mockReturnValue(JSON.stringify({ credentialManagerOptions: mockOptions }));
            const persistence = ProfilesCache.getCredentialManagerOptions()?.persist;
            expect(persistence).toEqual("session");
        });

        it("should return undefined and log a warning if imperative.json is malformed", () => {
            vi.spyOn(fs, "existsSync").mockReturnValue(true);
            vi.spyOn(fs, "readFileSync").mockReturnValue("not json");
            const loggerSpy = vi.spyOn(imperative.Logger.prototype, "warn");
            const options = ProfilesCache.getCredentialManagerOptions();
            expect(options).toBeUndefined();
            expect(loggerSpy).toHaveBeenCalledWith(expect.stringContaining("Failed to read settings from imperative.json"));
        });
    });

    it("getProfileInfo should replace user and password with environment variables", async () => {
        process.env.ZOWE_OPT_USER = "fake";
        process.env.ZOWE_OPT_PASSWORD = "fake";

        const profileMock = {
            name: "fake",
            profile: {
                user: "$ZOWE_OPT_USER",
                password: "$ZOWE_OPT_PASSWORD",
            },
            type: "zosmf",
            failNotFound: true,
            message: "fake",
        };
        const existsSync = vi.spyOn(fs, "existsSync").mockImplementation((() => undefined) as any);
        vi.spyOn(FileManagement, "getZoweDir").mockReturnValue(fakeZoweDir);
        const profilesCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger, __dirname);
        profilesCache.allProfiles = [profileMock];
        await profilesCache.getProfileInfo();
        expect(readProfilesFromDiskSpy).toHaveBeenCalledTimes(1);
        expect(defaultCredMgrWithKeytarSpy).toHaveBeenCalledTimes(1);
        expect(defaultCredMgrWithKeytarSpy).toHaveBeenCalledWith(ProfilesCache.requireKeyring);
        expect(profileMock.profile.user).toBe("fake");
        expect(profileMock.profile.password).toBe("fake");
        existsSync.mockRestore();
    });

    it("getProfileInfo should skip setting user and pw if env var are invalid", async () => {
        const profileMock = [
            {
                name: "fake",
                profile: {
                    user: "$fake-user",
                    password: "$ZOWE_PASSWORD",
                },
                type: "zosmf",
                failNotFound: true,
                message: "fake",
            },
            {
                name: "fakeprofile",
                profile: {
                    user: "$ZOWE_USER",
                    password: "$fake-pw",
                },
                type: "zosmf",
                failNotFound: true,
                message: "fake",
            },
        ];
        process.env.ZOWE_USER = "fakeuser";
        const existsSync = vi.spyOn(fs, "existsSync").mockImplementation((() => undefined) as any);
        vi.spyOn(FileManagement, "getZoweDir").mockReturnValue(fakeZoweDir);
        const profilesCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger, __dirname);
        profilesCache.allProfiles = profileMock;
        await profilesCache.getProfileInfo();
        expect(readProfilesFromDiskSpy).toHaveBeenCalledTimes(1);
        expect(defaultCredMgrWithKeytarSpy).toHaveBeenCalledTimes(1);
        expect(defaultCredMgrWithKeytarSpy).toHaveBeenCalledWith(ProfilesCache.requireKeyring);
        existsSync.mockRestore();
    });

    it("requireKeyring returns keyring module from Secrets SDK", () => {
        const keyring = ProfilesCache.requireKeyring();
        expect(keyring).toBeDefined();
        expect(Object.keys(keyring).length).toBe(6);
    });

    it("requireKeyring throws if the Secrets SDK does not export a keyring", () => {
        // Bundlers keep a module that threw while loading in their require cache with empty exports, so a later
        // require resolves to `undefined` instead of re-throwing. Callers detect an unavailable credential manager by
        // catching, so a nullish keyring has to surface as an error rather than be returned.
        const secretsSdk = secretsSdkModule as { keyring?: unknown };
        const realKeyring = secretsSdk.keyring;
        delete secretsSdk.keyring;
        try {
            expect(() => ProfilesCache.requireKeyring()).toThrow(/did not export a keyring/);
        } finally {
            secretsSdk.keyring = realKeyring;
        }
    });

    it("addToConfigArray should set the profileTypeConfigurations array (deprecated value test)", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profileMetadata.push(profileMetadata[0]);
        profCache.addToConfigArray(profileMetadata);
        // eslint-disable-next-line deprecation/deprecation
        expect(profCache.profileTypeConfigurations).toEqual(profileMetadata.filter((a, index) => index == 0));
    });

    it("addToConfigArray should set the sessionProfileTypeConfigurations array", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profileMetadata.push(profileMetadata[0]);
        profCache.addToConfigArray(profileMetadata);
        expect(ProfilesCache.sessionProfileTypeConfigurations).toEqual(profileMetadata.filter((a, index) => index == 0));
    });

    it("getConfigArray should return the data of profileTypeConfigurations Array", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        ProfilesCache.sessionProfileTypeConfigurations = profileMetadata;
        const res = profCache.getConfigArray();
        expect(res).toEqual(profileMetadata);
    });

    it("loadNamedProfile should find profiles by name and type", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded, zftpProfile as imperative.IProfileLoaded];
        expect(profCache.loadNamedProfile("lpar1").type).toBe("zosmf");
        expect(profCache.loadNamedProfile("lpar2", "zftp").type).toBe("zftp");
    });

    it("loadNamedProfile should fail to find non-existent profile", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded];
        try {
            profCache.loadNamedProfile("lpar2");
            fail('loadNamedProfile("lpar2") should have thrown an exception here.');
        } catch (error) {
            expect(error).toBeDefined();
            if (error instanceof Error) {
                expect(error.message).toContain("Could not find profile");
            }
        }
    });

    it("loadNamedProfile should fail to find invalid profile", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded];

        try {
            profCache.loadNamedProfile("lpar1", "zftp");
            fail('loadNamedProfile("lpar1", "zftp") should have thrown an exception here.');
        } catch (error) {
            expect(error).toBeDefined();
            if (error instanceof Error) {
                expect(error.message).toContain("Could not find profile");
            }
        }
    });

    it("updateProfilesArrays should process profile properties and defaults", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded];
        (profCache as any).defaultProfileByType = new Map([["zosmf", { ...profCache.allProfiles[0] }]]);
        expect(profCache.allProfiles[0].profile).toMatchObject(lpar1Profile.profile);
        // eslint-disable-next-line deprecation/deprecation
        profCache.updateProfilesArrays({
            ...lpar1Profile,
            profile: lpar2Profile.profile,
        } as imperative.IProfileLoaded);
        expect(profCache.allProfiles[0].profile).toMatchObject(lpar2Profile.profile);
        expect((profCache as any).defaultProfileByType.get("zosmf").profile).toMatchObject(lpar2Profile.profile);
    });

    it("updateCachedProfile should update cached profile when autoStore is false", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded];
        (profCache as any).defaultProfileByType = new Map([["zosmf", { ...profCache.allProfiles[0] }]]);
        expect(profCache.allProfiles[0].profile).toMatchObject(lpar1Profile.profile);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValueOnce({
            getTeamConfig: vi.fn().mockReturnValue({ properties: { autoStore: false } }),
        } as unknown as imperative.ProfileInfo);
        await profCache.updateCachedProfile({
            ...lpar1Profile,
            profile: lpar2Profile.profile,
        } as imperative.IProfileLoaded);
        expect(profCache.allProfiles[0].profile).toMatchObject(lpar2Profile.profile);
        expect((profCache as any).defaultProfileByType.get("zosmf").profile).toMatchObject(lpar2Profile.profile);
    });

    it("getDefaultProfile should find default profile given type", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        (profCache as any).defaultProfileByType = new Map([["zosmf", lpar1Profile]]);
        expect(profCache.getDefaultProfile("zosmf").name).toBe("lpar1");
    });

    it("getDefaultConfigProfile should find default profile given type", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        const profAttrs = profCache.getDefaultConfigProfile(createProfInfoMock([lpar1Profile]), "zosmf");
        expect(profAttrs.profName).toBe("lpar1");
    });

    it("getProfiles should find profiles given type", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        (profCache as any).profilesByType = new Map([["zosmf", [lpar1Profile, lpar2Profile]]]);
        expect(profCache.getProfiles("zosmf").length).toBe(2);
    });

    it("registerCustomProfilesType should register new profile type", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        expect((profCache as any).allExternalTypes.size).toBe(0);
        profCache.registerCustomProfilesType("zosmf");
        expect((profCache as any).allExternalTypes.size).toBe(1);
    });

    describe("refresh", () => {
        const profileTypes = ["zosmf", "zftp"];
        const fakeApiRegister = {
            registeredApiTypes: vi.fn().mockReturnValue(profileTypes),
        };

        it("should still try to refresh even if the team config doesn't exist", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const getTeamConfigMock = vi.spyOn(imperative.ProfileInfo.prototype, "getTeamConfig").mockReturnValue({
                exists: false,
            } as any);
            const getProfileInfoMock = vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([]));
            await profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient);
            expect(getTeamConfigMock).not.toHaveBeenCalled();
            expect(getProfileInfoMock).toHaveBeenCalled();
            expect(profCache.allProfiles).toStrictEqual([]);
            expect((profCache as any).profilesByType.size).toBe(0);
            expect((profCache as any).defaultProfileByType.size).toBe(0);
        });

        it("should refresh profile data for multiple profile types", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile, zftpProfile]));
            await profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient);
            expect(profCache.allProfiles.length).toEqual(2);
            expect(profCache.allProfiles[0]).toMatchObject(lpar1Profile);
            expect(profCache.allProfiles[1]).toMatchObject(zftpProfile);
            expect(profCache.getAllTypes()).toEqual([...profileTypes, "ssh", "base"]);
        });

        it("should refresh profile data for existing profile and keep object reference", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const profInfoSpy = vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile, zftpProfile]));
            await profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient);
            expect(profCache.allProfiles.length).toEqual(2);
            expect(profCache.allProfiles[0]).toMatchObject(lpar1Profile);
            const oldZosmfProfile = profCache.allProfiles[0];
            const newZosmfProfile = { ...lpar1Profile, profile: lpar2Profile.profile };
            profInfoSpy.mockResolvedValue(createProfInfoMock([newZosmfProfile, zftpProfile]));
            await profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient);
            expect(profCache.allProfiles.length).toEqual(2);
            expect(profCache.allProfiles[0]).toMatchObject(newZosmfProfile);
            expect(oldZosmfProfile.profile).toEqual(newZosmfProfile.profile);
        });

        it("should refresh profile data and add secure values to Censor utility", async () => {
            const setCensoredOptionsSpy = vi.spyOn(imperative.Censor, "setCensoredOptions");
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const profInfoMock1 = createProfInfoMock([lpar1Profile, zftpProfile]);
            const profInfoSpy = vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(profInfoMock1);
            await profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient);
            expect(profCache.allProfiles.length).toEqual(2);
            expect(profCache.allProfiles[0]).toMatchObject(lpar1Profile);
            expect(setCensoredOptionsSpy).toHaveBeenCalledTimes(1);
            expect(setCensoredOptionsSpy).toHaveBeenCalledWith({
                config: profInfoMock1.getTeamConfig(),
                profiles: expect.arrayContaining([ZosmfProfile, ZosTsoProfile, ZosUssProfile, ...profileMetadata]),
            });
            const oldZosmfProfile = profCache.allProfiles[0];
            const newZosmfProfile = { ...lpar1Profile, profile: lpar2Profile.profile };
            const profInfoMock2 = createProfInfoMock([newZosmfProfile, zftpProfile]);
            profInfoSpy.mockResolvedValue(profInfoMock2);
            await profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient);
            expect(profCache.allProfiles.length).toEqual(2);
            expect(profCache.allProfiles[0]).toMatchObject(newZosmfProfile);
            expect(oldZosmfProfile.profile).toEqual(newZosmfProfile.profile);
            expect(setCensoredOptionsSpy).toHaveBeenCalledTimes(2);
            expect(setCensoredOptionsSpy).toHaveBeenCalledWith({
                config: profInfoMock2.getTeamConfig(),
                profiles: expect.arrayContaining([ZosmfProfile, ZosTsoProfile, ZosUssProfile, ...profileMetadata]),
            });
        });

        it("should refresh profile data for and merge tokens with base profile", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(
                createProfInfoMock([lpar1ProfileWithToken, lpar2ProfileWithToken, baseProfileWithToken])
            );
            await profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient);
            expect(profCache.allProfiles.length).toEqual(3);
            expect(profCache.allProfiles[0]).toMatchObject(lpar1ProfileWithToken);
            expect(profCache.allProfiles[1]).toMatchObject(lpar2Profile); // without token
            expect(profCache.allProfiles[2]).toMatchObject(baseProfileWithToken);
            expect(profCache.getAllTypes()).toEqual([...profileTypes, "ssh", "base"]);
        });

        it("should handle error when refreshing profile data", async () => {
            const fakeError = "Profile IO Error";
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockImplementation(() => {
                throw fakeError;
            });
            await expect(profCache.refresh(fakeApiRegister as unknown as Types.IApiRegisterClient)).rejects.toBe(fakeError);
            expect(profCache.allProfiles.length).toEqual(0);
            expect(profCache.getAllTypes().length).toEqual(0);
        });

        it("should remove old types from profilesByType and defaultProfileByType maps when reloading profiles", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([]));
            (profCache as any).profilesByType.set("base", { name: "someProf" as any });
            (profCache as any).defaultProfileByType.set("base", { name: "someProf" as any });
            const promise = profCache.refresh();
            expect((profCache as any).profilesByType.size).toBe(1);
            expect((profCache as any).defaultProfileByType.size).toBe(1);
            await promise;
            expect((profCache as any).profilesByType.size).toBe(0);
            expect((profCache as any).defaultProfileByType.size).toBe(0);
            expect((profCache as any).allProfiles.length).toBe(0);
            expect((profCache as any).allTypes).toEqual(["ssh", "base"]);
        });

        it("should not create duplicate profile types by running profCache.refresh()", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValueOnce(createProfInfoMock([]));
            vi.spyOn(profCache as any, "getAllProfileTypes").mockReturnValue(["ssh", "base"]);
            await profCache.refresh();
            expect((profCache as any).allTypes).toEqual(["ssh", "base"]);
        });
    });

    describe("validateAndParseUrl", () => {
        it("should successfully parse URL with default port", () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const result = profCache.validateAndParseUrl("https://example.com:443");
            expect(result).toMatchObject({
                valid: true,
                protocol: "https",
                host: "example.com",
                port: 443,
            });
        });

        it("should successfully parse URL with custom port", () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const result = profCache.validateAndParseUrl("https://example.com:8443");
            expect(result).toMatchObject({
                valid: true,
                protocol: "https",
                host: "example.com",
                port: 8443,
            });
        });

        it("should fail to parse invalid URL", () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const result = profCache.validateAndParseUrl("invalid URL");
            expect(result).toMatchObject({
                valid: false,
                protocol: null,
                host: null,
                port: null,
            });
        });
    });

    it("getNamesForType should return array of profile names for given type", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile, lpar2Profile]));
        const profileNames = await profCache.getNamesForType("zosmf");
        expect(profileNames).toEqual(["lpar1", "lpar2"]);
    });

    describe("updateBaseProfileFile Login/Logout", () => {
        const updProfile = { tokenType: "apimlAuthenticationToken", tokenValue: "tokenValue" };

        it("should update the base profile on login", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const mockProfInfo = createProfInfoMock([lpar1Profile, lpar2Profile]);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(mockProfInfo);
            await profCache.updateBaseProfileFileLogin(lpar1Profile as any, updProfile);

            expect(mockProfInfo.updateProperty).toHaveBeenCalledTimes(2);
        });
        it("should update the base profile on login", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            const mockProfInfo = createProfInfoMock([lpar1Profile, lpar2Profile]);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(mockProfInfo);
            await profCache.updateBaseProfileFileLogout(lpar1Profile as any);

            expect(mockProfInfo.updateKnownProperty).toHaveBeenCalledTimes(2);
        });
    });

    describe("fetchAllProfilesByType", () => {
        it("should return array of profile objects for given type", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile, lpar2Profile]));
            const profiles = await profCache.fetchAllProfilesByType("zosmf");
            expect(profiles.length).toBe(2);
            expect(profiles[0]).toMatchObject(lpar1Profile);
            expect(profiles[1]).toMatchObject(lpar2Profile);
        });

        it("should not remove token from service profile if base profile overrides it", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            (profCache as any).defaultProfileByType = new Map([["base", baseProfileWithToken]]);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1ProfileWithToken, lpar2ProfileWithToken]));
            const profiles = await profCache.fetchAllProfilesByType("zosmf");
            expect(profiles.length).toBe(2);
            expect(profiles[0].profile?.tokenType).toBe(lpar1ProfileWithToken.profile.tokenType);
            expect(profiles[0].profile?.tokenValue).toBe(lpar1ProfileWithToken.profile.tokenValue);
            expect(profiles[1].profile?.tokenType).toBe(lpar2ProfileWithToken.profile.tokenType);
            expect(profiles[1].profile?.tokenValue).toBe(lpar2ProfileWithToken.profile.tokenValue);
        });

        it("should return empty array for unknown profile type", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile]));
            const profiles = await profCache.fetchAllProfilesByType("zftp");
            expect(profiles.length).toBe(0);
        });
    });

    it("fetchAllProfiles should return array of profile objects for all types", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        (profCache as any).allTypes = ["zosmf", "zftp"];
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile, zftpProfile]));
        const profiles = await profCache.fetchAllProfiles();
        expect(profiles.length).toBe(2);
        expect(profiles[0]).toMatchObject(lpar1Profile);
        expect(profiles[1]).toMatchObject(zftpProfile);
    });

    describe("directLoad", () => {
        it("should return profile object if name and type match", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile]));
            const profile = await profCache.directLoad("zosmf", "lpar1");
            expect(profile).toMatchObject(lpar1Profile);
        });

        it("should not return profile if type not found", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile]));
            const profile = await profCache.directLoad("zftp", "lpar1");
            expect(profile).toBeUndefined();
        });

        it("should not return profile if name not found", async () => {
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile]));
            const profile = await profCache.directLoad("zosmf", "lpar2");
            expect(profile).toBeUndefined();
        });
    });

    describe("convertV1ProfToConfig", () => {
        it("rejects conversion before creating a locked configuration", async () => {
            const lock = vi.spyOn(ProfilesCache, "isConfigLocked").mockReturnValueOnce(true);
            const convert = vi.spyOn(imperative.ConvertV1Profiles, "convert");
            await expect(ProfilesCache.convertV1ProfToConfig(createProfInfoMock([lpar1Profile]))).rejects.toThrow("lockConfig");
            expect(convert).not.toHaveBeenCalled();
            lock.mockRestore();
        });

        it("Should convert v1 profiles to config file", async () => {
            const profInfo = createProfInfoMock([lpar1Profile]);
            vi.spyOn(imperative.ConvertV1Profiles, "convert").mockImplementationOnce(() => {
                return {
                    profilesConverted: { zosmf: ["profile1"] },
                    profilesFailed: {},
                    config: {},
                } as any;
            });
            await expect(ProfilesCache.convertV1ProfToConfig(profInfo)).resolves.not.toThrow();
        });
        it("Should convert v1 profiles to config file with profilesFailed", async () => {
            const profInfo = createProfInfoMock([lpar1Profile]);
            vi.spyOn(imperative.ConvertV1Profiles, "convert").mockImplementationOnce(() => {
                return {
                    profilesConverted: {},
                    profilesFailed: [{ name: ["profile2"], types: "zosmf", error: "Error converting" }],
                    config: {},
                } as any;
            });
            await expect(ProfilesCache.convertV1ProfToConfig(profInfo)).resolves.not.toThrow();
        });
        it("Should convert v1 profiles to config even if rename of profiles directory fails", async () => {
            vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
                throw new Error("Error renaming file");
            });
            const profInfo = createProfInfoMock([lpar1Profile]);
            vi.spyOn(imperative.ConvertV1Profiles, "convert").mockImplementationOnce(() => {
                return {
                    profilesConverted: {},
                    profilesFailed: [{ name: ["profile2"], types: "zosmf", error: "Error converting" }],
                    config: {},
                } as any;
            });
            await expect(ProfilesCache.convertV1ProfToConfig(profInfo)).resolves.not.toThrow();
        });
        it("Should reject if error thrown other than renaming profiles directory", async () => {
            const profInfo = createProfInfoMock([lpar1Profile]);
            vi.spyOn(imperative.ConvertV1Profiles, "convert").mockImplementationOnce(() => {
                throw new Error("Error converting config");
            });
            await expect(ProfilesCache.convertV1ProfToConfig(profInfo)).rejects.toThrow("Error converting config");
        });
    });

    describe("getProfileSessionWithVscProxy", () => {
        it("should return same session if no VSC proxy values", () => {
            const fakeSession = imperative.Session.createFromUrl(new URL("https://example.com"));
            vi.spyOn(VscSettings, "getVsCodeProxySettings").mockReturnValue(undefined as any);
            expect(ProfilesCache.getProfileSessionWithVscProxy(fakeSession)).toEqual(fakeSession);
        });
        it("should return updated session if VSC proxy values", () => {
            const fakeSession = imperative.Session.createFromUrl(new URL("https://example.com"));
            const proxyValues = {
                http_proxy: "fake.com",
                https_proxy: "fake.com",
                no_proxy: ["zowe.com"],
                proxy_authorization: null,
                proxy_strict_ssl: true,
            };
            fakeSession.ISession.proxy = proxyValues as any;
            vi.spyOn(VscSettings, "getVsCodeProxySettings").mockReturnValue(proxyValues as any);
            expect(ProfilesCache.getProfileSessionWithVscProxy(fakeSession)).toEqual(fakeSession);
        });
    });

    describe("isCertFileValid", () => {
        it("should return true with valid certificate file", () => {
            vi.spyOn(fs, "readFileSync");
            vi.spyOn(crypto, "X509Certificate").mockImplementationOnce(function () {
                return {
                    subject: "CN=Test",
                    fingerprint256: "mockedFingerprint",
                    validFrom: "2022-01-01",
                    validTo: `${new Date().getFullYear() + 1}-01-01`,
                };
            });
            const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger, __dirname);
            expect(profCache.isCertFileValid("mockedCertFilePath")).toBe(true);
        });
        it("should log invalid cert message and return false with invalid certificate file", () => {
            const logger = fakeLogger as unknown as imperative.Logger;
            vi.spyOn(fs, "readFileSync");
            vi.spyOn(crypto, "X509Certificate").mockImplementationOnce(function () {
                return {
                    subject: "CN=Test",
                    fingerprint256: "mockedFingerprint",
                    validFrom: "2022-01-01",
                    validTo: "2024-01-01",
                };
            });
            const profCache = new ProfilesCache(logger, __dirname);
            const response = profCache.isCertFileValid("mockedCertFilePath");
            expect(logger.error).toHaveBeenCalledWith("Certificate file mockedCertFilePath is outside its validity period.");
            expect(response).toBe(false);
        });
        it("should log caught error and return false if error thrown in try", () => {
            const logger = fakeLogger as unknown as imperative.Logger;
            const error = new Error("mocked error");
            vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
                throw error;
            });
            const profCache = new ProfilesCache(logger, __dirname);
            const response = profCache.isCertFileValid("mockedCertFilePath");
            expect(logger.error).toHaveBeenCalledWith(`Certificate file validation failed for mockedCertFilePath: ${error.message}`);
            expect(response).toBe(false);
        });
    });

    it("getProfileFromConfig should return profile attributes for given name", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([{ name: "lpar1", type: "zosmf" }]));
        const profAttrs = await profCache.getProfileFromConfig("lpar1");
        expect(profAttrs).toMatchObject({ profName: "lpar1", profType: "zosmf" });
    });

    it("getProfileFromConfig not return profile if name not found", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([{ name: "lpar1", type: "zosmf" }]));
        const profAttrs = await profCache.getProfileFromConfig("lpar2");
        expect(profAttrs).toBeUndefined();
    });

    it("getProfileFromConfig not return profile if type not found", async () => {
        const profCache = new ProfilesCache(fakeLogger as any);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([{ name: "lpar1", type: "zosmf" }]));
        const profAttrs = await profCache.getProfileFromConfig("lpar1", "zftp");
        expect(profAttrs).toBeUndefined();
    });

    it("getLoadedProfConfig should return profile object for given name", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile]));
        const profile = await profCache.getLoadedProfConfig("lpar1");
        expect(profile).toMatchObject(lpar1Profile);
    });

    it("getLoadedProfConfig should not return profile if name not found", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([{ name: "lpar1", type: "zosmf" }]));
        const profile = await profCache.getLoadedProfConfig("lpar2");
        expect(profile).toBeUndefined();
    });

    it("getLoadedProfConfig should not return profile if type not found", async () => {
        const profCache = new ProfilesCache(fakeLogger as any);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([{ name: "lpar1", type: "zosmf" }]));
        const profile = await profCache.getLoadedProfConfig("lpar1", "zftp");
        expect(profile).toBeUndefined();
    });

    it("getBaseProfile should find base profile if one exists", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profCache.allProfiles = [{ name: "my_base", type: "base" } as imperative.IProfileLoaded];
        expect(profCache.getBaseProfile()?.type).toBe("base");
    });

    it("getBaseProfile should return undefined if base profile not found", () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        profCache.allProfiles = [{ name: "lpar1", type: "zosmf" } as imperative.IProfileLoaded];
        expect(profCache.getBaseProfile()).toBeUndefined();
    });

    it("fetchBaseProfile should return base profile object", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([baseProfile]));
        const profile = await profCache.fetchBaseProfile();
        expect(profile).toMatchObject(baseProfile);
    });

    it("fetchBaseProfile should return typeless profile if base profile not found", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([]));
        const profile = await profCache.fetchBaseProfile("lpar1.zosmf");
        expect(profile).toMatchObject({ name: "lpar1", type: "base" });
    });

    it("fetchBaseProfile should return typeless profile if base profile does not contain token value", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([baseProfile]));
        const profile = await profCache.fetchBaseProfile("lpar1.zosmf");
        expect(profile).toMatchObject({ name: "lpar1", type: "base" });
    });

    it("fetchBaseProfile should return base profile if it contains token value", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        const profInfoMock = createProfInfoMock([baseProfile]);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(profInfoMock);
        mocked(profInfoMock.getTeamConfig().api.secure.securePropsForProfile).mockReturnValue(["tokenValue"]);
        const profile = await profCache.fetchBaseProfile("lpar1.zosmf");
        expect(profile).toMatchObject(baseProfile);
    });

    it("fetchBaseProfile should return typeless profile up one level if it contains token value", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        const profInfoMock = createProfInfoMock([]);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(profInfoMock);
        mocked(profInfoMock.getTeamConfig().api.secure.secureFields).mockReturnValue(["sysplex1.properties.tokenValue"]);
        const profile = await profCache.fetchBaseProfile("sysplex1.lpar1.zosmf");
        expect(profile).toMatchObject({ name: "sysplex1", type: "base" });
    });

    it("fetchBaseProfile should return undefined if base profile not found", async () => {
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(createProfInfoMock([lpar1Profile]));
        const profile = await profCache.fetchBaseProfile();
        expect(profile).toBeUndefined();
    });

    it("isCredentialsSecured should invoke ProfileInfo API", async () => {
        const isSecuredMock = vi.fn().mockReturnValue(false).mockReturnValueOnce(true);
        const profCache = new ProfilesCache(fakeLogger as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue({ isSecured: isSecuredMock } as unknown as imperative.ProfileInfo);
        expect(await profCache.isCredentialsSecured()).toBe(true);
        expect(await profCache.isCredentialsSecured()).toBe(false);
    });

    it("isCredentialsSecured should handle errors from ProfileInfo API", async () => {
        const profCache = new ProfilesCache({ error: vi.fn() } as unknown as imperative.Logger);
        vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
        expect(await profCache.isCredentialsSecured()).toBe(true);
        expect((profCache as any).log.error).toHaveBeenCalledTimes(1);
    });

    describe("promptCertificate", () => {
        it("should set up options related to certificates", async () => {
            const profCache = new ProfilesCache({ error: vi.fn() } as unknown as imperative.Logger);
            const profInfoMock = createProfInfoMock([baseProfile]);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(profInfoMock);
            const options: CertificatePromptOptions = {
                openDialogOptions: {},
                profile: {
                    profile: {
                        cert: "",
                        certKey: "",
                    },
                } as any,
            };

            const expectedCertPath = "/my/wonderful/cert.pem";
            const expectedCertKeyPath = "/my/cool/cert/key.pem";
            vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue({
                cert: expectedCertPath,
                certKey: expectedCertKeyPath,
                action: "save", // mock the user clicking the save button
            });

            await profCache.promptCertificate(options);
            expect(profInfoMock.updateProperty).toHaveBeenCalledWith(expect.objectContaining({ property: "certFile", value: expectedCertPath }));
            expect(profInfoMock.updateProperty).toHaveBeenCalledWith(
                expect.objectContaining({ property: "certKeyFile", value: expectedCertKeyPath })
            );
        });

        it("should not modify the profile if the user does not choose the save action", async () => {
            const profCache = new ProfilesCache({ error: vi.fn() } as unknown as imperative.Logger);
            const profInfoMock = createProfInfoMock([baseProfile]);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(profInfoMock);
            const options: CertificatePromptOptions = {
                openDialogOptions: {},
                profile: {
                    profile: {
                        cert: "",
                        certKey: "",
                    },
                } as any,
            };

            const expectedCertPath = "/my/wonderful/cert.pem";
            const expectedCertKeyPath = "/my/cool/cert/key.pem";
            vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue({
                cert: expectedCertPath,
                certKey: expectedCertKeyPath,
                action: "login",
            });

            await profCache.promptCertificate(options);
            expect(profInfoMock.updateProperty).not.toHaveBeenCalled();
        });

        it("should return early if no profile is passed", async () => {
            const profCache = new ProfilesCache({ error: vi.fn() } as unknown as imperative.Logger);
            const profInfoMock = createProfInfoMock([baseProfile]);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(profInfoMock);
            const options: CertificatePromptOptions = {
                openDialogOptions: {},
                profile: undefined,
            };
            vi.spyOn(vscode.commands, "executeCommand");

            await profCache.promptCertificate(options);
            expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
            expect(profInfoMock.updateProperty).not.toHaveBeenCalled();
        });
    });
    describe("getCommandArgs", () => {
        it("should build command arguments from the loaded profile's properties", () => {
            const profile = {
                name: "lpar1",
                type: "zosmf",
                profile: { host: "fake.host", port: 443, user: "fakeUser" },
            } as imperative.IProfileLoaded;
            expect(ProfilesCache.getCommandArgs(profile)).toEqual({ $0: "zowe", _: [""], host: "fake.host", port: 443, user: "fakeUser" });
        });

        it("should return only the default arguments if the profile has no properties", () => {
            expect(ProfilesCache.getCommandArgs({ name: "lpar1", type: "zosmf" } as imperative.IProfileLoaded)).toEqual({ $0: "zowe", _: [""] });
        });

        it("should return only the default arguments if the profile is undefined", () => {
            expect(ProfilesCache.getCommandArgs(undefined as unknown as imperative.IProfileLoaded)).toEqual({ $0: "zowe", _: [""] });
        });
    });

    describe("isUsingApiml", () => {
        let profCache: ProfilesCache;

        beforeAll(() => {
            profCache = new ProfilesCache({ error: vi.fn() } as unknown as imperative.Logger);

            profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded];
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getCommonApi: () => {
                    return {
                        getSession: (p) => new imperative.Session({ ...p.profile, hostname: p.profile.host }),
                    };
                },
            } as any);
        });
        it("Should return true if the session's isUsingApiml method returns true", () => {
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(
                profCache.isUsingApiml({
                    ...lpar1Profile,
                    profile: {
                        ...lpar1Profile.profile,
                        allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC,
                    },
                } as any)
            ).toBe(true);
        });
        it("Should return  false if the session has no allowedLoginMethod", () => {
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(profCache.isUsingApiml(lpar1Profile.name)).toBe(false);
        });
    });

    describe("getApimlDecision", () => {
        let profCache: ProfilesCache;

        beforeAll(() => {
            profCache = new ProfilesCache({ error: vi.fn(), debug: vi.fn() } as unknown as imperative.Logger);
            profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded];
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getCommonApi: () => {
                    return {
                        getSession: (p) => new imperative.Session({ ...p.profile, hostname: p.profile.host }),
                    };
                },
            } as any);
        });

        it("Should return true for extenders without registered getSession API", () => {
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getCommonApi: () => {
                    return {
                        getSession: null,
                    };
                },
            } as any);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(
                profCache.getApimlDecision({
                    ...lpar1Profile,
                    profile: {
                        ...lpar1Profile.profile,
                        allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC,
                    },
                } as any).usingApiml
            ).toBe(true);
            expect((profCache as any).log.debug).toHaveBeenCalledOnce();
        });

        it("Should return true for extenders without registered getSession API", () => {
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getCommonApi: () => {
                    return {
                        getSession: null,
                    };
                },
            } as any);
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(
                profCache.getApimlDecision({
                    ...lpar1Profile,
                    profile: {
                        ...lpar1Profile.profile,
                        allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC,
                    },
                } as any).usingApiml
            ).toBe(true);
            expect((profCache as any).log.debug).toHaveBeenCalledOnce();
        });

        it("Should return true if the session's getApimlDecision method returns true", () => {
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(
                profCache.getApimlDecision({
                    ...lpar1Profile,
                    profile: {
                        ...lpar1Profile.profile,
                        allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC,
                    },
                } as any).usingApiml
            ).toBe(true);
        });
        it("Should return  false if the session has no allowedLoginMethod", () => {
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(profCache.getApimlDecision(lpar1Profile.name).usingApiml).toBe(false);
        });
    });

    describe("getAllowedLoginMethod", () => {
        let profCache: ProfilesCache;

        beforeAll(() => {
            profCache = new ProfilesCache({ error: vi.fn(), debug: vi.fn() } as unknown as imperative.Logger);
            profCache.allProfiles = [lpar1Profile as imperative.IProfileLoaded];
            vi.spyOn(ZoweVsCodeExtension, "getZoweExplorerApi").mockReturnValue({
                getCommonApi: () => {
                    return {
                        getSession: (p) => new imperative.Session({ ...p.profile, hostname: p.profile.host }),
                    };
                },
            } as any);
        });
        it("Should return the profile's allowedLoginMethod if it is valid", () => {
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(
                profCache.getAllowedLoginMethod({
                    ...lpar1Profile,
                    profile: {
                        ...lpar1Profile.profile,
                        allowedLoginMethod: imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC,
                    },
                } as any)
            ).toBe(imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC);
        });
        it("Should return prompt if the value is invalid", () => {
            vi.spyOn(profCache, "getProfileInfo").mockResolvedValue(undefined as unknown as imperative.ProfileInfo);
            expect(
                profCache.getAllowedLoginMethod({
                    ...lpar1Profile,
                    profile: {
                        ...lpar1Profile.profile,
                        allowedLoginMethod: "Glorblintine",
                    },
                } as any)
            ).toBe(imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT);
        });
    });
});
