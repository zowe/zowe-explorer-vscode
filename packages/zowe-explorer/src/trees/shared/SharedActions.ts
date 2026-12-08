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
import * as path from "path";
import {
    FileManagement,
    FsAbstractUtils,
    Gui,
    handleError,
    IZoweTree,
    IZoweTreeNode,
    IZoweUSSTreeNode,
    Types,
    ZoweScheme,
} from "@zowe/zowe-explorer-api";
import { Profiles } from "../../configuration/Profiles";
import { Constants } from "../../configuration/Constants";
import { SharedUtils } from "./SharedUtils";
import { SharedContext } from "./SharedContext";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { TreeViewUtils } from "../../utils/TreeViewUtils";
import { FilterItem, FilterDescriptor } from "../../management/FilterManagement";
import { AuthUtils } from "../../utils/AuthUtils";
import { SharedTreeProviders } from "./SharedTreeProviders";
import { ZoweExplorerExtender } from "../../extending/ZoweExplorerExtender";
import type { ZoweTreeProvider } from "../ZoweTreeProvider";
import { ProfilesUtils } from "../../utils/ProfilesUtils";
import { ReadOnlyManagement } from "../../management/ReadOnlyManagement";
import { WorkspaceTrustFlag } from "../../configuration/WorkspaceTrustFlag";
import { getApprovedProjectDir, trustLogWorkspace } from "../../configuration/WorkspaceTrust";

export class SharedActions {
    private static refreshInProgress = false;

    /**
     * Returns true if a profile refresh is currently in progress
     */
    public static isRefreshInProgress(): boolean {
        return SharedActions.refreshInProgress;
    }

    /**
     * Search for matching items loaded in data set or USS tree
     *
     */
    public static async searchInAllLoadedItems(
        datasetProvider?: Types.IZoweDatasetTreeType,
        ussFileProvider?: Types.IZoweUSSTreeType
    ): Promise<void> {
        ZoweLogger.trace("shared.actions.searchInAllLoadedItems called.");
        let pattern: string;
        const items: Types.IZoweNodeType[] = [];
        const qpItems = [];
        const quickpick = Gui.createQuickPick();
        quickpick.placeholder = vscode.l10n.t("Enter a filter");
        quickpick.ignoreFocusOut = true;
        quickpick.onDidChangeValue((value) => {
            if (value) {
                quickpick.items = SharedUtils.filterTreeByString(value, qpItems);
            } else {
                quickpick.items = [...qpItems];
            }
        });

        // Get loaded items from Tree Providers
        if (datasetProvider) {
            const newItems = await datasetProvider.getAllLoadedItems();
            items.push(...newItems);
        }
        if (ussFileProvider) {
            const newItems = await ussFileProvider.getAllLoadedItems();
            items.push(...newItems);
        }

        if (items.length === 0) {
            Gui.showMessage(vscode.l10n.t("No items are loaded in the tree."));
            return;
        }

        let qpItem: vscode.QuickPickItem;
        for (const item of items) {
            if (SharedContext.isDs(item) || SharedContext.isPdsNotFav(item) || SharedContext.isVsam(item)) {
                if (SharedContext.isDsMember(item)) {
                    qpItem = new FilterItem({
                        text: `[${item.getSessionNode().label.toString()}]: ${item.getParent().label.toString()}(${item.label.toString()})`,
                        description: "Data Set Member",
                    });
                } else {
                    qpItem = new FilterItem({
                        text: `[${item.getSessionNode().label.toString()}]: ${item.label.toString()}`,
                        description: "Data Set",
                    });
                }
                qpItems.push(qpItem);
            } else if (SharedContext.isUssDirectory(item) || SharedContext.isText(item) || SharedContext.isBinary(item)) {
                const filterItem = `[${item.getProfileName().trim()}]: ${item.getParent().fullPath}/${item.label.toString()}`;
                qpItem = new FilterItem({ text: filterItem, description: "USS" });
                qpItems.push(qpItem);
            }
        }
        quickpick.items = [...qpItems];

        quickpick.show();
        const choice = await Gui.resolveQuickPick(quickpick);
        if (!choice) {
            Gui.showMessage(vscode.l10n.t("You must enter a pattern."));
            return;
        } else {
            pattern = choice.label;
        }
        quickpick.dispose();

        if (pattern) {
            // Parse pattern for item name
            let filePath: string;
            let nodeName: string;
            let memberName: string;
            const sessionName = pattern.substring(1, pattern.indexOf("]"));
            if (pattern.indexOf("(") !== -1) {
                nodeName = pattern.substring(pattern.indexOf(" ") + 1, pattern.indexOf("("));
                memberName = pattern.substring(pattern.indexOf("(") + 1, pattern.indexOf(")"));
            } else if (pattern.indexOf("/") !== -1) {
                filePath = pattern.substring(pattern.indexOf(" ") + 1);
            } else {
                nodeName = pattern.substring(pattern.indexOf(" ") + 1);
            }

            // Find & reveal nodes in tree
            if (pattern.indexOf("/") !== -1) {
                // USS nodes
                const node = items.filter((item) => item.fullPath.trim() === filePath)[0];
                ussFileProvider.setItem(ussFileProvider.getTreeView(), node);

                if (node.contextValue !== Constants.USS_DIR_CONTEXT) {
                    // If selected item is file, open it in workspace
                    ussFileProvider.addSearchHistory(node.fullPath, node.getProfile());
                    const ussNode = node as IZoweUSSTreeNode;
                    await ussNode.openUSS(false, true, ussFileProvider);
                }
            } else {
                // Data set nodes
                const sessions = await datasetProvider.getChildren();
                const sessionNode = sessions.filter((session) => session.label.toString() === sessionName)[0];
                let children = await datasetProvider.getChildren(sessionNode);
                const node = children.filter((child) => child.label.toString() === nodeName)[0];

                if (memberName) {
                    // Members
                    children = await datasetProvider.getChildren(node);
                    const member = children.filter((child) => child.label.toString() === memberName)[0];
                    node.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
                    await datasetProvider.getTreeView().reveal(member, { select: true, focus: true, expand: false });

                    // Open in workspace
                    datasetProvider.addSearchHistory(`${nodeName}(${memberName})`, node.getProfile());
                    await vscode.commands.executeCommand(member.command.command, member.resourceUri);
                } else {
                    // PDS & SDS
                    await datasetProvider.getTreeView().reveal(node, { select: true, focus: true, expand: false });

                    // If selected node was SDS, open it in workspace
                    if (SharedContext.isDs(node)) {
                        datasetProvider.addSearchHistory(nodeName, node.getProfile());
                        await vscode.commands.executeCommand(node.command.command, node.resourceUri);
                    }
                }
            }
        }
    }

