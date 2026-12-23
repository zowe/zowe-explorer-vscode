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

import { Disposable, FilePermission, FileType, Uri, window } from "vscode";
import {
    FsJobsUtils,
    FilterEntry,
    Gui,
    JobEntry,
    SpoolEntry,
    ZoweScheme,
    AuthHandler,
    FsAbstractUtils,
    imperative,
    MainframeInteraction,
    ProfilesCache,
} from "@zowe/zowe-explorer-api";
import * as zosjobs from "@zowe/zos-jobs-for-zowe-sdk";
import { createIProfile } from "../../../__mocks__/mockCreators/shared";
import { createIJobFile, createIJobObject } from "../../../__mocks__/mockCreators/jobs";
import { ZoweExplorerApiRegister } from "../../../../src/extending/ZoweExplorerApiRegister";
import { JobFSProvider } from "../../../../src/trees/job/JobFSProvider";
import { MockedProperty } from "../../../__mocks__/mockUtils";
import { AuthUtils } from "../../../../src/utils/AuthUtils";
import { Profiles } from "../../../../src/configuration/Profiles";
import * as vscode from "vscode";
import { SettingsConfig } from "../../../../src/configuration/SettingsConfig";

const testProfile = createIProfile();

type TestUris = Record<string, Readonly<Uri>>;
const testUris: TestUris = {
    spool: Uri.from({ scheme: ZoweScheme.Jobs, path: "/sestest/TESTJOB(JOB1234) - ACTIVE/JES2.JESMSGLG.2" }),
    job: Uri.from({ scheme: ZoweScheme.Jobs, path: "/sestest/TESTJOB(JOB1234) - ACTIVE" }),
    session: Uri.from({ scheme: ZoweScheme.Jobs, path: "/sestest" }),
};

const testEntries = {
    job: {
        ...new JobEntry("TESTJOB(JOB1234) - ACTIVE"),
        job: createIJobObject(),
        metadata: {
            profile: testProfile,
            path: "/TESTJOB(JOB1234) - ACTIVE",
        },
    } as JobEntry,
    spool: {
        ...new SpoolEntry("JES2.JESMSGLG.2"),
        data: new Uint8Array([1, 2, 3]),
        metadata: {
            profile: testProfile,
            path: "/TESTJOB(JOB1234) - ACTIVE/JES2.JESMSGLG.2",
        },
        spool: createIJobFile(),
    } as SpoolEntry,
    session: {
        ...new FilterEntry("sestest"),
        metadata: {
            profile: testProfile,
            path: "/",
        },
    },
};

