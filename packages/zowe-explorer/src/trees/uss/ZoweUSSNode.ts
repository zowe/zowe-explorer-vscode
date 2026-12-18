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

import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import * as vscode from "vscode";
import * as path from "path";
import {
    Gui,
    handleError,
    imperative,
    IZoweUSSTreeNode,
    ZoweTreeNode,
    Types,
    Validation,
    ZosEncoding,
    ZoweScheme,
    UssFile,
    UssDirectory,
    FsAbstractUtils,
    MainframeInteraction,
    ZoweExplorerApiType,
} from "@zowe/zowe-explorer-api";
import { USSUtils } from "./USSUtils";
import { Constants } from "../../configuration/Constants";
import { Profiles } from "../../configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { IconGenerator } from "../../icons/IconGenerator";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { SharedContext } from "../shared/SharedContext";
import { SharedTreeProviders } from "../shared/SharedTreeProviders";
import { SharedUtils } from "../shared/SharedUtils";
import { USSFileStructure } from "./USSFileStructure";
import { UssFSProvider } from "./UssFSProvider";
import { AuthUtils } from "../../utils/AuthUtils";
import type { Definitions } from "../../configuration/Definitions";
import { SettingsConfig } from "../../configuration/SettingsConfig";

/**
 * A type of TreeItem used to represent sessions and USS directories and files
 *
 * @export
 * @class ZoweUSSNode
 * @extends {vscode.TreeItem}
 */
export class ZoweUSSNode extends ZoweTreeNode implements IZoweUSSTreeNode {
    public command: vscode.Command;
    public dirty = true;
    public children: IZoweUSSTreeNode[] = [];
    public collapsibleState: vscode.TreeItemCollapsibleState;
    public downloadedTime = null;
    private downloadedInternal = false;
    public fullPath: string;
    public resourceUri?: vscode.Uri;

    public onUpdateEmitter: vscode.EventEmitter<IZoweUSSTreeNode>;
    private parentPath: string;
    private etag?: string;
    public lastValidPath?: string;
    public lastValidTooltip?: string | vscode.MarkdownString;
    private lastListedPath?: string;

    /**
     * Creates an instance of ZoweUSSNode
     *
     * @param {IZoweUssTreeOpts} opts
     */
    public constructor(opts: Definitions.IZoweUssTreeOpts) {
        super(opts.label, opts.collapsibleState, opts.parentNode, opts.session, opts.profile);
        this.parentPath = opts.parentPath;
        if (opts.collapsibleState !== vscode.TreeItemCollapsibleState.None) {
            this.contextValue = Constants.USS_DIR_CONTEXT;
        } else if (opts.encoding?.kind === "binary") {
            this.contextValue = Constants.USS_BINARY_FILE_CONTEXT;
        } else {
            this.contextValue = Constants.USS_TEXT_FILE_CONTEXT;
        }
        if (this.parentPath) {
            this.fullPath = this.tooltip = path.posix.join(this.parentPath, opts.label);
        }
        if (opts.parentNode && opts.parentNode.contextValue === Constants.FAV_PROFILE_CONTEXT) {
            this.fullPath = opts.label.trim();
            // File or directory name only (no parent path)
            // Display name for favorited file or directory in tree view
            this.label = this.fullPath.split("/", this.fullPath.length).pop();
            this.tooltip = AuthUtils.buildFavoriteTooltip(
                opts.profile?.name ?? this.fullPath,
                opts.profile?.type ?? "",
                `${vscode.l10n.t("Path: ")}${this.fullPath}`
            );
        }
        this.etag = opts.etag ? opts.etag : "";

        if (opts.contextOverride) {
            this.contextValue = opts.contextOverride;
        }
        if (opts.isSymlink) {
            this.contextValue += Constants.SYMLINK_SUFFIX;
        }

        const icon = IconGenerator.getIconByNode(this);
        if (icon) {
            this.iconPath = icon.path;
        }
        const isSession = this.getParent() == null;
        if (isSession) {
            this.id = `uss.${this.label.toString()}`;
            this.tooltip = opts.label;
        }
        if (opts.profile) {
            this.profile = opts.profile;
        }
        this.onUpdateEmitter = new vscode.EventEmitter<IZoweUSSTreeNode>();
        if (opts.label !== vscode.l10n.t("Favorites")) {
            const sessionLabel = opts.profile?.name ?? SharedUtils.getSessionLabel(this);
            this.resourceUri = vscode.Uri.from({
                scheme: ZoweScheme.USS,
                path: path.posix.join("/", sessionLabel, this.fullPath),
            });
            if (isSession) {
                UssFSProvider.instance.createLocalDirectory(this.resourceUri);
                const toolTipList: string[] = [];
                toolTipList.push(`${vscode.l10n.t("Profile: ")}${opts.label}`);
                toolTipList.push(`${vscode.l10n.t("Profile Type: ")}${opts.profile.type}`);
                this.tooltip = toolTipList.join("\n");
            } else if (this.contextValue === Constants.INFORMATION_CONTEXT) {
                this.tooltip = this.label as string;
                this.command = { command: "zowe.placeholderCommand", title: "Placeholder" };
            } else if (this.collapsibleState === vscode.TreeItemCollapsibleState.None) {
                this.command = { command: "vscode.open", title: "", arguments: [this.resourceUri] };
            }

            if (opts.encoding != null) {
                UssFSProvider.instance.makeEmptyFileWithEncoding(this.resourceUri, opts.encoding);
            }
        }
        this.lastValidPath = this.fullPath;
        this.lastValidTooltip = this.tooltip;
    }
    public getBaseName(): string {
        return path.basename(this.resourceUri.path);
    }

