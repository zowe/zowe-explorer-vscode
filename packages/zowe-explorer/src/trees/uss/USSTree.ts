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
    errorMessage,
    handleError,
    FsAbstractUtils,
    Gui,
    imperative,
    IZoweUSSTreeNode,
    PersistenceSchemaEnum,
    Types,
    Validation,
    ZosEncoding,
    ZoweExplorerApiType,
    ZoweScheme,
} from "@zowe/zowe-explorer-api";
import { UssFSProvider } from "./UssFSProvider";
import { Constants } from "../../configuration/Constants";
import { Profiles } from "../../configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { IconGenerator } from "../../icons/IconGenerator";
import { ZoweTreeProvider } from "../ZoweTreeProvider";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { ReadOnlyManagement } from "../../management/ReadOnlyManagement";
import { TreeViewUtils } from "../../utils/TreeViewUtils";
import { SharedContext } from "../shared/SharedContext";
import { SharedTreeProviders } from "../shared/SharedTreeProviders";
import { isDataTransfer, isPayload, SharedUtils } from "../shared/SharedUtils";
import { ZoweUSSNode } from "./ZoweUSSNode";
import { FilterDescriptor, FilterItem } from "../../management/FilterManagement";
import { AuthUtils } from "../../utils/AuthUtils";
import { SettingsConfig } from "../../configuration/SettingsConfig";

/**
 * A tree that contains nodes of sessions and USS Files
 *
 * @export
 * @class USSTree
 * @implements {vscode.TreeDataProvider}
 */
export class USSTree extends ZoweTreeProvider<IZoweUSSTreeNode> implements Types.IZoweUSSTreeType {
    public static readonly defaultDialogText: string = `$(plus) ${vscode.l10n.t("Create a new filter")}`;
    private static readonly persistenceSchema: PersistenceSchemaEnum = PersistenceSchemaEnum.USS;
    public mFavoriteSession: ZoweUSSNode;
    public mSessionNodes: IZoweUSSTreeNode[] = [];
    public mFavorites: IZoweUSSTreeNode[] = [];
    public lastOpened: Types.ZoweNodeInteraction = {};
    private treeView: vscode.TreeView<IZoweUSSTreeNode>;
    public copying: Promise<unknown>;

    // only support drag and drop ops within the USS tree at this point
    public dragMimeTypes: string[] = [];
    public dropMimeTypes: string[] = ["application/vnd.code.tree.zowe.uss.explorer"];

    private draggedNodes: Record<string, IZoweUSSTreeNode> = {};
    // The paths of the symlinks that were left in place during a crossLparMove
    private skippedMoveLinks: string[] = [];

    public constructor() {
        super(
            USSTree.persistenceSchema,
            new ZoweUSSNode({
                label: vscode.l10n.t("Favorites"),
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            })
        );
        this.mFavoriteSession.contextValue = Constants.FAVORITE_CONTEXT;
        const icon = IconGenerator.getIconByNode(this.mFavoriteSession);
        if (icon) {
            this.mFavoriteSession.iconPath = icon.path;
        }
        this.mSessionNodes = [this.mFavoriteSession as IZoweUSSTreeNode];
        this.treeView = Gui.createTreeView<IZoweUSSTreeNode>("zowe.uss.explorer", {
            treeDataProvider: this,
            dragAndDropController: this,
            canSelectMany: true,
        });
    }

    public handleDrag(source: IZoweUSSTreeNode[], dataTransfer: vscode.DataTransfer, _token: vscode.CancellationToken): void {
        const items = [];
        for (const srcItem of source) {
            this.draggedNodes[srcItem.resourceUri.path] = srcItem;
            items.push({
                label: srcItem.label,
                uri: srcItem.resourceUri,
            });
        }
        dataTransfer.set("application/vnd.code.tree.zowe.uss.explorer", new vscode.DataTransferItem(items));
    }

    private async crossLparMove(sourceNode: IZoweUSSTreeNode, sourceUri: vscode.Uri, destUri: vscode.Uri, recursiveCall?: boolean): Promise<boolean> {
        const destinationInfo = FsAbstractUtils.getInfoForUri(destUri, Profiles.getInstance());

        // Links are left in place, as a link cannot be created on the other system
        if (SharedContext.isSymlink(sourceNode)) {
            this.skippedMoveLinks.push(sourceNode.fullPath);
            return;
        }

        if (SharedContext.isUssDirectory(sourceNode)) {
            if (!UssFSProvider.instance.exists(destUri)) {
                // create directory on remote FS
                try {
                    await ZoweExplorerApiRegister.getUssApi(destinationInfo.profile).create(
                        destUri.path.substring(destinationInfo.slashAfterProfilePos),
                        "directory"
                    );
                } catch (err) {
                    // The directory might already exist. Ignore the error and try to move files
                }
                // create directory entry in local FS
                UssFSProvider.instance.createParentDirectories(destUri);
                UssFSProvider.instance.createLocalDirectory(destUri);
            }
            const children = await sourceNode.getChildren();
            let allMoved = true;
            for (const childNode of children) {
                // move any files within the folder to the destination
                const moved = await this.crossLparMove(
                    childNode,
                    sourceUri.with({
                        path: path.posix.join(sourceUri.path, childNode.label as string),
                    }),
                    destUri.with({
                        path: path.posix.join(destUri.path, childNode.label as string),
                    }),
                    true
                );
                allMoved &&= moved;
            }
            // Deleting the source directory would lose anything that failed to move, so keep it
            if (!allMoved) {
                Gui.errorMessage(
                    vscode.l10n.t(
                        "{0} was not deleted because some of its contents could not be moved.",
                        sourceUri.path.substring(sourceUri.path.indexOf("/", 1))
                    )
                );
                return false;
            }
            try {
                await vscode.workspace.fs.delete(sourceUri, { recursive: true });
            } catch (err) {
                Gui.errorMessage(
                    vscode.l10n.t("Failed to move file {0}: {1}", sourceUri.path.substring(sourceUri.path.indexOf("/", 1)), err.message)
                );
                return false;
            }
            return true;
        } else {
            // create a file on the remote system for writing
            try {
                await ZoweExplorerApiRegister.getUssApi(destinationInfo.profile).create(
                    destUri.path.substring(destinationInfo.slashAfterProfilePos),
                    "file"
                );
            } catch (err) {
                // The file might already exist. Ignore the error and try to write it to the LPAR
            }
            // read the contents from the source LPAR
            const contents = await UssFSProvider.instance.readFile(sourceNode.resourceUri);
            // write the contents to the destination LPAR
            try {
                await UssFSProvider.instance.writeFile(
                    destUri.with({
                        query: "forceUpload=true",
                    }),
                    contents,
                    { create: true, overwrite: true, noStatusMsg: true }
                );
            } catch (err) {
                // If the write fails, we cannot move to the next file.
                void handleError(err, (error) => {
                    Gui.errorMessage(
                        vscode.l10n.t("Failed to move file {0}: {1}", destUri.path.substring(destinationInfo.slashAfterProfilePos), error.message)
                    );
                });
                return false;
            }

            if (!recursiveCall) {
                // Delete any files from the selection on the source LPAR
                await vscode.workspace.fs.delete(sourceNode.resourceUri, { recursive: false });
            }
            return true;
        }
    }

