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
import * as vscode from "vscode";
import {
    BaseProvider,
    BufferBuilder,
    DirEntry,
    DsEntry,
    DsEntryMetadata,
    PdsEntry,
    FsAbstractUtils,
    FsDatasetsUtils,
    FilterEntry,
    Gui,
    ZosEncoding,
    ZoweScheme,
    UriFsInfo,
    FileEntry,
    ZoweExplorerApiType,
    AuthHandler,
    Types,
    imperative,
    IFileSystemEntry,
    DsType,
    ConflictViewSelection,
    MainframeInteraction,
    AuthCancelledError,
    errorMessage,
} from "@zowe/zowe-explorer-api";
import { IZosFilesResponse, IZosmfListResponse } from "@zowe/zos-files-for-zowe-sdk";
import { Profiles } from "../../configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { ReadOnlyManagement } from "../../management/ReadOnlyManagement";
import dayjs from "dayjs";
import { DatasetUtils } from "./DatasetUtils";
import { AuthUtils } from "../../utils/AuthUtils";
import { ProfilesUtils } from "../../utils/ProfilesUtils";

const MAX_DOWNLOAD_ATTEMPTS = 3;

export class DatasetFSProvider extends BaseProvider implements vscode.FileSystemProvider {
    private readonly EXPECTED_MEMBER_LENGTH = 2; // /DATA.SET/MEMBER
    private readonly MEMBER_URI_SEGMENTS = 3; // /PROFILE/DATA.SET/MEMBER
    private static _instance: DatasetFSProvider;
    // Tracks PDSes that have already been listed at least once, even if the listing came back empty,
    // so a later listing can still be diffed against the (empty) cache instead of being treated as the first one.
    private readonly listedPdsEntries = new WeakSet<PdsEntry>();
    // Tracks PDSes whose entry cache was seeded by a single ad hoc member lookup (e.g. reading a
    // member whose editor was reopened by VS Code before the PDS was ever listed)
    private readonly lazySeededPdsEntries = new WeakSet<PdsEntry>();
    private constructor() {
        super();
        ZoweExplorerApiRegister.addFileSystemEvent(ZoweScheme.DS, this.onDidChangeFile);
        ZoweExplorerApiRegister.getInstance().onProfileUpdated((profile) => this.updateProfile(profile));
        ZoweExplorerApiRegister.getInstance().registerFSProvider(ZoweScheme.DS, this);
        this.root = new DirEntry("");
    }

    /**
     * @returns the Data Set FileSystemProvider singleton instance
     */
    public static get instance(): DatasetFSProvider {
        if (!DatasetFSProvider._instance) {
            DatasetFSProvider._instance = new DatasetFSProvider();
        }

        return DatasetFSProvider._instance;
    }

    public watch(_uri: vscode.Uri, _options: { readonly recursive: boolean; readonly excludes: readonly string[] }): vscode.Disposable {
        // ignore, fires for all changes...
        return new vscode.Disposable(() => {});
    }

    /**
     * Fires the given file change events, adding a `Changed` event for the parent PDS whenever one of
     * its members is created or deleted. VS Code does not derive parent events from child ones, so a
     * watcher on a PDS would otherwise see nothing when its member list changes.
     *
     * @param events The file change events to fire
     */
    public fireSoon(...events: vscode.FileChangeEvent[]): void {
        // Parents already reported as changed, whether queued by an earlier call or included in this
        // one, so a listing that adds or removes several members only reports its PDS once.
        const queuedParents = new Set(
            [...this._bufferedEvents, ...events].filter((event) => event.type === vscode.FileChangeType.Changed).map((event) => event.uri.path)
        );
        const parentEvents: vscode.FileChangeEvent[] = [];

        for (const event of events) {
            if (event.type === vscode.FileChangeType.Changed || !this.isPdsMemberUri(event.uri)) {
                continue;
            }
            const parentUri = event.uri.with({ path: path.posix.join(event.uri.path, ".."), query: "" });
            if (queuedParents.has(parentUri.path)) {
                continue;
            }
            queuedParents.add(parentUri.path);
            parentEvents.push({ type: vscode.FileChangeType.Changed, uri: parentUri });
        }

        super.fireSoon(...events, ...parentEvents);
    }

    /**
     * @param uri A URI within this provider
     * @returns Whether the URI points at a PDS member, i.e. `/{profile}/{DATA.SET}/{MEMBER}`
     */
    private isPdsMemberUri(uri: vscode.Uri): boolean {
        return uri.path.split("/").filter(Boolean).length === this.MEMBER_URI_SEGMENTS;
    }

    protected async lookupWithCache(uri: vscode.Uri): Promise<DirEntry | DsEntry | IFileSystemEntry> {
        // Check cache for resource
        const localLookup = this.lookup(uri, true);
        if (localLookup) {
            return localLookup;
        }
        // If resource not found, remote lookup
        return this.remoteLookupForResource(uri);
    }

    /**
     * Executes the core logic for the stat operation on a given URI.
     * This is separated to facilitate caching and testing.
     * @param uri The URI of the resource to stat.
     * @returns A promise that resolves to a vscode.FileStat object.
     * @throws vscode.FileSystemError on failures like FileNotFound or profile unavailability.
     */
    private async statImplementation(uri: vscode.Uri): Promise<vscode.FileStat> {
        ZoweLogger.trace(`[DatasetFSProvider] statImplementation called with ${uri.toString()}`);
        this.validatePath(uri);
        let isFetching = false;

        const queryParams = new URLSearchParams(uri.query);
        if (queryParams.has("conflict")) {
            return { ...this.lookup(uri, false), permissions: vscode.FilePermission.Readonly };
        } else if (queryParams.has("inDiff")) {
            return this.lookup(uri, false);
        }

        isFetching = queryParams?.has("fetch") && queryParams?.get("fetch") === "true";

        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());

        const apiRegister = ZoweExplorerApiRegister.getInstance();

        const commonApi = FsAbstractUtils.getApiOrThrowUnavailable(uriInfo.profile, () => apiRegister.getCommonApi(uriInfo.profile), {
            apiName: vscode.l10n.t("Common API"),
            registeredTypes: apiRegister.registeredApiTypes(),
        });
        const session = commonApi.getSession(uriInfo.profile);
        if (
            (isFetching && ProfilesUtils.hasNoAuthType(session.ISession, uriInfo.profile)) ||
            ProfilesUtils.isMissingToken(session.ISession, uriInfo.profile)
        ) {
            await AuthUtils.promptForMissingCredentials(uriInfo.profile);
        }