describe("watch", () => {
    it("returns an empty Disposable object", () => {
        expect(JobFSProvider.instance.watch(testUris.job, { recursive: false, excludes: [] })).toBeInstanceOf(Disposable);
    });
});
describe("stat", () => {
    it("returns a spool entry as read-only", () => {
        const fakeSpool = new SpoolEntry(testEntries.spool.name);
        const lookupMock = vi.spyOn(JobFSProvider.instance as any, "lookup").mockReturnValueOnce(fakeSpool);
        expect(JobFSProvider.instance.stat(testUris.spool)).toStrictEqual({
            ...fakeSpool,
            permissions: FilePermission.Readonly,
        });
        lookupMock.mockRestore();
    });

    it("returns a job entry", () => {
        const lookupMock = vi.spyOn(JobFSProvider.instance as any, "lookup").mockReturnValueOnce(testEntries.job);
        expect(JobFSProvider.instance.stat(testUris.spool)).toStrictEqual({
            ...testEntries.job,
        });
        lookupMock.mockRestore();
    });

    describe("when the entry is not in the tree yet", () => {
        // A spool URI that an extension opens before the user expands the job in the Jobs tree (#4610)
        const profile = { ...createIProfile(), name: "lpar4610" };
        const spoolUri = Uri.from({ scheme: ZoweScheme.Jobs, path: "/lpar4610/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101" });
        // Not-found cases must fail the same way before and after the fix, so a synchronous throw counts as a rejection
        const statAsync = (uri: Uri): Promise<vscode.FileStat> => Promise.resolve().then(() => JobFSProvider.instance.stat(uri));
        let jesApi: { getJob: ReturnType<typeof vi.fn>; getSpoolFiles: ReturnType<typeof vi.fn> };
        let getInfoFromUriMock: ReturnType<typeof vi.spyOn>;

        beforeEach(() => {
            vi.restoreAllMocks();
            jesApi = {
                getJob: vi.fn().mockResolvedValue(createIJobObject()),
                getSpoolFiles: vi.fn().mockResolvedValue([createIJobFile()]),
            };
            getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
                profile,
                path: "/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101",
            });
            vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
                getJesApi: vi.fn().mockReturnValue(jesApi),
                registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
            } as any);
            vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockResolvedValue(undefined);
            vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);
        });

        afterEach(() => {
            (JobFSProvider.instance as any).root.entries.delete(profile.name);
            vi.restoreAllMocks();
        });

        it("creates the job and spool entries from the URI and returns the spool as read-only", async () => {
            expect(await JobFSProvider.instance.stat(spoolUri)).toMatchObject({
                name: "TESTJOB.JOB1234.STEP.STDOUT.101",
                type: FileType.File,
                permissions: FilePermission.Readonly,
            });
            expect(jesApi.getJob).toHaveBeenCalledWith("JOB1234");
            expect(jesApi.getSpoolFiles).toHaveBeenCalledWith("TESTJOB", "JOB1234");
        });

        it("finds the new entries in the tree on the next call without asking the host again", async () => {
            await JobFSProvider.instance.stat(spoolUri);
            await JobFSProvider.instance.stat(spoolUri);
            expect(jesApi.getJob).toHaveBeenCalledTimes(1);
            expect(jesApi.getSpoolFiles).toHaveBeenCalledTimes(1);
        });

        it("rejects with FileNotFound when the job is not on the host", async () => {
            // The FTP API returns an empty job object when it cannot find the job
            jesApi.getJob.mockResolvedValue({ ...createIJobObject(), jobid: "" });
            await expect(statAsync(spoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
            expect(jesApi.getSpoolFiles).not.toHaveBeenCalled();
        });

        it("rejects with FileNotFound when z/OSMF lists no job with that ID", async () => {
            // The z/OSMF JES API delegates to the SDK's GetJobs.getJob, which throws when the job list is empty
            vi.spyOn(zosjobs.GetJobs, "getJobsCommon").mockResolvedValue([]);
            const session = { ISession: { protocol: "https", hostname: "example.invalid", port: 443, basePath: "", type: "basic" } };
            jesApi.getJob.mockImplementation((jobid: string) => zosjobs.GetJobs.getJob(session as any, jobid));
            await expect(statAsync(spoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
            expect(zosjobs.GetJobs.getJobsCommon).toHaveBeenCalledWith(session, { jobid: "JOB1234", owner: "*" });
            expect(jesApi.getSpoolFiles).not.toHaveBeenCalled();
        });

        it("rejects with FileNotFound when the host returns HTTP 404 for the job", async () => {
            jesApi.getJob.mockRejectedValue(new imperative.ImperativeError({ msg: "Job not found", errorCode: "404" }));
            await expect(statAsync(spoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
            expect(jesApi.getSpoolFiles).not.toHaveBeenCalled();
        });

        it("rejects with FileNotFound when SSH cannot locate the requested job", async () => {
            jesApi.getJob.mockRejectedValue(
                new imperative.ImperativeError({
                    msg: "Error: could not view job status for: 'JOB1234' rc: '-1'",
                    errorCode: "-1",
                    causeErrors: "  Details: Could not locate job with id 'JOB1234'\n",
                })
            );
            await expect(statAsync(spoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
            expect(jesApi.getSpoolFiles).not.toHaveBeenCalled();
        });

        it.each(["  Details: JES service failed\n", "  Details: Could not locate job with id 'JOB9999'\n"])(
            "propagates an SSH job status error with unrelated details %j",
            async (causeErrors) => {
                const error = new imperative.ImperativeError({
                    msg: "Error: could not view job status for: 'JOB1234' rc: '-1'",
                    errorCode: "-1",
                    causeErrors,
                });
                jesApi.getJob.mockRejectedValue(error);
                await expect(statAsync(spoolUri)).rejects.toBe(error);
                expect(jesApi.getSpoolFiles).not.toHaveBeenCalled();
            }
        );

        it("propagates other host errors unchanged", async () => {
            const error = new imperative.ImperativeError({ msg: "Server error", errorCode: "500" });
            jesApi.getJob.mockRejectedValue(error);
            await expect(statAsync(spoolUri)).rejects.toBe(error);
            expect(jesApi.getSpoolFiles).not.toHaveBeenCalled();
        });

        it("rejects with FileNotFound when the host returns HTTP 404 for the spool files", async () => {
            // The job can be deleted after getJob finds it and before its spool files are listed
            jesApi.getSpoolFiles.mockRejectedValue(new imperative.ImperativeError({ msg: "Job not found", errorCode: "404" }));
            await expect(statAsync(spoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
        });

        it("propagates other spool listing errors unchanged", async () => {
            const error = new imperative.ImperativeError({ msg: "Server error", errorCode: "500" });
            jesApi.getSpoolFiles.mockRejectedValue(error);
            await expect(statAsync(spoolUri)).rejects.toBe(error);
        });

        it("rejects with FileNotFound when the URI names a profile that does not exist", async () => {
            // A profiles cache without the profile throws "Could not find profile named" from loadNamedProfile
            getInfoFromUriMock.mockRestore();
            vi.spyOn(Profiles, "getInstance").mockReturnValue(new ProfilesCache(imperative.Logger.getAppLogger()) as any);
            await expect(statAsync(spoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
            expect(jesApi.getJob).not.toHaveBeenCalled();
        });

        it("rejects with FileNotFound and caches no job entry when the host returns a different job", async () => {
            jesApi.getJob.mockResolvedValue({ ...createIJobObject(), jobid: "JOB9999" });
            await expect(statAsync(spoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
            expect(jesApi.getSpoolFiles).not.toHaveBeenCalled();
            expect(JobFSProvider.instance.exists(spoolUri.with({ path: "/lpar4610/JOB1234" }))).toBe(false);
        });

        it("returns the spool stat when the job was listed under the profile but not expanded", async () => {
            // readDirectory on the profile folder creates the job entry; stat must then add the spool entry under it
            vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValue({
                profile,
                isRoot: true,
                slashAfterProfilePos: -1,
                profileName: profile.name,
            });
            (jesApi as any).getJobsByParameters = vi.fn().mockResolvedValue([createIJobObject()]);
            const profileUri = spoolUri.with({ path: "/lpar4610" });
            getInfoFromUriMock.mockReturnValueOnce({ profile, path: "/" });
            JobFSProvider.instance.createDirectory(profileUri, { isFilter: true });
            await JobFSProvider.instance.readDirectory(profileUri);

            expect(await JobFSProvider.instance.stat(spoolUri)).toMatchObject({
                name: "TESTJOB.JOB1234.STEP.STDOUT.101",
                type: FileType.File,
                permissions: FilePermission.Readonly,
            });
            expect(jesApi.getJob).not.toHaveBeenCalled();
            expect(jesApi.getSpoolFiles).toHaveBeenCalledWith("TESTJOB", "JOB1234");
        });

        it("rejects with FileNotFound when the job has no spool file with that name", async () => {
            const otherSpoolUri = spoolUri.with({ path: "/lpar4610/JOB1234/TESTJOB.JOB1234.STEP.SYSOUT.999" });
            getInfoFromUriMock.mockReturnValue({ profile, path: "/JOB1234/TESTJOB.JOB1234.STEP.SYSOUT.999" });
            await expect(statAsync(otherSpoolUri)).rejects.toMatchObject({ code: "FileNotFound" });
        });

        it("rejects with FileNotFound for a job folder URI without asking the host", async () => {
            const jobUri = spoolUri.with({ path: "/lpar4610/JOB1234" });
            getInfoFromUriMock.mockReturnValue({ profile, path: "/JOB1234" });
            await expect(statAsync(jobUri)).rejects.toMatchObject({ code: "FileNotFound" });
            expect(jesApi.getJob).not.toHaveBeenCalled();
        });
    });
});

describe("refreshSpool", () => {
    it("returns early if the node is not a spool file", async () => {
        const statusBarMsgMock = vi.spyOn(Gui, "setStatusBarMessage").mockImplementation((() => undefined) as any);
        statusBarMsgMock.mockReset();
        const node = { resourceUri: testUris.spool, contextValue: "job" } as any;
        await JobFSProvider.refreshSpool(node);
        expect(statusBarMsgMock).not.toHaveBeenCalledWith("$(sync~spin) Fetching spool file...");
        statusBarMsgMock.mockRestore();
    });

    it("calls fetchSpoolAtUri for a valid spool node", async () => {
        const node = { resourceUri: testUris.spool, contextValue: "spool" } as any;
        const editorListMock = new MockedProperty(window, "visibleTextEditors", {
            value: [{ document: { uri: testUris.spool } }],
        });
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockImplementation((() => undefined) as any);
        const disposeMock = vi.fn();
        const statusBarMsgMock = vi.spyOn(Gui, "setStatusBarMessage").mockReturnValue({ dispose: disposeMock });
        await JobFSProvider.refreshSpool(node);
        expect(statusBarMsgMock).toHaveBeenCalledWith("$(sync~spin) Fetching spool file...");
        expect(fetchSpoolAtUriMock).toHaveBeenCalledWith(node.resourceUri, {
            document: { uri: { path: "/sestest/TESTJOB(JOB1234) - ACTIVE/JES2.JESMSGLG.2", scheme: "zowe-jobs" } },
        });
        expect(disposeMock).toHaveBeenCalled();
        fetchSpoolAtUriMock.mockRestore();
        statusBarMsgMock.mockRestore();
        editorListMock[Symbol.dispose]();
    });
});

describe("readDirectory", () => {
    it("calls getJobsByParameters to list jobs under a session", async () => {
        const fakeJob2 = { ...createIJobObject(), jobid: "JOB3456" };
        const mockJesApi = {
            getJobsByParameters: vi.fn().mockResolvedValueOnce([createIJobObject(), fakeJob2]),
        };
        const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockResolvedValueOnce(undefined);
        const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValueOnce(undefined);
        const getInfoForUriMock = vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValueOnce({
            profile: testProfile,
            isRoot: false,
            slashAfterProfilePos: testUris.session.path.indexOf("/", 1),
            profileName: "sestest",
        });
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const filterEntry: FilterEntry = { ...testEntries.session };
        filterEntry.filter["owner"] = "USER";
        filterEntry.filter["prefix"] = "JOB*";
        filterEntry.filter["status"] = "*";
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValueOnce(filterEntry);
        expect(await JobFSProvider.instance.readDirectory(testUris.session)).toStrictEqual([
            ["JOB1234", FileType.Directory],
            ["JOB3456", FileType.Directory],
        ]);
        expect(lookupAsDirMock).toHaveBeenCalledWith(testUris.session, false);
        expect(getInfoForUriMock.mock.calls[0][0]).toBe(testUris.session);
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledTimes(1);
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
        expect(waitForUnlockMock).toHaveBeenCalledTimes(1);
        expect(waitForUnlockMock).toHaveBeenCalledWith(testProfile);
        expect(mockJesApi.getJobsByParameters).toHaveBeenCalledWith({
            owner: "USER",
            prefix: "JOB*",
            status: "*",
        });
        expect(filterEntry.entries.get("JOB3456")?.metadata).toStrictEqual({ profile: testProfile, path: "/JOB3456" });
        jesApiMock.mockRestore();
    });

    it("calls getSpoolFiles to list spool files under a job", async () => {
        const fakeSpool = createIJobFile();
        const fakeSpool2 = { ...createIJobFile(), id: 102 };
        const mockJesApi = {
            getSpoolFiles: vi.fn().mockResolvedValueOnce([fakeSpool, fakeSpool2]),
        };
        const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockClear().mockResolvedValueOnce(undefined);
        const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockClear().mockResolvedValueOnce(undefined);
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const fakeJob = new JobEntry(testEntries.job.name);
        fakeJob.job = testEntries.job.job;
        fakeJob.metadata = {
            profile: testProfile,
            path: testEntries.job.metadata.path,
        };
        const getInfoForUriMock = vi
            .spyOn(FsAbstractUtils, "getInfoForUri")
            .mockReset()
            .mockReturnValueOnce({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: testUris.job.path.indexOf("/", 1),
                profileName: "sestest",
            });
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValueOnce(fakeJob);
        expect(await JobFSProvider.instance.readDirectory(testUris.job)).toStrictEqual([
            [FsJobsUtils.buildUniqueSpoolName(fakeSpool), FileType.File],
            [FsJobsUtils.buildUniqueSpoolName(fakeSpool2), FileType.File],
        ]);
        expect(getInfoForUriMock.mock.calls[0][0]).toBe(testUris.job);
        expect(lookupAsDirMock).toHaveBeenCalledWith(testUris.job, false);
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledTimes(1);
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
        expect(waitForUnlockMock).toHaveBeenCalledTimes(1);
        expect(waitForUnlockMock).toHaveBeenCalledWith(testProfile);
        expect(mockJesApi.getSpoolFiles).toHaveBeenCalledWith(testEntries.job.job?.jobname, testEntries.job.job?.jobid);
        jesApiMock.mockRestore();
    });

    it("throws error when API error occurs", async () => {
        const mockJesApi = {
            getSpoolFiles: vi.fn().mockRejectedValue(new Error("Failed to fetch spools")),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const fakeJob = new JobEntry(testEntries.job.name);
        fakeJob.job = testEntries.job.job;
        const _handleErrorMock = vi.spyOn(JobFSProvider.instance as any, "_handleError").mockImplementation((() => undefined) as any);
        const getInfoForUriMock = vi.spyOn(FsAbstractUtils, "getInfoForUri").mockReturnValueOnce({
            profile: testProfile,
            isRoot: false,
            slashAfterProfilePos: testUris.job.path.indexOf("/", 1),
            profileName: "sestest",
        });
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValueOnce(fakeJob);
        const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockClear().mockResolvedValueOnce(undefined);
        const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockClear().mockResolvedValueOnce(undefined);
        await expect(JobFSProvider.instance.readDirectory(testUris.job)).rejects.toThrow();
        expect(lookupAsDirMock).toHaveBeenCalledWith(testUris.job, false);
        expect(mockJesApi.getSpoolFiles).toHaveBeenCalledWith(testEntries.job.job?.jobname, testEntries.job.job?.jobid);
        expect(_handleErrorMock).toHaveBeenCalled();
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledTimes(1);
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
        expect(getInfoForUriMock.mock.calls[0][0]).toBe(testUris.job);
        expect(waitForUnlockMock).toHaveBeenCalledTimes(1);
        expect(waitForUnlockMock).toHaveBeenCalledWith(testProfile);
        jesApiMock.mockRestore();
        _handleErrorMock.mockRestore();
    });
});

describe("updateFilterForUri", () => {
    it("updates the session entry with the given filter", () => {
        const sessionEntry = { ...testEntries.session };
        const newFilter = {
            owner: "TESTUSER",
            prefix: "JOB*",
            searchId: "",
            status: "ACTIVE",
        };
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValueOnce(sessionEntry);
        JobFSProvider.instance.updateFilterForUri(testUris.session, newFilter);
        expect(sessionEntry.filter).toStrictEqual(newFilter);
        lookupAsDirMock.mockRestore();
    });
});

describe("createDirectory", () => {
    it("creates a directory for a session entry", () => {
        const fakeRoot = { ...(JobFSProvider.instance as any).root };
        const rootMock = new MockedProperty(JobFSProvider.instance, "root", undefined, fakeRoot);
        const getInfoForUriMock = vi
            .spyOn(FsAbstractUtils, "getInfoForUri")
            .mockClear()
            .mockReturnValueOnce({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: testUris.session.path.indexOf("/", 1),
                profileName: "sestest",
            });
        JobFSProvider.instance.createDirectory(testUris.session);
        expect(fakeRoot.entries.has("sestest")).toBe(true);
        expect(getInfoForUriMock.mock.calls[0][0]).toBe(testUris.session);
        rootMock[Symbol.dispose]();
    });

    it("creates a directory for a job entry", () => {
        const fakeSessionEntry = new FilterEntry("sestest");
        fakeSessionEntry.metadata = testEntries.session.metadata;
        vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce(fakeSessionEntry);
        JobFSProvider.instance.createDirectory(testUris.job);
        expect(fakeSessionEntry.entries.has("TESTJOB(JOB1234) - ACTIVE")).toBe(true);
    });
});

describe("JobFSProvider.supportSpoolPagination", () => {
    const mockDoc = {
        uri: vscode.Uri.parse("zowe://test"),
    } as vscode.TextDocument;

    const profInfo = { profile: testProfile };

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("should return true when supportSpoolPagination is true and paginationEnabled", () => {
        vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValueOnce(profInfo);

        vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue({
                supportSpoolPagination: () => true,
            }),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.jobs.paginate.enabled") {
                return true;
            }
        });

        const result = JobFSProvider.instance.supportSpoolPagination(mockDoc);
        expect(result).toBe(true);
    });

    it("should return false when supportSpoolPagination is false and paginationEnabled is false", () => {
        vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValueOnce(profInfo);

        vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue({
                supportSpoolPagination: () => false,
            }),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.jobs.paginate.enabled") {
                return false;
            }
        });

        const result = JobFSProvider.instance.supportSpoolPagination(mockDoc);
        expect(result).toBe(false);
    });
    it("should return false when supportSpoolPagination is undefined and paginationEnabled is false", () => {
        vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValueOnce(profInfo);
        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.jobs.paginate.enabled") {
                return false;
            }
        });

        vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue({}),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        const result = JobFSProvider.instance.supportSpoolPagination(mockDoc);
        expect(result).toBe(false);
    });
    it("should return false when getJesApi throws an error", () => {
        vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValueOnce(profInfo);

        vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockImplementation(() => {
                throw new Error("Failed to get JES API");
            }),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        const result = JobFSProvider.instance.supportSpoolPagination(mockDoc);
        expect(result).toBe(false);
    });
});

describe("fetchSpoolAtUri", () => {
    const loadNamedProfileMock = vi.fn().mockReturnValue(testProfile);
    beforeEach(() => {
        vi.spyOn(Profiles, "getInstance").mockReturnValue({ loadNamedProfile: loadNamedProfileMock } as any);
    });
    afterAll(() => {
        vi.restoreAllMocks();
    });

    it("fetches spool contents and correctly applies recordRange parameters", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array() });

        const newData = "spool contents";

        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.jobs.paginate.enabled") {
                return true;
            }
            return false;
        });
        const mockJesApi = {
            supportSpoolPagination: () => true,
            downloadSingleSpool: vi.fn((opts) => {
                expect(SettingsConfig.getDirectValue("zowe.jobs.paginate.enabled")).toBe(true);
                expect(opts.recordRange).toBe("10-50");
                opts.stream.write(newData);
            }),
        };

        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        const uriWithQuery = vscode.Uri.parse(testUris.spool.toString() + "?startLine=10&endLine=50");

        const entry = await JobFSProvider.instance.fetchSpoolAtUri(uriWithQuery);

        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalled();
        expect(entry.data.toString()).toStrictEqual(newData.toString());

        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches spool contents and correctly applies recordRange parameters", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array() });

        const newData = "spool contents";

        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.jobs.paginate.enabled") {
                return true;
            }
            if (key === "zowe.jobs.paginate.recordsToFetch") {
                return 20;
            }
        });
        const mockJesApi = {
            supportSpoolPagination: () => true,
            downloadSingleSpool: vi.fn((opts) => {
                expect(SettingsConfig.getDirectValue("zowe.jobs.paginate.enabled")).toBe(true);
                expect(opts.recordRange).toBe("19-38");
                opts.stream.write(newData);
            }),
        };

        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        const uriWithQuery = vscode.Uri.parse(testUris.spool.toString() + "?startLine=19");

        const entry = await JobFSProvider.instance.fetchSpoolAtUri(uriWithQuery);

        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalled();
        expect(entry.data.toString()).toStrictEqual(newData.toString());

        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches spool contents when recordRange parameters is not supported", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array() });

        const newData = "spool contents";

        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.jobs.paginate.enabled") {
                return false;
            }
            return true;
        });
        const mockJesApi = {
            supportSpoolPagination: () => false,
            downloadSingleSpool: vi.fn((opts) => {
                expect(SettingsConfig.getDirectValue("zowe.jobs.paginate.enabled")).toBe(false);
                expect(opts.recordRange).toBeUndefined();
                opts.stream.write(newData);
            }),
        };

        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        const uriWithQuery = vscode.Uri.parse(testUris.spool.toString() + "?startLine=10&endLine=50");

        const entry = await JobFSProvider.instance.fetchSpoolAtUri(uriWithQuery);

        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalled();
        expect(entry.data.toString()).toStrictEqual(newData.toString());

        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches default when recordRange parameters is not provided", async () => {
        const defaultFetchSetting = 100;

        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, dsata: new Uint8Array() });

        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((key) => {
            if (key === "zowe.jobs.paginate.recordsToFetch") {
                return defaultFetchSetting;
            }
            if (key === "zowe.jobs.paginate.enabled") {
                return true;
            }
        });

        const downloadMock = vi.fn((opts) => {
            expect(SettingsConfig.getDirectValue("zowe.jobs.paginate.enabled")).toBe(true);
            expect(opts.recordRange).toBe(`0-${defaultFetchSetting - 1}`);
            opts.stream.write("test data");
        });
        const mockJesApi = {
            downloadSingleSpool: downloadMock,
            supportSpoolPagination: () => true,
        };

        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        const uriWithQuery = vscode.Uri.parse(testUris.spool.toString());

        const entry = await JobFSProvider.instance.fetchSpoolAtUri(uriWithQuery);
        expect(downloadMock).toHaveBeenCalled();
        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalled();
        expect(entry.data.toString()).toBe("test data");

        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches the spool contents for a given URI - downloadSingleSpool", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array() });
        const newData = "spool contents";
        const mockJesApi = {
            downloadSingleSpool: vi.fn((opts) => {
                opts.stream.write(newData);
            }),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const entry = await JobFSProvider.instance.fetchSpoolAtUri(testUris.spool);
        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalled();
        expect(entry.data.toString()).toStrictEqual(newData.toString());
        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches the spool contents for a given URI - downloadSingleSpool w/ binary encoding", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array(), encoding: { kind: "binary" } });
        const newData = "spool contents";
        const mockJesApi = {
            downloadSingleSpool: vi.fn((opts) => {
                opts.stream.write(newData);
            }),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const entry = await JobFSProvider.instance.fetchSpoolAtUri(testUris.spool);
        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalledWith(expect.objectContaining({ jobFile: testEntries.spool.spool, binary: true }));
        expect(entry.data.toString()).toStrictEqual(newData.toString());
        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches the spool contents for a given URI - downloadSingleSpool w/ other encoding", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array(), encoding: { kind: "other", codepage: "IBM-1147" } });
        const newData = "spool contents";
        const mockJesApi = {
            downloadSingleSpool: vi.fn((opts) => {
                opts.stream.write(newData);
            }),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const entry = await JobFSProvider.instance.fetchSpoolAtUri(testUris.spool);
        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalledWith(
            expect.objectContaining({ jobFile: testEntries.spool.spool, encoding: "IBM-1147", binary: false })
        );
        expect(entry.data.toString()).toStrictEqual(newData.toString());
        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches the spool contents for a given URI - downloadSingleSpool w/ profile encoding", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array() });
        loadNamedProfileMock.mockReturnValueOnce({ ...testProfile, profile: { ...testProfile.profile, encoding: "IBM-1147" } });
        const newData = "spool contents";
        const mockJesApi = {
            downloadSingleSpool: vi.fn((opts) => {
                opts.stream.write(newData);
            }),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const entry = await JobFSProvider.instance.fetchSpoolAtUri(testUris.spool);
        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalledWith(
            expect.objectContaining({ jobFile: testEntries.spool.spool, encoding: "IBM-1147", binary: false })
        );
        expect(entry.data.toString()).toStrictEqual(newData.toString());
        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches the spool contents for a given URI - getSpoolContentById", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array() });
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce({ ...testEntries.job });
        const mockJesApi = {
            getSpoolContentById: vi.fn((opts) => {
                return "spool contents";
            }),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const entry = await JobFSProvider.instance.fetchSpoolAtUri(testUris.spool);
        expect(lookupAsFileMock).toHaveBeenCalledWith(testUris.spool);
        expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.spool);
        expect(mockJesApi.getSpoolContentById).toHaveBeenCalled();
        expect(entry.data.toString()).toStrictEqual("spool contents");
        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("fetches the spool contents for a given URI - getSpoolContentById w/ encoding", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array(), encoding: { kind: "other", codepage: "IBM-1147" } });
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce({ ...testEntries.job });
        const mockJesApi = {
            getSpoolContentById: vi.fn((opts) => {
                return "spool contents";
            }),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const entry = await JobFSProvider.instance.fetchSpoolAtUri(testUris.spool);
        expect(lookupAsFileMock).toHaveBeenCalledWith(testUris.spool);
        expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.spool);
        expect(mockJesApi.getSpoolContentById).toHaveBeenCalled();
        expect(mockJesApi.getSpoolContentById.mock.calls[0][3]).toBe("IBM-1147");
        expect(entry.data.toString()).toStrictEqual("spool contents");
        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("calls AuthUtils.promptForAuthError when an error occurs", async () => {
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockReturnValueOnce({ ...testEntries.spool, data: new Uint8Array() });
        const mockJesApi = {
            downloadSingleSpool: vi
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
                ),
        };
        const promptForAuthErrorMock = vi.spyOn(AuthUtils, "handleProfileAuthOnError").mockImplementation((() => undefined) as any);
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        await expect(JobFSProvider.instance.fetchSpoolAtUri(testUris.spool)).rejects.toThrow();
        expect(promptForAuthErrorMock).toHaveBeenCalled();
        expect(lookupAsFileMock).toHaveBeenCalledWith(testUris.spool);
        expect(mockJesApi.downloadSingleSpool).toHaveBeenCalled();
        jesApiMock.mockRestore();
        lookupAsFileMock.mockRestore();
    });

    it("resolves profile from URI when metadata is missing", async () => {
        const spoolEntryWithoutMetadata = { ...testEntries.spool, metadata: undefined };
        const lookupAsFileMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsFile").mockReturnValueOnce(spoolEntryWithoutMetadata);
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/TESTJOB(JOB1234) - ACTIVE/JES2.JESMSGLG.2",
        });

        const mockJesApi = {
            downloadSingleSpool: vi.fn((opts) => {
                opts.stream.write("test data");
            }),
        };

        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        const entry = await JobFSProvider.instance.fetchSpoolAtUri(testUris.spool);

        expect(getInfoFromUriMock).toHaveBeenCalledWith(testUris.spool);
        expect(entry.metadata).toBeDefined();
        expect(entry.metadata.profile).toBe(testProfile);

        lookupAsFileMock.mockRestore();
        getInfoFromUriMock.mockRestore();
        jesApiMock.mockRestore();
    });
});

