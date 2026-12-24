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
import * as path from "path";
import {
    BaseProvider,
    BufferBuilder,
    DirEntry,
    EntryMetadata,
    FilterEntry,
    Gui,
    IFileSystemEntry,
    IZoweJobTreeNode,
    JobEntry,
    JobFilter,
    SpoolEntry,
    ZoweScheme,
    FsJobsUtils,
    FsAbstractUtils,
    ZoweExplorerApiType,
    AuthHandler,
    imperative,
} from "@zowe/zowe-explorer-api";
import { IDownloadSpoolContentParms, IJob, IJobFile } from "@zowe/zos-jobs-for-zowe-sdk";
import { Profiles } from "../../configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { SharedContext } from "../shared/SharedContext";
import { AuthUtils } from "../../utils/AuthUtils";
import { SettingsConfig } from "../../configuration/SettingsConfig";

export class JobFSProvider extends BaseProvider implements vscode.FileSystemProvider {
    public supportSpoolPagination(doc: vscode.TextDocument): boolean {
        const profInfo = this._getInfoFromUri(doc.uri);
        try {
            const paginationEnabled = SettingsConfig.getDirectValue<boolean>("zowe.jobs.paginate.enabled");
            const apiRegister = ZoweExplorerApiRegister.getInstance();
            const jesApi = FsAbstractUtils.getApiOrThrowUnavailable(profInfo.profile, () => apiRegister.getJesApi(profInfo.profile), {
                apiName: vscode.l10n.t("JES API"),
                registeredTypes: apiRegister.registeredJesApiTypes(),
            });
            const supportPagination = jesApi.supportSpoolPagination?.() ?? false;
            return paginationEnabled && supportPagination;
        } catch (err) {
            return false;
        }
    }
    private static _instance: JobFSProvider;

    private constructor() {
        super();
        ZoweExplorerApiRegister.addFileSystemEvent(ZoweScheme.Jobs, this.onDidChangeFile);
        ZoweExplorerApiRegister.getInstance().onProfileUpdated((profile) => this.updateProfile(profile));
        ZoweExplorerApiRegister.getInstance().registerFSProvider(ZoweScheme.Jobs, this);
        this.root = new DirEntry("");
    }

    public static get instance(): JobFSProvider {
        if (!JobFSProvider._instance) {
            JobFSProvider._instance = new JobFSProvider();
        }

        return JobFSProvider._instance;
    }

    public watch(_uri: vscode.Uri, _options: { readonly recursive: boolean; readonly excludes: readonly string[] }): vscode.Disposable {
        // ignore, fires for all changes...
        return new vscode.Disposable(() => {});
    }

    public static async refreshSpool(node: IZoweJobTreeNode): Promise<void> {
        if (!SharedContext.isSpoolFile(node)) {
            return;
        }
        const statusBarMsg = Gui.setStatusBarMessage(`$(sync~spin) ${vscode.l10n.t("Fetching spool file...")}`);
        await JobFSProvider.instance.fetchSpoolAtUri(
            node.resourceUri,
            vscode.window.visibleTextEditors.find((v) => v.document.uri.path === node.resourceUri.path)
        );
        statusBarMsg.dispose();
    }

    /**
     * Returns file statistics about a given URI.
     * If the URI is not in the provider yet (for example, a spool file opened before its job was expanded
     * in the Jobs tree), the job and spool entries are created from the URI first, as `readFile` does.
     * @param uri A URI for a profile, job or spool file
     * @returns A structure containing file type, time, size and other metrics
     */
    public stat(uri: vscode.Uri): vscode.FileStat | Thenable<vscode.FileStat> {
        const entry = this.lookup(uri, true);
        if (entry == null) {
            return this._createEntriesFromUri(uri).then(() => this._statForEntry(this.lookup(uri, false)));
        }

        return this._statForEntry(entry);
    }

