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
    handleError,
    BufferBuilder,
    FsAbstractUtils,
    imperative,
    Gui,
    EntryMetadata,
    UssDirectory,
    UssFile,
    ZosEncoding,
    ZoweScheme,
    UriFsInfo,
    ZoweExplorerApiType,
    AuthHandler,
    IFileSystemEntry,
    ConflictViewSelection,
    MainframeInteraction,
} from "@zowe/zowe-explorer-api";
import { IZosFilesResponse } from "@zowe/zos-files-for-zowe-sdk";
import { USSFileStructure } from "./USSFileStructure";
import { USSUtils } from "./USSUtils";
import { Profiles } from "../../configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { ReadOnlyManagement } from "../../management/ReadOnlyManagement";
import { AuthUtils } from "../../utils/AuthUtils";
import { ProfilesUtils } from "../../utils/ProfilesUtils";
import dayjs = require("dayjs");

export class UssFSProvider extends BaseProvider implements vscode.FileSystemProvider {
    // Event objects for provider

    private readonly PROFILE_URI_SEGMENTS = 1; // /PROFILE
    /**
     * Directories whose contents this provider has listed at least once, which is what makes their cached
     * entries usable as a baseline for diffing a later listing. Tracked alongside `entries.size` so that a
     * directory that was empty when it was listed still reports the entries that appear in it later.
     */
    private readonly listedDirectories = new WeakSet<UssDirectory>();
    /**
     * Whether each symlink that was resolved while listing a directory points to a directory.
     * Keyed by profile name and link path, along with the link's mtime when it was resolved
     * (i.e. caching to reduce number of requests to resolve shared symlinks)
     */
    private readonly symlinkTargetCache = new Map<string, { mtime: unknown; isDirectory: boolean }>();

    private static _instance: UssFSProvider;
    private constructor() {
        super();
        ZoweExplorerApiRegister.addFileSystemEvent(ZoweScheme.USS, this.onDidChangeFile);
        ZoweExplorerApiRegister.getInstance().onProfileUpdated((profile) => this.updateProfile(profile));
        ZoweExplorerApiRegister.getInstance().registerFSProvider(ZoweScheme.USS, this);
        this.root = new UssDirectory();
    }

    /**
     * @returns the USS FileSystemProvider singleton instance
     */
    public static get instance(): UssFSProvider {
        if (!UssFSProvider._instance) {
            UssFSProvider._instance = new UssFSProvider();
        }

        return UssFSProvider._instance;
    }

