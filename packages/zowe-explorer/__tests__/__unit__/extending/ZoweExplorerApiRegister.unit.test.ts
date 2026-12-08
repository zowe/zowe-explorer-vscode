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
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import { imperative, MainframeInteraction, ZoweExplorerZosmf, ZoweScheme } from "@zowe/zowe-explorer-api";
import { WorkspaceTrustFlag } from "../../../src/configuration/WorkspaceTrustFlag";
import { ZoweExplorerApiRegister } from "../../../src/extending/ZoweExplorerApiRegister";
import { createInstanceOfProfile, createValidIProfile } from "../../__mocks__/mockCreators/shared";
import { ZoweExplorerExtender } from "../../../src/extending/ZoweExplorerExtender";
import { DatasetFSProvider } from "../../../src/trees/dataset/DatasetFSProvider";
import { JobFSProvider } from "../../../src/trees/job/JobFSProvider";
import { UssFSProvider } from "../../../src/trees/uss/UssFSProvider";

class MockUssApi1 implements MainframeInteraction.IUss {
    public profile?: imperative.IProfileLoaded;
    public getProfileTypeName(): string {
        return "api1typename";
    }
    public fileList(_ussFilePath: string): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public copy(_outputPath: string, _options?: Omit<object, "request">): Promise<Buffer> {
        throw new Error("Method not implemented.");
    }
    public isFileTagBinOrAscii(_ussFilePath: string): Promise<boolean> {
        throw new Error("Method not implemented.");
    }
    public getContents(_ussFilePath: string, _options: zosfiles.IDownloadOptions): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public putContents(
        _inputFilePath: string,
        _ussFilePath: string,
        _binary?: boolean,
        _localEncoding?: string,
        _etag?: string,
        _returnEtag?: boolean
    ): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public putContent(_inputFilePath: string, _ussFilePath: string, _options: zosfiles.IUploadOptions): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public uploadDirectory(
        _inputDirectoryPath: string,
        _ussDirectoryPath: string,
        _options: zosfiles.IUploadOptions
    ): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public create(_ussPath: string, _type: string, _mode?: string): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public delete(_ussPath: string, _recursive?: boolean): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public rename(_currentUssPath: string, _newUssPath: string): Promise<zosfiles.IZosFilesResponse> {
        throw new Error("Method not implemented.");
    }
    public getSession(_profile?: imperative.IProfileLoaded): imperative.Session {
        throw new Error("Method not implemented.");
    }
    public getStatus?(_profile?: imperative.IProfileLoaded): Promise<string> {
        throw new Error("Method not implemented.");
    }
    public getTokenTypeName?(): string {
        throw new Error("Method not implemented.");
    }
    public login?(_session: imperative.Session): Promise<string> {
        throw new Error("Method not implemented.");
    }
    public logout?(_session: imperative.Session): Promise<string> {
        throw new Error("Method not implemented.");
    }
}

class MockUssApi2 extends MockUssApi1 {}

function createGlobalMocks() {
    const newMocks = {
        registry: ZoweExplorerApiRegister.getInstance(),
        testProfile: createValidIProfile(),
        mockGetInstance: vi.fn(),
        profiles: null,
    };
    newMocks.profiles = createInstanceOfProfile(newMocks.testProfile);
    newMocks.profiles.getDefaultProfile.mockReturnValue({
        name: "sestest",
        profile: {
            host: "host.com",
            user: "fake",
            password: "fake",
            rejectUnauthorized: true,
            protocol: "https",
        },
        type: "zosmf",
        message: "",
        failNotFound: false,
    });

    return newMocks;
}
afterEach(() => {
    vi.resetAllMocks();
});