    private _statForEntry(entry: IFileSystemEntry): vscode.FileStat {
        if (FsJobsUtils.isSpoolEntry(entry)) {
            return { ...entry, permissions: vscode.FilePermission.Readonly };
        }

        return entry;
    }

    /**
     * Reads a directory located at the given URI.
     * @param uri A valid URI within the provider
     * @returns An array of tuples containing each entry name and type
     */
    public async readDirectory(uri: vscode.Uri): Promise<[string, vscode.FileType][]> {
        const fsEntry = this._lookupAsDirectory(uri, false) as FilterEntry | JobEntry;
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        const results: [string, vscode.FileType][] = [];

        const apiRegister = ZoweExplorerApiRegister.getInstance();
        const jesApi = FsAbstractUtils.getApiOrThrowUnavailable(uriInfo.profile, () => apiRegister.getJesApi(uriInfo.profile), {
            apiName: vscode.l10n.t("JES API"),
            registeredTypes: apiRegister.registeredJesApiTypes(),
        });

        AuthUtils.ensureAuthNotCancelled(uriInfo.profile);
        await AuthHandler.waitForUnlock(uriInfo.profile);
        try {
            if (FsAbstractUtils.isFilterEntry(fsEntry)) {
                const jobFiles = await jesApi.getJobsByParameters({
                    owner: fsEntry.filter["owner"] ?? "*",
                    status: fsEntry.filter["status"] ?? "*",
                    prefix: fsEntry.filter["prefix"] ?? "*",
                });
                for (const job of jobFiles) {
                    if (!fsEntry.entries.has(job.jobid)) {
                        const newJob = new JobEntry(job.jobid);
                        newJob.job = job;
                        // Give listed jobs the same metadata as createDirectory, so a spool entry can be written under them later
                        newJob.metadata = {
                            profile: fsEntry.metadata?.profile ?? uriInfo.profile,
                            path: path.posix.join(fsEntry.metadata?.path ?? "/", job.jobid),
                        };
                        fsEntry.entries.set(job.jobid, newJob);
                    }
                }
            } else if (FsJobsUtils.isJobEntry(fsEntry)) {
                const spoolFiles = await jesApi.getSpoolFiles(fsEntry.job.jobname, fsEntry.job.jobid);
                for (const spool of spoolFiles) {
                    const spoolName = FsJobsUtils.buildUniqueSpoolName(spool);
                    if (!fsEntry.entries.has(spoolName)) {
                        const newSpool = new SpoolEntry(spoolName);
                        newSpool.spool = spool;
                        fsEntry.entries.set(spoolName, newSpool);
                    }
                }
            }
        } catch (err) {
            this._handleError(err, {
                apiType: ZoweExplorerApiType.Jes,
                profileType: uriInfo.profile?.type,
                retry: {
                    fn: this.readDirectory.bind(this),
                    args: [uri],
                },
                templateArgs: { profileName: uriInfo.profile?.name ?? "" },
            });
            throw err;
        }

        for (const entry of fsEntry.entries) {
            results.push([entry[0], entry[1].type]);
        }

        return results;
    }

    /**
     * Updates a filter entry in the FileSystem with the given job filter.
     * @param uri The URI associated with the filter entry to update
     * @param filter The filter info to assign to the filter entry (owner, status, prefix)
     */
    public updateFilterForUri(uri: vscode.Uri, filter: JobFilter): void {
        const filterEntry = this._lookupAsDirectory(uri, false);
        if (!FsAbstractUtils.isFilterEntry(filterEntry)) {
            return;
        }

        filterEntry.filter = {
            ...filter,
        };
    }