    public async handleDrop(targetNode: any, dataTransfer: any, _token: vscode.CancellationToken): Promise<void> {
        let effectiveDataTransfer: any = dataTransfer;
        let resolvedTargetNode: any = targetNode;

        if (isDataTransfer(targetNode) && !isDataTransfer(dataTransfer)) {
            effectiveDataTransfer = targetNode;
            resolvedTargetNode = dataTransfer;
        } else if (!isDataTransfer(dataTransfer) && isPayload(targetNode)) {
            effectiveDataTransfer = { get: (_m: string) => targetNode };
            resolvedTargetNode = dataTransfer;
        } else if (!isDataTransfer(dataTransfer) && isPayload(dataTransfer)) {
            effectiveDataTransfer = { get: (_m: string) => dataTransfer };
            resolvedTargetNode = targetNode;
        }

        // Read dropped items defensively
        let droppedItems: any = null;
        if (effectiveDataTransfer && typeof effectiveDataTransfer.get === "function") {
            try {
                droppedItems = effectiveDataTransfer.get("application/vnd.code.tree.zowe.uss.explorer");
            } catch {
                droppedItems = null;
            }
        } else if (effectiveDataTransfer && Array.isArray(effectiveDataTransfer.value)) {
            droppedItems = { value: effectiveDataTransfer.value };
        }

        if (!droppedItems || !Array.isArray(droppedItems.value)) {
            return;
        }
        if (!resolvedTargetNode || !resolvedTargetNode.fullPath) {
            return;
        }

        if (!resolvedTargetNode.fullPath.includes("\\") && !resolvedTargetNode.fullPath.includes("/")) {
            Gui.errorMessage(vscode.l10n.t("You must specify a directory before moving."));
            this.draggedNodes = {};
            return;
        }

        // If resolvedTargetNode is a file node, use its parent directory as target
        let target = resolvedTargetNode;
        if (!SharedContext.isUssDirectory(target)) {
            target = target.getParent() as IZoweUSSTreeNode;
        }

        // Helper to find the dragged node when keys differ (profile prefix, etc.)
        const findDraggedNode = (itemUri: { path: string }, label?: string): IZoweUSSTreeNode => {
            const node = this.draggedNodes && this.draggedNodes[itemUri.path];
            if (node) {
                return node;
            }
            const nodes = Object.values(this.draggedNodes || {});
            for (const n of nodes) {
                try {
                    const rpath = n?.resourceUri?.path;
                    if (rpath === itemUri.path) {
                        return n;
                    }
                    if (typeof rpath === "string" && rpath.endsWith(itemUri.path)) {
                        return n;
                    }
                    const nlabel = SharedUtils.getNodeProperty(n, "label");
                    if (label && nlabel === label) {
                        return n;
                    }
                } catch {
                    // ignore malformed entries
                }
            }
            return undefined;
        };

        // Run per-item validation and bail on first violation.
        for (const item of droppedItems.value) {
            const node = findDraggedNode(item.uri, item.label);
            if (!node) {
                // If we cannot locate the node, continue to the next item
                continue;
            }

            // If the dragged node is the same object as the target (drop onto itself), block it:
            // - exact same node object
            // - OR same normalized fullPath (safety)
            if (node === resolvedTargetNode) {
                Gui.errorMessage(vscode.l10n.t(SharedUtils.ERROR_SAME_OBJECT_DROP));
                this.draggedNodes = {};
                return;
            }
            if (node.fullPath && resolvedTargetNode.fullPath) {
                // If target is inside the source node (dropping a folder into its own descendant), block it
                const srcPath = node.fullPath.replace(/\\/g, "/").replace(/\/+$/, "");
                const tgtPath = resolvedTargetNode.fullPath.replace(/\\/g, "/").replace(/\/+$/, "");
                if (tgtPath === srcPath || tgtPath.startsWith(srcPath + "/")) {
                    Gui.errorMessage(vscode.l10n.t(SharedUtils.ERROR_SAME_OBJECT_DROP));
                    this.draggedNodes = {};
                    return;
                }
            }

            // Skip nodes that are direct children of the target node
            if (node.getParent() === target) {
                continue;
            }

            const nodeLabel = SharedUtils.getNodeProperty(node, "label") || (item.label as string);

            // If source is a directory and a child with same name already exists in target, block.
            if (SharedContext.isUssDirectory(node)) {
                const targetChildren = await target.getChildren();
                const tgtNames = targetChildren.map((c: any) => SharedUtils.getNodeProperty(c, "label")).filter(Boolean);
                if (SharedUtils.hasNameCollision([nodeLabel], tgtNames)) {
                    Gui.errorMessage(vscode.l10n.t(SharedUtils.ERROR_SAME_OBJECT_DROP));
                    this.draggedNodes = {};
                    return;
                }
            }

            // Check for same-object by comparing normalized USS paths (ignoring profile)
            if (SharedUtils.isLikelySameUssObjectByUris(node, resolvedTargetNode, nodeLabel)) {
                Gui.errorMessage(vscode.l10n.t(SharedUtils.ERROR_SAME_OBJECT_DROP));
                this.draggedNodes = {};
                return;
            }

            // A move deletes the source and creates the destination, so neither can be read-only
            const destUri = vscode.Uri.from({
                scheme: ZoweScheme.USS,
                path: path.posix.join("/", target.getProfile().name, target.fullPath, nodeLabel),
            });
            if (
                (await ReadOnlyManagement.showErrorIfReadOnly(node.resourceUri)) ||
                (await ReadOnlyManagement.showErrorIfReadOnly(destUri, { checkParent: true }))
            ) {
                this.draggedNodes = {};
                return;
            }
        }

        // Proceed with the moves if validation passed for all relevant items.
        const movingMsg = Gui.setStatusBarMessage(`$(sync~spin) ${vscode.l10n.t("Moving USS files...")}`);
        const parentsToUpdate = new Set<IZoweUSSTreeNode>();
        this.skippedMoveLinks = [];

        for (const item of droppedItems.value) {
            const node = findDraggedNode(item.uri, item.label);
            if (!node) {
                continue;
            }
            if (node.getParent() === target) {
                continue;
            }

            const nodeLabel = SharedUtils.getNodeProperty(node, "label") || (item.label as string);
            const newUriForNode = vscode.Uri.from({
                scheme: ZoweScheme.USS,
                path: path.posix.join("/", target.getProfile().name, target.fullPath, nodeLabel),
            });
            const prof = node.getProfile();
            const getUssApi = (ZoweExplorerApiRegister as any)?.getUssApi;
            const hasMoveApi = typeof getUssApi === "function" && getUssApi(prof) && getUssApi(prof).move != null;

            if (target.getProfile() !== prof || !hasMoveApi) {
                await this.crossLparMove(node, node.resourceUri, newUriForNode);
            } else if (await UssFSProvider.instance.move(node.resourceUri, newUriForNode)) {
                const oldParent = node.getParent() as IZoweUSSTreeNode;
                oldParent.children = oldParent.children.filter((c: any) => c !== node);
                node.resourceUri = newUriForNode;
            }
            parentsToUpdate.add(node.getParent() as IZoweUSSTreeNode);
        }

        for (const parent of parentsToUpdate) {
            this.refreshElement(parent);
        }

        if (this.skippedMoveLinks.length > 0) {
            const skipped = this.skippedMoveLinks.join(", ");
            ZoweLogger.warn(`Left ${this.skippedMoveLinks.length} symbolic link(s) in place while moving: ${skipped}`);
            Gui.warningMessage(
                vscode.l10n.t({
                    message: "Symbolic links cannot be moved to another system and were left in place: {0}",
                    args: [skipped],
                    comment: ["List of USS paths left in place"],
                })
            );
            this.skippedMoveLinks = [];
        }
        this.refreshElement(target);
        movingMsg.dispose();
        this.draggedNodes = {};
    }

