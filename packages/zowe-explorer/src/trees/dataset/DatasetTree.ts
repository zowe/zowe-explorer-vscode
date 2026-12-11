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
import dayjs from "dayjs";
import {
    Gui,
    handleError,
    Validation,
    imperative,
    IZoweDatasetTreeNode,
    PersistenceSchemaEnum,
    Types,
    IZoweTreeNode,
    Sorting,
    ZosEncoding,
    FsAbstractUtils,
    DatasetMatch,
    DsType,
    ZoweExplorerApiType,
    ZoweScheme,
    NavigationTreeItem,
} from "@zowe/zowe-explorer-api";
import { ZoweDatasetNode } from "./ZoweDatasetNode";
import { DatasetFSProvider } from "./DatasetFSProvider";
import { DatasetUtils } from "./DatasetUtils";
import { Constants } from "../../configuration/Constants";
import { Definitions } from "../../configuration/Definitions";
import { Profiles } from "../../configuration/Profiles";
import { SettingsConfig } from "../../configuration/SettingsConfig";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { IconGenerator } from "../../icons/IconGenerator";
import { ZoweTreeProvider } from "../ZoweTreeProvider";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { ReadOnlyManagement } from "../../management/ReadOnlyManagement";
import { TreeViewUtils } from "../../utils/TreeViewUtils";
import { SharedContext } from "../shared/SharedContext";
import { SharedUtils } from "../shared/SharedUtils";
import { FilterDescriptor, FilterItem } from "../../management/FilterManagement";
import { IconUtils } from "../../icons/IconUtils";
import { AuthUtils } from "../../utils/AuthUtils";
import { DataSetTemplates } from "./DatasetTemplates";
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import { ZowePersistentFilters } from "../../tools/ZowePersistentFilters";

/**
 * A tree that contains nodes of sessions and data sets
 *
 * @export
 * @class DatasetTree
 * @implements {vscode.TreeDataProvider}
 */
export class DatasetTree extends ZoweTreeProvider<IZoweDatasetTreeNode> implements Types.IZoweDatasetTreeType {
    private static readonly persistenceSchema: PersistenceSchemaEnum = PersistenceSchemaEnum.Dataset;
    private static readonly defaultDialogText: string = `$(plus) ${vscode.l10n.t(
        "Create a new filter. For example: HLQ.*, HLQ.aaa.bbb, HLQ.ccc.ddd(member)"
    )}`;
    public mFavoriteSession: ZoweDatasetNode;

    public mSessionNodes: IZoweDatasetTreeNode[] = [];
    public mFavorites: IZoweDatasetTreeNode[] = [];
    public lastOpened: Types.ZoweNodeInteraction = {};
    // public memberPattern: IZoweDatasetTreeNode[] = [];
    private treeView: vscode.TreeView<IZoweDatasetTreeNode>;

    public dragMimeTypes: string[] = [];
    public dropMimeTypes: string[] = ["application/vnd.code.tree.zowe.ds.explorer"];

    private draggedNodes: Record<string, IZoweDatasetTreeNode> = {};

    public constructor() {
        super(
            DatasetTree.persistenceSchema,
            new ZoweDatasetNode({
                label: vscode.l10n.t("Favorites"),
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            })
        );
        this.mFavoriteSession.contextValue = Constants.FAVORITE_CONTEXT;
        const icon = IconGenerator.getIconByNode(this.mFavoriteSession);
        if (icon) {
            this.mFavoriteSession.iconPath = icon.path;
        }
        this.mSessionNodes = [this.mFavoriteSession];
        this.treeView = Gui.createTreeView<IZoweDatasetTreeNode>("zowe.ds.explorer", {
            treeDataProvider: this,
            dragAndDropController: this,
            canSelectMany: true,
        });
    }

    public handleDrag(source: IZoweDatasetTreeNode[], dataTransfer: vscode.DataTransfer, _token: vscode.CancellationToken): void {
        const items = [];
        for (const srcItem of source) {
            this.draggedNodes[srcItem.resourceUri.path] = srcItem;
            items.push({
                label: srcItem.label,
                uri: srcItem.resourceUri,
            });
        }
        dataTransfer.set("application/vnd.code.tree.zowe.ds.explorer", new vscode.DataTransferItem(items));
    }

    private async crossLparMove(
        sourceNode: IZoweDatasetTreeNode,
        sourceUri: vscode.Uri,
        destUri: vscode.Uri,
        recursiveCall?: boolean
    ): Promise<boolean> {
        const destinationInfo = FsAbstractUtils.getInfoForUri(destUri, Profiles.getInstance());
        const sourceInfo = FsAbstractUtils.getInfoForUri(sourceUri, Profiles.getInstance());
        let dsname = destUri.path.substring(destinationInfo.slashAfterProfilePos + 1);
        if (SharedContext.isPds(sourceNode)) {
            if (!DatasetFSProvider.instance.exists(destUri)) {
                // find source PDS attributes and make destination PDS have same attributes
                const sourceAttributesResponse = await ZoweExplorerApiRegister.getMvsApi(sourceInfo.profile).dataSet(dsname, {
                    attributes: true,
                    responseTimeout: sourceInfo.profile?.profile?.responseTimeout,
                });
                const { dsname: dsnameSource, ...rest } = sourceAttributesResponse.apiResponse.items[0];
                // need to transform labels
                const transformedAttrs = (zosfiles.Copy as any).generateDatasetOptions({}, rest);
                const dataSetTypeEnum = zosfiles.CreateDataSetTypeEnum.DATA_SET_BLANK;
                // if alcunit is cyl, divide primary by 15 to get the number of cylinders
                const TRACKS_PER_CYLINDER = 15;
                const primary = Number(transformedAttrs.primary);
                if (!isNaN(primary) && primary > 0) {
                    transformedAttrs.primary = Math.ceil(primary / TRACKS_PER_CYLINDER);
                }
                // create a PDS on remote with the same attributes as source PDS
                try {
                    await ZoweExplorerApiRegister.getMvsApi(destinationInfo.profile).createDataSet(dataSetTypeEnum, dsname, transformedAttrs);
                } catch (err) {
                    if (err.errorCode?.toString() === "404" || err.errorCode?.toString() === "500") {
                        Gui.errorMessage(vscode.l10n.t("Failed to move {0}: {1}", dsname, err.message));
                        return false;
                    }
                    throw err;
                }
                // create directory entry in local
                DatasetFSProvider.instance.createDirectory(destUri);
            }
            const children = await sourceNode.getChildren();
            let allMoved = true;
            for (const childNode of children) {
                // move members within the folder to the destination
                if (SharedContext.isInformation(childNode)) {
                    continue;
                }
                const moved = await this.crossLparMove(
                    childNode,
                    sourceUri.with({
                        path: path.posix.join(sourceUri.path, childNode.getLabel() as string),
                    }),
                    destUri.with({
                        path: path.posix.join(destUri.path, childNode.getLabel() as string),
                    }),
                    true
                );
                allMoved &&= moved;
            }
            // Deleting the source PDS would lose any members that failed to move, so keep it
            if (!allMoved) {
                Gui.errorMessage(vscode.l10n.t("{0} was not deleted because some of its members could not be moved.", dsname));
                return false;
            }
            try {
                await vscode.workspace.fs.delete(sourceUri, { recursive: true });
            } catch (err) {
                Gui.errorMessage(vscode.l10n.t("Failed to move {0}: {1}", dsname, err.message));
                return false;
            }
            return true;
        } else {
            try {
                const entry = await DatasetFSProvider.instance.fetchDatasetAtUri(destUri);
                if (entry == null) {
                    if (SharedContext.isDsMember(sourceNode)) {
                        dsname =
                            path.posix.dirname(destUri.path.substring(destinationInfo.slashAfterProfilePos + 1)) +
                            "(" +
                            (sourceNode.getLabel() as string) +
                            ")";
                        await ZoweExplorerApiRegister.getMvsApi(destinationInfo.profile).createDataSetMember(dsname, {});
                    } else {
                        dsname = sourceNode.getLabel() as string;
                        await ZoweExplorerApiRegister.getMvsApi(destinationInfo.profile).createDataSet(
                            zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL,
                            dsname,
                            {}
                        );
                    }
                }
            } catch (err) {
                //file might already exist. Ignore the error and try to write it to lpar
                if (err.errorCode?.toString() === "404" || err.errorCode?.toString() === "500") {
                    Gui.errorMessage(vscode.l10n.t("Failed to move {0}: {1}", dsname, err.message));
                    return false;
                }
                throw err;
            }
            // read the contents from the source LPAR
            const contents = await DatasetFSProvider.instance.readFile(sourceNode.resourceUri);
            //write the contents to the destination LPAR
            try {
                const encodingInfo = await sourceNode.getEncoding();
                // If the encoding is binary, we need to force upload it as binary
                const queryString = `forceUpload=true${
                    encodingInfo?.kind === "binary" ? "&encoding=binary" : encodingInfo?.kind === "other" ? "&encoding=" + encodingInfo?.codepage : ""
                }`;
                await DatasetFSProvider.instance.writeFile(
                    destUri.with({
                        query: queryString,
                    }),
                    contents,
                    { create: true, overwrite: true }
                );
            } catch (err) {
                // If the write fails, we cannot move to the next file
                void handleError(err, (error) => {
                    Gui.errorMessage(vscode.l10n.t("Failed to move {0}: {1}", dsname, error.message));
                });
                return false;
            }

            if (!recursiveCall) {
                // Delete any files from the selection on the source LPAR
                await vscode.workspace.fs.delete(sourceNode.resourceUri, { recursive: false });
                //dialog message for successful move of pds and members
                Gui.infoMessage(vscode.l10n.t("Data set(s) moved successfully."));
            }
            return true;
        }
    }

    private async transferWithBackup(nodes: IZoweDatasetTreeNode[], target: IZoweDatasetTreeNode): Promise<void> {
        // The restore keeps the data set name, so the two profiles must not show the same data set
        for (const node of nodes) {
            if (await SharedUtils.isSamePhysicalDataset(node.getProfile(), target.getProfile(), node.getLabel() as string)) {
                Gui.errorMessage(vscode.l10n.t(SharedUtils.ERROR_SAME_OBJECT_DROP));
                return;
            }
        }
        if (await SharedUtils.transferWithBackup(nodes, target)) {
            for (const parent of new Set(nodes.map((node) => node.getParent()).filter(Boolean))) {
                this.refreshElement(parent as IZoweDatasetTreeNode);
            }
            this.refreshElement(target);
        }
    }

    public async handleDrop(
        targetNode: IZoweDatasetTreeNode | undefined,
        dataTransfer: vscode.DataTransfer,
        _token: vscode.CancellationToken
    ): Promise<void> {
        const droppedItems = dataTransfer.get("application/vnd.code.tree.zowe.ds.explorer");
        if (!droppedItems) {
            return;
        }

        let target = targetNode;
        if (!target) {
            return;
        } else if (SharedContext.isDsMember(target) || SharedContext.isInformation(target)) {
            // If node is member or says "No data sets/members found", use its parent as target
            target = target.getParent() as IZoweDatasetTreeNode;
        }

        // SSH profiles for different hosts: move or copy full data sets (VSAM included) with a backup archive
        const droppedNodes: IZoweDatasetTreeNode[] = droppedItems.value.map((item) => this.draggedNodes[item.uri.path]).filter(Boolean);
        if (
            SharedContext.isSession(target) &&
            droppedNodes.every((node) => SharedContext.isDs(node) || SharedContext.isPds(node) || SharedContext.isVsam(node)) &&
            SharedUtils.canTransferWithBackup(droppedNodes, target.getProfile())
        ) {
            await this.transferWithBackup(droppedNodes, target);
            this.draggedNodes = {};
            return;
        }

        // check each dropped node for same-object, member collision, and structure issues
        for (const item of droppedItems.value) {
            const node = this.draggedNodes[item.uri.path];
            if (!node) {
                continue;
            }
            const srcDsn = (SharedContext.isDsMember(node) ? node.getParent() : node).getLabel() as string;
            const tgtDsn = target.getLabel() as string;

            // 1. Same-object check
            if (tgtDsn === srcDsn && (await SharedUtils.isSamePhysicalDataset(node.getProfile(), target.getProfile(), srcDsn))) {
                Gui.errorMessage(vscode.l10n.t(SharedUtils.ERROR_SAME_OBJECT_DROP));
                return;
            }

            // 2. PDS member collision check (only if both are PDS)
            if (SharedContext.isPds(node) && SharedContext.isPds(target)) {
                const srcMembersResp = await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).allMembers(srcDsn, { attributes: true });
                const tgtMembersResp = await ZoweExplorerApiRegister.getMvsApi(target.getProfile()).allMembers(srcDsn, { attributes: true }); //using the same dsn, but checking against target

                const srcNames = (srcMembersResp.apiResponse?.items ?? []).map((m: { name: string }) => m.name).filter(Boolean);
                const tgtNames = (tgtMembersResp.apiResponse?.items ?? []).map((m: { name: string }) => m.name).filter(Boolean);

                if (SharedUtils.hasNameCollision(srcNames, tgtNames)) {
                    Gui.errorMessage(
                        vscode.l10n.t(
                            "Cannot move: One or more members already exist in the target PDS. Please resolve name collisions before moving."
                        )
                    );
                    return;
                }
            }

            // 3. Dataset structure checks
            if (SharedContext.isPds(target) && (SharedContext.isPds(node) || SharedContext.isDs(node))) {
                Gui.errorMessage(vscode.l10n.t("Cannot drop a sequential dataset or a partitioned dataset into another partitioned dataset."));
                return;
            }
            if ((SharedContext.isDsMember(node) || SharedContext.isPds(node)) && SharedContext.isDs(target)) {
                Gui.errorMessage(vscode.l10n.t("Cannot drop a partitioned dataset or member into a sequential dataset."));
                return;
            }
            if (SharedContext.isDsMember(node) && SharedContext.isSession(target)) {
                Gui.errorMessage(vscode.l10n.t("Cannot drop a dataset member into a profile node."));
                return;
            }
            const parent = target.getParent();
            if ((SharedContext.isPds(node) || SharedContext.isDs(node)) && parent && SharedContext.isPds(parent)) {
                const message = SharedContext.isPds(node)
                    ? "Cannot drop a partitioned dataset into another partitioned dataset."
                    : "Cannot drop a sequential dataset into a partitioned dataset.";
                Gui.errorMessage(vscode.l10n.t(message));
                return;
            }

            // 4. Read-only check: a move deletes the source and creates the destination, so neither can be read-only
            const destUri = vscode.Uri.from({
                scheme: ZoweScheme.DS,
                path: path.posix.join("/", target.resourceUri.path, SharedUtils.getNodeProperty(node, "label")),
            });
            if (
                (await ReadOnlyManagement.showErrorIfReadOnly(node.resourceUri)) ||
                (await ReadOnlyManagement.showErrorIfReadOnly(destUri, { checkParent: true }))
            ) {
                return;
            }
            // Moving a PDS deletes and creates each of its members, so every member must be writable in both places
            if (SharedContext.isPds(node)) {
                for (const member of await node.getChildren()) {
                    if (SharedContext.isInformation(member)) {
                        continue;
                    }
                    const memberName = member.getLabel() as string;
                    if (
                        (await ReadOnlyManagement.showErrorIfReadOnly(member.resourceUri)) ||
                        (await ReadOnlyManagement.showErrorIfReadOnly(destUri.with({ path: path.posix.join(destUri.path, memberName) })))
                    ) {
                        return;
                    }
                }
            }
        }