describe("readFile", () => {
    it("returns data for the spool file", async () => {
        const spoolEntry = { ...testEntries.spool };
        const lookupAsFileMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsFile").mockReturnValueOnce(spoolEntry);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockResolvedValueOnce(spoolEntry);
        expect(await JobFSProvider.instance.readFile(testUris.spool)).toBe(spoolEntry.data);
        expect(spoolEntry.wasAccessed).toBe(true);
        lookupAsFileMock.mockRestore();
        fetchSpoolAtUriMock.mockRestore();
    });
    it("throws error if an error occurred while fetching spool", async () => {
        const spoolEntry = { ...testEntries.spool };
        const lookupAsFileMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsFile").mockReturnValueOnce(spoolEntry);
        const fetchSpoolAtUriMock = vi
            .spyOn(JobFSProvider.instance, "fetchSpoolAtUri")
            .mockRejectedValueOnce(new Error("Failed to fetch contents for spool"));
        await expect(JobFSProvider.instance.readFile(testUris.spool)).rejects.toThrow();
        lookupAsFileMock.mockRestore();
        fetchSpoolAtUriMock.mockRestore();
    });

    it("creates entries from URI when spool entry doesn't exist", async () => {
        const spoolEntry = { ...testEntries.spool };
        const fileNotFoundError = vscode.FileSystemError.FileNotFound(testUris.spool);
        const lookupAsFileMock = vi
            .spyOn(JobFSProvider.instance as any, "_lookupAsFile")
            .mockImplementationOnce(() => {
                throw fileNotFoundError;
            })
            .mockReturnValueOnce(spoolEntry);
        const createEntriesFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_createEntriesFromUri").mockResolvedValueOnce(undefined);
        const fetchSpoolAtUriMock = vi.spyOn(JobFSProvider.instance, "fetchSpoolAtUri").mockResolvedValueOnce(spoolEntry);

        expect(await JobFSProvider.instance.readFile(testUris.spool)).toBe(spoolEntry.data);
        expect(createEntriesFromUriMock).toHaveBeenCalledWith(testUris.spool);
        expect(spoolEntry.wasAccessed).toBe(true);

        lookupAsFileMock.mockRestore();
        createEntriesFromUriMock.mockRestore();
        fetchSpoolAtUriMock.mockRestore();
    });

    it("throws error if entry creation fails", async () => {
        const fileNotFoundError = vscode.FileSystemError.FileNotFound(testUris.spool);
        const lookupAsFileMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsFile").mockImplementation(() => {
            throw fileNotFoundError;
        });
        const createEntriesFromUriMock = vi
            .spyOn(JobFSProvider.instance as any, "_createEntriesFromUri")
            .mockRejectedValueOnce(new Error("Failed to create entries"));

        await expect(JobFSProvider.instance.readFile(testUris.spool)).rejects.toThrow("Failed to create entries");

        lookupAsFileMock.mockRestore();
        createEntriesFromUriMock.mockRestore();
    });

    it("throws non-FileNotFound errors immediately without creating entries", async () => {
        const customError = new Error("Custom error that is not FileNotFound");
        const lookupAsFileMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsFile").mockImplementation(() => {
            throw customError;
        });
        const createEntriesFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_createEntriesFromUri");

        await expect(JobFSProvider.instance.readFile(testUris.spool)).rejects.toThrow("Custom error that is not FileNotFound");
        expect(createEntriesFromUriMock).not.toHaveBeenCalled();

        lookupAsFileMock.mockRestore();
        createEntriesFromUriMock.mockRestore();
    });
});