    public static async openRecentMemberPrompt(datasetTree: Types.IZoweDatasetTreeType, ussTree: Types.IZoweUSSTreeType): Promise<void> {
        ZoweLogger.trace("shared.actions.openRecentMemberPrompt called.");
        ZoweLogger.debug(vscode.l10n.t("Prompting the user to choose a recent member for editing"));
        let pattern: string;

        const fileHistory = [...datasetTree.getFileHistory(), ...ussTree.getFileHistory()];

        // Get user selection
        if (fileHistory.length > 0) {
            const createPick = new FilterDescriptor(vscode.l10n.t("Select a recent member to open"));
            const items: vscode.QuickPickItem[] = fileHistory.map((element) => new FilterItem({ text: element }));
            const quickpick = Gui.createQuickPick();
            quickpick.items = [createPick, ...items];
            quickpick.placeholder = vscode.l10n.t("Select a recent member to open");
            quickpick.ignoreFocusOut = true;
            quickpick.show();
            const choice = await Gui.resolveQuickPick(quickpick);
            quickpick.hide();
            if (!choice || choice === createPick) {
                Gui.showMessage(vscode.l10n.t("No selection made. Operation cancelled."));
                return;
            } else if (choice instanceof FilterDescriptor) {
                pattern = quickpick.value;
            } else {
                pattern = choice.label;
            }

            const sessionName = pattern.substring(1, pattern.indexOf("]")).trim();

            if (pattern.indexOf("/") > -1) {
                // USS file was selected
                const filePath = pattern.substring(pattern.indexOf("/"));
                const sessionNode = ussTree.mSessionNodes.find((sessNode) => sessNode.label.toString().toLowerCase() === sessionName.toLowerCase());
                if (!sessionNode) {
                    Gui.showMessage(vscode.l10n.t("Profile not found."));
                    return;
                }
                await ussTree.openItemFromPath(filePath, sessionNode);
            } else {
                // Data set was selected
                const sessionNode = datasetTree.mSessionNodes.find(
                    (sessNode) => sessNode.label.toString().toLowerCase() === sessionName.toLowerCase()
                );
                if (!sessionNode) {
                    Gui.showMessage(vscode.l10n.t("Profile not found."));
                    return;
                }
                await datasetTree.openItemFromPath(pattern, sessionNode);
            }
        } else {
            Gui.showMessage(vscode.l10n.t("No recent members found."));
        }
    }

