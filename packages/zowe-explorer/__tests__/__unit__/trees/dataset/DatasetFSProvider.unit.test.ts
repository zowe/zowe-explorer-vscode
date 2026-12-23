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

import { Mock, MockInstance } from "vitest";
import { Disposable, FilePermission, FileSystemError, FileType, TextEditor, Uri } from "vscode";
import * as vscode from "vscode";
import { createIProfile } from "../../../__mocks__/mockCreators/shared";
import {
    AuthCancelledError,
    AuthHandler,
    DirEntry,
    DsEntry,
    DsEntryMetadata,
    DsType,
    FileEntry,
    FilterEntry,
    FsAbstractUtils,
    FsDatasetsUtils,
    Gui,
    imperative,
    PdsEntry,
    Types,
    ZoweExplorerApiType,
    ZoweScheme,
    ConflictViewSelection,
} from "@zowe/zowe-explorer-api";
import { MockedProperty } from "../../../__mocks__/mockUtils";
import { DatasetFSProvider } from "../../../../src/trees/dataset/DatasetFSProvider";
import { ReadOnlyManagement } from "../../../../src/management/ReadOnlyManagement";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { Profiles } from "../../../../src/configuration/Profiles";
import { AuthUtils } from "../../../../src/utils/AuthUtils";
import * as path from "path";
import { ZoweLogger } from "../../../../src/tools/ZoweLogger";
import { ProfilesUtils } from "../../../../src/utils/ProfilesUtils";
import { DeferredPromise } from "@zowe/imperative";

import dayjsPkg from "dayjs";
const dayjs = "default" in dayjsPkg ? dayjsPkg.default : dayjsPkg;

let testProfile: ReturnType<typeof createIProfile>;
let testEntries: {
    ps: DsEntry;
    pds: PdsEntry;
    pdsMember: DsEntry;
    vsam: DsEntry;
    session: FilterEntry;
};

type TestUris = Record<string, Readonly<Uri>>;
const testUris: TestUris = {
    ps: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS" }),
    pds: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" }),
    pdsMember: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS/MEMBER1" }),
    session: Uri.from({ scheme: ZoweScheme.DS, path: "/sestest" }),
};