describe("_createEntriesFromUri", () => {
    const mockJob = createIJobObject();
    const mockSpoolFile = createIJobFile();
    // buildUniqueSpoolName will create: TESTJOB.JOB1234.STEP.STDOUT.101
    const testJobUri = Uri.from({ scheme: ZoweScheme.Jobs, path: "/sestest/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101" });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("throws FileNotFound error when URI has insufficient path parts", async () => {
        const invalidUri = Uri.from({ scheme: ZoweScheme.Jobs, path: "/sestest/JOB1234" });
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/JOB1234",
        });

        await expect((JobFSProvider.instance as any)._createEntriesFromUri(invalidUri)).rejects.toThrow();

        getInfoFromUriMock.mockRestore();
    });

    it("creates profile directory when it doesn't exist", async () => {
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101",
        });
        const existsMock = vi.spyOn(JobFSProvider.instance, "exists").mockReturnValue(false);
        const createDirectoryMock = vi.spyOn(JobFSProvider.instance, "createDirectory").mockImplementation(() => undefined);
        const jobEntryWithSpools = {
            ...testEntries.job,
            entries: new Map(),
        };
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(jobEntryWithSpools);

        const mockJesApi = {
            getJob: vi.fn().mockResolvedValue(mockJob),
            getSpoolFiles: vi.fn().mockResolvedValue([mockSpoolFile]),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockResolvedValue(undefined);
        const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);

        // Mock writeFile to add the spool entry to the job's entries map
        const writeFileMock = vi.spyOn(JobFSProvider.instance, "writeFile").mockImplementation((uri, content, options: any) => {
            if (options?.name) {
                jobEntryWithSpools.entries.set(options.name, testEntries.spool);
            }
        });

        await (JobFSProvider.instance as any)._createEntriesFromUri(testJobUri);

        expect(createDirectoryMock).toHaveBeenCalledWith(expect.objectContaining({ path: "/sestest" }), expect.objectContaining({ isFilter: true }));

        getInfoFromUriMock.mockRestore();
        existsMock.mockRestore();
        createDirectoryMock.mockRestore();
        lookupAsDirMock.mockRestore();
        jesApiMock.mockRestore();
        ensureAuthNotCancelledMock.mockRestore();
        waitForUnlockMock.mockRestore();
        writeFileMock.mockRestore();
    });

    it("creates job directory and fetches job information when job doesn't exist", async () => {
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101",
        });
        const existsMock = vi
            .spyOn(JobFSProvider.instance, "exists")
            .mockReturnValueOnce(true) // profile exists
            .mockReturnValueOnce(false); // job doesn't exist
        const createDirectoryMock = vi.spyOn(JobFSProvider.instance, "createDirectory").mockImplementation(() => undefined);
        const jobEntryWithSpools = {
            ...testEntries.job,
            entries: new Map(),
        };
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(jobEntryWithSpools);

        const mockJesApi = {
            getJob: vi.fn().mockResolvedValue(mockJob),
            getSpoolFiles: vi.fn().mockResolvedValue([mockSpoolFile]),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockResolvedValue(undefined);
        const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);

        // Mock writeFile to add the spool entry to the job's entries map
        const writeFileMock = vi.spyOn(JobFSProvider.instance, "writeFile").mockImplementation((uri, content, options: any) => {
            if (options?.name) {
                jobEntryWithSpools.entries.set(options.name, testEntries.spool);
            }
        });

        await (JobFSProvider.instance as any)._createEntriesFromUri(testJobUri);

        expect(mockJesApi.getJob).toHaveBeenCalledWith("JOB1234");
        expect(createDirectoryMock).toHaveBeenCalledWith(
            expect.objectContaining({ path: "/sestest/JOB1234" }),
            expect.objectContaining({ job: mockJob })
        );
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
        expect(waitForUnlockMock).toHaveBeenCalledWith(testProfile);

        getInfoFromUriMock.mockRestore();
        existsMock.mockRestore();
        createDirectoryMock.mockRestore();
        lookupAsDirMock.mockRestore();
        jesApiMock.mockRestore();
        ensureAuthNotCancelledMock.mockRestore();
        waitForUnlockMock.mockRestore();
        writeFileMock.mockRestore();
    });

    it("throws FileNotFound error when job is not found on mainframe", async () => {
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101",
        });
        const existsMock = vi
            .spyOn(JobFSProvider.instance, "exists")
            .mockReturnValueOnce(true) // profile exists
            .mockReturnValueOnce(false); // job doesn't exist

        const mockJesApi = {
            getJob: vi.fn().mockResolvedValue({ ...mockJob, jobid: "" }), // FTP returns an empty job when none is found
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockResolvedValue(undefined);
        const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockResolvedValue(undefined);

        await expect((JobFSProvider.instance as any)._createEntriesFromUri(testJobUri)).rejects.toThrow();

        getInfoFromUriMock.mockRestore();
        existsMock.mockRestore();
        jesApiMock.mockRestore();
        ensureAuthNotCancelledMock.mockRestore();
        waitForUnlockMock.mockRestore();
    });

    it("fetches spool files when job entry has no entries", async () => {
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101",
        });
        const existsMock = vi.spyOn(JobFSProvider.instance, "exists").mockReturnValue(true);
        const jobEntryWithNoSpools = {
            ...testEntries.job,
            entries: new Map(),
        };
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(jobEntryWithNoSpools);

        const mockJesApi = {
            getSpoolFiles: vi.fn().mockResolvedValue([mockSpoolFile]),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        // Mock writeFile to add the spool entry to the job's entries map with the correct name
        const writeFileMock = vi.spyOn(JobFSProvider.instance, "writeFile").mockImplementation((uri, content, options: any) => {
            if (options?.name) {
                jobEntryWithNoSpools.entries.set(options.name, testEntries.spool);
            }
        });

        await (JobFSProvider.instance as any)._createEntriesFromUri(testJobUri);

        expect(mockJesApi.getSpoolFiles).toHaveBeenCalledWith(mockJob.jobname, mockJob.jobid);
        expect(writeFileMock).toHaveBeenCalled();

        getInfoFromUriMock.mockRestore();
        existsMock.mockRestore();
        lookupAsDirMock.mockRestore();
        jesApiMock.mockRestore();
        writeFileMock.mockRestore();
    });

    it("skips fetching spool files when job entry already has entries", async () => {
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/JOB1234/TESTJOB.JOB1234.STEP.STDOUT.101",
        });
        const existsMock = vi.spyOn(JobFSProvider.instance, "exists").mockReturnValue(true);
        const jobEntryWithSpools = {
            ...testEntries.job,
            entries: new Map([["TESTJOB.JOB1234.STEP.STDOUT.101", testEntries.spool]]),
        };
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(jobEntryWithSpools);

        const mockJesApi = {
            getSpoolFiles: vi.fn().mockResolvedValue([mockSpoolFile]),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);

        await (JobFSProvider.instance as any)._createEntriesFromUri(testJobUri);

        expect(mockJesApi.getSpoolFiles).not.toHaveBeenCalled();

        getInfoFromUriMock.mockRestore();
        existsMock.mockRestore();
        lookupAsDirMock.mockRestore();
        jesApiMock.mockRestore();
    });

    it("throws FileNotFound error when spool file is not found in job entries", async () => {
        const getInfoFromUriMock = vi.spyOn(JobFSProvider.instance as any, "_getInfoFromUri").mockReturnValue({
            profile: testProfile,
            path: "/JOB1234/NONEXISTENT.SPOOL.FILE",
        });
        const existsMock = vi.spyOn(JobFSProvider.instance, "exists").mockReturnValue(true);
        const jobEntryWithDifferentSpool = {
            ...testEntries.job,
            entries: new Map([["DIFFERENT.SPOOL.NAME", testEntries.spool]]),
        };
        const lookupAsDirMock = vi.spyOn(JobFSProvider.instance as any, "_lookupAsDirectory").mockReturnValue(jobEntryWithDifferentSpool);

        await expect((JobFSProvider.instance as any)._createEntriesFromUri(testJobUri)).rejects.toThrow();

        getInfoFromUriMock.mockRestore();
        existsMock.mockRestore();
        lookupAsDirMock.mockRestore();
    });
});