    public getEncodingInMap(uriPath: string): ZosEncoding {
        return UssFSProvider.instance.encodingMap[uriPath];
    }

    public updateEncodingInMap(uriPath: string, encoding: ZosEncoding): void {
        UssFSProvider.instance.encodingMap[uriPath] = encoding;
    }

    public setEtag(etag: string): void {
        const ussEntry = UssFSProvider.instance.lookup(this.resourceUri, true) as UssFile | UssDirectory;
        if (ussEntry == null || FsAbstractUtils.isDirectoryEntry(ussEntry)) {
            return;
        }

        ussEntry.etag = etag;
    }

    public getAttributes(): Types.FileAttributes {
        const ussEntry = UssFSProvider.instance.lookup(this.resourceUri, true) as UssFile | UssDirectory;
        if (ussEntry == null) {
            return undefined;
        }
        return ussEntry.attributes;
    }

    public async fetchAttributes(): Promise<Types.FileAttributes> {
        const ussEntry = UssFSProvider.instance.lookup(this.resourceUri, true) as UssFile | UssDirectory;
        if (ussEntry == null) {
            return undefined;
        }
        let item;
        if (FsAbstractUtils.isDirectoryEntry(ussEntry)) {
            if (!SharedContext.isSymlink(this)) {
                return undefined;
            }
            const response = await this.getUssFiles(this.profile, true);
            if (response.success === false) {
                return undefined;
            }
            item = response.apiResponse?.items?.find((listItem) => listItem.name === ".");
        } else {
            const response = await this.getUssFiles(this.profile);
            if (response.success === false || response.apiResponse?.items?.length !== 1) {
                return undefined;
            }
            item = response.apiResponse.items[0];
        }
        if (item == null) {
            return undefined;
        }
        const attrs: Types.FileAttributes = {
            gid: item.gid,
            uid: item.uid,
            group: item.group,
            perms: item.mode,
            owner: item.user,
        };
        this.setAttributes(attrs);
        return attrs;
    }

    public setAttributes(attributes: Partial<Types.FileAttributes>): void {
        const ussEntry = UssFSProvider.instance.lookup(this.resourceUri, true) as UssFile | UssDirectory;
        if (ussEntry == null) {
            return;
        }
        ussEntry.attributes = { ...ussEntry.attributes, ...attributes };
    }

    public get onUpdate(): vscode.Event<IZoweUSSTreeNode> {
        return this.onUpdateEmitter.event;
    }

    public getProfile(): imperative.IProfileLoaded {
        return super.getProfile(Profiles.getInstance());
    }

    public getSessionNode(): IZoweUSSTreeNode {
        ZoweLogger.trace("ZoweUSSNode.getSessionNode called.");
        return this.session ? this : ((this.getParent()?.getSessionNode() as IZoweUSSTreeNode) ?? this);
    }