    /**
     * Creates a directory entry (for jobs/profiles) in the provider at the given URI.
     * @param uri The URI that represents a new directory path
     * @param options Options for creating the directory
     * - `isFilter` - (optional) Whether the directory entry is considered a "filter entry" (profile level) in the FileSystem
     * - `job` - (optional) The job document associated with the "job entry" in the FileSystem
     */
    public createDirectory(uri: vscode.Uri, options?: { isFilter?: boolean; job?: IJob }): void {
        const basename = path.posix.basename(uri.path);
        const parent = this.lookupParentDirectory(uri, false);
        if (parent.entries.has(basename)) {
            return;
        }

        const EntryType = options?.isFilter ? FilterEntry : JobEntry;
        const entry = new EntryType(basename);
        if (FsJobsUtils.isJobEntry(entry) && options?.job) {
            entry.job = options.job;
        }

        const profInfo =
            parent !== this.root
                ? {
                      profile: parent.metadata.profile,
                      // we can strip profile name from path because its not involved in API calls
                      path: path.posix.join(parent.metadata.path, basename),
                  }
                : this._getInfoFromUri(uri);
        entry.metadata = profInfo;

        parent.entries.set(entry.name, entry);
        parent.mtime = Date.now();
        parent.size += 1;
    }

    /**
     * Fetches a file from the remote system at the given URI.
     * @param uri The URI pointing to a valid file to fetch from the remote system
     * @param editor (optional) An editor instance to reload if the URI is already open
     */
    public async fetchSpoolAtUri(uri: vscode.Uri, editor?: vscode.TextEditor | null): Promise<SpoolEntry> {
        const spoolEntry = this._lookupAsFile(uri) as SpoolEntry;

        // we need to fetch the contents from the mainframe since the file hasn't been accessed yet
        let bufBuilder: BufferBuilder = new BufferBuilder();

        const metadata = spoolEntry.metadata ?? this._getInfoFromUri(uri);
        // Assign metadata to the entry if it was resolved from URI
        spoolEntry.metadata ??= metadata;
        const profile = Profiles.getInstance().loadNamedProfile(metadata.profile.name);
        const profileEncoding = spoolEntry.encoding ? null : profile.profile?.encoding; // use profile encoding rather than metadata encoding

        const apiRegister = ZoweExplorerApiRegister.getInstance();
        const jesApi = FsAbstractUtils.getApiOrThrowUnavailable(metadata.profile, () => apiRegister.getJesApi(metadata.profile), {
            apiName: vscode.l10n.t("JES API"),
            registeredTypes: apiRegister.registeredJesApiTypes(),
        });
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForUnlock(metadata.profile);
        const query = new URLSearchParams(uri.query);
        let recordRange = "";
        const recordsToFetch = SettingsConfig.getDirectValue<number>("zowe.jobs.paginate.recordsToFetch") ?? 0;

        if (query.has("startLine")) {
            const startLine = parseInt(query.get("startLine"));
            const endLine = query.has("endLine") ? parseInt(query.get("endLine")) : startLine + (recordsToFetch - 1);
            recordRange = `${startLine}-${endLine}`;
        } else {
            const defFetchSetting = SettingsConfig.getDirectValue<number>("zowe.jobs.paginate.recordsToFetch") ?? 0;
            if (defFetchSetting > 1) {
                recordRange = `0-${defFetchSetting - 1}`;
            }
        }

        await AuthUtils.retryRequest(metadata.profile, async () => {
            bufBuilder = new BufferBuilder();
            const spoolEncoding = spoolEntry.encoding?.kind === "other" ? spoolEntry.encoding.codepage : profileEncoding;
            if (jesApi.downloadSingleSpool) {
                const spoolDownloadObject: IDownloadSpoolContentParms = {
                    jobFile: spoolEntry.spool,
                    stream: bufBuilder,
                    binary: spoolEntry.encoding?.kind === "binary",
                    recordRange:
                        jesApi.supportSpoolPagination?.() && SettingsConfig.getDirectValue<boolean>("zowe.jobs.paginate.enabled")
                            ? recordRange
                            : undefined,
                    encoding: spoolEncoding,
                };

                await jesApi.downloadSingleSpool(spoolDownloadObject);
            } else {
                const jobEntry = this.lookupParentDirectory(uri) as JobEntry;
                bufBuilder.write(await jesApi.getSpoolContentById(jobEntry.job.jobname, jobEntry.job.jobid, spoolEntry.spool.id, spoolEncoding));
            }
        });

        this.fireSoon({ type: vscode.FileChangeType.Changed, uri });

        if (query.has("startLine") && !query.has("endLine")) {
            spoolEntry.data = Buffer.concat([spoolEntry.data, bufBuilder.read() ?? new Uint8Array()]);
        } else {
            spoolEntry.data = bufBuilder.read() ?? new Uint8Array();
        }

        spoolEntry.mtime = Date.now();
        spoolEntry.size = spoolEntry.data.byteLength;
        if (editor) {
            await this._updateResourceInEditor(uri.with({ query: "" }));
        }

        return spoolEntry;
    }

