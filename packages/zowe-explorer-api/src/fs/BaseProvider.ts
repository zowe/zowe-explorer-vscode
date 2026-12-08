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
import * as imperative from "@zowe/imperative";
import { DirEntry, FileEntry, IFileSystemEntry, FS_PROVIDER_DELAY, ConflictViewSelection, DeleteMetadata, HandleErrorOpts } from "./types";
import * as path from "path";
import { FsAbstractUtils } from "./utils";
import { Gui } from "../globals/Gui";
import { ZosEncoding } from "../tree";
import { ErrorCorrelator, ZoweExplorerApiType } from "../utils/ErrorCorrelator";
import { TrustPendingError } from "../utils/TrustPendingError";

export class BaseProvider {
    // eslint-disable-next-line no-magic-numbers
    private readonly FS_PROVIDER_UI_TIMEOUT = 4000;

    protected _onDidChangeFileEmitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
    protected _bufferedEvents: vscode.FileChangeEvent[] = [];
    protected _fireSoonHandle?: NodeJS.Timeout;

    public onDidChangeFile: vscode.Event<vscode.FileChangeEvent[]> = this._onDidChangeFileEmitter.event;
    protected root: DirEntry;
    public openedUris: vscode.Uri[] = [];
    public onDocClosedEventDisposable: vscode.Disposable = null;
    public encodingMap: Record<string, ZosEncoding> = {};

    protected constructor() {}

    public requestCache = new Map<string, Promise<unknown>>();

    /**
     * Compares the data for 2 Uint8Arrays, byte by byte.
     * @param a The first Uint8Array to compare
     * @param b The second Uint8Array to compare
     * @returns `true` if the arrays are equal, `false` otherwise
     */
    public static areContentsEqual(a: Uint8Array, b: Uint8Array): boolean {
        return a.byteLength === b.byteLength && a.every((byte, i) => byte === b[i]);
    }

    /**
     * Action for overwriting the remote contents with local data from the provider.
     * @param uri The URI shown in the diff view
     */
    public async diffOverwrite(uri: vscode.Uri): Promise<void>;
    /**
     * Action for overwriting the remote contents with local data from the provider.
     * @param uri The URI shown in the diff view
     * @param closeEditor Whether to close the editor after overwriting
     */
    public async diffOverwrite(uri: vscode.Uri, closeEditor: boolean): Promise<void>;
    public async diffOverwrite(uri: vscode.Uri, closeEditor: boolean = true): Promise<void> {
        const fsEntry = this._lookupAsFile(uri);
        if (fsEntry == null) {
            return;
        }
        await vscode.workspace.fs.writeFile(uri.with({ query: "forceUpload=true" }), fsEntry.data);
        Gui.setStatusBarMessage(
            `$(check) ${vscode.l10n.t({
                message: "Overwrite applied for {0}",
                args: [fsEntry.name],
                comment: "File name",
            })}`,
            this.FS_PROVIDER_UI_TIMEOUT
        );
        fsEntry.conflictData = null;
        if (closeEditor) {
            vscode.commands.executeCommand("workbench.action.closeActiveEditor");

            await this._revertDirtyDocument(uri);
        }
    }

    /**
     * Action for replacing the local data in the provider with remote contents.
     * @param localUri The local URI shown in the diff view
     */
    public async diffUseRemote(uri: vscode.Uri): Promise<void> {
        const fsEntry = this._lookupAsFile(uri);
        if (fsEntry == null) {
            return;
        }

        // If the data in the diff is different from the conflict data, we need to make another API request to push those changes.
        // If the data is equal, we can just assign the data in the FileSystem and avoid making an API request.
        const isDataEqual = BaseProvider.areContentsEqual(fsEntry.data, fsEntry.conflictData.contents);
        if (!isDataEqual) {
            await vscode.workspace.fs.writeFile(uri.with({ query: "forceUpload=true" }), fsEntry.conflictData.contents);
        }
        Gui.setStatusBarMessage(
            vscode.l10n.t({
                message: "$(discard) Used remote content for {0}",
                args: [fsEntry.name],
                comment: "File name",
            }),
            this.FS_PROVIDER_UI_TIMEOUT
        );
        fsEntry.conflictData = null;
        vscode.commands.executeCommand("workbench.action.closeActiveEditor");

        await this._revertDirtyDocument(uri);
    }