    /**
     * Retrieves child nodes of this IZoweTreeNode
     *
     * @returns {Promise<IZoweUSSTreeNode[]>}
     */
    public async getChildren(): Promise<IZoweUSSTreeNode[]> {
        ZoweLogger.trace(`ZoweUSSNode.getChildren called for ${this.label as string}.`);
        if ((!this.fullPath && SharedContext.isSession(this)) || SharedContext.isDocument(this)) {
            const placeholder = new ZoweUSSNode({
                label: vscode.l10n.t("Use the search button 🔎 to list USS files"),
                collapsibleState: vscode.TreeItemCollapsibleState.None,
                parentNode: this,
                contextOverride: Constants.INFORMATION_CONTEXT,
            });
            return (this.children = [placeholder]);
        }

        if (!this.dirty) {
            if (this.collapsibleState === vscode.TreeItemCollapsibleState.Collapsed) {
                this.children = [];
            }
            return this.children;
        }

        if (!this.label) {
            Gui.errorMessage(vscode.l10n.t("Invalid node"));
            throw Error("Invalid node");
        }

        // Get the list of files/folders at the given USS path and handle any errors
        const cachedProfile = Profiles.getInstance().loadNamedProfile(this.getProfileName());
        const response = await this.getUssFiles(cachedProfile);
        if (!response.success) {
            if (this.lastValidPath !== undefined) {
                this.fullPath = this.lastValidPath;
                if (!SharedContext.isFavorite(this)) {
                    this.description = this.lastValidPath;
                }
                if (this.lastValidTooltip !== undefined) {
                    this.tooltip = this.lastValidTooltip;
                }
            } else {
                this.fullPath = undefined;
                this.description = undefined;
                if (SharedContext.isSession(this)) {
                    const profile = this.getProfile();
                    const toolTipList: string[] = [];
                    toolTipList.push(`${vscode.l10n.t("Profile: ")}${this.label.toString()}`);
                    toolTipList.push(`${vscode.l10n.t("Profile Type: ")}${profile.type}`);
                    this.tooltip = toolTipList.join("\n");
                }
                this.children = [];
                const placeholder = new ZoweUSSNode({
                    label: vscode.l10n.t("Use the search button 🔎 to list USS files"),
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode: this,
                    contextOverride: Constants.INFORMATION_CONTEXT,
                });
                return (this.children = [placeholder]);
            }
            this.dirty = false;
            return this.children;
        }

        this.lastValidPath = this.fullPath;
        this.lastValidTooltip = this.tooltip;

        // If the path has changed since the last listing, invalidate all children. `resourceUri` cannot be
        // used for this comparison: a session node's URI is only the profile root, so it never matches the
        // filter search path its children are listed from, which would discard the children on every refresh.
        const isFirstListing = this.lastListedPath !== this.fullPath;
        if (isFirstListing) {
            this.children = [];
        }

        const existingItems: Record<string, ZoweUSSNode> = {};
        for (const element of this.children as ZoweUSSNode[]) {
            existingItems[`${element.parentPath}/${element.label.toString()}`] = element;
        }
        // The tree lists USS files directly rather than through the file system provider, so the
        // provider never sees this listing and cannot report what appeared since the last one.
        // Nothing is reported for a first listing, as everything in it would look newly created.
        const canReportCreations = !isFirstListing;
        const createdUris: vscode.Uri[] = [];
        const responseNodes: IZoweUSSTreeNode[] = [];
        // Nodes replaced by a new node for the same path, whose provider entries now belong to the new node (for symlink change jank)
        const replacedNodes: IZoweUSSTreeNode[] = [];
        for (const item of response.apiResponse?.items ?? []) {
            // ".", "..", and "..." have already been filtered out
            let itemName = item.name as string;
            let itemParentPath = this.fullPath;

            // If the item name is an absolute path, it means the API returned the full path
            // instead of just the file name (which can happen when listing a single file directly).
            if (itemName.startsWith("/")) {
                itemParentPath = path.posix.dirname(itemName);
                itemName = path.posix.basename(itemName);
            }

            let ussNode = existingItems[`${itemParentPath}/${itemName}`];
            // A symbolic link to a directory is listed like a directory, so it can be expanded
            const isDir = USSUtils.isDirectoryItem(item);
            const isSymlink = item.isSymlink === true;

            // Check if the object was replaced on the mainframe by a different type, e.g. a broken symlink that now points to a directory
            // Can't update a node in place so create a new node instead
            const typeChanged = ussNode != null && (ussNode.collapsibleState !== vscode.TreeItemCollapsibleState.None) !== isDir;
            if (ussNode != null && (typeChanged || SharedContext.isSymlink(ussNode) !== isSymlink)) {
                if (typeChanged) {
                    UssFSProvider.instance.removeEntry(ussNode.resourceUri);
                }
                replacedNodes.push(ussNode);
                ussNode = undefined;
            }

            // The child node already exists. Use that node for the list instead, and update the file attributes in case they've changed
            if (ussNode != null) {
                ussNode.setAttributes({
                    gid: item.gid,
                    uid: item.uid,
                    group: item.group,
                    perms: item.mode,
                    owner: item.user,
                });
                // Re-listing this node means its descendants are out of date too
                ussNode.dirty = true;
                responseNodes.push(ussNode);
                ussNode.onUpdateEmitter.fire(ussNode);
                continue;
            }

            const collapseState = isDir ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None;
            ussNode = new ZoweUSSNode({
                label: itemName,
                collapsibleState: collapseState,
                parentNode: this,
                parentPath: itemParentPath,
                profile: cachedProfile,
                encoding: isDir ? undefined : this.getEncodingInMap(`${itemParentPath}/${itemName}`),
                isSymlink,
            });

            if (isDir) {
                // Create an entry for the USS folder if it doesn't exist.
                if (!UssFSProvider.instance.exists(ussNode.resourceUri)) {
                    UssFSProvider.instance.createParentDirectories(ussNode.resourceUri);
                    UssFSProvider.instance.createLocalDirectory(ussNode.resourceUri);
                    createdUris.push(ussNode.resourceUri);
                }
            } else {
                // Create an entry for the USS file if it doesn't exist.
                if (!UssFSProvider.instance.exists(ussNode.resourceUri)) {
                    UssFSProvider.instance.createParentDirectories(ussNode.resourceUri);
                    UssFSProvider.instance.createEntry(ussNode.resourceUri, "file");
                    createdUris.push(ussNode.resourceUri);
                }
            }
            ussNode.setAttributes({
                gid: item.gid,
                uid: item.uid,
                group: item.group,
                perms: item.mode,
                owner: item.user,
            });
            responseNodes.push(ussNode);
        }

        const nodesToAdd = responseNodes.filter((c) => !this.children.includes(c));
        const nodesToRemove = this.children.filter((c) => !responseNodes.includes(c));

        // remove any entries from FS provider that were deleted from mainframe when tree view is refreshed
        for (const node of nodesToRemove) {
            if (node.resourceUri && !replacedNodes.includes(node)) {
                UssFSProvider.instance.removeEntry(node.resourceUri);
            }
        }

        // Report entries that appeared on the mainframe since the last listing. `removeEntry` above
        // already reports deletions, so this is what makes the two directions symmetric.
        if (canReportCreations) {
            for (const resourceUri of createdUris) {
                UssFSProvider.instance.fireSoon({ type: vscode.FileChangeType.Created, uri: resourceUri });
            }
        }

        this.children = this.children
            .concat(nodesToAdd)
            .filter((c) => !nodesToRemove.includes(c))
            .sort((a, b) => (a.label as string).localeCompare(b.label as string));
        this.lastListedPath = this.fullPath;
        this.dirty = false;
        return this.children;
    }