    /**
     * Reads a spool file at the given URI and fetches it from the remote system (if not yet accessed).
     * @param uri The URI pointing to a valid spool file to fetch from the remote system
     * @returns The spool file's contents as an array of bytes
     */
    public async readFile(uri: vscode.Uri): Promise<Uint8Array> {
        let spoolEntry: SpoolEntry;
        try {
            spoolEntry = this._lookupAsFile(uri) as SpoolEntry;
        } catch (err) {
            if (!(err instanceof vscode.FileSystemError) || err.code !== "FileNotFound") {
                throw err;
            }
            // Entry doesn't exist - need to create it from URI
            await this._createEntriesFromUri(uri);
            spoolEntry = this._lookupAsFile(uri) as SpoolEntry;
        }

        if (!spoolEntry.wasAccessed) {
            await this.fetchSpoolAtUri(uri);
            spoolEntry.wasAccessed = true;
        }

        return spoolEntry.data;
    }

    /**
     * Attempts to write a file at the given URI.
     * @param uri The URI pointing to a file entry that should be written
     * @param content The content to write to the file, as an array of bytes
     * @param options Options for writing the file
     * - `create` - Creates the file if it does not exist
     * - `overwrite` - Overwrites the content if the file exists
     * - `name` - (optional) Provide a name for the file to write in the FileSystem
     * - `spool` - (optional) The "spool document" containing data from the API
     */
    public writeFile(
        uri: vscode.Uri,
        content: Uint8Array,
        options: { readonly create: boolean; readonly overwrite: boolean; readonly name?: string; readonly spool?: IJobFile }
    ): void {
        const basename = path.posix.basename(uri.path);
        const spoolName = options.name ?? basename;
        const parent = this.lookupParentDirectory(uri);
        let entry = parent.entries.get(spoolName) as JobEntry | SpoolEntry;
        if (FsJobsUtils.isJobEntry(entry)) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }
        if (!entry && !options.create) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }
        if (entry && options.create && !options.overwrite) {
            throw vscode.FileSystemError.FileExists(uri);
        }

        if (!entry) {
            entry = new SpoolEntry(spoolName);
            entry.spool = options.spool;
            entry.data = content;
            entry.metadata = {
                ...parent.metadata,
                path: path.posix.join(parent.metadata.path, basename),
            };
            parent.entries.set(spoolName, entry);
        } else {
            entry.data = content;
            entry.mtime = Date.now();
            entry.size = content.byteLength;
        }
    }

    /**
     * Deletes a spool job at the given URI.
     * @param uri The URI that points to the file/folder to delete
     * @param options Options for deleting the spool job
     * - `deleteRemote` - Deletes the job from the remote system if set to true.
     */
    public async delete(uri: vscode.Uri, options: { readonly recursive: boolean }): Promise<void> {
        const entry = this.lookup(uri, false);
        const isJob = FsJobsUtils.isJobEntry(entry);
        if (!isJob) {
            return;
        }

        const parent = this.lookupParentDirectory(uri, false);
        const profInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        try {
            AuthUtils.ensureAuthNotCancelled(profInfo.profile);
            await AuthHandler.waitForUnlock(profInfo.profile);
            const apiRegister = ZoweExplorerApiRegister.getInstance();
            await FsAbstractUtils.getApiOrThrowUnavailable(profInfo.profile, () => apiRegister.getJesApi(profInfo.profile), {
                apiName: vscode.l10n.t("JES API"),
                registeredTypes: apiRegister.registeredJesApiTypes(),
            }).deleteJob(entry.job.jobname, entry.job.jobid);
        } catch (err) {
            this._handleError(err, {
                additionalContext: vscode.l10n.t({
                    message: "Failed to delete job {0}",
                    args: [entry.job.jobname],
                    comment: "Job name",
                }),
                apiType: ZoweExplorerApiType.Jes,
                profileType: profInfo.profile.type,
                retry: {
                    fn: this.delete.bind(this),
                    args: [uri, options],
                },
                templateArgs: { profileName: profInfo.profile.name ?? "" },
            });
            throw err;
        }
        parent.entries.delete(entry.name);
        this.fireSoon({ type: vscode.FileChangeType.Deleted, uri });
    }

    // unsupported
    public rename(_oldUri: vscode.Uri, _newUri: vscode.Uri, _options: { readonly overwrite: boolean }): void | Thenable<void> {
        throw new Error("Renaming is not supported for jobs.");
    }

    /**
     * Returns metadata about the spool file or job entry from the context of z/OS.
     * @param uri A URI with a path in the format `zowe-*:/{lpar_name}/{full_path}?`
     * @returns Metadata for the URI that contains the profile instance and resource path
     */
    private _getInfoFromUri(uri: vscode.Uri): EntryMetadata {
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        return {
            profile: uriInfo.profile,
            path: uriInfo.isRoot ? "/" : uri.path.substring(uriInfo.slashAfterProfilePos),
        };
    }

    private static _isJobNotFoundError(err: { errorCode?: unknown; causeErrors?: unknown } | undefined, jobId: string): boolean {
        const details = err?.causeErrors;
        // GetJobs.getJob reports an empty z/OSMF result with this cause and no HTTP status.
        // https://github.com/zowe/zowe-cli/blob/d3808d98c35c5d69ac0654f7bcbe4cfc1e43f81b/packages/zosjobs/src/GetJobs.ts#L125-L131
        if (Number(err?.errorCode) === imperative.RestConstants.HTTP_STATUS_404 || details === "Zero jobs were returned.") {
            return true;
        }

        // Remote SSH uses a generic failure code and passes this job-specific diagnostic through causeErrors.
        // https://github.com/zowe/zo/blob/29b0592aa180e5971d6f74d60c616d2900093fb6/native/c/zjb.cpp#L874-L878
        return typeof details === "string" && details.trim() === `Details: Could not locate job with id '${jobId.toUpperCase()}'`;
    }

    /**
     * Creates the necessary directory and file entries in the FileSystem from a URI.
     * This is used when a URI is opened programmatically without going through the tree.
     * @param uri The URI to create entries for (format: zowe-jobs:/profileName/jobId/spoolName)
     */
    private async _createEntriesFromUri(uri: vscode.Uri): Promise<void> {
        // URI format: /profileName/jobId/spoolName. Check it before resolving the profile.
        const [, , spoolSegment] = uri.path.split("/").filter(Boolean);
        if (spoolSegment == null) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }

        // An unknown profile name makes the profiles cache throw a generic error. Callers of `stat` and `readFile`
        // get FileNotFound for it, as they did before this fallback existed.
        let metadata: EntryMetadata;
        try {
            metadata = this._getInfoFromUri(uri);
        } catch {
            throw vscode.FileSystemError.FileNotFound(uri);
        }
        const pathParts = metadata.path.split("/").filter(Boolean);

        const jobId = pathParts[0];
        const spoolName = pathParts[1];

        // Create profile directory if it doesn't exist
        const profileUri = uri.with({ path: `/${metadata.profile.name}` });
        if (!this.exists(profileUri)) {
            this.createDirectory(profileUri, { isFilter: true });
        }

        // Create job directory if it doesn't exist
        const jobUri = uri.with({ path: `/${metadata.profile.name}/${jobId}` });
        if (!this.exists(jobUri)) {
            // Fetch job information from the mainframe
            const apiRegister = ZoweExplorerApiRegister.getInstance();
            const jesApi = FsAbstractUtils.getApiOrThrowUnavailable(metadata.profile, () => apiRegister.getJesApi(metadata.profile), {
                apiName: vscode.l10n.t("JES API"),
                registeredTypes: apiRegister.registeredJesApiTypes(),
            });

            AuthUtils.ensureAuthNotCancelled(metadata.profile);
            await AuthHandler.waitForUnlock(metadata.profile);

            // Get the job by its ID. Not every JES API honors a `jobid` filter in getJobsByParameters (FTP and SSH ignore it),
            // so ask for the job itself and check that the host returned the requested job before caching anything.
            let job: IJob;
            await AuthUtils.retryRequest(metadata.profile, async () => {
                try {
                    job = await jesApi.getJob(jobId);
                } catch (err) {
                    if (JobFSProvider._isJobNotFoundError(err, jobId)) {
                        throw vscode.FileSystemError.FileNotFound(vscode.l10n.t("Job not found: {0}", jobId));
                    }
                    throw err;
                }
            });
            if (job?.jobid == null || job.jobid.toUpperCase() !== jobId.toUpperCase()) {
                throw vscode.FileSystemError.FileNotFound(vscode.l10n.t("Job not found: {0}", jobId));
            }
            this.createDirectory(jobUri, { job });
        }
        const jobEntry = this._lookupAsDirectory(jobUri, false) as JobEntry;
        // A job entry listed before its metadata was tracked needs it before spool entries are written under it
        jobEntry.metadata ??= { profile: metadata.profile, path: `/${jobId}` };

        // Fetch spool files for the job if not already loaded
        if (jobEntry.entries.size === 0) {
            const apiRegister = ZoweExplorerApiRegister.getInstance();
            const jesApi = FsAbstractUtils.getApiOrThrowUnavailable(metadata.profile, () => apiRegister.getJesApi(metadata.profile), {
                apiName: vscode.l10n.t("JES API"),
                registeredTypes: apiRegister.registeredJesApiTypes(),
            });

            await AuthUtils.retryRequest(metadata.profile, async () => {
                let spoolFiles: IJobFile[];
                try {
                    spoolFiles = await jesApi.getSpoolFiles(jobEntry.job.jobname, jobEntry.job.jobid);
                } catch (err) {
                    // The job can be deleted after it was found and before its spool files are listed
                    if (JobFSProvider._isJobNotFoundError(err, jobEntry.job.jobid)) {
                        throw vscode.FileSystemError.FileNotFound(vscode.l10n.t("Job not found: {0}", jobId));
                    }
                    throw err;
                }
                for (const spool of spoolFiles) {
                    const uniqueSpoolName = FsJobsUtils.buildUniqueSpoolName(spool);
                    if (!jobEntry.entries.has(uniqueSpoolName)) {
                        this.writeFile(uri.with({ path: path.posix.join(jobUri.path, uniqueSpoolName) }), new Uint8Array(), {
                            create: true,
                            overwrite: false,
                            name: uniqueSpoolName,
                            spool,
                        });
                    }
                }
            });
        }

        // Verify the spool entry exists
        if (!jobEntry.entries.has(spoolName)) {
            throw vscode.FileSystemError.FileNotFound(vscode.l10n.t("Spool file not found: {0}", spoolName));
        }
    }
}