describe("DatasetFSProvider", () => {
    let mockedProperty: MockedProperty;
    beforeEach(() => {
        testProfile = createIProfile();
        testProfile.profile.password = "fake";
        testEntries = {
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
            vsam: {
                ...new DsEntry("USER.DATA.PS", false),
                metadata: new DsEntryMetadata({
                    profile: testProfile,
                    path: "/USER.DATA.PS",
                }),
                isMember: false,
                stats: { vol: "*VSAM*" } as unknown as Types.DatasetStats,
            } as DsEntry,
            session: {
                ...new FilterEntry("sestest"),
                metadata: {
                    profile: testProfile,
                    path: "/",
                },
            },
        };

        vi.restoreAllMocks();
        mockedProperty = new MockedProperty(Profiles, "getInstance", {
            value: vi.fn().mockReturnValue({
                loadNamedProfile: vi.fn().mockReturnValue(testProfile),
                allProfiles: [],
                getProfileFromConfig: vi.fn(),
            } as any),
        });
        vi.spyOn(ProfilesUtils, "awaitExtenderType").mockImplementation((() => undefined) as any);
        DatasetFSProvider.instance.requestCache.clear();
        Object.defineProperty(vscode.window, "visibleTextEditors", {
            get: () => [],
            configurable: true,
        });
    });

    afterAll(() => {
        delete (vscode.window as any).visibleTextEditors;
        mockedProperty[Symbol.dispose]();
    });

    describe("createDirectory", () => {
        it("creates a directory for a session entry", () => {
            const fakeRoot = { ...(DatasetFSProvider.instance as any).root };
            const rootMock = new MockedProperty(DatasetFSProvider.instance, "root", undefined, fakeRoot);
            DatasetFSProvider.instance.createDirectory(testUris.session);
            expect(fakeRoot.entries.has("sestest")).toBe(true);
            rootMock[Symbol.dispose]();
        });

        it("creates a directory for a PDS entry", () => {
            const fakeSessionEntry = new FilterEntry("sestest");
            fakeSessionEntry.metadata = testEntries.session.metadata;
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakeSessionEntry);
            DatasetFSProvider.instance.createDirectory(testUris.pds);
            expect(fakeSessionEntry.entries.has("USER.DATA.PDS")).toBe(true);
        });

        it("throws an error when attempting to create a directory inside a PDS", () => {
            const fakePdsEntry = new PdsEntry("USER.DATA.PDS");
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakePdsEntry);
            expect(() => DatasetFSProvider.instance.createDirectory(testUris.pdsMember)).toThrow(
                "Folders cannot be created inside a Partitioned Data Set."
            );
            expect(fakePdsEntry.entries.size).toBe(0);
        });
    });

    describe("_getInfoFromUri", () => {
        it("returns '/' as the path for a root (session) URI", () => {
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                profile: testProfile,
                isRoot: true,
                slashAfterProfilePos: -1,
                profileName: "sestest",
            });
            const info = (DatasetFSProvider.instance as any)._getInfoFromUri(testUris.session);
            expect(info.path).toBe("/");
        });

        it("returns the path after the profile name for a non-root URI", () => {
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: 8,
                profileName: "sestest",
            });
            const info = (DatasetFSProvider.instance as any)._getInfoFromUri(testUris.pds);
            expect(info.path).toBe("/USER.DATA.PDS");
        });
    });

    describe("createEntry", () => {
        it("creates a PDS entry", () => {
            const fakeSessionEntry = new FilterEntry("sestest");
            fakeSessionEntry.metadata = testEntries.session.metadata;
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakeSessionEntry);
            const entry = DatasetFSProvider.instance.createEntry(testUris.pds, DsType.Pds);
            expect(entry).toBeInstanceOf(PdsEntry);
            expect(entry.name).toBe("USER.DATA.PDS");
            expect(fakeSessionEntry.entries.has("USER.DATA.PDS")).toBe(true);
        });

        it("creates a PS entry", () => {
            const fakeSessionEntry = new FilterEntry("sestest");
            fakeSessionEntry.metadata = testEntries.session.metadata;
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakeSessionEntry);
            const entry = DatasetFSProvider.instance.createEntry(testUris.ps, DsType.Ps);
            expect(entry).toBeInstanceOf(DsEntry);
            expect((entry as DsEntry).isMember).toBe(false);
            expect(entry.name).toBe("USER.DATA.PS");
            expect(fakeSessionEntry.entries.has("USER.DATA.PS")).toBe(true);
        });

        it("creates a PDS member entry", () => {
            const fakePdsEntry = new PdsEntry("USER.DATA.PDS");
            fakePdsEntry.metadata = testEntries.pds.metadata;
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakePdsEntry);
            const entry = DatasetFSProvider.instance.createEntry(testUris.pdsMember, DsType.PdsMember);
            expect(entry).toBeInstanceOf(DsEntry);
            expect((entry as DsEntry).isMember).toBe(true);
            expect(entry.name).toBe("MEMBER1");
            expect(fakePdsEntry.entries.has("MEMBER1")).toBe(true);
        });
    });

    describe("readDirectoryImplementation", () => {
        it("surfaces an authentication error instead of reporting the data set as missing", async () => {
            const authError = new AuthCancelledError("sestest", "User cancelled authentication");
            vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockRejectedValueOnce(authError);

            await expect(DatasetFSProvider.instance.readDirectoryImplementation(testUris.pds, true)).rejects.toThrow(authError);
        });

        it("surfaces an Unavailable error instead of reporting the data set as missing", async () => {
            const unavailableError = FileSystemError.Unavailable(testUris.pds);
            vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockRejectedValueOnce(unavailableError);

            await expect(DatasetFSProvider.instance.readDirectoryImplementation(testUris.pds, true)).rejects.toThrow(unavailableError);
        });

        it("falls back to a remote lookup when the entry is not cached locally", async () => {
            const lookupAsDirMock = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockImplementation(() => {
                throw FileSystemError.FileNotFound(testUris.pds);
            });
            const pdsEntry = { ...testEntries.pds };
            const remoteLookupMock = vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockResolvedValueOnce(pdsEntry as any);

            await expect(DatasetFSProvider.instance.readDirectoryImplementation(testUris.pds)).resolves.toBe(pdsEntry);
            expect(lookupAsDirMock).toHaveBeenCalled();
            expect(remoteLookupMock).toHaveBeenCalledWith(testUris.pds);
        });
    });

    describe("readDirectory", () => {
        describe("filter entry (session)", () => {
            it("calls dataSetsMatchingPattern when reading directories if it exists", async () => {
                const mockMvsApi = {
                    dataSetsMatchingPattern: vi.fn().mockResolvedValue({
                        apiResponse: [
                            { dsname: "USER.DATA.DS" },
                            { dsname: "USER.DATA.PDS", dsorg: "PO" },
                            { dsname: "USER.ZFS", dsorg: "VS" },
                            { dsname: "USER.ZFS.DATA", dsorg: "VS" },
                            { dsname: "USER.DATA.MIGRATED", migr: "yes" },
                            { dsname: "USER.DATA.DS2" },
                        ],
                    }),
                };
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
                expect(await DatasetFSProvider.instance.readDirectory(testUris.session.with({ query: "pattern=USER.*" }))).toStrictEqual([
                    ["USER.DATA.DS", FileType.File],
                    ["USER.DATA.PDS", FileType.Directory],
                    ["USER.DATA.MIGRATED", FileType.File],
                    ["USER.DATA.DS2", FileType.File],
                ]);
                expect(mockMvsApi.dataSetsMatchingPattern).toHaveBeenCalledWith(["USER.*"]);
            });

            it("calls dataSet if dataSetsMatchingPattern API is unavailable", async () => {
                const mockMvsApi = {
                    dataSet: vi.fn().mockResolvedValue({
                        apiResponse: {
                            items: [
                                { dsname: "USER.DATA.DS" },
                                { dsname: "USER.DATA.PDS", dsorg: "PO" },
                                { dsname: "USER.ZFS", dsorg: "VS" },
                                { dsname: "USER.ZFS.DATA", dsorg: "VS" },
                                { dsname: "USER.DATA.MIGRATED", migr: "yes" },
                                { dsname: "USER.DATA.DS2" },
                            ],
                        },
                    }),
                    resolveAlias: vi.fn(),
                };
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
                expect(await DatasetFSProvider.instance.readDirectory(testUris.session.with({ query: "pattern=USER.*" }))).toStrictEqual([
                    ["USER.DATA.DS", FileType.File],
                    ["USER.DATA.PDS", FileType.Directory],
                    ["USER.DATA.MIGRATED", FileType.File],
                    ["USER.DATA.DS2", FileType.File],
                ]);
                expect(mockMvsApi.dataSet).toHaveBeenCalledWith("USER.*");
                expect(mockMvsApi.resolveAlias).not.toHaveBeenCalled();
            });
        });

        it("throws an error if lookup returns a non-filesystem error", async () => {
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockRejectedValue(new Error());
            await expect(DatasetFSProvider.instance.readDirectory).rejects.toThrow();
        });

        it("calls resolveAlias on a data set with *ALIAS volume and renders as directory", async () => {
            const targetDsn = "OTHER.ORIGINAL.DATASET";
            const aliasName = "USER.WONDRFUL.ALIAS";
            const mockMvsApi = {
                resolveAlias: vi.fn().mockResolvedValue({
                    apiResponse: {
                        targetDsn: targetDsn,
                    },
                }),
                dataSet: vi.fn().mockImplementation((dsn, _opts) => {
                    if (dsn === targetDsn) {
                        return {
                            success: true,
                            apiResponse: {
                                items: [
                                    {
                                        dsname: targetDsn,
                                        recfm: "FB",
                                        dsorg: "PO",
                                    },
                                ],
                            },
                        };
                    } else if (dsn === aliasName) {
                        return {
                            success: true,
                            apiResponse: {
                                items: [
                                    {
                                        dsname: aliasName,
                                        vol: "*ALIAS",
                                    },
                                ],
                            },
                        };
                    }
                }),
                allMembers: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [{ member: "ALIASM1", m4date: "2024-08-08", mtime: "12", msec: "30" }],
                    },
                    commandResponse: "",
                }),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            expect(
                await DatasetFSProvider.instance.readDirectory(Uri.from({ scheme: ZoweScheme.DS, path: "/aliastest/USER.WONDRFUL.ALIAS" }))
            ).toStrictEqual([["ALIASM1", FileType.File]]);
            expect(mockMvsApi.resolveAlias).toHaveBeenCalledWith("USER.WONDRFUL.ALIAS");
        });

        it("won't resolve an alias and throws an error if the MVS API does not support it ", async () => {
            const aliasName = "USER.WONDRFUL.ALIAS";
            const mockMvsApi = {
                resolveAlias: undefined,
                dataSet: vi.fn().mockImplementation((dsn, _opts) => {
                    if (dsn === aliasName) {
                        return {
                            success: true,
                            apiResponse: {
                                items: [
                                    {
                                        dsname: aliasName,
                                        vol: "*ALIAS",
                                    },
                                ],
                            },
                        };
                    }
                }),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            await expect(
                DatasetFSProvider.instance.readDirectory(Uri.from({ scheme: ZoweScheme.DS, path: "/aliasnotsupportedtest/USER.WONDRFUL.ALIAS" }))
            ).rejects.toBeInstanceOf(FileSystemError);
        });

        describe("PDS entry", () => {
            it("calls allMembers to fetch the members of a PDS", async () => {
                const mockPdsEntry = { ...testEntries.pds, metadata: { ...testEntries.pds.metadata } };
                vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(mockPdsEntry);
                vi.spyOn(DatasetFSProvider.instance as any, "fetchDataset").mockImplementation(async () => {
                    mockPdsEntry.entries.set("MEMB1", new DsEntry("MEMB1", true));
                    mockPdsEntry.entries.set("MEMB2", new DsEntry("MEMB2", true));
                    mockPdsEntry.entries.set("MEMB3", new DsEntry("MEMB3", true));
                    mockPdsEntry.entries.set("MEMB4", new DsEntry("MEMB4", true));

                    return mockPdsEntry;
                });
                expect(await DatasetFSProvider.instance.readDirectory(testUris.pds.with({ query: "fetch=true" }))).toStrictEqual([
                    ["MEMB1", FileType.File],
                    ["MEMB2", FileType.File],
                    ["MEMB3", FileType.File],
                    ["MEMB4", FileType.File],
                ]);
            });
        });
        let readDirImplSpy: any;

        describe("request caching", () => {
            beforeEach(() => {
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });
                readDirImplSpy = vi.spyOn(DatasetFSProvider.instance as any, "readDirectoryImplementation").mockResolvedValue({
                    entries: new Map([
                        ["MEM1", { type: FileType.File }],
                        ["MEM2", { type: FileType.File }],
                    ]),
                });
                (DatasetFSProvider.instance as any).requestCache.clear();
            });

            it("should handle subsequent identical readDirectory calls - should return the promise of the original request", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS", query: "fetch=true" });

                const call1 = DatasetFSProvider.instance.readDirectory(testUri);
                const call2 = DatasetFSProvider.instance.readDirectory(testUri);

                let [result1, result2] = await Promise.all([call1, call2]);

                expect(readDirImplSpy).toHaveBeenCalledTimes(1);
                expect(result1).toStrictEqual(result2);
            });

            it("should handle subsequent identical readDirectory calls - 100 calls - should return the promise of the original request", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS", query: "fetch=true" });

                const promises = Array.from({ length: 100 }, () => DatasetFSProvider.instance.readDirectory(testUri));
                const results = await Promise.all(promises);

                expect(readDirImplSpy).toHaveBeenCalledTimes(1);

                const firstResult = results[0];
                results.forEach((result) => {
                    expect(result).toStrictEqual(firstResult);
                });
            });

            it("should handle subsequent readDirectory calls - different query parameters - should NOT coalesce", async () => {
                const uri1 = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS", query: "conflict=true" });
                const uri2 = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS", query: "conflict=false" });

                const call1 = DatasetFSProvider.instance.readDirectory(uri1);
                const call2 = DatasetFSProvider.instance.readDirectory(uri2);

                await Promise.all([call1, call2]);

                expect(readDirImplSpy).toHaveBeenCalledTimes(2);
            });

            it("should handle subsequent readDirectory calls - different datasets - should NOT coalesce", async () => {
                const uri1 = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS1" });
                const uri2 = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS2" });

                const call1 = DatasetFSProvider.instance.readDirectory(uri1);
                const call2 = DatasetFSProvider.instance.readDirectory(uri2);

                await Promise.all([call1, call2]);

                expect(readDirImplSpy).toHaveBeenCalledTimes(2);
            });

            it("should handle SEQUENTIAL readDirectory calls - should NOT reuse cache (verify cleanup)", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" });

                await DatasetFSProvider.instance.readDirectory(testUri);
                await DatasetFSProvider.instance.readDirectory(testUri);

                expect(readDirImplSpy).toHaveBeenCalledTimes(2);
            });

            it("should coalesce with explicit fetch when local entry is missing (checkLocal returns false)", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" });
                const fetchUri = testUri.with({ query: "fetch=true" });

                vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(undefined);

                const call1 = DatasetFSProvider.instance.readDirectory(testUri);
                const call2 = DatasetFSProvider.instance.readDirectory(fetchUri);

                const [result1, result2] = await Promise.all([call1, call2]);

                expect(readDirImplSpy).toHaveBeenCalledTimes(1);
                expect(result1).toStrictEqual(result2);
            });

            //TODO: Replace below test once readDirectory caching is implemented
            // it("should NOT coalesce with explicit fetch when local entry exists (checkLocal returns true)", async () => {
            //     const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" });
            //     const fetchUri = testUri.with({ query: "fetch=true" });

            //     // Simulate local entry exists
            //     vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue({
            //         type: FileType.Directory,
            //         entries: new Map(),
            //     });

            //     const call1 = DatasetFSProvider.instance.readDirectory(testUri);
            //     const call2 = DatasetFSProvider.instance.readDirectory(fetchUri);

            //     await Promise.all([call1, call2]);

            //     expect(readDirImplSpy).toHaveBeenCalledTimes(2);
            // });

            //TODO: Replace with above test once readDirectory caching is implemented
            it("should coalesce with explicit fetch because readDirectory always bypasses the local cache", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" });
                const fetchUri = testUri.with({ query: "fetch=true" });

                // Simulate local entry exists
                vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue({
                    type: FileType.Directory,
                    entries: new Map(),
                });

                const call1 = DatasetFSProvider.instance.readDirectory(testUri);
                const call2 = DatasetFSProvider.instance.readDirectory(fetchUri);

                await Promise.all([call1, call2]);

                // Expect 1 call: Since readDirectory forces network, it perfectly pools with a fetch=true request
                expect(readDirImplSpy).toHaveBeenCalledTimes(1);
            });
        });
        describe("isVisibleEditor tests", () => {
            let visibleTextEditorsSpy: Mock;
            let remoteLookupSpy: MockInstance;
            let localLookupSpy: MockInstance;

            beforeEach(() => {
                visibleTextEditorsSpy = vi.fn();
                Object.defineProperty(vscode.window, "visibleTextEditors", {
                    get: visibleTextEditorsSpy,
                    configurable: true,
                });

                remoteLookupSpy = vi.spyOn(DatasetFSProvider.instance as any, "remoteLookupForResource").mockResolvedValue(testEntries.pds);
                localLookupSpy = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(testEntries.pds);
            });

            afterEach(() => {
                delete (vscode.window as any).visibleTextEditors;
                remoteLookupSpy.mockRestore();
                localLookupSpy.mockRestore();
            });

            it("bypasses local lookup and executes remote fetch when a visible editor is a MEMBER of the directory", async () => {
                const targetUri = testUris.pds;
                const childUri = testUris.pdsMember;

                visibleTextEditorsSpy.mockReturnValue([
                    {
                        document: { uri: childUri },
                    },
                ] as any);

                await (DatasetFSProvider.instance as any).readDirectoryImplementation(targetUri, true);

                expect(remoteLookupSpy).toHaveBeenCalledWith(targetUri);
                expect(localLookupSpy).not.toHaveBeenCalled();
            });

            it("uses local cache and skips remote fetch when directory is NOT a visible editor or child", async () => {
                const targetUri = testUris.pds;
                const visibleUri = testUris.ps;

                visibleTextEditorsSpy.mockReturnValue([
                    {
                        document: { uri: visibleUri },
                    },
                ] as any);

                await (DatasetFSProvider.instance as any).readDirectoryImplementation(targetUri, false);

                expect(localLookupSpy).toHaveBeenCalledWith(targetUri, false);
                expect(remoteLookupSpy).not.toHaveBeenCalled();
            });
        });
    });
    describe("fetchDatasetAtUri", () => {
        beforeEach(() => {
            Object.defineProperty(Profiles, "getInstance", {
                value: vi.fn(() => {
                    return {
                        loadNamedProfile: vi.fn(() => {
                            return testProfile;
                        }),
                    };
                }),
            });
        });
        it("fetches a data set at the given URI", async () => {
            const contents = "dataset contents";
            const mockMvsApi = {
                getContents: vi.fn((dsn, opts) => {
                    opts.stream.write(contents);

                    return {
                        apiResponse: {
                            etag: "123ANETAG",
                        },
                    };
                }),
            };
            const fakePo = { ...testEntries.ps };
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);
            expect(fakePo.data?.toString()).toStrictEqual(contents.toString());
            expect(fakePo.etag).toBe("123ANETAG");
        });

        it("fetches a data set at the given URI - conflict view", async () => {
            const contents = "dataset contents";
            const mockMvsApi = {
                getContents: vi.fn((dsn, opts) => {
                    opts.stream.write(contents);

                    return {
                        apiResponse: {
                            etag: "123ANETAG",
                        },
                    };
                }),
            };
            const fakePo = { ...testEntries.ps };
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps, { isConflict: true });
            expect(fakePo.conflictData?.contents.toString()).toStrictEqual(contents.toString());
            expect(fakePo.conflictData?.etag).toBe("123ANETAG");
            expect(fakePo.conflictData?.size).toBe(contents.length);
        });

        it("downloads again if the entry was invalidated while the download was in flight", async () => {
            const fakePo = { ...testEntries.ps, invalidationCount: 0 };
            const getContents = vi
                .fn()
                .mockImplementationOnce((_dsn, opts) => {
                    opts.stream.write("old");
                    fakePo.invalidationCount++;
                    return { apiResponse: { etag: "old-etag" } };
                })
                .mockImplementationOnce((_dsn, opts) => {
                    opts.stream.write("new");
                    return { apiResponse: { etag: "new-etag" } };
                });
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ getContents } as any);

            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

            expect(getContents).toHaveBeenCalledTimes(2);
            expect(fakePo.data?.toString()).toBe("new");
            expect(fakePo.etag).toBe("new-etag");
        });
        it("does not cache the first download if the repeated download fails", async () => {
            const fakePo = { ...testEntries.ps, invalidationCount: 0 };
            const originalData = fakePo.data;
            const originalEtag = fakePo.etag;
            const getContents = vi
                .fn()
                .mockImplementationOnce((_dsn, opts) => {
                    opts.stream.write("old");
                    fakePo.invalidationCount++;
                    return { apiResponse: { etag: "old-etag" } };
                })
                .mockRejectedValueOnce(new Error("unknown API error"));
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ getContents } as any);

            await expect(DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps)).resolves.toBeNull();

            expect(getContents).toHaveBeenCalledTimes(2);
            expect(fakePo.data).toBe(originalData);
            expect(fakePo.etag).toBe(originalEtag);
        });
        it("stops downloading again after the maximum number of attempts", async () => {
            const fakePo = { ...testEntries.ps, invalidationCount: 0 };
            const getContents = vi.fn().mockImplementation((_dsn, opts) => {
                opts.stream.write("latest");
                fakePo.invalidationCount++;
                return { apiResponse: { etag: "latest-etag" } };
            });
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ getContents } as any);

            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

            expect(getContents).toHaveBeenCalledTimes(3);
            expect(fakePo.data?.toString()).toBe("latest");
            expect(fakePo.etag).toBe("latest-etag");
        });

        it("does not download again for a conflict fetch if the entry was invalidated", async () => {
            const fakePo = { ...testEntries.ps, invalidationCount: 0 };
            let calls = 0;
            const getContents = vi.fn().mockImplementation((_dsn, opts) => {
                opts.stream.write("remote");
                if (++calls === 1) {
                    fakePo.invalidationCount++;
                }
                return { apiResponse: { etag: "remote-etag" } };
            });
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ getContents } as any);

            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps, { isConflict: true });

            expect(getContents).toHaveBeenCalledTimes(1);
            expect(fakePo.conflictData?.contents.toString()).toBe("remote");
            expect(fakePo.conflictData?.etag).toBe("remote-etag");
        });

        it("downloads again if the entry was created and invalidated while the download was in flight", async () => {
            const createdEntry = { ...testEntries.ps, invalidationCount: 0 };
            let created = false;
            const getContents = vi
                .fn()
                .mockImplementationOnce((_dsn, opts) => {
                    opts.stream.write("old");
                    created = true;
                    createdEntry.invalidationCount++;
                    return { apiResponse: { etag: "old-etag" } };
                })
                .mockImplementationOnce((_dsn, opts) => {
                    opts.stream.write("new");
                    return { apiResponse: { etag: "new-etag" } };
                });
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockImplementation(() => (created ? createdEntry : undefined));
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({
                ...testEntries.ps,
                entries: { set: vi.fn(), get: vi.fn().mockReturnValue(createdEntry) },
            });
            vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ getContents } as any);

            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

            expect(getContents).toHaveBeenCalledTimes(2);
            expect(createdEntry.data?.toString()).toBe("new");
            expect(createdEntry.etag).toBe("new-etag");
        });

        it("returns null if API call fails", async () => {
            const mockMvsApi = {
                getContents: vi.fn().mockRejectedValue(new Error("unknown API error")),
            };
            const fakePo = { ...testEntries.ps };
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            expect(await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps, { isConflict: true })).toBe(null);
        });

        it("supplies a fresh response stream to each retry attempt after an auth failure", async () => {
            const contents = "dataset contents";
            const getContents = vi
                .fn()
                // First attempt fails with a 401. Imperative ends the response stream even on the
                // error path ("Ending response stream"), so the stream cannot be reused afterwards.
                .mockImplementationOnce((_dsn, opts) => {
                    opts.stream.end();
                    throw new imperative.ImperativeError({
                        msg: "Rest API failure with HTTP(S) status 401",
                        errorCode: imperative.RestConstants.HTTP_STATUS_401.toString(),
                    });
                })
                // Retry after the user re-authenticates: rejects the way Imperative does if it is
                // handed a stream that was already ended by a previous attempt.
                .mockImplementationOnce((_dsn, opts) => {
                    if (opts.stream.writableEnded) {
                        throw new imperative.ImperativeError({ msg: "Error writing to responseStream" });
                    }
                    opts.stream.write(contents);
                    return { apiResponse: { etag: "1234ETAG" } };
                });

            const fakePo = { ...testEntries.ps };
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ getContents } as any);
            // Simulate the user successfully re-authenticating so that retryRequest makes a second attempt
            const handleProfileAuthOnErrorMock = vi.spyOn(AuthUtils, "handleProfileAuthOnError").mockResolvedValue(undefined);

            const entry = await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

            expect(handleProfileAuthOnErrorMock).toHaveBeenCalledTimes(1);
            expect(getContents).toHaveBeenCalledTimes(2);
            expect(entry).not.toBeNull();
            expect(fakePo.data?.toString()).toStrictEqual(contents);
            expect(fakePo.etag).toBe("1234ETAG");
            handleProfileAuthOnErrorMock.mockRestore();
        });

        it("should fetchUri info and lookup returns undefined", async () => {
            const contents = "dataset contents";
            const mockMvsApi = {
                getContents: vi.fn((dsn, opts) => {
                    opts.stream.write(contents);

                    return {
                        apiResponse: {
                            etag: "123ANETAG",
                        },
                    };
                }),
                set: vi.fn(),
            };
            const fakePo = {
                ...testEntries.ps,
                entries: {
                    set: vi.fn(),
                    get: vi.fn().mockReturnValue([]),
                },
            };
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(undefined);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakePo);
            vi.spyOn(DatasetFSProvider.instance as any, "_updateResourceInEditor").mockImplementationOnce(() => {});
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
            expect(
                (
                    (await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps, { editor: {} as TextEditor, isConflict: false })) as any
                ).data.toString()
            ).toBe(contents);
            expect(fakePo.etag).toBe("OLDETAG");
        });

        it("calls _updateResourceInEditor if 'editor' is specified", async () => {
            const contents = "dataset contents";
            const mockMvsApi = {
                getContents: vi.fn((dsn, opts) => {
                    opts.stream.write(contents);

                    return {
                        apiResponse: {
                            etag: "123ANETAG",
                        },
                    };
                }),
            };
            const fakePo = { ...testEntries.ps };
            const _updateResourceInEditorMock = vi
                .spyOn(DatasetFSProvider.instance as any, "_updateResourceInEditor")
                .mockImplementation((() => undefined) as any);
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps, { editor: {} as TextEditor, isConflict: false });
            expect(fakePo.data?.toString()).toStrictEqual(contents.toString());
            expect(fakePo.etag).toBe("123ANETAG");
            expect(_updateResourceInEditorMock).toHaveBeenCalledWith(testUris.ps);
        });

        it("should not update mtime as part of e-tag check & sync", async () => {
            const contents = "dataset contents";
            const oldMtime = 1000;

            const mockMvsApi = {
                getContents: vi.fn((dsn, opts) => {
                    opts.stream.write(contents);
                    return {
                        apiResponse: {
                            etag: "NEW_ETAG",
                        },
                    };
                }),
            };

            const fakePo = { ...testEntries.ps, etag: "OLD_ETAG", mtime: oldMtime };
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

            expect(fakePo.etag).toBe("NEW_ETAG");
            expect(fakePo.mtime).toBe(oldMtime); // We don't have an mtime to work with here, keep it as-is to prevent false positive conflicts
            // Ideally we would have an mtime to work with here, but we can't enforce this due to loose API response spec
        });

        it("does not update mtime if the fetched e-tag matches the existing e-tag", async () => {
            const contents = "dataset contents";
            const oldMtime = 1000;
            const newMtime = 2000;

            const mockMvsApi = {
                getContents: vi.fn((dsn, opts) => {
                    opts.stream.write(contents);
                    return {
                        apiResponse: {
                            etag: "SAME_ETAG",
                        },
                    };
                }),
            };

            const fakePo = { ...testEntries.ps, etag: "SAME_ETAG", mtime: oldMtime };
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

            const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(newMtime);

            await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

            expect(fakePo.etag).toBe("SAME_ETAG");
            expect(fakePo.mtime).toBe(oldMtime);

            dateNowSpy.mockRestore();
        });
    });
    describe("readFile", () => {
        it("throws an error if the entry does not have a profile", async () => {
            const _lookupAsFileMock = vi
                .spyOn(DatasetFSProvider.instance as any, "_lookupAsFile")
                .mockReturnValue({ ...testEntries.ps, metadata: { profile: undefined } });

            let err;
            try {
                await DatasetFSProvider.instance.readFile(testUris.ps);
            } catch (error) {
                err = error;
                expect(err.code).toBe("FileNotFound");
            }
            expect(err).toBeDefined();
            expect(_lookupAsFileMock).toHaveBeenCalledWith(testUris.ps);
        });

        it("throws an error if the entry does not exist and the URI is actually a directory", async () => {
            const _lookupAsFileMock = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockImplementation((uri) => {
                throw FileSystemError.FileNotFound(uri as Uri);
            });
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(null);
            vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(testEntries.pds);

            let err;
            try {
                await DatasetFSProvider.instance.readFile(testUris.ps);
            } catch (error) {
                err = error;
                expect(err.code).toBe("FileIsADirectory");
            }
            expect(err).toBeDefined();
            expect(_lookupAsFileMock).toHaveBeenCalledWith(testUris.ps);
        });

        it("calls _handleError and throws error if an unknown error occurred during lookup", async () => {
            const _lookupAsFileMock = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockImplementation((uri) => {
                throw Error("unknown fs error");
            });
            const _handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);

            let err;
            try {
                await DatasetFSProvider.instance.readFile(testUris.ps);
            } catch (error) {
                err = error;
                expect(err.message).toBe("unknown fs error");
            }
            expect(err).toBeDefined();
            expect(_lookupAsFileMock).toHaveBeenCalledWith(testUris.ps);
            expect(_handleErrorMock).toHaveBeenCalled();
        });

        it("calls fetchDatasetAtUri if the entry has not yet been accessed", async () => {
            const _lookupAsFileMock = vi
                .spyOn(DatasetFSProvider.instance as any, "_lookupAsFile")
                .mockReturnValue({ ...testEntries.ps, wasAccessed: false });
            vi.spyOn(DatasetFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile: testProfile,
                path: "/USER.DATA.PS",
            });
            const fetchDatasetAtUriMock = vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(new DsEntry("USER.DATA.PS"));

            await DatasetFSProvider.instance.readFile(testUris.ps);
            expect(_lookupAsFileMock).toHaveBeenCalledWith(testUris.ps);
            expect(fetchDatasetAtUriMock).toHaveBeenCalled();
        });

        it("calls fetchDatasetAtUri if entry does not exist locally", async () => {
            const _lookupAsFileMock = vi
                .spyOn(DatasetFSProvider.instance as any, "_lookupAsFile")
                .mockImplementation(() => {
                    throw FileSystemError.FileNotFound(testUris.pdsMember);
                })
                .mockReturnValue(testEntries.pdsMember);
            const fetchDatasetAtUriMock = vi
                .spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri")
                .mockResolvedValue(new DsEntry("USER.DATA.PDS(MEMBER)"));
            vi.spyOn(DatasetFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile: testProfile,
                path: "/USER.DATA.PS",
            });

            await DatasetFSProvider.instance.readFile(testUris.pdsMember);
            expect(_lookupAsFileMock).toHaveBeenCalledWith(testUris.pdsMember);
            expect(fetchDatasetAtUriMock).toHaveBeenCalledWith(testUris.pdsMember, { isConflict: false });
        });

        it("throws error if parent exists and file cannot be found", async () => {
            const _lookupAsFileMock = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockImplementation(() => {
                throw FileSystemError.FileNotFound(testUris.pdsMember);
            });
            vi.spyOn(DatasetFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile: testProfile,
                path: "/USER.DATA.PS",
            });
            const fetchDatasetAtUriMock = vi.spyOn(DatasetFSProvider.instance, "fetchDatasetAtUri").mockResolvedValue(null);
            await expect(DatasetFSProvider.instance.readFile(testUris.pdsMember)).rejects.toThrow();
            expect(_lookupAsFileMock).toHaveBeenCalledWith(testUris.pdsMember);
            expect(fetchDatasetAtUriMock).toHaveBeenCalledWith(testUris.pdsMember, { isConflict: false });
        });

        it("returns the data for an entry", async () => {
            const fakePs = { ...testEntries.ps, wasAccessed: true, data: new Uint8Array([1, 2, 3]) };
            const _lookupAsFileMock = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePs);
            vi.spyOn(DatasetFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile: testProfile,
                path: "/USER.DATA.PS",
            });

            expect(await DatasetFSProvider.instance.readFile(testUris.ps)).toBe(fakePs.data);
            expect(_lookupAsFileMock).toHaveBeenCalledWith(testUris.ps);
        });

        it("should properly await the profile deferred promise - existing promise", async () => {
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
            });

            const mockAllProfiles = [
                { name: "sestest", type: "ssh" },
                { name: "profile1", type: "zosmf" },
                { name: "profile2", type: "zosmf" },
            ];

            // Create a mock instance of Profiles
            const mockProfilesInstance = {
                allProfiles: mockAllProfiles,
            };

            // Mock Profiles.getInstance to return the mock instance
            vi.spyOn(Profiles, "getInstance").mockReturnValue(mockProfilesInstance as any);

            const profilePromise = new DeferredPromise<void>();

            if (testProfile.name) {
                ProfilesUtils.extenderProfileReady.set(testProfile.name, profilePromise);
            }

            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue({
                ...testEntries.ps,
                wasAccessed: true,
                data: new Uint8Array([1, 2, 3]),
            });
            vi.spyOn(DatasetFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile: testProfile,
                path: "/USER.DATA.PS",
            });

            const shortTimeout = new Promise<void>((_, reject) => setTimeout(() => reject(new Error("Timeout waiting for profile")), 100));

            profilePromise.resolve();
            await DatasetFSProvider.instance.readFile(testUris.ps);

            await expect(Promise.race([profilePromise.promise, shortTimeout])).resolves.toBeUndefined();
        });

        it("should properly await the profile deferred promise - no existing promise", async () => {
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
            });
            vi.spyOn(ProfilesUtils.extenderProfileReady, "get").mockReturnValue(undefined);
            const mockAllProfiles = [
                { name: "sestest", type: "ssh" },
                { name: "profile1", type: "zosmf" },
                { name: "profile2", type: "zosmf" },
            ];

            // Create a mock instance of Profiles
            const mockProfilesInstance = {
                allProfiles: mockAllProfiles,
            };

            // Mock Profiles.getInstance to return the mock instance
            vi.spyOn(Profiles, "getInstance").mockReturnValue(mockProfilesInstance as any);

            const profilePromise = new DeferredPromise<void>();
            vi.spyOn(ProfilesUtils.extenderProfileReady, "get").mockReturnValue(profilePromise);

            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue({
                ...testEntries.ps,
                wasAccessed: true,
                data: new Uint8Array([1, 2, 3]),
            });
            vi.spyOn(DatasetFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile: testProfile,
                path: "/USER.DATA.PS",
            });

            const shortTimeout = new Promise<void>((_, reject) => setTimeout(() => reject(new Error("Timeout waiting for profile")), 100));

            profilePromise.resolve();
            await DatasetFSProvider.instance.readFile(testUris.ps);

            await expect(Promise.race([profilePromise.promise, shortTimeout])).resolves.toBeUndefined();
        });
        let readFileImplSpy: any;

        describe("request caching", () => {
            beforeEach(() => {
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });
                readFileImplSpy = vi.spyOn(DatasetFSProvider.instance as any, "readFileImplementation").mockImplementation(async (uri) => {
                    return Buffer.from(uri.path);
                });

                (DatasetFSProvider.instance as any).requestCache.clear();
            });

            it("should handle subsequent identical readFile calls - should return the promise of the original request", async () => {
                // A sequential dataset (PS) file read
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS", query: "fetch=true" });

                const call1 = DatasetFSProvider.instance.readFile(testUri);
                const call2 = DatasetFSProvider.instance.readFile(testUri);

                let [result1, result2] = await Promise.all([call1, call2]);

                expect(readFileImplSpy).toHaveBeenCalledTimes(1);
                expect(result1).toStrictEqual(result2);
            });

            it("should handle subsequent identical readFile calls - 100 calls - should return the promise of the original request", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS", query: "fetch=true" });

                const promises = Array.from({ length: 100 }, () => DatasetFSProvider.instance.readFile(testUri));
                const results = await Promise.all(promises);

                expect(readFileImplSpy).toHaveBeenCalledTimes(1);

                const firstResult = results[0];
                results.forEach((result) => {
                    expect(result).toStrictEqual(firstResult);
                });
            });

            it("should handle subsequent readFile calls - different query parameters - should NOT coalesce", async () => {
                const uriFetch = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS/MEM1", query: "fetch=true" });
                const uriConflict = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS/MEM2", query: "conflict=true" });

                const call1 = DatasetFSProvider.instance.readFile(uriFetch);
                const call2 = DatasetFSProvider.instance.readFile(uriConflict);

                await Promise.all([call1, call2]);

                expect(readFileImplSpy).toHaveBeenCalledTimes(2);
            });

            it("should handle distinct members of the same PDS - should NOT coalesce", async () => {
                const mem1Uri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS/MEM1" });
                const mem2Uri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS/MEM2" });

                const call1 = DatasetFSProvider.instance.readFile(mem1Uri);
                const call2 = DatasetFSProvider.instance.readFile(mem2Uri);

                const [result1, result2] = await Promise.all([call1, call2]);

                expect(readFileImplSpy).toHaveBeenCalledTimes(2);

                expect(result1.toString()).toContain("MEM1");
                expect(result2.toString()).toContain("MEM2");
            });
            it("should coalesce with explicit fetch when file not accessed (checkLocal returns false)", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS" });
                const fetchUri = testUri.with({ query: "fetch=true" });

                vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue({
                    ...testEntries.ps,
                    wasAccessed: false,
                });

                const call1 = DatasetFSProvider.instance.readFile(testUri);
                const call2 = DatasetFSProvider.instance.readFile(fetchUri);

                const [result1, result2] = await Promise.all([call1, call2]);

                expect(readFileImplSpy).toHaveBeenCalledTimes(1);
                expect(result1).toStrictEqual(result2);
            });

            it("should NOT coalesce with explicit fetch when file already accessed (checkLocal returns true)", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS" });
                const fetchUri = testUri.with({ query: "fetch=true" });

                vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue({
                    ...testEntries.ps,
                    wasAccessed: true,
                });

                const call1 = DatasetFSProvider.instance.readFile(testUri);
                const call2 = DatasetFSProvider.instance.readFile(fetchUri);

                await Promise.all([call1, call2]);

                expect(readFileImplSpy).toHaveBeenCalledTimes(2);
            });
        });
    });

    describe("writeFile", () => {
        const lrecl = 80;
        const dsResponseMock = {
            success: true,
            apiResponse: {
                items: [
                    {
                        dsorg: "PS",
                        dsname: "ZOWE",
                        lrecl,
                        recfm: "FB",
                    },
                ],
            },
        };
        it("passes binary: true to uploadFromBuffer when entry.encoding.kind is 'binary'", async () => {
            const provider = DatasetFSProvider.instance;
            const uri = testUris.pdsMember;
            const content = new Uint8Array([0x41, 0x42, 0x43]);
            const parent = { entries: new Map(), metadata: { profile: { name: "profile" }, path: "/" } };
            const binaryEntry = { ...testEntries.pdsMember, wasAccessed: true, encoding: { kind: "binary" } } as DsEntry;
            parent.entries.set("MEMBER1", binaryEntry);
            dsResponseMock.apiResponse.items[0].dsname = testEntries.pds.name;
            vi.spyOn(provider as any, "lookupParentDirectory").mockReturnValueOnce(parent);

            const mockMvsApi = {
                uploadFromBuffer: vi.fn().mockResolvedValue({ apiResponse: { etag: "etag" } }),
                dataSet: vi.fn().mockResolvedValue(dsResponseMock),
            };

            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

            await provider.writeFile(uri, content, { create: false, overwrite: true });

            expect(mockMvsApi.uploadFromBuffer).toHaveBeenCalledWith(
                Buffer.from(content),
                binaryEntry.metadata.dsName,
                expect.objectContaining({
                    binary: true,
                    returnEtag: true,
                })
            );
        });

        it("updates a PS in the FSP and remote system", async () => {
            const mockMvsApi = {
                uploadFromBuffer: vi.fn().mockResolvedValue({
                    apiResponse: {
                        etag: "NEWETAG",
                    },
                }),
                dataSet: vi.fn().mockResolvedValue(dsResponseMock),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const statusMsgMock = vi.spyOn(Gui, "setStatusBarMessage");
            const psEntry = { ...testEntries.ps, metadata: testEntries.ps.metadata } as DsEntry;
            const sessionEntry = { ...testEntries.session };
            sessionEntry.entries.set("USER.DATA.PS", psEntry);
            dsResponseMock.apiResponse.items[0].dsname = psEntry.name;
            const lookupParentDirMock = vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(psEntry);
            const newContents = new Uint8Array([3, 6, 9]);
            await DatasetFSProvider.instance.writeFile(testUris.ps, newContents, { create: false, overwrite: true });

            expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.ps);
            expect(statusMsgMock).toHaveBeenCalledWith("$(sync~spin) Saving data set...");
            expect(mockMvsApi.uploadFromBuffer).toHaveBeenCalledWith(Buffer.from(newContents), testEntries.ps.name, {
                binary: false,
                encoding: undefined,
                etag: testEntries.ps.etag,
                returnEtag: true,
            });
            expect(psEntry.etag).toBe("NEWETAG");
            expect(psEntry.data).toBe(newContents);
        });

        it("calls _handleConflict when there is an e-tag error", async () => {
            const mockMvsApi = {
                uploadFromBuffer: vi.fn().mockRejectedValue(new Error("Rest API failure with HTTP(S) status 412")),
                dataSet: vi.fn().mockResolvedValue(dsResponseMock),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const statusMsgMock = vi.spyOn(Gui, "setStatusBarMessage");
            const psEntry = { ...testEntries.ps, metadata: testEntries.ps.metadata } as DsEntry;
            const sessionEntry = { ...testEntries.session };
            sessionEntry.entries.set("USER.DATA.PS", psEntry);
            dsResponseMock.apiResponse.items[0].dsname = psEntry.name;
            const lookupParentDirMock = vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(psEntry);
            const handleConflictMock = vi
                .spyOn(DatasetFSProvider.instance as any, "_handleConflict")
                .mockResolvedValue(ConflictViewSelection.Overwrite);
            const newContents = new Uint8Array([3, 6, 9]);
            await DatasetFSProvider.instance.writeFile(testUris.ps, newContents, { create: false, overwrite: true });

            expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.ps);
            expect(statusMsgMock).toHaveBeenCalledWith("$(sync~spin) Saving data set...");
            expect(mockMvsApi.uploadFromBuffer).toHaveBeenCalledWith(Buffer.from(newContents), testEntries.ps.name, {
                binary: false,
                encoding: undefined,
                etag: testEntries.ps.etag,
                returnEtag: true,
            });
            expect(handleConflictMock).toHaveBeenCalled();
        });

        it("calls _handleError when there is an API error", async () => {
            const mockMvsApi = {
                uploadFromBuffer: vi.fn().mockRejectedValue(new Error("Rest API failure")),
                dataSet: vi.fn().mockResolvedValue(dsResponseMock),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const statusMsgMock = vi.spyOn(Gui, "setStatusBarMessage");
            const psEntry = { ...testEntries.ps, metadata: testEntries.ps.metadata } as DsEntry;
            const sessionEntry = { ...testEntries.session };
            sessionEntry.entries.set("USER.DATA.PS", psEntry);
            dsResponseMock.apiResponse.items[0].dsname = psEntry.name;
            const lookupParentDirMock = vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(psEntry);
            const handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);
            const newContents = new Uint8Array([3, 6, 9]);
            await expect(DatasetFSProvider.instance.writeFile(testUris.ps, newContents, { create: false, overwrite: true })).rejects.toThrow();

            expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.ps);
            expect(statusMsgMock).toHaveBeenCalledWith("$(sync~spin) Saving data set...");
            expect(mockMvsApi.uploadFromBuffer).toHaveBeenCalledWith(Buffer.from(newContents), testEntries.ps.name, {
                binary: false,
                encoding: undefined,
                etag: testEntries.ps.etag,
                returnEtag: true,
            });
            expect(handleErrorMock).toHaveBeenCalled();
        });

        describe("may call _handleError when there are lines longer than the LRECL", () => {
            let mockMvsApi: any;
            let psEntry: DsEntry;
            let pdsMemberEntry: DsEntry;
            const newContents = new Uint8Array(Array(lrecl + 1).fill(0));
            const okContents = new Uint8Array(Array(lrecl - 1).fill(0));
            const lineAt = (i: number) => ({ text: i === 1 ? okContents : newContents });
            const createOptions = { create: false, overwrite: true };
            let handleErrorMock: any;
            const expectInvalidLines = (msg: string, multiple?: boolean) => {
                expect(msg).toContain("Line(s) in this file exceed the logical record length of this data set.");
                expect(msg).toContain("Please review the following lines:");
                expect(msg).toContain('Click "Troubleshoot", then "Full error summary" for more detailed information.');
                if (multiple) {
                    expect(msg).toContain("1, 3-10");
                    const stack = (handleErrorMock.mock.calls[0][0] as Error).stack;
                    expect(stack).toContain("Line: 1");
                    expect(stack).toContain("Lines: 3-10");
                } else {
                    expect(msg).toContain("1");
                }
            };

            beforeEach(() => {
                psEntry = { ...testEntries.ps, metadata: testEntries.ps.metadata } as DsEntry;
                pdsMemberEntry = { ...testEntries.pdsMember, metadata: testEntries.pdsMember.metadata } as DsEntry;
                mockMvsApi = {
                    uploadFromBuffer: vi.fn(),
                    dataSet: vi.fn().mockResolvedValue(dsResponseMock),
                };
                handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            });

            it("in a PS data set with one invalid line", async () => {
                const sessionEntry = { ...testEntries.session };
                sessionEntry.entries.set("USER.DATA.PS", psEntry);
                dsResponseMock.apiResponse.items[0].dsname = psEntry.name;
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
                vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({ lineCount: 1, lineAt } as any);

                await expect(DatasetFSProvider.instance.writeFile(testUris.ps, newContents, createOptions)).rejects.toThrow();

                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
                expect(handleErrorMock).toHaveBeenCalledTimes(1);
                const msg = (handleErrorMock.mock.calls[0][0] as Error).message;
                expectInvalidLines(msg);
            });
            it("in a PS data set with multiple invalid lines", async () => {
                const sessionEntry = { ...testEntries.session };
                sessionEntry.entries.set("USER.DATA.PS", psEntry);
                dsResponseMock.apiResponse.items[0].dsname = psEntry.name;
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
                vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({ lineCount: 10, lineAt } as any);

                await expect(DatasetFSProvider.instance.writeFile(testUris.ps, newContents, createOptions)).rejects.toThrow();

                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
                expect(handleErrorMock).toHaveBeenCalledTimes(1);
                const msg = (handleErrorMock.mock.calls[0][0] as Error).message;
                expectInvalidLines(msg, true);
            });
            it("in a PDS member with one invalid line", async () => {
                const pdsEntry = { ...testEntries.pds };
                pdsEntry.entries.set("MEMBER1", pdsMemberEntry);
                dsResponseMock.apiResponse.items[0].dsname = pdsEntry.name;
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({ lineCount: 1, lineAt } as any);

                await expect(DatasetFSProvider.instance.writeFile(testUris.pdsMember, newContents, createOptions)).rejects.toThrow();

                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
                expect(handleErrorMock).toHaveBeenCalledTimes(1);
                const msg = (handleErrorMock.mock.calls[0][0] as Error).message;
                expectInvalidLines(msg);
            });
            it("in a PDS member with multiple invalid lines", async () => {
                const pdsEntry = { ...testEntries.pds };
                pdsEntry.entries.set("MEMBER1", pdsMemberEntry);
                dsResponseMock.apiResponse.items[0].dsname = pdsEntry.name;
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({ lineCount: 10, lineAt } as any);

                await expect(DatasetFSProvider.instance.writeFile(testUris.pdsMember, newContents, createOptions)).rejects.toThrow();

                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
                expect(handleErrorMock).toHaveBeenCalledTimes(1);
                const msg = (handleErrorMock.mock.calls[0][0] as Error).message;
                expectInvalidLines(msg, true);
            });

            it("in a PS data set with RECFM=U with one invalid line", async () => {
                const dsResponseMock = {
                    success: true,
                    apiResponse: {
                        items: [{ dsname: "USER.DATA.PS", recfm: "U", blksz: 10 }],
                    },
                    commandResponse: "",
                };
                mockMvsApi = {
                    uploadFromBuffer: vi.fn(),
                    dataSet: vi.fn().mockResolvedValue(dsResponseMock),
                };
                handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

                const sessionEntry = { ...testEntries.session };
                sessionEntry.entries.set("USER.DATA.PS", psEntry);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
                vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({ lineCount: 1, lineAt } as any);

                await expect(DatasetFSProvider.instance.writeFile(testUris.ps, newContents, createOptions)).rejects.toThrow();

                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
                expect(handleErrorMock).toHaveBeenCalledTimes(1);
                const msg = (handleErrorMock.mock.calls[0][0] as Error).message;
                expectInvalidLines(msg);
            });
            it("but not if lrecl or blksz are not set", async () => {
                const dsResponseMock = {
                    success: true,
                    apiResponse: {
                        items: [{ dsname: "USER.DATA.PS" }],
                    },
                    commandResponse: "",
                };
                mockMvsApi = {
                    uploadFromBuffer: vi.fn().mockResolvedValue({
                        apiResponse: {
                            etag: "NEWETAG",
                        },
                    }),
                    dataSet: vi.fn().mockResolvedValue(dsResponseMock),
                };
                handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);
                const fireSoonMock = vi.spyOn(DatasetFSProvider.instance as any, "fireSoon").mockImplementation((() => undefined) as any);
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

                const sessionEntry = { ...testEntries.session };
                sessionEntry.entries.set("USER.DATA.PS", psEntry);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
                vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({ lineCount: 1, lineAt } as any);

                await expect(DatasetFSProvider.instance.writeFile(testUris.ps, newContents, createOptions)).resolves.not.toThrow();

                expect(mockMvsApi.uploadFromBuffer).toHaveBeenCalled();
                expect(handleErrorMock).not.toHaveBeenCalled();
                expect(fireSoonMock).toHaveBeenCalled();
            });

            it("in a PS data set with RECFM=VB with one invalid line", async () => {
                const dsResponseMock = {
                    success: true,
                    apiResponse: {
                        items: [{ dsname: "USER.DATA.PS", recfm: "VB", lrecl: lrecl }],
                    },
                    commandResponse: "",
                };
                mockMvsApi = {
                    uploadFromBuffer: vi.fn(),
                    dataSet: vi.fn().mockResolvedValue(dsResponseMock),
                };
                handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

                const sessionEntry = { ...testEntries.session };
                sessionEntry.entries.set("USER.DATA.PS", psEntry);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(sessionEntry);
                vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({ lineCount: 1, lineAt } as any);

                await expect(DatasetFSProvider.instance.writeFile(testUris.ps, newContents, createOptions)).rejects.toThrow();

                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
                expect(handleErrorMock).toHaveBeenCalledTimes(1);
                const msg = (handleErrorMock.mock.calls[0][0] as Error).message;
                expectInvalidLines(msg);
            });
        });

        it("upload changes to a remote DS even if its not yet in the FSP", async () => {
            const mockMvsApi = {
                uploadFromBuffer: vi.fn().mockResolvedValue({
                    apiResponse: {
                        etag: "NEWETAG",
                    },
                }),
                dataSet: vi.fn().mockResolvedValue(dsResponseMock),
            };
            dsResponseMock.apiResponse.items[0].dsname = testEntries.ps.name;
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const statusMsgMock = vi.spyOn(Gui, "setStatusBarMessage");
            const session = {
                ...testEntries.session,
                entries: new Map(),
            };
            const lookupParentDirMock = vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
            const newContents = new Uint8Array([3, 6, 9]);
            await DatasetFSProvider.instance.writeFile(testUris.ps, newContents, { create: true, overwrite: true });

            expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.ps);
            expect(statusMsgMock).toHaveBeenCalledWith("$(sync~spin) Saving data set...");
            expect(mockMvsApi.uploadFromBuffer).toHaveBeenCalledWith(Buffer.from(newContents), testEntries.ps.name, {
                binary: false,
                encoding: undefined,
                etag: undefined,
                returnEtag: true,
            });
            const psEntry = session.entries.get("USER.DATA.PS")!;
            expect(psEntry.etag).toBe("NEWETAG");
            expect(psEntry.data).toBe(newContents);
        });

        it("updates an empty, unaccessed PS entry in the FSP without sending data", async () => {
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                dataSet: vi.fn().mockResolvedValue(dsResponseMock),
                uploadFromBuffer: vi.fn().mockResolvedValue(dsResponseMock),
            } as any);
            const session = {
                ...testEntries.session,
                entries: new Map([[testEntries.ps.name, { ...testEntries.ps, wasAccessed: false }]]),
            };
            dsResponseMock.apiResponse.items[0].dsname = testEntries.ps.name;
            const lookupParentDirMock = vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
            const newContents = new Uint8Array([]);
            await DatasetFSProvider.instance.writeFile(testUris.ps, newContents, { create: false, overwrite: true });

            expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.ps);
            const psEntry = session.entries.get(testEntries.ps.name)!;
            expect(psEntry.data?.length).toBe(0);
        });

        it("updates a PS without uploading when open in the diff view", async () => {
            const session = {
                ...testEntries.session,
                entries: new Map([[testEntries.ps.name, { ...testEntries.ps }]]),
            };
            dsResponseMock.apiResponse.items[0].dsname = testEntries.ps.name;
            const testUriWithDiffQuery = testUris.ps.with({ query: "inDiff=true" });
            const lookupParentDirMock = vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
            const newContents = new Uint8Array([]);
            await DatasetFSProvider.instance.writeFile(testUriWithDiffQuery, newContents, { create: false, overwrite: true });

            expect(lookupParentDirMock).toHaveBeenCalledWith(testUriWithDiffQuery);
            const psEntry = session.entries.get("USER.DATA.PS")!;
            expect(psEntry.data?.length).toBe(0);
            expect(psEntry.inDiffView).toBe(true);
        });

        it("throws an error if entry doesn't exist and 'create' option is false", async () => {
            const session = {
                ...testEntries.session,
                entries: new Map(),
            };
            dsResponseMock.apiResponse.items[0].dsname = testEntries.ps.name;
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
            let err;
            try {
                await DatasetFSProvider.instance.writeFile(testUris.ps, new Uint8Array([]), { create: false, overwrite: true });
            } catch (error) {
                err = error;
                expect(err.code).toBe("FileNotFound");
            }
            expect(err).toBeDefined();
        });

        it("throws an error if entry exists and 'overwrite' option is false", async () => {
            const session = {
                ...testEntries.session,
                entries: new Map([[testEntries.ps.name, { ...testEntries.ps, wasAccessed: false }]]),
            };
            dsResponseMock.apiResponse.items[0].dsname = testEntries.ps.name;
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
            let err;
            try {
                await DatasetFSProvider.instance.writeFile(testUris.ps, new Uint8Array([]), { create: true, overwrite: false });
            } catch (error) {
                err = error;
                expect(err.code).toBe("FileExists");
            }
            expect(err).toBeDefined();
        });

        it("throws an error if the given URI is an existing PDS", async () => {
            const session = {
                ...testEntries.session,
                entries: new Map([[testEntries.ps.name, { ...testEntries.pds }]]),
            };
            dsResponseMock.apiResponse.items[0].dsname = testEntries.pds.name;
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
            let err;
            try {
                await DatasetFSProvider.instance.writeFile(testUris.ps, new Uint8Array([]), { create: true, overwrite: false });
            } catch (error) {
                err = error;
                expect(err.code).toBe("FileIsADirectory");
            }
            expect(err).toBeDefined();
        });
    });

    describe("read-only URIs", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("returns readonly permissions in stat for a data set opened with readonly=true", async () => {
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(null);
            vi.spyOn(DatasetFSProvider.instance as any, "statImplementation").mockResolvedValue(testEntries.ps);
            const res = await DatasetFSProvider.instance.stat(testUris.ps.with({ query: "readonly=true" }));
            expect(res.permissions).toBe(FilePermission.Readonly);
            expect(testEntries.ps.permissions).toBeUndefined();
        });

        it("returns readonly permissions in stat for a PDS member opened with readonly=true", async () => {
            const mockPdsEntry = {
                type: vscode.FileType.Directory,
                entries: new Map([["MEMBER1", testEntries.pdsMember]]),
            };
            vi.spyOn(DatasetFSProvider.instance as any, "readDirectoryImplementation").mockResolvedValue(mockPdsEntry);
            const res = await DatasetFSProvider.instance.stat(testUris.pdsMember.with({ query: "readonly=true" }));
            expect(res.permissions).toBe(FilePermission.Readonly);
        });

        it("does not return readonly permissions in stat without the readonly query", async () => {
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(null);
            vi.spyOn(DatasetFSProvider.instance as any, "statImplementation").mockResolvedValue(testEntries.ps);
            const res = await DatasetFSProvider.instance.stat(testUris.ps);
            expect(res).toBe(testEntries.ps);
        });

        it("rejects writeFile for a read-only URI", async () => {
            const lookupParentDirectorySpy = vi.spyOn(DatasetFSProvider.instance, "lookupParentDirectory");
            await expect(
                DatasetFSProvider.instance.writeFile(testUris.ps.with({ query: "readonly=true" }), new Uint8Array(), {
                    create: false,
                    overwrite: true,
                })
            ).rejects.toThrow("was opened in read-only mode");
            expect(lookupParentDirectorySpy).not.toHaveBeenCalled();
        });
    });

    describe("read-only rules and overrides", () => {
        let mockMvsApi: Record<string, Mock>;
        const resetReadOnly = (): void => {
            (ReadOnlyManagement as any).overrides.clear();
            (ReadOnlyManagement as any).ruleCache = undefined;
        };
        const makeReadOnly = (...paths: string[]): MockInstance =>
            vi.spyOn(ReadOnlyManagement, "isReadOnly").mockImplementation((uri: vscode.Uri) => paths.includes(uri.path));

        beforeEach(() => {
            mockMvsApi = {
                uploadFromBuffer: vi.fn().mockResolvedValue({ apiResponse: { etag: "NEWETAG" } }),
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: { items: [{ dsorg: "PO", dsname: testEntries.pds.name, lrecl: 80, recfm: "FB" }] },
                }),
                deleteDataSet: vi.fn(),
                renameDataSet: vi.fn(),
                renameDataSetMember: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            resetReadOnly();
        });

        afterEach(() => {
            resetReadOnly();
            vi.restoreAllMocks();
        });

        describe("writeFile", () => {
            it("rejects saving a read-only data set", async () => {
                makeReadOnly(testUris.ps.path);
                const session = { ...testEntries.session, entries: new Map([["USER.DATA.PS", { ...testEntries.ps }]]) };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
                await expect(
                    DatasetFSProvider.instance.writeFile(testUris.ps, new Uint8Array([1]), { create: false, overwrite: true })
                ).rejects.toThrow("USER.DATA.PS is read-only.");
                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
            });

            it("rejects saving a read-only member", async () => {
                makeReadOnly(testUris.pdsMember.path);
                const pdsEntry = { ...testEntries.pds, entries: new Map([["MEMBER1", { ...testEntries.pdsMember }]]) };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                await expect(
                    DatasetFSProvider.instance.writeFile(testUris.pdsMember, new Uint8Array([1]), { create: false, overwrite: true })
                ).rejects.toThrow("USER.DATA.PDS(MEMBER1) is read-only.");
                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
            });

            it("names the member when saving a member that inherits read-only from its PDS", async () => {
                ReadOnlyManagement.setReadOnly(testUris.pds, true);
                const pdsEntry = { ...testEntries.pds, entries: new Map([["MEMBER1", { ...testEntries.pdsMember }]]) };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                await expect(
                    DatasetFSProvider.instance.writeFile(testUris.pdsMember, new Uint8Array([1]), { create: false, overwrite: true })
                ).rejects.toThrow("USER.DATA.PDS(MEMBER1) is read-only.");
            });

            it("rejects creating a member in a read-only PDS", async () => {
                makeReadOnly(testUris.pds.path);
                const pdsEntry = { ...testEntries.pds, entries: new Map() };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                await expect(
                    DatasetFSProvider.instance.writeFile(testUris.pdsMember, new Uint8Array(), { create: true, overwrite: true })
                ).rejects.toThrow("USER.DATA.PDS is read-only.");
                expect(pdsEntry.entries.has("MEMBER1")).toBe(false);
                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
            });

            it("rejects creating a data set in a read-only profile", async () => {
                makeReadOnly(testUris.session.path);
                const session = { ...testEntries.session, entries: new Map() };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
                await expect(DatasetFSProvider.instance.writeFile(testUris.ps, new Uint8Array(), { create: true, overwrite: true })).rejects.toThrow(
                    "sestest is read-only."
                );
                expect(session.entries.size).toBe(0);
                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
            });

            it("allows saving an existing writable member in a read-only PDS", async () => {
                makeReadOnly(testUris.pds.path);
                const memberEntry = { ...testEntries.pdsMember, wasAccessed: true } as DsEntry;
                const pdsEntry = { ...testEntries.pds, entries: new Map([["MEMBER1", memberEntry]]) };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                const uploadEntrySpy = vi
                    .spyOn(DatasetFSProvider.instance as any, "uploadEntry")
                    .mockResolvedValue({ success: true, apiResponse: { etag: "NEWETAG" } });
                const contents = new Uint8Array([1, 2, 3]);
                await DatasetFSProvider.instance.writeFile(testUris.pdsMember, contents, { create: false, overwrite: true });
                expect(uploadEntrySpy).toHaveBeenCalledWith(memberEntry, contents, testUris.pdsMember, false, undefined);
            });

            it("checks the cache-only write after a member is created like any other new member", async () => {
                ReadOnlyManagement.setReadOnly(testUris.pds, true);
                const pdsEntry = { ...testEntries.pds, entries: new Map() };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                await expect(
                    DatasetFSProvider.instance.writeFile(testUris.pdsMember.with({ query: "skipUpload=true" }), new Uint8Array(), {
                        create: true,
                        overwrite: true,
                    })
                ).rejects.toThrow("USER.DATA.PDS is read-only.");
                expect(pdsEntry.entries.has("MEMBER1")).toBe(false);
            });

            it("rejects edits to a read-only data set in the conflict view", async () => {
                makeReadOnly(testUris.ps.path);
                const session = { ...testEntries.session, entries: new Map([["USER.DATA.PS", { ...testEntries.ps }]]) };
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(session);
                await expect(
                    DatasetFSProvider.instance.writeFile(testUris.ps.with({ query: "inDiff=true" }), new Uint8Array([4, 5, 6]), {
                        create: false,
                        overwrite: true,
                    })
                ).rejects.toThrow("USER.DATA.PS is read-only.");
                expect(mockMvsApi.uploadFromBuffer).not.toHaveBeenCalled();
            });
        });

        describe("delete", () => {
            it("rejects deleting a read-only data set", async () => {
                makeReadOnly(testUris.ps.path);
                await expect(DatasetFSProvider.instance.delete(testUris.ps, { recursive: false })).rejects.toThrow("USER.DATA.PS is read-only.");
                expect(mockMvsApi.deleteDataSet).not.toHaveBeenCalled();
            });

            it("rejects deleting a member that inherits read-only from its PDS", async () => {
                ReadOnlyManagement.setReadOnly(testUris.pds, true);
                await expect(DatasetFSProvider.instance.delete(testUris.pdsMember, { recursive: false })).rejects.toThrow(
                    "USER.DATA.PDS(MEMBER1) is read-only."
                );
                expect(mockMvsApi.deleteDataSet).not.toHaveBeenCalled();
            });

            it("deletes a writable member of a read-only PDS and removes its override", async () => {
                ReadOnlyManagement.setReadOnly(testUris.pds, true);
                ReadOnlyManagement.setReadOnly(testUris.pdsMember, false);
                const member = { ...testEntries.pdsMember };
                const pdsEntry = { ...testEntries.pds, entries: new Map([["MEMBER1", member]]), size: 1 };
                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(member);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);
                vi.spyOn(DatasetFSProvider.instance as any, "fireSoon").mockImplementation((() => undefined) as any);

                await DatasetFSProvider.instance.delete(testUris.pdsMember, { recursive: false });

                expect(mockMvsApi.deleteDataSet).toHaveBeenCalledWith(member.metadata.dsName, expect.anything());
                expect(pdsEntry.entries.has("MEMBER1")).toBe(false);
                // A new member with the same name starts out read-only like the rest of the PDS
                expect(ReadOnlyManagement.isReadOnly(testUris.pdsMember)).toBe(true);
            });

            it("rejects deleting a data set that inherits read-only from its profile", async () => {
                ReadOnlyManagement.setReadOnly(testUris.session, true);
                await expect(DatasetFSProvider.instance.delete(testUris.pds, { recursive: true })).rejects.toThrow("USER.DATA.PDS is read-only.");
                expect(mockMvsApi.deleteDataSet).not.toHaveBeenCalled();
            });
        });

        describe("rename", () => {
            it("rejects renaming a read-only data set", async () => {
                makeReadOnly(testUris.ps.path);
                await expect(
                    DatasetFSProvider.instance.rename(testUris.ps, testUris.ps.with({ path: "/sestest/USER.DATA.PS2" }), { overwrite: false })
                ).rejects.toThrow("USER.DATA.PS is read-only.");
                expect(mockMvsApi.renameDataSet).not.toHaveBeenCalled();
            });

            it("rejects renaming a data set to a read-only name", async () => {
                makeReadOnly("/sestest/ZXP.PUBLIC.PS");
                await expect(
                    DatasetFSProvider.instance.rename(testUris.ps, testUris.ps.with({ path: "/sestest/ZXP.PUBLIC.PS" }), { overwrite: false })
                ).rejects.toThrow("ZXP.PUBLIC.PS is read-only.");
                expect(mockMvsApi.renameDataSet).not.toHaveBeenCalled();
            });

            it("rejects renaming a member that inherits read-only from its PDS", async () => {
                ReadOnlyManagement.setReadOnly(testUris.pds, true);
                await expect(
                    DatasetFSProvider.instance.rename(testUris.pdsMember, testUris.pdsMember.with({ path: "/sestest/USER.DATA.PDS/MEMBER2" }), {
                        overwrite: false,
                    })
                ).rejects.toThrow("USER.DATA.PDS(MEMBER1) is read-only.");
                expect(mockMvsApi.renameDataSetMember).not.toHaveBeenCalled();
            });

            it("renames a writable member of a read-only PDS and keeps it writable under its new name", async () => {
                ReadOnlyManagement.setReadOnly(testUris.pds, true);
                ReadOnlyManagement.setReadOnly(testUris.pdsMember, false);
                const newUri = testUris.pdsMember.with({ path: "/sestest/USER.DATA.PDS/MEMBER2" });
                const member = { ...testEntries.pdsMember, metadata: new DsEntryMetadata({ profile: testProfile, path: "/USER.DATA.PDS/MEMBER1" }) };
                const pdsEntry = { ...testEntries.pds, entries: new Map([["MEMBER1", member]]) };
                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation((uri: Uri) =>
                    uri.path.endsWith("MEMBER2") ? (null as any) : member
                );
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(pdsEntry);

                await DatasetFSProvider.instance.rename(testUris.pdsMember, newUri, { overwrite: false });

                expect(mockMvsApi.renameDataSetMember).toHaveBeenCalledWith("USER.DATA.PDS", "MEMBER1", "MEMBER2");
                expect(ReadOnlyManagement.isReadOnly(newUri)).toBe(false);
                expect(ReadOnlyManagement.isReadOnly(testUris.pdsMember)).toBe(true);
            });

            it("rejects renaming a writable member to a name that is read-only", async () => {
                const newUri = testUris.pdsMember.with({ path: "/sestest/USER.DATA.PDS/PRODJOB" });
                makeReadOnly(newUri.path);
                await expect(DatasetFSProvider.instance.rename(testUris.pdsMember, newUri, { overwrite: false })).rejects.toThrow(
                    "USER.DATA.PDS(PRODJOB) is read-only."
                );
                expect(mockMvsApi.renameDataSetMember).not.toHaveBeenCalled();
            });
        });
    });

    describe("watch", () => {
        it("returns an empty Disposable object", () => {
            expect(DatasetFSProvider.instance.watch(testUris.pds, { recursive: false, excludes: [] })).toBeInstanceOf(Disposable);
        });
    });
    describe("stat", () => {
        it("returns the result of the 'lookup' function", async () => {
            const lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.ps);
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testEntries.ps.metadata.profile,
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: { items: [{ dsname: "USER.DATA.PS", dsorg: "PS" }] },
                }),
            } as any);
            await DatasetFSProvider.instance.stat(testUris.ps);
            expect(lookupMock).toHaveBeenCalledWith(testUris.ps, expect.anything());
        });
        it("returns readonly if the URI is in the conflict view", async () => {
            const lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.ps);
            const conflictUri = testUris.ps.with({ query: "conflict=true" });
            const res = await DatasetFSProvider.instance.stat(conflictUri);
            expect(res.permissions).toBe(FilePermission.Readonly);
            expect(lookupMock).toHaveBeenCalledWith(conflictUri, false);
        });
        it("returns readonly for a PDS member URI in the conflict view", async () => {
            const mockPdsEntry = {
                type: vscode.FileType.Directory,
                entries: new Map([["MEMBER1", testEntries.pdsMember]]),
            };
            vi.spyOn(DatasetFSProvider.instance as any, "readDirectoryImplementation").mockResolvedValue(mockPdsEntry);
            const conflictUri = testUris.pdsMember.with({ query: "conflict=true" });
            const res = await DatasetFSProvider.instance.stat(conflictUri);
            expect(res.permissions).toBe(FilePermission.Readonly);
        });
        it("returns a file as-is when query has inDiff parameter", async () => {
            const lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.ps);
            await expect(DatasetFSProvider.instance.stat(testUris.ps.with({ query: "inDiff=true" }))).resolves.toStrictEqual(testEntries.ps);
            expect(lookupMock).toHaveBeenCalledWith(testUris.ps.with({ query: "inDiff=true" }), false);
        });
        it("calls lookup for a profile URI", async () => {
            const lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.session);
            const res = await DatasetFSProvider.instance.stat(testUris.session);
            expect(lookupMock).toHaveBeenCalledWith(testUris.session, expect.anything());
            expect(res).toBe(testEntries.session);
        });
        it("attempts to fetch the resource if fetch=true is provided", async () => {
            const remoteLookupForResourceMock = vi
                .spyOn(DatasetFSProvider.instance as any, "remoteLookupForResource")
                .mockReturnValue(testEntries.ps);
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testEntries.ps.metadata.profile,
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: { items: [{ dsname: "USER.DATA.PS", dsorg: "PS" }] },
                }),
            } as any);
            const uriWithFetchQuery = testUris.ps.with({ query: "fetch=true" });
            await DatasetFSProvider.instance.stat(uriWithFetchQuery);
            expect(remoteLookupForResourceMock).toHaveBeenCalledWith(uriWithFetchQuery);
        });
        it("keeps the bumped mtime while the data set contents are invalidated and not yet read again", async () => {
            const bumpedMtime = Date.now() + 100000;
            const fakePs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
            fakePs.mtime = bumpedMtime;
            fakePs.data = null;
            fakePs.wasAccessed = false;
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(testEntries.session);
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: { items: [{ dsname: "USER.DATA.PS", dsorg: "PS", m4date: "2024-08-08", mtime: "12:34", msec: "00" }] },
                    commandResponse: "",
                }),
            } as any);

            await DatasetFSProvider.instance.stat(testUris.ps);

            expect(fakePs.mtime).toBe(bumpedMtime);
        });

        it("calls dataSet for PS and invalidates its data if mtime is newer", async () => {
            const fakePs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
            const lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(testEntries.session);
            const dataSetMock = vi.fn().mockResolvedValue({
                success: true,
                apiResponse: {
                    items: [{ dsname: "USER.DATA.PS", dsorg: "PS" }],
                },
                commandResponse: "",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                dataSet: dataSetMock,
            } as any);
            const res = await DatasetFSProvider.instance.stat(testUris.ps);
            expect(lookupMock).toHaveBeenCalledWith(testUris.ps, expect.anything());
            expect(dataSetMock).toHaveBeenCalledWith(path.posix.basename(testEntries.ps.metadata.extensionRemovedFromPath()), { attributes: true });
            expect(res).toStrictEqual({ ...fakePs });
            expect(fakePs.wasAccessed).toBe(false);
        });
        it("propagates an authentication error for a PDS member instead of reporting it as missing", async () => {
            const authError = new AuthCancelledError("sestest", "User cancelled authentication");
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(undefined);
            const remoteLookupMock = vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockRejectedValue(authError);

            await expect(DatasetFSProvider.instance.stat(testUris.pdsMember)).rejects.toThrow(authError);
            expect(remoteLookupMock).toHaveBeenCalled();
        });

        it("prompts for authentication if the type is token and token value is undefined", async () => {
            vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
                getCommonApi: () => ({
                    getSession: () => {
                        return { ...createIProfile(), ISession: { type: imperative.SessConstants.AUTH_TYPE_TOKEN } };
                    },
                }),
                registeredApiTypes: vi.fn().mockReturnValue(["zosmf"]),
            } as any);
            const promptForMissingCredentialsMock = vi.spyOn(AuthUtils, "promptForMissingCredentials").mockResolvedValueOnce(undefined);
            const remoteLookupMock = vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockResolvedValueOnce(testEntries.session);

            await DatasetFSProvider.instance.stat(testUris.ps.with({ query: "fetch=true" }));

            expect(promptForMissingCredentialsMock).toHaveBeenCalledWith(testProfile);
            // the request continues once the user has authenticated
            expect(remoteLookupMock).toHaveBeenCalled();
        });
        it("calls allMembers for a PDS member and invalidates its data if mtime is newer", async () => {
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValueOnce({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
            });

            const fakePdsMember = Object.assign(Object.create(Object.getPrototypeOf(testEntries.pdsMember)), testEntries.pdsMember);
            testEntries.pds.entries.set("MEMBER1", fakePdsMember);
            const allMembersMock = vi.fn().mockResolvedValue({
                success: true,
                apiResponse: {
                    items: [{ member: "MEMBER1", m4date: "2024-08-08", mtime: "12", msec: "30" }],
                },
                commandResponse: "",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                allMembers: allMembersMock,
            } as any);
            const mockPdsEntry = Object.assign(Object.create(Object.getPrototypeOf(testEntries.pds)), testEntries.pds);
            mockPdsEntry.entries = new Map([["MEMBER1", fakePdsMember]]);
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(mockPdsEntry);
            const res = await DatasetFSProvider.instance.stat(testUris.pdsMember);
            expect(res.type).toBe(fakePdsMember.type);
            expect(res.size).toBe(fakePdsMember.size);
            expect(fakePdsMember.wasAccessed).toBe(false);
        });

        it("looks up the resource before loading profile which may fail", async () => {
            const lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.ps);
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockImplementation(() => {
                throw new Error("invalid profile");
            });
            await expect(DatasetFSProvider.instance.stat(testUris.ps)).rejects.toThrow("invalid profile");
            expect(lookupMock).toHaveBeenCalledWith(testUris.ps, true);
        });

        it("should call lookupWithCache and perform remote lookup when entry is missing", async () => {
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testEntries.ps.metadata.profile,
            });

            const lookupSpy = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementationOnce(() => {
                return [];
            });

            const remoteLookupSpy = vi.spyOn(DatasetFSProvider.instance as any, "remoteLookupForResource").mockResolvedValue(testEntries.ps);

            const dataSetMock = vi.fn().mockResolvedValue({
                success: true,
                apiResponse: { items: [{ dsname: "USER.DATA.PS", dsorg: "PS" }] },
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ dataSet: dataSetMock } as any);
            const result = await DatasetFSProvider.instance.stat(testUris.ps);

            expect(lookupSpy).toHaveBeenCalled();
            expect(remoteLookupSpy).toHaveBeenCalledWith(testUris.ps);
            expect(result).toBe(testEntries.ps);
        });

        describe("error handling", () => {
            it("API response was unsuccessful for remote lookup", async () => {
                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.ps);
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });
                const exampleError = new Error("Response unsuccessful");
                const dataSetMock = vi.fn().mockRejectedValue(exampleError);
                // vi.spyOn(AuthUtils, "handleProfileAuthOnError").mockImplementation(() => {
                //     throw vscode.FileSystemError.Unavailable("Auth Cancelled");
                // });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    dataSet: dataSetMock,
                } as any);
                await expect(DatasetFSProvider.instance.stat(testUris.ps)).rejects.toThrow();
            });
        });
        let statSpy: any;
        describe("request caching", () => {
            beforeEach(() => {
                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(testEntries.ps);
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });
                statSpy = vi.spyOn(DatasetFSProvider.instance as any, "statImplementation");
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    dataSet: vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: { items: [{ dsname: "USER.DATA.PS", dsorg: "PS" }] },
                        commandResponse: "",
                    }),
                } as any);
                (DatasetFSProvider.instance as any).requestCache.clear();
            });
            it("should handle subsequent identical FS calls - should return the promise of the original request", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS", query: "fetch=true" });

                const call1 = DatasetFSProvider.instance.stat(testUri);
                const call2 = DatasetFSProvider.instance.stat(testUri);
                let [callResult1, callResult2] = await Promise.all([call1, call2]);
                expect(statSpy).toHaveBeenCalledTimes(1);
                expect(callResult1).toStrictEqual(callResult2);
            });
            it("should handle subsequent identical FS calls - 100 calls - should return the promise of the original request", async () => {
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS", query: "fetch=true" });
                const statSpy = vi
                    .spyOn(DatasetFSProvider.instance as any, "statImplementation")
                    .mockResolvedValue({ type: 1, ctime: 0, mtime: 0, size: 100 });
                const promises = Array.from({ length: 100 }, () => DatasetFSProvider.instance.stat(testUri));
                const results = await Promise.all(promises);
                expect(statSpy).toHaveBeenCalledTimes(1);

                const firstResult = results[0];
                results.forEach((result) => {
                    expect(result).toStrictEqual(firstResult);
                });
            });
            it("should handle subsequent FS calls - ignore falsy flags - should return the promise of the original request", async () => {
                const testUriFetchFalse = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS", query: "fetch=false" });
                const testUriNoQuery = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS" });

                const call1 = DatasetFSProvider.instance.stat(testUriFetchFalse);
                const call2 = DatasetFSProvider.instance.stat(testUriNoQuery);
                let [callResult1, callResult2] = await Promise.all([call1, call2]);
                expect(statSpy).toHaveBeenCalledTimes(1);
                expect(callResult1).toStrictEqual(callResult2);
            });
            it("should handle subsequent FS calls - trailing slash - should return the promise of the original request", async () => {
                const testUriTrailingSlash = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS/" });
                const testUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS" });

                const call1 = DatasetFSProvider.instance.stat(testUriTrailingSlash);
                const call2 = DatasetFSProvider.instance.stat(testUri);
                let [callResult1, callResult2] = await Promise.all([call1, call2]);
                expect(statSpy).toHaveBeenCalledTimes(1);
                expect(callResult1).toStrictEqual(callResult2);
            });
            it("should handle subsequent FS calls - different query parameters - should return the promise of the original request", async () => {
                const testUriFetchTrue = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS", query: "fetch=true" });
                const testUriConflictTrue = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS", query: "conflict=true" });

                const call1 = DatasetFSProvider.instance.stat(testUriFetchTrue);
                const call2 = DatasetFSProvider.instance.stat(testUriConflictTrue);
                let [callResult1, callResult2] = await Promise.all([call1, call2]);
                expect(statSpy).toHaveBeenCalledTimes(2);
                expect(callResult1).not.toStrictEqual(callResult2);
            });
            it("should handle subsequent FS calls - member calls of the same PDS - should return the promise of the original request", async () => {
                const testUriFetchTrue = Uri.from({ scheme: ZoweScheme.DS, path: "sestest/USER.DATA.PS/MEM1", query: "fetch=true" });
                const testUriConflictTrue = Uri.from({ scheme: ZoweScheme.DS, path: "sestest/USER.DATA.PS/MEM2", query: "fetch=true" });

                const mockPdsEntry = {
                    type: 2,
                    entries: new Map([
                        ["MEM1", { type: 1, size: 100 }],
                        ["MEM2", { type: 1, size: 200 }],
                    ]),
                };

                const statSpy = vi.spyOn(DatasetFSProvider.instance as any, "readDirectoryImplementation").mockResolvedValue(mockPdsEntry);
                const call1 = DatasetFSProvider.instance.stat(testUriFetchTrue);
                const call2 = DatasetFSProvider.instance.stat(testUriConflictTrue);

                let [callResult1, callResult2] = await Promise.all([call1, call2]);

                expect(statSpy).toHaveBeenCalledTimes(1);
                expect(callResult1).not.toStrictEqual(callResult2);
                expect((callResult1 as any).size).toBe(100);
                expect((callResult2 as any).size).toBe(200);
            });
        });
        it("should not make a system call when a member of the same PDS was already fetched", async () => {
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                allMembers: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            { member: "MEM1", m4date: "2024-08-08", mtime: "12", msec: "30" },
                            { member: "MEM2", m4date: "2024-08-08", mtime: "12", msec: "30" },
                        ],
                    },
                    commandResponse: "",
                }),
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: { items: [{ dsname: "USER.DATA.PDS", dsorg: "PO" }] },
                }),
            } as any);

            const fetchUri = Uri.from({ scheme: ZoweScheme.DS, path: "sestest/USER.DATA.PDS/MEM1", query: "fetch=true" });
            const localUri = Uri.from({ scheme: ZoweScheme.DS, path: "sestest/USER.DATA.PDS/MEM2" });

            const remoteLookupForResourceSpy = vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource");
            const lookupSpy = vi.spyOn(DatasetFSProvider.instance, "lookup");
            await DatasetFSProvider.instance.stat(fetchUri);
            await DatasetFSProvider.instance.stat(localUri);

            expect(remoteLookupForResourceSpy).toHaveBeenCalledWith(fetchUri.with({ path: "/sestest/USER.DATA.PDS" }));
            expect(lookupSpy).toHaveBeenCalledWith(fetchUri.with({ path: "/sestest/USER.DATA.PDS" }), false);
        });

        it("should make a system call if the entry is not in the cache", async () => {
            const allMembersMock = vi.fn().mockResolvedValue({
                success: true,
                apiResponse: {
                    items: [
                        { member: "MEM1", m4date: "2024-08-08", mtime: "12", msec: "30" },
                        { member: "MEM2", m4date: "2024-08-08", mtime: "12", msec: "30" },
                    ],
                },
                commandResponse: "",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                allMembers: allMembersMock,
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: { items: [{ dsname: "USER.DATA.PDS.NEW", dsorg: "PO" }] },
                }),
            } as any);

            const fetchUri = Uri.from({ scheme: ZoweScheme.DS, path: "sestest/USER.DATA.PDS.NEW/MEM1" });

            const remoteLookupForResourceSpy = vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource");

            await DatasetFSProvider.instance.stat(fetchUri);

            expect(remoteLookupForResourceSpy).toHaveBeenCalledWith(fetchUri.with({ path: "/sestest/USER.DATA.PDS.NEW" }));
        });
        describe("PDS member stat cache lookup behavior", () => {
            it("fetches members from remote when the PDS directory exists locally but the member is not in the cache", async () => {
                const allMembersMock = vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [{ member: "MEM1", m4date: "2024-08-08", mtime: "12", msec: "30" }],
                    },
                    commandResponse: "",
                });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    allMembers: allMembersMock,
                } as any);

                const sessionUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest" });
                DatasetFSProvider.instance.createDirectory(sessionUri);
                const pdsUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.UNCACHED.PDS" });
                DatasetFSProvider.instance.createDirectory(pdsUri);

                const pdsEntry = DatasetFSProvider.instance.lookup(pdsUri, true) as PdsEntry;

                const memberUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.UNCACHED.PDS/MEM1" });
                const res = await DatasetFSProvider.instance.stat(memberUri);

                expect(allMembersMock).toHaveBeenCalledWith("USER.UNCACHED.PDS", { attributes: true });
                expect(res).toBeDefined();
                expect(pdsEntry.entries.has("MEM1")).toBe(true);
            });

            it("uses cached member stat without making a second remote call when the member exists in the parent PDS entries map", async () => {
                const allMembersMock = vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            { member: "MEM1", m4date: "2024-08-08", mtime: "12", msec: "30" },
                            { member: "MEM2", m4date: "2024-08-08", mtime: "12", msec: "30" },
                        ],
                    },
                    commandResponse: "",
                });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    allMembers: allMembersMock,
                } as any);

                const sessionUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest" });
                DatasetFSProvider.instance.createDirectory(sessionUri);
                const pdsUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.CACHED.PDS" });
                DatasetFSProvider.instance.createDirectory(pdsUri);

                const member1Uri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.CACHED.PDS/MEM1" });
                const member2Uri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.CACHED.PDS/MEM2" });

                await DatasetFSProvider.instance.stat(member1Uri);
                expect(allMembersMock).toHaveBeenCalledTimes(1);

                const res = await DatasetFSProvider.instance.stat(member2Uri);
                expect(allMembersMock).toHaveBeenCalledTimes(1);
                expect(res).toBeDefined();
            });
        });

        describe("mtime update scenarios", () => {
            it("should update mtime when m4date is provided with separate mtime and msec fields", async () => {
                const fakePs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
                fakePs.mtime = 1000; // Set initial mtime to a different value

                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(testEntries.session);
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });

                const dataSetMock = vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            {
                                name: "USER.DATA.PS",
                                dsorg: "PS",
                                m4date: "2024-08-08",
                                mtime: "12:34:56",
                                msec: "123",
                            },
                        ],
                    },
                    commandResponse: "",
                });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    dataSet: dataSetMock,
                } as any);

                const result = await DatasetFSProvider.instance.stat(testUris.ps);

                // Verify the mtime was updated to the new calculated value
                const expectedTime = dayjs("2024-08-08 12:34:56:123").valueOf();
                expect(result.mtime).toBe(expectedTime);
                expect(fakePs.wasAccessed).toBe(false);
            });

            it("should update mtime when m4date is provided without separate mtime field", async () => {
                const fakePs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
                fakePs.mtime = 1000; // Set initial mtime to a different value

                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(testEntries.session);
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });

                const dataSetMock = vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            {
                                name: "USER.DATA.PS",
                                dsorg: "PS",
                                m4date: "2024-08-08T14:30:15.789Z",
                            },
                        ],
                    },
                    commandResponse: "",
                });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    dataSet: dataSetMock,
                } as any);

                const result = await DatasetFSProvider.instance.stat(testUris.ps);

                // Verify the mtime was updated using just the m4date
                const expectedTime = dayjs("2024-08-08T14:30:15.789Z").valueOf();
                expect(result.mtime).toBe(expectedTime);
                expect(fakePs.wasAccessed).toBe(false);
            });

            it("should not bump mtime when m4date is missing (regression: VS Code FILE_MODIFIED_SINCE)", async () => {
                // Regression test for https://github.com/zowe/zowe-explorer-vscode/issues/4206:
                // When the data set has no modification attributes, `stat()` previously updated
                // `entry.mtime = Date.now()` on every call. This caused VS Code's built-in
                // `FileService.validateWriteFile` to detect a stale write on save and trigger the
                // "content of the file is newer" prompt. The provider must keep `mtime` stable
                // across calls when the API has no time data.
                const initialMtime = 1000;
                const fakePs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
                fakePs.mtime = initialMtime;
                fakePs.wasAccessed = true;

                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(testEntries.session);
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });

                const dataSetMock = vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            {
                                name: "USER.DATA.PS",
                                dsorg: "PS",
                                m4date: undefined,
                            },
                        ],
                    },
                    commandResponse: "",
                });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    dataSet: dataSetMock,
                } as any);

                const result1 = await DatasetFSProvider.instance.stat(testUris.ps);

                expect(result1.mtime).toBe(initialMtime);
                expect(fakePs.wasAccessed).toBe(false);

                // Clear the request cache so the next stat actually re-runs and reset wasAccessed
                // to simulate a subsequent read between save attempts.
                DatasetFSProvider.instance.requestCache.clear();
                fakePs.wasAccessed = true;

                const result2 = await DatasetFSProvider.instance.stat(testUris.ps);

                // The mtime returned must be stable across stat calls so VS Code does not
                // mistakenly think the file has changed externally between the model's resolve
                // time and the save time.
                expect(result2.mtime).toBe(initialMtime);
                expect(fakePs.wasAccessed).toBe(false);
            });

            it("should not update entry when mtime matches the calculated new time", async () => {
                const expectedTime = dayjs("2024-08-08 12:34:56:123").valueOf();
                const fakePs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
                fakePs.mtime = expectedTime; // Set mtime to match what will be calculated
                fakePs.wasAccessed = true; // Set to true to verify it's not changed

                vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
                vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(testEntries.session);
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });

                const dataSetMock = vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            {
                                name: "USER.DATA.PS",
                                dsorg: "PS",
                                m4date: "2024-08-08",
                                mtime: "12:34:56",
                                msec: "123",
                            },
                        ],
                    },
                    commandResponse: "",
                });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                    dataSet: dataSetMock,
                } as any);

                const result = await DatasetFSProvider.instance.stat(testUris.ps);

                // Verify the mtime was not changed and wasAccessed remains true
                expect(result.mtime).toBe(expectedTime);
                expect(fakePs.wasAccessed).toBe(true); // Should remain unchanged
            });
        });
    });

    describe("fetchEntriesForDataset", () => {
        it("calls allMembers to get the PDS members", async () => {
            const allMembersMock = vi.fn().mockResolvedValue({
                success: true,
                apiResponse: {
                    items: ["MEMBER1", "MEMBER2", "MEMBER3"].map((m) => ({ member: m })),
                },
                commandResponse: "",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                allMembers: allMembersMock,
            } as any);
            const fakePds = Object.assign(Object.create(Object.getPrototypeOf(testEntries.pds)), testEntries.pds);
            await (DatasetFSProvider.instance as any).fetchEntriesForDataset(fakePds, testUris.pds, {
                isRoot: false,
                slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testProfile,
            });
            expect(allMembersMock).toHaveBeenCalled();
        });

        it("keeps the bumped member mtime while the member contents are invalidated and not yet read again", async () => {
            const bumpedMtime = Date.now() + 100000;
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                allMembers: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: { items: [{ member: "MEM1", m4date: "2024-08-08", mtime: "12", msec: "30" }] },
                    commandResponse: "",
                }),
            } as any);
            const fakePds = Object.assign(Object.create(Object.getPrototypeOf(testEntries.pds)), testEntries.pds);
            const invalidatedMember = new DsEntry("MEM1", true);
            invalidatedMember.metadata = new DsEntryMetadata({ ...fakePds.metadata, path: path.posix.join(fakePds.metadata.path, "MEM1") });
            invalidatedMember.mtime = bumpedMtime;
            invalidatedMember.data = null;
            invalidatedMember.wasAccessed = false;
            fakePds.entries = new Map([["MEM1", invalidatedMember]]);

            await (DatasetFSProvider.instance as any).fetchEntriesForDataset(fakePds, testUris.pds, {
                isRoot: false,
                slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testProfile,
            });

            expect((fakePds.entries.get("MEM1") as DsEntry).mtime).toBe(bumpedMtime);
        });

        it("does not bump member mtime when m4date is missing (regression: VS Code FILE_MODIFIED_SINCE)", async () => {
            // Regression test for https://github.com/zowe/zowe-explorer-vscode/issues/4206:
            // PDS members created without ISPF stats (e.g., from REXX automation) come back from
            // `allMembers` without `m4date`. Before the fix, every directory listing reset
            // `tempEntry.mtime = Date.now()`, which caused VS Code's stale-write detection to
            // raise a "content of the file is newer" prompt on save.
            const allMembersMock = vi.fn().mockResolvedValue({
                success: true,
                apiResponse: {
                    items: [{ member: "MEM1" }],
                },
                commandResponse: "",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                allMembers: allMembersMock,
            } as any);

            const fakePds = Object.assign(Object.create(Object.getPrototypeOf(testEntries.pds)), testEntries.pds);
            const initialMtime = 1000;
            const existingMember = new DsEntry("MEM1", true);
            existingMember.metadata = new DsEntryMetadata({ ...fakePds.metadata, path: path.posix.join(fakePds.metadata.path, "MEM1") });
            existingMember.mtime = initialMtime;
            existingMember.wasAccessed = true;
            fakePds.entries = new Map([["MEM1", existingMember]]);

            await (DatasetFSProvider.instance as any).fetchEntriesForDataset(fakePds, testUris.pds, {
                isRoot: false,
                slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testProfile,
            });

            const memberAfter = fakePds.entries.get("MEM1") as DsEntry;
            expect(memberAfter.mtime).toBe(initialMtime);
            expect(memberAfter.wasAccessed).toBe(false);

            // A second listing must keep the mtime stable so VS Code's resolved-stat mtime
            // matches the stat returned during VS Code's `validateWriteFile`, avoiding the spurious conflict.
            await (DatasetFSProvider.instance as any).fetchEntriesForDataset(fakePds, testUris.pds, {
                isRoot: false,
                slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testProfile,
            });
            expect((fakePds.entries.get("MEM1") as DsEntry).mtime).toBe(initialMtime);
        });
        it("calls handleProfileAuthOnError in the case of an API error", async () => {
            const allMembersMock = vi
                .fn()
                .mockRejectedValueOnce(
                    new imperative.ImperativeError({
                        msg: "All configured authentication methods failed",
                    })
                )
                .mockRejectedValueOnce(
                    new imperative.ImperativeError({
                        msg: "Auth Cancelled",
                    })
                );
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                allMembers: allMembersMock,
            } as any);
            vi.spyOn(AuthHandler, "lockProfile").mockImplementation((() => undefined) as any);

            const handleProfileAuthOnErrorMock = vi.spyOn(AuthUtils, "handleProfileAuthOnError").mockImplementation(async () => {
                throw vscode.FileSystemError.Unavailable("User cancelled SSO authentication");
            });
            const fakePds = Object.assign(Object.create(Object.getPrototypeOf(testEntries.pds)), testEntries.pds);
            await expect(
                (DatasetFSProvider.instance as any).fetchEntriesForDataset(fakePds, testUris.pds, {
                    isRoot: false,
                    slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testProfile,
                })
            ).rejects.toThrow();
            expect(allMembersMock).toHaveBeenCalled();
            expect(handleProfileAuthOnErrorMock).toHaveBeenCalled();
        });
    });

    describe("fetchEntriesForDataset - member change notifications", () => {
        // `fireSoon` batches events behind a short debounce, so listings must be given time to flush.
        const DEBOUNCE_FLUSH_MS = 25;

        const uriInfo = (): any => ({
            isRoot: false,
            slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
            profileName: "sestest",
            profile: testProfile,
        });

        /** Builds a PDS entry whose member cache is already populated with the given names. */
        const cachedPds = (...memberNames: string[]): PdsEntry => {
            const pds = Object.assign(Object.create(Object.getPrototypeOf(testEntries.pds)), testEntries.pds) as PdsEntry;
            pds.entries = new Map(
                memberNames.map((name) => {
                    const member = new DsEntry(name, true);
                    member.metadata = new DsEntryMetadata({ ...pds.metadata, path: path.posix.join(pds.metadata.path, name) });
                    return [name, member];
                })
            );
            return pds;
        };

        /**
         * Mocks the next `allMembers` response.
         * @param members Member names to return, or `undefined` to simulate a response carrying no member array
         */
        const mockListing = (members?: string[], success = true): Mock => {
            const allMembers = vi.fn().mockResolvedValue({
                success,
                apiResponse: members != null ? { items: members.map((member) => ({ member })) } : {},
                commandResponse: "",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ allMembers } as any);
            return allMembers;
        };

        /**
         * Lists the PDS and returns every event `onDidChangeFile` emitted while doing so. The events are
         * copied out of the batch as it arrives, since `fireSoon` empties its buffer in place after firing.
         */
        const refresh = async (pds: PdsEntry, uri: Uri = testUris.pds): Promise<vscode.FileChangeEvent[]> => {
            const emitted: vscode.FileChangeEvent[] = [];
            const subscription = DatasetFSProvider.instance.onDidChangeFile((events) => emitted.push(...events));
            try {
                await (DatasetFSProvider.instance as any).fetchEntriesForDataset(pds, uri, uriInfo());
                await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_FLUSH_MS));
            } finally {
                subscription.dispose();
            }
            return emitted;
        };

        const eventsOfType = (events: vscode.FileChangeEvent[], type: vscode.FileChangeType): string[] =>
            events.filter((event) => event.type === type).map((event) => event.uri.path);

        beforeEach(() => {
            // Drop anything a previous test left queued so each listing starts from a clean batch.
            const provider = DatasetFSProvider.instance as any;
            clearTimeout(provider._fireSoonHandle);
            provider._fireSoonHandle = undefined;
            provider._bufferedEvents.length = 0;
        });

        it("emits Created for a member added since the last listing, and Changed for its PDS", async () => {
            const pds = cachedPds("MEMBER1", "MEMBER2");
            mockListing(["MEMBER1", "MEMBER2", "MEMBER3"]);

            const events = await refresh(pds);

            expect(eventsOfType(events, vscode.FileChangeType.Created)).toEqual(["/sestest/USER.DATA.PDS/MEMBER3"]);
            expect(eventsOfType(events, vscode.FileChangeType.Changed)).toEqual(["/sestest/USER.DATA.PDS"]);
            expect(eventsOfType(events, vscode.FileChangeType.Deleted)).toEqual([]);
        });

        it("emits Deleted for a cached member missing from the listing, and Changed for its PDS", async () => {
            const pds = cachedPds("MEMBER1", "MEMBER2", "MEMBER3");
            mockListing(["MEMBER1", "MEMBER3"]);

            const events = await refresh(pds);

            expect(eventsOfType(events, vscode.FileChangeType.Deleted)).toEqual(["/sestest/USER.DATA.PDS/MEMBER2"]);
            expect(eventsOfType(events, vscode.FileChangeType.Changed)).toEqual(["/sestest/USER.DATA.PDS"]);
            expect(eventsOfType(events, vscode.FileChangeType.Created)).toEqual([]);
        });

        it("drops members that disappeared remotely from the cache", async () => {
            const pds = cachedPds("MEMBER1", "MEMBER2", "MEMBER3");
            mockListing(["MEMBER1", "MEMBER3"]);

            await refresh(pds);

            expect(pds.entries.has("MEMBER2")).toBe(false);
            expect([...pds.entries.keys()]).toEqual(["MEMBER1", "MEMBER3"]);
        });

        it("adds members that appeared remotely to the cache", async () => {
            const pds = cachedPds("MEMBER1");
            mockListing(["MEMBER1", "MEMBER2"]);

            await refresh(pds);

            expect(pds.entries.has("MEMBER2")).toBe(true);
            const newMember = pds.entries.get("MEMBER2");
            expect(FsDatasetsUtils.isMemberEntry(newMember)).toBe(true);
            expect(newMember.metadata.path).toBe("/USER.DATA.PDS/MEMBER2");
        });

        it("emits nothing when consecutive listings return the same members", async () => {
            const pds = cachedPds("MEMBER1", "MEMBER2");
            mockListing(["MEMBER1", "MEMBER2"]);

            expect(await refresh(pds)).toEqual([]);
            expect(await refresh(pds)).toEqual([]);
        });

        it("builds the cache key and parent URI from a member URI that carries query params", () => {
            const provider = DatasetFSProvider.instance as any;
            const memberUri = testUris.pdsMember.with({ query: "fetch=true" });

            // Only truthy flags contribute to the request-reuse key, so a plain URI shares no key with a fetch.
            expect(provider.getQueryKey(memberUri)).toBe("_fetch=true");
            expect(provider.getQueryKey(testUris.pdsMember)).toBe("");
            expect(provider.isPdsMemberUri(memberUri)).toBe(true);
            expect(provider.isPdsMemberUri(testUris.pds)).toBe(false);
            expect(provider.isPdsMemberUri(testUris.session)).toBe(false);

            // The parent event is addressed to the PDS itself, with the child's query stripped.
            DatasetFSProvider.instance.fireSoon({ type: vscode.FileChangeType.Created, uri: memberUri });
            const parentEvent = provider._bufferedEvents.find((event: vscode.FileChangeEvent) => event.uri.path === testUris.pds.path);
            expect(parentEvent).toMatchObject({ type: vscode.FileChangeType.Changed });
            expect(parentEvent.uri.scheme).toBe(ZoweScheme.DS);
            expect(parentEvent.uri.query).toBe("");
        });

        it("keeps the cache and emits nothing when the listing carries no member array", async () => {
            const pds = cachedPds("MEMBER1", "MEMBER2");
            mockListing(undefined, false);

            const events = await refresh(pds);

            expect(events).toEqual([]);
            expect([...pds.entries.keys()]).toEqual(["MEMBER1", "MEMBER2"]);
        });

        it("clears the cache and emits one Changed for the PDS when every member was removed", async () => {
            const pds = cachedPds("MEMBER1", "MEMBER2");
            mockListing([]);

            const events = await refresh(pds);

            expect(pds.entries.size).toBe(0);
            expect(eventsOfType(events, vscode.FileChangeType.Deleted)).toEqual(["/sestest/USER.DATA.PDS/MEMBER1", "/sestest/USER.DATA.PDS/MEMBER2"]);
            expect(eventsOfType(events, vscode.FileChangeType.Changed)).toEqual(["/sestest/USER.DATA.PDS"]);
        });

        it("emits nothing for an initial listing, so an empty cache is not reported as mass creation", async () => {
            const pds = cachedPds();
            mockListing(["MEMBER1", "MEMBER2"]);

            expect(await refresh(pds)).toEqual([]);
            expect([...pds.entries.keys()]).toEqual(["MEMBER1", "MEMBER2"]);
        });

        it("emits Created for a member that appeared in a PDS that was listed while empty", async () => {
            const pds = cachedPds();
            mockListing([]);
            expect(await refresh(pds)).toEqual([]);

            mockListing(["MEMBER1"]);
            const events = await refresh(pds);

            expect(eventsOfType(events, vscode.FileChangeType.Created)).toEqual(["/sestest/USER.DATA.PDS/MEMBER1"]);
            expect(eventsOfType(events, vscode.FileChangeType.Changed)).toEqual(["/sestest/USER.DATA.PDS"]);
        });
    });

    describe("fetchEntriesForProfile", () => {
        it("calls _handleError in the case of an API error", async () => {
            const dataSetsMatchingPattern = vi.fn().mockRejectedValue(new Error("API error"));
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                dataSetsMatchingPattern,
            } as any);
            const fakeSession = Object.assign(Object.create(Object.getPrototypeOf(testEntries.session)), testEntries.session);
            const _handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);
            const lookupAsDirMock = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(fakeSession);
            await (DatasetFSProvider.instance as any).fetchEntriesForProfile(
                testUris.session,
                {
                    isRoot: true,
                    slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testProfile,
                },
                "PUBLIC.*"
            );
            expect(_handleErrorMock).toHaveBeenCalled();
            expect(lookupAsDirMock).toHaveBeenCalled();
        });
    });

    describe("fetchDataset", () => {
        describe("calls dataSet to verify that the data set exists on the mainframe", () => {
            describe("PS", () => {
                it("prompts for authentication when the profile has no credentials", async () => {
                    vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
                        getCommonApi: () => ({
                            getSession: () => ({ ISession: { type: imperative.SessConstants.AUTH_TYPE_NONE } }),
                        }),
                        registeredApiTypes: vi.fn().mockReturnValue(["zosmf"]),
                    } as any);
                    const promptForMissingCredentialsMock = vi.spyOn(AuthUtils, "promptForMissingCredentials").mockResolvedValueOnce(undefined);
                    // a data set name that no other test relies on, since the provider caches the entry
                    const noCredsUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.NOCREDS" });
                    const dataSetMock = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: { items: [{ dsname: "USER.DATA.NOCREDS" }] },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ dataSet: dataSetMock } as any);

                    await (DatasetFSProvider.instance as any).fetchDataset(noCredsUri, {
                        isRoot: false,
                        slashAfterProfilePos: noCredsUri.path.indexOf("/", 1),
                        profileName: "sestest",
                        profile: testProfile,
                    });

                    expect(promptForMissingCredentialsMock).toHaveBeenCalledWith(testProfile);
                    // the data set request is sent once the user has authenticated
                    expect(dataSetMock).toHaveBeenCalled();
                });

                it("non-existent PS URI", async () => {
                    const dataSetMock = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: {
                            items: [],
                        },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                        dataSet: dataSetMock,
                    } as any);
                    try {
                        await (DatasetFSProvider.instance as any).fetchDataset(testUris.ps, {
                            isRoot: false,
                            slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                            profileName: "sestest",
                            profile: testProfile,
                        });
                        expect("fetchDataset should have thrown").toBe("Error");
                    } catch (e) {
                        expect(e.message).toBe(testUris.ps.toString(true));
                    }
                    expect(dataSetMock).toHaveBeenCalled();
                });

                it("non-existent URI", async () => {
                    const dataSetMock = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: {
                            items: [{ dsname: "USER.DATA.PS" }],
                        },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                        dataSet: dataSetMock,
                    } as any);
                    await (DatasetFSProvider.instance as any).fetchDataset(testUris.ps, {
                        isRoot: false,
                        slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                        profileName: "sestest",
                        profile: testProfile,
                    });
                    expect(dataSetMock).toHaveBeenCalled();
                });

                it("treats non-exact dataset API results as missing", async () => {
                    const targetUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA" });
                    const dataSetMock = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: {
                            items: [{ dsname: "USER.DATA.PS" }],
                        },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                        dataSet: dataSetMock,
                    } as any);

                    await expect(
                        (DatasetFSProvider.instance as any).fetchDataset(targetUri, {
                            isRoot: false,
                            slashAfterProfilePos: targetUri.path.indexOf("/", 1),
                            profileName: "sestest",
                            profile: testProfile,
                        })
                    ).rejects.toThrow();
                    expect(dataSetMock).toHaveBeenCalledWith("USER.DATA", { attributes: true, maxLength: 1 });
                });

                it("existing URI", async () => {
                    const fakePs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
                    vi.spyOn(DatasetFSProvider.instance, "lookup").mockReturnValue(fakePs);
                    const writeFileSpy = vi.spyOn(DatasetFSProvider.instance as any, "writeFile");
                    await (DatasetFSProvider.instance as any).fetchDataset(testUris.ps, {
                        isRoot: false,
                        slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                        profileName: "sestest",
                        profile: testProfile,
                    });
                    expect(writeFileSpy).not.toHaveBeenCalled();
                });
            });

            describe("PDS", () => {
                it("non-existent PDS URI", async () => {
                    const dataSetMock = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: {
                            items: [],
                        },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                        dataSet: dataSetMock,
                    } as any);
                    vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation(() => {
                        throw FileSystemError.FileNotFound(testUris.pds);
                    });
                    try {
                        await (DatasetFSProvider.instance as any).fetchDataset(testUris.pds, {
                            isRoot: false,
                            slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                            profileName: "sestest",
                            profile: testProfile,
                        });
                        // Fail test if above expression doesn't throw anything.
                        expect(true).toBe(false);
                    } catch (e) {
                        expect(e.message).toBe(testUris.pds.toString(true));
                    }
                });
                it("non-existent URI", async () => {
                    const dataSetMock = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: {
                            items: [{ dsname: "USER.DATA.PDS", dsorg: "PO" }],
                        },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                        dataSet: dataSetMock,
                    } as any);
                    const lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation(() => {
                        throw FileSystemError.FileNotFound(testUris.pds);
                    });
                    const createDirMock = vi.spyOn(DatasetFSProvider.instance, "createDirectory").mockImplementation((() => undefined) as any);
                    const lookupDirMock = vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(testEntries.pds);
                    const fetchEntriesForDatasetMock = vi
                        .spyOn(DatasetFSProvider.instance as any, "fetchEntriesForDataset")
                        .mockImplementation((() => undefined) as any);
                    await (DatasetFSProvider.instance as any).fetchDataset(testUris.pds, {
                        isRoot: false,
                        slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                        profileName: "sestest",
                        profile: testProfile,
                    });
                    expect(lookupMock).toHaveBeenCalledWith(testUris.pds, false);
                    expect(lookupDirMock).toHaveBeenCalledWith(testUris.pds, false);
                    expect(createDirMock).toHaveBeenCalledWith(testUris.pds);
                    expect(dataSetMock).toHaveBeenCalled();
                    expect(fetchEntriesForDatasetMock).toHaveBeenCalled();
                });
            });

            describe("PDS member", () => {
                it("non-existent member URI", async () => {
                    const allMembersMockNoMatch = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: {
                            items: [
                                {
                                    member: "NOMATCH",
                                },
                            ],
                        },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                        allMembers: allMembersMockNoMatch,
                    } as any);
                    try {
                        await (DatasetFSProvider.instance as any).fetchDataset(testUris.pdsMember, {
                            isRoot: false,
                            slashAfterProfilePos: testUris.pds.path.indexOf("/", 1),
                            profileName: "sestest",
                            profile: testProfile,
                        });
                        // Fail test if above expression doesn't throw anything.
                        expect(true).toBe(false);
                    } catch (e) {
                        expect(e.message).toBe(testUris.pdsMember.toString(true));
                    }
                    expect(allMembersMockNoMatch).toHaveBeenCalledWith("USER.DATA.PDS");
                });
                it("existing member URI", async () => {
                    const allMembersMock = vi.fn().mockResolvedValue({
                        success: true,
                        apiResponse: {
                            items: [
                                {
                                    member: "MEMBER1",
                                },
                            ],
                        },
                        commandResponse: "",
                    });
                    vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                        allMembers: allMembersMock,
                    } as any);
                    await (DatasetFSProvider.instance as any).fetchDataset(testUris.pdsMember, {
                        isRoot: false,
                        slashAfterProfilePos: testUris.pdsMember.path.indexOf("/", 1),
                        profileName: "sestest",
                        profile: testProfile,
                    });
                    expect(allMembersMock).toHaveBeenCalledWith("USER.DATA.PDS");
                });
            });
        });
        it("calls _handleError whenever an unknown filesystem error occurs", async () => {
            vi.spyOn(DatasetFSProvider.instance, "lookup").mockImplementation(() => {
                throw new Error("unknown fs error");
            });
            await expect(
                (DatasetFSProvider.instance as any).fetchDataset(testUris.ps, {
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testProfile,
                })
            ).rejects.toThrow();
        });
    });

    describe("delete", () => {
        it("successfully deletes a PS entry", async () => {
            const fakePs = { ...testEntries.ps };
            const fakeSession = { ...testEntries.session, entries: new Map() };
            fakeSession.entries.set("USER.DATA.PS", fakePs);
            const mockMvsApi = {
                deleteDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const _lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
            const fireSoonMock = vi.spyOn(DatasetFSProvider.instance as any, "fireSoon").mockImplementation((() => undefined) as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakeSession);

            await DatasetFSProvider.instance.delete(testUris.ps, { recursive: false });
            expect(mockMvsApi.deleteDataSet).toHaveBeenCalledWith(fakePs.name, { responseTimeout: undefined });
            expect(_lookupMock).toHaveBeenCalledWith(testUris.ps, false);
            expect(fireSoonMock).toHaveBeenCalled();

            expect(fakeSession.entries.has(fakePs.name)).toBe(false);
        });

        it("successfully deletes a PDS member", async () => {
            const fakePdsMember = { ...testEntries.pdsMember };
            const fakePds = new PdsEntry("USER.DATA.PDS");
            fakePds.entries.set("MEMBER1", fakePdsMember);
            const mockMvsApi = {
                deleteDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const _lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePdsMember);
            const fireSoonMock = vi.spyOn(DatasetFSProvider.instance as any, "fireSoon").mockImplementation((() => undefined) as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakePds);

            await DatasetFSProvider.instance.delete(testUris.pdsMember, { recursive: false });
            expect(mockMvsApi.deleteDataSet).toHaveBeenCalledWith(`${fakePds.name}(${fakePdsMember.name})`, { responseTimeout: undefined });
            expect(_lookupMock).toHaveBeenCalledWith(testUris.pdsMember, false);
            expect(fireSoonMock).toHaveBeenCalled();

            expect(fakePds.entries.has(fakePdsMember.name)).toBe(false);
        });

        it("successfully deletes a PDS", async () => {
            const fakePds = { ...testEntries.pds };
            const mockMvsApi = {
                deleteDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const _lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePds);
            const fireSoonMock = vi.spyOn(DatasetFSProvider.instance as any, "fireSoon").mockImplementation((() => undefined) as any);
            vi.spyOn(FsDatasetsUtils, "isPdsEntry").mockReturnValue(true);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });

            await DatasetFSProvider.instance.delete(testUris.pds, { recursive: false });
            expect(mockMvsApi.deleteDataSet).toHaveBeenCalledWith(fakePds.name, { responseTimeout: undefined });
            expect(_lookupMock).toHaveBeenCalledWith(testUris.pds, false);
            expect(fireSoonMock).toHaveBeenCalled();
        });

        it("successfully deletes a VSAM", async () => {
            const fakeVsam = { ...testEntries.vsam };
            const mockMvsApi = {
                deleteDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const _lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakeVsam);
            const fireSoonMock = vi.spyOn(DatasetFSProvider.instance as any, "fireSoon").mockImplementation((() => undefined) as any);
            vi.spyOn(FsDatasetsUtils, "isPdsEntry").mockReturnValue(true);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });

            await DatasetFSProvider.instance.delete(testUris.vsam, { recursive: false });
            expect(mockMvsApi.deleteDataSet).toHaveBeenCalledWith(fakeVsam.name, { responseTimeout: undefined, volume: fakeVsam.stats.vol });
            expect(_lookupMock).toHaveBeenCalledWith(testUris.vsam, false);
            expect(fireSoonMock).toHaveBeenCalled();
        });

        it("throws an error if it could not delete an entry", async () => {
            const fakePs = { ...testEntries.ps };
            const fakeSession = { ...testEntries.session, entries: new Map() };
            fakeSession.entries.set("USER.DATA.PS", fakePs);

            const sampleError = new Error("Data set does not exist on remote");
            const mockMvsApi = {
                deleteDataSet: vi.fn().mockRejectedValue(sampleError),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            const _lookupMock = vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(fakePs);
            const fireSoonMock = vi.spyOn(DatasetFSProvider.instance as any, "fireSoon").mockImplementation((() => undefined) as any);
            const handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockResolvedValue(undefined);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakeSession);

            await expect(DatasetFSProvider.instance.delete(testUris.ps, { recursive: false })).rejects.toThrow();
            expect(mockMvsApi.deleteDataSet).toHaveBeenCalledWith(fakePs.name, { responseTimeout: undefined });
            expect(_lookupMock).toHaveBeenCalledWith(testUris.ps, false);
            expect(fireSoonMock).not.toHaveBeenCalled();
            expect(handleErrorMock).toHaveBeenCalledWith(
                sampleError,
                expect.objectContaining({
                    additionalContext: "Failed to delete /USER.DATA.PS",
                    apiType: ZoweExplorerApiType.Mvs,
                    profileType: "zosmf",
                })
            );
            expect(fakeSession.entries.has(fakePs.name)).toBe(true);
        });
    });

    describe("makeEmptyDsWithEncoding", () => {
        it("creates an empty data set in the provider with the given encoding", () => {
            const fakeSession = { ...testEntries.session };
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(fakeSession);
            expect(DatasetFSProvider.instance.makeEmptyDsWithEncoding(testUris.ps, { kind: "binary" }));
            expect(fakeSession.entries.has(testEntries.ps.name)).toBe(true);
        });
    });

    describe("rename", () => {
        it("renames a PS", async () => {
            const oldPs = { ...testEntries.ps };
            const mockMvsApi = {
                renameDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation((uri): DirEntry | FileEntry =>
                (uri as Uri).path.includes("USER.DATA.PS2") ? (null as any) : oldPs
            );
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory")
                .mockReturnValue({ ...testEntries.session })
                .mockReturnValue({ ...testEntries.session });
            await DatasetFSProvider.instance.rename(testUris.ps, testUris.ps.with({ path: "/USER.DATA.PS2" }), { overwrite: true });
            expect(mockMvsApi.renameDataSet).toHaveBeenCalledWith("USER.DATA.PS", "USER.DATA.PS2");
        });

        it("renames a PS when removing the rightmost qualifier", async () => {
            const mockMvsApi = {
                renameDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });

            const before = "HLQ.RENAME.ME";
            const after = "HLQ.RENAME";
            const oldPs = new DsEntry(before, false);
            oldPs.metadata = new DsEntryMetadata({ profile: testProfile, path: `/${before}` });
            const oldUri = Uri.from({ scheme: ZoweScheme.DS, path: `/sestest/${before}` });
            const newUri = oldUri.with({ path: `/sestest/${after}` });

            const lookupSpy = vi
                .spyOn(DatasetFSProvider.instance as any, "lookup")
                .mockImplementation((uri): DirEntry | FileEntry => ((uri as Uri).path === newUri.path ? (undefined as any) : oldPs));

            await DatasetFSProvider.instance.rename(oldUri, newUri, { overwrite: false });
            expect(mockMvsApi.renameDataSet).toHaveBeenCalledWith(before, after);
            lookupSpy.mockRestore();
        });

        it("renames a PS when adding a rightmost qualifier", async () => {
            const mockMvsApi = {
                renameDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });

            const before = "HLQ.RENAME";
            const after = "HLQ.RENAME.ME";
            const oldPs = new DsEntry(before, false);
            oldPs.metadata = new DsEntryMetadata({ profile: testProfile, path: `/${before}` });
            const oldUri = Uri.from({ scheme: ZoweScheme.DS, path: `/sestest/${before}` });
            const newUri = oldUri.with({ path: `/sestest/${after}` });

            const lookupSpy = vi
                .spyOn(DatasetFSProvider.instance as any, "lookup")
                .mockImplementation((uri): DirEntry | FileEntry => ((uri as Uri).path === newUri.path ? (undefined as any) : oldPs));

            await DatasetFSProvider.instance.rename(oldUri, newUri, { overwrite: false });
            expect(mockMvsApi.renameDataSet).toHaveBeenCalledWith(before, after);
            lookupSpy.mockRestore();
        });

        it("renames a PS when a middle qualifier changes", async () => {
            const before = "HLQ.RENAME.ME.THREE.MORE.TIMES";
            const after = "HLQ.RENAME.ME.TWO.MORE.TIMES";
            const oldPs = new DsEntry(before, false);
            oldPs.metadata = new DsEntryMetadata({ profile: testProfile, path: `/${before}` });

            const mockMvsApi = {
                renameDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

            const oldUri = Uri.from({ scheme: ZoweScheme.DS, path: `/sestest/${before}` });
            const newUri = oldUri.with({ path: `/sestest/${after}` });
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation((uri): DirEntry | FileEntry =>
                (uri as Uri).path === newUri.path ? (undefined as any) : oldPs
            );
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });

            await DatasetFSProvider.instance.rename(oldUri, newUri, { overwrite: false });
            expect(mockMvsApi.renameDataSet).toHaveBeenCalledWith(before, after);
        });

        it("renames a PS and trims extensions", async () => {
            const oldPs = new DsEntry("USER.DATA.PS.c", false);
            oldPs.metadata = new DsEntryMetadata({ profile: testProfile, path: "/USER.DATA.PS.c" });
            const mockMvsApi = {
                renameDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation((uri): DirEntry | FileEntry =>
                (uri as Uri).path.includes("USER.DATA.PS2") ? (undefined as any) : oldPs
            );
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });

            const oldUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PS.c" });
            const newUri = oldUri.with({ path: "/sestest/USER.DATA.PS2.c" });

            await DatasetFSProvider.instance.rename(oldUri, newUri, { overwrite: true });
            expect(mockMvsApi.renameDataSet).toHaveBeenCalledWith("USER.DATA.PS", "USER.DATA.PS2");
        });

        it("renames a PDS", async () => {
            const oldPds = new PdsEntry("USER.DATA.PDS");
            oldPds.metadata = new DsEntryMetadata({ profile: testProfile, path: "/USER.DATA.PDS" });
            const exampleMember = new DsEntry("TESTMEM", true);
            exampleMember.metadata = new DsEntryMetadata({ profile: testProfile, path: "/USER.DATA.PDS/TESTMEM" });
            oldPds.entries.set("TESTMEM", exampleMember);
            oldPds.metadata = testEntries.pds.metadata;
            const mockMvsApi = {
                renameDataSet: vi.fn(),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation((uri): DirEntry | FileEntry =>
                (uri as Uri).path.includes("USER.DATA.PDS2") ? (undefined as any) : oldPds
            );
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });
            await DatasetFSProvider.instance.rename(testUris.pds, testUris.pds.with({ path: "/USER.DATA.PDS2" }), { overwrite: true });
            expect(exampleMember.metadata.path).toBe("/USER.DATA.PDS2/TESTMEM");
            expect(mockMvsApi.renameDataSet).toHaveBeenCalledWith("USER.DATA.PDS", "USER.DATA.PDS2");
        });

        it("throws an error if 'overwrite' is false and the entry already exists", async () => {
            const newPs = { ...testEntries.ps, name: "USER.DATA.PS2" };
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue(newPs);
            await expect(
                DatasetFSProvider.instance.rename(testUris.ps, testUris.ps.with({ path: "/USER.DATA.PS2" }), { overwrite: false })
            ).rejects.toThrow("Rename failed: USER.DATA.PS2 already exists");
        });

        it("displays an error message when renaming fails on the remote system", async () => {
            const oldPds = new PdsEntry("USER.DATA.PDS");
            oldPds.metadata = testEntries.pds.metadata;
            const sampleError = new Error("could not upload data set");
            const mockMvsApi = {
                renameDataSet: vi.fn().mockRejectedValue(sampleError),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);
            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockImplementation((uri): DirEntry | FileEntry =>
                (uri as Uri).path.includes("USER.DATA.PDS2") ? (undefined as any) : oldPds
            );
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue({ ...testEntries.session });
            const handleErrorMock = vi.spyOn(DatasetFSProvider.instance as any, "_handleError").mockResolvedValue(undefined);
            await expect(
                DatasetFSProvider.instance.rename(testUris.pds, testUris.pds.with({ path: "/USER.DATA.PDS2" }), { overwrite: true })
            ).rejects.toThrow();
            expect(mockMvsApi.renameDataSet).toHaveBeenCalledWith("USER.DATA.PDS", "USER.DATA.PDS2");
            expect(handleErrorMock).toHaveBeenCalledWith(
                sampleError,
                expect.objectContaining({
                    additionalContext: "Failed to rename USER.DATA.PDS",
                    apiType: ZoweExplorerApiType.Mvs,
                    profileType: "zosmf",
                })
            );
        });
    });

    describe("Expected behavior for functions that wait on the auth flow", () => {
        describe("stat", () => {
            it("waits for the auth flow to complete before checking for updates on the remote system", async () => {
                const fakeEntry = { ...testEntries.ps };
                vi.spyOn(DatasetFSProvider.instance, "lookup").mockReturnValue(fakeEntry);
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    profile: testProfile,
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                });

                const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockReturnValue(undefined);
                const datasetMock = vi.fn().mockResolvedValue({ success: true, apiResponse: { items: [] } });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ dataSet: datasetMock } as any);
                const waitForAuthFlowMock = vi.spyOn(AuthHandler, "waitForAuthFlow").mockImplementation(async () => {
                    expect(datasetMock).not.toHaveBeenCalled();
                });

                const result = await DatasetFSProvider.instance.stat(testUris.ps);

                expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
                expect(waitForAuthFlowMock).toHaveBeenCalledWith(testProfile);
                expect(datasetMock).toHaveBeenCalled();
                expect(result).toBe(fakeEntry);
            });
        });

        describe("fetchEntriesForProfile", () => {
            it("waits for the auth flow to complete before listing data sets", async () => {
                const fakeEntry = { ...testEntries.session, entries: new Map() };
                vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(fakeEntry);
                const uriInfo = { profile: testProfile };

                const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockReturnValue(undefined);
                const datasetMock = vi.fn().mockResolvedValue({ success: true, apiResponse: { items: [] } });
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({ dataSet: datasetMock } as any);
                const waitForAuthFlowMock = vi.spyOn(AuthHandler, "waitForAuthFlow").mockImplementation(async () => {
                    expect(datasetMock).not.toHaveBeenCalled();
                });

                const result = await (DatasetFSProvider.instance as any).fetchEntriesForProfile(testUris.session, uriInfo, "USER.*");

                expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
                expect(waitForAuthFlowMock).toHaveBeenCalledWith(testProfile);
                expect(datasetMock).toHaveBeenCalled();
                expect(result).toBe(fakeEntry);
            });
        });

        describe("fetchDatasetAtUri", () => {
            it("waits for the auth flow to complete before fetching the data set contents", async () => {
                const contents = "dataset contents";
                const mockMvsApi = {
                    getContents: vi.fn((dsn, opts) => {
                        opts.stream.write(contents);
                        return { apiResponse: { etag: "123ANETAG" } };
                    }),
                };
                const fakePo = { ...testEntries.ps };
                vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsFile").mockReturnValue(fakePo);
                vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

                const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockReturnValue(undefined);
                const waitForAuthFlowMock = vi.spyOn(AuthHandler, "waitForAuthFlow").mockImplementation(async () => {
                    expect(mockMvsApi.getContents).not.toHaveBeenCalled();
                });

                const result = await DatasetFSProvider.instance.fetchDatasetAtUri(testUris.ps);

                expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
                expect(waitForAuthFlowMock).toHaveBeenCalledWith(testProfile);
                expect(mockMvsApi.getContents).toHaveBeenCalled();
                expect(fakePo.data?.toString()).toStrictEqual(contents.toString());
                expect(result).toBe(fakePo);
            });
        });
        describe("request reuse cross-method scenarios", () => {
            beforeEach(() => {
                DatasetFSProvider.instance.requestCache.clear();
                vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                    isRoot: false,
                    slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                    profileName: "sestest",
                    profile: testEntries.ps.metadata.profile,
                });
            });

            //TODO: Replace below test once readDirectory caching implemented
            // it("should reuse the promise from readDirectory when a member stat is requested simultaneously", async () => {
            //     const pdsUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" });
            //     const memberUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS/MEMBER1" });

            //     const mockPdsEntry = {
            //         type: FileType.Directory,
            //         entries: new Map([["MEMBER1", { type: FileType.File, size: 123 }]]),
            //     } as unknown as DirEntry;

            //     const readDirImplSpy = vi.spyOn(DatasetFSProvider.instance as any, "readDirectoryImplementation").mockImplementation(async () => {
            //         await new Promise((resolve) => setTimeout(resolve, 50)); // Simulate async delay
            //         return mockPdsEntry;
            //     });

            //     const readDirPromise = DatasetFSProvider.instance.readDirectory(pdsUri);
            //     const statPromise = DatasetFSProvider.instance.stat(memberUri);

            //     const [dirResult, statResult] = await Promise.all([readDirPromise, statPromise]);

            //     expect(readDirImplSpy).toHaveBeenCalledTimes(2);
            //     expect(dirResult).toContainEqual(["MEMBER1", FileType.File]);
            //     expect(statResult.size).toBe(123);
            // });

            //TODO: Replace with above test once readDirectory caching implemented
            it("should not coalesce readDirectory and stat requests when a local entry exists because readDirectory bypasses the cache", async () => {
                const pdsUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS" });
                const memberUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS/MEMBER1" });

                const mockPdsEntry = {
                    type: FileType.Directory,
                    entries: new Map([["MEMBER1", { type: FileType.File, size: 123 }]]),
                } as unknown as DirEntry;

                const readDirImplSpy = vi.spyOn(DatasetFSProvider.instance as any, "readDirectoryImplementation").mockImplementation(async () => {
                    await new Promise((resolve) => setTimeout(resolve, 50)); // Simulate async delay
                    return mockPdsEntry;
                });

                const readDirPromise = DatasetFSProvider.instance.readDirectory(pdsUri);
                const statPromise = DatasetFSProvider.instance.stat(memberUri);

                const [dirResult, statResult] = await Promise.all([readDirPromise, statPromise]);

                expect(readDirImplSpy).toHaveBeenCalledTimes(2);
                expect(dirResult).toContainEqual(["MEMBER1", FileType.File]);
                expect(statResult.size).toBe(123);
            });

            it("should NOT reuse readDirectory promise if the PDS name differs", async () => {
                const pdsUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS1" });
                const memberUri = Uri.from({ scheme: ZoweScheme.DS, path: "/sestest/USER.DATA.PDS2/MEM1" });

                // Provide a valid return for PDS2 so stat doesn't throw FileNotFound
                const readDirImplSpy = vi
                    .spyOn(DatasetFSProvider.instance as any, "readDirectoryImplementation")
                    .mockImplementation(async (uri: vscode.Uri) => {
                        if (uri.path.includes("PDS2")) {
                            return {
                                entries: new Map([["MEM1", { type: FileType.File, size: 0 }]]),
                            } as any;
                        }
                        return { entries: new Map() } as any;
                    });

                await Promise.all([DatasetFSProvider.instance.readDirectory(pdsUri), DatasetFSProvider.instance.stat(memberUri)]);
                expect(readDirImplSpy).toHaveBeenCalledTimes(2);
            });
        });
    });

    describe("mtime handling for undefined values", () => {
        beforeEach(() => {
            vi.clearAllMocks();
        });

        it("handles remoteLookupForResource with missing m4date", async () => {
            const mockMvsApi = {
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            {
                                dsname: "USER.DATA.PS",
                            },
                        ],
                    },
                }),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

            const sessionEntry = new FilterEntry("sestest");
            sessionEntry.metadata = testEntries.session.metadata;
            vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(true);
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(sessionEntry);

            const result = await DatasetFSProvider.instance.remoteLookupForResource(testUris.ps);

            expect(result).toBeDefined();
            expect(result.mtime).toBeDefined();
            expect(result.wasAccessed).toBe(false);
        });

        it("handles remoteLookupForResource with falsy m4date", async () => {
            const mockMvsApi = {
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            {
                                dsname: "USER.DATA.PS",
                                m4date: "",
                                mtime: "12:34:56",
                                msec: "123",
                            },
                        ],
                    },
                }),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

            const sessionEntry = new FilterEntry("sestest");
            sessionEntry.metadata = testEntries.session.metadata;
            vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(true);
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(sessionEntry);

            const result = await DatasetFSProvider.instance.remoteLookupForResource(testUris.ps);

            expect(result).toBeDefined();
            expect(result.mtime).toBeDefined();
            expect(result.wasAccessed).toBe(false);
        });
    });

    describe("invalidateCache", () => {
        it("should remove the entry from parent entries map if it exists", () => {
            const mockParent = {
                entries: new Map([["USER.DATA.PS", {}]]),
            };
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(mockParent);

            DatasetFSProvider.instance.invalidateCache(testUris.ps);

            expect(mockParent.entries.has("USER.DATA.PS")).toBe(false);
        });

        it("should do nothing if parent directory does not contain the entry", () => {
            const mockParent = {
                entries: new Map(),
            };
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(mockParent);

            DatasetFSProvider.instance.invalidateCache(testUris.ps);
        });
    });

    describe("remoteLookupForResource with migrated directory entry", () => {
        it("should delete directory entry from parent and replace with a file entry if isMigrated is true and cached entry was a directory", async () => {
            const mockMvsApi = {
                dataSet: vi.fn().mockResolvedValue({
                    success: true,
                    apiResponse: {
                        items: [
                            {
                                dsname: "USER.DATA.PDS",
                                migr: "YES",
                                dsorg: "PS",
                            },
                        ],
                    },
                }),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue(mockMvsApi as any);

            const mockCommonApi = {
                getSession: vi.fn().mockReturnValue({
                    ISession: {
                        type: "basic",
                    },
                }),
            };
            const mockZoweApiRegister = {
                getCommonApi: vi.fn().mockReturnValue(mockCommonApi),
                registeredApiTypes: vi.fn().mockReturnValue(["zosmf"]),
            };
            vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue(mockZoweApiRegister as any);

            vi.spyOn(AuthHandler, "isProfileLocked").mockReturnValue(false);
            vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockResolvedValue(undefined);
            vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);
            vi.spyOn(DatasetFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: 8,
                profileName: "sestest",
            });

            const mockParent = {
                entries: new Map([["USER.DATA.PDS", { type: FileType.Directory }]]),
                metadata: {
                    profile: testProfile,
                    path: "/",
                },
            };

            vi.spyOn(DatasetFSProvider.instance as any, "lookup").mockReturnValue({ type: FileType.Directory });
            vi.spyOn(DatasetFSProvider.instance as any, "lookupParentDirectory").mockReturnValue(mockParent);
            vi.spyOn(DatasetFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(mockParent);
            vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(true);

            const uriInfo = (DatasetFSProvider.instance as any)._getInfoFromUri(testUris.pds);
            const result = await (DatasetFSProvider.instance as any).fetchDataset(testUris.pds, uriInfo, true);

            expect(mockParent.entries.get("USER.DATA.PDS")?.type).toBe(FileType.File);
            expect(result).toBeDefined();
            expect(result.type).toBe(FileType.File);
        });
    });

    describe("remoteLookupForResource with fetch=true", () => {
        it("fetches a sequential data set from the mainframe even if it is already cached locally", async () => {
            const dataSetMock = vi.fn().mockResolvedValue({
                success: true,
                apiResponse: {
                    items: [{ dsname: "USER.DATA.PS", dsorg: "PS", vol: "VOL001" }],
                },
                commandResponse: "",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getMvsApi").mockReturnValue({
                dataSet: dataSetMock,
            } as any);
            vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
                getCommonApi: () => ({
                    getSession: () => ({ ISession: { type: imperative.SessConstants.AUTH_TYPE_BASIC } }),
                }),
                registeredApiTypes: vi.fn().mockReturnValue(["zosmf"]),
            } as any);
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                isRoot: false,
                slashAfterProfilePos: testUris.ps.path.indexOf("/", 1),
                profileName: "sestest",
                profile: testProfile,
            });
            vi.spyOn(DatasetFSProvider.instance, "exists").mockReturnValue(true);

            // Simulate a data set that is already cached locally (e.g. from a previous fetch).
            const cachedPs = Object.assign(Object.create(Object.getPrototypeOf(testEntries.ps)), testEntries.ps);
            vi.spyOn(DatasetFSProvider.instance, "lookup").mockReturnValue(cachedPs);

            const fetchUri = testUris.ps.with({ query: "fetch=true" });
            const result = await DatasetFSProvider.instance.remoteLookupForResource(fetchUri);

            // The data set was already cached, but fetch=true should still trigger a remote lookup.
            expect(dataSetMock).toHaveBeenCalledWith("USER.DATA.PS", { attributes: true, maxLength: 1 });
            expect((result as DsEntry).stats?.vol).toBe("VOL001");
        });
    });
});