    public getEncoding(): ZosEncoding {
        return UssFSProvider.instance.getEncodingForFile(this.resourceUri);
    }

    public setEncoding(encoding: ZosEncoding): void {
        ZoweLogger.trace("ZoweUSSNode.setEncoding called.");
        if (!(this.contextValue.startsWith(Constants.USS_BINARY_FILE_CONTEXT) || this.contextValue.startsWith(Constants.USS_TEXT_FILE_CONTEXT))) {
            throw new Error(`Cannot set encoding for node with context ${this.contextValue}`);
        }
        const isSymlink = SharedContext.isSymlink(this);
        if (encoding?.kind === "binary") {
            this.contextValue = Constants.USS_BINARY_FILE_CONTEXT;
        } else {
            this.contextValue = Constants.USS_TEXT_FILE_CONTEXT;
        }
        UssFSProvider.instance.setEncodingForFile(this.resourceUri, encoding);
        if (encoding != null) {
            this.updateEncodingInMap(this.resourceUri.path, encoding);
        } else {
            delete UssFSProvider.instance.encodingMap[this.resourceUri.path];
        }
        if (this.getParent() && this.getParent().contextValue === Constants.FAV_PROFILE_CONTEXT) {
            this.contextValue =
                encoding?.kind === "binary"
                    ? Constants.USS_BINARY_FILE_CONTEXT + Constants.FAV_SUFFIX
                    : Constants.USS_TEXT_FILE_CONTEXT + Constants.FAV_SUFFIX;
        }
        if (isSymlink) {
            this.contextValue += Constants.SYMLINK_SUFFIX;
        }

        const icon = IconGenerator.getIconByNode(this);
        if (icon) {
            this.setIcon(icon.path);
        }

        this.tooltip = USSUtils.injectAdditionalDataToTooltip(this, this.fullPath);
        // Don't set dirty = true here as it can cause the parent directory to refresh and collapse
        // The visual update is handled by setIcon -> nodeDataChanged
    }