    public exists(uri: vscode.Uri): boolean {
        const entry = this.lookup(uri, true);
        return entry != null;
    }

    /**
     * Removes a local entry from the FS provider if it exists, without making any API requests.
     * @param uri The URI pointing to a local entry in the FS provider
     */
    public removeEntry(uri: vscode.Uri): boolean {
        const parentEntry = this.lookupParentDirectory(uri, true);
        if (parentEntry == null) {
            return false;
        }

        const entryName = path.posix.basename(uri.path);
        if (!parentEntry.entries.has(entryName)) {
            return false;
        }

        parentEntry.entries.delete(entryName);
        this.fireSoon({ type: vscode.FileChangeType.Deleted, uri: uri.with({ query: "" }) });
        return true;
    }

    /**
     * Adds an opened URI to the cache so we can see if it has been closed.
     * @param uri the opened URI to keep track of
     */
    public cacheOpenedUri(uri: vscode.Uri): void {
        this.openedUris.push(uri);
    }

    /**
     * Invalidates the data for a file entry at a given URI.
     * Also removes the URI from the opened URI cache.
     * @param uri the URI whose data should be invalidated
     */
    public invalidateFileAtUri(uri: vscode.Uri): boolean {
        const entry = this.lookup(uri, true);
        if (!FsAbstractUtils.isFileEntry(entry)) {
            return false;
        }

        entry.data = null;
        entry.wasAccessed = false;
        this.openedUris = this.openedUris.filter((u) => u !== uri);
        return true;
    }

    /**
     * Invalidates the data for a directory entry at a given URI.
     * Also removes the URI from the opened URI cache.
     * @param uri the URI whose data should be invalidated
     */
    public invalidateDirAtUri(uri: vscode.Uri): boolean {
        const entry = this.lookup(uri, true);
        if (!FsAbstractUtils.isDirectoryEntry(entry)) {
            return false;
        }

        entry.entries.clear();
        this.lookupParentDirectory(uri).entries.delete(entry.name);
        return true;
    }

    /**
     * Silently removes a cached entry from its parent directory, forcing the next
     * read to fetch fresh content from the mainframe. Does not fire a change event.
     * @param uri the URI of the entry to remove from the cache
     */
    public invalidateCache(uri: vscode.Uri): void {
        const parent = this.lookupParentDirectory(uri, true);
        if (parent) {
            parent.entries.delete(path.posix.basename(uri.path));
        }
    }

    /**
     * Updates the profile reference for all cached entries matching the profile name and type.
     * Called when a profile is updated (reactivated, credentials changed, etc.)
     * @param updatedProfile The updated profile object
     */
    public updateProfile(updatedProfile: imperative.IProfileLoaded): void {
        this._updateProfileRecursive(this.root, updatedProfile);
    }

    private _updateProfileRecursive(entry: IFileSystemEntry, updatedProfile: imperative.IProfileLoaded): void {
        if (!entry) return;

        if (entry.metadata?.profile?.name === updatedProfile.name && entry.metadata?.profile?.type === updatedProfile.type) {
            entry.metadata.profile = updatedProfile;
        }

        if ("entries" in entry && entry.entries) {
            const dirEntry = entry as DirEntry;
            for (const child of dirEntry.entries.values()) {
                this._updateProfileRecursive(child, updatedProfile);
            }
        }
    }

    /**
     * Returns the encoding for a file entry matching the given URI.
     * @param uri The URI that corresponds to an existing file entry
     * @returns The encoding for the file
     */
    public getEncodingForFile(uri: vscode.Uri): ZosEncoding {
        const entry = this.lookup(uri, false) as FileEntry | DirEntry;
        if (FsAbstractUtils.isDirectoryEntry(entry)) {
            return undefined;
        }

        return entry.encoding;
    }

    /**
     * Sets the encoding for a file entry matching the given URI.
     * @param uri The URI that corresponds to an existing file entry
     * @param encoding The new encoding for the file entry
     */
    public setEncodingForFile(uri: vscode.Uri, encoding: ZosEncoding): void {
        const fileEntry = this._lookupAsFile(uri);
        fileEntry.encoding = encoding;
    }