    /**
     * Updates the icon state for a profile/session node to reflect the validation status after a refresh operation.
     * @param node The node whose icon needs updated
     * @returns The node after the changes are made (or with no changes if the profile has not been validated)
     */
    public static returnIconState(node: Types.IZoweNodeType, treeProvider: IZoweTree<IZoweTreeNode>): void {
        ZoweLogger.trace("shared.actions.returnIconState called.");

        const validationStatus = Profiles.getInstance().profilesForValidation.find((profile) => profile.name === node.getLabel());
        if (validationStatus == null) {
            // Don't change the node's icon if it hasn't been validated
            return;
        }

        // This is necessary because our tree providers implement ZoweTreeProvider, but they are passed around as an IZoweTree,
        // even though the base ZoweTreeProvider class does not implement the IZoweTree interface...
        // Something that can be addressed in v4.
        TreeViewUtils.updateNodeIcon(node, treeProvider as unknown as ZoweTreeProvider<IZoweTreeNode>);
    }

    public static resetValidationSettings(node: Types.IZoweNodeType, setting: boolean): Types.IZoweNodeType {
        ZoweLogger.trace("shared.actions.resetValidationSettings called.");
        if (setting) {
            Profiles.getInstance().enableValidationContext(node);
            // Ensure validation status is also reset
            node.contextValue = node.contextValue.replace(/(_Active)/g, "").replace(/(_Inactive)/g, "");
        } else {
            Profiles.getInstance().disableValidationContext(node);
        }
        return node;
    }

    public static async refreshProfiles(): Promise<void> {
        // Refresh profiles before anything else to ensure we have the latest state
        try {
            await Profiles.getInstance().refresh(ZoweExplorerApiRegister.getInstance());
        } catch (err) {
            void handleError(err, (error) => {
                ZoweLogger.error(error.message);
                ZoweExplorerExtender.showZoweConfigError(error.message);
            });
        }
    }

    /**
     * Updates tooltips for all session nodes in a tree provider.
     * This ensures profile hover information stays in sync with the current config state.
     * @param treeProvider The tree provider whose session nodes need tooltip updates
     */
    public static async updateSessionNodeTooltips(treeProvider: IZoweTree<IZoweTreeNode>): Promise<void> {
        ZoweLogger.trace("SharedActions.updateSessionNodeTooltips called.");

        const updatePromises = treeProvider.mSessionNodes.map(async (sessNode) => {
            const isFavoritesFolder = SharedContext.isFavoriteContext(sessNode);
            if (isFavoritesFolder) {
                return;
            }

            // Use getProfileName() instead of parsing label
            const profileName = sessNode.getProfileName ? sessNode.getProfileName() : sessNode.label.toString().trim();
            const profile = Profiles.getInstance().allProfiles.find((p) => p.name === profileName);

            if (profile) {
                try {
                    AuthUtils.updateNodeToolTip(sessNode, profile);
                    await Profiles.getInstance().updateProfileHoverInfo(sessNode);
                    (treeProvider as unknown as ZoweTreeProvider<IZoweTreeNode>).nodeDataChanged(sessNode);
                } catch (error) {
                    // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
                    ZoweLogger.warn(`Failed to update tooltip for session node ${profileName}: ${error.message || error}`);
                }
            }
        });
        await Promise.all(updatePromises);
    }

    // Profiles that disappeared because trust in the project folder was revoked, not because they were
    // deleted. Their sessions and favorites are hidden instead of removed, and come back if the
    // profiles do (trust is granted again).
    private static profilesHiddenByTrust = new Set<string>();

    /** Records which profiles disappeared when trust was revoked, and clears those that came back when it was granted again. */
    public static updateProfilesHiddenByTrust(profilesBefore: string[], profilesAfter: string[]): void {
        const available = new Set(profilesAfter);
        for (const name of profilesBefore) {
            if (!available.has(name)) {
                SharedActions.profilesHiddenByTrust.add(name);
            }
        }
        for (const name of available) {
            SharedActions.profilesHiddenByTrust.delete(name);
        }
    }