describe("ZoweExplorerApiRegister unit testing", () => {
    describe("workspace not trusted", () => {
        const withTrustState = (state: boolean, callback: () => void): void => {
            WorkspaceTrustFlag.set(state);
            try {
                callback();
            } finally {
                WorkspaceTrustFlag.set(true);
            }
        };

        it("returns a disabled API whose members throw a descriptive error", () => {
            const globalMocks = createGlobalMocks();
            const defaultProfile = globalMocks.profiles.getDefaultProfile();
            withTrustState(false, () => {
                const api = globalMocks.registry.getUssApi(defaultProfile);
                expect(() => api.getContents("/u/user/file", {} as zosfiles.IDownloadSingleOptions)).toThrow(/Zowe Explorer is disabled/);
            });
        });

        it("fails closed for every API getter", () => {
            const globalMocks = createGlobalMocks();
            const defaultProfile = globalMocks.profiles.getDefaultProfile();
            withTrustState(false, () => {
                for (const getter of ["getUssApi", "getMvsApi", "getJesApi", "getCommandApi", "getCommonApi"] as const) {
                    const api = globalMocks.registry[getter](defaultProfile);
                    expect(() => api.getSession()).toThrow(/Zowe Explorer is disabled/);
                }
            });
        });

        it("disables API instances obtained before trust was revoked", () => {
            const globalMocks = createGlobalMocks();
            const defaultProfile = globalMocks.profiles.getDefaultProfile();
            const apis = (["getUssApi", "getMvsApi", "getJesApi", "getCommandApi", "getCommonApi"] as const).map((getter) =>
                globalMocks.registry[getter](defaultProfile)
            );
            withTrustState(false, () => {
                for (const api of apis) {
                    expect(() => api.getSession()).toThrow(/Zowe Explorer is disabled/);
                    // data members stay readable
                    expect(api.profile).toBe(defaultProfile);
                }
            });
            // trust restored: the same instances work again
            for (const api of apis) {
                expect(typeof api.getSession).toBe("function");
            }
        });

        it("does not evaluate side-effectful property getters while untrusted", () => {
            const globalMocks = createGlobalMocks();
            const defaultProfile = globalMocks.profiles.getDefaultProfile();
            // Mirrors zowex's SshCommonApi: reading `client` CONNECTS. While gated, the gate
            // must refuse the property access itself - evaluating the getter to inspect the
            // result would already have fired the side effect.
            const sideEffect = vi.fn();
            class SshLikeApi extends ZoweExplorerZosmf.UssApi {
                public get client(): object {
                    sideEffect();
                    return {};
                }
            }
            globalMocks.registry.registerUssApi(new SshLikeApi());
            const api = globalMocks.registry.getUssApi(defaultProfile) as unknown as { client: object; profile: unknown };
            withTrustState(false, () => {
                expect(() => api.client).toThrow(/Zowe Explorer is disabled/);
                expect(sideEffect).not.toHaveBeenCalled();
                // plain data members stay readable while gated
                expect(api.profile).toBe(defaultProfile);
            });
            // trusted again: the getter works normally through the same reference
            expect(api.client).toBeDefined();
            expect(sideEffect).toHaveBeenCalledTimes(1);
        });

        it("still allows extenders to register API implementations", () => {
            const globalMocks = createGlobalMocks();
            withTrustState(false, () => {
                expect(() => globalMocks.registry.registerUssApi(new ZoweExplorerZosmf.UssApi())).not.toThrow();
            });
        });

        it("returns the real extender API so extender activation flows keep working", () => {
            const globalMocks = createGlobalMocks();
            withTrustState(false, () => {
                expect(globalMocks.registry.getExplorerExtenderApi()).toBe(ZoweExplorerExtender.getInstance());
            });
        });
    });

    it("registers an API only once per profile type", () => {
        const globalMocks = createGlobalMocks();
        const defaultProfile = globalMocks.profiles.getDefaultProfile();

        const defaultUssApi = globalMocks.registry.getUssApi(defaultProfile);
        globalMocks.registry.registerUssApi(new ZoweExplorerZosmf.UssApi());
        const anotherUssApiInstance = globalMocks.registry.getUssApi(defaultProfile);
        expect(anotherUssApiInstance).toEqual(defaultUssApi);

        const defaultMvsApi = globalMocks.registry.getMvsApi(defaultProfile);
        globalMocks.registry.registerMvsApi(new ZoweExplorerZosmf.MvsApi());
        const anotherMvsApiInstance = globalMocks.registry.getMvsApi(defaultProfile);
        expect(anotherMvsApiInstance).toEqual(defaultMvsApi);

        const defaultJesApi = globalMocks.registry.getJesApi(defaultProfile);
        globalMocks.registry.registerJesApi(new ZoweExplorerZosmf.JesApi());
        const anotherJesApiInstance = globalMocks.registry.getJesApi(defaultProfile);
        expect(anotherJesApiInstance).toEqual(defaultJesApi);
    });

    it("registers multiple API instances in parallel", async () => {
        const globalMocks = createGlobalMocks();
        const mockRefresh = vi.fn((): Promise<void> => {
            return new Promise((resolve) => resolve());
        });
        const profilesForValidation = { status: "active", name: "fake" };
        Object.defineProperty(ZoweExplorerExtender.prototype, "getProfilesCache", {
            value: vi.fn(() => {
                return {
                    refresh: mockRefresh,
                    checkCurrentProfile: vi.fn(() => {
                        return profilesForValidation;
                    }),
                    validateProfiles: vi.fn(),
                    getProfiles: vi.fn(() => []),
                };
            }),
        });

        const api1 = new MockUssApi1();
        const api2 = new MockUssApi2();

        globalMocks.registry.registerUssApi(api1);
        await globalMocks.registry.getExplorerExtenderApi().reloadProfiles();
        globalMocks.registry.registerUssApi(api2);
        await globalMocks.registry.getExplorerExtenderApi().reloadProfiles();

        expect(mockRefresh.mock.calls.length).toBe(2);
    });

    it("throws errors when registering invalid APIs", () => {
        const globalMocks = createGlobalMocks();
        const api1 = new MockUssApi1();
        const mockGetProfileTypeName = vi.fn(() => undefined);
        api1.getProfileTypeName = mockGetProfileTypeName;
        expect(() => {
            globalMocks.registry.registerUssApi(api1);
        }).toThrow();
        expect(() => {
            globalMocks.registry.registerUssApi(undefined);
        }).toThrow();

        const mvsApi = new ZoweExplorerZosmf.MvsApi();
        mvsApi.getProfileTypeName = mockGetProfileTypeName;
        expect(() => {
            globalMocks.registry.registerMvsApi(mvsApi);
        }).toThrow();
        expect(() => {
            globalMocks.registry.registerMvsApi(undefined);
        }).toThrow();

        const jesApi = new ZoweExplorerZosmf.JesApi();
        jesApi.getProfileTypeName = mockGetProfileTypeName;
        expect(() => {
            globalMocks.registry.registerJesApi(jesApi);
        }).toThrow();
        expect(() => {
            globalMocks.registry.registerJesApi(undefined);
        }).toThrow();
    });

    it("throws errors when invalid APIs requested", () => {
        const globalMocks = createGlobalMocks();
        const invalidProfile = {
            type: "invalid_profile_type",
        } as imperative.IProfileLoaded;
        expect(() => {
            globalMocks.registry.getUssApi(undefined);
        }).toThrow();
        expect(() => {
            globalMocks.registry.getMvsApi(undefined);
        }).toThrow();
        expect(() => {
            globalMocks.registry.getJesApi(undefined);
        }).toThrow();
        expect(() => {
            ZoweExplorerApiRegister.getCommonApi(invalidProfile);
        }).toThrow("Internal error: Tried to call a non-existing Common API in API register: invalid_profile_type");
        expect(() => {
            ZoweExplorerApiRegister.getCommandApi(invalidProfile);
        }).toThrow("Internal error: Tried to call a non-existing Command API in API register: invalid_profile_type");
    });

    it("returns an API extender instance for getExplorerExtenderApi()", () => {
        const explorerExtenderApiSpy = vi.spyOn(ZoweExplorerApiRegister.getInstance(), "getExplorerExtenderApi");
        ZoweExplorerApiRegister.getExplorerExtenderApi();
        expect(explorerExtenderApiSpy).toHaveBeenCalled();
    });

    it("provides access to the common api for a profile registered to any api regsitry", () => {
        const globalMocks = createGlobalMocks();
        const defaultProfile = globalMocks.profiles.getDefaultProfile();
        const ussApi = ZoweExplorerApiRegister.getUssApi(defaultProfile);
        const profileUnused: imperative.IProfileLoaded = {
            name: "profileUnused",
            profile: {
                user: undefined,
                password: undefined,
            },
            type: "zftp",
            message: "",
            failNotFound: false,
        };

        expect(ZoweExplorerApiRegister.getCommonApi(defaultProfile)).toEqual(ussApi);
        expect(ZoweExplorerApiRegister.getCommonApi(defaultProfile).getProfileTypeName()).toEqual(defaultProfile.type);
        expect(() => {
            ZoweExplorerApiRegister.getCommonApi(profileUnused);
        }).toThrow();
    });

    it("provides access to the callback defined by the extender if available", () => {
        Object.defineProperty(ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter, "event", {
            value: {},
            configurable: true,
        });
        expect(ZoweExplorerApiRegister.getInstance().onProfilesUpdate).toEqual({});
    });

    it("provides access to the onVaultUpdate callback defined by the extender if available", () => {
        Object.defineProperty(ZoweExplorerApiRegister.getInstance().onVaultUpdateEmitter, "event", {
            value: {},
            configurable: true,
        });
        expect(ZoweExplorerApiRegister.getInstance().onVaultUpdate).toEqual({});
    });

    it("provides access to the onCredMgrUpdate callback defined by the extender if available", () => {
        Object.defineProperty(ZoweExplorerApiRegister.getInstance().onCredMgrUpdateEmitter, "event", {
            value: {},
            configurable: true,
        });
        expect(ZoweExplorerApiRegister.getInstance().onCredMgrUpdate).toEqual({});
    });

    it("provides access to the callback defined by the extender if available", () => {
        Object.defineProperty(ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter, "event", {
            value: {},
            configurable: true,
        });
        expect(ZoweExplorerApiRegister.getInstance().onProfilesUpdate).toEqual({});
    });

    it("provides access to the onProfileValidated event", () => {
        Object.defineProperty(ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter, "event", {
            value: {},
            configurable: true,
        });
        expect(ZoweExplorerApiRegister.getInstance().onProfileValidated).toEqual({});
    });

    it("provides access to the onProfileInvalidated event", () => {
        Object.defineProperty(ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter, "event", {
            value: {},
            configurable: true,
        });
        expect(ZoweExplorerApiRegister.getInstance().onProfileInvalidated).toEqual({});
    });

    it("provides access to the onProfileHidden event", () => {
        Object.defineProperty(ZoweExplorerApiRegister.getInstance().onProfileHiddenEmitter, "event", {
            value: {},
            configurable: true,
        });
        expect(ZoweExplorerApiRegister.getInstance().onProfileHidden).toEqual({});
    });

    it("provides access to the appropriate event for onResourceChanged", () => {
        ZoweExplorerApiRegister.addFileSystemEvent(ZoweScheme.DS, DatasetFSProvider.instance.onDidChangeFile);
        expect(ZoweExplorerApiRegister.onResourceChanged(ZoweScheme.DS)).toBe(DatasetFSProvider.instance.onDidChangeFile);
    });

    it("provides access to the onUssChanged event", () => {
        ZoweExplorerApiRegister.addFileSystemEvent(ZoweScheme.USS, UssFSProvider.instance.onDidChangeFile);
        expect(ZoweExplorerApiRegister.onResourceChanged(ZoweScheme.USS)).toBe(UssFSProvider.instance.onDidChangeFile);
    });

    it("provides access to the onJobChanged event", () => {
        ZoweExplorerApiRegister.addFileSystemEvent(ZoweScheme.Jobs, JobFSProvider.instance.onDidChangeFile);
        expect(ZoweExplorerApiRegister.onResourceChanged(ZoweScheme.Jobs)).toBe(JobFSProvider.instance.onDidChangeFile);
    });

    it("allows access to the DataSetAttributesProvider instance", () => {
        const ZEApiRegister = ZoweExplorerApiRegister.getInstance();
        expect(ZEApiRegister.getDataSetAttrProvider()).toBeDefined();
    });

    describe("getFileApi", () => {
        it("returns the same object on repeated calls (memoized)", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            expect(register.getFileApi()).toBe(register.getFileApi());
        });

        it("getEncodingForUri returns entry.encoding (auto-detected) ahead of encodingMap for a DS URI", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            const uri = vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/profile/DATA.SET" });
            const entryEncoding = { kind: "binary" } as const;
            const mapEncoding = { kind: "other", codepage: "IBM-1047" } as const;
            DatasetFSProvider.instance.encodingMap[uri.path] = mapEncoding;
            vi.spyOn(DatasetFSProvider.instance, "getEncodingForFile").mockReturnValueOnce(entryEncoding);
            expect(register.getFileApi().getEncodingForUri(uri)).toBe(entryEncoding);
            delete DatasetFSProvider.instance.encodingMap[uri.path];
        });

        it("getEncodingForUri falls back to encodingMap when getEncodingForFile throws (uncached URI)", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            const uri = vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/profile/DATA.SET" });
            const expected = { kind: "other", codepage: "IBM-1047" } as const;
            DatasetFSProvider.instance.encodingMap[uri.path] = expected;
            vi.spyOn(DatasetFSProvider.instance, "getEncodingForFile").mockImplementationOnce(() => {
                throw new Error("FileNotFound");
            });
            expect(register.getFileApi().getEncodingForUri(uri)).toBe(expected);
            delete DatasetFSProvider.instance.encodingMap[uri.path];
        });

        it("getEncodingForUri returns encodingMap value when entry.encoding is undefined for a DS URI", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            const uri = vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/profile/DATA.SET" });
            const expected = { kind: "other", codepage: "IBM-1047" } as const;
            DatasetFSProvider.instance.encodingMap[uri.path] = expected;
            vi.spyOn(DatasetFSProvider.instance, "getEncodingForFile").mockReturnValueOnce(undefined);
            expect(register.getFileApi().getEncodingForUri(uri)).toBe(expected);
            delete DatasetFSProvider.instance.encodingMap[uri.path];
        });

        it("getEncodingForUri returns encoding from UssFSProvider for a USS URI", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            const uri = vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/profile/u/user/file.txt" });
            const expected = { kind: "other", codepage: "IBM-037" } as const;
            UssFSProvider.instance.encodingMap[uri.path] = expected;
            vi.spyOn(UssFSProvider.instance, "getEncodingForFile").mockReturnValueOnce(undefined);
            expect(register.getFileApi().getEncodingForUri(uri)).toBe(expected);
            delete UssFSProvider.instance.encodingMap[uri.path];
        });

        it("getEncodingForUri returns undefined for an unknown scheme", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            const uri = vscode.Uri.from({ scheme: "unknown", path: "/some/path" });
            expect(register.getFileApi().getEncodingForUri(uri)).toBeUndefined();
        });

        it("getEncodingForUri returns encoding from JobFSProvider for a Jobs URI", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            const uri = vscode.Uri.from({ scheme: ZoweScheme.Jobs, path: "/profile/JOB00001/spool" });
            const expected = { kind: "other", codepage: "IBM-1047" } as const;
            JobFSProvider.instance.encodingMap[uri.path] = expected;
            vi.spyOn(JobFSProvider.instance, "getEncodingForFile").mockReturnValueOnce(undefined);
            expect(register.getFileApi().getEncodingForUri(uri)).toBe(expected);
            delete JobFSProvider.instance.encodingMap[uri.path];
        });

        it("notifyFileChanged delegates to doNotifyFileChanged", () => {
            const register = ZoweExplorerApiRegister.getInstance();
            const uri = vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/profile/DATA.SET" });
            const doNotifySpy = vi.spyOn(ZoweExplorerApiRegister, "doNotifyFileChanged").mockImplementation(() => {});
            register.getFileApi().notifyFileChanged(uri);
            expect(doNotifySpy).toHaveBeenCalledWith(uri);
        });

        describe("doNotifyFileChanged", () => {
            it("invalidates the cache and fires a Changed event for a known scheme", () => {
                const uri = vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/profile/DATA.SET" });
                const invalidateSpy = vi.spyOn(DatasetFSProvider.instance, "invalidateCache").mockImplementation(() => {});
                const fireSoonSpy = vi.spyOn(DatasetFSProvider.instance, "fireSoon").mockImplementation(() => {});
                ZoweExplorerApiRegister.doNotifyFileChanged(uri);
                expect(invalidateSpy).toHaveBeenCalledWith(uri);
                expect(fireSoonSpy).toHaveBeenCalledWith({ type: vscode.FileChangeType.Changed, uri });
            });

            it("does nothing for an unknown scheme", () => {
                const uri = vscode.Uri.from({ scheme: "unknown", path: "/some/path" });
                const invalidateSpy = vi.spyOn(DatasetFSProvider.instance, "invalidateCache").mockImplementation(() => {});
                ZoweExplorerApiRegister.doNotifyFileChanged(uri);
                expect(invalidateSpy).not.toHaveBeenCalled();
            });
        });
    });
});