describe("writeFile", () => {
    it("adds a spool entry to the FSP", () => {
        const jobEntry = {
            ...testEntries.job,
            entries: new Map(),
            metadata: testEntries.job.metadata,
        };
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce(jobEntry);
        const newContents = new Uint8Array([3, 6, 9]);
        JobFSProvider.instance.writeFile(testUris.spool, newContents, { create: true, overwrite: false });

        expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.spool);
        const spoolEntry = jobEntry.entries.get("JES2.JESMSGLG.2")!;
        expect(spoolEntry.data).toBe(newContents);
    });

    it("updates a spool entry in the FSP", () => {
        const jobEntry = {
            ...testEntries.job,
            entries: new Map([[testEntries.spool.name, { ...testEntries.spool }]]),
        };
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce(jobEntry);
        const newContents = new Uint8Array([3, 6, 9]);
        JobFSProvider.instance.writeFile(testUris.spool, newContents, { create: false, overwrite: true });

        expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.spool);
        const spoolEntry = jobEntry.entries.get("JES2.JESMSGLG.2")!;
        expect(spoolEntry.data).toBe(newContents);
    });

    it("updates an empty, unaccessed spool entry in the FSP without sending data", () => {
        const jobEntry = {
            ...testEntries.job,
            entries: new Map([[testEntries.spool.name, { ...testEntries.spool, wasAccessed: false }]]),
        };
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce(jobEntry);
        const newContents = new Uint8Array([]);
        JobFSProvider.instance.writeFile(testUris.spool, newContents, { create: false, overwrite: true });

        expect(lookupParentDirMock).toHaveBeenCalledWith(testUris.spool);
        const spoolEntry = jobEntry.entries.get("JES2.JESMSGLG.2")!;
        expect(spoolEntry.data.length).toBe(0);
    });

    it("throws an error if entry doesn't exist and 'create' option is false", () => {
        let err;
        try {
            JobFSProvider.instance.writeFile(testUris.spool, new Uint8Array([]), { create: false, overwrite: true });
        } catch (error) {
            err = error;
            expect(err.code).toBe("FileNotFound");
        }
        expect(err).toBeDefined();
    });

    it("throws an error if the entry exists, 'create' opt is true and 'overwrite' opt is false", () => {
        const jobEntry = {
            ...testEntries.job,
            entries: new Map([[testEntries.spool.name, { ...testEntries.spool, wasAccessed: false }]]),
        };
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce(jobEntry);
        let err;
        try {
            JobFSProvider.instance.writeFile(testUris.spool, new Uint8Array([]), { create: true, overwrite: false });
        } catch (error) {
            err = error;
            expect(err.code).toBe("FileExists");
        }
        expect(err).toBeDefined();
        lookupParentDirMock.mockRestore();
    });
});