    public static async refreshProvider(treeProvider: IZoweTree<IZoweTreeNode>, refreshProfiles?: boolean): Promise<void> {
        if (refreshProfiles) {
            await SharedActions.refreshProfiles();
        }

        const isAvailable = (profileName: string): boolean => Profiles.getInstance().allProfiles.some((p) => p.name === profileName);
        TreeViewUtils.restoreHiddenSessionNodes(treeProvider, isAvailable);

        for (const sessNode of [...treeProvider.mSessionNodes, ...treeProvider.mFavorites]) {
            const isFavoritesFolder = sessNode.label.toString() === vscode.l10n.t("Favorites");
            if (isFavoritesFolder || isAvailable(sessNode.label.toString().trim())) {
                sessNode.dirty = true;
                SharedActions.returnIconState(sessNode, treeProvider);
                if (!isFavoritesFolder) {
                    AuthUtils.syncSessionNode((profile) => ZoweExplorerApiRegister.getCommonApi(profile), sessNode);
                }
                treeProvider.refreshElement(sessNode);
            } else if (SharedActions.profilesHiddenByTrust.has(sessNode.label.toString().trim())) {
                // Only unavailable because trust was revoked: hide the node but keep
                // its saved session, favorites and history.
                TreeViewUtils.hideSessionNode(treeProvider, sessNode);
            } else {
                await TreeViewUtils.removeSession(treeProvider, sessNode.label.toString().trim());
            }
        }

        for (const profType of ZoweExplorerApiRegister.getInstance().registeredApiTypes()) {
            await TreeViewUtils.addDefaultSession(treeProvider, profType);
        }

        // Update tooltips for all session nodes after refresh
        await SharedActions.updateSessionNodeTooltips(treeProvider);

        treeProvider.refresh();
    }

    /**
     * Refreshes profiles and tree providers.
     */
    public static async refreshAll(): Promise<void> {
        ZoweLogger.trace("refresh.refreshAll called.");

        if (!WorkspaceTrustFlag.isTrusted) {
            // While disabled, only user-level configuration is available. Refreshing against it
            // would delete saved sessions, favorites and history for the missing profiles. The
            // trees are refreshed when trust is granted.

            ZoweLogger.debug(`refreshAll skipped pending the folder trust decision in workspace ${trustLogWorkspace()}`);
            return;
        }

        if (SharedActions.refreshInProgress) {
            // Discard duplicate calls to `refreshAll` when a tree provider isn't specified
            ZoweLogger.debug("Profile refresh already in progress, skipping");
            return;
        }
        SharedActions.refreshInProgress = true;

        await SharedActions.refreshProfiles();

        for (const provider of Object.values(SharedTreeProviders.providers)) {
            await SharedActions.refreshProvider(provider, false);
        }

        SharedActions.refreshInProgress = false;
    }

    /**
     * Zowe Explorer VS Code command `zowe.updateSchema` prompting user which if multiple levels in use,
     * to update profile configuration schemas
     */
    public static async updateSchemaCommand(): Promise<void> {
        let profileInfo: imperative.ProfileInfo;
        const zoweDir = FileManagement.getZoweDir();
        // Use the approved project folder, like every other config reader. Without one, pass
        // `false`: `undefined` would make Imperative search from the extension host's working directory.
        const projectDir = getApprovedProjectDir();
        try {
            profileInfo = await ProfilesUtils.setupProfileInfo();
            await profileInfo.readProfilesFromDisk({ homeDir: zoweDir, projectDir: projectDir ?? false });
        } catch (error) {
            ZoweLogger.warn(error);
            ZoweExplorerExtender.showZoweConfigError(error.message);
        }
        let updateProjectSchema = false;

        // if project config prompt for options
        const configLayers = await Profiles.getInstance().getConfigLayers();
        const uniquePaths = new Set();
        const existingLayers = configLayers?.filter((layer) => {
            const normalized = path.normalize(layer.path);
            if (!uniquePaths.has(normalized)) {
                uniquePaths.add(normalized);
                return true;
            }
            return false;
        });
        const layersInUse: imperative.IConfigLayer[] = [];
        existingLayers?.forEach((layer) => {
            if (layer.global) {
                layersInUse.push(layer);
            }
            if (projectDir != null && layer.path.includes(projectDir)) {
                layersInUse.push(layer);
            }
        });
        if (layersInUse.length > 1) {
            const qpOptions: vscode.QuickPickOptions = {
                title: vscode.l10n.t("Update Zowe configuration schema"),
                placeHolder: vscode.l10n.t("Choose the schema location(s) to update."),
                ignoreFocusOut: true,
                canPickMany: false,
            };

            const global = new FilterItem({ text: vscode.l10n.t("Update Global schema only"), show: true });
            const both = new FilterItem({ text: vscode.l10n.t("Update Global and Project level schemas"), show: true });
            const qpItems: vscode.QuickPickItem[] = [];
            qpItems.push(global);
            qpItems.push(both);
            const response = await Gui.showQuickPick(qpItems, qpOptions);
            if (!response) {
                Gui.infoMessage(vscode.l10n.t("Operation cancelled"));
                return;
            }
            if (response.label === both.label) {
                updateProjectSchema = true;
            }
        } else {
            if (!layersInUse[0]?.global) {
                updateProjectSchema = true;
            }
        }

        const profileTypeConfigurations = Constants.PROFILES_CACHE.getConfigArray();
        ProfilesUtils.updateSchema(profileInfo, profileTypeConfigurations, updateProjectSchema);
    }