    /**
     * Triggers an update for the resource at the given URI to show its latest changes in the editor.
     * @param uri The URI that is open in an editor tab
     */
    protected async _updateResourceInEditor(uri: vscode.Uri): Promise<void> {
        const entry = this.lookup(uri, true);
        if (!FsAbstractUtils.isFileEntry(entry)) {
            return;
        }
        // NOTE: This does not work for editors that aren't the active one, so...
        // Make VS Code switch to this editor, and then "revert the file" to show the latest contents
        await vscode.commands.executeCommand("vscode.open", uri);
        await BaseProvider.revertFileInEditor();
    }

    /**
     * This function is used to revert changes in the active editor.
     * It can also be used to update an editor with the newest contents of a resource.
     *
     * https://github.com/microsoft/vscode/issues/110493#issuecomment-726542367
     */
    public static async revertFileInEditor(): Promise<void> {
        await vscode.commands.executeCommand("workbench.action.files.revert");
    }

    /**
     * Update the child path metadata in the provider with the parent's updated entry (recursively).
     * @param entry The parent directory whose children need updated
     */
    protected _updateChildPaths(entry: DirEntry): void {
        // update child entries
        for (const child of entry.entries.values()) {
            child.metadata.path = path.posix.join(entry.metadata.path, child.name);
            if (FsAbstractUtils.isDirectoryEntry(child)) {
                this._updateChildPaths(child);
            }
        }
    }

    private async _reopenEditorForRelocatedUri(oldUri: vscode.Uri, newUri: vscode.Uri): Promise<void> {
        const tabGroups = vscode.window.tabGroups.all;
        const allTabs = tabGroups.reduce((acc: vscode.Tab[], group) => acc.concat(group.tabs), []);
        const tabWithOldUri = allTabs.find((t) => (t.input as any)?.uri?.path === oldUri.path);
        if (tabWithOldUri) {
            const parent = tabGroups.find((g) => g.tabs.find((t) => t === tabWithOldUri));
            const editorCol = parent.viewColumn;
            // close old uri and reopen new uri
            await vscode.window.tabGroups.close(tabWithOldUri);
            await vscode.commands.executeCommand("vscode.openWith", newUri, "default", editorCol);
        }
    }

    /**
     * Relocates an entry in the provider from `oldUri` to `newUri`.
     * @param oldUri The old, source URI in the provider that needs moved
     * @param newUri The new, destination URI for the file or folder
     * @param newUssPath The new path for this entry in USS
     */
    protected async _relocateEntry(oldUri: vscode.Uri, newUri: vscode.Uri, newUssPath: string): Promise<void> {
        const entry = this.lookup(oldUri, true);
        if (!entry) {
            return;
        }

        const oldParentUri = vscode.Uri.parse(oldUri.path.substring(0, oldUri.path.lastIndexOf("/")));
        const oldParent = this._lookupAsDirectory(oldParentUri, false);

        const parentUri = vscode.Uri.parse(newUri.path.substring(0, newUri.path.lastIndexOf("/")));
        const newParent = this._lookupAsDirectory(parentUri, false);

        // both parent paths must be valid in order to perform a relocation
        if (!oldParent || !newParent) {
            return;
        }

        entry.metadata.path = newUssPath;
        const isFile = FsAbstractUtils.isFileEntry(entry);
        // write new entry in FS
        if (isFile) {
            // put new contents in relocated file
            await vscode.workspace.fs.writeFile(newUri, entry.data);
            const newEntry = this._lookupAsFile(newUri);
            newEntry.etag = entry.etag;
        } else {
            // create directory in FS; when expanded in the tree, it will fetch any files
            vscode.workspace.fs.createDirectory(newUri);
        }
        // delete entry from old parent
        oldParent.entries.delete(entry.name);
        this.fireSoon({ type: vscode.FileChangeType.Deleted, uri: oldUri.with({ query: "" }) });
        if (isFile) {
            return this._reopenEditorForRelocatedUri(oldUri, newUri);
        }
    }

    protected _getDeleteInfo(uri: vscode.Uri): DeleteMetadata {
        const basename = path.posix.basename(uri.path);
        const parent = this.lookupParentDirectory(uri, false);

        // Throw an error if the entry does not exist
        if (!parent.entries.has(basename)) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }

        // get the entry data before deleting the URI
        const entryToDelete = this.lookup(uri, false);

        return {
            entryToDelete,
            parent,
            parentUri: uri.with({ path: path.posix.join(uri.path, "..") }),
        };
    }

    // This event removes the "diff view" flag from the local file,
    // so that API calls can continue after the conflict dialog is closed.
    private static onCloseEvent(this: BaseProvider, e: vscode.TextDocument): void {
        if (e.uri.query && e.uri.scheme.startsWith("zowe-")) {
            const queryParams = new URLSearchParams(e.uri.query);
            if (queryParams.has("conflict")) {
                const fsEntry = this._lookupAsFile(e.uri, { silent: true });
                if (fsEntry) {
                    fsEntry.inDiffView = false;
                }

                if (vscode.window.visibleTextEditors.every((editor) => !editor.document.uri.query?.includes("conflict=true"))) {
                    vscode.commands.executeCommand("setContext", "zowe.vscode-extension-for-zowe.inConflict", false);
                    this.onDocClosedEventDisposable.dispose();
                }
            }
        }
    }

    /**
     * Utility functions for conflict management:
     */

    /**
     * Handles the conflict that occurred while trying to write to a file.
     * @param api The API to use during compare/overwrite - must support `getContents` and `uploadFromBuffer` functions
     * @param conflictData The required data for conflict handling
     * @returns The user's action/selection as an enum value
     */
    protected async _handleConflict(uri: vscode.Uri, entry: FileEntry): Promise<ConflictViewSelection> {
        const conflictOptions = [vscode.l10n.t("Compare"), vscode.l10n.t("Overwrite")];
        const userSelection = await Gui.errorMessage(
            "There is a newer version of this file on the mainframe. Compare with remote contents or overwrite?",
            {
                items: conflictOptions,
            }
        );
        if (userSelection == null) {
            return ConflictViewSelection.UserDismissed;
        }

        // User selected "Compare", show diff with local contents and LPAR contents
        if (userSelection === conflictOptions[0]) {
            await vscode.commands.executeCommand("setContext", "zowe.vscode-extension-for-zowe.inConflict", true);
            await vscode.commands.executeCommand(
                "vscode.diff",
                uri.with({ query: "conflict=true" }),
                uri.with({ query: "inDiff=true" }),
                `${entry.name} (Remote) ↔ ${entry.name}`
            );
            this.onDocClosedEventDisposable = vscode.workspace.onDidCloseTextDocument(BaseProvider.onCloseEvent.bind(this));
            return ConflictViewSelection.Compare;
        }

        // User selected "Overwrite"
        // For backwards compatibility with extensions that expect _handleConflict to perform the overwrite,
        // we still call diffOverwrite here. However, this means internal providers (like DatasetFSProvider)
        // must NOT perform the overwrite themselves if they call this method, otherwise it will double-save.
        await this.diffOverwrite(uri, false);
        return ConflictViewSelection.Overwrite;
    }

    //TODO (v4): rename _fireSoon -> fireSoon since it is no longer private
    /**
     * @deprecated Use `fireSoon` instead. This method will be removed in v4.
     * Internal VSCode function for the FileSystemProvider to fire events from the event queue
     */
    public _fireSoon(...events: vscode.FileChangeEvent[]): void {
        this.fireSoon(...events);
    }

    /**
     * VSCode function for the FileSystemProvider to fire events from the event queue
     */
    public fireSoon(...events: vscode.FileChangeEvent[]): void {
        this._bufferedEvents.push(...events);

        if (this._fireSoonHandle) {
            clearTimeout(this._fireSoonHandle);
        }

        this._fireSoonHandle = setTimeout(() => {
            this._onDidChangeFileEmitter.fire(this._bufferedEvents);
            this._bufferedEvents.length = 0;
        }, FS_PROVIDER_DELAY);
    }

    /**
     * VScode utility functions for entries in the provider:
     */

    /**
     * @deprecated Use `lookup` instead.
     * @param uri The resource URI to lookup within the provider.
     * @param silent `true` to return falsy values if the resource doesn't exist; `false` to throw errors
     * @returns The entry within the provider, or `undefined` if it doesn't exist
     */
    protected _lookup(uri: vscode.Uri, silent: boolean = false): IFileSystemEntry | undefined {
        return this.lookup(uri, silent);
    }

    /**
     * @param uri The resource URI to lookup within the provider.
     * @param silent `true` to return falsy values if the resource doesn't exist; `false` to throw errors
     * @returns The entry within the provider, or `undefined` if it doesn't exist
     */
    public lookup(uri: vscode.Uri, silent: boolean = false): IFileSystemEntry | undefined {
        if (uri.path === "/" || uri.path === ".") {
            return this.root;
        }

        const parts = uri.path.split("/").filter(Boolean);
        let entry: IFileSystemEntry = this.root;

        for (const part of parts) {
            if (!part) {
                continue;
            }
            let child: IFileSystemEntry | undefined;
            if (FsAbstractUtils.isDirectoryEntry(entry)) {
                child = entry.entries.get(part);
            }
            if (!child) {
                if (!silent) {
                    throw vscode.FileSystemError.FileNotFound(uri);
                } else {
                    return undefined;
                }
            }
            entry = child;
        }
        return entry;
    }

    protected _handleError(err: Error, opts?: HandleErrorOpts): void {
        if (TrustPendingError.is(err)) {
            // Blocked because Zowe Explorer isn't trusted. A notification was already shown and a
            // retry would fail the same way, so log instead of showing an error for every blocked
            // read or save. The caller still gets the error, and unsaved editors stay unsaved.

            try {
                const workspace =
                    vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === "file")?.uri.fsPath ?? "(no local folder)";
                imperative.Logger.getAppLogger().debug(
                    "Blocked file system operation pending the folder trust decision in workspace %s: %s",
                    workspace,
                    err.message
                );
            } catch (logErr) {
                // The logger may not be set up yet; losing this debug line is fine.
            }
            return;
        }
        ErrorCorrelator.getInstance()
            .displayError(opts?.apiType ?? ZoweExplorerApiType.All, err, {
                additionalContext: opts?.additionalContext,
                allowRetry: opts?.retry?.fn != null,
                profileType: opts?.profileType ?? "any",
                templateArgs: opts?.templateArgs,
            })
            .then(async ({ userResponse }) => {
                if (userResponse === "Retry" && opts?.retry?.fn != null) {
                    await opts.retry.fn(...(opts.retry.args ?? []));
                }
            })
            .catch(() => {
                throw err;
            });
    }

    protected _lookupAsDirectory(uri: vscode.Uri, silent: boolean): DirEntry {
        const entry = this.lookup(uri, silent);
        if (entry != null && !FsAbstractUtils.isDirectoryEntry(entry) && !silent) {
            throw vscode.FileSystemError.FileNotADirectory(uri);
        }

        return entry as DirEntry;
    }

    protected _createFile(uri: vscode.Uri, options?: { overwrite: boolean }): FileEntry {
        const basename = path.posix.basename(uri.path);
        const parent = this.lookupParentDirectory(uri);
        let entry = parent.entries.get(basename);
        if (FsAbstractUtils.isDirectoryEntry(entry)) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }
        if (entry) {
            if (options.overwrite ?? false) {
                throw vscode.FileSystemError.FileExists(uri);
            } else {
                return entry;
            }
        }

        entry = new FileEntry(basename);
        entry.data = new Uint8Array();
        const filePath = parent.metadata.path.concat(basename);
        const profInfo = { ...parent.metadata, path: filePath };
        entry.metadata = profInfo;
        parent.entries.set(basename, entry);
        this.fireSoon({ type: vscode.FileChangeType.Created, uri: uri.with({ query: "" }) });
        return entry;
    }

    protected _lookupAsFile(uri: vscode.Uri, opts?: { silent?: boolean }): FileEntry {
        const entry = this.lookup(uri, opts?.silent ?? false);
        if (entry != null && !FsAbstractUtils.isFileEntry(entry) && !opts?.silent) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }

        return entry;
    }

    /**
     * @deprecated Please use the public version
     */
    protected _lookupParentDirectory(uri: vscode.Uri, silent?: boolean): DirEntry {
        return this.lookupParentDirectory(uri, silent);
    }
    public lookupParentDirectory(uri: vscode.Uri, silent?: boolean): DirEntry {
        return this._lookupAsDirectory(
            uri.with({
                path: path.posix.join(uri.path, ".."),
            }),
            silent ?? false
        );
    }

    // Helper function to parse uri query params into a string for the requestCache key
    protected getQueryKey(uri: vscode.Uri): string {
        if (!uri.query) {
            return "";
        }
        const params = new URLSearchParams(uri.query);
        const activeParams: string[] = [];

        params.forEach((value, key) => {
            if (value === "true") {
                activeParams.push(`${key}=${value}`);
            }
        });

        return activeParams.length > 0 ? "_" + activeParams.sort().join("_") : "";
    }

    /**
     * Validates the result of a file system operation to ensure the type matches the requested action.
     * @param result The result object to validate
     * @param uri The URI of the resource being requested
     * @param action The action being performed
     * @returns The validated result
     */
    protected validateResult<T>(result: any, uri: vscode.Uri, action?: "readFile" | "readDirectory" | "stat"): T {
        if (action === "readDirectory" && result?.type === vscode.FileType.File) {
            throw vscode.FileSystemError.FileNotADirectory(uri);
        } else if (action === "readFile" && result?.type === vscode.FileType.Directory) {
            throw vscode.FileSystemError.FileIsADirectory(uri);
        }
        return result as T;
    }

    /**
     * Executes the given operation with reuse logic to avoid duplicate network requests.
     * @param uri The URI of the resource being requested
     * @param options Logic options for key generation, local checks, and execution
     */
    protected async executeWithReuse<T>(
        uri: vscode.Uri,
        options: {
            keyGenerator: (uri: vscode.Uri) => string;
            checkLocal: () => boolean;
            execute: () => Promise<T>;
            action?: "readFile" | "readDirectory" | "stat";
        }
    ): Promise<T> {
        const queryParams = new URLSearchParams(uri.query);
        const isExplicitFetch = queryParams.get("fetch") === "true";
        const hasConflictOrDiff = queryParams.has("conflict") || queryParams.has("inDiff");

        // Generate fetch key (simulate fetch=true)
        const fetchQueryParams = new URLSearchParams(uri.query);
        fetchQueryParams.set("fetch", "true");
        const fetchUri = uri.with({ query: fetchQueryParams.toString() });
        const fetchKey = options.keyGenerator(fetchUri);

        // Generate actual key (simulate no fetch param)
        const actualQueryParams = new URLSearchParams(uri.query);
        actualQueryParams.delete("fetch");
        const actualUri = uri.with({ query: actualQueryParams.toString() });
        const actualKey = options.keyGenerator(actualUri);

        // Check local entry to see if it will fallback to a remote lookup
        let localEntryFound = false;
        if (!isExplicitFetch && !hasConflictOrDiff) {
            try {
                if (options.checkLocal()) {
                    localEntryFound = true;
                }
            } catch {} // eslint-disable-line no-empty
        }

        const needNetwork = isExplicitFetch || (!hasConflictOrDiff && !localEntryFound);

        if (needNetwork && this.requestCache.has(fetchKey)) {
            return this.validateResult(await this.requestCache.get(fetchKey), uri, options.action);
        }

        const keyToUse = needNetwork ? fetchKey : actualKey;

        if (this.requestCache.has(keyToUse)) {
            return this.validateResult(await this.requestCache.get(keyToUse), uri, options.action);
        }

        const requestPromise = (async (): Promise<T> => {
            try {
                return this.validateResult(await options.execute(), uri, options.action);
            } finally {
                if (this.requestCache.get(keyToUse) === requestPromise) {
                    this.requestCache.delete(keyToUse);
                }
            }
        })();

        this.requestCache.set(keyToUse, requestPromise);

        return requestPromise;
    }

    /**
     * Reverts a dirty document if it exists and is open in the workspace.
     * @param uri The URI to check for a dirty document
     */
    private async _revertDirtyDocument(uri: vscode.Uri): Promise<void> {
        const mainUri = uri.with({ query: "" });
        const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === mainUri.toString());
        if (doc && doc.isDirty) {
            await vscode.window.showTextDocument(doc);
            await vscode.commands.executeCommand("workbench.action.files.revert");
        }
    }
}