describe("delete", () => {
    beforeAll(() => {
        AuthHandler.unlockAllProfiles();
    });

    it("deletes a job from the FSP and remote file system", async () => {
        const mockJesApi = {
            deleteJob: vi.fn(),
        };
        const ussApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValueOnce({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const ensureAuthNotCancelledMock = vi.spyOn(AuthUtils, "ensureAuthNotCancelled").mockClear().mockResolvedValueOnce(undefined);
        const waitForUnlockMock = vi.spyOn(AuthHandler, "waitForUnlock").mockClear().mockResolvedValueOnce(undefined);
        const fakeJob = new JobEntry(testEntries.job.name);
        fakeJob.job = testEntries.job.job;
        fakeJob.metadata = {
            profile: testProfile,
            path: testEntries.job.metadata.path,
        };
        const lookupMock = vi.spyOn(JobFSProvider.instance as any, "lookup").mockReturnValueOnce(fakeJob);
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce({ ...testEntries.session });
        const getInfoForUriMock = vi
            .spyOn(FsAbstractUtils, "getInfoForUri")
            .mockClear()
            .mockReturnValueOnce({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: testUris.job.path.indexOf("/", 1),
                profileName: "sestest",
            });
        await JobFSProvider.instance.delete(testUris.job, { recursive: true });
        const jobInfo = testEntries.job.job;
        expect(jobInfo).not.toBeUndefined();
        expect(mockJesApi.deleteJob).toHaveBeenCalledWith(jobInfo?.jobname || "TESTJOB", jobInfo?.jobid || "JOB12345");
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledTimes(1);
        expect(ensureAuthNotCancelledMock).toHaveBeenCalledWith(testProfile);
        expect(waitForUnlockMock).toHaveBeenCalledTimes(1);
        expect(waitForUnlockMock).toHaveBeenCalledWith(testProfile);
        expect(getInfoForUriMock.mock.calls[0][0]).toBe(testUris.job);
        ussApiMock.mockRestore();
        lookupMock.mockRestore();
        lookupParentDirMock.mockRestore();
    });
    it("throws an error if an API error occurs during deletion", async () => {
        const mockJesApi = {
            deleteJob: vi.fn().mockRejectedValue(new Error("Failed to delete job")),
        };
        const jesApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const fakeJob = new JobEntry(testEntries.job.name);
        fakeJob.job = testEntries.job.job;
        fakeJob.metadata = {
            profile: testProfile,
            path: testEntries.job.metadata.path,
        };
        const lookupMock = vi.spyOn(JobFSProvider.instance as any, "lookup").mockReturnValueOnce(fakeJob);
        const lookupParentDirMock = vi.spyOn(JobFSProvider.instance as any, "lookupParentDirectory").mockReturnValueOnce({ ...testEntries.session });
        const getInfoForUriMock = vi
            .spyOn(FsAbstractUtils, "getInfoForUri")
            .mockClear()
            .mockReturnValueOnce({
                profile: testProfile,
                isRoot: false,
                slashAfterProfilePos: testUris.job.path.indexOf("/", 1),
                profileName: "sestest",
            });
        await expect(JobFSProvider.instance.delete(testUris.job, { recursive: true })).rejects.toThrow();
        const jobInfo = testEntries.job.job;
        expect(jobInfo).not.toBeUndefined();
        expect(mockJesApi.deleteJob).toHaveBeenCalledWith(jobInfo?.jobname || "TESTJOB", jobInfo?.jobid || "JOB12345");
        expect(getInfoForUriMock.mock.calls[0][0]).toBe(testUris.job);
        jesApiMock.mockRestore();
        lookupMock.mockRestore();
        lookupParentDirMock.mockRestore();
    });

    it("does not delete a spool from the FSP and remote file system", async () => {
        const mockJesApi = {
            deleteJob: vi.fn(),
        };
        const ussApiMock = vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValueOnce({
            getJesApi: vi.fn().mockReturnValue(mockJesApi),
            registeredJesApiTypes: vi.fn().mockReturnValue(["zosmf"]),
        } as any);
        const fakeSpool = new SpoolEntry(testEntries.spool.name);
        fakeSpool.spool = testEntries.spool.spool;
        const fakeJob = new JobEntry(testEntries.job.name);
        fakeJob.job = testEntries.job.job;
        const lookupMock = vi.spyOn(JobFSProvider.instance as any, "lookup").mockReturnValueOnce(fakeSpool);
        const lookupParentDirMock = vi
            .spyOn(JobFSProvider.instance as any, "lookupParentDirectory")
            .mockClear()
            .mockReturnValueOnce(fakeJob);
        await JobFSProvider.instance.delete(testUris.spool, { recursive: true });
        expect(mockJesApi.deleteJob).not.toHaveBeenCalled();
        expect(lookupParentDirMock).not.toHaveBeenCalled();
        ussApiMock.mockRestore();
        lookupMock.mockRestore();
        lookupParentDirMock.mockRestore();
    });
});

describe("rename", () => {
    it("throws an error as renaming is not supported for jobs", async () => {
        await expect(async () =>
            JobFSProvider.instance.rename(testUris.job, testUris.job.with({ path: "/sestest/TESTJOB(JOB54321) - ACTIVE" }), {
                overwrite: true,
            })
        ).rejects.toThrow("Renaming is not supported for jobs.");
    });
});

describe("_getInfoFromUri", () => {
    it("removes session segment from path", () => {
        expect((JobFSProvider.instance as any)._getInfoFromUri(testUris.job)).toStrictEqual({
            profile: null,
            path: "/TESTJOB(JOB1234) - ACTIVE",
        });
    });
});