    private static findLoadedNodes(nodes: IZoweTreeNode[], uri: vscode.Uri): IZoweTreeNode[] {
        const found: IZoweTreeNode[] = [];
        for (const node of nodes) {
            if (node == null) {
                continue;
            }
            const nodeUri = node.resourceUri;
            // Grouping nodes such as Favorites have no resource URI.
            if (nodeUri?.scheme === uri.scheme) {
                if (nodeUri.path === uri.path) {
                    found.push(node);
                    continue;
                }
                if (!uri.path.startsWith(`${nodeUri.path.replace(/\/+$/, "")}/`)) {
                    continue;
                }
            }
            found.push(...SharedActions.findLoadedNodes(node.children ?? [], uri));
        }
        return found;
    }

    /**
     * Makes a tree node or editor read-only or writable
     */
    public static async toggleReadOnly(target: IZoweTreeNode | vscode.Uri | undefined, readOnly: boolean): Promise<void> {
        if (target == null) {
            return SharedActions.toggleEditorReadOnly(vscode.window.activeTextEditor?.document.uri, readOnly);
        }
        if (target instanceof vscode.Uri) {
            return SharedActions.toggleEditorReadOnly(target, readOnly);
        }
        return SharedActions.toggleNodeReadOnly(target, readOnly);
    }

    /**
     * Flip between the editor's data set, member or USS file being read-only or writable
     */
    public static async toggleEditorReadOnly(uri: vscode.Uri | undefined, readOnly: boolean): Promise<void> {
        ZoweLogger.trace("SharedActions.toggleEditorReadOnly called.");
        // If file is opened with readonly=true parameter, don't allow the toggle to be clicked (when clause on menu items disables from UI side)
        if (!ReadOnlyManagement.isSupportedUri(uri) || FsAbstractUtils.isReadOnlyUri(uri)) {
            return;
        }
        ReadOnlyManagement.setReadOnly(uri, readOnly);

        // Refresh matching nodes in the profile tree and in Favorites.
        const tree = (uri.scheme as ZoweScheme) === ZoweScheme.DS ? SharedTreeProviders.ds : SharedTreeProviders.uss;
        for (const node of SharedActions.findLoadedNodes(tree.mSessionNodes ?? [], uri)) {
            tree.nodeDataChanged?.(node);
        }
        for (const node of SharedActions.findLoadedNodes(tree.mFavorites, uri)) {
            tree.nodeDataChanged?.(node);
        }

        const fileName = path.posix.basename(uri.path);
        await Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: readOnly ? vscode.l10n.t("Making {0} read-only...", fileName) : vscode.l10n.t("Making {0} writable...", fileName),
            },
            async () => {
                // Wait for the existing stat command for the uri to finish (which is automagically triggered from the read-only change, not here)
                try {
                    await vscode.workspace.fs.stat(uri);
                } catch (err) {
                    ZoweLogger.warn(`Failed to check ${uri.path} after changing its read-only state: ${err?.message}`);
                }
            }
        );
    }

    /**
     * Flip between the tree node being read-only or writable
     */
    public static async toggleNodeReadOnly(node: IZoweTreeNode, readOnly: boolean): Promise<void> {
        ZoweLogger.trace("SharedActions.toggleNodeReadOnly called.");
        if (!ReadOnlyManagement.isEligibleNode(node)) {
            return;
        }
        await ReadOnlyManagement.setReadOnly(ReadOnlyManagement.getNodeUri(node), readOnly);
        SharedTreeProviders.getProviderForNode(node)?.nodeDataChanged?.(node);
    }
}