    /**
     * Fires the given file change events, adding a `Changed` event for the parent directory whenever
     * one of its entries is created or deleted. VS Code does not derive parent events from child ones,
     * so a watcher on a directory would otherwise see nothing when its contents change.
     *
     * @param events The file change events to fire
     */
    public fireSoon(...events: vscode.FileChangeEvent[]): void {
        // Consolidate existing events
        const queuedParents = new Set(
            [...this._bufferedEvents, ...events].filter((event) => event.type === vscode.FileChangeType.Changed).map((event) => event.uri.path)
        );
        const parentEvents: vscode.FileChangeEvent[] = [];

        for (const event of events) {
            if (event.type === vscode.FileChangeType.Changed || !this.hasParentDirectory(event.uri)) {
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
     * @returns Whether the URI has a parent directory in the file system, i.e. it is not a profile root
     */
    private hasParentDirectory(uri: vscode.Uri): boolean {
        return uri.path.split("/").filter(Boolean).length > this.PROFILE_URI_SEGMENTS;
    }

    protected async lookupWithCache(uri: vscode.Uri): Promise<UssDirectory | UssFile | IFileSystemEntry> {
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
     */
    private async statImplementation(uri: vscode.Uri, isVisibleEditor: boolean = false): Promise<vscode.FileStat> {
        ZoweLogger.trace(`[UssFSProvider] statImplementation called with ${uri.toString()}`);

        let isFetching = false;

        if (uri.query) {
            const queryParams = new URLSearchParams(uri.query);
            if (queryParams.has("conflict")) {
                return { ...this.lookup(uri, false), permissions: vscode.FilePermission.Readonly };
            } else if (queryParams.has("inDiff")) {
                return this.lookup(uri, false);
            }
            isFetching = queryParams.has("fetch") && queryParams.get("fetch") === "true";
        }

        const shouldFetch = isFetching || isVisibleEditor;

        const entry = isFetching ? await this.remoteLookupForResource(uri) : await this.lookupWithCache(uri);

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

        // Do not perform remote lookup for profile or directory URIs; the code below is for change detection on USS files only
        if (uriInfo.isRoot || FsAbstractUtils.isDirectoryEntry(entry) || !shouldFetch) {
            return entry;
        }

        ZoweLogger.trace(`[UssFSProvider] stat is locating resource ${uri.toString()}`);

        try {
            // Wait for any ongoing authentication process to complete
            const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);
            AuthUtils.ensureAuthNotCancelled(profile);
            await AuthHandler.waitForAuthFlow(profile);

            const fileResp = await this.listFiles(entry.metadata.profile, uri, true);

            if (fileResp.success) {
                // Regardless of the resource type, it will be the first item in a successful response.
                // When listing a folder, the folder's stats will be represented as the "." entry.
                const apiMtime = (fileResp.apiResponse?.items ?? [])?.[0]?.mtime;

                if (apiMtime == null) {
                    // No modification time was returned by the API. Invalidate the cache to force a
                    // re-fetch on the next read, but leave `entry.mtime` untouched. Bumping `mtime`
                    // here triggers VS Code's built-in stale-write detection (see
                    // `FileService.validateWriteFile`) to compare the stored model mtime against an
                    // always-advancing stat mtime, falsely raising a "content of the file is newer"
                    // conflict on save. Etag-based conflict detection still runs in `writeFile` via
                    // the 412 response from the mainframe.
                    entry.wasAccessed = false;
                } else {
                    const newTime = dayjs(apiMtime).valueOf();
                    if (entry.mtime != newTime) {
                        entry.mtime = newTime;
                        // if the modification time has changed, invalidate the previous contents to signal to `readFile` that data needs to be fetched
                        entry.wasAccessed = false;
                    }
                }
            }
        } catch (err) {
            void handleError(err, (error) => {
                ZoweLogger.error(error.message);
            });
        }

        return entry;
    }

    /**
     * Returns file statistics about a given URI.
     * @param uri A URI that must exist as an entry in the provider
     * @returns A structure containing file type, time, size and other metrics
     */
    public async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
        const isVisibleEditor = vscode.window.visibleTextEditors.some((editor) => editor.document.uri.toString() === uri.toString());

        const result = await this.executeWithReuse<vscode.FileStat>(uri, {
            keyGenerator: (u) => {
                const queryKey = this.getQueryKey(u);
                const cleanUri = this.pathWithoutTrailingSlash(u);
                const selfKey = "list_" + queryKey + cleanUri;

                const parentPath = path.posix.dirname(cleanUri);
                if (parentPath && parentPath !== cleanUri && parentPath !== "/") {
                    const parentKey = "list_" + queryKey + parentPath;
                    if (this.requestCache.has(parentKey)) {
                        return parentKey;
                    }
                }

                return selfKey;
            },
            checkLocal: () => (isVisibleEditor ? false : !!this.lookup(uri, true)),
            execute: () => this.statImplementation(uri, isVisibleEditor),
        });

        const entry = result as UssDirectory | UssFile;

        if (!entry || !entry.metadata || !entry.metadata.path) {
            return ReadOnlyManagement.applyPermission(uri, result);
        }

        const uriInfo = this._getInfoFromUri(uri);

        const entryPath = entry.metadata.path.replace(/\/+/g, "/");
        const reqPath = uriInfo.path.replace(/\/+/g, "/");
        if (entryPath !== reqPath) {
            return ReadOnlyManagement.applyPermission(uri, this.lookup(uri, false));
        }

        return ReadOnlyManagement.applyPermission(uri, result);
    }

    /**
     * Moves an entry in the file system, both remotely and within the provider.
     * @param oldUri The old, source URI pointing to an entry that needs moved
     * @param newUri The new, destination URI for the file or folder
     * @returns Whether the move operation was successful
     */
    public async move(oldUri: vscode.Uri, newUri: vscode.Uri): Promise<boolean> {
        ReadOnlyManagement.throwIfReadOnly(oldUri);
        ReadOnlyManagement.throwIfReadOnly(newUri, { checkParent: true });
        const info = this._getInfoFromUri(newUri);
        const ussApi = ZoweExplorerApiRegister.getUssApi(info.profile);

        if (!ussApi.move) {
            await Gui.errorMessage(vscode.l10n.t("The 'move' function is not implemented for this USS API."));
            return false;
        }

        const oldInfo = this._getInfoFromUri(oldUri);

        try {
            await AuthUtils.retryRequest(info.profile, async () => {
                AuthUtils.ensureAuthNotCancelled(info.profile);
                await AuthHandler.waitForUnlock(info.profile);
                await ussApi.move(oldInfo.path, info.path);
            });
        } catch (err) {
            this._handleError(err, {
                additionalContext: vscode.l10n.t({ message: "Failed to move {0}", args: [oldInfo.path], comment: "File path" }),
                apiType: ZoweExplorerApiType.Uss,
                retry: {
                    fn: this.move.bind(this),
                    args: [oldUri, newUri],
                },
                profileType: info.profile.type,
                templateArgs: { profileName: info.profile.name ?? "" },
            });
            throw err;
        }
        await this._relocateEntry(oldUri, newUri, info.path);
        ReadOnlyManagement.moveOverrides(oldUri, newUri);
        return true;
    }

    public async listFiles(profile: imperative.IProfileLoaded, uri: vscode.Uri, keepRelative: boolean = false): Promise<IZosFilesResponse> {
        const queryParams = new URLSearchParams(uri.query);
        const ussPath = queryParams.has("searchPath") ? queryParams.get("searchPath") : uri.path.substring(uri.path.indexOf("/", 1));

        // Wait for any ongoing authentication process to complete
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        const loadedProfile = Profiles.getInstance().loadNamedProfile(profile.name);

        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());

        let response: IZosFilesResponse;
        const ussApi = ZoweExplorerApiRegister.getUssApi(loadedProfile);

        await AuthUtils.retryRequest(profile, async () => {
            response = await ussApi.fileList(ussPath);

            // If the listed path is a directory, create an entry for it so that its children can be added
            if (response.success && !keepRelative && !this.exists(uri) && USSUtils.isDirectoryListing(response.apiResponse?.items ?? [], ussPath)) {
                this._createDirectoryRecursive(uri);
            }
        });

        let items = (response.apiResponse?.items ?? []).filter(keepRelative ? Boolean : (it): boolean => !/^\.{1,3}$/.test(it.name as string));

        if (!keepRelative) {
            items = await this.resolveSymlinks(ussApi, profile.name, ussPath, items);
        }

        return {
            ...response,
            apiResponse: {
                ...(response.apiResponse ?? {}),
                items,
            },
        };
    }

    /**
     * Determines whether each symbolic link in a list of USS items points to a directory, so that it can be treated as a folder.
     * Listing the path of a link lists its target, so the result shows whether the target is a directory or a file.
     * A link that cannot be listed, such as a link whose target does not exist, is treated as a file.
     * A link that is unchanged since it was last resolved reuses the cached result instead of being listed again.
     */
    private async resolveSymlinks(
        ussApi: MainframeInteraction.IUss,
        profileName: string,
        parentPath: string,
        items: Record<string, unknown>[]
    ): Promise<Record<string, unknown>[]> {
        const resolved = [...items];
        const unresolved: { index: number; linkPath: string; cacheKey: string; mtime: unknown }[] = [];
        for (const [index, item] of items.entries()) {
            if (!USSUtils.isSymlinkItem(item)) {
                continue;
            }
            const name = item.name as string;
            const linkPath = name.startsWith("/") ? name : path.posix.join(parentPath, name);
            const cacheKey = `${profileName}:${linkPath}`;
            const cached = this.symlinkTargetCache.get(cacheKey);
            if (item.mtime != null && cached?.mtime === item.mtime) {
                resolved[index] = { ...item, isSymlink: true, isSymlinkToDirectory: cached.isDirectory };
            } else {
                unresolved.push({ index, linkPath, cacheKey, mtime: item.mtime });
            }
        }

        await Promise.all(
            unresolved.map(async ({ index, linkPath, cacheKey, mtime }) => {
                let isSymlinkToDirectory = false;
                try {
                    const linkResp = await ussApi.fileList(linkPath);
                    isSymlinkToDirectory = linkResp.success && USSUtils.isDirectoryListing(linkResp.apiResponse?.items ?? [], linkPath);
                    // Changing a link's target replaces the link, which changes its mtime, so the mtime tells us when to resolve it again
                    if (linkResp.success && mtime != null) {
                        this.symlinkTargetCache.set(cacheKey, { mtime, isDirectory: isSymlinkToDirectory });
                    } else {
                        this.symlinkTargetCache.delete(cacheKey);
                    }
                } catch (err) {
                    // A broken link is not cached, since creating its target does not change the link's mtime
                    this.symlinkTargetCache.delete(cacheKey);
                    const errMsg = err instanceof Error ? err.message : String(err);
                    ZoweLogger.warn(`[UssFSProvider] Could not resolve the target of symbolic link ${linkPath}: ${errMsg}`);
                }
                resolved[index] = { ...items[index], isSymlink: true, isSymlinkToDirectory };
            })
        );

        return resolved;
    }

    private _createDirectoryRecursive(uri: vscode.Uri): void {
        const parentUri = uri.with({ path: path.posix.dirname(uri.path) });
        if (parentUri.path !== uri.path && parentUri.path !== "/" && !this.exists(parentUri)) {
            this._createDirectoryRecursive(parentUri);
        }

        if (!this.exists(uri)) {
            this.createLocalDirectory(uri);
        }
    }

    private async fetchEntries(uri: vscode.Uri, uriInfo: UriFsInfo): Promise<UssDirectory | UssFile> {
        const entryExists = this.exists(uri);
        const apiRegister = ZoweExplorerApiRegister.getInstance();

        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        const commonApi = FsAbstractUtils.getApiOrThrowUnavailable(uriInfo.profile, () => apiRegister.getCommonApi(uriInfo.profile), {
            apiName: vscode.l10n.t("Common API"),
            registeredTypes: apiRegister.registeredApiTypes(),
        });
        const session = commonApi.getSession(uriInfo.profile);
        if (ProfilesUtils.hasNoCredentials(session.ISession, uriInfo.profile)) {
            await AuthUtils.promptForMissingCredentials(uriInfo.profile);
        }

        // Wait for any ongoing authentication process to complete
        AuthUtils.ensureAuthNotCancelled(uriInfo.profile);
        await AuthHandler.waitForAuthFlow(uriInfo.profile);

        let resp: IZosFilesResponse;
        if (!entryExists) {
            try {
                resp = await this.listFiles(uriInfo.profile, uri);
            } catch (err) {
                // A path that does not exist on the host must surface as "FileNotFound" so that VS Code
                // can proceed with creating it (e.g. `mkdirp` stats the path before calling `createDirectory`).
                if (Number(err?.errorCode) === imperative.RestConstants.HTTP_STATUS_404 || err?.message?.includes("HTTP(S) status 404")) {
                    throw vscode.FileSystemError.FileNotFound(uri);
                }
                throw err;
            }
            if (!resp.success) {
                throw vscode.FileSystemError.FileNotFound(uri);
            }
        }

        const entry = this.lookup(uri, true) as UssDirectory | UssFile;

        if (FsAbstractUtils.isFileEntry(entry)) {
            return entry;
        }

        // TODO fix: Undefined behavior when creating FS entries with dot-segments i.e "/u/users/<user>/a/b/c/../../../TEST";
        if (entry == null && resp?.success) {
            // if entry is null, listFiles did not create a new directory entry - this is a file
            let parentDir = this.lookupParentDirectory(uri, true);
            if (parentDir == null) {
                const parentPath = path.posix.join(uri.path, "..");
                const parentUri = uri.with({ path: parentPath, query: "" });
                this._createDirectoryRecursive(parentUri);
                parentDir = this.lookupParentDirectory(uri, false);
                parentDir.metadata = this._getInfoFromUri(parentUri);
            }
            const filename = path.posix.basename(uri.path);
            const file = new UssFile(filename);

            if (resp.apiResponse.items && resp.apiResponse.items.length > 0) {
                const item = resp.apiResponse.items[0];
                if (item.mtime) {
                    file.mtime = dayjs(item.mtime).valueOf();
                }
                if (item.size) {
                    file.size = item.size;
                }
            }

            file.metadata = { profile: uriInfo.profile, path: path.posix.join(parentDir.metadata.path, filename) };
            parentDir.entries.set(filename, file);
            return parentDir.entries.get(filename) as UssFile;
        }

        const fileList = entryExists ? await this.listFiles(entry.metadata.profile, uri) : resp;
        const listedItems = fileList.apiResponse?.items;
        // Only diff against a cache that an earlier listing populated. A non-empty cache is enough on its own,
        // since the tree can populate it without the provider ever listing the directory itself.
        const canDiffEntries = (entry.entries.size > 0 || this.listedDirectories.has(entry)) && Array.isArray(listedItems);
        const staleEntryNames = new Set(entry.entries.keys());
        if (Array.isArray(listedItems)) {
            this.listedDirectories.add(entry);
        }

        for (const item of listedItems ?? []) {
            const itemName = item.name as string;
            staleEntryNames.delete(itemName);

            const isDirectory = USSUtils.isDirectoryItem(item);
            const newEntryType = isDirectory ? vscode.FileType.Directory : vscode.FileType.File;
            // skip over existing entries if they are the same type
            const existingEntry = entry.entries.get(itemName);
            if (existingEntry && existingEntry.type === newEntryType) {
                if (item.mtime) {
                    existingEntry.mtime = dayjs(item.mtime).valueOf();
                }
                if (item.size) {
                    existingEntry.size = item.size;
                }
                continue;
            }

            // create new entries for any files/folders that aren't in the provider
            const UssType = isDirectory ? UssDirectory : UssFile;
            const newEntry = new UssType(itemName);
            newEntry.metadata = { ...entry.metadata, path: path.posix.join(entry.metadata.path, itemName) };

            if (item.mtime) {
                newEntry.mtime = dayjs(item.mtime).valueOf();
            }
            if (item.size) {
                newEntry.size = item.size;
            }

            entry.entries.set(itemName, newEntry);

            if (canDiffEntries) {
                this.fireSoon({
                    type: vscode.FileChangeType.Created,
                    uri: uri.with({ path: path.posix.join(uri.path, itemName), query: "" }),
                });
            }
        }

        if (canDiffEntries) {
            for (const staleEntryName of staleEntryNames) {
                entry.entries.delete(staleEntryName);
                this.fireSoon({
                    type: vscode.FileChangeType.Deleted,
                    uri: uri.with({ path: path.posix.join(uri.path, staleEntryName), query: "" }),
                });
            }
        }

        return entry;
    }

    public async remoteLookupForResource(uri: vscode.Uri): Promise<UssDirectory | UssFile> {
        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        const profileUri = vscode.Uri.from({ scheme: ZoweScheme.USS, path: uriInfo.profileName });

        // Ensure that an entry exists for the given profile
        if (!this.exists(profileUri)) {
            this.createLocalDirectory(profileUri);
        }

        if (uriInfo.isRoot) {
            // profile entry; check if "pattern" is in query.
            const urlQuery = new URLSearchParams(uri.query);
            if (!urlQuery.has("searchPath")) {
                return this._lookupAsDirectory(profileUri, false) as UssDirectory;
            }
        }

        return this.fetchEntries(uri, uriInfo);
    }

    private async readDirectoryImplementation(uri: vscode.Uri): Promise<UssDirectory> {
        /**
         * TODOs:
         * - Look into pre-fetching a directory level below the one given
         * - Should we support symlinks and can we use z/OSMF "report" option?
         */
        try {
            this._lookupAsDirectory(uri, false) as UssDirectory;
        } catch (err) {
            if (!(err instanceof vscode.FileSystemError) || err.code !== "FileNotFound") {
                throw err;
            }
        }

        // check to see if contents have updated on the remote system before returning its children.
        return (await this.remoteLookupForResource(uri)) as UssDirectory;
    }

    /**
     * Reads a directory located at the given URI.
     * @param uri A valid URI within the provider
     * @returns An array of tuples containing each entry name and type
     */
    public async readDirectory(uri: vscode.Uri): Promise<[string, vscode.FileType][]> {
        const dir = await this.executeWithReuse<UssDirectory>(uri, {
            keyGenerator: (u) => "list_" + this.getQueryKey(u) + this.pathWithoutTrailingSlash(u),
            checkLocal: () => !!this._lookupAsDirectory(uri, true),
            execute: () => this.readDirectoryImplementation(uri),
            action: "readDirectory",
        });

        return Array.from(dir.entries.entries()).map((e) => [e[0], e[1].type]);
    }

    /**
     * Fetches a file from the remote system at the given URI.
     * @param uri The URI pointing to a valid file to fetch from the remote system
     * @param editor (optional) An editor instance to reload if the URI is already open
     * @returns The file entry if successful, null otherwise
     */
    public async fetchFileAtUri(uri: vscode.Uri, options?: { editor?: vscode.TextEditor | null; isConflict?: boolean }): Promise<UssFile | null> {
        ZoweLogger.trace(`[UssFSProvider] fetchFileAtUri called with ${uri.toString()}`);
        const file = this._lookupAsFile(uri) as UssFile;
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        let bufBuilder = new BufferBuilder();
        const filePath = uri.path.substring(uriInfo.slashAfterProfilePos);
        const profile = Profiles.getInstance().loadNamedProfile(file.metadata.profile.name);

        let resp: IZosFilesResponse;

        await this.autoDetectEncoding(file);
        const profileEncoding = file.encoding ? null : profile.profile?.encoding; // use profile encoding rather than metadata encoding

        // Wait for any ongoing authentication process to complete
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        await AuthUtils.retryRequest(uriInfo.profile, async () => {
            bufBuilder = new BufferBuilder();
            try {
                resp = await ZoweExplorerApiRegister.getUssApi(profile).getContents(filePath, {
                    binary: file.encoding?.kind === "binary",
                    encoding: file.encoding?.kind === "other" ? file.encoding.codepage : profileEncoding,
                    responseTimeout: profile.profile?.responseTimeout,
                    returnEtag: true,
                    stream: bufBuilder,
                });
            } catch (err) {
                void handleError(err, (error) => {
                    ZoweLogger.error(`[UssFSProvider] fetchFileAtUri failed due to an error. Details: \n${error.message}`);
                });
                if (
                    !(
                        (err instanceof imperative.ImperativeError &&
                            (Number(err.errorCode) === imperative.RestConstants.HTTP_STATUS_401 ||
                                err.message.includes("All configured authentication methods failed"))) ||
                        err.message.includes("HTTP(S) status 401")
                    )
                ) {
                    return null;
                }
                throw err;
            }
        });
        if (resp == null) {
            return null;
        }
        if (!options?.isConflict) {
            file.wasAccessed = true;
        }

        const data: Uint8Array = bufBuilder.read() ?? new Uint8Array();
        if (options?.isConflict) {
            file.conflictData = {
                contents: data,
                etag: resp.apiResponse.etag,
                size: data.byteLength,
            };
        } else {
            file.data = data;
            if (file.etag !== resp.apiResponse.etag) {
                if (file.etag) {
                    this.fireSoon({ type: vscode.FileChangeType.Changed, uri: uri.with({ query: "" }) });
                }
            }
            file.etag = resp.apiResponse.etag;
            file.size = file.data.byteLength;
        }

        ZoweLogger.trace(`[UssFSProvider] fetchFileAtUri finished for ${uri.toString()}`);

        if (options?.editor) {
            await this._updateResourceInEditor(uri);
        }

        return file;
    }

    public async autoDetectEncoding(entry: UssFile): Promise<void> {
        if (entry.encoding !== undefined) {
            return;
        }

        // Wait for any ongoing authentication process to complete
        const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        const ussApi = ZoweExplorerApiRegister.getUssApi(profile);
        await AuthUtils.retryRequest(entry.metadata.profile, async () => {
            if (ussApi.getTag != null) {
                const taggedEncoding = await ussApi.getTag(entry.metadata.path);
                if (taggedEncoding === "binary" || taggedEncoding === "mixed") {
                    entry.encoding = { kind: "binary" };
                } else if (taggedEncoding !== "untagged") {
                    entry.encoding = { kind: "other", codepage: taggedEncoding };
                }
            } else {
                const isBinary = await ussApi.isFileTagBinOrAscii(entry.metadata.path);
                entry.encoding = isBinary ? { kind: "binary" } : undefined;
            }
        });
    }

    /**
     * Attempts to fetches the encoding for a file at the given URI.
     * @param uri The URI pointing to a valid file on the remote system
     * @returns The file's encoding
     */
    public async fetchEncodingForUri(uri: vscode.Uri): Promise<ZosEncoding> {
        const file = this._lookupAsFile(uri) as UssFile;
        await this.autoDetectEncoding(file);
        return file.encoding;
    }

    private async readFileImplementation(uri: vscode.Uri): Promise<Uint8Array> {
        let file: UssFile | UssDirectory;

        // Check if the profile for URI is not zosmf, if it is not, create a deferred promise for the profile.
        // If the extenderProfileReady map does not contain the profile, create a deferred promise for the profile.
        await ProfilesUtils.awaitExtenderType(uri, Profiles.getInstance());
        try {
            file = this._lookupAsFile(uri) as UssFile;
        } catch (err) {
            if (!(err instanceof vscode.FileSystemError) || err.code !== "FileNotFound") {
                throw err;
            }

            // check if parent directory exists; if not, do a remote lookup
            const parent = this.lookupParentDirectory(uri, true);
            if (parent == null) {
                file = await this.remoteLookupForResource(uri);
            }
        }

        if (file == null) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }
        if (FsAbstractUtils.isDirectoryEntry(file)) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }

        const profInfo = this._getInfoFromUri(uri);

        if (profInfo.profile == null) {
            throw vscode.FileSystemError.FileNotFound(vscode.l10n.t("A profile does not exist for this file."));
        }

        const urlQuery = new URLSearchParams(uri.query);
        const isConflict = urlQuery.has("conflict");

        // Fetch contents from the mainframe if:
        // - the file hasn't been accessed yet
        // - fetching a conflict from the remote FS
        if ((!file.wasAccessed && !urlQuery.has("inDiff")) || isConflict) {
            file = await this.fetchFileAtUri(uri, { isConflict });
            if (file == null) {
                throw vscode.FileSystemError.FileNotFound(uri);
            }
        }

        return isConflict ? file.conflictData.contents : file.data;
    }

    /**
     * Reads a file at the given URI and fetches it from the remote system (if not yet accessed).
     * @param uri The URI pointing to a valid file on the remote system
     * @returns The file's contents as an array of bytes
     */
    public async readFile(uri: vscode.Uri): Promise<Uint8Array> {
        return this.executeWithReuse<Uint8Array>(uri, {
            keyGenerator: (u) => "readFile_" + this.getQueryKey(u) + this.pathWithoutTrailingSlash(u),
            checkLocal: () => {
                const entry = this._lookupAsFile(uri, { silent: true }) as UssFile;
                return entry?.wasAccessed ?? false;
            },
            execute: () => this.readFileImplementation(uri),
            action: "readFile",
        });
    }

    private async uploadEntry(
        entry: UssFile,
        content: Uint8Array,
        options?: { forceUpload?: boolean; noStatusMsg?: boolean; isNew?: boolean }
    ): Promise<IZosFilesResponse> {
        const statusMsg =
            // only show a status message if "noStatusMsg" is not specified,
            // or if the entry does not exist and the new contents are empty (new placeholder entry)
            options?.noStatusMsg || (!entry && content.byteLength === 0)
                ? new vscode.Disposable(() => {})
                : Gui.setStatusBarMessage(`$(sync~spin) ${vscode.l10n.t("Saving USS file...")}`);

        // Wait for any ongoing authentication process to complete
        const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        const ussApi = ZoweExplorerApiRegister.getUssApi(profile);

        let resp: IZosFilesResponse;
        try {
            await AuthUtils.retryRequest(entry.metadata.profile, async () => {
                if (!options?.isNew) {
                    await this.autoDetectEncoding(entry);
                }
                const profileEncoding = entry.encoding ? null : profile.profile?.encoding; // use profile encoding rather than metadata encoding

                resp = await ussApi.uploadFromBuffer(Buffer.from(content), entry.metadata.path, {
                    binary: entry.encoding?.kind === "binary",
                    encoding: entry.encoding?.kind === "other" ? entry.encoding.codepage : profileEncoding,
                    etag: options?.forceUpload || entry.etag == null ? undefined : entry.etag,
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
     * Attempts to write a file at the given URI.
     * @param uri The URI pointing to a file entry that should be written
     * @param content The content to write to the file, as an array of bytes
     * @param options Options for writing the file
     * - `create` - Creates the file if it does not exist
     * - `overwrite` - Overwrites the content if the file exists
     */
    public async writeFile(
        uri: vscode.Uri,
        content: Uint8Array,
        options: { create: boolean; overwrite: boolean; noStatusMsg?: boolean }
    ): Promise<void> {
        FsAbstractUtils.throwIfReadOnly(uri);
        const fileName = path.posix.basename(uri.path);
        const parentDir = this.lookupParentDirectory(uri);

        let entry = parentDir.entries.get(fileName);
        if (FsAbstractUtils.isDirectoryEntry(entry)) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }
        if (!entry && !options.create) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }
        if (entry && options.create && !options.overwrite) {
            throw vscode.FileSystemError.FileExists(uri);
        }

        // This determines whether to fire a Created or Changed notification.
        const isNew = !entry;
        // Creating a file adds an entry to its directory, so that must not be read-only either
        ReadOnlyManagement.throwIfReadOnly(uri, { checkParent: isNew });

        if (isNew) {
            entry = new UssFile(fileName);
            // Build the metadata for the file using the parent's metadata (if available),
            // or build it using the helper function
            entry.metadata = {
                ...parentDir.metadata,
                path: path.posix.join(parentDir.metadata.path, fileName),
            };
            entry.data = new Uint8Array();
            parentDir.entries.set(fileName, entry);
            parentDir.mtime = Date.now();
            parentDir.size += 1;
        }

        // Attempt to write data to remote system, and handle any conflicts from e-tag mismatch
        const urlQuery = new URLSearchParams(uri.query);
        const forceUpload = urlQuery.has("forceUpload");

        try {
            if (entry.inDiffView || urlQuery.has("inDiff")) {
                // Allow users to edit the local copy of a file in the diff view, but don't make any API calls.
                entry.inDiffView = true;
                entry.data = content;
                entry.mtime = Date.now();
                entry.size = content.byteLength;
                return;
            }

            const resp = await this.uploadEntry(entry as UssFile, content, { forceUpload, isNew });
            entry.etag = resp.apiResponse.etag;
            entry.data = content;
            entry.mtime = Date.now();
            entry.size = content.byteLength;

            this.fireSoon({ type: isNew ? vscode.FileChangeType.Created : vscode.FileChangeType.Changed, uri: uri.with({ query: "" }) });
        } catch (err) {
            if (!err.message.includes("Rest API failure with HTTP(S) status 412")) {
                // Some unknown error happened, rollback optimistic entry creation
                if (isNew && parentDir.entries.has(fileName)) {
                    parentDir.entries.delete(fileName);
                    parentDir.size -= 1;
                }
                this._handleError(err, {
                    apiType: ZoweExplorerApiType.Uss,
                    retry: {
                        fn: this.writeFile.bind(this),
                        args: [uri, content, options],
                    },
                    profileType: parentDir.metadata.profile?.type,
                    templateArgs: { profileName: parentDir.metadata.profile?.name ?? "" },
                });
                throw err;
            }

            entry.data = content;
            // Prompt the user with the conflict dialog
            const selection = await this._handleConflict(uri, entry);
            if (selection !== ConflictViewSelection.Overwrite) {
                // Rollback optimistic entry creation if user chooses not to overwrite
                if (isNew && parentDir.entries.has(fileName)) {
                    parentDir.entries.delete(fileName);
                    parentDir.size -= 1;
                }
                throw vscode.FileSystemError.Unavailable(vscode.l10n.t("Conflict: Remote contents have changed."));
            }
            return;
        }
    }

    public makeEmptyFileWithEncoding(uri: vscode.Uri, encoding: ZosEncoding): void {
        const parentDir = this.lookupParentDirectory(uri);
        const fileName = path.posix.basename(uri.path);
        const entry = new UssFile(fileName);
        entry.encoding = encoding;
        entry.metadata = {
            ...parentDir.metadata,
            path: path.posix.join(parentDir.metadata.path, fileName),
        };
        entry.data = new Uint8Array();
        parentDir.entries.set(fileName, entry);
    }

    /**
     * Attempts to rename an entry from the old, source URI to the new, destination URI.
     * @param oldUri The source URI of the file/folder
     * @param newUri The destination URI of the file/folder
     * @param options Options for renaming the file/folder
     * - `overwrite` - Overwrites the file if the new URI already exists
     */
    public async rename(oldUri: vscode.Uri, newUri: vscode.Uri, options: { overwrite: boolean }): Promise<void> {
        ReadOnlyManagement.throwIfCannotRename(oldUri, newUri);
        const entry = this.lookup(oldUri, false) as UssDirectory | UssFile;
        const parentDir = this.lookupParentDirectory(oldUri);
        const newName = path.posix.basename(newUri.path);

        // Build the new path using the previous path and new file/folder name.
        const newPath = path.posix.join(entry.metadata.path, "..", newName);

        // Wait for any ongoing authentication process to complete
        const profile = Profiles.getInstance().loadNamedProfile(entry.metadata.profile.name);

        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        try {
            await AuthUtils.retryRequest(entry.metadata.profile, async () => {
                await ZoweExplorerApiRegister.getUssApi(profile).rename(entry.metadata.path, newPath);
            });
        } catch (err: any) {
            if (err instanceof vscode.FileSystemError && err.code === "FileExists") {
                try {
                    const fileList = await this.listFiles(profile, newUri, true);
                    if (!fileList.success) {
                        Gui.errorMessage(err.message);
                        return;
                    }
                } catch (listError) {
                    if (listError.name === "Error" && Number(listError.errorCode) === imperative.RestConstants.HTTP_STATUS_404) {
                        const parent = this.lookupParentDirectory(newUri);
                        parent.entries.delete(path.posix.basename(newUri.path));
                        await ZoweExplorerApiRegister.getUssApi(profile).rename(entry.metadata.path, newPath);
                    } else {
                        throw listError;
                    }
                }
            } else {
                this._handleError(err, {
                    additionalContext: vscode.l10n.t({
                        message: "Failed to rename {0}",
                        args: [entry.metadata.path],
                        comment: ["File path"],
                    }),
                    retry: {
                        fn: this.rename.bind(this),
                        args: [oldUri, newUri, options],
                    },
                    apiType: ZoweExplorerApiType.Uss,
                    profileType: profile.type,
                    templateArgs: { profileName: profile.name ?? "" },
                });
                throw err;
            }
        }

        parentDir.entries.delete(entry.name);
        entry.name = newName;
        entry.metadata.path = newPath;
        // We have to update the path for all child entries if they exist in the FileSystem
        // This way any further API requests in readFile will use the latest paths on the LPAR
        if (FsAbstractUtils.isDirectoryEntry(entry)) {
            this._updateChildPaths(entry);
        }
        parentDir.entries.set(newName, entry);
        ReadOnlyManagement.moveOverrides(oldUri, newUri);
        this.fireSoon({ type: vscode.FileChangeType.Deleted, uri: oldUri }, { type: vscode.FileChangeType.Created, uri: newUri });
    }

    /**
     * Deletes a file or folder at the given URI.
     * @param uri The URI that points to the file/folder to delete
     */
    public async delete(uri: vscode.Uri, _options: { recursive: boolean }): Promise<void> {
        ReadOnlyManagement.throwIfReadOnly(uri);
        const { entryToDelete, parent, parentUri } = this._getDeleteInfo(uri);

        // Wait for any ongoing authentication process to complete
        const profile = Profiles.getInstance().loadNamedProfile(parent.metadata.profile.name);
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        try {
            await AuthUtils.retryRequest(parent.metadata.profile, async () => {
                await ZoweExplorerApiRegister.getUssApi(profile).delete(entryToDelete.metadata.path, entryToDelete instanceof UssDirectory);
            });
        } catch (err) {
            this._handleError(err, {
                additionalContext: vscode.l10n.t({
                    message: "Failed to delete {0}",
                    args: [entryToDelete.metadata.path],
                    comment: ["File name"],
                }),
                retry: {
                    fn: this.delete.bind(this),
                    args: [uri, _options],
                },
                apiType: ZoweExplorerApiType.Uss,
                profileType: profile.type,
                templateArgs: { profileName: profile.name ?? "" },
            });
            throw err;
        }

        parent.entries.delete(entryToDelete.name);
        parent.mtime = Date.now();
        parent.size -= 1;
        ReadOnlyManagement.removeOverrides(uri);

        this.fireSoon({ type: vscode.FileChangeType.Changed, uri: parentUri }, { uri, type: vscode.FileChangeType.Deleted });
    }

    /**
     * Copies the file tree in the source URI's query to the destination.
     * @param options.skippedLinks Collects the USS paths of the symlinks that could not be copied
     */
    public async copy(
        source: vscode.Uri,
        destination: vscode.Uri,
        options: { readonly overwrite: boolean; readonly skippedLinks?: string[] }
    ): Promise<void> {
        const uriQuery = new URLSearchParams(source.query);
        if (!uriQuery.has("tree")) {
            return;
        }

        const sourceTree = JSON.parse(decodeURIComponent(uriQuery.get("tree")));
        return this.copyTree(source, destination, { ...options, tree: sourceTree });
    }

    private buildFileName(fileList: any[], fileName: string): string {
        // Check root path for conflicts
        if (fileList?.find((file) => file.name === fileName) != null) {
            // If file names match, build the copy suffix
            let dupCount = 1;
            const extension = path.extname(fileName);
            const baseNameForFile = path.parse(fileName).name;
            let dupName = `${baseNameForFile} (${dupCount})${extension}`;
            while (fileList.find((file) => file.name === dupName) != null) {
                dupCount++;
                dupName = `${baseNameForFile} (${dupCount})${extension}`;
            }
            return dupName;
        }

        return fileName;
    }

    /**
     * Copy a file/folder from a source URI to destination URI.
     * @param source The source URI for the file/folder to copy
     * @param destination The new, destination URI for the file/folder
     * @param options Options for copying the file/folder
            // Detect whether the response is a directory listing.
            // Classic z/OSMF responses include a "." entry with a "d" mode as the first item.
            // Some extenders omit that entry and return only the directory's children. In that
            // case we fall back to checking whether ANY raw item is a non-directory file whose
            // name matches the URI's own basename – if such an item exists the caller stat'd a
            // plain file; otherwise the list represents the contents of a directory.
     * - `overwrite` - Overwrites the entry at the destination URI if it exists
     * - `tree` - A tree representation of the file structure to copy
     * @returns
     */
    private async copyTree(
        source: vscode.Uri,
        destination: vscode.Uri,
        options: { readonly overwrite: boolean; readonly tree: USSFileStructure.UssFileTree; readonly skippedLinks?: string[] }
    ): Promise<void> {
        const destInfo = this._getInfoFromUri(destination);
        const sourceInfo = this._getInfoFromUri(source);

        // Wait for any ongoing authentication process to complete
        AuthUtils.ensureAuthNotCancelled(destInfo.profile);
        await AuthHandler.waitForAuthFlow(destInfo.profile);

        const api = ZoweExplorerApiRegister.getUssApi(destInfo.profile);

        const hasCopyApi = api.copy != null;

        // Get the up-to-date list of files in the destination directory
        const apiResponse = await api.fileList(path.posix.join(destInfo.path));
        if (!apiResponse.success) {
            throw vscode.FileSystemError.Unavailable(
                vscode.l10n.t({
                    message: "Error fetching destination {0} for paste action: {1}",
                    args: [destInfo.path, apiResponse.errorMessage ?? vscode.l10n.t("No error details given")],
                    comment: ["USS path", "Error message"],
                })
            );
        }
        const fileList = apiResponse.apiResponse?.items;

        // Build the name of the destination file/folder, handling any potential name collisions
        const fileName = this.buildFileName(fileList, path.basename(sourceInfo.path));
        const outputPath = path.posix.join(destInfo.path, fileName);
        ReadOnlyManagement.throwIfReadOnly(destination.with({ path: path.posix.join(destination.path, fileName), query: "" }), { checkParent: true });

        try {
            await AuthUtils.retryRequest(sourceInfo.profile, async () => {
                if (hasCopyApi && sourceInfo.profile.profile === destInfo.profile.profile) {
                    await api.copy(outputPath, {
                        from: sourceInfo.path,
                        recursive: options.tree.type === USSFileStructure.UssFileType.Directory,
                        overwrite: options.overwrite ?? true,
                    });
                } else if (options.tree.type === USSFileStructure.UssFileType.Directory) {
                    // Not all APIs respect the recursive option, so it's best to
                    // create a directory and copy recursively to avoid missing any files/folders
                    await api.create(outputPath, "directory");
                    if (options.tree.children) {
                        for (const child of options.tree.children) {
                            // Skip links when copying a directory one item at a time as links cannot be created through the ZE API
                            if (child.isUnfollowedSymlink) {
                                options.skippedLinks?.push(child.ussPath);
                                continue;
                            }
                            await this.copyTree(
                                child.localUri,
                                vscode.Uri.from({
                                    scheme: ZoweScheme.USS,
                                    path: path.posix.join(destInfo.profile.name, outputPath, child.baseName),
                                }),
                                { ...options, tree: child }
                            );
                        }
                    }
                } else {
                    const fileEntry = this._lookupAsFile(source) as UssFile;
                    if (!fileEntry.wasAccessed) {
                        // must fetch contents of file first before pasting in new path
                        await this.readFile(source);
                    }
                    const destProfile = Profiles.getInstance().loadNamedProfile(destInfo.profile.name);
                    await api.uploadFromBuffer(Buffer.from(fileEntry.data), outputPath, {
                        binary: fileEntry.encoding?.kind === "binary",
                        encoding: fileEntry.encoding?.kind === "other" ? fileEntry.encoding.codepage : destProfile.profile?.encoding,
                    });
                }
            });
        } catch (err) {
            this._handleError(err, {
                additionalContext: vscode.l10n.t({
                    message: "Failed to copy {0} to {1}",
                    args: [source.path, destination.path, err.message],
                    comment: ["Source path", "Destination path"],
                }),
                retry: {
                    fn: this.copyTree.bind(this),
                    args: [source, destination, options],
                },
                apiType: ZoweExplorerApiType.Uss,
                profileType: destInfo.profile.type,
                templateArgs: { profileName: destInfo.profile.name ?? "" },
            });
            throw err;
        }
    }

    /**
     * Creates a new USS file or directory entry in the provider at the given URI.
     * @param uri The URI that represents the new file or directory path
     * @param ussType The type of entry to create ("file" or "directory")
     * @returns The newly created USS entry (either UssFile or UssDirectory)
     * @throws lookupParentDirectory throws an error if the parent directory is not found
     */
    public createEntry(uri: vscode.Uri, ussType: "file" | "directory"): UssFile | UssDirectory {
        const basename = path.posix.basename(uri.path);
        const parent = this.lookupParentDirectory(uri);
        let entry: UssFile | UssDirectory;
        if (ussType === "directory") {
            entry = new UssDirectory(basename);
        } else {
            entry = new UssFile(basename);
            entry.data = new Uint8Array();
        }

        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        const profInfo = !uriInfo.isRoot
            ? {
                  profile: uriInfo.profile,
                  path: path.posix.join(parent.metadata.path, basename),
              }
            : this._getInfoFromUri(uri);
        entry.metadata = profInfo;

        parent.entries.set(entry.name, entry);
        parent.mtime = Date.now();
        parent.size += 1;
        return entry;
    }

    /**
     * Creates any missing directory entries leading up to the given URI, without making any API requests.
     * @param uri The URI whose ancestor directories should exist in the provider
     */
    public createParentDirectories(uri: vscode.Uri): void {
        const parentUri = uri.with({ path: path.posix.dirname(uri.path) });
        if (parentUri.path === uri.path || parentUri.path === "/" || this.exists(parentUri)) {
            return;
        }

        this.createParentDirectories(parentUri);
        this.createLocalDirectory(parentUri);
    }

    /**
     * Creates a directory entry in the local provider cache at the given URI without making remote API requests.
     * @param uri The URI that represents a directory path
     * @returns The created or existing directory entry
     */
    public createLocalDirectory(uri: vscode.Uri): UssDirectory {
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        const basename = path.posix.basename(uri.path);
        const parent = uriInfo.isRoot ? this.root : this.lookupParentDirectory(uri, false);
        if (parent.entries.has(basename)) {
            return parent.entries.get(basename) as UssDirectory;
        }

        const entry = new UssDirectory(basename);
        const profInfo = !uriInfo.isRoot
            ? {
                  profile: uriInfo.profile,
                  // we can strip profile name from path because its not involved in API calls
                  path: path.posix.join(parent.metadata?.path ?? "/", basename),
              }
            : this._getInfoFromUri(uri);
        entry.metadata = profInfo;

        parent.entries.set(entry.name, entry);
        parent.mtime = Date.now();
        parent.size += 1;
        return entry;
    }

    /**
     * Creates a directory entry in the provider at the given URI and creates the directory on the remote system.
     * @param uri The URI that represents a new directory path
     */
    public async createDirectory(uri: vscode.Uri): Promise<void> {
        ZoweLogger.trace(`[UssFSProvider] createDirectory called with ${uri.toString()}`);
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        if (uriInfo.isRoot) {
            this.createLocalDirectory(uri);
            return;
        }

        const basename = path.posix.basename(uri.path);
        const parent = this.lookupParentDirectory(uri, false);
        if (parent.entries.has(basename)) {
            throw vscode.FileSystemError.FileExists(uri);
        }

        // Finish authentication before caching the entry so a cancelled or rejected auth flow leaves nothing to roll back
        const profile = Profiles.getInstance().loadNamedProfile(uriInfo.profile.name);
        AuthUtils.ensureAuthNotCancelled(profile);
        await AuthHandler.waitForAuthFlow(profile);

        // Auth may have yielded; another caller could have cached the entry in the meantime
        if (parent.entries.has(basename)) {
            throw vscode.FileSystemError.FileExists(uri);
        }

        const entry = this.createLocalDirectory(uri);

        try {
            let response: IZosFilesResponse | undefined;
            await AuthUtils.retryRequest(entry.metadata.profile, async () => {
                response = await ZoweExplorerApiRegister.getUssApi(profile).create(entry.metadata.path, "directory");
            });
            // Treat an unsuccessful response the same as a rejected request
            if (response?.success === false) {
                throw vscode.FileSystemError.Unavailable(
                    vscode.l10n.t({
                        message: "Failed to create directory {0}: {1}",
                        args: [entry.metadata.path, response.errorMessage ?? vscode.l10n.t("No error details given")],
                        comment: ["Directory path", "Error message"],
                    })
                );
            }
        } catch (err) {
            parent.entries.delete(basename);
            parent.size -= 1;
            this._handleError(err, {
                additionalContext: vscode.l10n.t({
                    message: "Failed to create directory {0}",
                    args: [entry.metadata.path],
                    comment: ["Directory path"],
                }),
                retry: {
                    fn: this.createDirectory.bind(this),
                    args: [uri],
                },
                apiType: ZoweExplorerApiType.Uss,
                profileType: profile.type,
                templateArgs: { profileName: profile.name ?? "" },
            });
            throw err;
        }

        this.fireSoon({ type: vscode.FileChangeType.Created, uri: uri.with({ query: "" }) });
    }

    public watch(_resource: vscode.Uri, _options?: { readonly recursive: boolean; readonly excludes: readonly string[] }): vscode.Disposable {
        // ignore, fires for all changes...
        return new vscode.Disposable(() => {});
    }

    /**
     * Returns metadata about the file entry from the context of z/OS.
     * @param uri A URI with a path in the format `zowe-*:/{lpar_name}/{full_path}?`
     * @returns Metadata for the URI that contains the profile instance and path
     */
    private _getInfoFromUri(uri: vscode.Uri): EntryMetadata {
        const uriInfo = FsAbstractUtils.getInfoForUri(uri, Profiles.getInstance());
        return { profile: uriInfo.profile, path: uriInfo.isRoot ? "/" : uri.path.substring(uriInfo.slashAfterProfilePos) };
    }

    /**
     * Helper to clean URI string for cache keys (removes trailing slash)
     */
    private pathWithoutTrailingSlash(uri: vscode.Uri): string {
        return uri.path.endsWith("/") ? uri.path.slice(0, -1) : uri.path;
    }
}