    public get openedDocumentInstance(): vscode.TextDocument {
        ZoweLogger.trace("ZoweUSSNode.openedDocumentInstance called.");
        return vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === this.resourceUri.toString());
    }

    public renameChild(parentUri: vscode.Uri): void {
        const childUriPath = path.posix.join(parentUri.path, this.label as string);
        const slashAfterProfilePos = childUriPath.indexOf("/", 1);
        const childPath = slashAfterProfilePos !== -1 ? childUriPath.substring(slashAfterProfilePos) : childUriPath;
        this.fullPath = childPath;
        this.resourceUri = parentUri.with({
            path: childUriPath,
        });
        this.label = path.posix.basename(this.fullPath);
        this.tooltip = USSUtils.injectAdditionalDataToTooltip(this, childPath);
        if (!SharedContext.isUssDirectory(this)) {
            this.command.arguments = [this.resourceUri];
            return;
        }

        if (this.children.length > 0) {
            this.children.forEach((c) => {
                (c as ZoweUSSNode).renameChild(this.resourceUri);
            });
        }
    }

    /**
     * Helper method to change the UI node names in one go
     * @param newFullPath string
     */
    public async rename(newFullPath: string): Promise<zosfiles.IZosFilesResponse> {
        ZoweLogger.trace("ZoweUSSNode.rename called.");
        const profilePathPrefix = `/${this.profile.name}`;
        const normalizedNewFullPath = newFullPath.startsWith(`${profilePathPrefix}/`) ? newFullPath.substring(profilePathPrefix.length) : newFullPath;

        const oldUri =
            this.resourceUri?.with({ query: "" }) ??
            vscode.Uri.from({
                scheme: ZoweScheme.USS,
                path: path.posix.join("/", this.profile.name, this.fullPath),
            });
        const newUri = oldUri.with({
            path: path.posix.join("/", this.profile.name, normalizedNewFullPath),
            query: "",
        });

        try {
            await vscode.workspace.fs.rename(oldUri, newUri, { overwrite: false });
        } catch (err: any) {
            if (err instanceof vscode.FileSystemError && err.code === "FileExists") {
                const parent = UssFSProvider.instance.lookupParentDirectory(newUri);
                parent.entries.delete(path.posix.basename(newUri.path));
                await vscode.workspace.fs.rename(oldUri, newUri, { overwrite: false });
            } else {
                throw err;
            }
        }

        this.fullPath = normalizedNewFullPath;
        this.resourceUri = newUri;
        this.label = path.posix.basename(normalizedNewFullPath);
        this.tooltip = USSUtils.injectAdditionalDataToTooltip(this, normalizedNewFullPath);
        // Update the full path of any children already loaded locally
        if (this.children.length > 0) {
            this.children.forEach((child) => {
                (child as ZoweUSSNode).renameChild(newUri);
            });
        }
        const providers = SharedTreeProviders.providers;
        providers.uss.refresh();
        return {
            success: true,
            commandResponse: null,
        };
    }

    /**
     * Reopens a file if it was closed (e.g. while it was being renamed).
     * @param hasClosedInstance
     */
    public async reopen(hasClosedInstance = false): Promise<void> {
        ZoweLogger.trace("ZoweUSSNode.reopen called.");
        if (!this.isFolder && (hasClosedInstance || (this.getEncoding()?.kind === "binary" && this.downloaded))) {
            await vscode.commands.executeCommand("vscode.open", this.resourceUri);
        }
    }

    /**
     * Helper method which sets an icon of node and initiates reloading of tree
     * @param iconPath
     */
    public setIcon(iconPath: vscode.IconPath): void {
        ZoweLogger.trace("ZoweUSSNode.setIcon called.");
        this.iconPath = iconPath;
        // Use nodeDataChanged instead of refreshElement to avoid collapsing the tree
        // refreshElement marks the node as dirty which triggers a full parent refresh
        SharedTreeProviders.providers.uss?.nodeDataChanged?.(this);
    }

    public async deleteUSSNode(ussFileProvider: Types.IZoweUSSTreeType, _filePath: string, cancelled: boolean = false): Promise<void> {
        ZoweLogger.trace("ZoweUSSNode.deleteUSSNode called.");
        if (cancelled) {
            Gui.showMessage(vscode.l10n.t("Delete action was cancelled."));
            return;
        }
        try {
            await vscode.workspace.fs.delete(this.resourceUri, { recursive: this.isFolder });
        } catch (err) {
            ZoweLogger.error(err);
            void handleError(err, (error) => {
                Gui.errorMessage(
                    vscode.l10n.t({
                        message: "Unable to delete node: {0}",
                        args: [error.message],
                        comment: ["Error message"],
                    })
                );
            });
            throw err;
        }

        Gui.showMessage(
            vscode.l10n.t({
                message: "The item {0} has been deleted.",
                args: [this.label.toString()],
                comment: ["Label"],
            })
        );

        // Remove node from the USS Favorites tree
        await ussFileProvider.removeFavorite(this);
        ussFileProvider.removeFileHistory(`[${this.getProfileName()}]: ${this.parentPath}/${this.label.toString()}`);
        const parent = this.getParent();
        parent.children = parent.children.filter((c) => c !== this);
        if (ussFileProvider.nodeDataChanged) {
            ussFileProvider.nodeDataChanged(parent);
        }

        const parentEquivNode = ussFileProvider.findEquivalentNode(parent, SharedContext.isFavorite(parent));

        if (parentEquivNode != null) {
            // Refresh the correct node (parent of node to delete) to reflect changes
            ussFileProvider.refreshElement(parentEquivNode);
        }

        if (this.resourceUri) {
            const nodePath = this.resourceUri.path;
            const tabsToClose = vscode.window.tabGroups.all
                .flatMap((group) => group.tabs)
                .filter((tab) => {
                    const uri = (tab.input as any)?.uri;
                    if (!uri) {
                        return false;
                    }
                    return uri.path === nodePath || uri.path.startsWith(nodePath + "/");
                });
            if (tabsToClose.length > 0) {
                await vscode.window.tabGroups.close(tabsToClose);
            }
        }
    }

    /**
     * Returns the [etag] for this node
     *
     * @returns {string}
     */
    public getEtag(): string {
        ZoweLogger.trace("ZoweUSSNode.getEtag called.");
        return this.etag;
    }

    /**
     * Getter for downloaded property
     *
     * @returns boolean
     */
    public get downloaded(): boolean {
        return this.downloadedInternal;
    }

    /**
     * Setter for downloaded property
     * @param value boolean
     */
    public set downloaded(value: boolean) {
        this.downloadedInternal = value;

        if (value) {
            this.downloadedTime = new Date();
            this.tooltip = USSUtils.injectAdditionalDataToTooltip(this, this.fullPath);
        }

        const icon = IconGenerator.getIconByNode(this);
        if (icon) {
            this.setIcon(icon.path);
        }
    }

    /**
     * Getter for folder type
     */
    public get isFolder(): boolean {
        // Match the start of the context value, so that suffixes such as favorites and symlinks are still folders
        return this.contextValue?.startsWith(Constants.USS_DIR_CONTEXT) ?? false;
    }

    /**
     * Downloads and displays a file in a text editor view
     *
     * @param {IZoweTreeNode} node
     */
    public async openUSS(forceDownload: boolean, _previewFile: boolean, ussFileProvider: Types.IZoweUSSTreeType): Promise<void> {
        ZoweLogger.trace("ZoweUSSNode.openUSS called.");
        const errorMsg = vscode.l10n.t("openUSS() called from invalid node.");
        switch (true) {
            // For opening favorited and non-favorited files
            case this.getParent().contextValue === Constants.FAV_PROFILE_CONTEXT:
                break;
            case SharedContext.isUssSession(this.getParent()):
                break;
            // Handle file path for files in directories and favorited directories
            case SharedContext.isUssDirectory(this.getParent()):
                break;
            default:
                Gui.errorMessage(errorMsg);
                throw Error(errorMsg);
        }

        await ussFileProvider.checkCurrentProfile(this);

        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            try {
                if (forceDownload) {
                    // if the encoding has changed, fetch the contents with the new encoding
                    await UssFSProvider.instance.fetchFileAtUri(this.resourceUri);
                    await vscode.commands.executeCommand("vscode.open", this.resourceUri);
                    await UssFSProvider.revertFileInEditor();
                } else {
                    await vscode.commands.executeCommand("vscode.open", this.resourceUri);
                }
                if (ussFileProvider) {
                    // Add document name to recently-opened files
                    ussFileProvider.addFileHistory(`[${this.getProfile().name}]: ${this.fullPath}`);
                    ussFileProvider.getTreeView().reveal(this, { select: true, focus: true, expand: false });
                }
            } catch (err) {
                await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Uss, profile: this.getProfile() });
                throw err;
            }
        }
    }

    /**
     * Refreshes the passed node with current mainframe data
     *
     * @param {ZoweUSSNode} node - The node which represents the file
     */
    // This is not a UI refresh.
    public async refreshUSS(): Promise<void> {
        ZoweLogger.trace("ZoweUSSNode.refreshUSS called.");
        const errorMsg = vscode.l10n.t("refreshUSS() called from invalid node.");
        switch (true) {
            case SharedContext.isUssDirectory(this.getParent()):
                break;
            // For favorited and non-favorited files
            case this.getParent().contextValue === Constants.FAV_PROFILE_CONTEXT:
            case SharedContext.isUssSession(this.getParent()):
                break;
            default:
                Gui.errorMessage(errorMsg);
                throw Error(errorMsg);
        }

        try {
            await UssFSProvider.instance.fetchFileAtUri(this.resourceUri);
            this.downloaded = true;
        } catch (err) {
            if (err instanceof Error && err.message.includes(vscode.l10n.t("not found"))) {
                ZoweLogger.warn(err.toString());
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Unable to find file: {0}",
                        args: [err.message],
                        comment: ["Error message"],
                    })
                );
            } else {
                await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Uss, profile: this.getProfile() });
            }
        }
    }

    /**
     * Pastes a subtree of files and folders into another location.
     *
     * @param rootPath The start/root path for pasting the file structure
     * @param tree The structure of files and folders to paste
     * @param ussApi The USS API to use for this operation
     */
    public async paste(
        destUri: vscode.Uri,
        uss: { tree: USSFileStructure.UssFileTree; api?: MainframeInteraction.IUss; options?: zosfiles.IUploadOptions; skippedLinks?: string[] }
    ): Promise<void> {
        ZoweLogger.trace("ZoweUSSNode.paste called.");
        if (!uss.api) {
            ZoweLogger.trace("\terror: paste called with invalid API");
            return;
        }
        const hasCopy = uss.api.copy != null;
        const hasUploadFromBuffer = uss.api.uploadFromBuffer != null;
        if (!uss.api.fileList || (!hasCopy && !hasUploadFromBuffer)) {
            throw new Error(vscode.l10n.t("Required API functions for pasting (fileList and copy/uploadFromBuffer) were not found."));
        }
        const localUri = vscode.Uri.from({
            scheme: ZoweScheme.USS,
            path: uss.tree.localUri.path,
            query: `tree=${encodeURIComponent(JSON.stringify(uss.tree))}`,
        });

        await UssFSProvider.instance.copy(localUri, destUri, {
            overwrite: true,
            skippedLinks: uss.skippedLinks,
        });
    }

    /**
     * Initializes paste action for a USS tree
     */
    public async pasteUssTree(): Promise<void> {
        ZoweLogger.trace("ZoweUSSNode.pasteUssTree called.");
        const clipboardContents = await vscode.env.clipboard.readText();
        if (clipboardContents == null || clipboardContents.length < 1) {
            return;
        }

        const prof = this.getProfile();
        try {
            const fileTreeToPaste: USSFileStructure.UssFileTree = JSON.parse(clipboardContents);
            const api = ZoweExplorerApiRegister.getUssApi(this.profile);

            const task: imperative.ITaskWithStatus = {
                percentComplete: 0,
                statusMessage: vscode.l10n.t("Uploading USS files..."),
                stageName: 0,
            };
            const options: zosfiles.IUploadOptions = {
                task,
                encoding: prof.profile?.encoding,
                responseTimeout: prof.profile?.responseTimeout,
            };

            const skippedLinks: string[] = [];
            for (const subnode of fileTreeToPaste.children) {
                await this.paste(
                    vscode.Uri.from({
                        scheme: ZoweScheme.USS,
                        path: `/${this.profile.name}${this.fullPath}`,
                    }),
                    { api, tree: subnode, options, skippedLinks }
                );
            }
            if (skippedLinks.length > 0) {
                const skipped = skippedLinks.join(", ");
                ZoweLogger.warn(`Skipped ${skippedLinks.length} symbolic link(s) while pasting: ${skipped}`);
                Gui.warningMessage(
                    vscode.l10n.t({
                        message: "Symbolic links inside pasted folders could not be copied and were skipped: {0}",
                        args: [skipped],
                        comment: ["List of skipped USS paths"],
                    })
                );
            }
        } catch (error) {
            await AuthUtils.errorHandling(error, {
                apiType: ZoweExplorerApiType.Uss,
                profile: this.getProfile(),
                scenario: vscode.l10n.t("Error uploading files"),
            });
        }
    }

    private async getUssFiles(profile: imperative.IProfileLoaded, keepRelative = false): Promise<zosfiles.IZosFilesResponse> {
        let response_list: zosfiles.IZosFilesResponse;
        const showHidden = SettingsConfig.getDirectValue<boolean>("zowe.files.showHiddenFiles");
        try {
            if (!ZoweExplorerApiRegister.getUssApi(profile).getSession(profile)) {
                ZoweLogger.warn(`[ZoweUSSNode.getUssFiles] Session undefined for profile ${profile.name}`);
                return { success: false, commandResponse: "Session is not defined for profile" };
            }
            if (SharedContext.isSession(this)) {
                response_list = await UssFSProvider.instance.listFiles(
                    profile,
                    SharedContext.isFavorite(this)
                        ? this.resourceUri
                        : this.resourceUri.with({
                              path: path.posix.join(this.resourceUri.path, this.fullPath),
                          })
                );
            } else {
                response_list = keepRelative
                    ? await UssFSProvider.instance.listFiles(profile, this.resourceUri, true)
                    : await UssFSProvider.instance.listFiles(profile, this.resourceUri);
            }
            return showHidden || keepRelative ? response_list : await USSUtils.filterHiddenFiles(response_list);
        } catch (error) {
            const updated = await AuthUtils.errorHandling(error, {
                apiType: ZoweExplorerApiType.Uss,
                profile: this.getProfile(),
                scenario: vscode.l10n.t("Retrieving response from USS list API"),
            });
            if (!updated) {
                this.dirty = false;
            }
            AuthUtils.syncSessionNode((prof) => ZoweExplorerApiRegister.getUssApi(prof), this.getSessionNode(), updated && this);
            return { success: false, commandResponse: null };
        }
    }
}