    /**
     * Method for renaming a USS Node. This could be a Favorite Node
     *
     * @param originalNode
     * @param {string} filePath
     */
    public async rename(originalNode: IZoweUSSTreeNode): Promise<void> {
        ZoweLogger.trace("USSTree.rename called.");
        await Profiles.getInstance().checkCurrentProfile(originalNode.getProfile(), originalNode);
        if (await TreeViewUtils.errorForUnsavedResource(originalNode)) {
            return;
        }
        if (await ReadOnlyManagement.showErrorIfReadOnly(originalNode.resourceUri)) {
            return;
        }

        const nodeType = SharedContext.isFolder(originalNode) ? "folder" : "file";
        const parentPath = path.dirname(originalNode.fullPath);

        const loadedNodes = await this.getAllLoadedItems();
        const options: vscode.InputBoxOptions = {
            prompt: vscode.l10n.t({
                message: "Enter a new name for the {0}",
                args: [nodeType],
                comment: ["Node type"],
            }),
            value: originalNode.label.toString().replace(/^\[.+\]:\s/, ""),
            ignoreFocusOut: true,
            validateInput: (value) => this.checkDuplicateLabel(parentPath + value, loadedNodes),
        };
        const oldName = originalNode.label.toString().replace(/^\[.+\]:\s/, "");
        const newName = await Gui.showInputBox(options);
        if (newName && parentPath + newName !== originalNode.fullPath) {
            try {
                const newNamePath = path.posix.join(parentPath, newName);

                const favDescendant = SharedContext.isFavoriteDescendant(originalNode);
                const originalInFavorites = SharedContext.isFavorite(originalNode) || favDescendant;

                const equivalentNode = this.findEquivalentNode(originalNode, originalInFavorites);

                // Use the node implementation to do the actual rename operation
                await originalNode.rename(newNamePath);

                if (equivalentNode != null) {
                    if (originalInFavorites) {
                        // this is a non-favorited node: refresh parent
                        SharedTreeProviders.uss.refreshElement(equivalentNode.getParent());
                    } else {
                        const nodeParent = equivalentNode.getParent();
                        if (
                            (SharedContext.isFavorite(nodeParent) || SharedContext.isFavoriteDescendant(nodeParent)) &&
                            SharedContext.isUssDirectory(nodeParent)
                        ) {
                            // parent folder is favorited; refresh element
                            this.refreshElement(nodeParent as ZoweUSSNode);
                        } else {
                            // equivalent node is favorited and not a descendant
                            equivalentNode.fullPath = originalNode.fullPath;
                            equivalentNode.label = originalNode.label;
                            equivalentNode.resourceUri = originalNode.resourceUri;
                            equivalentNode.tooltip = originalNode.tooltip;
                            if (nodeType === "folder" && equivalentNode.children.length > 0) {
                                equivalentNode.children.forEach((child) => {
                                    (child as ZoweUSSNode).renameChild(equivalentNode.resourceUri);
                                });
                            }
                        }
                    }
                }

                // only reassign a command for renamed file nodes
                if (!SharedContext.isUssDirectory(originalNode)) {
                    originalNode.command.arguments = [originalNode.resourceUri];
                }
                this.mOnDidChangeTreeData.fire();
                this.updateFavorites();

                // Restore focus to the renamed node and show confirmation message
                // Use setImmediate to allow tree to refresh before revealing
                setImmediate(() => {
                    Promise.resolve(this.getTreeView().reveal(originalNode, { select: true, focus: true })).catch((revealErr) => {
                        // If reveal fails, just log it - the rename was still successful
                        ZoweLogger.warn(`Could not reveal renamed node: ${errorMessage(revealErr)}`);
                    });
                });
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "{0} renamed from {1} to {2}",
                        args: [nodeType === "folder" ? "Directory" : "File", oldName, newName],
                        comment: ["Node type", "Old name", "New name"],
                    })
                );
            } catch (err) {
                await handleError(err, async (error) => {
                    await AuthUtils.errorHandling(error, {
                        apiType: ZoweExplorerApiType.Uss,
                        profile: originalNode.getProfile(),
                        scenario: vscode.l10n.t("Unable to rename node:"),
                    });
                });
                throw err;
            }
        }
    }

    public checkDuplicateLabel(newFullPath: string, nodesToCheck: IZoweUSSTreeNode[]): string {
        ZoweLogger.trace("USSTree.checkDuplicateLabel called.");
        for (const node of nodesToCheck) {
            const nodeType = SharedContext.isFolder(node) ? "folder" : "file";
            if (newFullPath === node.fullPath.trim()) {
                return vscode.l10n.t({
                    message: "A {0} already exists with this name. Please choose a different name.",
                    args: [nodeType],
                    comment: ["Node type"],
                });
            }
        }
        return null;
    }

    public open(_node: IZoweUSSTreeNode, _preview: boolean): void {
        throw new Error("Method not implemented.");
    }
    public copy(_node: IZoweUSSTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public paste(_node: IZoweUSSTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public delete(_node: IZoweUSSTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public saveFile(_document: vscode.TextDocument): void {
        throw new Error("Method not implemented.");
    }
    public refreshPS(_node: IZoweUSSTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public uploadDialog(_node: IZoweUSSTreeNode): void {
        throw new Error("Method not implemented.");
    }

    /**
     * Finds the equivalent node as a favorite.
     * Used to ensure functions like delete, rename are synced between non-favorite nodes and their favorite equivalents.
     * This will also find the node if it is a child of a favorite and has been loaded.
     *
     * @param node
     */
    public findFavoritedNode(node: IZoweUSSTreeNode): IZoweUSSTreeNode {
        ZoweLogger.trace("USSTree.findFavoriteNode called.");
        let matchingNodeInFavs: IZoweUSSTreeNode;
        // Get node's profile node in favorites
        const profileName = node.getProfileName();
        const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
        if (profileNodeInFavorites) {
            matchingNodeInFavs = this.findMatchInLoadedChildren(profileNodeInFavorites, node.fullPath);
        }
        return matchingNodeInFavs;
    }

    /**
     * Finds the equivalent node not as a favorite
     *
     * @param node The favorited node you want to find the non-favorite equivalent for.
     */
    public findNonFavoritedNode(node: IZoweUSSTreeNode): IZoweUSSTreeNode {
        ZoweLogger.trace("USSTree.findNonFavoriteNode called.");
        let matchingNode: IZoweUSSTreeNode;
        const profileName = node.getProfileName();
        const sessionNode = this.mSessionNodes.find((session) => session.getProfileName() === profileName);
        if (sessionNode) {
            matchingNode = this.findMatchInLoadedChildren(sessionNode, node.fullPath);
        }
        return matchingNode;
    }

    /**
     * Finds the equivalent node based on whether the passed node is a favorite.
     * @param node
     */
    public findEquivalentNode(node: IZoweUSSTreeNode, isFavorite: boolean): IZoweUSSTreeNode {
        ZoweLogger.trace("USSTree.findEquivalentNode called.");
        return isFavorite ? this.findNonFavoritedNode(node) : this.findFavoritedNode(node);
    }

    /**
     * Renames a node from the favorites list
     * @deprecated No longer used as more info is now needed during the rename operation.

     * @param node
     */
    public async renameFavorite(node: IZoweUSSTreeNode, newNamePath: string): Promise<void> {
        ZoweLogger.trace("USSTree.renameFavorite called.");
        const matchingNode: IZoweUSSTreeNode = this.findFavoritedNode(node);
        if (matchingNode) {
            await matchingNode.rename(newNamePath);
            this.refreshElement(this.mFavoriteSession); // Needed in case the node appears multiple times in Favorites (e.g. as child, grandchild)
        }
    }

    /**
     * Returns the tree view for the current USSTree
     *
     * @returns {vscode.TreeView<ZoweUSSNode>}
     */
    public getTreeView(): vscode.TreeView<IZoweUSSTreeNode> {
        ZoweLogger.trace("USSTree.getTreeView called.");
        return this.treeView;
    }

    /**
     * Takes argument of type IZoweUSSTreeNode and retrieves all of the first level children
     *
     * @param {IZoweUSSTreeNode} [element] - Optional parameter; if not passed, returns root session nodes
     * @returns {IZoweUSSTreeNode[] | Promise<IZoweUSSTreeNode[]>}
     */
    public async getChildren(element?: IZoweUSSTreeNode | undefined): Promise<IZoweUSSTreeNode[]> {
        ZoweLogger.trace("USSTree.getChildren called.");
        if (element) {
            if (SharedContext.isFavoriteContext(element)) {
                return this.mFavorites;
            }
            if (element.contextValue && element.contextValue === Constants.FAV_PROFILE_CONTEXT) {
                const favsForProfile = await this.loadProfilesForFavorites(this.log, element);
                return favsForProfile;
            }
            const prevDescription = element.description;
            const children = await element.getChildren();
            if (element.description !== prevDescription) {
                this.nodeDataChanged(element);
            }
            return children;
        }
        return this.mSessionNodes;
    }

    /**
     * Adds a single session to the tree
     * @param profile the profile to add to the tree
     */
    public async addSingleSession(profile: imperative.IProfileLoaded): Promise<void> {
        ZoweLogger.trace("USSTree.addSingleSession called.");
        if (profile) {
            // If session is already added, do nothing
            if (this.mSessionNodes.find((tNode) => tNode.label.toString() === profile.name)) {
                return;
            }
            // If there is no API registered for the profile type, do nothing
            if (!ZoweExplorerApiRegister.getInstance().registeredUssApiTypes().includes(profile.type)) {
                ZoweLogger.warn(`USS API is not registered for profile type ${profile.type}, skipping ${profile.name}`);
                return;
            }
            // Uses loaded profile to create a session with the USS API
            let session: imperative.Session;
            try {
                session = ZoweExplorerApiRegister.getUssApi(profile).getSession();
            } catch (err) {
                if (err.toString().includes("hostname")) {
                    ZoweLogger.error(err);
                } else {
                    await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Uss, profile });
                }
            }
            // Creates ZoweNode to track new session and pushes it to mSessionNodes
            const node = new ZoweUSSNode({
                label: profile.name,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                session,
                profile,
                contextOverride: Constants.USS_SESSION_CONTEXT + Constants.TYPE_SUFFIX + profile.type,
            });
            await this.refreshHomeProfileContext(node);
            const icon = IconGenerator.getIconByNode(node);
            if (icon) {
                node.iconPath = icon.path;
            }
            node.dirty = true;
            this.mSessionNodes.push(node);
            this.mPersistence.addSession(profile.name);
        }
    }

    /**
     * Removes a session from the list in the uss files tree
     *
     * @param {IZoweUSSTreeNode} [node]
     */
    public deleteSession(node: IZoweUSSTreeNode, hideFromAllTrees?: boolean): void {
        ZoweLogger.trace("USSTree.deleteSession called.");
        super.deleteSession(node, hideFromAllTrees);
    }

    public async onDidChangeConfiguration(e: vscode.ConfigurationChangeEvent): Promise<void> {
        ZoweLogger.trace("USSTree.onDidChangeConfiguration called.");
        // Handle persistence setting changes
        if (e.affectsConfiguration(USSTree.persistenceSchema)) {
            const setting: any = {
                ...SettingsConfig.getDirectValue(USSTree.persistenceSchema),
            };
            if (!setting.persistence) {
                setting.favorites = [];
                setting.history = [];
                await SettingsConfig.setDirectValue(USSTree.persistenceSchema, setting);
            }
        }
        if (e.affectsConfiguration(Constants.SETTINGS_MAX_SEARCH_HISTORY)) {
            this.mPersistence.updateMaxSearchHistory();
        }
        // Handle showHiddenFiles setting changes - refresh the tree to show/hide hidden files
        if (e.affectsConfiguration("zowe.files.showHiddenFiles")) {
            ZoweLogger.debug("showHiddenFiles setting changed, refreshing USS tree");
            for (const sessionNode of this.mSessionNodes) {
                if (!sessionNode.contextValue.includes(Constants.FAVORITE_CONTEXT)) {
                    sessionNode.children = [];
                    sessionNode.dirty = true;
                }
            }
            for (const favProfile of this.mFavorites) {
                for (const child of favProfile.children) {
                    child.children = [];
                    child.dirty = true;
                }
            }
            this.refresh();
        }
    }

    /**
     * Adds a node to the USS favorites list
     *
     * @param {IZoweUSSTreeNode} node
     */
    public async addFavorite(node: IZoweUSSTreeNode): Promise<void> {
        ZoweLogger.trace("USSTree.addFavorite called.");
        let temp: ZoweUSSNode;
        const label = node.fullPath;
        // Get node's profile node in favorites
        const profileName = node.getProfileName();
        let profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
        if (profileNodeInFavorites === undefined) {
            // If favorite node for profile doesn't exist yet, create a new one for it
            profileNodeInFavorites = await this.createProfileNodeForFavs(profileName);
        }
        if (SharedContext.isUssSession(node)) {
            if (!node.fullPath) {
                this.refreshElement(this.mFavoriteSession);
                return;
            }

            // Favorite a USS search
            temp = new ZoweUSSNode({
                label,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: profileNodeInFavorites,
                session: node.getSession(),
                profile: node.getProfile(),
            });
            temp.fullPath = node.fullPath;
            await this.saveSearch(temp);
            temp.command = { command: "zowe.uss.fullPath", title: "", arguments: [temp] };
        } else {
            // Favorite USS files and directories
            temp = new ZoweUSSNode({
                label,
                collapsibleState: node.collapsibleState,
                parentNode: profileNodeInFavorites,
                session: node.getSession(),
                profile: node.getProfile(),
                parentPath: node.getParent().fullPath,
                isSymlink: SharedContext.isSymlink(node),
            });
            temp.resourceUri = node.resourceUri;
            temp.contextValue = SharedContext.asFavorite(temp);
            temp.description = path.dirname(label);
            if (SharedContext.isFavoriteTextOrBinary(temp)) {
                temp.command = node.command;
            }
        }
        const icon = IconGenerator.getIconByNode(temp);
        if (icon) {
            temp.iconPath = icon.path;
        }
        if (!profileNodeInFavorites.children.find((tempNode) => tempNode.fullPath.trim() === temp.fullPath.trim())) {
            profileNodeInFavorites.children.push(temp);
            SharedUtils.sortTreeItems(profileNodeInFavorites.children, Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX);
            SharedUtils.sortTreeItems(this.mFavorites, Constants.FAV_PROFILE_CONTEXT);
            this.updateFavorites();
            this.refreshElement(this.mFavoriteSession);
        }
    }

    /**
     * Adds a search node to the USS favorites list
     *
     * @param {IZoweUSSTreeNode} node
     */
    public async saveSearch(node: IZoweUSSTreeNode): Promise<void> {
        ZoweLogger.trace("USSTree.saveSearch called.");
        const fullPathLabel = node.fullPath;
        node.label = fullPathLabel;
        node.contextValue = Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX;
        await this.checkCurrentProfile(node);
    }

    /**
     * Removes a node from the favorites list
     *
     * @param {IZoweUSSTreeNode} node
     */
    public async removeFavorite(node: IZoweUSSTreeNode): Promise<void> {
        ZoweLogger.trace("USSTree.removeFavorite called.");
        // Get node's profile node in favorites
        const profileName = node.getProfileName();
        const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
        if (profileNodeInFavorites) {
            profileNodeInFavorites.children = profileNodeInFavorites.children?.filter(
                (temp) => !(temp.fullPath === node.fullPath && temp.contextValue.startsWith(node.contextValue))
            );
            // Remove profile node from Favorites if it contains no more favorites.
            if (profileNodeInFavorites.children?.length < 1) {
                await this.removeFavProfile(profileName, false);
            }
        }
        this.updateFavorites();
        this.refreshElement(this.mFavoriteSession);
    }

    public updateFavorites(): void {
        ZoweLogger.trace("USSTree.upldateFavorites called.");
        const favoritesArray = [];
        this.mFavorites.forEach((profileNode) => {
            profileNode.children.forEach((fav) => {
                const symlinkMarker = SharedContext.isSymlink(fav) ? Constants.FAV_SYMLINK_MARKER : "";
                const favoriteEntry =
                    "[" + profileNode.label.toString() + "]: " + fav.fullPath + "{" + SharedContext.getBaseContext(fav) + "}" + symlinkMarker;
                favoritesArray.push(favoriteEntry);
            });
        });
        this.mPersistence.updateFavorites({ favorites: favoritesArray });
    }

    /**
     * Removes profile node from Favorites section
     * @param profileName Name of profile
     * @param userSelected True if the function is being called directly because the user selected to remove the profile from Favorites
     */
    public async removeFavProfile(profileName: string, userSelected: boolean): Promise<void> {
        ZoweLogger.trace("USSTree.removeFavProfile called.");
        // If user selected the "Remove profile from Favorites option", confirm they are okay with deleting all favorited items for that profile.
        let cancelled = false;
        if (userSelected) {
            const checkConfirmation = vscode.l10n.t({
                message: "This will remove all favorited USS items for profile {0}. Continue?",
                args: [profileName],
                comment: ["Profile name"],
            });
            const continueRemove = vscode.l10n.t("Continue");
            const selection = await Gui.warningMessage(checkConfirmation, {
                items: [continueRemove],
                vsCodeOpts: { modal: true },
            });
            if (!selection || selection === "Cancel") {
                cancelled = true;
            }
        }
        if (cancelled) {
            return;
        }

        // Remove favorited profile from UI
        this.mFavorites.forEach((favProfileNode) => {
            const favProfileLabel = favProfileNode.label?.toString();
            if (favProfileLabel === profileName) {
                this.mFavorites = this.mFavorites.filter((tempNode) => tempNode?.label.toString() !== favProfileLabel);
                favProfileNode.dirty = true;
                this.refresh();
            }
        });

        // Update the favorites in settings file
        this.updateFavorites();
    }

    /**
     * Fetches an array of all nodes loaded in the tree
     *
     */
    public async getAllLoadedItems(): Promise<IZoweUSSTreeNode[]> {
        ZoweLogger.trace("USSTree.getAllLoadedItems called.");
        ZoweLogger.debug(vscode.l10n.t("Prompting the user to choose a member from the filtered list"));
        const loadedNodes: IZoweUSSTreeNode[] = [];
        const sessions = await this.getChildren();

        // Add all data sets loaded in the tree to an array
        for (const session of sessions) {
            if (!session.contextValue.includes(Constants.FAVORITE_CONTEXT)) {
                const nodes = await session.getChildren();

                const checkForChildren = async (nodeToCheck: IZoweUSSTreeNode): Promise<void> => {
                    const children = nodeToCheck.children;
                    if (children.length !== 0) {
                        for (const child of children) {
                            await checkForChildren(child);
                        }
                    }
                    loadedNodes.push(nodeToCheck);
                };

                if (nodes) {
                    for (const node of nodes) {
                        await checkForChildren(node);
                    }
                }
            }
        }
        return loadedNodes;
    }

    /**
     * Filters by the directory above the current directory
     *
     * @param {IZoweUSSTreeNode} node - The session node
     * @returns {Promise<void>}
     */
    public async cdUp(node: IZoweUSSTreeNode): Promise<void> {
        ZoweLogger.trace("USSTree.cdUp called.");

        // Check if the path is a root path already
        if (node.fullPath === "/") {
            Gui.showMessage(vscode.l10n.t("You are already at the root directory."));
            return;
        }

        const parentPath = path.posix.dirname(node.fullPath);
        await this.filterBy(node, parentPath);
    }

    /**
     * Helper function to update the TreeView based on the provided path.
     *
     * @param {IZoweUSSTreeNode} node - The node to update
     * @param {string} filterPath - The path to filter by
     * @returns {Promise<void>}
     */
    private async updateTreeView(node: IZoweUSSTreeNode, filterPath: string, addHistory: boolean): Promise<void> {
        await AuthUtils.syncSessionNode((profile) => ZoweExplorerApiRegister.getUssApi(profile), node);
        const sanitizedPath = filterPath.replace(/\/{2,}/g, "/").replace(/(.+?)\/*$/, "$1");
        node.fullPath = sanitizedPath;
        const icon = IconGenerator.getIconByNode(node);
        if (icon) {
            node.iconPath = icon.path;
        }
        if (!SharedContext.isFavorite(node)) {
            node.description = sanitizedPath;
        }
        if (!SharedContext.isFilterFolder(node)) {
            node.contextValue += `_${Constants.FILTER_SEARCH}`;
        }
        node.dirty = true;
        if (addHistory) {
            this.addSearchHistory(sanitizedPath, node.getProfile());
        }
        await TreeViewUtils.expandNode(node, this);
        this.refresh();
    }

    /**
     * Prompts the user for a path, and populates the [TreeView]{@link vscode.TreeView} based on the path
     *
     * @param {IZoweUSSTreeNode} node - The session node
     * @returns {Promise<void>}
     */
    public async filterPrompt(node: IZoweUSSTreeNode): Promise<void> {
        ZoweLogger.trace("USSTree.filterPrompt called.");
        await this.checkCurrentProfile(node);
        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            let remotepath: string;
            if (SharedContext.isSessionNotFav(node)) {
                ZoweLogger.debug(vscode.l10n.t("Prompting the user for a USS path"));
                if (this.mPersistence.getSearchHistory(node.getProfile()).length > 0) {
                    const items: vscode.QuickPickItem[] = this.mPersistence
                        .getSearchHistory(node.getProfile())
                        .map((element) => new FilterItem({ text: element }));
                    const historySeparator = this.mPersistence.getSearchHistorySeparator(node.getProfile());
                    const quickpick = Gui.createQuickPick();
                    quickpick.placeholder = vscode.l10n.t("Select a filter or type to create a new one");
                    quickpick.ignoreFocusOut = true;

                    // Callback updates the "Create a new filter" option as user types
                    quickpick.onDidChangeValue((value) => {
                        const trimmedValue = value.trim();
                        const createPick = trimmedValue
                            ? new FilterDescriptor(`$(plus) ${vscode.l10n.t("Create a new filter")}: "${value.trim()}"`)
                            : new FilterDescriptor(USSTree.defaultDialogText);
                        quickpick.items = [createPick, historySeparator, ...items];
                    });

                    const createPick = new FilterDescriptor(USSTree.defaultDialogText);
                    quickpick.items = [createPick, historySeparator, ...items];

                    quickpick.show();
                    const choice = await Gui.resolveQuickPick(quickpick);
                    quickpick.hide();
                    if (!choice) {
                        Gui.showMessage(vscode.l10n.t("No selection made. Operation cancelled."));
                        return;
                    }
                    if (choice instanceof FilterDescriptor) {
                        // If user typed something and selected "Create a new filter", use that input
                        if (quickpick.value && quickpick.value.trim()) {
                            remotepath = quickpick.value.trim();
                        } else {
                            // Fall back to input box if no text was entered
                            const options: vscode.InputBoxOptions = {
                                placeHolder: vscode.l10n.t("New filter"),
                                validateInput: (input: string) => (input.length > 0 ? null : vscode.l10n.t("Please enter a valid USS path.")),
                            };
                            remotepath = await Gui.showInputBox(options);
                            if (remotepath == null) {
                                return;
                            }
                        }
                    } else {
                        // User selected an existing filter - show input box with the filter pre-filled for editing
                        const options: vscode.InputBoxOptions = {
                            placeHolder: vscode.l10n.t("New filter"),
                            value: choice.label, // Pre-fill with the selected filter
                            validateInput: (input: string) => (input.length > 0 ? null : vscode.l10n.t("Please enter a valid USS path.")),
                        };
                        remotepath = await Gui.showInputBox(options);
                        if (remotepath == null) {
                            return;
                        }
                    }
                } else {
                    // No search history, use input box directly
                    const options: vscode.InputBoxOptions = {
                        placeHolder: vscode.l10n.t("New filter"),
                        validateInput: (input: string) => (input.length > 0 ? null : vscode.l10n.t("Please enter a valid USS path.")),
                    };
                    remotepath = await Gui.showInputBox(options);
                    if (remotepath == null) {
                        return;
                    }
                }
            } else {
                // executing search from saved search in favorites
                remotepath = node.label as string;
                // add the session if it doesn't already exist
                const profileName = node.getProfileName();
                await this.addSession({ sessionName: profileName });
                // grab the session and check to see if the session on the favorited node needs updated
                const nonFavNode = this.mSessionNodes.find((tempNode) => tempNode.getProfileName() === profileName);
                if (nonFavNode && (!node.getSession().ISession.user || !node.getSession().ISession.password)) {
                    node.getSession().ISession.user = nonFavNode.getSession().ISession.user;
                    node.getSession().ISession.password = nonFavNode.getSession().ISession.password;
                    node.getSession().ISession.base64EncodedAuth = nonFavNode.getSession().ISession.base64EncodedAuth;
                }
            }
            await this.updateTreeView(node, remotepath, true);
        }
    }

    /**
     * Populates the [TreeView]{@link vscode.TreeView} based on the path of the node selected to filter by
     *
     * @param {IZoweUSSTreeNode} node - The new node to filter by (can only be a directory)
     * @param {string} newPath - The new path to filter by
     * @returns {Promise<void>}
     */
    public async filterBy(node: IZoweUSSTreeNode, newPath: string): Promise<void> {
        ZoweLogger.trace("USSTree.filterBy called.");
        await this.checkCurrentProfile(node);
        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            const sessionNode = this.mSessionNodes.find((tempNode) => tempNode.getProfileName() === node.getProfileName());
            if (sessionNode) {
                await this.updateTreeView(sessionNode, newPath, false);
            }
        }
    }

    /**
     * Find profile node that matches specified profile name in a tree nodes array (e.g. this.mFavorites or this.mSessionNodes).
     * @param ussFileProvider - The array of tree nodes to search through (e.g. this.mFavorites)
     * @param profileName - The name of the profile you are looking for
     * @returns {IZoweUSSTreeNode | undefined} Returns matching profile node if found. Otherwise, returns undefined.
     */
    public findMatchingProfileInArray(ussFileProvider: IZoweUSSTreeNode[], profileName: string): IZoweUSSTreeNode | undefined {
        ZoweLogger.trace("USSTree.findMatchingProfileInArray called.");
        return ussFileProvider.find((treeNode) => treeNode.label === profileName);
    }

    /**
     * Creates and returns new profile node, and pushes it to mFavorites
     * @param profileName Name of profile
     * @param targetProfileType Optional profile type to filter creation
     * @returns {ZoweUSSNode}
     */
    public async createProfileNodeForFavs(profileName: string, targetProfileType?: string): Promise<ZoweUSSNode | null> {
        ZoweLogger.trace("USSTree.createProfileNodeForFavs called.");
        let favProfileNode: ZoweUSSNode;
        try {
            const profile = Profiles.getInstance().loadNamedProfile(profileName);
            if (targetProfileType && profile.type !== targetProfileType) {
                return null;
            }
            if (!ZoweExplorerApiRegister.getInstance().registeredUssApiTypes().includes(profile.type)) {
                return null;
            }
            favProfileNode = new ZoweUSSNode({
                label: profileName,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextOverride: Constants.FAV_PROFILE_CONTEXT,
                parentNode: this.mFavoriteSession,
                profile,
            });
        } catch (err) {
            void handleError(err, (error) => {
                ZoweLogger.warn(`Skipping creation of favorited profile. ${error.toString()}`);
            });
            return null;
        }

        if (await this.isGlobalProfileNode(favProfileNode)) {
            favProfileNode.contextValue += Constants.HOME_SUFFIX;
            const icon = IconGenerator.getIconByNode(favProfileNode);
            if (icon) {
                favProfileNode.iconPath = icon.path;
            }
        } else {
            favProfileNode.contextValue = Constants.USS_SESSION_CONTEXT;
            const icon = IconGenerator.getIconByNode(favProfileNode);
            if (icon) {
                favProfileNode.iconPath = icon.path;
            }
        }
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;
        this.mFavorites.push(favProfileNode);
        return favProfileNode;
    }

    /**
     * Initializes the Favorites tree based on favorites held in persistent store.
     * Includes creating profile nodes in Favorites, as well as profile-less child favorite nodes.
     * Profile loading only occurs in loadProfilesForFavorites when the profile node in Favorites is clicked on.
     * @param log
     */
    public async initializeFavorites(log: imperative.Logger): Promise<void> {
        ZoweLogger.trace("USSTree.initializeFavorites called.");
        this.log = log;
        ZoweLogger.debug(vscode.l10n.t("Initializing profiles with USS favorites."));
        await this.refreshFavorites();
    }

    public async refreshFavorites(profileType?: string): Promise<void> {
        const lines: string[] = this.mPersistence.readFavorites();
        if (lines.length === 0) {
            ZoweLogger.debug(vscode.l10n.t("No USS favorites found."));
            return;
        }

        const favorites = SharedUtils.parseFavorites(lines);
        for (const fav of favorites) {
            // The profile node used for grouping respective favorited items.
            // Create a node if it does not already exist in the Favorites array
            const favProfileNode =
                this.findMatchingProfileInArray(this.mFavorites, fav.profileName) ??
                (await this.createProfileNodeForFavs(fav.profileName, profileType));

            if (favProfileNode == null || fav.contextValue == null || favProfileNode.children.some((child) => child.fullPath === fav.label)) {
                continue;
            }

            // Initialize and attach favorited item nodes under their respective profile node in Favorites
            const favChildNode = this.initializeFavChildNodeForProfile(fav.label, fav.contextValue, favProfileNode, fav.isSymlink);
            favProfileNode.children.push(favChildNode);
        }
    }

    /**
     * Creates an individual favorites node to be added to the specified profile node in Favorites during activation.
     * This allows label and contextValue to be passed into these child nodes.
     * @param label The favorited file/folder's label
     * @param contextValue The favorited file/folder's context value
     * @param parentNode The profile node in this.mFavorites that the favorite belongs to
     * @param isSymlink Whether the favorited file/folder is a symbolic link
     * @returns IZoweUssTreeNode
     */
    public initializeFavChildNodeForProfile(label: string, context: string, parentNode: IZoweUSSTreeNode, isSymlink = false): ZoweUSSNode {
        ZoweLogger.trace("USSTree.initializeFavChildNodeForProfile called.");
        const profile = parentNode.getProfile();
        let node: ZoweUSSNode;
        switch (context) {
            case Constants.USS_DIR_CONTEXT:
                node = new ZoweUSSNode({
                    label,
                    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                    parentNode,
                    profile,
                    isSymlink,
                });
                node.description = path.dirname(label);
                break;
            case Constants.USS_SESSION_CONTEXT:
                node = new ZoweUSSNode({
                    label,
                    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                    contextOverride: Constants.USS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
                    parentNode,
                    profile,
                });
                node.fullPath = label;
                node.label = label;
                break;
            default:
                // assume context is "textFile"
                node = new ZoweUSSNode({
                    label,
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode,
                    profile,
                    isSymlink,
                });
                node.description = path.dirname(label);
                break;
        }
        node.contextValue = SharedContext.asFavorite(node);
        const icon = IconGenerator.getIconByNode(node);
        if (icon) {
            node.iconPath = icon.path;
        }
        return node;
    }

    /**
     * Loads profile for the profile node in Favorites that was clicked on, as well as for its children favorites.
     * @param log
     * @param parentNode
     */
    public async loadProfilesForFavorites(log: imperative.Logger, parentNode: IZoweUSSTreeNode): Promise<IZoweUSSTreeNode[] | ZoweUSSNode[]> {
        ZoweLogger.trace("USSTree.loadProfilesForFavorites called.");
        const profileName = parentNode.label as string;
        const updatedFavsForProfile: IZoweUSSTreeNode[] = [];
        let profile: imperative.IProfileLoaded;
        let session: imperative.Session;
        this.log = log;
        ZoweLogger.debug(
            vscode.l10n.t({
                message: "Loading profile: {0} for USS favorites",
                args: [profileName],
                comment: ["Profile name"],
            })
        );
        // Load profile for parent profile node in this.mFavorites array
        if (!parentNode.getProfile() || !parentNode.getSession()) {
            // If no profile/session yet, then add session and profile to parent profile node in this.mFavorites array:
            try {
                profile = Profiles.getInstance().loadNamedProfile(profileName);
                await Profiles.getInstance().checkCurrentProfile(profile, parentNode);
                if (Profiles.getInstance().validProfile === Validation.ValidationType.VALID || !SharedContext.isValidationEnabled(parentNode)) {
                    session = await ZoweExplorerApiRegister.getUssApi(profile).getSession();
                    parentNode.setProfileToChoice(profile);
                    parentNode.setSessionToChoice(session);
                } else {
                    const infoNode = new ZoweUSSNode({
                        label: vscode.l10n.t("You must authenticate to view favorites."),
                        collapsibleState: vscode.TreeItemCollapsibleState.None,
                        parentNode,
                        parentPath: parentNode.fullPath,
                        contextOverride: Constants.INFORMATION_CONTEXT,
                    });
                    return [infoNode];
                }
            } catch (error) {
                ZoweLogger.error(error);
                const errMessage: string = vscode.l10n.t({
                    message: `Error: You have Zowe USS favorites that refer to a non-existent profile named: {0}.
To resolve this, you can remove {0} from the Favorites section of Zowe Explorer's USS view.\n
Would you like to do this now?`,
                    args: [profileName, SharedUtils.getAppName()],
                    comment: ["Profile name"],
                });
                const btnLabelRemove = vscode.l10n.t("Remove");
                Gui.errorMessage(errMessage, {
                    items: [btnLabelRemove],
                    vsCodeOpts: { modal: true },
                }).then(async (selection) => {
                    if (selection === btnLabelRemove) {
                        await this.removeFavProfile(profileName, false);
                    }
                });
                return;
            }
        }
        profile = parentNode.getProfile();
        session = parentNode.getSession();
        // Pass loaded profile/session to the parent node's favorites children.
        const profileInFavs = this.findMatchingProfileInArray(this.mFavorites, profileName);
        const favsForProfile = profileInFavs.children;
        for (const favorite of favsForProfile) {
            // Seed a placeholder entry in the FS provider so the favorite has a backing resource.
            // These must be local-only operations: going through `vscode.workspace.fs` would upload
            // an empty file to the remote system, which fails without write access (and truncates the
            // file when the user does have access).
            if (!UssFSProvider.instance.exists(favorite.resourceUri)) {
                if (SharedContext.isUssDirectory(favorite)) {
                    UssFSProvider.instance.createParentDirectories(favorite.resourceUri);
                    UssFSProvider.instance.createLocalDirectory(favorite.resourceUri);
                } else if (SharedContext.isText(favorite) || SharedContext.isBinary(favorite)) {
                    UssFSProvider.instance.createParentDirectories(favorite.resourceUri);
                    UssFSProvider.instance.createEntry(favorite.resourceUri, "file");
                }
            }
            // If profile and session already exists for favorite node, add to updatedFavsForProfile and go to next array item
            if (favorite.getProfile() && favorite.getSession()) {
                updatedFavsForProfile.push(favorite);
                continue;
            }
            // If no profile/session for favorite node yet, then add session and profile to favorite node:
            favorite.setProfileToChoice(profile);
            favorite.setSessionToChoice(session);
            updatedFavsForProfile.push(favorite);
        }
        // This updates the profile node's children in the this.mFavorites array, as well.
        return updatedFavsForProfile;
    }

    public addFileHistory(criteria: string): void {
        ZoweLogger.trace("USSTree.addFileHistory called.");
        this.mPersistence.addFileHistory(criteria);
        this.refresh();
    }

    public getFileHistory(): string[] {
        ZoweLogger.trace("USSTree.getFileHistory called.");
        return this.mPersistence.getFileHistory();
    }

    public removeFileHistory(name: string): void {
        ZoweLogger.trace("USSTree.removeFileHistory called.");
        this.mPersistence.removeFileHistory(name);
    }

    public removeSearchHistory(name: string): void {
        ZoweLogger.trace("USSTree.removeSearchHistory called.");
        this.mPersistence.removeSearchHistory(name);
    }

    public removeSession(name: string): void {
        ZoweLogger.trace("USSTree.removeSession called.");
        this.mPersistence.removeSession(name);
    }

    public resetSearchHistory(): void {
        ZoweLogger.trace("USSTree.resetSearchHistory called.");
        this.mPersistence.resetSearchHistory();
    }

    public resetFileHistory(): void {
        ZoweLogger.trace("USSTree.resetFileHistory called.");
        this.mPersistence.resetFileHistory();
    }

    public getSessions(): string[] {
        ZoweLogger.trace("USSTree.getSessions called.");
        return this.mPersistence.getSessions();
    }

    public getFavorites(): string[] {
        ZoweLogger.trace("USSTree.getFavorites called.");
        return this.mPersistence.readFavorites();
    }

    /**
     * Opens a USS item & reveals it in the tree
     *
     */
    public async openItemFromPath(itemPath: string, sessionNode: IZoweUSSTreeNode): Promise<void> {
        ZoweLogger.trace("USSTree.openItemFromPath called.");
        // USS file was selected
        const nodePath = itemPath
            .substring(itemPath.indexOf("/") + 1)
            .trim()
            .split("/");
        const selectedNodeName = nodePath[nodePath.length - 1];

        // Update the tree filter & expand the tree
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        sessionNode.tooltip = sessionNode.fullPath = `/${nodePath.slice(0, nodePath.length - 1).join("/")}`;
        sessionNode.label = `${sessionNode.getProfileName()} [/${nodePath.join("/")}]`;
        sessionNode.dirty = true;
        this.addSearchHistory(`[${sessionNode.getProfileName()}]: /${nodePath.join("/")}`, sessionNode.getProfile());
        const children = await sessionNode.getChildren();

        // Reveal the searched item in the tree
        const selectedNode: IZoweUSSTreeNode = children.find((elt) => elt.label === selectedNodeName);
        if (selectedNode) {
            await selectedNode.openUSS(false, true, this);
        } else {
            Gui.showMessage(vscode.l10n.t("File does not exist. It may have been deleted."));
            this.removeFileHistory(`[${sessionNode.getProfileName()}]: ${itemPath}`);
        }
    }

    /**
     * Finds matching node by fullPath in the loaded descendants (i.e. children, grandchildren, etc.) of a parent node.
     * @param parentNode The node whose descendants are being searched through.
     * @param fullPath The fullPath used as the matching criteria.
     * @returns {IZoweUSSTreeNode}
     */
    protected findMatchInLoadedChildren(parentNode: IZoweUSSTreeNode, fullPath: string): IZoweUSSTreeNode {
        ZoweLogger.trace("USSTree.findMatchInLoadedChildren called.");
        // Is match direct child?
        const match = parentNode.children.find((child) => child.fullPath === fullPath);
        if (match === undefined) {
            // Is match contained within one of the children?
            for (const node of parentNode.children) {
                if (node.collapsibleState === vscode.TreeItemCollapsibleState.Collapsed) {
                    continue;
                }
                const isFullPathChild: boolean = SharedUtils.checkIfChildPath(node.fullPath, fullPath);
                if (isFullPathChild) {
                    return this.findMatchInLoadedChildren(node, fullPath);
                }
            }
        }
        return match;
    }

    public async openWithEncoding(node: IZoweUSSTreeNode, encoding?: ZosEncoding): Promise<void> {
        if (encoding == null) {
            const ussApi = ZoweExplorerApiRegister.getUssApi(node.getProfile());
            let taggedEncoding: string;
            if (ussApi.getTag != null) {
                taggedEncoding = await ussApi.getTag(node.fullPath);
            }
            encoding = await SharedUtils.promptForEncoding(node, taggedEncoding !== "untagged" ? taggedEncoding : undefined);
        }
        if (encoding !== undefined) {
            if (!(await FsAbstractUtils.confirmForUnsavedDoc(node.resourceUri))) {
                return;
            }
            await node.setEncoding(encoding);
            await node.openUSS(true, false, this);
        }
    }
}