        const entry = isFetching ? await this.remoteLookupForResource(uri) : await this.lookupWithCache(uri);
        // Do not perform remote lookup for profile or directory URIs; the code below is for change detection on PS or PDS members only
        if (uriInfo.isRoot || FsAbstractUtils.isDirectoryEntry(entry)) {
            return entry;
        }

        ZoweLogger.trace(`[DatasetFSProvider] stat is locating resource ${uri.toString()}`);

        // Locate the resource using the profile in the given URI.
        let resp;
        const dsPath = (entry.metadata as DsEntryMetadata).extensionRemovedFromPath();

        // Wait for any ongoing authentication process to complete
        AuthUtils.ensureAuthNotCancelled(uriInfo.profile);
        await AuthHandler.waitForAuthFlow(uriInfo.profile);

        await AuthUtils.retryRequest(uriInfo.profile, async () => {
            resp = await ZoweExplorerApiRegister.getMvsApi(uriInfo.profile).dataSet(path.posix.basename(dsPath), {
                attributes: true,
            });
        });

        if (resp.success) {
            const items = resp.apiResponse?.items ?? [];
            const ds = items?.[0];
            if (ds != null && "m4date" in ds) {
                const { m4date, mtime, msec } = ds;
                if (m4date) {
                    // Handle both formats: separate mtime/msec fields vs combined in m4date
                    const newTime = mtime ? dayjs(`${m4date} ${mtime}:${msec || "00"}`).valueOf() : dayjs(m4date).valueOf();
                    // An invalidated entry (data === null) keeps the mtime bumped by notifyFileChanged until it is read again
                    if (entry.data !== null && entry.mtime != newTime) {
                        entry.mtime = newTime;
                        entry.wasAccessed = false;
                    }
                } else {
                    // The data set has no timestamp attributes available. Invalidate the cache to
                    // force a re-fetch on the next read, but leave `mtime` untouched. Bumping `mtime`
                    // here triggers VS Code's built-in stale-write detection (see
                    // `FileService.validateWriteFile`) to compare the stored model mtime against an
                    // always-advancing stat mtime, falsely raising a "content of the file is newer"
                    // conflict on save. Etag-based conflict detection still runs in `writeFile` via
                    // the 412 response from the mainframe.
                    entry.wasAccessed = false;
                }
            }
            return entry;
        }