        // 5. Overwrite prompt (name collision only)
        const overwrite = await SharedUtils.handleDragAndDropOverwrite(target, this.draggedNodes);
        if (!overwrite) {
            return;
        }

        // 6. Move logic
        const movingMsg = Gui.setStatusBarMessage(`$(sync~spin) ${vscode.l10n.t("Moving MVS files...")}`);
        const parentsToUpdate = new Set<IZoweDatasetTreeNode>();

        // Actually perform the move for each item
        for (const item of droppedItems.value) {
            const node = this.draggedNodes[item.uri.path];
            const nodeParent = node.getParent();
            if (!node || nodeParent === target) {
                continue;
            }

            const nodeLabel = SharedUtils.getNodeProperty(node, "label");
            const newUriForNode = vscode.Uri.from({
                scheme: ZoweScheme.DS,
                path: path.posix.join("/", target.resourceUri.path, nodeLabel),
            });

            await this.crossLparMove(node, node.resourceUri, newUriForNode);

            if (nodeParent != null) {
                parentsToUpdate.add(nodeParent as IZoweDatasetTreeNode);
            }
        }
        // Refresh UI
        for (const parent of parentsToUpdate) {
            this.refreshElement(parent);
        }
        this.refreshElement(target);
        movingMsg.dispose();
        this.draggedNodes = {};
    }

    /**
     * Rename data set
     *
     * @export
     * @param node - The node
     */
    public async rename(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.rename called.");
        await Profiles.getInstance().checkCurrentProfile(node.getProfile(), node);
        if (await TreeViewUtils.errorForUnsavedResource(node)) {
            return;
        }
        if (await ReadOnlyManagement.showErrorIfReadOnly(node.resourceUri)) {
            return;
        }

        if (Profiles.getInstance().validProfile === Validation.ValidationType.VALID || !SharedContext.isValidationEnabled(node)) {
            return SharedContext.isDsMember(node) ? this.renameDataSetMember(node) : this.renameDataSet(node);
        }
    }

    public open(_node: IZoweDatasetTreeNode, _preview: boolean): void {
        throw new Error("Method not implemented.");
    }
    public copy(_node: IZoweDatasetTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public paste(_node: IZoweDatasetTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public delete(_node: IZoweDatasetTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public async saveSearch(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.saveSearch called.");
        await this.addFavorite(node);
    }
    public saveFile(_document: vscode.TextDocument): void {
        throw new Error("Method not implemented.");
    }
    public refreshPS(_node: IZoweDatasetTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public uploadDialog(_node: IZoweDatasetTreeNode): void {
        throw new Error("Method not implemented.");
    }
    public async filterPrompt(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.filterPrompt called.");
        await this.datasetFilterPrompt(node);
    }

    /**
     * Takes argument of type IZoweDatasetTreeNode and retrieves all of the first level children
     *
     * @param [element] - Optional parameter; if not passed, returns root session nodes
     * @returns {IZoweDatasetTreeNode[] | Promise<IZoweDatasetTreeNode[]>}
     */
    public async getChildren(element?: IZoweDatasetTreeNode | undefined): Promise<IZoweDatasetTreeNode[]> {
        ZoweLogger.trace("DatasetTree.getChildren called.");
        if (element) {
            if (SharedContext.isFavoriteContext(element)) {
                return this.mFavorites;
            }
            if (element.contextValue && element.contextValue === Constants.FAV_PROFILE_CONTEXT) {
                return this.loadProfilesForFavorites(this.log, element);
            }
            const prevDescription = element.description;
            const response = await element.getChildren(
                SettingsConfig.getDirectValue<number>(Constants.SETTINGS_DATASETS_PER_PAGE, Constants.DEFAULT_ITEMS_PER_PAGE) > 0
            );

            // If getChildren updated the parent node's description,
            // notify the tree view to re-render the parent node with the new description
            if (element.description !== prevDescription) {
                this.nodeDataChanged(element);
            }

            // For PDS nodes in the session tree, update member context to reflect their favorite status
            if (
                SharedContext.isPds(element) &&
                !SharedContext.isFavoriteDescendant(element) &&
                !element.contextValue?.includes(Constants.FILTER_SEARCH)
            ) {
                const profileName = element.getProfileName();
                const pdsName = element.label as string;
                const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
                const favPds = profileNodeInFavorites?.children.find((child) => child.label === pdsName && SharedContext.isFavoritePds(child)) as
                    | ZoweDatasetNode
                    | undefined;

                for (const item of response) {
                    if (!SharedContext.isDsMember(item)) {
                        continue;
                    }
                    const memberName = item.label as string;
                    const shouldBeFav = favPds != null && (favPds.favoritedMemberNames == null || favPds.favoritedMemberNames.includes(memberName));
                    const isFav = SharedContext.isFavorite(item);
                    if (shouldBeFav && !isFav) {
                        item.contextValue = SharedContext.asFavorite(item);
                    } else if (!shouldBeFav && isFav) {
                        item.contextValue = item.contextValue.replace(Constants.FAV_SUFFIX, "");
                    }
                }
            }

            // For session nodes, mark PDS/DS children that are in favorites with _fav context
            if (SharedContext.isDsSession(element) && !SharedContext.isFavorite(element)) {
                const profileName = element.getProfileName();
                const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
                if (profileNodeInFavorites) {
                    for (const item of response) {
                        if (SharedContext.isFavorite(item) || SharedContext.isFilterFolder(item)) {
                            continue;
                        }
                        const itemLabel = item.label as string;
                        if (SharedContext.isPds(item)) {
                            const isFav = profileNodeInFavorites.children.some((fav) => fav.label === itemLabel && SharedContext.isFavoritePds(fav));
                            if (isFav) {
                                item.contextValue = SharedContext.asFavorite(item);
                            }
                        } else if (SharedContext.isDs(item)) {
                            const isFav = profileNodeInFavorites.children.some((fav) => fav.label === itemLabel && SharedContext.isFavoriteDs(fav));
                            if (isFav) {
                                item.contextValue = SharedContext.asFavorite(item);
                            }
                        }
                    }
                }

                // Ensure filtered PDS nodes never retain stale _fav from a previous non-filtered search
                for (const item of response) {
                    if (item.contextValue?.includes(Constants.FILTER_SEARCH) && SharedContext.isFavorite(item)) {
                        item.contextValue = item.contextValue.replace(Constants.FAV_SUFFIX, "");
                    }
                }
            }

            const finalResponse: IZoweDatasetTreeNode[] = [];
            for (const item of response) {
                if (item instanceof NavigationTreeItem) {
                    finalResponse.push(item);
                    continue;
                }
                if (item.pattern && item.memberPattern) {
                    finalResponse.push(item);
                }
                if (!item.memberPattern && !item.pattern) {
                    if (item.contextValue?.includes(Constants.DS_MEMBER_CONTEXT)) {
                        if (element.memberPattern) {
                            // Filtered PDS: ensure member has isFilterSearch and no _fav
                            if (SharedContext.isFavorite(item)) {
                                item.contextValue = item.contextValue.replace(Constants.FAV_SUFFIX, "");
                            }
                            if (!item.contextValue.includes(Constants.FILTER_SEARCH)) {
                                item.contextValue += Constants.FILTER_SEARCH;
                            }
                        } else if (item.contextValue.includes(Constants.FILTER_SEARCH)) {
                            // Non-filtered PDS: strip stale isFilterSearch from members
                            item.contextValue = item.contextValue.replace(Constants.FILTER_SEARCH, "");
                        }
                    }
                    finalResponse.push(item);
                }
                item.contextValue = SharedContext.withProfile(item);
            }

            return finalResponse;
        }
        return this.mSessionNodes;
    }

    /**
     * Find profile node that matches specified profile name in a tree nodes array (e.g. this.mFavorites or this.mSessionNodes).
     * @param datasetProvider - The array of tree nodes to search through (e.g. this.mFavorites)
     * @param profileName - The name of the profile you are looking for
     * @returns {IZoweDatasetTreeNode | undefined} Returns matching profile node if found. Otherwise, returns undefined.
     */
    public findMatchingProfileInArray(datasetProvider: IZoweDatasetTreeNode[], profileName: string): IZoweDatasetTreeNode | undefined {
        ZoweLogger.trace("DatasetTree.findMatchingProfileInArray called.");
        return datasetProvider.find((treeNode) => treeNode.label === profileName);
    }

    /**
     * Creates and returns new profile node, and pushes it to mFavorites
     * @param profileName Name of profile
     * @param targetProfileType Optional profile type to filter creation
     * @returns {ZoweDatasetNode}
     */
    public async createProfileNodeForFavs(profileName: string, targetProfileType?: string): Promise<ZoweDatasetNode | null> {
        ZoweLogger.trace("DatasetTree.createProfileNodeForFavs called.");
        let favProfileNode: ZoweDatasetNode;
        try {
            const profile = Profiles.getInstance().loadNamedProfile(profileName);
            if (targetProfileType && profile.type !== targetProfileType) {
                return null;
            }
            if (!ZoweExplorerApiRegister.getInstance().registeredMvsApiTypes().includes(profile.type)) {
                return null;
            }
            favProfileNode = new ZoweDatasetNode({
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
            favProfileNode.contextValue = Constants.DS_SESSION_CONTEXT;
            const icon = IconGenerator.getIconByNode(favProfileNode);
            if (icon) {
                favProfileNode.iconPath = icon.path;
            }
        }
        favProfileNode.contextValue = Constants.FAV_PROFILE_CONTEXT;

        if (!DatasetFSProvider.instance.exists(favProfileNode.resourceUri)) {
            DatasetFSProvider.instance.createDirectory(favProfileNode.resourceUri);
        }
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
        ZoweLogger.trace("DatasetTree.initializeFavorites called.");
        this.log = log;
        ZoweLogger.debug(vscode.l10n.t("Initializing profiles with data set favorites."));
        await this.refreshFavorites();
    }

    public async refreshFavorites(profileType?: string): Promise<void> {
        const combinedLines = [
            ...this.mPersistence.readFavorites(),
            ...this.mPersistence.readVsamFavorites(),
            ...this.mPersistence.readMemberFavorites(),
            ...this.mPersistence.readMigratedFavorites(),
        ];
        if (combinedLines.length === 0) {
            ZoweLogger.debug(vscode.l10n.t("No data set favorites found."));
            return;
        }

        const favorites = SharedUtils.parseFavorites(combinedLines);
        for (const fav of favorites) {
            // The profile node used for grouping respective favorited items.
            // Create a node if it does not already exist in the Favorites array
            const favProfileNode =
                this.findMatchingProfileInArray(this.mFavorites, fav.profileName) ??
                (await this.createProfileNodeForFavs(fav.profileName, profileType));

            if (favProfileNode == null || fav.contextValue == null) {
                continue;
            }

            const memberMatch = Constants.DS_HAS_MEMBER_REGEX_CHECK.exec(fav.label);
            if (memberMatch && SharedContext.isPds(fav.contextValue)) {
                const pdsName = memberMatch[1];
                const memberName = memberMatch[2];

                // Find or create PDS node in favorites
                let pdsNode = favProfileNode.children.find((child) => child.label === pdsName && SharedContext.isFavoritePds(child)) as
                    | ZoweDatasetNode
                    | undefined;

                if (!pdsNode) {
                    pdsNode = await this.initializeFavChildNodeForProfile(pdsName, fav.contextValue, favProfileNode);
                    pdsNode.pdsFavoriteState = Definitions.PdsFavoriteState.SpecificMembers;
                    pdsNode.favoritedMemberNames = [memberName];
                    favProfileNode.children.push(pdsNode);
                } else {
                    if (pdsNode.pdsFavoriteState === Definitions.PdsFavoriteState.SpecificMembers) {
                        if (!pdsNode.favoritedMemberNames.includes(memberName)) {
                            pdsNode.favoritedMemberNames.push(memberName);
                        }
                    }
                }
                continue;
            }

            if (favProfileNode.children.some((child) => child.label === fav.label)) {
                continue;
            }

            // Initialize and attach favorited item nodes under their respective profile node in Favorites
            const favChildNode = this.initializeFavChildNodeForProfile(fav.label, fav.contextValue, favProfileNode);
            favProfileNode.children.push(favChildNode);
        }

        for (const favProfileNode of this.mFavorites) {
            SharedUtils.sortTreeItems(favProfileNode.children, Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX);
        }
    }

    /**
     * Creates an individual favorites node WITHOUT profiles or sessions, to be added to the specified profile node in Favorites during activation.
     * This allows label and contextValue to be passed into these child nodes.
     * @param label The favorited data set's label
     * @param contextValue The favorited data set's context value
     * @param parentNode The profile node in this.mFavorites that the favorite belongs to
     * @returns IZoweDatasetTreeNode
     */
    public initializeFavChildNodeForProfile(label: string, contextValue: string, parentNode: IZoweDatasetTreeNode): ZoweDatasetNode {
        ZoweLogger.trace("DatasetTree.initializeFavChildNodeForProfile called.");
        const profile = parentNode.getProfile();

        let node: ZoweDatasetNode;
        if (
            contextValue.includes(Constants.DS_PDS_CONTEXT) ||
            contextValue.includes(Constants.DS_DS_CONTEXT) ||
            contextValue.includes(Constants.VSAM_CONTEXT) ||
            contextValue.includes(Constants.DS_MIGRATED_FILE_CONTEXT)
        ) {
            const isMigrated = contextValue.includes(Constants.DS_MIGRATED_FILE_CONTEXT);
            if (isMigrated) {
                node = new ZoweDatasetNode({
                    label,
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode,
                    profile,
                    contextOverride: Constants.DS_MIGRATED_FILE_CONTEXT,
                });
                node.wasPds = contextValue.includes(Constants.DS_PDS_CONTEXT);
            } else if (contextValue.includes(Constants.DS_PDS_CONTEXT)) {
                node = new ZoweDatasetNode({
                    label,
                    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                    parentNode,
                    profile,
                });
            } else {
                node = new ZoweDatasetNode({
                    label,
                    collapsibleState: vscode.TreeItemCollapsibleState.None,
                    parentNode,
                    profile,
                    contextOverride: contextValue,
                });
            }
            node.contextValue = SharedContext.asFavorite(node);
            const icon = IconGenerator.getIconByNode(node);
            if (icon) {
                node.iconPath = icon.path;
            }
        } else if (contextValue.includes(Constants.DS_SESSION_CONTEXT)) {
            node = new ZoweDatasetNode({
                label,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                contextOverride: Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX,
                parentNode,
                profile,
            });
            node.pattern = label;
        } else {
            // This case should not happen if the regex for initializeFavorites is defined correctly, but is here as a catch-all just in case.
            Gui.errorMessage(
                vscode.l10n.t({
                    message: "Error creating data set favorite node: {0} for profile {1}.",
                    args: [label, profile.name],
                    comment: ["Label", "Profile name"],
                })
            );
        }
        if (node) {
            node.contextValue = SharedContext.withProfile(node);
        }
        return node;
    }

    /**
     * Loads profile for the profile node in Favorites that was clicked on, as well as for its children favorites.
     * @param log
     */
    public async loadProfilesForFavorites(log: imperative.Logger, parentNode: IZoweDatasetTreeNode): Promise<IZoweDatasetTreeNode[]> {
        ZoweLogger.trace("DatasetTree.loadProfilesForFavorites called.");
        const profileName = parentNode.label as string;
        const updatedFavsForProfile: IZoweDatasetTreeNode[] = [];
        let profile: imperative.IProfileLoaded;
        let session: imperative.Session;
        this.log = log;
        ZoweLogger.debug(
            vscode.l10n.t({
                message: "Loading profile: {0} for data set favorites",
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
                    session = await ZoweExplorerApiRegister.getMvsApi(profile).getSession();
                    parentNode.setProfileToChoice(profile);
                    parentNode.setSessionToChoice(session);
                } else {
                    return [
                        new ZoweDatasetNode({
                            label: vscode.l10n.t("You must authenticate to view favorites."),
                            collapsibleState: vscode.TreeItemCollapsibleState.None,
                            parentNode,
                            contextOverride: Constants.INFORMATION_CONTEXT,
                        }),
                    ];
                }
            } catch (error) {
                const errMessage: string = vscode.l10n.t({
                    message: `Error: You have Zowe data set favorites that refer to a non-existent profile named: {0}.
To resolve this, you can remove {0} from the Favorites section of Zowe Explorer's Data Sets view.\n
Would you like to do this now?`,
                    args: [profileName, SharedUtils.getAppName()],
                    comment: ["Profile name"],
                });
                // eslint-disable-next-line @typescript-eslint/restrict-plus-operands
                ZoweLogger.error(errMessage + error.toString());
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
            await this.syncFavoriteMigrationStatus(favorite);

            // Seed a placeholder entry in the FS provider so the favorite has a backing resource.
            // These must be local-only operations: going through `vscode.workspace.fs` would upload
            // an empty data set to the remote system, which fails without write access (and truncates
            // the data set when the user does have access).
            if (favorite.resourceUri && !DatasetFSProvider.instance.exists(favorite.resourceUri)) {
                if (SharedContext.isPds(favorite)) {
                    DatasetFSProvider.instance.createDirectory(favorite.resourceUri);
                } else if (SharedContext.isDs(favorite)) {
                    DatasetFSProvider.instance.createEntry(favorite.resourceUri, DsType.Ps);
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

    /**
     * Synchronizes the migration status of a favorited dataset node on startup by querying its cached/virtual filesystem entry.
     * @param favorite The favorited dataset node to sync
     */
    private async syncFavoriteMigrationStatus(favorite: IZoweDatasetTreeNode): Promise<void> {
        if (!favorite.resourceUri) {
            return;
        }
        try {
            await DatasetFSProvider.instance.stat(favorite.resourceUri);
            const entry = DatasetFSProvider.instance.lookup(favorite.resourceUri, true) as any;
            if (entry && entry.stats && favorite instanceof ZoweDatasetNode) {
                const isMigrated = entry.stats.migr === "YES";
                if (isMigrated) {
                    if (favorite.justRecalled) {
                        return;
                    }
                    if (!SharedContext.isMigrated(favorite)) {
                        favorite.datasetMigrated();
                        this.updateFavorites();
                    }
                } else {
                    favorite.justRecalled = false;
                    if (SharedContext.isMigrated(favorite)) {
                        const isPds = entry.type === vscode.FileType.Directory || entry.stats.dsorg?.startsWith("PO") || favorite.wasPds || false;
                        await favorite.datasetRecalled(isPds);
                        this.updateFavorites();
                    }
                }
            }
        } catch (error) {
            ZoweLogger.warn(`Failed to stat favorite ${favorite.label.toString()}: ${error}`);
        }
    }

    /**
     * Returns the tree view for the current DatasetTree
     *
     * @returns {vscode.TreeView<IZoweDatasetTreeNode>}
     */
    public getTreeView(): vscode.TreeView<IZoweDatasetTreeNode> {
        ZoweLogger.trace("DatasetTree.getTreeView called.");
        return this.treeView;
    }

    /**
     * Adds a single session to the tree
     * @param profile the profile to add to the tree
     */
    public async addSingleSession(profile: imperative.IProfileLoaded): Promise<void> {
        ZoweLogger.trace("DatasetTree.addSingleSession called.");
        if (profile) {
            // If session is already added, do nothing
            if (this.mSessionNodes.find((tNode) => tNode.label.toString() === profile.name)) {
                return;
            }
            // If there is no API registered for the profile type, do nothing
            if (!ZoweExplorerApiRegister.getInstance().registeredMvsApiTypes().includes(profile.type)) {
                ZoweLogger.warn(`MVS API is not registered for profile type ${profile.type}, skipping ${profile.name}`);
                return;
            }
            // Uses loaded profile to create a session with the MVS API
            let session: imperative.Session;
            try {
                session = ZoweExplorerApiRegister.getMvsApi(profile).getSession();
            } catch (err) {
                if (err.toString().includes("hostname")) {
                    ZoweLogger.error(err);
                } else {
                    await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Mvs, profile });
                }
            }
            // Creates ZoweDatasetNode to track new session and pushes it to mSessionNodes
            const node = new ZoweDatasetNode({
                label: profile.name,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                session,
                profile,
                contextOverride: Constants.DS_SESSION_CONTEXT + Constants.TYPE_SUFFIX + profile.type,
            });
            if (profile.type !== "zosmf") {
                // TODO: Why do we inject profiles in context value only for DS tree?
                node.contextValue += `.profile=${profile.type}.`;
            }
            await this.refreshHomeProfileContext(node);
            const icon = IconGenerator.getIconByNode(node);
            if (icon) {
                node.iconPath = icon.path;
            }
            this.mSessionNodes.push(node);
            this.mPersistence.addSession(profile.name);
        }
    }

    /**
     * Removes a session from the list in the data set tree
     *
     * @param node
     */
    public deleteSession(node: IZoweDatasetTreeNode, hideFromAllTrees?: boolean): void {
        ZoweLogger.trace("DatasetTree.deleteSession called.");
        super.deleteSession(node, hideFromAllTrees);
    }

    /**
     * Adds a node to the favorites list
     *
     * @param  node
     */
    public async addFavorite(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.addFavorite called.");
        let temp: ZoweDatasetNode;
        // Get node's profile node in favorites
        const profileName = node.getProfileName();
        let profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
        if (profileNodeInFavorites === undefined) {
            // If favorite node for profile doesn't exist yet, create a new one for it
            profileNodeInFavorites = await this.createProfileNodeForFavs(profileName);
        }
        if (SharedContext.isDsMember(node)) {
            this.addMemberToFavorites(node, profileNodeInFavorites);
            return;
        } else if (SharedContext.isDsSession(node)) {
            if (!node.pattern && !node.resourceUri.query?.includes("pattern=")) {
                this.refreshElement(this.mFavoriteSession);
                return;
            }

            const queryParams = new URLSearchParams(node.resourceUri.query);

            temp = new ZoweDatasetNode({
                label: queryParams.get("pattern") ?? node.pattern,
                collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
                parentNode: profileNodeInFavorites,
                contextOverride: node.contextValue,
                profile: node.getProfile(),
            });

            await this.checkCurrentProfile(node);
            temp.contextValue = Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX;
            temp.resourceUri = node.resourceUri;
            const icon = IconGenerator.getIconByNode(temp);
            if (icon) {
                temp.iconPath = icon.path;
            }
        } else {
            // pds | ds
            const existingFav = profileNodeInFavorites.children.find(
                (child) => child.label === (node.label as string) && SharedContext.isFavoritePds(child)
            ) as ZoweDatasetNode | undefined;
            if (existingFav && existingFav.pdsFavoriteState === Definitions.PdsFavoriteState.SpecificMembers) {
                // PDS has specific member favourites so upgrade to full PDS favourite
                existingFav.pdsFavoriteState = Definitions.PdsFavoriteState.EntirePds;
                existingFav.favoritedMemberNames = undefined;
                existingFav.description = undefined;
                existingFav.dirty = true;
                this.updateFavorites();
                this.refreshElement(this.mFavoriteSession);
                this.updateMemberFavContext(node.getProfileName(), node.label as string);
                this.updateNodeFavContext(node.getProfileName(), node.label as string, "pds");
                return;
            }

            temp = new ZoweDatasetNode({
                label: node.label as string,
                collapsibleState: node.collapsibleState,
                parentNode: profileNodeInFavorites,
                contextOverride: node.contextValue,
                etag: await node.getEtag(),
                profile: node.getProfile(),
            });
            temp.wasPds = (node as ZoweDatasetNode).wasPds;
            temp.contextValue = SharedContext.asFavorite(temp);
            temp.resourceUri = node.resourceUri;
            if (SharedContext.isFavoriteDs(temp)) {
                temp.command = node.command;
            }

            const icon = IconGenerator.getIconByNode(temp);
            if (icon) {
                temp.iconPath = icon.path;
            }
        }
        if (!profileNodeInFavorites.children.find((tempNode) => tempNode.label === temp.label && tempNode.contextValue === temp.contextValue)) {
            profileNodeInFavorites.children.push(temp);
            SharedUtils.sortTreeItems(profileNodeInFavorites.children, Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX);
            SharedUtils.sortTreeItems(this.mFavorites, Constants.FAV_PROFILE_CONTEXT);
            this.updateFavorites();
            this.refreshElement(this.mFavoriteSession);
            if (SharedContext.isFavoritePds(temp)) {
                this.updateMemberFavContext(node.getProfileName(), node.label as string);
                this.updateNodeFavContext(node.getProfileName(), node.label as string, "pds");
            } else if (SharedContext.isFavoriteDs(temp)) {
                this.updateNodeFavContext(node.getProfileName(), node.label as string, "ds");
            } else if (SharedContext.isFavoriteVsam(temp)) {
                this.updateNodeFavContext(node.getProfileName(), node.label as string, "vsam");
            } else if (SharedContext.isMigrated(temp) && SharedContext.isFavorite(temp)) {
                this.updateNodeFavContext(node.getProfileName(), node.label as string, "migr");
            } else if (SharedContext.isDsSession(temp)) {
                this.updateSessionFilterFavContext(node.getProfileName());
            }
        }
    }

    /**
     * Adds a specific data set member to favorites.
     * The parent PDS is added to favorites with only the selected member(s) tracked
     * via the favoritedMemberNames property.
     *
     * @param node The member node to add to favorites
     * @param profileNodeInFavorites The profile node in favorites to add under
     */
    private addMemberToFavorites(node: IZoweDatasetTreeNode, profileNodeInFavorites: IZoweDatasetTreeNode): void {
        ZoweLogger.trace("DatasetTree.addMemberToFavorites called.");

        const parentPds = node.getParent() as IZoweDatasetTreeNode;
        const memberName = node.label as string;
        const pdsLabel = parentPds.label as string;

        // Check in favorites tree
        // If the member is in the favorites tree (parent PDS is a fav-tree PDS), check via the parent directly
        if (SharedContext.isFavoritePds(parentPds) && SharedContext.isFavoriteDescendant(node)) {
            const favParent = parentPds as ZoweDatasetNode;
            if (favParent.pdsFavoriteState !== Definitions.PdsFavoriteState.SpecificMembers) {
                Gui.showMessage(vscode.l10n.t("PDS already in favorites"));
            } else if (
                favParent.pdsFavoriteState === Definitions.PdsFavoriteState.SpecificMembers &&
                favParent.favoritedMemberNames.includes(memberName)
            ) {
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Member {0} is already in favorites",
                        args: [memberName],
                        comment: ["Member name"],
                    })
                );
            }
            return;
        }

        // Check in session tree
        // Check if PDS is already in favorites
        const existingPdsInFav = profileNodeInFavorites.children.find((child) => child.label === pdsLabel && SharedContext.isFavoritePds(child)) as
            | ZoweDatasetNode
            | undefined;

        if (existingPdsInFav) {
            if (existingPdsInFav.pdsFavoriteState !== Definitions.PdsFavoriteState.SpecificMembers) {
                Gui.showMessage(vscode.l10n.t("PDS already in favorites"));
                return;
            }
            // PDS has specific member favorites - check if this member is already in it
            if (existingPdsInFav.favoritedMemberNames.includes(memberName)) {
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Member {0} is already in favorites",
                        args: [memberName],
                        comment: ["Member name"],
                    })
                );
                return;
            }
            // Add member to the existing favorites list
            existingPdsInFav.favoritedMemberNames.push(memberName);

            // Check if all members are now re-favorited; if so, upgrade back to EntirePds
            const sessionPds = parentPds as ZoweDatasetNode;
            const totalMembers =
                (sessionPds as any).paginatorData?.totalItems ?? sessionPds.children?.filter((c) => SharedContext.isDsMember(c)).length;
            if (totalMembers > 0 && existingPdsInFav.favoritedMemberNames.length >= totalMembers) {
                existingPdsInFav.pdsFavoriteState = Definitions.PdsFavoriteState.EntirePds;
                existingPdsInFav.favoritedMemberNames = undefined;
                existingPdsInFav.description = undefined;
                this.updateNodeFavContext(node.getProfileName(), pdsLabel, "pds");
            }

            existingPdsInFav.dirty = true;
            this.updateFavorites();
            this.refreshElement(this.mFavoriteSession);
            this.updateMemberFavContext(node.getProfileName(), pdsLabel);
            return;
        }

        // PDS not in favorites - create it with specific member favorites
        const temp = new ZoweDatasetNode({
            label: pdsLabel,
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            parentNode: profileNodeInFavorites,
            contextOverride: parentPds.contextValue,
            profile: parentPds.getProfile(),
        });
        temp.contextValue = SharedContext.asFavorite(temp);
        temp.resourceUri = parentPds.resourceUri;
        temp.pdsFavoriteState = Definitions.PdsFavoriteState.SpecificMembers;
        temp.favoritedMemberNames = [memberName];

        const icon = IconGenerator.getIconByNode(temp);
        if (icon) {
            temp.iconPath = icon.path;
        }

        if (!profileNodeInFavorites.children.find((tempNode) => tempNode.label === temp.label && tempNode.contextValue === temp.contextValue)) {
            profileNodeInFavorites.children.push(temp);
            SharedUtils.sortTreeItems(profileNodeInFavorites.children, Constants.DS_SESSION_CONTEXT + Constants.FAV_SUFFIX);
            SharedUtils.sortTreeItems(this.mFavorites, Constants.FAV_PROFILE_CONTEXT);
            this.updateFavorites();
            this.refreshElement(this.mFavoriteSession);
            this.updateMemberFavContext(node.getProfileName(), pdsLabel);
        }
    }

    /**
     * Updates the context values of PDS member nodes in the search tree to reflect their favorite status.
     *
     * @param profileName The profile name to search for
     * @param pdsName The PDS label to match
     */
    private updateMemberFavContext(profileName: string, pdsName: string): void {
        ZoweLogger.trace("DatasetTree.updateMemberFavContext called.");

        // which members are favorited for this PDS
        const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
        const favPds = profileNodeInFavorites?.children.find((child) => child.label === pdsName && SharedContext.isFavoritePds(child)) as
            | ZoweDatasetNode
            | undefined;

        // Find all PDS nodes in the search tree mattching this name
        for (const sessionNode of this.mSessionNodes) {
            if (sessionNode.label !== profileName) {
                continue;
            }
            for (const child of sessionNode.children ?? []) {
                if (child.label !== pdsName || !SharedContext.isPds(child)) {
                    continue;
                }
                // Skip filtered PDS - their members are not favoritable
                if (child.contextValue?.includes(Constants.FILTER_SEARCH)) {
                    continue;
                }
                // Update each member's context
                for (const member of child.children ?? []) {
                    if (!SharedContext.isDsMember(member)) {
                        continue;
                    }
                    const memberName = member.label as string;
                    const shouldBeFav = favPds != null && (favPds.favoritedMemberNames == null || favPds.favoritedMemberNames.includes(memberName));
                    const isFav = SharedContext.isFavorite(member);

                    if (shouldBeFav && !isFav) {
                        member.contextValue = SharedContext.asFavorite(member);
                    } else if (!shouldBeFav && isFav) {
                        member.contextValue = member.contextValue.replace(Constants.FAV_SUFFIX, "");
                    }
                }
                this.nodeDataChanged(child);
            }
        }
    }

    /**
     * Updates the context value of a PDS, data set, VSAM, or session node in the search tree to reflect whether it is currently favorited.
     *
     * @param profileName The profile name to search for
     * @param nodeLabel The label of the node to match
     * @param nodeType "pds" | "ds" | "vsam" | "migr" - the type of node to update
     */
    private updateNodeFavContext(profileName: string, nodeLabel: string, nodeType: "pds" | "ds" | "vsam" | "migr"): void {
        ZoweLogger.trace("DatasetTree.updateNodeFavContext called.");
        const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);

        for (const sessionNode of this.mSessionNodes) {
            if (sessionNode.label !== profileName) {
                continue;
            }

            // For pds | ds | vsam | migr nodes, find matching children of the session node
            for (const child of sessionNode.children ?? []) {
                if (child.label !== nodeLabel) {
                    continue;
                }
                // Check if child matches the expected node type
                let matchesType = false;
                if (nodeType === "pds") {
                    matchesType = SharedContext.isPds(child);
                } else if (nodeType === "vsam") {
                    matchesType = SharedContext.isVsam(child);
                } else if (nodeType === "migr") {
                    matchesType = SharedContext.isMigrated(child);
                } else {
                    matchesType = SharedContext.isDs(child);
                }

                if (!matchesType || SharedContext.isFilterFolder(child) || child.contextValue?.includes(Constants.FILTER_SEARCH)) {
                    continue;
                }
                const isFavInTree = SharedContext.isFavorite(child);

                // Determine the appropriate favorite matcher based on node type
                const isFavMatcher = (n: IZoweDatasetTreeNode): boolean => {
                    if (nodeType === "pds") {
                        return SharedContext.isFavoritePds(n);
                    } else if (nodeType === "vsam") {
                        return SharedContext.isFavoriteVsam(n);
                    } else if (nodeType === "migr") {
                        return SharedContext.isMigrated(n) && SharedContext.isFavorite(n);
                    } else {
                        return SharedContext.isFavoriteDs(n);
                    }
                };
                const existsInFavs = profileNodeInFavorites?.children.some((fav) => fav.label === nodeLabel && isFavMatcher(fav)) ?? false;

                if (existsInFavs && !isFavInTree) {
                    child.contextValue = SharedContext.asFavorite(child);
                    this.nodeDataChanged(child);
                } else if (!existsInFavs && isFavInTree) {
                    child.contextValue = child.contextValue.replace(Constants.FAV_SUFFIX, "");
                    this.nodeDataChanged(child);
                }
            }
        }
    }

    /**
     * Updates the `_filterFav` context on session nodes in the search tree based on whether
     * the session's current pattern matches a saved search in favorites.
     *
     * @param profileName The profile name to search for
     */
    private updateSessionFilterFavContext(profileName: string): void {
        const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);

        for (const sessionNode of this.mSessionNodes) {
            if (sessionNode.label !== profileName) {
                continue;
            }

            const sessionPattern = sessionNode.pattern;
            const hasFilterFav = sessionNode.contextValue.includes(Constants.FILTER_SAVED);
            const patternIsFavorited =
                sessionPattern != null &&
                (profileNodeInFavorites?.children.some(
                    (child) => child.label === sessionPattern && SharedContext.isFavorite(child) && SharedContext.isDsSession(child)
                ) ??
                    false);

            if (patternIsFavorited && !hasFilterFav) {
                sessionNode.contextValue += Constants.FILTER_SAVED;
                this.nodeDataChanged(sessionNode);
            } else if (!patternIsFavorited && hasFilterFav) {
                sessionNode.contextValue = sessionNode.contextValue.replace(Constants.FILTER_SAVED, "");
                this.nodeDataChanged(sessionNode);
            }
        }
    }

    /**
     * Renames a node based on the profile and its label
     *
     * @param profileLabel
     * @param beforeLabel
     * @param afterLabel
     */

    public renameNode(profileLabel: string, beforeLabel: string, afterLabel: string): void {
        ZoweLogger.trace("DatasetTree.renameNode called.");
        const sessionNode = this.mSessionNodes.find((session) => session.label.toString() === profileLabel.trim());
        if (sessionNode) {
            const matchingNode = sessionNode.children.find((node) => node.label === beforeLabel);
            if (matchingNode) {
                const newUri = matchingNode.resourceUri.with({
                    path: path.posix.join(path.posix.dirname(matchingNode.resourceUri.path), afterLabel),
                });
                matchingNode.label = afterLabel;
                matchingNode.tooltip = afterLabel;
                matchingNode.resourceUri = newUri;
                this.refreshElement(matchingNode);
                if (SharedContext.isPds(matchingNode)) {
                    for (const child of matchingNode.children) {
                        child.resourceUri = child.resourceUri.with({
                            path: path.posix.join(newUri.path, child.resourceUri.path.substring(child.resourceUri.path.lastIndexOf("/") + 1)),
                        });
                        child.command = {
                            title: "",
                            command: "vscode.open",
                            arguments: [child.resourceUri],
                        };
                    }
                } else if (matchingNode.contextValue.includes(Constants.DS_DS_CONTEXT)) {
                    matchingNode.command = {
                        title: "",
                        command: "vscode.open",
                        arguments: [matchingNode.resourceUri],
                    };
                }
                this.refreshElement(matchingNode.getParent() as IZoweDatasetTreeNode);
            }
        }
    }

    /**
     * Renames a node from the favorites list
     *
     * @param node
     * @param newLabel
     */
    public renameFavorite(node: IZoweDatasetTreeNode, newLabel: string): void {
        ZoweLogger.trace("DatasetTree.renameFavorite called.");
        const matchingNode = this.findFavoritedNode(node);
        const newUri = node.resourceUri.with({
            path: path.posix.join(path.posix.dirname(node.resourceUri.path), newLabel),
        });
        if (matchingNode) {
            matchingNode.label = newLabel;
            matchingNode.tooltip = newLabel;
            matchingNode.resourceUri = newUri;
            this.refreshElement(matchingNode as IZoweDatasetTreeNode);
            if (SharedContext.isPds(matchingNode)) {
                for (const child of matchingNode.children) {
                    child.resourceUri = child.resourceUri.with({
                        path: path.posix.join(newUri.path, child.resourceUri.path.substring(child.resourceUri.path.lastIndexOf("/") + 1)),
                    });
                    child.command = {
                        title: "",
                        command: "vscode.open",
                        arguments: [child.resourceUri],
                    };
                }
            } else if (matchingNode.contextValue.includes(Constants.DS_DS_CONTEXT)) {
                matchingNode.command = {
                    title: "",
                    command: "vscode.open",
                    arguments: [matchingNode.resourceUri],
                };
            }
            this.refreshElement(matchingNode.getParent() as IZoweDatasetTreeNode);
        }
    }

    /**
     * Finds the equivalent node as a favorite.
     * Used to ensure functions like delete, rename are synced between non-favorite nodes and their favorite equivalents.
     *
     * @param node
     */
    public findFavoritedNode(node: IZoweDatasetTreeNode): IZoweTreeNode {
        ZoweLogger.trace("DatasetTree.findFavoriteNode called.");
        // Get node's profile node in favorites
        const profileName = node.getProfileName();
        const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
        return profileNodeInFavorites?.children.find((temp) => {
            if (temp.label !== node.getLabel().toString()) {
                return false;
            }
            const tempBase = SharedContext.getBaseContext(temp);
            const nodeBase = SharedContext.getBaseContext(node);
            return (
                tempBase === nodeBase ||
                ((tempBase === "pds" || tempBase === "ds" || tempBase === "migr") && (nodeBase === "pds" || nodeBase === "ds" || nodeBase === "migr"))
            );
        });
    }

    /**
     * Finds the equivalent node not as a favorite.
     * Used to ensure functions like delete, rename are synced between favorite nodes and their non-favorite equivalents.
     *
     * @param node
     */
    public findNonFavoritedNode(node: IZoweDatasetTreeNode): IZoweTreeNode {
        ZoweLogger.trace("DatasetTree.findNonFavoritedNode called.");
        const profileName = node.getProfileName();
        const sessionNode = this.mSessionNodes.find((session) => session.label.toString().trim() === profileName);
        return sessionNode?.children.find((temp) => temp.label === node.label);
    }

    /**
     * Finds the equivalent node depending on whether the passed node is a favorite.
     * @param node
     */
    public findEquivalentNode(node: IZoweDatasetTreeNode, isFavorite: boolean): IZoweTreeNode {
        ZoweLogger.trace("DatasetTree.findEquivalentNode called.");
        return isFavorite ? this.findNonFavoritedNode(node) : this.findFavoritedNode(node);
    }

    /**
     * Removes a node from the favorites list
     *
     * @param node
     */
    public async removeFavorite(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.removeFavorite called.");

        const profileName = node.getProfileName();
        const profileNodeInFavorites = this.findMatchingProfileInArray(this.mFavorites, profileName);
        if (profileNodeInFavorites === undefined) {
            return;
        }

        // Handle removing a saved search from the search-tree session node (via context menu)
        // The node is the session/profile node in the search tree, not a favorites-tree node
        // Find the matching saved search favorite by the session's current pattern and remove it
        if (SharedContext.isDsSession(node) && !SharedContext.isFavorite(node) && node.contextValue.includes(Constants.FILTER_SAVED)) {
            const sessionPattern = (node as ZoweDatasetNode).pattern;
            if (sessionPattern != null) {
                const matchIndex = profileNodeInFavorites.children.findIndex(
                    (child) => child.label === sessionPattern && SharedContext.isFavorite(child) && SharedContext.isDsSession(child)
                );
                if (matchIndex >= 0) {
                    profileNodeInFavorites.children.splice(matchIndex, 1);
                    if (profileNodeInFavorites.children.length < 1) {
                        await this.removeFavProfile(profileName, false);
                    }
                    this.updateFavorites();
                    this.refreshElement(this.mFavoriteSession);
                    this.updateSessionFilterFavContext(profileName);
                }
            }
            return;
        }

        if (SharedContext.isDsMember(node)) {
            const sessionParentPds = node.getParent() as ZoweDatasetNode;
            const memberName = node.label as string;
            const pdsLabel = sessionParentPds.label as string;

            let parentPds: ZoweDatasetNode | undefined;
            if (SharedContext.isFavoriteDescendant(node) && SharedContext.isFavoritePds(sessionParentPds)) {
                // Member is in the favorites tree - parent is the favorites PDS
                parentPds = sessionParentPds;
            } else {
                // Member is in the session tree - look up the favorites PDS by label
                parentPds = profileNodeInFavorites.children.find((child) => child.label === pdsLabel && SharedContext.isFavoritePds(child)) as
                    | ZoweDatasetNode
                    | undefined;
            }

            if (parentPds) {
                if (parentPds.pdsFavoriteState === Definitions.PdsFavoriteState.SpecificMembers) {
                    // PDS has specific member favorites - remove this member from the list
                    const remaining = parentPds.favoritedMemberNames.filter((m) => m !== memberName);

                    if (remaining.length === 0) {
                        // No more members - remove the entire PDS from favorites
                        profileNodeInFavorites.children = profileNodeInFavorites.children.filter((c) => c !== parentPds);
                        if (profileNodeInFavorites.children.length < 1) {
                            await this.removeFavProfile(profileName, false);
                        }
                    } else {
                        parentPds.favoritedMemberNames = remaining;
                        parentPds.dirty = true;
                    }
                } else {
                    // Entire PDS is favorited (pdsFavoriteState is EntirePds or undefined)
                    // Convert to "all members EXCEPT the removed one" by enumerating current children
                    // When called from the session tree, the favorites PDS may not have children loaded,
                    // so use the session-tree PDS (original parent) to enumerate members
                    const sourceForMembers = (node.getParent() as ZoweDatasetNode).children?.length > 0 ? node.getParent() : parentPds;

                    let allMembers: string[];
                    // If pagination is active on the source PDS, children only contain the current page.
                    // Fetch all members from the server to build the complete favorited member list.
                    if ((sourceForMembers as any).paginator != null) {
                        const responses: zosfiles.IZosFilesResponse[] = [];
                        await (sourceForMembers as ZoweDatasetNode).listMembers(responses);
                        allMembers = responses
                            .filter((r) => r.success)
                            // eslint-disable-next-line @typescript-eslint/no-unsafe-return
                            .flatMap((r) => (r.apiResponse?.items ?? r.apiResponse) as any[])
                            .filter((item) => item?.member)
                            .map((item) => item.member as string)
                            .filter((m) => m !== memberName);
                    } else {
                        allMembers = (sourceForMembers as ZoweDatasetNode).children
                            .filter((c) => SharedContext.isDsMember(c))
                            .map((c) => c.label as string)
                            .filter((m) => m !== memberName);
                    }

                    if (allMembers.length === 0) {
                        // remove the now empty PDS favorite
                        profileNodeInFavorites.children = profileNodeInFavorites.children.filter((c) => c !== parentPds);
                        if (profileNodeInFavorites.children.length < 1) {
                            await this.removeFavProfile(profileName, false);
                        }
                    } else {
                        parentPds.pdsFavoriteState = Definitions.PdsFavoriteState.SpecificMembers;
                        parentPds.favoritedMemberNames = allMembers;
                        parentPds.dirty = true;
                    }
                }

                this.updateFavorites();
                this.refreshElement(this.mFavoriteSession);
                this.updateMemberFavContext(profileName, pdsLabel);
                this.updateNodeFavContext(profileName, pdsLabel, "pds");
                return;
            }
        }

        const removedNodeLabel = node.label as string;
        const wasPds = SharedContext.isFavoritePds(node);
        const wasDs = SharedContext.isFavoriteDs(node);
        const wasVsam = SharedContext.isFavoriteVsam(node);
        const wasMigrated = SharedContext.isMigrated(node) && SharedContext.isFavorite(node);
        const wasSession = SharedContext.isFavorite(node) && SharedContext.isDsSession(node);
        profileNodeInFavorites.children = profileNodeInFavorites.children.filter(
            (temp) => !(temp.label === node.label && temp.contextValue.startsWith(node.contextValue))
        );
        // Remove profile node from favorites if it contains no more favorites
        if (profileNodeInFavorites.children.length < 1) {
            await this.removeFavProfile(profileName, false);
        }
        this.updateFavorites();
        this.refreshElement(this.mFavoriteSession);
        if (wasPds) {
            this.updateMemberFavContext(profileName, removedNodeLabel);
            this.updateNodeFavContext(profileName, removedNodeLabel, "pds");
        } else if (wasDs) {
            this.updateNodeFavContext(profileName, removedNodeLabel, "ds");
        } else if (wasVsam) {
            this.updateNodeFavContext(profileName, removedNodeLabel, "vsam");
        } else if (wasMigrated) {
            this.updateNodeFavContext(profileName, removedNodeLabel, "migr");
        } else if (wasSession) {
            this.updateSessionFilterFavContext(profileName);
        }
    }

    /**
     * Writes favorites to the settings file.
     * For PDS nodes with specific member favorites, each member is stored as a separate entry
     * in the format: [profile]: PDS.NAME(MEMBER){contextValue}
     * else, each favorite is stored in the format: [profile]: NAME{contextValue}
     */
    public updateFavorites(): void {
        ZoweLogger.trace("DatasetTree.updateFavorites called.");
        const favoritesArray: string[] = [];
        const vsamFavoritesArray: string[] = [];
        const memberFavoritesArray: string[] = [];
        const migratedFavoritesArray: string[] = [];
        this.mFavorites.forEach((profileNode) => {
            profileNode.children.forEach((favorite) => {
                const pdsNode = favorite as ZoweDatasetNode;
                if (SharedContext.isFavoritePds(favorite) && pdsNode.pdsFavoriteState === Definitions.PdsFavoriteState.SpecificMembers) {
                    // Store each favorited member as a separate persistence entry
                    for (const member of pdsNode.favoritedMemberNames) {
                        const favoriteEntry =
                            "[" +
                            profileNode.label.toString() +
                            "]: " +
                            favorite.label.toString() +
                            "(" +
                            member +
                            "){" +
                            SharedContext.getBaseContext(favorite) +
                            "}";
                        memberFavoritesArray.push(favoriteEntry);
                    }
                } else {
                    const baseContext = SharedContext.getBaseContext(favorite);
                    const favoriteEntry = "[" + profileNode.label.toString() + "]: " + favorite.label.toString() + "{" + baseContext + "}";
                    if (favorite.contextValue?.includes(Constants.VSAM_CONTEXT)) {
                        vsamFavoritesArray.push(favoriteEntry);
                    } else if (SharedContext.isMigrated(favorite)) {
                        migratedFavoritesArray.push(favoriteEntry);
                    } else {
                        favoritesArray.push(favoriteEntry);
                    }
                }
            });
        });
        this.mPersistence.updateFavorites({
            favorites: favoritesArray,
            vsamFavorites: vsamFavoritesArray,
            memberFavorites: memberFavoritesArray,
            migratedFavorites: migratedFavoritesArray,
        });
    }

    /**
     * Removes profile node from Favorites section
     * @param profileName Name of profile
     * @param userSelected True if the function is being called directly because the user selected to remove the profile from Favorites
     */
    public async removeFavProfile(profileName: string, userSelected: boolean): Promise<void> {
        ZoweLogger.trace("DatasetTree.removeFavProfile called.");
        // If user selected the "Remove profile from Favorites option", confirm they are okay with deleting all favorited items for that profile.
        let cancelled = false;
        if (userSelected) {
            const checkConfirmation = vscode.l10n.t({
                message: "This will remove all favorited data sets items for profile {0}. Continue?",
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
                this.mFavorites = this.mFavorites.filter((tempNode) => tempNode.label.toString() !== favProfileLabel);
                favProfileNode.dirty = true;
                this.refresh();
            }
        });

        // Update the favorites in settings file
        this.updateFavorites();
    }

    public async onDidChangeConfiguration(e: vscode.ConfigurationChangeEvent): Promise<void> {
        ZoweLogger.trace("DatasetTree.onDidChangeConfiguration called.");
        // Empties the persistent favorites & history arrays, if the user has set persistence to False
        if (e.affectsConfiguration(DatasetTree.persistenceSchema)) {
            const setting: any = {
                ...SettingsConfig.getDirectValue(DatasetTree.persistenceSchema),
            };
            if (!setting.persistence) {
                setting.favorites = [];
                setting.vsamFavorites = [];
                setting.history = [];
                await SettingsConfig.setDirectValue(DatasetTree.persistenceSchema, setting);
            }
        }
        if (e.affectsConfiguration(Constants.SETTINGS_MAX_SEARCH_HISTORY)) {
            this.mPersistence.updateMaxSearchHistory();
        }
        if (e.affectsConfiguration(Constants.SETTINGS_DS_DEFAULT_SORT)) {
            const defaultSortOpts = SharedUtils.getDefaultSortOptions(
                DatasetUtils.DATASET_SORT_OPTS,
                Constants.SETTINGS_DS_DEFAULT_SORT,
                Sorting.DatasetSortOpts
            );
            for (const sessionNode of this.mSessionNodes) {
                const isSession = SharedContext.isDsSession(sessionNode);
                // If the node has a sort setting in persistence, use that. Otherwise, use the default sort options
                const sortOpts = this.getSortSetting(sessionNode) || defaultSortOpts;
                this.updateSortForNode(sessionNode, sortOpts, isSession);
            }
            this.refresh();
            for (const favProfile of this.mFavorites) {
                // each entry is a profile, we need to update sort order for its children
                for (const child of favProfile.children) {
                    // If the node has a sort setting in persistence, use that. Otherwise, use the default sort options
                    const sortOpts = this.getSortSetting(child) || defaultSortOpts;
                    this.updateSortForNode(child, sortOpts, false);
                }
            }
        }

        if (e.affectsConfiguration(Constants.SETTINGS_DATASETS_PER_PAGE)) {
            for (const sessionNode of this.mSessionNodes) {
                this.refreshElement(sessionNode);

                for (const child of sessionNode.children?.filter((c) => c.collapsibleState === vscode.TreeItemCollapsibleState.Expanded) ?? []) {
                    this.refreshElement(child);
                }
            }

            for (const favProfile of this.mFavorites) {
                for (const child of favProfile.children?.filter((c) => c.collapsibleState === vscode.TreeItemCollapsibleState.Expanded) ?? []) {
                    this.refreshElement(child);
                }
            }
        }
    }

    public addSearchHistory(criteria: string, profile?: imperative.IProfileLoaded): void {
        ZoweLogger.trace("DatasetTree.addSearchHistory called.");
        this.mPersistence.addSearchHistory(criteria, profile);
    }

    public getSearchHistory(profile?: imperative.IProfileLoaded): string[] {
        ZoweLogger.trace("DatasetTree.getSearchHistory called.");
        return this.mPersistence.getSearchHistory(profile);
    }

    public addSearchedKeywordHistory(criteria: string): void {
        ZoweLogger.trace("DatasetTree.addSearchedKeywordHistory called.");
        this.mPersistence.addSearchedKeywordHistory(criteria);
    }

    public getSearchedKeywordHistory(): string[] {
        ZoweLogger.trace("DatasetTree.getSearchedKeywordHistory called.");
        return this.mPersistence.getSearchedKeywordHistory();
    }

    public removeSearchedKeywordHistory(criteria: string): void {
        ZoweLogger.trace("DatasetTree.removeSearchedKeywordHistory called.");
        this.mPersistence.removeSearchedKeywordHistory(criteria);
    }

    public addFileHistory(criteria: string): void {
        ZoweLogger.trace("DatasetTree.addFileHistory called.");
        this.mPersistence.addFileHistory(criteria);
        this.refresh();
    }

    public getFileHistory(): string[] {
        ZoweLogger.trace("DatasetTree.getFileHistory called.");
        return this.mPersistence.getFileHistory();
    }

    public addSortSetting(node: IZoweDatasetTreeNode, settings: Sorting.NodeSort): void {
        ZoweLogger.trace("DatasetTree.addSortSettings called.");
        this.mPersistence.addSortSetting(node, settings);
    }

    public getSortSetting(node: IZoweDatasetTreeNode): Sorting.NodeSort | undefined {
        ZoweLogger.trace("DatasetTree.getSortSettings called.");
        return this.mPersistence.getSortSetting(node);
    }

    public removeFileHistory(name: string): void {
        ZoweLogger.trace("DatasetTree.removeFileHistory called.");
        return this.mPersistence.removeFileHistory(name);
    }

    public removeSearchHistory(name: string): void {
        ZoweLogger.trace("DatasetTree.removeSearchHistory called.");
        this.mPersistence.removeSearchHistory(name);
    }

    public removeSession(name: string): void {
        ZoweLogger.trace("DatasetTree.removeSession called.");
        this.mPersistence.removeSession(name);
    }

    public resetSearchHistory(): void {
        ZoweLogger.trace("DatasetTree.resetSearchHistory called.");
        this.mPersistence.resetSearchHistory();
    }

    public resetSearchedKeywordHistory(): void {
        ZoweLogger.trace("DatasetTree.resetSearchedKeywordHistory called.");
        this.mPersistence.resetSearchedKeywordHistory();
    }

    public resetFileHistory(): void {
        ZoweLogger.trace("DatasetTree.resetFileHistory called.");
        this.mPersistence.resetFileHistory();
    }

    public async addDsTemplate(criteria: Types.DataSetAllocTemplate): Promise<void> {
        await DataSetTemplates.addDsTemplateSetting(criteria);
        this.refresh();
    }

    public getDsTemplates(): Types.DataSetAllocTemplate[] {
        return DataSetTemplates.getDsTemplates();
    }

    public getSessions(): string[] {
        ZoweLogger.trace("DatasetTree.getSessions called.");
        return this.mPersistence.getSessions();
    }

    public getFavorites(): string[] {
        ZoweLogger.trace("DatasetTree.getFavorites called.");
        return [
            ...this.mPersistence.readFavorites(),
            ...this.mPersistence.readVsamFavorites(),
            ...this.mPersistence.readMemberFavorites(),
            ...this.mPersistence.readMigratedFavorites(),
        ];
    }

    public createFilterString(newFilter: string, node: IZoweDatasetTreeNode): string {
        ZoweLogger.trace("DatasetTree.createFilterString called.");
        // Store previous filters (before refreshing)
        let theFilter = this.getSearchHistory(node.getProfile())[0] || null;

        // Check if filter is currently applied
        if (node.pattern != null && node.pattern !== "" && theFilter) {
            const currentFilters = node.pattern.split(",");

            // Check if current filter includes the new node
            const matchedFilters = currentFilters.filter((filter) => {
                const regex = new RegExp(filter.trim().replace(/\*/g, "") + "$");
                return regex.test(newFilter);
            });

            if (matchedFilters.length === 0) {
                // remove the last segment with a dot of the name for the new filter
                theFilter = `${node.pattern},${newFilter}`;
            } else {
                theFilter = node.pattern;
            }
        } else {
            // No filter is currently applied
            theFilter = newFilter;
        }
        return theFilter;
    }

    /**
     * Opens a data set & reveals it in the tree
     *
     */
    public async openItemFromPath(itemPath: string, sessionNode: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.openItemFromPath called.");
        let parentNode: IZoweDatasetTreeNode = null;
        let memberNode: IZoweDatasetTreeNode;
        let parentName = "";
        let memberName = "";

        // Get node names from path
        if (itemPath.indexOf("(") > -1) {
            parentName = itemPath.substring(itemPath.indexOf(" ") + 1, itemPath.indexOf("(")).trim();
            memberName = itemPath.substring(itemPath.indexOf("(") + 1, itemPath.indexOf(")"));
        } else {
            parentName = itemPath.substring(itemPath.indexOf(" ") + 1);
        }

        // Update tree filter to include selected node, and expand session node in tree
        sessionNode.tooltip = sessionNode.pattern = this.createFilterString(parentName, sessionNode);
        sessionNode.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        sessionNode.dirty = true;
        this.refresh();
        let children = await sessionNode.getChildren();

        // Find parent node in tree
        parentNode = children.find((child) => child.label.toString() === parentName);
        if (parentNode) {
            parentNode.label = parentNode.tooltip = parentNode.pattern = parentName;
            parentNode.dirty = true;
        } else {
            Gui.showMessage(vscode.l10n.t("Node does not exist. It may have been deleted."));
            this.removeFileHistory(itemPath);
            return;
        }

        // If parent node has a child, expand parent node, and find child in tree
        if (itemPath.indexOf("(") > -1) {
            parentNode.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
            children = await parentNode.getChildren();
            memberNode = children.find((child) => child.label.toString() === memberName);
            if (!memberNode) {
                Gui.showMessage(vscode.l10n.t("Node does not exist. It may have been deleted."));
                this.removeFileHistory(itemPath);
                return;
            } else {
                memberNode.getParent().collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
                this.addSearchHistory(`${parentName}(${memberName})`, sessionNode.getProfile());
                await vscode.commands.executeCommand(memberNode.command.command, memberNode.resourceUri);
            }
        } else {
            this.addSearchHistory(parentName, sessionNode.getProfile());
            await vscode.commands.executeCommand(parentNode.command.command, parentNode.resourceUri);
        }
    }

    public async getAllLoadedItems(): Promise<IZoweDatasetTreeNode[]> {
        ZoweLogger.trace("DatasetTree.getAllLoadedItems called.");
        ZoweLogger.debug(vscode.l10n.t("Prompting the user to choose a member from the filtered list"));
        const loadedItems: IZoweDatasetTreeNode[] = [];
        const sessions = await this.getChildren();

        // Add all data sets loaded in the tree to an array
        for (const session of sessions) {
            if (!session.contextValue.includes(Constants.FAVORITE_CONTEXT)) {
                if (session.children) {
                    for (const node of session.children) {
                        if (node.contextValue !== Constants.INFORMATION_CONTEXT) {
                            loadedItems.push(node);
                            for (const member of node.children) {
                                if (member.contextValue !== Constants.INFORMATION_CONTEXT) {
                                    loadedItems.push(member);
                                }
                            }
                        }
                    }
                }
            }
        }
        return loadedItems;
    }

    public extractPatterns(userInput: string): DatasetMatch[] {
        // Split the user input by commas, but only on commas outside parentheses.
        // This allows member patterns like dataset(a*,b*) to stay together.
        const segments: string[] = [];
        let current = "";
        let depth = 0;
        for (const ch of userInput) {
            if (ch === "(") {
                depth++;
                current += ch;
            } else if (ch === ")") {
                depth = Math.max(0, depth - 1);
                current += ch;
            } else if (ch === "," && depth === 0) {
                segments.push(current);
                current = "";
            } else {
                current += ch;
            }
        }
        if (current.length > 0) {
            segments.push(current);
        }

        return segments.map((p) => {
            // Check if the pattern contains parentheses with text inside (member wildcard)
            const match = /^\s*(.*?)\((.+)\)\s*$/.exec(p);
            if (match) {
                const [, dataSetName, memberName] = match;
                return {
                    dsn: dataSetName.trim(),
                    member: memberName.trim(),
                };
            }

            // No member wildcard; remove spaces from dataset name pattern
            return {
                dsn: p.replace(/\s/g, ""),
            };
        });
    }

    public buildFinalPattern(matches: DatasetMatch[]): string {
        return matches.reduce((all, cur) => {
            return all.length ? all + `, ${cur.dsn}` : cur.dsn;
        }, "");
    }

    public resetFilterForChildren(children: IZoweDatasetTreeNode[]): void {
        for (const child of children.filter((c) => !(c instanceof NavigationTreeItem))) {
            let resetIcon: IconUtils.IIconItem;
            if (child.collapsibleState === vscode.TreeItemCollapsibleState.Collapsed) {
                resetIcon = IconGenerator.getIconById(child.isAlias ? IconUtils.IconId.symlinkFolder : IconUtils.IconId.folder);
            }
            if (child.collapsibleState === vscode.TreeItemCollapsibleState.Expanded) {
                resetIcon = IconGenerator.getIconById(child.isAlias ? IconUtils.IconId.symlinkFolder : IconUtils.IconId.folderOpen);
            }
            if (resetIcon) {
                child.iconPath = resetIcon.path;
            }

            // remove any previous search memberPatterns
            if (child.contextValue.includes(Constants.FILTER_SEARCH)) {
                child.contextValue = child.contextValue.replace(Constants.FILTER_SEARCH, "");
                child.memberPattern = "";
                child.pattern = "";
                this.refreshElement(child);
            }
            child.contextValue = SharedContext.withProfile(child);
        }
    }

    private patternAppliesToChild(child: IZoweDatasetTreeNode, item: DatasetMatch): boolean {
        const name = (child.label as string).split(".");
        let includes = false;
        let index = 0;
        for (const each of item.dsn.split(".")) {
            includes = this.checkFilterPattern(name[index], each);
            index++;
            if (!includes) {
                break;
            }
        }
        if (includes) {
            child.pattern = child.pattern ? child.pattern + "," + item.dsn : item.dsn;
        }

        return includes;
    }

    public applyPatternsToChildren(children: IZoweDatasetTreeNode[], patterns: DatasetMatch[]): void {
        for (const child of children.filter((c) => !(c instanceof NavigationTreeItem) && c.label !== vscode.l10n.t("No data sets found"))) {
            for (const item of patterns.filter((p) => p.member && this.patternAppliesToChild(child, p))) {
                // Only apply to PDS that match the given patterns
                if (SharedContext.isPds(child)) {
                    child.memberPattern = child.memberPattern ? child.memberPattern + "," + item.member : item.member;
                    if (!SharedContext.isFilterFolder(child)) {
                        // Reset to clean context: stripped of _fav and profile suffix
                        // Filtered PDS must not be favoritable; withProfile re-adds the profile at the end
                        child.contextValue = Constants.DS_PDS_CONTEXT + Constants.FILTER_SEARCH;
                    }
                    let setIcon: IconUtils.IIconItem;
                    if (child.collapsibleState === vscode.TreeItemCollapsibleState.Collapsed) {
                        setIcon = IconGenerator.getIconById(IconUtils.IconId.filterFolder);
                    } else if (child.collapsibleState === vscode.TreeItemCollapsibleState.Expanded) {
                        setIcon = IconGenerator.getIconById(IconUtils.IconId.filterFolderOpen);
                    }
                    if (setIcon) {
                        child.iconPath = setIcon.path;
                    }
                }
            }
            child.contextValue = SharedContext.withProfile(child);
        }
    }

    public async datasetFilterPrompt(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.datasetFilterPrompt called.");
        let pattern: string;
        await this.checkCurrentProfile(node);

        if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
            ZoweLogger.warn(`[DatasetTree.datasetFilterPrompt] Cancelled because profile ${node.getProfileName()} is not validated`);
            return;
        }

        if (SharedContext.isSessionNotFav(node)) {
            if (node.inFilterPrompt) {
                ZoweLogger.debug("[DatasetTree.datasetFilterPrompt] Cancelled because filter prompt is already open for this node");
                return;
            }
            ZoweLogger.debug(vscode.l10n.t("Prompting the user for a data set pattern"));
            node.inFilterPrompt = true;
            try {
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
                            : new FilterDescriptor(DatasetTree.defaultDialogText);
                        quickpick.items = [createPick, historySeparator, ...items];
                    });

                    const createPick = new FilterDescriptor(DatasetTree.defaultDialogText);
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
                            pattern = quickpick.value.trim();
                        } else {
                            // Fall back to input box if no text was entered
                            const options: vscode.InputBoxOptions = {
                                prompt: vscode.l10n.t("Search data sets: use a comma to separate multiple patterns"),
                            };
                            pattern = await Gui.showInputBox(options);
                            if (!pattern) {
                                return;
                            }
                        }
                    } else {
                        // User selected an existing filter - show input box with the filter pre-filled for editing
                        const options: vscode.InputBoxOptions = {
                            prompt: vscode.l10n.t("Search data sets: use a comma to separate multiple patterns"),
                            value: choice.label, // Pre-fill with the selected filter
                        };
                        pattern = await Gui.showInputBox(options);
                        if (!pattern) {
                            Gui.showMessage(vscode.l10n.t("You must enter a pattern."));
                            return;
                        }
                    }
                } else {
                    // No search history, use input box directly
                    const options: vscode.InputBoxOptions = {
                        prompt: vscode.l10n.t("Search data sets: use a comma to separate multiple patterns"),
                    };
                    pattern = await Gui.showInputBox(options);
                    if (!pattern) {
                        Gui.showMessage(vscode.l10n.t("You must enter a pattern."));
                        return;
                    }
                }
            } finally {
                node.inFilterPrompt = false;
            }
        } else {
            // executing search from saved search in favorites
            pattern = node.getLabel() as string;
            const sessionName = node.getProfileName();
            await this.addSession({ sessionName });
            const nonFavNode = this.mSessionNodes.find((tempNode) => tempNode.label.toString() === sessionName);
            if (!nonFavNode.getSession().ISession.user || !nonFavNode.getSession().ISession.password) {
                nonFavNode.getSession().ISession.user = node.getSession().ISession.user;
                nonFavNode.getSession().ISession.password = node.getSession().ISession.password;
                nonFavNode.getSession().ISession.base64EncodedAuth = node.getSession().ISession.base64EncodedAuth;
            }
        }
        let profile: imperative.IProfileLoaded;
        try {
            profile = Constants.PROFILES_CACHE.loadNamedProfile(node.getProfileName());
        } catch (e) {
            ZoweLogger.warn(e);
            return;
        }
        await this.filterTreeByPattern(node, profile, pattern, true);
    }

    public async filterTreeByPattern(
        node: IZoweDatasetTreeNode,
        profile: imperative.IProfileLoaded,
        pattern: string,
        addToHistory?: boolean
    ): Promise<void> {
        ZoweLogger.trace("DatasetTree.filterTreeByPattern called.");
        await AuthUtils.updateNodeToolTip(node, profile);
        // looking for members in pattern
        node.patternMatches = this.extractPatterns(pattern);
        const dsPattern = this.buildFinalPattern(node.patternMatches);
        if (dsPattern.length != 0) {
            node.pattern = dsPattern.toUpperCase();
        } else {
            node.pattern = pattern.toUpperCase();
        }
        const toolTipList: string[] = (node.tooltip as string).split("\n");
        const patternIndex = toolTipList.findIndex((key) => key.startsWith(vscode.l10n.t("Pattern: ")));
        if (patternIndex === -1) {
            toolTipList.push(`${vscode.l10n.t("Pattern: ")}${pattern}`);
        } else {
            toolTipList[patternIndex] = `${vscode.l10n.t("Pattern: ")}${pattern}`;
        }
        node.tooltip = toolTipList.join("\n");
        if (!SharedContext.isFavorite(node)) {
            node.resourceUri = node.resourceUri.with({ query: `pattern=${pattern}` });
        }
        node.dirty = true;

        if (node.collapsibleState !== vscode.TreeItemCollapsibleState.Expanded) {
            // The node is refreshed when its expanded & marked dirty, no need to call nodeDataChanged
            await TreeViewUtils.expandNode(node, this);
        } else {
            // Refresh node in tree view to represent new data set pattern(s)
            this.nodeDataChanged(node);
        }
        if (addToHistory) {
            this.addSearchHistory(pattern, profile);
        }

        // Update context menu for session node
        if (SharedContext.isDsSession(node) && !SharedContext.isFavorite(node)) {
            this.updateSessionFilterFavContext(node.getProfileName());
        }
    }

    public checkFilterPattern(dsName: string, itemName: string): boolean {
        ZoweLogger.trace("DatasetTree.checkFilterPattern called.");
        if (!itemName.includes("*")) {
            return dsName ? dsName.localeCompare(itemName.toUpperCase()) === 0 : false;
        }

        if (!dsName) {
            return false;
        }

        let existing = false;
        if (!/(\*?)(\w+)(\*)(\w+)(\*?)/.test(itemName)) {
            if (/^(\*)$/.test(itemName)) {
                existing = true;
            }
            if (itemName.startsWith("*") && itemName.endsWith("*")) {
                existing = dsName.includes(itemName.toUpperCase().replace(/\*/g, ""));
            }
            if (!itemName.startsWith("*") && itemName.endsWith("*")) {
                existing = dsName.startsWith(itemName.toUpperCase().replace(/\*/g, ""));
            }
            if (itemName.startsWith("*") && !itemName.endsWith("*")) {
                existing = dsName.endsWith(itemName.toUpperCase().replace(/\*/g, ""));
            }
        } else {
            let value: string;
            let split: string[];
            let isExist: boolean;
            if (/(^\w+)(\*)(\w+)(\*)/.test(itemName)) {
                value = itemName.slice(0, itemName.length - 1);
                split = value.split("*");
                isExist = dsName.startsWith(split[0].toUpperCase());
                if (isExist) {
                    existing = dsName.includes(split[1].toUpperCase());
                }
            }
            if (/(^\*)(\w+)(\*)(\w+)$/.test(itemName)) {
                value = itemName.slice(1, itemName.length);
                split = value.split("*");
                isExist = dsName.endsWith(split[1].toUpperCase());
                if (isExist) {
                    existing = dsName.includes(split[0].toUpperCase());
                }
            }
            if (/(^\*)(\w+)(\*)(\w+)(\*)$/.test(itemName)) {
                value = itemName.slice(1, itemName.length);
                value = value.slice(0, itemName.lastIndexOf("*") - 1);
                split = value.split("*");
                for (const i of split) {
                    isExist = dsName.includes(i.toUpperCase());
                }
                if (isExist) {
                    existing = true;
                }
            }
        }
        return existing;
    }

    /**
     * Focuses on a specific data set in the dataset tree based on the current state of the tree.
     *
     * If the data set is not currently in the data sets filter, first check if it is in favourites.
     * If it is, open that one, if not, fall back to setting the filter to that data set and then open it in the tree.
     * Do not add filter to history.
     *
     * @param dsName - The name of the data set to focus on
     * @param sessProfile - The session profile to use for the operation
     * @returns {boolean} - True if the data set was found or successfully filtered (even if expansion fails), false only if filtering fails
     */
    public async focusOnDsInTree(dsName: string, sessProfile: imperative.IProfileLoaded): Promise<boolean> {
        // Only look at the session node that matches the profile used for this action
        const sessionNode = this.findMatchingProfileInArray(this.mSessionNodes, sessProfile.name);
        // Try to find in the session node that matches the given profile
        if (sessionNode) {
            const children = await sessionNode.getChildren();
            const foundNode = children.find((child) => child.label?.toString().toUpperCase() === dsName.toUpperCase());
            if (foundNode) {
                try {
                    await this.getTreeView().reveal(foundNode, { select: true, focus: true, expand: true });
                } catch (error) {
                    ZoweLogger.warn(
                        vscode.l10n.t({
                            message: "Failed to expand PDS {0}: {1}",
                            args: [dsName, error.message],
                            comment: ["PDS name", "Error message"],
                        })
                    );
                    // Still return true as the node was found and revealed, even if expansion failed
                }
                return true;
            }
        }

        // Try to find in favorites under the matching profile node
        const favProfileNode = this.findMatchingProfileInArray(this.mFavorites, sessProfile.name);
        if (favProfileNode?.children && favProfileNode.children.length > 0) {
            const foundNode = favProfileNode.children.find((child) => child.label?.toString().toUpperCase() === dsName.toUpperCase());
            if (foundNode) {
                try {
                    // Cannot just reveal foundNode as it will not expand out fully
                    await this.getTreeView().reveal(favProfileNode, { expand: true });
                    await this.getTreeView().reveal(foundNode, { select: true, focus: true, expand: true });
                } catch (error) {
                    ZoweLogger.warn(
                        vscode.l10n.t({
                            message: "Failed to expand PDS {0} in favorites: {1}",
                            args: [dsName, error.message],
                            comment: ["PDS name", "Error message"],
                        })
                    );
                    // Still return true as the node was found and revealed, even if expansion failed
                }
                return true;
            }
        }

        // Not found: set filter on the session node and reveal
        if (sessionNode) {
            sessionNode.pattern = dsName.toUpperCase();
            sessionNode.dirty = true;
            try {
                await this.filterTreeByPattern(sessionNode, sessProfile, dsName);
            } catch (error) {
                ZoweLogger.error(
                    vscode.l10n.t({
                        message: "Failed to filter tree for PDS {0}: {1}",
                        args: [dsName, error.message],
                        comment: ["PDS name", "Error message"],
                    })
                );
                return false;
            }

            // Wait for children to be loaded after filtering
            const children = await sessionNode.getChildren();
            const pdsNode = children.find((child) => child.label?.toString().toUpperCase() === dsName.toUpperCase());
            if (pdsNode) {
                try {
                    await this.getTreeView().reveal(pdsNode, { select: true, focus: true, expand: true });
                } catch (error) {
                    ZoweLogger.warn(
                        vscode.l10n.t({
                            message: "PDS {0} was filtered successfully but failed to expand: {1}. This may occur with large PDSs.",
                            args: [dsName, error.message],
                            comment: ["PDS name", "Error message"],
                        })
                    );
                    // Return true because filtering succeeded - the PDS is now visible in the tree
                    // even if we couldn't expand it (common with large PDSs with 10k+ members)
                }
                return true;
            }
            // Filtering succeeded but node not found in children after loading
            // This can happen if the dataset doesn't exist or doesn't match the filter
            ZoweLogger.debug(
                vscode.l10n.t({
                    message: "PDS {0} was not found after filtering. The dataset may not exist or may not match the filter criteria.",
                    args: [dsName],
                    comment: ["PDS name"],
                })
            );
        }
        return false;
    }

    /**
     * Rename data set member
     *
     * @param node - The node
     */
    private async renameDataSetMember(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.renameDataSetMember called.");
        const beforeMemberName = node.label as string;
        const options: vscode.InputBoxOptions = {
            value: beforeMemberName,
            validateInput: (text) => {
                return DatasetUtils.validateMemberName(text) === true ? null : vscode.l10n.t("Enter valid member name");
            },
        };
        let afterMemberName = await Gui.showInputBox(options);
        if (!afterMemberName) {
            Gui.showMessage(vscode.l10n.t("Rename Operation cancelled."));
            return;
        }
        afterMemberName = afterMemberName.toUpperCase();

        ZoweLogger.debug(
            vscode.l10n.t({
                message: "Renaming data set {0}",
                args: [afterMemberName],
                comment: ["Old data set name"],
            })
        );
        if (afterMemberName && afterMemberName !== beforeMemberName) {
            const extension = path.parse(node.resourceUri.path).ext;
            const newUri = node.resourceUri.with({
                path: path.posix.join(path.posix.dirname(node.resourceUri.path), extension ? afterMemberName.concat(extension) : afterMemberName),
            });
            await vscode.workspace.fs.rename(node.resourceUri, newUri, { overwrite: false });
            node.resourceUri = newUri;
            node.label = afterMemberName;
            node.tooltip = afterMemberName;
            node.command.arguments = [node.resourceUri];
            const otherParent = this.findEquivalentNode(
                node.getParent() as IZoweDatasetTreeNode,
                SharedContext.isFavorite(node.getParent()) || SharedContext.isFavoriteDescendant(node)
            );
            if (otherParent) {
                const otherMember = otherParent.children.find((child) => child.label === beforeMemberName);
                if (otherMember) {
                    otherMember.label = afterMemberName;
                    otherMember.tooltip = afterMemberName;
                    otherMember.resourceUri = node.resourceUri;
                    otherMember.command = node.command;
                }
                this.refreshElement(otherParent as IZoweDatasetTreeNode);
            }
            this.refreshElement(node.getParent() as IZoweDatasetTreeNode);

            // Restore focus to the renamed node and show confirmation message
            await this.getTreeView().reveal(node, { select: true, focus: true });
            Gui.showMessage(
                vscode.l10n.t({
                    message: "Member renamed from {0} to {1}",
                    args: [beforeMemberName, afterMemberName],
                    comment: ["Old member name", "New member name"],
                })
            );
        }
    }

    /**
     * Rename data set
     *
     * @param node - The node
     */
    private async renameDataSet(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("DatasetTree.renameDataSet called.");
        const beforeDataSetName = node.label as string;
        const options: vscode.InputBoxOptions = {
            value: beforeDataSetName,
            validateInput: (text) => {
                return DatasetUtils.validateDataSetName(text) === true ? null : vscode.l10n.t("Enter a valid data set name.");
            },
        };
        let afterDataSetName = await Gui.showInputBox(options);
        if (!afterDataSetName) {
            Gui.showMessage(vscode.l10n.t("Rename Operation cancelled."));
            return;
        }
        afterDataSetName = afterDataSetName.toUpperCase();

        ZoweLogger.debug(
            vscode.l10n.t({
                message: "Renaming data set {0}",
                args: [afterDataSetName],
                comment: ["Old data set name"],
            })
        );
        if (afterDataSetName && afterDataSetName !== beforeDataSetName) {
            const extension = DatasetUtils.getExtension(afterDataSetName);
            const newUri = node.resourceUri.with({
                path: path.posix.join(path.posix.dirname(node.resourceUri.path), extension ? afterDataSetName.concat(extension) : afterDataSetName),
            });
            await vscode.workspace.fs.rename(node.resourceUri, newUri, { overwrite: false });

            // Rename corresponding node in Sessions or Favorites section (whichever one Rename wasn't called from)
            if (SharedContext.isFavorite(node)) {
                const profileName = node.getProfileName();
                this.renameNode(profileName, beforeDataSetName, afterDataSetName);
            } else {
                this.renameFavorite(node, afterDataSetName);
            }
            // Rename the node that was clicked on
            node.resourceUri = newUri;
            node.label = afterDataSetName;
            node.tooltip = afterDataSetName;

            if (SharedContext.isPds(node)) {
                for (const child of node.children) {
                    child.resourceUri = child.resourceUri.with({
                        path: path.posix.join(newUri.path, child.resourceUri.path.substring(child.resourceUri.path.lastIndexOf("/") + 1)),
                    });
                    child.command = {
                        title: "",
                        command: "vscode.open",
                        arguments: [child.resourceUri],
                    };
                }
            } else if (node.contextValue.includes(Constants.DS_DS_CONTEXT)) {
                node.command = {
                    title: "",
                    command: "vscode.open",
                    arguments: [node.resourceUri],
                };
            }

            this.refreshElement(node.getParent() as IZoweDatasetTreeNode);
            this.updateFavorites();

            // Restore focus to the renamed node and show confirmation message
            await this.getTreeView().reveal(node, { select: true, focus: true });
            Gui.showMessage(
                vscode.l10n.t({
                    message: "Data set renamed from {0} to {1}",
                    args: [beforeDataSetName, afterDataSetName],
                    comment: ["Old data set name", "New data set name"],
                })
            );
        }
    }

    /**
     * Sorts some (or all) PDS children nodes using the given sorting method.
     * @param node The session whose PDS members should be sorted, or a PDS whose children should be sorted
     * @param sortOpts The sorting options to use
     * @param isSession whether the node is a session
     */
    public updateSortForNode(node: IZoweDatasetTreeNode, sortOpts: Sorting.NodeSort, isSession: boolean): void {
        node.sort = sortOpts;

        if (isSession) {
            // if a session was selected, apply this sort to ALL PDS members
            if (node.children?.length > 0) {
                // children nodes already exist, sort and repaint to avoid extra refresh
                for (const c of node.children) {
                    if (SharedContext.isPds(c) && c.children) {
                        c.sort = node.sort;
                        for (const ch of c.children) {
                            // remove any descriptions from child nodes
                            ch.description = "";
                        }

                        c.children.sort(ZoweDatasetNode.sortBy(node.sort));
                        this.nodeDataChanged(c);
                    }
                }
            }
        } else if (node.children?.length > 0) {
            for (const c of node.children) {
                // remove any descriptions from child nodes
                c.description = "";
            }
            // children nodes already exist, sort and repaint to avoid extra refresh
            node.children.sort(ZoweDatasetNode.sortBy(node.sort));
            this.nodeDataChanged(node);
        }
    }

    /**
     * Presents a dialog to the user with options and methods for sorting PDS members.
     * @param node The node that was interacted with (via icon or right-click -> "Sort PDS members...")
     */
    public async sortPdsMembersDialog(node: IZoweDatasetTreeNode): Promise<void> {
        const isSession = SharedContext.isSession(node);

        // Read default options from settings if a user hasn't selected any sort options yet
        let sortOpts =
            node.sort ??
            SharedUtils.getDefaultSortOptions(DatasetUtils.DATASET_SORT_OPTS, Constants.SETTINGS_DS_DEFAULT_SORT, Sorting.DatasetSortOpts);

        // Override the default sort method if the node already has sort setting in persistence
        // But only do this if the user hasn't already selected a sort method for this node in the current session
        if (node.sort == null) {
            const sortSetting = this.getSortSetting(node);
            if (sortSetting) {
                sortOpts = sortSetting;
            }
        }

        // Adapt menus to user based on the node that was interacted with
        const specifier = isSession
            ? vscode.l10n.t({
                  message: "all PDS members in {0}",
                  args: [node.label as string],
                  comment: ["Node label"],
              })
            : vscode.l10n.t({
                  message: "the PDS members in {0}",
                  args: [node.label as string],
                  comment: ["Node label"],
              });
        const selection = await Gui.showQuickPick(
            DatasetUtils.DATASET_SORT_OPTS.map((opt, i) => ({
                label: sortOpts.method === i ? `${opt} $(check)` : opt,
                description: i === DatasetUtils.DATASET_SORT_OPTS.length - 1 ? Constants.SORT_DIRS[sortOpts.direction] : null,
            })),
            {
                placeHolder: vscode.l10n.t({
                    message: "Select a sorting option for {0}",
                    args: [specifier],
                    comment: ["Specifier"],
                }),
            }
        );
        if (selection == null) {
            return;
        }

        if (selection.label === DatasetUtils.DATASET_SORT_OPTS[4]) {
            // Update sort direction (if a new one was provided)
            const dir = await Gui.showQuickPick(Constants.SORT_DIRS, {
                placeHolder: vscode.l10n.t("Select a sorting direction"),
            });
            if (dir != null) {
                node.sort = {
                    ...sortOpts,
                    direction: Constants.SORT_DIRS.indexOf(dir),
                };
            }
            await this.sortPdsMembersDialog(node);
            return;
        }

        const selectionText = selection.label.replace(" $(check)", "");
        const sortMethod = DatasetUtils.DATASET_SORT_OPTS.indexOf(selectionText);
        if (sortMethod === -1) {
            return;
        }

        // Update sort for node based on selections
        this.updateSortForNode(node, { ...sortOpts, method: sortMethod }, isSession);

        // Update sort for node in persistent storage
        this.addSortSetting(node, { ...sortOpts, method: sortMethod });
        Gui.setStatusBarMessage(
            `$(check) ${vscode.l10n.t({
                message: "Sorting updated for {0}",
                args: [node.label as string],
                comment: ["Node label"],
            })}`,
            Constants.MS_PER_SEC * 4
        );
    }

    /**
     * Updates or resets the filter for a given data set node.
     * @param node The node whose filter should be updated/reset
     * @param newFilter Either a valid `DatasetFilter` object, or `null` to reset the filter
     * @param isSession Whether the node is a session
     */
    public updateFilterForNode(node: IZoweDatasetTreeNode, newFilter: Sorting.DatasetFilter | null, isSession: boolean): void {
        const oldFilter = node.filter;
        node.filter = newFilter;
        node.description = newFilter
            ? vscode.l10n.t({
                  message: "Filter: {0}",
                  args: [newFilter.value],
                  comment: ["Filter value"],
              })
            : null;
        this.nodeDataChanged(node);

        // if a session was selected, apply this sort to all PDS members
        if (isSession) {
            if (node.children?.length > 0) {
                // children nodes already exist, sort and repaint to avoid extra refresh
                for (const c of node.children) {
                    const asDs = c;

                    // PDS-level filters should have precedence over a session-level filter
                    if (asDs.filter != null) {
                        continue;
                    }

                    if (SharedContext.isPds(c)) {
                        // If there was an old session-wide filter set: refresh to get any
                        // missing nodes - new filter will be applied
                        if (oldFilter != null) {
                            this.refreshElement(c);
                            continue;
                        }

                        if (newFilter != null && c.children?.length > 0) {
                            c.children = c.children.filter(ZoweDatasetNode.filterBy(newFilter));
                            this.nodeDataChanged(c);
                        } else {
                            this.refreshElement(c);
                        }
                    }
                }
            }
            return;
        }

        // Updating filter for PDS node
        // if a filter was already set for either session or PDS, just refresh to grab any missing nodes
        const sessionFilterPresent = (node.getSessionNode() as IZoweDatasetTreeNode).filter;
        if (oldFilter != null || sessionFilterPresent != null) {
            this.refreshElement(node);
            return;
        }

        // since there wasn't a previous filter, sort and repaint existing nodes
        if (newFilter != null && node.children?.length > 0) {
            node.children = node.children.filter(ZoweDatasetNode.filterBy(newFilter));
            this.nodeDataChanged(node);
        }
    }

    /**
     * Presents a dialog to the user with options and methods for sorting PDS members.
     * @param node The data set node that was interacted with (via icon or right-click => "Filter PDS members...")
     */
    public async filterPdsMembersDialog(node: IZoweDatasetTreeNode): Promise<void> {
        const isSession = SharedContext.isSession(node);

        // Adapt menus to user based on the node that was interacted with
        const specifier = isSession
            ? vscode.l10n.t({
                  message: "all PDS members in {0}",
                  args: [node.label as string],
                  comment: ["Node label"],
              })
            : vscode.l10n.t({
                  message: "the PDS members in {0}",
                  args: [node.label as string],
                  comment: ["Node label"],
              });
        const clearFilter = isSession
            ? `$(clear-all) ${vscode.l10n.t("Clear filter for profile")}`
            : `$(clear-all) ${vscode.l10n.t("Clear filter for PDS")}`;
        const selection = (
            await Gui.showQuickPick(
                [
                    ...DatasetUtils.DATASET_FILTER_OPTS.map(({ label, method }) => (node.filter?.method === method ? `${label} $(check)` : label)),
                    clearFilter,
                ],
                {
                    placeHolder: vscode.l10n.t({
                        message: "Set a filter for {0}",
                        args: [specifier],
                        comment: ["Specifier"],
                    }),
                }
            )
        )?.replace(" $(check)", "");

        const filterMethod = DatasetUtils.DATASET_FILTER_OPTS.find(({ label }) => label === selection)?.method ?? -1;

        const userDismissed = filterMethod < 0;
        if (userDismissed || selection === clearFilter) {
            if (selection === clearFilter) {
                this.updateFilterForNode(node, null, isSession);
                Gui.setStatusBarMessage(
                    `$(check) ${vscode.l10n.t({
                        message: "Filter cleared for {0}",
                        args: [node.label as string],
                        comment: ["Node label"],
                    })}`,
                    Constants.MS_PER_SEC * 4
                );
            }
            return;
        }

        const dateValidation = (value: string): string => {
            const parts = value.split(",").map((v) => v.trim());
            return parts.every((p) => p.length > 0 && dayjs(p).isValid()) ? null : vscode.l10n.t("Invalid date format specified");
        };

        const getValidation = (): ((value: string) => string) => {
            if (filterMethod === Sorting.DatasetFilterOpts.LastModified || filterMethod === Sorting.DatasetFilterOpts.DateCreated) {
                return dateValidation;
            }
            return (val: string): string => (val.split(",").every((v) => v.trim().length > 0) ? null : vscode.l10n.t("Invalid filter specified"));
        };

        const placeholders: Partial<Record<Sorting.DatasetFilterOpts, string>> = {
            [Sorting.DatasetFilterOpts.Name]: vscode.l10n.t("e.g. MEM* or MEM1,MEM2"),
        };

        const filter = await Gui.showInputBox({
            title: vscode.l10n.t("Enter a value to filter by"),
            placeHolder: placeholders[filterMethod] ?? "",
            validateInput: getValidation(),
        });

        // User dismissed filter entry, go back to filter selection
        if (filter == null) {
            await this.filterPdsMembersDialog(node);
            return;
        }

        // Update filter for node based on selection & filter entry
        this.updateFilterForNode(
            node,
            {
                method: filterMethod as Sorting.DatasetFilterOpts,
                value: filter,
            },
            isSession
        );
        Gui.setStatusBarMessage(
            `$(check) ${vscode.l10n.t({
                message: "Filter updated for {0}",
                args: [node.label as string],
                comment: ["Node label"],
            })}`,
            Constants.MS_PER_SEC * 4
        );
    }

    public async openWithEncoding(node: IZoweDatasetTreeNode, encoding?: ZosEncoding): Promise<void> {
        encoding ??= await SharedUtils.promptForEncoding(node);
        if (encoding !== undefined) {
            if (!(await FsAbstractUtils.confirmForUnsavedDoc(node.resourceUri))) {
                return;
            }
            node.setEncoding(encoding);
            await node.openDs(true, false, this);
        }
    }

    public get persistence(): ZowePersistentFilters {
        return this.mPersistence;
    }
}