        return entry;
    }

    /**
     * Returns file statistics about a given URI.
     * @param uri A URI that must exist as an entry in the provider
     * @returns A structure containing file type, time, size and other metrics
     */
    public async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
        const segments = uri.path.split("/").filter((s) => s.length > 0);
        const isMemberRequest = segments.length === 3;

        const isVisibleEditor = vscode.window.visibleTextEditors.some((editor) => editor.document.uri.toString() === uri.toString());

        if (isMemberRequest) {
            const memberName = segments[2];
            const parentPath = segments.slice(0, 2).join("/");
            const parentUri = uri.with({ path: `/${parentPath}` });

            const hasMemberLocally = (): boolean => {
                if (isVisibleEditor) {
                    return false;
                }
                const parentDir = this._lookupAsDirectory(parentUri, true) as PdsEntry;
                return !!(parentDir && parentDir.entries && parentDir.entries.has(memberName));
            };

            const pdsEntry = await this.executeWithReuse<DirEntry>(parentUri, {
                keyGenerator: (u) => "list" + this.getQueryKey(u) + "_" + u.toString().replace(/\/$/, ""),
                checkLocal: hasMemberLocally,
                execute: () => this.readDirectoryImplementation(parentUri, !hasMemberLocally()),
                action: "readDirectory",
            });

            if (pdsEntry && pdsEntry.entries) {
                const memberStat = pdsEntry.entries.get(memberName);
                if (memberStat) {
                    const queryParams = new URLSearchParams(uri.query);
                    if (queryParams.has("conflict")) {
                        return { ...memberStat, permissions: vscode.FilePermission.Readonly };
                    }
                    return ReadOnlyManagement.applyPermission(uri, memberStat);
                }
            }
            throw vscode.FileSystemError.FileNotFound(uri);
        }

        const stat = await this.executeWithReuse<vscode.FileStat>(uri, {
            keyGenerator: (u) => "list" + this.getQueryKey(u) + "_" + u.toString().split("/").slice(0, 3).join("/"),
            checkLocal: () => !isVisibleEditor && !!this.lookup(uri, true),
            execute: () => this.statImplementation(uri),
        });
        return ReadOnlyManagement.applyPermission(uri, stat);
    }

    private async fetchEntriesForProfile(uri: vscode.Uri, uriInfo: UriFsInfo, pattern: string): Promise<FilterEntry> {
        const profileEntry = this._lookupAsDirectory(uri, false) as FilterEntry;

        // Wait for any ongoing authentication process to complete
        AuthUtils.ensureAuthNotCancelled(uriInfo.profile);
        await AuthHandler.waitForAuthFlow(uriInfo.profile);

        const mvsApi = ZoweExplorerApiRegister.getMvsApi(uriInfo.profile);
        const datasetResponses: IZosFilesResponse[] = [];
        const dsPatterns = [
            ...new Set(
                pattern
                    .toUpperCase()
                    .split(",")
                    .map((p: string) => p.trim())
            ),
        ];
        try {
            await AuthUtils.retryRequest(uriInfo.profile, async () => {
                if (mvsApi.dataSetsMatchingPattern) {
                    datasetResponses.push(await mvsApi.dataSetsMatchingPattern(dsPatterns));
                } else {
                    for (const dsp of dsPatterns) {
                        datasetResponses.push(await mvsApi.dataSet(dsp));
                    }
                }
            });
        } catch (err) {
            this._handleError(err, {
                additionalContext: vscode.l10n.t("Failed to list datasets"),
                retry: {
                    fn: this.fetchEntriesForProfile.bind(this),
                    args: [uri, uriInfo, pattern],
                },
                apiType: ZoweExplorerApiType.Mvs,
                profileType: uriInfo.profile.type,
                templateArgs: { profileName: uriInfo.profileName },
            });
        }

        for (const resp of datasetResponses) {
            for (let ds of resp.apiResponse?.items ?? resp.apiResponse ?? []) {
                let tempEntry = profileEntry.entries.get(ds.dsname);
                if (tempEntry == null) {
                    let name = ds.dsname;
                    if (ds.vol === "*ALIAS") {
                        ds = await this.resolveAlias(ds, mvsApi);
                    }
                    if (ds.dsorg?.startsWith("PO")) {
                        // Entry is a PDS
                        tempEntry = new PdsEntry(ds.dsname);
                    } else if (ds.dsorg === "VS") {
                        // TODO: Add VSAM and ZFS support in Zowe Explorer
                        continue;
                    } else {
                        // PS or migrated
                        const extension = DatasetUtils.getExtension(ds.dsname);
                        name = extension ? (ds.dsname as string).concat(extension) : ds.dsname;
                        tempEntry = new DsEntry(name, false);
                    }
                    tempEntry.metadata = new DsEntryMetadata({
                        ...profileEntry.metadata,
                        path: path.posix.join(profileEntry.metadata.path, name),
                    });
                    profileEntry.entries.set(name, tempEntry);
                }
            }
        }

        return profileEntry;
    }

    private async fetchEntriesForDataset(entry: PdsEntry, uri: vscode.Uri, uriInfo: UriFsInfo): Promise<void> {
        let members: IZosFilesResponse;
        const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);
        // Wait for any ongoing authentication process to complete
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        await AuthUtils.retryRequest(uriInfo.profile, async () => {
            const mvsApi = ZoweExplorerApiRegister.getMvsApi(profile);
            members = await mvsApi.allMembers(path.posix.basename(uri.path), { attributes: true });
        });

        const pdsExtension = DatasetUtils.getExtension(entry.name);

        const memberItems = members?.apiResponse?.items;
        // Only diff against a cache that was already populated by an earlier listing, and only when this
        // listing returned a member array - otherwise an initial or incomplete response would report
        // every member as created or deleted. A non-empty cache is enough on its own, since the tree can
        // populate it without this method ever having listed the PDS itself
        const canDiffMembers =
            ((entry.entries.size > 0 && !this.lazySeededPdsEntries.has(entry)) || this.listedPdsEntries.has(entry)) && Array.isArray(memberItems);
        const staleMemberNames = new Set(entry.entries.keys());
        if (Array.isArray(memberItems)) {
            this.listedPdsEntries.add(entry);
        }

        for (const ds of memberItems || []) {
            const fullMemberName = `${ds.member as string}${pdsExtension ?? ""}`;
            staleMemberNames.delete(fullMemberName);

            let tempEntry = entry.entries.get(fullMemberName);
            const isNewMember = tempEntry == null;
            if (isNewMember) {
                tempEntry = new DsEntry(fullMemberName, true);
                tempEntry.metadata = new DsEntryMetadata({ ...entry.metadata, path: path.posix.join(entry.metadata.path, fullMemberName) });
            }

            if (ds.m4date) {
                const newTime = ds.mtime ? dayjs(`${ds.m4date} ${ds.mtime}:${ds.msec || "00"}`).valueOf() : dayjs(ds.m4date).valueOf();
                // An invalidated member (data === null) keeps the mtime bumped by notifyFileChanged until it is read again
                if (newTime && tempEntry.data !== null && tempEntry.mtime !== newTime) {
                    tempEntry.mtime = newTime;
                    tempEntry.wasAccessed = false;
                }
            } else if (ds.member) {
                // The member has no modification attributes available (e.g., created without ISPF
                // stats). Invalidate the cache to force a re-fetch on the next read request, but leave
                // `mtime` alone. Bumping `mtime` here triggers VS Code's built-in stale-write detection (see
                // `FileService.validateWriteFile`) to compare the stored model mtime against an
                // always-advancing stat mtime, falsely raising a "content of the file is newer"
                // conflict on save. Etag-based conflict detection still runs in `writeFile` via
                // the 412 response from the mainframe.
                tempEntry.wasAccessed = false;
            }

            entry.entries.set(fullMemberName, tempEntry);

            if (isNewMember && canDiffMembers) {
                this.fireSoon({
                    type: vscode.FileChangeType.Created,
                    uri: uri.with({ path: path.posix.join(uri.path, fullMemberName), query: "" }),
                });
            }
        }

        if (canDiffMembers) {
            for (const staleMemberName of staleMemberNames) {
                entry.entries.delete(staleMemberName);
                this.fireSoon({
                    type: vscode.FileChangeType.Deleted,
                    uri: uri.with({ path: path.posix.join(uri.path, staleMemberName), query: "" }),
                });
            }
        }
    }

    private async fetchDataset(uri: vscode.Uri, uriInfo: UriFsInfo, forceFetch?: boolean): Promise<PdsEntry | DsEntry> {
        let entry: PdsEntry | DsEntry;
        let entryStats: Partial<Types.DatasetStats>;
        let entryIsDir: boolean;
        let entryExists: boolean;
        let pdsMember: boolean;
        let uriPath: string[];
        let isMigrated = false;

        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        const apiRegister = ZoweExplorerApiRegister.getInstance();
        const commonApi = FsAbstractUtils.getApiOrThrowUnavailable(uriInfo.profile, () => apiRegister.getCommonApi(uriInfo.profile), {
            apiName: vscode.l10n.t("Common API"),
            registeredTypes: apiRegister.registeredApiTypes(),
        });
        const session = commonApi.getSession(uriInfo.profile);

        if (ProfilesUtils.hasNoCredentials(session.ISession, uriInfo.profile)) {
            await AuthUtils.promptForMissingCredentials(uriInfo.profile);
        }

        await AuthUtils.retryRequest(uriInfo.profile, async () => {
            try {
                entry = this.lookup(uri, false) as PdsEntry | DsEntry;
            } catch (err) {
                if (!(err instanceof vscode.FileSystemError) || err.code !== "FileNotFound") {
                    throw err;
                }
            }

            entryExists = entry != null;
            entryIsDir = entry != null ? entry.type === vscode.FileType.Directory : false;
            // /DATA.SET/MEMBER
            uriPath = uri.path
                .substring(uriInfo.slashAfterProfilePos + 1)
                .split("/")
                .filter(Boolean);
            pdsMember = uriPath.length === this.EXPECTED_MEMBER_LENGTH;

            if (!entryExists || forceFetch) {
                const mvsApi = ZoweExplorerApiRegister.getMvsApi(uriInfo.profile);
                if (pdsMember) {
                    const resp = await mvsApi.allMembers(uriPath[0]);
                    entryIsDir = false;
                    const memberName = path.parse(uriPath[1]).name;
                    if (
                        !resp.success ||
                        resp.apiResponse?.items?.length < 1 ||
                        !resp.apiResponse.items.find((respItem) => respItem.member === memberName)
                    ) {
                        throw vscode.FileSystemError.FileNotFound(uri);
                    }
                } else {
                    const requestedDsName = FsDatasetsUtils.trimExtension(uriPath[0]);
                    const resp = await mvsApi.dataSet(requestedDsName, {
                        attributes: true,
                        maxLength: 1,
                    });

                    const responseItems = resp.apiResponse?.items ?? [];
                    let matchedItem = responseItems.find((item) => item.dsname?.toUpperCase() === requestedDsName.toUpperCase());
                    if (resp.success && matchedItem) {
                        entryStats = DatasetUtils.getDataSetStats(matchedItem);

                        if (entryStats.vol === "*ALIAS") {
                            matchedItem = await this.resolveAlias(matchedItem, mvsApi);
                        }
                        entryIsDir = matchedItem.dsorg?.startsWith("PO");
                        isMigrated = matchedItem.migr?.toUpperCase() === "YES";
                    } else {
                        throw vscode.FileSystemError.FileNotFound(uri);
                    }
                }
            }
        });

        if (isMigrated && entryExists && entry?.type === vscode.FileType.Directory) {
            const parentDir = this.lookupParentDirectory(uri);
            const dsname = uriPath[Number(pdsMember)];
            parentDir.entries.delete(dsname);
            entryExists = false;
        }

        if (entryIsDir && !isMigrated) {
            if (!entryExists) {
                this.createDirectory(uri);
                entry = this._lookupAsDirectory(uri, false) as PdsEntry;
            }
            await this.fetchEntriesForDataset(entry as PdsEntry, uri, uriInfo);
        } else if (!entryExists) {
            this.createDirectory(uri.with({ path: path.posix.join(uri.path, "..") }));
            const parentDir = this.lookupParentDirectory(uri);
            const dsname = uriPath[Number(pdsMember)];
            const ds = new DsEntry(dsname, pdsMember);
            ds.metadata = new DsEntryMetadata({ path: path.posix.join(parentDir.metadata.path, dsname), profile: parentDir.metadata.profile });
            if (pdsMember && FsDatasetsUtils.isPdsEntry(parentDir) && parentDir.entries.size === 0 && !this.listedPdsEntries.has(parentDir)) {
                this.lazySeededPdsEntries.add(parentDir);
            }
            parentDir.entries.set(dsname, ds);
            entry = parentDir.entries.get(dsname) as DsEntry;
        }

        if (entry != null && entryStats) {
            entry.stats = { ...entry.stats, ...entryStats };
        }
        return entry;
    }

    private async resolveAlias(item: IZosmfListResponse, mvsApi: MainframeInteraction.IMvs): Promise<IZosmfListResponse> {
        if (!mvsApi?.resolveAlias) {
            ZoweLogger.warn(`[DatasetFSProvider] MVS API does not implement resolveAlias. Alias '${item.dsname}' will not be resolved.`);
            return item;
        }
        try {
            const resolvedAlias = await mvsApi.resolveAlias(item.dsname.toUpperCase());
            const aliasTargetDsn = resolvedAlias.apiResponse.targetDsn;
            const originalStatsResponse = await mvsApi.dataSet(aliasTargetDsn, {
                attributes: true,
                maxLength: 1,
            });
            if (originalStatsResponse.apiResponse?.items?.length > 0) {
                const originalStats = originalStatsResponse.apiResponse.items[0];
                item.dsorg = originalStats.dsorg;
                item.migr = originalStats.migr;
            }
            return item;
        } catch (e) {
            ZoweLogger.error(`Failed to resolve alias: ${item.dsname} with error: ${e.message}`);
            return item;
        }
    }

    public async remoteLookupForResource(uri: vscode.Uri): Promise<DirEntry | DsEntry> {
        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        const profileUri = vscode.Uri.from({ scheme: ZoweScheme.DS, path: uriInfo.profileName });
        // Ensure that an entry exists for the given profile
        if (!this.exists(profileUri)) {
            this.createDirectory(profileUri);
        }

        const urlQuery = new URLSearchParams(uri.query);
        if (uriInfo.isRoot) {
            // profile entry; check if "pattern" filter is in query.
            if (!urlQuery.has("pattern")) {
                return this._lookupAsDirectory(profileUri, false);
            }

            return this.fetchEntriesForProfile(uri, uriInfo, urlQuery.get("pattern"));
        } else {
            // data set or one of its members
            return this.fetchDataset(uri, uriInfo, urlQuery.get("fetch") === "true");
        }
    }

    //TODO: forceRemote is required to differentiate between stat calls on PDS members and readDirectory calls on a PDS.
    //TODO: if they are not differentiated, PDS member calls will also always fetch.
    //TODO: this will be removed when readDirectory caching is implemented
    public async readDirectoryImplementation(uri: vscode.Uri, forceRemote: boolean = false): Promise<DirEntry> {
        let dsEntry: DirEntry | DsEntry = null;

        const queryParams = new URLSearchParams(uri.query);
        const isExplicitFetch = queryParams.get("fetch") === "true";

        // Fetch if the URI explicitly asks for it, OR if the caller forces it
        const shouldFetch = forceRemote || isExplicitFetch;

        try {
            dsEntry = shouldFetch ? await this.remoteLookupForResource(uri) : this._lookupAsDirectory(uri, false);
        } catch (err) {
            // Only a local cache miss falls back to the network. Any other failure - an unavailable
            // profile or a cancelled authentication prompt - has to surface to the caller, otherwise
            // VS Code reports a data set that exists on the remote system as a missing file.
            if (shouldFetch || !(err instanceof vscode.FileSystemError) || err.code !== "FileNotFound") {
                throw err;
            }
            dsEntry = await this.remoteLookupForResource(uri);
        }

        this.validatePath(uri);

        if (dsEntry == null || FsDatasetsUtils.isDsEntry(dsEntry)) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }

        return dsEntry;
    }

    /**
     * Reads a directory located at the given URI.
     * @param uri A valid URI within the provider
     * @returns An array of tuples containing each entry name and type
     */
    public async readDirectory(uri: vscode.Uri): Promise<[string, vscode.FileType][]> {
        const dirEntry = await this.executeWithReuse<DirEntry>(uri, {
            keyGenerator: (u) => "list" + this.getQueryKey(u) + "_" + u.toString().replace(/\/$/, ""),
            checkLocal: () => false,
            execute: () => this.readDirectoryImplementation(uri, true),
            action: "readDirectory",
        });

        return Array.from(dirEntry.entries.entries()).map(
            (value: [string, DirEntry | FileEntry]) => [value[0], value[1].type] as [string, vscode.FileType]
        );
    }

    /**
     * Creates a local directory entry in the provider at the given URI.
     * @param uri The URI that represents a new directory path
     */
    public createDirectory(uri: vscode.Uri): void {
        const basename = path.posix.basename(uri.path);
        const parent = this.lookupParentDirectory(uri, false);
        if (FsDatasetsUtils.isPdsEntry(parent)) {
            throw vscode.FileSystemError.Unavailable(vscode.l10n.t("Folders cannot be created inside a Partitioned Data Set."));
        }
        if (parent.entries.has(basename)) {
            return;
        }
        const profInfo =
            parent !== this.root
                ? new DsEntryMetadata({
                      profile: parent.metadata.profile,
                      // we can strip profile name from path because its not involved in API calls
                      path: path.posix.join(parent.metadata.path, basename),
                  })
                : this._getInfoFromUri(uri);

        if (FsAbstractUtils.isFilterEntry(parent)) {
            const entry = new PdsEntry(basename);
            entry.metadata = profInfo;
            parent.entries.set(entry.name, entry);
        } else {
            const entry = new FilterEntry(basename);
            entry.metadata = profInfo;
            parent.entries.set(entry.name, entry);
        }

        parent.mtime = Date.now();
        parent.size += 1;
    }

    /**
     * Fetches a data set from the remote system at the given URI.
     * @param uri The URI pointing to a valid file to fetch from the remote system
     * @param editor (optional) An editor instance to reload if the URI is already open
     */
    public async fetchDatasetAtUri(
        uri: vscode.Uri,
        options?: { editor?: vscode.TextEditor | null; isConflict?: boolean }
    ): Promise<FileEntry | null> {
        ZoweLogger.trace(`[DatasetFSProvider] fetchDatasetAtUri called with ${uri.toString()}`);
        let dsEntry = this._lookupAsFile(uri, { silent: true }) as DsEntry | undefined;
        const metadata = dsEntry?.metadata ?? this._getInfoFromUri(uri);
        const profile = Profiles.getInstance().loadNamedProfile(metadata.profile.name);
        const profileEncoding = dsEntry?.encoding ? null : profile.profile?.encoding; // use profile encoding rather than metadata encoding

        try {
            // Wait for any ongoing authentication process to complete
            AuthUtils.ensureAuthNotCancelled(profile);
            await AuthHandler.waitForAuthFlow(profile);

            let resp;
            // Look the entry up each time, since it can be created while the download is running
            const currentInvalidationCount = (): number | undefined =>
                (this._lookupAsFile(uri, { silent: true }) as DsEntry | undefined)?.invalidationCount;

            await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
            await AuthUtils.retryRequest(metadata.profile, async () => {
                let bufBuilder: BufferBuilder;
                let invalidationCountBefore: number | undefined;
                let attempts = 0;
                // Download again (up to the attempt limit) if the entry was invalidated mid-request, so stale bytes never reach the cache.
                // Conflict contents are not cached in `data`, so an invalidation does not make them stale.
                do {
                    attempts++;
                    invalidationCountBefore = currentInvalidationCount();
                    bufBuilder = new BufferBuilder();
                    const isRecordEncoding = dsEntry?.encoding?.kind === "other" && dsEntry?.encoding.codepage?.toLowerCase() === "record";
                    resp = await ZoweExplorerApiRegister.getMvsApi(profile).getContents(metadata.dsName, {
                        binary: dsEntry?.encoding?.kind === "binary",
                        record: isRecordEncoding,
                        encoding: dsEntry?.encoding?.kind === "other" && !isRecordEncoding ? dsEntry?.encoding.codepage : profileEncoding,
                        responseTimeout: profile.profile?.responseTimeout,
                        returnEtag: true,
                        stream: bufBuilder,
                    });
                } while (!options?.isConflict && currentInvalidationCount() !== invalidationCountBefore && attempts < MAX_DOWNLOAD_ATTEMPTS);

                const data: Uint8Array = bufBuilder.read() ?? new Uint8Array();
                //if an entry does not exist for the dataset, create it
                if (!dsEntry) {
                    const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
                    const uriPath = uri.path
                        .substring(uriInfo.slashAfterProfilePos + 1)
                        .split("/")
                        .filter(Boolean);
                    const pdsMember = uriPath.length === this.EXPECTED_MEMBER_LENGTH;
                    this.createDirectory(uri.with({ path: path.posix.join(uri.path, "..") }));
                    const parentDir = this.lookupParentDirectory(uri);
                    const dsname = uriPath[Number(pdsMember)];
                    const ds = new DsEntry(dsname, pdsMember);
                    ds.metadata = new DsEntryMetadata({
                        path: path.posix.join(parentDir.metadata.path, dsname),
                        profile: parentDir.metadata.profile,
                    });
                    if (pdsMember && FsDatasetsUtils.isPdsEntry(parentDir) && parentDir.entries.size === 0 && !this.listedPdsEntries.has(parentDir)) {
                        this.lazySeededPdsEntries.add(parentDir);
                    }
                    parentDir.entries.set(dsname, ds);
                    dsEntry = parentDir.entries.get(dsname) as DsEntry;
                }

                if (options?.isConflict) {
                    dsEntry.conflictData = {
                        contents: data,
                        etag: resp.apiResponse.etag,
                        size: data.byteLength,
                    };
                } else {
                    dsEntry.data = data;
                    if (dsEntry.etag !== resp.apiResponse.etag) {
                        if (dsEntry.etag) {
                            this.fireSoon({ type: vscode.FileChangeType.Changed, uri: uri.with({ query: "" }) });
                        }
                    }
                    dsEntry.etag = resp.apiResponse.etag;
                    dsEntry.size = dsEntry.data.byteLength;
                }
            });
            ZoweLogger.trace(`[DatasetFSProvider] fetchDatasetAtUri fired a change event for ${uri.toString()}`);

            if (options?.editor) {
                await this._updateResourceInEditor(uri);
            }
            return dsEntry;
        } catch (error) {
            if (
                error instanceof AuthCancelledError ||
                (error instanceof vscode.FileSystemError && error.code === "Unavailable") ||
                AuthUtils.isAuthError(error)
            ) {
                throw error;
            }
            ZoweLogger.error(`[DatasetFSProvider] fetchDatasetAtUri failed for ${uri.toString()}: ${errorMessage(error)}`);
            return null;
        }
    }

    public async readFileImplementation(uri: vscode.Uri): Promise<Uint8Array> {
        let ds: DsEntry | DirEntry;
        const urlQuery = new URLSearchParams(uri.query);
        const isConflict = urlQuery.has("conflict");

        this.validatePath(uri);

        // Check if the profile for URI is not zosmf, if it is not, create a deferred promise for the profile.
        // If the extenderProfileReady map does not contain the profile, create a deferred promise for the profile.
        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());

        const apiRegister = ZoweExplorerApiRegister.getInstance();
        const commonApi = FsAbstractUtils.getApiOrThrowUnavailable(uriInfo.profile, () => apiRegister.getCommonApi(uriInfo.profile), {
            apiName: vscode.l10n.t("Common API"),
            registeredTypes: apiRegister.registeredApiTypes(),
        });
        const session = commonApi.getSession(uriInfo.profile);
        if (ProfilesUtils.hasNoCredentials(session.ISession, uriInfo.profile)) {
            await AuthUtils.promptForMissingCredentials(uriInfo.profile);
        }

        try {
            ds = this._lookupAsFile(uri) as DsEntry;
        } catch (err) {
            if (!(err instanceof vscode.FileSystemError) || err.code !== "FileNotFound") {
                const metadata = this._getInfoFromUri(uri);
                this._handleError(err, {
                    additionalContext: vscode.l10n.t({
                        message: "Failed to read {0}",
                        args: [uri.path],
                        comment: ["File path"],
                    }),
                    apiType: ZoweExplorerApiType.Mvs,
                    profileType: metadata.profile?.type,
                    retry: {
                        fn: this.readFile.bind(this),
                        args: [uri],
                    },
                    templateArgs: { profileName: metadata.profile?.name ?? "" },
                });
                throw err;
            }
        }

        if (ds && ds.metadata?.profile == null) {
            throw vscode.FileSystemError.FileNotFound(vscode.l10n.t("A profile does not exist for this file."));
        }

        // we need to fetch the contents from the mainframe if the file hasn't been accessed yet
        if (!ds || (!ds.wasAccessed && !urlQuery.has("inDiff")) || isConflict) {
            //try and fetch its contents from remote
            ds = (await this.fetchDatasetAtUri(uri, { isConflict })) as DsEntry;
            if (!isConflict && ds) {
                ds.wasAccessed = true;
            }
        }

        if (FsAbstractUtils.isDirectoryEntry(ds)) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }

        // not found on remote, throw error
        if (ds == null) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }

        return isConflict ? ds.conflictData.contents : ds.data;
    }

    /**
     * Reads a data set at the given URI and fetches it from the remote system (if not yet accessed).
     * @param uri The URI pointing to a valid data set on the remote system
     * @returns The data set's contents as an array of bytes
     */
    public async readFile(uri: vscode.Uri): Promise<Uint8Array> {
        return this.executeWithReuse<Uint8Array>(uri, {
            keyGenerator: (u) => "readFile" + this.getQueryKey(u) + "_" + u.toString().replace(/\/$/, ""),
            checkLocal: () => {
                const entry = this._lookupAsFile(uri, { silent: true }) as DsEntry;
                return entry?.wasAccessed ?? false;
            },
            execute: () => this.readFileImplementation(uri),
            action: "readFile",
        });
    }

    public makeEmptyDsWithEncoding(uri: vscode.Uri, encoding: ZosEncoding, isMember?: boolean): void {
        const parentDir = this.lookupParentDirectory(uri);
        const fileName = path.posix.basename(uri.path);
        const entry = new DsEntry(fileName, isMember);
        entry.encoding = encoding;
        entry.metadata = new DsEntryMetadata({
            ...parentDir.metadata,
            path: path.posix.join(parentDir.metadata.path, fileName),
        });
        entry.data = new Uint8Array();
        parentDir.entries.set(fileName, entry);
    }

    private async uploadEntry(
        entry: DsEntry,
        content: Uint8Array,
        uri: vscode.Uri,
        forceUpload?: boolean,
        encoding?: string
    ): Promise<IZosFilesResponse> {
        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());

        const uriPath = uri.path
            .substring(uriInfo.slashAfterProfilePos + 1)
            .split("/")
            .filter(Boolean);
        const isPdsMember = uriPath.length === this.EXPECTED_MEMBER_LENGTH;
        const targetPath = isPdsMember ? path.posix.dirname(uri.path) : uri.path;

        let dsStats: Types.DatasetStats = isPdsMember ? (this.lookupParentDirectory(uri) as PdsEntry).stats : entry.stats;
        if (dsStats == null) {
            const tempEntry = await this.fetchDataset(uri.with({ path: targetPath }), uriInfo, true);
            dsStats = tempEntry.stats;
            if (isPdsMember) {
                entry.stats = tempEntry.stats;
            } else {
                entry = tempEntry as DsEntry;
            }
        }
        if (dsStats?.lrecl || dsStats?.blksz) {
            const longLines = {};
            try {
                const document = await vscode.workspace.openTextDocument(uri);
                for (let i = 0; i < document.lineCount; i++) {
                    let limit = Number(dsStats.lrecl) || Number(dsStats.blksz);
                    if (dsStats.recfm?.toUpperCase().startsWith("V")) {
                        limit -= 4;
                    }
                    if (document.lineAt(i).text.length > limit) {
                        longLines[i + 1] = document.lineAt(i).text;
                    }
                }
            } catch (err) {
                // do nothing since we may be trying to create an entry in the FS that doesn't exist yet
            }
            if (Object.keys(longLines).length > 0) {
                // internal error code to indicate unsafe upload
                throw new imperative.ImperativeError({
                    msg: "Zowe Explorer: Unsafe upload",
                    causeErrors: longLines,
                });
            }
        }
        const statusMsg = Gui.setStatusBarMessage(`$(sync~spin) ${vscode.l10n.t("Saving data set...")}`);
        let resp: IZosFilesResponse;
        const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);

        AuthUtils.ensureAuthNotCancelled(profile);

        await AuthHandler.waitForUnlock(entry.metadata.profile);

        try {
            const mvsApi = ZoweExplorerApiRegister.getMvsApi(entry.metadata.profile);
            const theProfile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);
            const profileEncoding = entry.encoding ? null : theProfile.profile?.encoding;

            const binary = encoding === "binary" || entry.encoding?.kind === "binary";

            await AuthUtils.retryRequest(entry.metadata.profile, async () => {
                resp = await mvsApi.uploadFromBuffer(Buffer.from(content), entry.metadata.dsName, {
                    binary,
                    encoding: encoding ?? (entry.encoding?.kind === "other" ? entry.encoding.codepage : profileEncoding),
                    etag: forceUpload ? undefined : entry.etag,
                    returnEtag: true,
                });
            });
        } catch (err) {
            statusMsg.dispose();
            throw err;
        }
        statusMsg.dispose();
        return resp;
    }

    /**
     * Attempts to write a data set at the given URI.
     * @param uri The URI pointing to a data set entry that should be written
     * @param content The content to write to the data set, as an array of bytes
     * @param options Options for writing the data set
     * - `create` - Creates the data set if it does not exist
     * - `overwrite` - Overwrites the content if the data set exists
     */
    public async writeFile(uri: vscode.Uri, content: Uint8Array, options: { readonly create: boolean; readonly overwrite: boolean }): Promise<void> {
        FsAbstractUtils.throwIfReadOnly(uri);
        const basename = path.posix.basename(uri.path);
        // TODO: Improve behavior of creating PDS members with lowercase names, to avoid data loss, just reject from the virtual workspace context if uri path contains lowercase.
        if (options.create && /[a-z]/.test(path.posix.basename(basename, path.posix.extname(basename)))) {
            throw vscode.FileSystemError.Unavailable(vscode.l10n.t("Unable to create data set or member with lowercase letters."));
        }

        const parent = this.lookupParentDirectory(uri);
        let entry: FileEntry = parent.entries.get(basename);

        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());

        if (FsAbstractUtils.isDirectoryEntry(entry)) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }
        if (!entry && !options.create) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }
        if (entry && options.create && !options.overwrite) {
            throw vscode.FileSystemError.FileExists(uri);
        }

        // Track whether this entry is new (not previously in the local member list).
        // This determines whether to fire a Created or Changed notification.
        const isNew = !entry;
        // Creating a member or data set adds an entry to its PDS or profile, so that must not be read-only either
        ReadOnlyManagement.throwIfReadOnly(uri, { checkParent: isNew });

        if (isNew) {
            const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
            const uriPath = uri.path
                .substring(uriInfo.slashAfterProfilePos + 1)
                .split("/")
                .filter(Boolean);
            const isPdsMember = uriPath.length === this.EXPECTED_MEMBER_LENGTH;

            if (!options.overwrite) {
                await AuthUtils.retryRequest(parent.metadata.profile, async () => {
                    const mvsApi = ZoweExplorerApiRegister.getMvsApi(parent.metadata.profile);
                    const remoteRes = isPdsMember
                        ? await mvsApi.allMembers(uriPath[0])
                        : await mvsApi.dataSet(FsDatasetsUtils.trimExtension(uriPath[0]));
                    const remoteExists = isPdsMember
                        ? remoteRes?.success &&
                          remoteRes.apiResponse?.items?.some((m) => m.member === FsDatasetsUtils.trimExtension(uriPath[1]).toUpperCase())
                        : remoteRes?.success &&
                          remoteRes.apiResponse?.items?.some(
                              (item) => item.dsname?.toUpperCase() === FsDatasetsUtils.trimExtension(uriPath[0]).toUpperCase()
                          );
                    if (remoteExists) {
                        throw vscode.FileSystemError.FileExists(uri);
                    }
                });
            }

            const ds = new DsEntry(basename, isPdsMember);
            ds.metadata = new DsEntryMetadata({
                path: path.posix.join(parent.metadata.path, basename),
                profile: parent.metadata.profile,
            });
            ds.data = new Uint8Array();
            parent.entries.set(basename, ds);
            entry = ds;
        }

        const urlQuery = new URLSearchParams(uri.query);
        const forceUpload = urlQuery.has("forceUpload");
        const encodingParam = urlQuery.get("encoding") || undefined;
        const skipUpload = urlQuery.has("skipUpload");

        try {
            if (urlQuery.has("inDiff")) {
                // Allow users to edit files in diff view.
                // If in diff view, we don't want to make any API calls, just keep track of latest
                // changes to data.
                entry.data = content;
                entry.mtime = Date.now();
                entry.size = content.byteLength;
                entry.inDiffView = true;
                return;
            }

            if (!skipUpload) {
                // Always upload for new entries, even with empty content
                const resp = await this.uploadEntry(entry as DsEntry, content, uri, forceUpload, encodingParam);
                entry = parent.entries.get(basename) as FileEntry;
                entry.etag = resp.apiResponse.etag;
            }
            entry.data = content;
            entry.mtime = Date.now();
            entry.size = content.byteLength;

            this.fireSoon({ type: isNew ? vscode.FileChangeType.Created : vscode.FileChangeType.Changed, uri: uri.with({ query: "" }) });
        } catch (err) {
            if (err.message.includes("Rest API failure with HTTP(S) status 412")) {
                entry.data = content;
                // Prompt the user with the conflict dialog
                const selection = await this._handleConflict(uri, entry);
                if (selection !== ConflictViewSelection.Overwrite) {
                    throw vscode.FileSystemError.Unavailable(vscode.l10n.t("Conflict: Remote contents have changed."));
                }
                return;
            }
            if (err instanceof imperative.ImperativeError && err.message.includes("Zowe Explorer: Unsafe upload")) {
                const groupedLines: { start: number; end: number; text: string }[] = [];

                const sortedEntries = Object.entries(err.causeErrors).sort((a, b) => Number(a[0]) - Number(b[0]));

                for (const [lineStr, text] of sortedEntries) {
                    const line = Number(lineStr);
                    const lastGroup = groupedLines[groupedLines.length - 1];

                    if (lastGroup && line === lastGroup.end + 1) {
                        lastGroup.end = line;
                        lastGroup.text += `\n${text as string}`;
                    } else {
                        groupedLines.push({ start: line, end: line, text: text as string });
                    }
                }
                const rangeStrings = groupedLines.map((g) => (g.start === g.end ? `${g.start}` : `${g.start}-${g.end}`));
                const maxRanges = 5;
                const linesToReview = rangeStrings.length > maxRanges ? rangeStrings.slice(0, maxRanges).join(", ") + "..." : rangeStrings.join(", ");
                const lreclMsg = vscode.l10n.t("Line(s) in this file exceed the logical record length of this data set.");
                const shortMsg = vscode.l10n.t("Please review the following lines:");
                const troubleshootMsg = vscode.l10n.t('Click "Troubleshoot", then "Full error summary" for more detailed information.');
                const newErr = new Error(`${lreclMsg} ${shortMsg} ${linesToReview}. ${troubleshootMsg}`);
                newErr.stack = shortMsg + "\n";
                for (const group of groupedLines) {
                    const lineLabel = group.start === group.end ? `Line: ${group.start}` : `Lines: ${group.start}-${group.end}`;

                    newErr.stack += `\n${lineLabel}\n${group.text}\n`;
                }

                // Rollback optimistic entry creation on error
                if (isNew && parent.entries.has(basename)) {
                    parent.entries.delete(basename);
                }
                this._handleError(newErr);
                throw newErr;
            }
            // Rollback optimistic entry creation on error
            if (isNew && parent.entries.has(basename)) {
                parent.entries.delete(basename);
            }
            this._handleError(err, {
                additionalContext: vscode.l10n.t({
                    message: "Failed to save {0}",
                    args: [(entry.metadata as DsEntryMetadata).dsName],
                    comment: ["Data set name"],
                }),
                apiType: ZoweExplorerApiType.Mvs,
                profileType: entry.metadata.profile?.type,
                retry: {
                    fn: this.writeFile.bind(this),
                    args: [uri, content, options],
                },
                templateArgs: { profileName: entry.metadata.profile?.name ?? "" },
            });
            throw err;
        }
    }

    /**
     * Returns metadata about the data set entry from the context of z/OS.
     * @param uri A URI with a path in the format `zowe-*:/{lpar_name}/{full_path}?`
     * @returns Metadata for the URI that contains the profile instance and path
     */
    private _getInfoFromUri(uri: vscode.Uri): DsEntryMetadata {
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        return new DsEntryMetadata({
            profile: uriInfo.profile,
            path: uriInfo.isRoot ? "/" : uri.path.substring(uriInfo.slashAfterProfilePos),
        });
    }

    public async delete(uri: vscode.Uri, _options: { readonly recursive: boolean }): Promise<void> {
        ReadOnlyManagement.throwIfReadOnly(uri);
        const entry = this.lookup(uri, false) as DsEntry | PdsEntry;
        const parent = this.lookupParentDirectory(uri);
        let fullName: string = "";
        if (FsDatasetsUtils.isPdsEntry(parent)) {
            // PDS member
            fullName = (entry as DsEntry).metadata.dsName;
        } else if (FsDatasetsUtils.isPdsEntry(entry)) {
            fullName = entry.name;
        } else {
            fullName = entry.metadata.dsName;
        }

        try {
            const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);
            AuthUtils.ensureAuthNotCancelled(profile);
            await AuthHandler.waitForUnlock(entry.metadata.profile);
            await ZoweExplorerApiRegister.getMvsApi(entry.metadata.profile).deleteDataSet(fullName, {
                volume: entry.stats?.["vol"],
                responseTimeout: entry.metadata.profile.profile?.responseTimeout,
            });
        } catch (err) {
            this._handleError(err, {
                additionalContext: vscode.l10n.t({
                    message: "Failed to delete {0}",
                    args: [entry.metadata.path],
                    comment: ["File path"],
                }),
                apiType: ZoweExplorerApiType.Mvs,
                profileType: entry.metadata.profile?.type,
                retry: {
                    fn: this.delete.bind(this),
                    args: [uri, _options],
                },
                templateArgs: { profileName: entry.metadata.profile?.name ?? "" },
            });
            throw err;
        }

        parent.entries.delete(entry.name);
        parent.size -= 1;
        ReadOnlyManagement.removeOverrides(uri);

        this.fireSoon({ type: vscode.FileChangeType.Deleted, uri });
    }

    public async rename(oldUri: vscode.Uri, newUri: vscode.Uri, options: { readonly overwrite: boolean }): Promise<void> {
        ReadOnlyManagement.throwIfCannotRename(oldUri, newUri);
        const newUriEntry = this.lookup(newUri, true);
        if (!options.overwrite && newUriEntry) {
            throw vscode.FileSystemError.FileExists(`Rename failed: ${path.posix.basename(newUri.path)} already exists`);
        }

        const entry = this.lookup(oldUri, false) as PdsEntry | DsEntry;
        const parentDir = this.lookupParentDirectory(oldUri);

        const oldName = entry.name;
        const newName = path.posix.basename(newUri.path);

        try {
            const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);
            AuthUtils.ensureAuthNotCancelled(profile);
            await AuthHandler.waitForUnlock(entry.metadata.profile);
            if (FsDatasetsUtils.isPdsEntry(entry) || !entry.isMember) {
                await ZoweExplorerApiRegister.getMvsApi(entry.metadata.profile).renameDataSet(
                    FsDatasetsUtils.trimExtension(oldName),
                    FsDatasetsUtils.trimExtension(newName)
                );
            } else {
                const pdsName = path.basename(path.posix.join(entry.metadata.path, ".."));
                await ZoweExplorerApiRegister.getMvsApi(entry.metadata.profile).renameDataSetMember(
                    pdsName,
                    path.parse(oldName).name,
                    path.parse(newName).name
                );
            }
        } catch (err) {
            this._handleError(err, {
                additionalContext: vscode.l10n.t({
                    message: "Failed to rename {0}",
                    args: [oldName],
                    comment: ["Data set name"],
                }),
                apiType: ZoweExplorerApiType.Mvs,
                profileType: entry.metadata.profile?.type,
                retry: {
                    fn: this.rename.bind(this),
                    args: [oldUri, newUri, options],
                },
                templateArgs: { profileName: entry.metadata.profile?.name ?? "" },
            });
            throw err;
        }

        parentDir.entries.delete(entry.name);
        entry.name = newName;
        ReadOnlyManagement.moveOverrides(oldUri, newUri);

        // Build the new path using the previous path and new file/folder name.
        const newPath = path.posix.join(entry.metadata.path, "..", newName);

        entry.metadata.path = newPath;
        parentDir.entries.set(newName, entry);

        if (FsDatasetsUtils.isPdsEntry(entry)) {
            for (const [_, member] of entry.entries) {
                member.metadata.path = path.posix.join(
                    entry.metadata.path,
                    member.metadata.path.substring(member.metadata.path.lastIndexOf("/") + 1)
                );
            }
        }

        this.fireSoon({ type: vscode.FileChangeType.Deleted, uri: oldUri }, { type: vscode.FileChangeType.Created, uri: newUri });
    }

    private validatePath(uri: vscode.Uri): void {
        const cleanedPath = uri.path.replace(/\/$/, "");
        const pathComponents = cleanedPath.split("/");
        // When the URI includes an additional VS Code-specific segment, the member/data-set
        // name is the second-to-last path component instead of the last one.
        const INVALID_URI_EXPECTED_LENGTH = 5;

        const segmentIndex = pathComponents.length === INVALID_URI_EXPECTED_LENGTH ? pathComponents.length - 2 : pathComponents.length - 1;
        const segmentToCheck = pathComponents[segmentIndex] ?? "";
        if (!segmentToCheck) {
            return;
        }
        if (segmentToCheck.startsWith(".")) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }
    }

    /**
     * Creates a new dataset entry in the provider at the given URI.
     * @param uri The URI that represents the new dataset path
     * @param dsType The type of dataset to create (PDS, PS, or PDS member)
     * @returns The newly created dataset entry (either PdsEntry or DsEntry)
     */
    public createEntry(uri: vscode.Uri, dsType: DsType): PdsEntry | DsEntry {
        const basename = path.posix.basename(uri.path);
        const parent = this.lookupParentDirectory(uri);
        let entry: PdsEntry | DsEntry;
        if (dsType !== DsType.Pds) {
            entry = new DsEntry(basename, dsType === DsType.PdsMember);
            entry.data = new Uint8Array();
        } else {
            entry = new PdsEntry(basename);
        }
        const profInfo = parent.metadata
            ? new DsEntryMetadata({
                  profile: parent.metadata.profile,
                  path: path.posix.join(parent.metadata.path, basename),
              })
            : this._getInfoFromUri(uri);
        entry.metadata = profInfo;
        parent.entries.set(basename, entry);
        return entry;
    }
}
