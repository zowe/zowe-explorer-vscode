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
import * as zosfiles from "@zowe/zos-files-for-zowe-sdk";
import * as path from "path";
import {
    Gui,
    handleError,
    imperative,
    IZoweDatasetTreeNode,
    Validation,
    Types,
    FsAbstractUtils,
    ZoweScheme,
    ZoweExplorerApiType,
    PdsEntry,
    type AttributeInfo,
    DataSetAttributesProvider,
    ZosEncoding,
    MessageSeverity,
    Poller,
    DsType,
} from "@zowe/zowe-explorer-api";
import { ZoweDatasetNode } from "./ZoweDatasetNode";
import { DatasetUtils } from "./DatasetUtils";
import { DatasetFSProvider } from "./DatasetFSProvider";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { ReadOnlyManagement } from "../../management/ReadOnlyManagement";
import { Constants } from "../../configuration/Constants";
import { Profiles } from "../../configuration/Profiles";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { IconGenerator } from "../../icons/IconGenerator";
import { LocalFileManagement } from "../../management/LocalFileManagement";
import { ProfileManagement } from "../../management/ProfileManagement";
import { SharedContext } from "../shared/SharedContext";
import { SharedUtils } from "../shared/SharedUtils";
import { FilterItem } from "../../management/FilterManagement";
import { AuthUtils } from "../../utils/AuthUtils";
import { Definitions } from "../../configuration/Definitions";
import { TreeViewUtils } from "../../utils/TreeViewUtils";
import { SharedTreeProviders } from "../shared/SharedTreeProviders";
import { DatasetTree } from "./DatasetTree";
import { SettingsConfig } from "../../configuration/SettingsConfig";
import { ZoweLocalStorage } from "../../tools/ZoweLocalStorage";
import { DATASET_ATTR_DEFS, MEMBER_ATTR_DEFS } from "./DatasetAttributes";

type ClipboardItem = {
    profileName: string;
    dataSetName: string;
    memberName?: string;
};

export class DatasetActions {
    public static typeEnum: zosfiles.CreateDataSetTypeEnum;
    public static newDSProperties;
    public static localizedStrings = {
        dsBinary: vscode.l10n.t("Partitioned Data Set: Binary"),
        dsC: vscode.l10n.t("Partitioned Data Set: C"),
        dsClassic: vscode.l10n.t("Partitioned Data Set: Classic"),
        dsPartitioned: vscode.l10n.t("Partitioned Data Set: Default"),
        dsExtended: vscode.l10n.t("Partitioned Data Set: Extended"),
        dsSequential: vscode.l10n.t("Sequential Data Set"),
        opCancelled: vscode.l10n.t("Operation cancelled"),
        copyingMembers: vscode.l10n.t("Copying member(s)"),
        copyingDatasets: vscode.l10n.t("Copying data set(s)"),
        profileInvalid: vscode.l10n.t("Profile is invalid, check connection details."),
        allocString: vscode.l10n.t("Allocate Data Set"),
        editString: vscode.l10n.t("Edit Attributes"),
    };

    private static async handleUserSelection(): Promise<string> {
        // Create the array of items in the quickpick list
        const qpItems = [];
        qpItems.push(
            new FilterItem({
                text: `\u002B ${DatasetActions.localizedStrings.allocString}`,
                description: vscode.l10n.t("Create the data set using the current attributes"),
                show: true,
            })
        );
        DatasetActions.newDSProperties?.forEach((prop) => {
            const propLabel = `\u270F ${prop.label as string}`;
            qpItems.push(new FilterItem({ text: propLabel, description: prop.value, show: true }));
        });

        // Provide the settings for the quickpick's appearance & behavior
        const quickpick = Gui.createQuickPick();
        quickpick.title = vscode.l10n.t("Create Data Set: Edit Attributes");
        quickpick.placeholder = vscode.l10n.t("Select an attribute to edit, or select Allocate Data Set to create the data set");
        quickpick.ignoreFocusOut = true;
        quickpick.items = [...qpItems];
        quickpick.matchOnDescription = true;
        quickpick.onDidHide(() => {
            if (quickpick.selectedItems.length === 0) {
                ZoweLogger.debug(DatasetActions.localizedStrings.opCancelled);
                Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
            }
        });

        // Show quickpick and store the user's input
        quickpick.show();
        const choice2 = await Gui.resolveQuickPick(quickpick);
        quickpick.dispose();
        if (!choice2) {
            return;
        }
        const pattern = choice2.label;
        const showPatternOptions = async (): Promise<void> => {
            const property = DatasetActions.newDSProperties?.find((prop) => pattern.includes(prop.label));
            const options: vscode.InputBoxOptions = {
                title: vscode.l10n.t("Create Data Set: Update Attribute Value"),
                prompt: vscode.l10n.t({
                    message: "Enter a value for {0}, then press Enter to continue",
                    args: [property?.label],
                    comment: ["Attribute label"],
                }),
                value: property?.value,
                placeHolder: property?.placeHolder,
            };
            const newValue = await Gui.showInputBox(options);
            // Only update the property value if the user provided a new value
            if (newValue !== undefined && property) {
                property.value = newValue;
            }
        };

        if (pattern) {
            // Parse pattern for selected attribute
            if (pattern.includes(DatasetActions.localizedStrings.allocString)) {
                return Promise.resolve(DatasetActions.localizedStrings.allocString);
            } else {
                await showPatternOptions();
            }
            return Promise.resolve(DatasetActions.handleUserSelection());
        }
    }

    private static async getDataSetName(): Promise<string> {
        const options: vscode.InputBoxOptions = {
            title: vscode.l10n.t("Create Data Set: Name"),
            prompt: vscode.l10n.t("Enter a data set name, then press Enter to continue"),
            placeHolder: vscode.l10n.t("Name of Data Set"),
            ignoreFocusOut: true,
            validateInput: (text) => {
                return DatasetUtils.validateDataSetName(text) === true ? null : vscode.l10n.t("Enter valid dataset name");
            },
        };
        let dsName = await Gui.showInputBox(options);
        if (!dsName) {
            return;
        }
        dsName = dsName.trim().toUpperCase();
        return dsName;
    }

    private static async getDsTypeForCreation(datasetProvider: Types.IZoweDatasetTreeType): Promise<string> {
        const stepTwoOptions: vscode.QuickPickOptions = {
            title: vscode.l10n.t("Create Data Set: Type"),
            placeHolder: vscode.l10n.t("Template of Data Set to be Created"),
            ignoreFocusOut: true,
            canPickMany: false,
        };
        //get array of template names
        const dsTemplateNames = DatasetActions.getTemplateNames(datasetProvider);
        const stepTwoChoices = [
            ...dsTemplateNames,
            DatasetActions.localizedStrings.dsBinary,
            DatasetActions.localizedStrings.dsC,
            DatasetActions.localizedStrings.dsClassic,
            DatasetActions.localizedStrings.dsPartitioned,
            DatasetActions.localizedStrings.dsExtended,
            DatasetActions.localizedStrings.dsSequential,
        ];
        return Promise.resolve(Gui.showQuickPick(stepTwoChoices, stepTwoOptions));
    }

    private static getTemplateNames(datasetProvider: Types.IZoweDatasetTreeType): string[] {
        const templates = datasetProvider.getDsTemplates();
        const templateNames: string[] = [];
        templates?.forEach((template) => {
            Object.entries(template).forEach(([key, _value]) => {
                templateNames.push(key);
            });
        });
        return templateNames;
    }

    private static compareDsProperties(type: string, datasetProvider: Types.IZoweDatasetTreeType): boolean {
        let isMatch = true;
        const templates: Types.DataSetAllocTemplate[] = datasetProvider.getDsTemplates();
        let propertiesFromDsType: Partial<zosfiles.ICreateDataSetOptions>;
        // Look for template
        templates?.forEach((template) => {
            for (const [key, value] of Object.entries(template)) {
                if (type === key) {
                    propertiesFromDsType = value;
                }
            }
        });
        if (!propertiesFromDsType) {
            propertiesFromDsType = DatasetActions.getDefaultDsTypeProperties(type);
        }
        DatasetActions.newDSProperties?.forEach((property) => {
            Object.keys(propertiesFromDsType).forEach((typeProperty) => {
                if (typeProperty === property.key && propertiesFromDsType[typeProperty] != null) {
                    if (property.value !== propertiesFromDsType[typeProperty].toString()) {
                        isMatch = false;
                        return;
                    }
                }
            });
        });
        return isMatch;
    }

    private static getDsProperties(type: string, datasetProvider: Types.IZoweDatasetTreeType): Partial<zosfiles.ICreateDataSetOptions> {
        const templates: Types.DataSetAllocTemplate[] = datasetProvider.getDsTemplates();
        let propertiesFromDsType: Partial<zosfiles.ICreateDataSetOptions>;
        // Look for template
        templates?.forEach((template) => {
            Object.entries(template).forEach(([key, value]) => {
                if (type === key) {
                    if (template[key].dsorg === "PS") {
                        DatasetActions.typeEnum = 4;
                    } else {
                        DatasetActions.typeEnum = 3;
                    }
                    propertiesFromDsType = value;
                }
            });
        });
        if (!propertiesFromDsType) {
            propertiesFromDsType = DatasetActions.getDefaultDsTypeProperties(type);
        }
        const propertyKeys = Object.keys(propertiesFromDsType);
        DatasetActions.newDSProperties?.forEach((property) => {
            const typeProperty = propertyKeys.find((prop) => prop === property.key);
            if (typeProperty != null && propertiesFromDsType[typeProperty] != null) {
                property.value = propertiesFromDsType[typeProperty].toString();
                property.placeHolder = propertiesFromDsType[typeProperty];
            }
        });
        return propertiesFromDsType;
    }

    private static getDefaultDsTypeProperties(dsType: string): zosfiles.ICreateDataSetOptions {
        DatasetActions.typeEnum = DatasetActions.getDataSetTypeAndOptions(dsType)?.typeEnum;

        if (DatasetActions.typeEnum === zosfiles.CreateDataSetTypeEnum.DATA_SET_BLANK) {
            const options = DatasetActions.getDataSetTypeAndOptions(dsType)?.createOptions;
            return DatasetActions.getDsTypePropertiesFromWorkspaceConfig(options);
        } else {
            const cliDefaultsKey = Definitions.CreateDataSetTypeWithKeysEnum[DatasetActions.typeEnum]?.replace("DATA_SET_", "");
            return zosfiles.CreateDefaults.DATA_SET[cliDefaultsKey] as zosfiles.ICreateDataSetOptions;
        }
    }

    private static async allocateOrEditAttributes(): Promise<string> {
        const stepThreeOptions: vscode.QuickPickOptions = {
            title: vscode.l10n.t("Create Data Set: Review Attributes"),
            placeHolder: vscode.l10n.t("Select Allocate Data Set to create now, or Edit Attributes to review values"),
            ignoreFocusOut: true,
            canPickMany: false,
        };
        const allocate = `\u002B ${DatasetActions.localizedStrings.allocString}`;
        const editAtts = `\u270F ${DatasetActions.localizedStrings.editString}`;
        const stepThreeChoices = [allocate, editAtts];
        return Promise.resolve(Gui.showQuickPick(stepThreeChoices, stepThreeOptions));
    }

    /**
     * Shows an error if a data set or member about to be created is read-only, or would be created in a read-only PDS or profile
     * @returns true if the destination is read-only and the action should stop
     */
    private static async isReadOnlyDestination(profile: imperative.IProfileLoaded, dsName: string, member?: string): Promise<boolean> {
        if (profile?.name == null || !dsName) {
            return false;
        }
        const segments = [profile.name, dsName.toUpperCase(), ...(member ? [member.toUpperCase()] : [])];
        return ReadOnlyManagement.showErrorIfReadOnly(vscode.Uri.from({ scheme: ZoweScheme.DS, path: `/${segments.join("/")}` }), {
            checkParent: true,
        });
    }

    /**
     * Shows an error if a PDS about to be pasted into, or any of the members that would be written to it, is read-only
     * @returns true if the PDS or any of the members is read-only and the paste should stop
     */
    private static async isReadOnlyPdsDestination(profile: imperative.IProfileLoaded, dsName: string, members: string[] = []): Promise<boolean> {
        if (await DatasetActions.isReadOnlyDestination(profile, dsName)) {
            return true;
        }
        for (const member of members) {
            if (await DatasetActions.isReadOnlyDestination(profile, dsName, member)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Shows an error if any of the files would be uploaded to a read-only member of the PDS
     * @returns true if a file would be uploaded to a read-only member and the upload should stop
     */
    private static async isReadOnlyUploadTarget(node: IZoweDatasetTreeNode, files: vscode.Uri[]): Promise<boolean> {
        if (!SharedContext.isPds(node)) {
            return false;
        }
        for (const file of files) {
            const memberName = zosfiles.ZosFilesUtils.generateMemberName(file.fsPath);
            const memberUri = node.resourceUri.with({ path: path.posix.join(node.resourceUri.path, memberName), query: "" });
            if (await ReadOnlyManagement.showErrorIfReadOnly(memberUri)) {
                return true;
            }
        }
        return false;
    }

    private static async allocateNewDataSet(
        node: IZoweDatasetTreeNode,
        dsName: string,
        dsPropsForAPI: Partial<zosfiles.ICreateDataSetOptions>,
        datasetProvider: Types.IZoweDatasetTreeType
    ): Promise<void> {
        const profile = node.getProfile();
        if (await DatasetActions.isReadOnlyDestination(profile, dsName)) {
            return;
        }
        try {
            // Allocate the data set
            await ZoweExplorerApiRegister.getMvsApi(profile).createDataSet(DatasetActions.typeEnum, dsName, {
                responseTimeout: profile?.profile?.responseTimeout,
                ...dsPropsForAPI,
            });
            node.dirty = true;
            const theFilter = datasetProvider.createFilterString(dsName, node);
            datasetProvider.refresh();

            // Show newly-created data set in expanded tree view
            await DatasetActions.focusOnNewDs(node, dsName, datasetProvider, theFilter);
        } catch (err) {
            const errorMsg = vscode.l10n.t("Error encountered when creating data set.");
            ZoweLogger.error(errorMsg + JSON.stringify(err));
            await handleError(err, async (error) => {
                await AuthUtils.errorHandling(error, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile(), scenario: errorMsg });
            });
            throw new Error(err);
        }

        DatasetFSProvider.instance.fireSoon({
            type: vscode.FileChangeType.Created,
            uri: node.resourceUri.with({ path: path.posix.join(node.resourceUri.path, dsName), query: "" }),
        });
    }

    private static async focusOnNewDs(
        node: IZoweDatasetTreeNode,
        dsName: string,
        datasetProvider: Types.IZoweDatasetTreeType,
        theFilter: any
    ): Promise<void> {
        node.pattern = theFilter.toUpperCase();
        const toolTipList: string[] = (node.tooltip as string).split("\n");
        const patternIndex = toolTipList.findIndex((key) => key.startsWith(vscode.l10n.t("Pattern: ")));
        if (patternIndex === -1) {
            toolTipList.push(`${vscode.l10n.t("Pattern: ")}${node.pattern}`);
        } else {
            toolTipList[patternIndex] = `${vscode.l10n.t("Pattern: ")}${node.pattern}`;
        }
        node.tooltip = toolTipList.join("\n");
        node.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        const icon = IconGenerator.getIconByNode(node);
        if (icon) {
            node.iconPath = icon.path;
        }
        node.dirty = true;

        const newNode = await node.getChildren().then((children) => children.find((child) => child.label === dsName));
        datasetProvider
            .getTreeView()
            .reveal(node, { select: true, focus: true })
            .then(() => datasetProvider.getTreeView().reveal(newNode, { select: true, focus: true }));
    }

    private static async saveDsTemplate(datasetProvider: Types.IZoweDatasetTreeType, dsPropsForAPI: any): Promise<void> {
        // newDSProperties
        await Gui.infoMessage("Would you like to save these attributes as a template for future data set creation?", {
            items: ["Save"],
            vsCodeOpts: { modal: true },
        }).then(async (selection) => {
            if (selection) {
                const options: vscode.InputBoxOptions = {
                    placeHolder: vscode.l10n.t("Name of Data Set Template"),
                    ignoreFocusOut: true,
                };
                const templateName = await vscode.window.showInputBox(options);
                if (!templateName) {
                    ZoweLogger.debug(DatasetActions.localizedStrings.opCancelled);
                    Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                    return;
                }
                const newTemplate: Types.DataSetAllocTemplate = {
                    [templateName]: dsPropsForAPI,
                };
                await datasetProvider.addDsTemplate(newTemplate);
            }
        });
    }

    /**
     * Allocates a copy of a data set or member
     *
     */
    public static async allocateLike(datasetProvider: Types.IZoweDatasetTreeType, node?: IZoweDatasetTreeNode): Promise<void> {
        let profile: imperative.IProfileLoaded;
        let likeDSName: string;
        let currSession: IZoweDatasetTreeNode;

        // User called allocateLike from the command palette
        if (!node) {
            // The user must choose a session
            const qpItems = [];
            const quickpick = Gui.createQuickPick();
            quickpick.placeholder = vscode.l10n.t("Select the profile to which the original data set belongs");
            quickpick.ignoreFocusOut = true;

            for (const thisSession of datasetProvider.mSessionNodes) {
                if (!thisSession.label.toString().includes(vscode.l10n.t("Favorites"))) {
                    qpItems.push(new FilterItem({ text: thisSession.label as string }));
                }
            }
            quickpick.items = [...qpItems];

            quickpick.show();
            const selection = await Gui.resolveQuickPick(quickpick);
            if (!selection) {
                Gui.showMessage(vscode.l10n.t("You must select a profile."));
                return;
            } else {
                ZoweLogger.trace(`${selection?.toString()} was profile chosen to allocate a data set.`);
                currSession = datasetProvider.mSessionNodes.find((thisSession) => thisSession.label === selection.label) as IZoweDatasetTreeNode;
                profile = currSession.getProfile();
            }
            quickpick.dispose();

            // The user must enter the name of a data set to copy
            const currSelection = datasetProvider.getTreeView().selection.length > 0 ? datasetProvider.getTreeView().selection[0].label : null;
            const inputBoxOptions: vscode.InputBoxOptions = {
                ignoreFocusOut: true,
                placeHolder: vscode.l10n.t("Enter the name of the data set to copy attributes from"),
                value: currSelection as string,
                validateInput: (text) => {
                    return DatasetUtils.validateDataSetName(text) === true ? null : vscode.l10n.t("Enter a valid data set name.");
                },
            };
            likeDSName = await Gui.showInputBox(inputBoxOptions);
            if (!likeDSName) {
                Gui.showMessage(vscode.l10n.t("You must enter a new data set name."));
                return;
            }
            ZoweLogger.trace(`${likeDSName} was entered to use attributes for new data set.`);
        } else {
            // User called allocateLike by right-clicking a node
            profile = node.getProfile();
            likeDSName = node.label.toString().replace(/\[.*\]: /g, "");
        }
        ZoweLogger.info(
            vscode.l10n.t({
                message: "Allocating data set like {0}.",
                args: [likeDSName],
                comment: ["Like data set name"],
            })
        );

        // Get new data set name
        const options: vscode.InputBoxOptions = {
            ignoreFocusOut: true,
            placeHolder: vscode.l10n.t("Enter a name for the new data set"),
            validateInput: (text) => {
                return DatasetUtils.validateDataSetName(text) === true ? null : vscode.l10n.t("Enter a valid data set name.");
            },
        };
        const newDSName = await Gui.showInputBox(options);
        if (!newDSName) {
            Gui.showMessage(vscode.l10n.t("You must enter a new data set name."));
            return;
        } else {
            ZoweLogger.trace(`${newDSName} was entered for the name of the new data set.`);
            if (await DatasetActions.isReadOnlyDestination(profile, newDSName)) {
                return;
            }
            // Allocate the data set, or throw an error
            try {
                await ZoweExplorerApiRegister.getMvsApi(profile).allocateLikeDataSet(newDSName.toUpperCase(), likeDSName);
            } catch (err) {
                await handleError(err, async (error) => {
                    await AuthUtils.errorHandling(error, {
                        apiType: ZoweExplorerApiType.Mvs,
                        profile,
                        dsName: newDSName,
                        scenario: vscode.l10n.t("Unable to create data set."),
                    });
                });
                throw err;
            }
        }

        // Refresh tree and open new node, if applicable
        if (!currSession) {
            currSession = datasetProvider.mSessionNodes.find(
                (thisSession) => thisSession.label.toString().trim() === profile.name
            ) as IZoweDatasetTreeNode;
        }

        const theFilter = datasetProvider.createFilterString(newDSName, currSession);
        currSession.pattern = theFilter.toUpperCase();
        currSession.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        currSession.dirty = true;
        datasetProvider.refresh();
        const newNode = (await currSession.getChildren()).find((child) => child.label.toString() === newDSName.toUpperCase());
        await datasetProvider.getTreeView().reveal(currSession, { select: true, focus: true });
        datasetProvider.getTreeView().reveal(newNode, { select: true, focus: true });
        ZoweLogger.info(
            vscode.l10n.t({
                message: "{0} was created like {1}.",
                args: [newDSName, likeDSName],
                comment: ["New Data Set name", "Like Data Set name"],
            })
        );
    }

    public static async uploadDialog(node: ZoweDatasetNode, datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.uploadDialog called.");
        if (await ReadOnlyManagement.showErrorIfReadOnly(node.resourceUri)) {
            return;
        }
        const fileOpenOptions = {
            canSelectFiles: true,
            openLabel: "Upload File",
            canSelectMany: true,
            defaultUri: LocalFileManagement.getDefaultUri(),
        };
        const value = await Gui.showOpenDialog(fileOpenOptions);
        if (value?.length > 0) {
            if (await DatasetActions.isReadOnlyUploadTarget(node, value)) {
                return;
            }
            await Gui.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t("Uploading to data set"),
                    cancellable: true,
                },
                async (progress, token) => {
                    let index = 0;
                    for (const item of value) {
                        if (token.isCancellationRequested) {
                            Gui.showMessage(vscode.l10n.t("Upload action was cancelled."));
                            break;
                        }
                        Gui.reportProgress(progress, value.length, index, "Uploading");
                        const response = await DatasetActions.uploadFile(node, item.fsPath);
                        if (!response?.success) {
                            await AuthUtils.errorHandling(response?.commandResponse, {
                                apiType: ZoweExplorerApiType.Mvs,
                                profile: node.getProfile(),
                            });
                            break;
                        }
                        index++;
                    }
                }
            );

            // refresh Tree View & favorites
            datasetProvider.refreshElement(node);
            datasetProvider.getTreeView().reveal(node, { expand: true, focus: true });
            if (SharedContext.isFavorite(node) || SharedContext.isFavoriteContext(node.getParent())) {
                const nonFavNode = datasetProvider.findNonFavoritedNode(node);
                if (nonFavNode) {
                    datasetProvider.refreshElement(nonFavNode);
                }
            } else {
                const favNode = datasetProvider.findFavoritedNode(node);
                if (favNode) {
                    datasetProvider.refreshElement(favNode);
                }
            }
        } else {
            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
        }
    }

    /**
     * Prompts the user to select an encoding and then the files to upload.
     *
     * @param {ZoweDatasetNode} node - The PDS node that serves as the parent
     * @param {datasetTree} datasetProvider - Data set tree provider instance
     */
    public static async uploadDialogWithEncoding(node: ZoweDatasetNode, datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.uploadDialogWithEncoding called.");

        if (!SharedContext.isPds(node)) {
            Gui.showMessage(vscode.l10n.t("This action is only supported for partitioned data sets."));
            return;
        }
        if (await ReadOnlyManagement.showErrorIfReadOnly(node.resourceUri)) {
            return;
        }

        const profile = node.getProfile();
        const encoding = await SharedUtils.promptForUploadEncoding(profile, node.label as string);

        if (!encoding) {
            return;
        }

        const fileOpenOptions = {
            canSelectFiles: true,
            openLabel: "Upload File with Encoding",
            canSelectMany: true,
            defaultUri: LocalFileManagement.getDefaultUri(),
        };
        const selectedFiles = await Gui.showOpenDialog(fileOpenOptions);
        if (!selectedFiles || selectedFiles.length === 0) {
            return;
        }
        if (await DatasetActions.isReadOnlyUploadTarget(node, selectedFiles)) {
            return;
        }

        await Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: vscode.l10n.t("Uploading to data set..."),
                cancellable: true,
            },
            async (progress, token) => {
                let index = 0;
                for (const item of selectedFiles) {
                    if (token.isCancellationRequested) {
                        break;
                    }
                    Gui.reportProgress(progress, selectedFiles.length, index, "Uploading");
                    const response = await DatasetActions.uploadFileWithEncoding(node, item.fsPath, encoding);
                    if (!response?.success) {
                        await AuthUtils.errorHandling(response?.commandResponse, {
                            apiType: ZoweExplorerApiType.Mvs,
                            profile: node.getProfile(),
                        });
                        break;
                    }
                    index++;
                }
            }
        );

        // refresh Tree View & favorites
        datasetProvider.refreshElement(node);
        datasetProvider.getTreeView().reveal(node, { expand: true, focus: true });
        if (SharedContext.isFavorite(node) || SharedContext.isFavoriteContext(node.getParent())) {
            const nonFavNode = datasetProvider.findNonFavoritedNode(node);
            if (nonFavNode) {
                datasetProvider.refreshElement(nonFavNode);
            }
        } else {
            const favNode = datasetProvider.findFavoritedNode(node);
            if (favNode) {
                datasetProvider.refreshElement(favNode);
            }
        }
    }

    public static async uploadFile(node: ZoweDatasetNode, docPath: string): Promise<zosfiles.IZosFilesResponse> {
        ZoweLogger.trace("dataset.actions.uploadFile called.");
        try {
            const datasetName = node.label as string;
            const prof = node.getProfile();

            return await ZoweExplorerApiRegister.getMvsApi(prof).putContents(docPath, datasetName, {
                encoding: prof.profile?.encoding,
                responseTimeout: prof.profile?.responseTimeout,
            });
        } catch (e) {
            await AuthUtils.errorHandling(e, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile() });
        }
    }

    public static async uploadFileWithEncoding(node: ZoweDatasetNode, docPath: string, encoding: ZosEncoding): Promise<zosfiles.IZosFilesResponse> {
        ZoweLogger.trace("dataset.actions.uploadFileWithEncoding called.");
        try {
            const datasetName = node.label as string;
            const prof = node.getProfile();

            const options: any = {
                responseTimeout: prof.profile?.responseTimeout,
                binary: encoding.kind === "binary",
            };

            // Set encoding based on the user's selection
            if (encoding.kind === "text") {
                // Use default EBCDIC
                options.encoding = undefined;
            } else if (encoding.kind === "other" && encoding.codepage) {
                options.encoding = encoding.codepage;
            }

            return await ZoweExplorerApiRegister.getMvsApi(prof).putContents(docPath, datasetName, options);
        } catch (e) {
            await AuthUtils.errorHandling(e, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile() });
        }
    }

    private static async getDataSetDownloadOptions(node: IZoweDatasetTreeNode): Promise<Definitions.DataSetDownloadOptions> {
        const dataSetDownloadOptions: Definitions.DataSetDownloadOptions =
            ZoweLocalStorage.getValue<Definitions.DataSetDownloadOptions>(Definitions.LocalStorageKey.DS_DOWNLOAD_OPTIONS) ?? {};

        dataSetDownloadOptions.overwrite ??= true;
        dataSetDownloadOptions.generateDirectory ??= true;
        dataSetDownloadOptions.uppercaseNames ??= true;
        dataSetDownloadOptions.chooseEncoding ??= false;
        dataSetDownloadOptions.overrideExtension ??= false;
        dataSetDownloadOptions.selectedPath ??= LocalFileManagement.getDefaultUri();

        const profile = node.getProfile();
        const getEncodingDescription = (): string => {
            if (dataSetDownloadOptions.encoding) {
                if (dataSetDownloadOptions.encoding.kind === "binary") {
                    return vscode.l10n.t("Choose encoding for download (current: Binary)");
                } else if (dataSetDownloadOptions.encoding.kind === "text") {
                    return vscode.l10n.t("Choose encoding for download (current: EBCDIC)");
                } else if (dataSetDownloadOptions.encoding.kind === "other") {
                    return vscode.l10n.t("Choose encoding for download (current: {0})", dataSetDownloadOptions.encoding.codepage);
                }
            }
            if (profile.profile?.encoding) {
                return vscode.l10n.t("Choose encoding for download (current: {0})", profile.profile.encoding);
            }
            return vscode.l10n.t("Choose encoding for download (current: EBCDIC)");
        };

        const optionItems: vscode.QuickPickItem[] = [
            {
                label: vscode.l10n.t("Overwrite"),
                description: vscode.l10n.t("Overwrite existing files"),
                picked: dataSetDownloadOptions.overwrite,
            },
            {
                label: vscode.l10n.t("Generate Directory Structure"),
                description: vscode.l10n.t("Generates sub-folders based on the data set name"),
                picked: dataSetDownloadOptions.generateDirectory,
            },
            {
                label: vscode.l10n.t("Use Uppercase Names"),
                description: vscode.l10n.t("Downloads files and directories using uppercase names. When disabled, names are converted to lowercase"),
                picked: dataSetDownloadOptions.uppercaseNames,
            },
            {
                label: vscode.l10n.t("Override File Extension"),
                description: vscode.l10n.t("Override file extension"),
                picked: dataSetDownloadOptions.overrideExtension,
            },
            {
                label: vscode.l10n.t("Choose Encoding"),
                description: getEncodingDescription(),
                picked: dataSetDownloadOptions.chooseEncoding,
            },
        ];

        const selectedOptions = await SharedUtils.showMultiSelectQuickPick(optionItems, {
            title: vscode.l10n.t("Download Options"),
            placeholder: vscode.l10n.t("Select download options"),
        });

        // Do this instead of checking for length because unchecking all options is a valid choice
        if (selectedOptions === null) {
            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
            return;
        }

        const getOption = (label: string): boolean => selectedOptions.some((opt) => opt.label === vscode.l10n.t(label));
        dataSetDownloadOptions.overwrite = getOption("Overwrite");
        dataSetDownloadOptions.generateDirectory = getOption("Generate Directory Structure");
        dataSetDownloadOptions.uppercaseNames = getOption("Use Uppercase Names");
        dataSetDownloadOptions.chooseEncoding = getOption("Choose Encoding");
        dataSetDownloadOptions.overrideExtension = getOption("Override File Extension");

        if (dataSetDownloadOptions.chooseEncoding) {
            const encoding = await SharedUtils.promptForDownloadEncoding(profile, node.label as string);
            if (encoding === undefined) {
                Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                return;
            }
            dataSetDownloadOptions.encoding = encoding;
        } else {
            dataSetDownloadOptions.encoding = undefined;
        }

        if (dataSetDownloadOptions.overrideExtension) {
            const extensionInput = await Gui.showInputBox({
                placeHolder: vscode.l10n.t("Enter file extension (e.g. csv)"),
                value: dataSetDownloadOptions.fileExtension || "",
                ignoreFocusOut: true,
                validateInput: (text: string) => {
                    if (!text || text.trim().length === 0) {
                        return vscode.l10n.t("File extension cannot be empty");
                    }
                    const ext = text.trim().startsWith(".") ? text.trim().slice(1) : text.trim();
                    if (!/^[a-zA-Z0-9_-]+$/.test(ext)) {
                        return vscode.l10n.t("File extension can only contain letters, numbers, hyphens, and underscores");
                    }
                    return null;
                },
            });
            if (extensionInput === undefined) {
                Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                return;
            }
            const normalizedExtension = extensionInput.trim().startsWith(".") ? extensionInput.trim().slice(1) : extensionInput.trim();
            dataSetDownloadOptions.fileExtension = normalizedExtension;
        }

        const dialogOptions: vscode.OpenDialogOptions = {
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
            openLabel: vscode.l10n.t("Select Download Location"),
            defaultUri: dataSetDownloadOptions.selectedPath,
        };

        const downloadPath = await Gui.showOpenDialog(dialogOptions);
        if (!downloadPath || downloadPath.length === 0) {
            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
            return;
        }

        const selectedPath = downloadPath[0].fsPath;
        dataSetDownloadOptions.selectedPath = vscode.Uri.file(selectedPath);
        await ZoweLocalStorage.setValue<Definitions.DataSetDownloadOptions>(Definitions.LocalStorageKey.DS_DOWNLOAD_OPTIONS, dataSetDownloadOptions);

        return dataSetDownloadOptions;
    }

    private static generateDirectoryPath(datasetName: string, selectedPath: vscode.Uri, generateDirectory: boolean, uppercaseNames: boolean): string {
        SharedUtils.validateDownloadName(datasetName);
        if (!generateDirectory) {
            return selectedPath.fsPath;
        }

        const dirsFromDataset = zosfiles.ZosFilesUtils.getDirsFromDataSet(datasetName);
        const directories = dirsFromDataset || datasetName.replace(/\./g, path.sep).toLowerCase();
        const targetDirectory = path.join(selectedPath.fsPath, uppercaseNames ? directories.toUpperCase() : directories);
        SharedUtils.validateDownloadPath(selectedPath.fsPath, targetDirectory);
        return targetDirectory;
    }

    private static async executeDownloadWithProgress(
        title: string,
        downloadFn: (
            progress?: vscode.Progress<{ message?: string; increment?: number }>,
            token?: vscode.CancellationToken
        ) => Promise<{ response?: any; downloadedPath?: string }>,
        downloadType: string,
        node: IZoweDatasetTreeNode,
        cancellable: boolean = false
    ): Promise<void> {
        await Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title,
                cancellable,
            },
            async (progress, token) => {
                try {
                    const { response, downloadedPath } = await downloadFn(progress, token);
                    void SharedUtils.handleDownloadResponse(response, downloadType, downloadedPath, token?.isCancellationRequested);
                } catch (e) {
                    await AuthUtils.errorHandling(e, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile() });
                }
            }
        );
    }

    private static resolveDownloadExtension(datasetName: string, overrideExtension?: string): string {
        const resolvedExtension = overrideExtension || DatasetUtils.getExtension(datasetName) || "";
        return resolvedExtension.startsWith(".") ? resolvedExtension.slice(1) : resolvedExtension;
    }

    private static appendExtension(fileName: string, extension: string): string {
        return extension ? `${fileName}.${extension}` : fileName;
    }

    private static buildMemberExtensionMap(membersToDownload: string[], uppercaseNames: boolean, extension: string): { [key: string]: string } {
        const extensionMap: { [key: string]: string } = {};
        for (let memberName of membersToDownload) {
            if (!uppercaseNames) {
                memberName = memberName.toLowerCase();
            }
            extensionMap[memberName] = extension;
        }
        return extensionMap;
    }

    /**
     * Downloads all the members of a PDS
     */
    public static async downloadAllMembers(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.downloadDataset called.");

        const profile = node.getProfile();
        await Profiles.getInstance().checkCurrentProfile(profile);
        if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
            return;
        }

        const mvsApi = ZoweExplorerApiRegister.getMvsApi(profile);
        if (!mvsApi.downloadAllMembers) {
            Gui.errorMessage(
                vscode.l10n.t("The downloadAllMembers API is not supported for this profile type. Please contact the extension developer.")
            );
            return;
        }

        const datasetName = node.label?.toString();

        const allMembersRes = await mvsApi.allMembers(datasetName);
        if (!allMembersRes?.success) {
            await AuthUtils.errorHandling(allMembersRes?.commandResponse, {
                apiType: ZoweExplorerApiType.Mvs,
                profile,
                dsName: datasetName,
                scenario: vscode.l10n.t("Unable to retrieve members of data set."),
            });
            return;
        }

        const children = allMembersRes.apiResponse?.items ?? [];
        if (children.length === 0) {
            Gui.showMessage(vscode.l10n.t("The selected data set has no members to download."));
            return;
        }

        if (children.length > Constants.MIN_WARN_DOWNLOAD_FILES) {
            const proceed = await Gui.showMessage(
                vscode.l10n.t(
                    "This data set has {0} members. Downloading a large number of files can take a long time. Do you want to continue?",
                    children.length
                ),
                { severity: MessageSeverity.WARN, items: [vscode.l10n.t("Yes"), vscode.l10n.t("No")], vsCodeOpts: { modal: true } }
            );
            if (proceed !== vscode.l10n.t("Yes")) {
                return;
            }
        }

        const dataSetDownloadOptions = await DatasetActions.getDataSetDownloadOptions(node);
        if (!dataSetDownloadOptions) {
            return;
        }
        const { overwrite, generateDirectory, uppercaseNames, encoding, selectedPath, overrideExtension, fileExtension } = dataSetDownloadOptions;

        await DatasetActions.executeDownloadWithProgress(
            vscode.l10n.t("Downloading all members"),
            async (progress, token) => {
                let realPercentComplete = 0;
                const realTotalEntries = children.length;
                let numDownloaded = 0;
                const task: imperative.ITaskWithStatus = {
                    set percentComplete(value: number) {
                        realPercentComplete = value;
                        Gui.reportProgress(progress, realTotalEntries, numDownloaded++, "");
                    },
                    get percentComplete(): number {
                        return realPercentComplete;
                    },
                    statusMessage: "",
                    stageName: 0, // TaskStage.IN_PROGRESS
                };

                const maxConcurrentRequests = profile.profile?.maxConcurrentRequests || 1;

                const membersToDownload = children.map((child) => String(child.member ?? ""));
                const extension = DatasetActions.resolveDownloadExtension(datasetName, overrideExtension ? fileExtension : undefined);
                const extensionMap = DatasetActions.buildMemberExtensionMap(membersToDownload, uppercaseNames, extension);

                const generatedFileDirectory = DatasetActions.generateDirectoryPath(datasetName, selectedPath, generateDirectory, uppercaseNames);
                SharedUtils.validateDownloadName(extension);
                for (const memberName of membersToDownload) {
                    SharedUtils.validateDownloadName(memberName);
                    const fileName = uppercaseNames ? memberName : memberName.toLowerCase();
                    SharedUtils.validateDownloadPath(
                        selectedPath.fsPath,
                        path.join(generatedFileDirectory, DatasetActions.appendExtension(fileName, extension))
                    );
                }

                const isRecordEncoding = encoding?.kind === "other" && encoding.codepage?.toLowerCase() === "record";
                const downloadOptions: zosfiles.IDownloadOptions = {
                    directory: generatedFileDirectory,
                    maxConcurrentRequests,
                    preserveOriginalLetterCase: uppercaseNames,
                    extensionMap,
                    binary: encoding?.kind === "binary",
                    record: isRecordEncoding,
                    encoding: encoding?.kind === "other" && !isRecordEncoding ? encoding.codepage : undefined,
                    overwrite,
                    task,
                    responseTimeout: profile.profile?.responseTimeout,
                    abortDownload: () => token?.isCancellationRequested ?? false,
                };

                const response = await mvsApi.downloadAllMembers(datasetName, downloadOptions);
                return { response, downloadedPath: generatedFileDirectory };
            },
            vscode.l10n.t("Data set members"),
            node,
            true
        );
    }

    private static async downloadSingleMember(
        selectedNode: IZoweDatasetTreeNode,
        dataSetDownloadOptions: Definitions.DataSetDownloadOptions,
        extension: string
    ): Promise<{ response?: any; downloadedPath?: string }> {
        const { overwrite, generateDirectory, uppercaseNames, encoding, selectedPath } = dataSetDownloadOptions;

        const profile = selectedNode.getProfile();
        const parent = selectedNode.getParent() as IZoweDatasetTreeNode;
        const datasetName = parent.getLabel() as string;
        const memberName = selectedNode.getLabel() as string;
        SharedUtils.validateDownloadName(datasetName);
        SharedUtils.validateDownloadName(memberName);
        SharedUtils.validateDownloadName(extension);
        const fullDatasetName = `${datasetName}(${memberName})`;
        const fileName = uppercaseNames ? memberName : memberName.toLowerCase();

        const targetDirectory = generateDirectory
            ? DatasetActions.generateDirectoryPath(datasetName, selectedPath, generateDirectory, uppercaseNames)
            : selectedPath.fsPath;
        const filePath = path.join(targetDirectory, DatasetActions.appendExtension(fileName, extension));
        SharedUtils.validateDownloadPath(selectedPath.fsPath, filePath);

        const isRecordEncoding = encoding?.kind === "other" && encoding.codepage?.toLowerCase() === "record";
        const downloadOptions = {
            file: filePath,
            binary: encoding?.kind === "binary",
            record: isRecordEncoding,
            encoding: encoding?.kind === "other" && !isRecordEncoding ? encoding.codepage : undefined,
            overwrite,
            responseTimeout: profile?.profile?.responseTimeout,
        };

        const response = await ZoweExplorerApiRegister.getMvsApi(profile).getContents(fullDatasetName, downloadOptions);
        return { response, downloadedPath: filePath };
    }

    /**
     * Downloads a single member
     */
    public static async downloadMember(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.downloadMember called.");

        const profile = node.getProfile();
        await Profiles.getInstance().checkCurrentProfile(profile);
        if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
            return;
        }

        const dataSetDownloadOptions = await DatasetActions.getDataSetDownloadOptions(node);
        if (!dataSetDownloadOptions) {
            return;
        }

        const parent = node.getParent() as IZoweDatasetTreeNode;
        const datasetName = parent.getLabel() as string;
        const extension = DatasetActions.resolveDownloadExtension(
            datasetName,
            dataSetDownloadOptions.overrideExtension ? dataSetDownloadOptions.fileExtension : undefined
        );

        await DatasetActions.executeDownloadWithProgress(
            vscode.l10n.t("Downloading member"),
            async () => DatasetActions.downloadSingleMember(node, dataSetDownloadOptions, extension),
            vscode.l10n.t("Data set member"),
            node
        );
    }

    /**
     * Downloads member with multiselect mmode
     */
    public static async downloadMembers(node: IZoweDatasetTreeNode, nodeList?: IZoweDatasetTreeNode[]): Promise<void> {
        ZoweLogger.trace("dataset.actions.downloadMembers called.");

        const selectedNodes = SharedUtils.getSelectedNodeList(node, nodeList)
            .filter((selectedNode) => SharedContext.isDsMember(selectedNode))
            .map((selectedNode) => selectedNode as IZoweDatasetTreeNode);
        if (selectedNodes.length === 0) {
            return;
        }

        if (selectedNodes.length === 1) {
            await DatasetActions.downloadMember(selectedNodes[0]);
            return;
        }

        const validSelectedNodes: IZoweDatasetTreeNode[] = [];
        const invalidProfileResponses: string[] = [];
        for (const selectedNode of selectedNodes) {
            const profile = selectedNode.getProfile();
            await Profiles.getInstance().checkCurrentProfile(profile);
            if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
                const nodeLabel = String(selectedNode.getLabel() ?? "");
                const profileName = String(profile?.name ?? "");
                const profileSuffix = profileName ? ` (${profileName})` : "";
                invalidProfileResponses.push(`Failed to download ${nodeLabel}${profileSuffix}: ${DatasetActions.localizedStrings.profileInvalid}`);
                continue;
            }

            validSelectedNodes.push(selectedNode);
        }

        if (validSelectedNodes.length === 0) {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
            return;
        }

        const dataSetDownloadOptions = await DatasetActions.getDataSetDownloadOptions(validSelectedNodes[0]);
        if (!dataSetDownloadOptions) {
            return;
        }

        await DatasetActions.executeDownloadWithProgress(
            vscode.l10n.t("Downloading members"),
            async (progress, token) => {
                const commandResponses: string[] = [...invalidProfileResponses];
                let hasErrors = invalidProfileResponses.length > 0;
                let downloadedCount = 0;
                let processedCount = 0;
                const totalCount = selectedNodes.length;

                invalidProfileResponses.forEach((_) => {
                    if (progress) {
                        Gui.reportProgress(progress, totalCount, processedCount++, "");
                    }
                });

                for (const selectedNode of validSelectedNodes) {
                    if (token?.isCancellationRequested) {
                        break;
                    }

                    const profile = selectedNode.getProfile();

                    try {
                        const parent = selectedNode.getParent() as IZoweDatasetTreeNode;
                        const datasetName = parent.getLabel() as string;
                        const extension = DatasetActions.resolveDownloadExtension(
                            datasetName,
                            dataSetDownloadOptions.overrideExtension ? dataSetDownloadOptions.fileExtension : undefined
                        );
                        const { response } = await DatasetActions.downloadSingleMember(selectedNode, dataSetDownloadOptions, extension);
                        downloadedCount++;

                        if (response?.success === false) {
                            hasErrors = true;
                        }

                        if (response?.commandResponse) {
                            commandResponses.push(response.commandResponse.toString());
                        }
                    } catch (e) {
                        hasErrors = true;
                        const nodeLabel = String(selectedNode.getLabel() ?? "");
                        const profileName = String(profile?.name ?? "");
                        const profileSuffix = profileName ? ` (${profileName})` : "";
                        const message = e instanceof Error ? e.message : String(e);
                        commandResponses.push(`Failed to download ${nodeLabel}${profileSuffix}: ${message}`);
                        ZoweLogger.error(`Error downloading member ${nodeLabel}${profileSuffix}: ${message}`);
                        await AuthUtils.errorHandling(e as Error, {
                            apiType: ZoweExplorerApiType.Mvs,
                            profile,
                            scenario: vscode.l10n.t("Unable to download data set member."),
                        });
                        break;
                    }

                    if (progress) {
                        Gui.reportProgress(progress, totalCount, processedCount++, "");
                    }
                }

                const response = {
                    success: !hasErrors,
                    commandResponse: commandResponses.join("\n"),
                    apiResponse: {
                        downloadResult: {
                            downloaded: downloadedCount,
                            total: totalCount,
                        },
                    },
                };

                return { response, downloadedPath: dataSetDownloadOptions.selectedPath.fsPath };
            },
            vscode.l10n.t("Data set members"),
            validSelectedNodes[0],
            true
        );
    }

    /**
     * Downloads a sequential data set
     */
    public static async downloadDataSet(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.downloadDataSet called.");

        const profile = node.getProfile();
        await Profiles.getInstance().checkCurrentProfile(profile);
        if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
            return;
        }

        if (SharedContext.isPds(node) || SharedContext.isVsam(node)) {
            Gui.showMessage(vscode.l10n.t("Cannot download this type of data set."));
            return;
        }

        const dataSetDownloadOptions = await DatasetActions.getDataSetDownloadOptions(node);
        if (!dataSetDownloadOptions) {
            return;
        }
        const { overwrite, generateDirectory, uppercaseNames, encoding, selectedPath, overrideExtension, fileExtension } = dataSetDownloadOptions;

        await DatasetActions.executeDownloadWithProgress(
            vscode.l10n.t("Downloading data set"),
            async () => {
                const datasetName = node.getLabel() as string;
                SharedUtils.validateDownloadName(datasetName);

                let fileName: string;
                let targetDirectory: string;
                if (generateDirectory) {
                    const pathParts = datasetName.split(".");
                    const lastSegment = pathParts[pathParts.length - 1];
                    fileName = uppercaseNames ? lastSegment : lastSegment.toLowerCase();
                    if (pathParts.length > 1) {
                        const directoryDatasetName = pathParts.slice(0, -1).join(".");
                        targetDirectory = DatasetActions.generateDirectoryPath(directoryDatasetName, selectedPath, true, uppercaseNames);
                    } else {
                        targetDirectory = selectedPath.fsPath;
                    }
                } else {
                    fileName = uppercaseNames ? datasetName : datasetName.toLowerCase();
                    targetDirectory = selectedPath.fsPath;
                }

                let extension = DatasetActions.resolveDownloadExtension(datasetName, overrideExtension ? fileExtension : undefined);
                // Download with default extension if not generating directory structure (where final file contains no periods)
                // Otherwise, the downloaded name is MY.DATASET where .DATASET is the "extension"
                if (!extension && !generateDirectory) {
                    extension = zosfiles.ZosFilesUtils.DEFAULT_FILE_EXTENSION;
                }
                const filePath = path.join(targetDirectory, DatasetActions.appendExtension(fileName, extension));
                SharedUtils.validateDownloadName(extension);
                SharedUtils.validateDownloadPath(selectedPath.fsPath, filePath);

                const isRecordEncoding = encoding?.kind === "other" && encoding.codepage?.toLowerCase() === "record";
                const downloadOptions = {
                    file: filePath,
                    binary: encoding?.kind === "binary",
                    record: isRecordEncoding,
                    encoding: encoding?.kind === "other" && !isRecordEncoding ? encoding.codepage : undefined,
                    overwrite,
                    responseTimeout: profile?.profile?.responseTimeout,
                };

                const response = await ZoweExplorerApiRegister.getMvsApi(profile).getContents(datasetName, downloadOptions);
                return { response, downloadedPath: filePath };
            },
            vscode.l10n.t("Data set"),
            node
        );
    }

    /**
     * Deletes nodes from the data set tree & delegates deletion of data sets, members, and profiles
     *
     * @export
     * @param {IZoweDatasetTreeNode} node - The node selected for deletion
     * @param datasetProvider - the tree which contains the nodes
     */
    public static async deleteDatasetPrompt(
        datasetProvider: Types.IZoweDatasetTreeType,
        node?: IZoweDatasetTreeNode,
        nodeList?: IZoweDatasetTreeNode[]
    ): Promise<void> {
        ZoweLogger.trace("dataset.actions.deleteDatasetPrompt called.");
        let selectedNodes;
        if (node || nodeList) {
            selectedNodes = SharedUtils.getSelectedNodeList(node, nodeList) as IZoweDatasetTreeNode[];
        } else {
            selectedNodes = datasetProvider.getTreeView().selection;
        }

        // Check that child and parent aren't both in array, removing children whose parents are in
        // array to avoid errors from host when deleting non-existent children.
        const childArray: IZoweDatasetTreeNode[] = [];
        for (const item of selectedNodes) {
            if (SharedContext.isDsMember(item)) {
                for (const parent of selectedNodes) {
                    if (parent.getLabel() === item.getParent().getLabel()) {
                        childArray.push(item as IZoweDatasetTreeNode);
                    }
                }
            }
        }
        selectedNodes = selectedNodes.filter((val) => !childArray.includes(val as IZoweDatasetTreeNode));

        // Filter out sessions and information messages
        const nodes = selectedNodes.filter(
            (selectedNode) => selectedNode.getParent() && !SharedContext.isSession(selectedNode) && !SharedContext.isInformation(selectedNode)
        ) as IZoweDatasetTreeNode[];

        // Check that there are items to be deleted
        if (!nodes || nodes.length === 0) {
            Gui.showMessage(vscode.l10n.t("No data sets selected for deletion, cancelling..."));
            return;
        }

        if (nodes.filter((n) => n.isAlias).length > 0) {
            Gui.showMessage(vscode.l10n.t("Deleting aliases is not supported. Deselect any alias data sets."));
            return;
        }

        for (const n of nodes) {
            if (await ReadOnlyManagement.showErrorIfReadOnly(n.resourceUri)) {
                return;
            }
        }

        // The names of the nodes that should be deleted
        const deleteItemName = (aNode: IZoweDatasetTreeNode): string =>
            SharedContext.isDsMember(aNode)
                ? ` ${aNode.getParent().getLabel().toString()}(${aNode.getLabel().toString()})`
                : ` ${aNode.getLabel().toString()}`;
        const namesToDelete: string[] = nodes.map(deleteItemName).sort((a, b) => a.localeCompare(b));

        // The member parent nodes that should be refreshed individually
        const memberParents: IZoweDatasetTreeNode[] = [];
        for (const deletedNode of nodes) {
            if (SharedContext.isDsMember(deletedNode)) {
                const parent = deletedNode.getParent();
                if (memberParents.filter((alreadyAddedParent) => alreadyAddedParent.label.toString() === parent.label.toString()).length === 0) {
                    memberParents.push(parent as IZoweDatasetTreeNode);
                }
            }
        }

        const displayedDatasetNames = namesToDelete.slice(0, Constants.MAX_DISPLAYED_DELETE_NAMES).join("\n");
        const additionalDatasetsCount = namesToDelete.length - Constants.MAX_DISPLAYED_DELETE_NAMES;

        // Confirm that the user really wants to delete
        ZoweLogger.debug(
            vscode.l10n.t({
                message: "Deleting data set(s): {0}",
                args: [namesToDelete.join(",")],
                comment: ["Data Sets to delete"],
            })
        );
        const deleteButton = vscode.l10n.t("Delete");
        const message = vscode.l10n.t({
            message:
                `Are you sure you want to delete the following {0} item(s)?\n` +
                `This will permanently remove these data sets and/or members from your system.\n\n{1}{2}`,
            args: [namesToDelete.length, displayedDatasetNames, additionalDatasetsCount > 0 ? `\n...and ${additionalDatasetsCount} more` : ""],
            comment: ["Data Sets to delete length", "Data Sets to delete", "Additional datasets count"],
        });
        const selection = await Gui.warningMessage(message, {
            items: [deleteButton],
            vsCodeOpts: { modal: true },
        });
        if (!selection || selection === "Cancel") {
            ZoweLogger.debug(DatasetActions.localizedStrings.opCancelled);
            return;
        }

        const deletedNames: string[] = [];
        if (nodes.length === 1) {
            await DatasetActions.deleteDataset(nodes[0], datasetProvider);
            deletedNames.push(deleteItemName(nodes[0]));
        } else {
            // Delete multiple selected nodes
            await Gui.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t("Deleting items"),
                    cancellable: true,
                },
                async (progress, token) => {
                    for (const [index, currNode] of nodes.entries()) {
                        if (token.isCancellationRequested) {
                            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                            return;
                        }
                        Gui.reportProgress(progress, nodes.length, index, "Deleting");
                        try {
                            await DatasetActions.deleteDataset(currNode, datasetProvider);
                            deletedNames.push(deleteItemName(currNode));
                        } catch (err) {
                            ZoweLogger.error(err);
                        }
                    }
                }
            );
        }
        if (deletedNames.length > 0) {
            deletedNames.sort((a, b) => a.localeCompare(b));
            const displayedDeletedNames = deletedNames.slice(0, Constants.MAX_DISPLAYED_DELETE_NAMES).join("\n");
            const additionalDeletedCount = deletedNames.length - Constants.MAX_DISPLAYED_DELETE_NAMES;
            Gui.showMessage(
                vscode.l10n.t({
                    message: "The following {0} item(s) were deleted:\n{1}{2}",
                    args: [deletedNames.length, displayedDeletedNames, additionalDeletedCount > 0 ? `\n...and ${additionalDeletedCount} more` : ""],
                    comment: ["Data Sets deleted length", "Data Sets deleted", "Additional datasets count"],
                })
            );
        }

        // refresh Tree View & favorites
        datasetProvider.refresh();
        for (const member of memberParents) {
            const equivalentParent = datasetProvider.findEquivalentNode(member, SharedContext.isFavorite(member)) as IZoweDatasetTreeNode;
            const nodeToRefresh = equivalentParent ?? (SharedContext.isFavorite(member) ? undefined : member);

            // When deleting the last member of a favorited PDS, the favorite parent can be removed.
            // Refresh the surviving equivalent node when available to avoid stale tree-item references.
            if (nodeToRefresh != null) {
                datasetProvider.refreshElement(nodeToRefresh);
            }
        }

        let nodeForMultiSelect = nodes[0].getParent() as IZoweDatasetTreeNode;
        if (nodeForMultiSelect != null && SharedContext.isFavorite(nodeForMultiSelect)) {
            const equivalentNode = datasetProvider.findEquivalentNode(nodeForMultiSelect, true) as IZoweDatasetTreeNode;
            nodeForMultiSelect =
                equivalentNode ??
                (datasetProvider.mSessionNodes.find((ses) => ses.label?.toString() === nodes[0].getProfileName()) as IZoweDatasetTreeNode) ??
                nodeForMultiSelect;
        }
        await TreeViewUtils.fixVsCodeMultiSelect(datasetProvider, nodeForMultiSelect);
    }

    /**
     * Creates a PDS member
     *
     * @export
     * @param {IZoweDatasetTreeNode} parent - The parent Node
     * @param datasetProvider - the tree which contains the nodes
     */
    public static async createMember(parent: IZoweDatasetTreeNode, datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.createMember called.");
        if (await ReadOnlyManagement.showErrorIfReadOnly(parent.resourceUri)) {
            return;
        }
        const options: vscode.InputBoxOptions = {
            placeHolder: vscode.l10n.t("Name of member"),
            validateInput: (text) => {
                return DatasetUtils.validateMemberName(text) === true ? null : vscode.l10n.t("Enter valid member name");
            },
        };
        const name = (await Gui.showInputBox(options))?.toUpperCase();
        ZoweLogger.debug(
            vscode.l10n.t({
                message: "Creating new data set member {0}",
                args: [name],
                comment: ["Data Set member name"],
            })
        );
        if (name) {
            const label = parent.label as string;
            const profile = parent.getProfile();
            if (await DatasetActions.isReadOnlyDestination(profile, label, name)) {
                return;
            }
            let replace: Definitions.ShouldReplace;
            const extension = DatasetUtils.getExtension(label);
            const memberUri = parent.resourceUri.with({
                path: path.posix.join(parent.resourceUri.path, `${name}${extension ?? ""}`),
            });

            try {
                replace = await DatasetActions.determineReplacement(profile, `${label}(${name})`, "mem", memberUri);
                if (replace !== "cancel") {
                    await ZoweExplorerApiRegister.getMvsApi(profile).createDataSetMember(label + "(" + name + ")", {
                        responseTimeout: profile.profile?.responseTimeout,
                    });
                }
            } catch (err) {
                await handleError(err, async (error) => {
                    await AuthUtils.errorHandling(error, {
                        apiType: ZoweExplorerApiType.Mvs,
                        parentDsName: label,
                        scenario: vscode.l10n.t("Unable to create member."),
                    });
                });
                throw err;
            }

            if (!DatasetFSProvider.instance.exists(memberUri) || replace === "replace") {
                const writeUri = replace === "replace" ? memberUri.with({ query: "forceUpload=true" }) : memberUri.with({ query: "skipUpload=true" });
                await vscode.workspace.fs.writeFile(writeUri, new Uint8Array());
            }

            parent.dirty = true;
            datasetProvider.refreshElement(parent);

            const newNode = await parent.getChildren().then((children) => children.find((ds) => ds.label === name));
            datasetProvider.getTreeView().reveal(newNode, { select: true, focus: true });

            // Refresh corresponding tree parent to reflect addition
            const otherTreeParent = datasetProvider.findEquivalentNode(parent, SharedContext.isFavorite(parent));
            if (otherTreeParent != null) {
                datasetProvider.refreshElement(otherTreeParent);
            }

            if (newNode != null) {
                await vscode.commands.executeCommand("vscode.open", newNode.resourceUri);
            }
            datasetProvider.refresh();
        }
    }

    public static getDataSetTypeAndOptions(type: string): {
        typeEnum: zosfiles.CreateDataSetTypeEnum;
        createOptions: vscode.WorkspaceConfiguration;
    } {
        let createOptions: vscode.WorkspaceConfiguration;
        switch (type) {
            case DatasetActions.localizedStrings.dsBinary:
                DatasetActions.typeEnum = zosfiles.CreateDataSetTypeEnum.DATA_SET_BINARY;
                createOptions = vscode.workspace.getConfiguration(Constants.SETTINGS_DS_DEFAULT_BINARY);
                break;
            case DatasetActions.localizedStrings.dsC:
                DatasetActions.typeEnum = zosfiles.CreateDataSetTypeEnum.DATA_SET_C;
                createOptions = vscode.workspace.getConfiguration(Constants.SETTINGS_DS_DEFAULT_C);
                break;
            case DatasetActions.localizedStrings.dsClassic:
                DatasetActions.typeEnum = zosfiles.CreateDataSetTypeEnum.DATA_SET_CLASSIC;
                createOptions = vscode.workspace.getConfiguration(Constants.SETTINGS_DS_DEFAULT_CLASSIC);
                break;
            case DatasetActions.localizedStrings.dsPartitioned:
                DatasetActions.typeEnum = zosfiles.CreateDataSetTypeEnum.DATA_SET_PARTITIONED;
                createOptions = vscode.workspace.getConfiguration(Constants.SETTINGS_DS_DEFAULT_PDS);
                break;
            case DatasetActions.localizedStrings.dsExtended:
                DatasetActions.typeEnum = zosfiles.CreateDataSetTypeEnum.DATA_SET_BLANK;
                createOptions = vscode.workspace.getConfiguration(Constants.SETTINGS_DS_DEFAULT_EXTENDED);
                break;
            case DatasetActions.localizedStrings.dsSequential:
                DatasetActions.typeEnum = zosfiles.CreateDataSetTypeEnum.DATA_SET_SEQUENTIAL;
                createOptions = vscode.workspace.getConfiguration(Constants.SETTINGS_DS_DEFAULT_PS);
                break;
        }
        return {
            typeEnum: DatasetActions.typeEnum,
            createOptions,
        };
    }

    /**
     * Creates a new file and uploads to the server
     * @export
     * @param {IZoweDatasetTreeNode} node - Desired Zowe session
     * @param datasetProvider - the tree which contains the nodes
     */
    public static async createFile(node: IZoweDatasetTreeNode, datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        await datasetProvider.checkCurrentProfile(node);
        if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
            return;
        }
        DatasetActions.newDSProperties = JSON.parse(JSON.stringify(Constants.DATA_SET_PROPERTIES));
        // 1st step: Get data set name
        let dsName = await DatasetActions.getDataSetName();
        if (!dsName) {
            ZoweLogger.debug(DatasetActions.localizedStrings.opCancelled);
            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
            return;
        }
        // 2nd step: Get data set type
        const type = await DatasetActions.getDsTypeForCreation(datasetProvider);
        if (!type) {
            ZoweLogger.debug(DatasetActions.localizedStrings.opCancelled);
            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
            return;
        }
        const propertiesFromDsType = DatasetActions.getDsProperties(type, datasetProvider);
        // 3rd step: Ask if we allocate, or show DS attributes
        const choice = await DatasetActions.allocateOrEditAttributes();
        if (!choice) {
            ZoweLogger.debug(DatasetActions.localizedStrings.opCancelled);
            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
            return;
        }
        if (choice.includes(DatasetActions.localizedStrings.allocString)) {
            // User wants to allocate straightaway - skip Step 4
            const allocMsg = vscode.l10n.t("Allocating new data set");
            ZoweLogger.debug(allocMsg);
            Gui.showMessage(allocMsg);
        } else {
            // 4th step (optional): Show data set attributes
            const choice2 = await DatasetActions.handleUserSelection();
            if (!choice2) {
                ZoweLogger.debug(DatasetActions.localizedStrings.opCancelled);
                Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                return;
            }
            ZoweLogger.debug(vscode.l10n.t("Attempting to allocate new data set"));
        }
        const isMatch = DatasetActions.compareDsProperties(type, datasetProvider);
        // Format properties for use by API
        const dsPropsForAPI: Partial<zosfiles.ICreateDataSetOptions> = {};
        DatasetActions.newDSProperties?.forEach((property) => {
            if (property.value) {
                if (property.key === `dsName`) {
                    dsName = property.value;
                } else {
                    if (typeof propertiesFromDsType[property.key] === "number" || property.type === "number") {
                        dsPropsForAPI[property.key] = Number(property.value);
                    } else {
                        dsPropsForAPI[property.key] = property.value;
                    }
                }
            }
        });
        await DatasetActions.allocateNewDataSet(node, dsName, dsPropsForAPI, datasetProvider);
        if (!isMatch) {
            await DatasetActions.saveDsTemplate(datasetProvider, dsPropsForAPI);
        }
    }

    public static getDsTypePropertiesFromWorkspaceConfig(createOptions: vscode.WorkspaceConfiguration): zosfiles.ICreateDataSetOptions {
        const dsTypeProperties = {} as zosfiles.ICreateDataSetOptions;
        if (createOptions) {
            dsTypeProperties.dsntype = createOptions.get("dsntype");
            dsTypeProperties.dsorg = createOptions.get("dsorg");
            dsTypeProperties.alcunit = createOptions.get("alcunit");
            dsTypeProperties.primary = createOptions.get("primary");
            dsTypeProperties.secondary = createOptions.get("secondary");
            dsTypeProperties.dirblk = createOptions.get("dirblk");
            dsTypeProperties.recfm = createOptions.get("recfm");
            dsTypeProperties.blksize = createOptions.get("blksize");
            dsTypeProperties.lrecl = createOptions.get("lrecl");
        }
        return dsTypeProperties;
    }

    /**
     * Shows data set attributes in a new text editor
     *
     * @export
     * @param {IZoweDatasetTreeNode} node   - The node to show attributes for
     * @param datasetProvider - the tree which contains the nodes
     */
    public static async showAttributes(node: IZoweDatasetTreeNode, datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.showAttributes called.");
        await datasetProvider.checkCurrentProfile(node);
        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            const label = node.label as string;
            ZoweLogger.debug(
                vscode.l10n.t({
                    message: "Showing attributes for {0}.",
                    args: [label],
                    comment: ["Label"],
                })
            );
            let attributes: any;
            let parentDsName: string | undefined;
            const isMemberNode = SharedContext.isDsMember(node);
            try {
                const nodeProfile = node.getProfile();
                if (isMemberNode) {
                    parentDsName = node.getParent().getLabel() as string;
                    attributes = await ZoweExplorerApiRegister.getMvsApi(nodeProfile).allMembers(parentDsName.toUpperCase(), {
                        attributes: true,
                        pattern: label.toUpperCase(),
                        responseTimeout: nodeProfile?.profile?.responseTimeout,
                    });
                } else {
                    attributes = await ZoweExplorerApiRegister.getMvsApi(nodeProfile).dataSet(node.aliasTargetDsn ?? label, {
                        attributes: true,
                        responseTimeout: nodeProfile?.profile?.responseTimeout,
                    });
                }
                attributes = attributes.apiResponse.items;
                if (SharedContext.isDs(node)) {
                    attributes = attributes.filter((dataSet) => {
                        return dataSet.dsname.toUpperCase() === (node.aliasTargetDsn ?? label).toUpperCase();
                    });
                }
                if (attributes.length === 0) {
                    throw new Error(
                        vscode.l10n.t({
                            message: "No matching names found for query: {0}",
                            args: [label],
                            comment: ["Label"],
                        })
                    );
                }
            } catch (err) {
                await handleError(err, async (error) => {
                    await AuthUtils.errorHandling(error, {
                        apiType: ZoweExplorerApiType.Mvs,
                        profile: node.getProfile(),
                        scenario: vscode.l10n.t("Unable to list attributes."),
                    });
                });
                throw err;
            }

            const attributeRecord: Record<string, unknown> = attributes[0];
            const attributeDefinitions = isMemberNode ? MEMBER_ATTR_DEFS : DATASET_ATTR_DEFS;

            const getAttributeValue = (key: string): string | number | boolean | undefined => {
                const value = attributeRecord[key] as string | number | boolean | undefined;
                if (isMemberNode) {
                    if (key === "dsname" && value == null) {
                        return parentDsName;
                    } else if (key === "member" && value == null) {
                        return label;
                    }
                }
                return attributeRecord[key] as string | number | boolean | undefined;
            };

            DatasetActions.attributeInfo = [
                {
                    title: "Zowe Explorer",
                    reference: "https://docs.zowe.org/stable/typedoc/interfaces/_zowe_zos_files_for_zowe_sdk.izosmflistresponse",
                    keys: new Map(
                        attributeDefinitions.map(({ id, name, description }) => [
                            id,
                            {
                                displayName: vscode.l10n.t(name),
                                description: description ? vscode.l10n.t(description) : undefined,
                                value: getAttributeValue(id) as string | number | boolean,
                            },
                        ])
                    ),
                },
            ];

            const extenderAttributes = DataSetAttributesProvider.getInstance();
            const sessionNode = node.getSessionNode();
            const dsNameForExtenders = (attributeRecord["dsname"] as string | undefined) ?? parentDsName;

            if (dsNameForExtenders) {
                DatasetActions.attributeInfo.push(
                    ...(await extenderAttributes.fetchAll({
                        dsName: dsNameForExtenders,
                        profile: sessionNode.getProfile(),
                        attributes: attributeRecord,
                    }))
                );
            }

            // Check registered DataSetAttributesProvider, send dsname and profile. get results and append to `attributeInfo`
            const attributesMessage = vscode.l10n.t("Attributes");

            // Helper function to format attribute values
            const formatAttributeValue = (key: string, value: string | number | boolean, sectionTitle: string): string => {
                // Add % character for "Used Space" attribute only from core Zowe Explorer section
                if (key === "used" && typeof value === "number" && sectionTitle === "Zowe Explorer") {
                    return `${value.toLocaleString()}%`;
                }
                // Format numbers with thousands separators
                if (typeof value === "number") {
                    return value.toLocaleString();
                }
                return String(value);
            };

            const webviewHTML = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>${label} "${attributesMessage}"</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            padding: 1em;
        }
        .attributes-container {
            display: flex;
            flex-direction: column;
        }
        .attributes-section {
            margin-bottom: 1em;
        }
        .attributes-table {
            border-collapse: separate;
            border-spacing: 2em 0.25em;
        }
        .attributes-table td {
            padding: 0.15em 0;
        }
        .attribute-key {
            color: var(--vscode-settings-textInputForeground);
            font-weight: bold;
            text-align: left;
            white-space: nowrap;
        }
        .attribute-value {
            text-align: left;
        }
        .attribute-value-string {
            color: var(--vscode-settings-textInputForeground);
        }
        .attribute-value-number {
            color: var(--vscode-problemsWarningIcon-foreground);
        }
    </style>
</head>
<body>
    <div class="attributes-container">
    ${DatasetActions.attributeInfo
        .map(({ title, reference, keys }) => {
            const linkedTitle = reference
                ? `<a href="${reference}" target="_blank" style="text-decoration: none;">
                    <h2 style="color: var(--vscode-textLink-foreground)">${title}</h2>
                </a>`
                : `<h2>${title}</h2>`;
            const tableRows = Array.from(keys.entries())
                .filter(([key], _, all) => !(key === "vol" && all.some(([k]) => k === "vols")))
                .reduce((html, [key, info]) => {
                    if (info.value === undefined || info.value === null) {
                        return html;
                    }
                    const formattedValue = formatAttributeValue(key, info.value, title);
                    const isNumeric = typeof info.value === "number";
                    return html.concat(`
                        <tr ${
                            info.displayName || info.description
                                ? `title="${info.displayName ? `(${key})` : ""}${
                                      info.description ? (info.displayName ? " " : "") + info.description : ""
                                  }"`
                                : ""
                        }>
                            <td class="attribute-key">
                                ${info.displayName || key}:
                            </td>
                            <td class="attribute-value ${isNumeric ? "attribute-value-number" : "attribute-value-string"}">
                                ${formattedValue}
                            </td>
                        </tr>
                `);
                }, "");

            return `
            <div class="attributes-section">
                ${linkedTitle}
                <table class="attributes-table">
                    ${tableRows}
                </table>
            </div>
        `;
        })
        .join("")}
    </div>
</body>
</html>`;

            const panel: vscode.WebviewPanel = Gui.createWebviewPanel({
                viewType: "zowe",
                title: `${label} ${attributesMessage}`,
                showOptions: vscode.window.activeTextEditor?.viewColumn ?? 1,
            });
            panel.webview.html = webviewHTML;
        }
    }

    private static attributeInfo: AttributeInfo;

    /**
     * Submit the contents of the editor or file as JCL.
     *
     * @export
     * @param datasetProvider DatasetTree object
     */
    // This function does not appear to currently be made available in the UI
    public static async submitJcl(datasetProvider: Types.IZoweDatasetTreeType, file?: vscode.Uri): Promise<void> {
        ZoweLogger.trace("dataset.actions.submitJcl called.");
        if (!vscode.window.activeTextEditor && !file) {
            const notActiveEditorMsg = vscode.l10n.t("No editor with a document that could be submitted as JCL is currently open.");
            Gui.errorMessage(notActiveEditorMsg);
            ZoweLogger.error(notActiveEditorMsg);
            return;
        }

        if (file) {
            await vscode.window.showTextDocument(file, { preview: false });
        }
        const doc = vscode.window.activeTextEditor.document;
        ZoweLogger.debug(
            vscode.l10n.t({
                message: "Submitting as JCL in document {0}",
                args: [doc.fileName],
                comment: ["Document file name"],
            })
        );

        // prompts for job submit confirmation when submitting local JCL from editor/palette
        // no node passed in, ownsJob is true because local file is always owned by userID, passes in local file name
        if (!(await DatasetActions.confirmJobSubmission(doc.fileName, true))) {
            return;
        }

        // get session name
        const profiles = Profiles.getInstance();
        let sessProfileName;
        if (doc.uri.scheme !== ZoweScheme.DS && doc.uri.scheme !== ZoweScheme.USS) {
            const profileNamesList = ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.JES);
            if (profileNamesList.length > 1) {
                const quickPickOptions: vscode.QuickPickOptions = {
                    placeHolder: vscode.l10n.t("Select the profile to use to submit the job"),
                    ignoreFocusOut: true,
                    canPickMany: false,
                };
                sessProfileName = await Gui.showQuickPick(profileNamesList, quickPickOptions);
                if (!sessProfileName) {
                    Gui.infoMessage(DatasetActions.localizedStrings.opCancelled);
                    return;
                }
            } else if (profileNamesList.length > 0) {
                sessProfileName = profileNamesList[0];
            } else {
                Gui.showMessage(vscode.l10n.t("No profiles available"));
            }
        } else {
            const filePathArray = FsAbstractUtils.getInfoForUri(doc.uri);
            sessProfileName = filePathArray.profileName;
        }

        // get profile from session name
        let sessProfile: imperative.IProfileLoaded;
        const sesNode = (await datasetProvider.getChildren()).find((child) => child.label.toString() === sessProfileName);
        if (sesNode) {
            sessProfile = sesNode.getProfile();
        } else {
            // if submitting from favorites, a session might not exist for this node
            sessProfile = profiles.loadNamedProfile(sessProfileName);
        }
        if (sessProfile == null) {
            ZoweLogger.error(vscode.l10n.t("Session for submitting JCL was null or undefined!"));
            return;
        }
        await Profiles.getInstance().checkCurrentProfile(sessProfile);
        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            try {
                const job = await ZoweExplorerApiRegister.getJesApi(sessProfile).submitJcl(doc.getText());
                const args = [sessProfileName, job.jobid];
                const setJobCmd = `${Constants.SET_JOB_SPOOL_COMMAND}?${encodeURIComponent(JSON.stringify(args))}`;
                const openJobButton = vscode.l10n.t("Open Job");
                const notifyButton = vscode.l10n.t("Poll For Job Completion");
                const jobDisplay = `${job.jobname}(${job.jobid})`;
                const message = vscode.l10n.t({
                    message: "Job submitted: {0}",
                    args: [`[${jobDisplay}](${setJobCmd})`],
                    comment: ["Job name and ID with set job command"],
                });
                ZoweLogger.info(
                    vscode.l10n.t({
                        message: "Job submitted {0} using profile {1}.",
                        args: [job.jobid, sessProfileName],
                        comment: ["Job ID", "Profile name"],
                    })
                );
                // Accessibility: Capture the button response to ensure screen readers properly announce
                // the buttons as actionable elements rather than just informational text.
                const selection = await Gui.showMessage(message, { items: [openJobButton, notifyButton] });
                if (selection === openJobButton) {
                    vscode.commands.executeCommand("zowe.jobs.setJobSpool", ...args);
                } else if (selection === notifyButton) {
                    DatasetActions.pollSubmittedJob(sessProfile, sessProfileName, job.jobid, job.jobname);
                }
            } catch (error) {
                if (error instanceof Error) {
                    await AuthUtils.errorHandling(error, {
                        apiType: ZoweExplorerApiType.Mvs,
                        profile: sessProfile,
                        scenario: vscode.l10n.t("Job submission failed."),
                    });
                }
            }
        } else {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
        }
    }

    /**
     * Attempts to open a data set from the selection of text made in the editor
     * Works the same as ZOOM command in TSO/ISPF
     *
     */
    public static async zoom(): Promise<void> {
        ZoweLogger.trace("dataset.actions.zoom called.");

        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            Gui.warningMessage(vscode.l10n.t("No active editor open. Please open a file and select text to open a data set."));
            return;
        }

        const doc = editor.document;
        const selection = editor.selection;
        const selectedText = doc.getText(selection);
        // Shouldn't happen but just in case
        if (!selectedText) {
            Gui.warningMessage(vscode.l10n.t("No selection to open."));
            return;
        }

        // If selected text is not a valid data set name or data set(member name)
        const ds = DatasetUtils.extractDataSetAndMember(selectedText);
        const hasMember = ds.memberName && ds.memberName.length > 0;
        if (hasMember) {
            if (!DatasetUtils.validateMemberName(ds.memberName)) {
                Gui.warningMessage(vscode.l10n.t("Selection is not a valid data set member name."));
                return;
            }
        } else if (!DatasetUtils.validateDataSetName(ds.dataSetName)) {
            Gui.warningMessage(vscode.l10n.t("Selection is not a valid data set name."));
            return;
        }

        const profiles = Profiles.getInstance();
        const profileNamesList = ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.MVS);
        let sessProfileName = doc.uri ? FsAbstractUtils.getInfoForUri(doc.uri)?.profileName : "";

        // If no profile name or not loaded, prompt user to select one
        if (!sessProfileName || !profiles.allProfiles.some((p) => p.name === sessProfileName)) {
            if (profileNamesList.length > 1) {
                const quickPickOptions: vscode.QuickPickOptions = {
                    placeHolder: vscode.l10n.t("Select the profile to use to open the data set"),
                    ignoreFocusOut: true,
                    canPickMany: false,
                };
                sessProfileName = await Gui.showQuickPick(profileNamesList, quickPickOptions);
                if (!sessProfileName) {
                    Gui.infoMessage(DatasetActions.localizedStrings.opCancelled);
                    return;
                }
            } else if (profileNamesList.length > 0) {
                sessProfileName = profileNamesList[0];
            } else {
                Gui.showMessage(vscode.l10n.t("No profiles available"));
                return;
            }
        }

        // Get the profile from the session name
        const sessProfile = profiles.loadNamedProfile(sessProfileName);

        await Profiles.getInstance().checkCurrentProfile(sessProfile);
        if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
            return;
        }

        const datasetUri = vscode.Uri.parse(
            hasMember
                ? `${ZoweScheme.DS}:/${sessProfileName}/${ds.dataSetName.toUpperCase()}/${ds.memberName.toUpperCase()}`
                : `${ZoweScheme.DS}:/${sessProfileName}/${ds.dataSetName.toUpperCase()}`
        );

        try {
            // If selected text is a PDS
            if (!hasMember) {
                const lookup = await DatasetFSProvider.instance.remoteLookupForResource(datasetUri);
                if (lookup && lookup instanceof PdsEntry) {
                    const datasetTree = SharedTreeProviders.ds as DatasetTree;
                    const focused = await datasetTree.focusOnDsInTree(ds.dataSetName, sessProfile);
                    if (!focused) {
                        // Only show error if filtering failed (not just expansion)
                        Gui.warningMessage(
                            vscode.l10n.t({
                                message: "Failed to filter tree for PDS {0}. The data set may not exist or there may be a connection issue.",
                                args: [ds.dataSetName],
                                comment: ["PDS name"],
                            })
                        );
                    }
                    // Return regardless of focus result - if filtering succeeded, the PDS is visible in tree
                    return;
                }
            }

            await vscode.workspace.fs.readFile(datasetUri);
            await vscode.commands.executeCommand("vscode.open", datasetUri, {
                preview: false,
                viewColumn: vscode.window.activeTextEditor?.viewColumn,
            });
        } catch (error) {
            if (error instanceof vscode.FileSystemError) {
                const errorMessage = hasMember
                    ? vscode.l10n.t("Data set member {0} does not exist or cannot be opened in data set {1}.", ds.memberName, ds.dataSetName)
                    : vscode.l10n.t("Data set {0} does not exist or cannot be opened.", ds.dataSetName);
                Gui.warningMessage(errorMessage);
            } else {
                await AuthUtils.errorHandling(error, {
                    apiType: ZoweExplorerApiType.Mvs,
                    profile: sessProfile,
                    scenario: vscode.l10n.t("Opening data set failed."),
                });
            }
        }
    }

    /**
     * Shows a confirmation dialog (if needed) when submitting a job.
     *
     * @param nodeOrFileName The node/member that is being submitted, or the filename to submit
     * @param ownsJob Whether the current user profile owns this job
     * @returns Whether the job submission should continue.
     */
    public static async confirmJobSubmission(nodeOrFileName: IZoweDatasetTreeNode | string, ownsJob: boolean): Promise<boolean> {
        ZoweLogger.trace("dataset.actions.confirmJobSubmission called.");

        const jclName = typeof nodeOrFileName === "string" ? path.basename(nodeOrFileName) : nodeOrFileName.getLabel().toString();

        const showConfirmationDialog = async (): Promise<boolean> => {
            const selection = await Gui.warningMessage(
                vscode.l10n.t({
                    message: "Are you sure you want to submit the following job?\n\n{0}",
                    args: [jclName],
                    comment: ["JCL name"],
                }),
                {
                    items: [{ title: "Submit" }],
                    vsCodeOpts: { modal: true },
                }
            );
            return selection != null && selection?.title === "Submit";
        };

        const confirmationOption: string = vscode.workspace.getConfiguration().get("zowe.jobs.confirmSubmission");

        // Handle undefined, null, or non-string values (e.g., legacy boolean values)
        if (!confirmationOption || typeof confirmationOption !== "string") {
            return true; // Default behavior: allow submission without confirmation
        }

        // Compare directly with localized values
        const dialogOption = Constants.JOB_SUBMIT_DIALOG_OPTS.indexOf(confirmationOption);

        switch (dialogOption) {
            case Definitions.JobSubmitDialogOpts.YourJobs:
                if (ownsJob) {
                    return await showConfirmationDialog();
                }
                break;
            case Definitions.JobSubmitDialogOpts.OtherUserJobs:
                if (!ownsJob) {
                    return await showConfirmationDialog();
                }
                break;
            case Definitions.JobSubmitDialogOpts.AllJobs:
                return await showConfirmationDialog();
            case Definitions.JobSubmitDialogOpts.Disabled:
            default:
                break;
        }
        return true;
    }

    /**
     * Submit the selected dataset member as a Job.
     *
     * @export
     * @param node The dataset member
     */
    public static async submitMember(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.submitMember called.");
        let label: string;
        const profiles = Profiles.getInstance();
        const nodeProfile = node.getProfile();
        await profiles.checkCurrentProfile(nodeProfile, node);

        const datasetName = SharedContext.isDsMember(node) ? node.getParent().getLabel().toString() : node.getLabel().toString();
        const ownsJob = datasetName.split(".")[0] === nodeProfile.profile?.user?.toUpperCase();

        if (!(await DatasetActions.confirmJobSubmission(node, ownsJob))) {
            return;
        }

        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            const defaultMessage = vscode.l10n.t("Cannot submit, item invalid.");
            switch (true) {
                // For favorited or non-favorited sequential DS:
                case SharedContext.isFavorite(node) && !SharedContext.isDsMember(node):
                case SharedContext.isSessionNotFav(node.getParent()):
                case SharedContext.isDs(node):
                    label = node.label as string;
                    break;
                // For favorited or non-favorited data set members:
                case SharedContext.isFavoritePds(node.getParent()):
                case SharedContext.isPdsNotFav(node.getParent()):
                    label = node.getParent().getLabel().toString() + "(" + node.label.toString() + ")";
                    break;
                default:
                    Gui.errorMessage(defaultMessage);
                    throw Error(defaultMessage);
            }
            const sessProfile = node.getProfile();
            const sesName = sessProfile.name;
            try {
                const job = await ZoweExplorerApiRegister.getJesApi(sessProfile).submitJob(label);
                const args = [sesName, job.jobid];
                const setJobCmd = `${Constants.SET_JOB_SPOOL_COMMAND}?${encodeURIComponent(JSON.stringify(args))}`;
                const openJobButton = vscode.l10n.t("Open Job");
                const notifyButton = vscode.l10n.t("Poll For Job Completion");
                const jobDisplay = `${job.jobname}(${job.jobid})`;
                const message = vscode.l10n.t({
                    message: "Job submitted: {0}",
                    args: [`[${jobDisplay}](${setJobCmd})`],
                    comment: ["Job name and ID with set job command"],
                });
                ZoweLogger.info(
                    vscode.l10n.t({
                        message: "Job submitted {0} using profile {1}.",
                        args: [job.jobid, sesName],
                        comment: ["Job ID", "Session name"],
                    })
                );
                // Accessibility: Capture the button response to ensure screen readers properly announce
                // the buttons as actionable elements rather than just informational text.
                const selection = await Gui.showMessage(message, { items: [openJobButton, notifyButton] });
                if (selection === openJobButton) {
                    vscode.commands.executeCommand("zowe.jobs.setJobSpool", ...args);
                } else if (selection === notifyButton) {
                    DatasetActions.pollSubmittedJob(sessProfile, sesName, job.jobid, job.jobname);
                }
            } catch (error) {
                if (error instanceof Error) {
                    await AuthUtils.errorHandling(error, {
                        apiType: ZoweExplorerApiType.Mvs,
                        profile: sessProfile,
                        scenario: vscode.l10n.t("Job submission failed."),
                    });
                }
            }
        }
    }

    /**
     * Deletes a dataset/data set member
     *
     * @export
     * @param {IZoweDatasetTreeNode} node - The node to be deleted
     * @param {Types.IZoweDatasetTreeType} datasetProvider - the tree which contains the nodes
     */
    public static async deleteDataset(node: IZoweDatasetTreeNode, datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.deleteDataset called.");
        let label = "";
        let fav = false;

        const parent = node.getParent();
        try {
            const parentContext = parent.contextValue;
            if (parentContext.includes(Constants.FAV_SUFFIX)) {
                label = node.getLabel() as string;
                fav = true;
                if (parentContext.includes(Constants.DS_PDS_CONTEXT + Constants.FAV_SUFFIX)) {
                    label = parent.getLabel().toString() + "(" + node.getLabel().toString() + ")";
                }
            } else if (parentContext.includes(Constants.DS_SESSION_CONTEXT)) {
                label = node.getLabel() as string;
            } else if (parentContext.includes(Constants.DS_PDS_CONTEXT)) {
                label = parent.getLabel().toString() + "(" + node.getLabel().toString() + ")";
            } else {
                throw Error(vscode.l10n.t("Cannot delete, item invalid."));
            }
            await datasetProvider.checkCurrentProfile(node);
            if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
                await vscode.workspace.fs.delete(node.resourceUri, { recursive: false });
            } else {
                return;
            }
        } catch (err) {
            if (err?.message.includes(vscode.l10n.t("not found"))) {
                ZoweLogger.error(
                    vscode.l10n.t({
                        message: "Error encountered when deleting data set. {0}",
                        args: [JSON.stringify(err)],
                        comment: ["Stringified JSON error"],
                    })
                );
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Unable to find file {0}",
                        args: [label],
                        comment: ["Label"],
                    })
                );
            } else {
                await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile() });
            }
            throw err;
        }

        // remove node from tree
        if (fav) {
            datasetProvider.mSessionNodes.forEach((ses) => {
                if (node.getProfileName() === ses.label.toString()) {
                    ses.dirty = true;
                }
            });
        } else {
            node.getSessionNode().dirty = true;
        }

        const isMember = SharedContext.isDsMember(node);

        // If the deleted node is a member, and the PDS is "EntirePds" state, then don't downgrade it to "SpecificMembers"
        // as the member no longer exists so the entire Pds is still favorited
        // unless the deleted member is the only one left in the PDS, then remove the PDS from favorites
        if (isMember) {
            const parentPds = node.getParent();
            const profileName = node.getProfileName();
            const profileNodeInFavorites = datasetProvider.mFavorites.find((favProfile) => favProfile.label?.toString() === profileName);
            const favPds = profileNodeInFavorites?.children.find(
                (child) => child.label === parentPds?.label && SharedContext.isFavoritePds(child)
            ) as ZoweDatasetNode | undefined;

            const isEntirePdsFavorite =
                favPds != null && (favPds.pdsFavoriteState == null || favPds.pdsFavoriteState === Definitions.PdsFavoriteState.EntirePds);
            const knownMemberCount = (parentPds?.children ?? []).filter((c) => SharedContext.isDsMember(c)).length;
            const hasOtherKnownMembers = knownMemberCount > 1;

            if (!(isEntirePdsFavorite && hasOtherKnownMembers)) {
                await datasetProvider.removeFavorite(node);
            }
        } else {
            await datasetProvider.removeFavorite(node);
        }

        // If the node is a dataset member, go up a level in the node tree
        // to find the relevant, matching node
        const nodeOfInterest = isMember ? node.getParent() : node;
        const parentNode = datasetProvider.findEquivalentNode(nodeOfInterest, fav);

        if (parentNode != null) {
            // Refresh the correct node (parent of node to delete) to reflect changes
            datasetProvider.refreshElement(isMember ? parentNode : parentNode.getParent());
        }

        datasetProvider.refreshElement(node.getSessionNode());

        // Close the editor if the deleted dataset is open
        if (node.resourceUri) {
            const nodePath = node.resourceUri.path;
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
     * Refreshes a migrated dataset node
     * @param node The migrated dataset node to refresh
     */
    private static async refreshMigratedDataSet(node: IZoweDatasetTreeNode): Promise<void> {
        const dataSetName = node.label as string;
        let statusMsg: vscode.Disposable;
        try {
            ZoweLogger.info(`Refreshing migrated data set ${dataSetName}`);
            statusMsg = Gui.setStatusBarMessage(`$(sync~spin) ${vscode.l10n.t("Checking migration status...")}`);
            const mvsApi = ZoweExplorerApiRegister.getMvsApi(node.getProfile());
            const resp = await mvsApi.dataSet(dataSetName, { attributes: true });
            statusMsg.dispose();
            if (resp.success && resp.apiResponse?.items?.[0]) {
                const item = resp.apiResponse.items[0];
                const isMigrated = item.migr?.toUpperCase() === "YES";
                if (!isMigrated) {
                    const isPds = item.dsorg?.startsWith("PO") ?? (node as ZoweDatasetNode).wasPds ?? false;
                    (node as ZoweDatasetNode).justRecalled = false;
                    await (node as ZoweDatasetNode).datasetRecalled(isPds);
                    const datasetProvider = SharedTreeProviders.ds;
                    if (datasetProvider) {
                        const isFav = SharedContext.isFavoriteDescendant(node);
                        const equiv = datasetProvider.findEquivalentNode(node, isFav) as ZoweDatasetNode;
                        if (equiv) {
                            equiv.justRecalled = false;
                            await equiv.datasetRecalled(isPds);
                            datasetProvider.refreshElement(equiv.getParent() as IZoweDatasetTreeNode);
                        }
                        if (isFav || (equiv && SharedContext.isFavoriteDescendant(equiv))) {
                            void datasetProvider.updateFavorites();
                        }
                    }
                    datasetProvider.refreshElement(node.getParent());
                }
            }
        } catch (err) {
            statusMsg?.dispose();
            await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile() });
        }
    }

    /**
     * Refreshes the passed node with current mainframe data
     *
     * @param {IZoweDatasetTreeNode} node - The node which represents the dataset
     */
    // This is not a UI refresh.
    public static async refreshPS(node: IZoweDatasetTreeNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.refreshPS called.");
        if (SharedContext.isMigrated(node)) {
            await DatasetActions.refreshMigratedDataSet(node);
            return;
        }
        let label: string;
        let statusMsg: vscode.Disposable;
        try {
            switch (true) {
                // For favorited or non-favorited sequential DS:
                case SharedContext.isFavorite(node) && !SharedContext.isDsMember(node):
                case SharedContext.isSessionNotFav(node.getParent()):
                case SharedContext.isDs(node):
                    label = node.label as string;
                    break;
                // For favorited or non-favorited data set members:
                case SharedContext.isFavoritePds(node.getParent()):
                case SharedContext.isPdsNotFav(node.getParent()):
                    label = node.getParent().getLabel().toString() + "(" + node.getLabel().toString() + ")";
                    break;
                default:
                    throw Error(vscode.l10n.t("Item invalid."));
            }
            if (!(await FsAbstractUtils.confirmForUnsavedDoc(node.resourceUri))) {
                return;
            }

            ZoweLogger.info(`Refreshing data set ${label}`);
            statusMsg = Gui.setStatusBarMessage(`$(sync~spin) ${vscode.l10n.t("Fetching data set...")}`);
            await DatasetFSProvider.instance.fetchDatasetAtUri(node.resourceUri, {
                editor: vscode.window.visibleTextEditors.find((v) => v.document.uri.path === node.resourceUri.path),
            });
            statusMsg.dispose();
        } catch (err) {
            statusMsg?.dispose();
            if (err.message.includes(vscode.l10n.t("not found"))) {
                ZoweLogger.error(
                    vscode.l10n.t({
                        message: "Error encountered when refreshing data set view. {0}",
                        args: [JSON.stringify(err)],
                        comment: ["Stringified JSON error"],
                    })
                );
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Unable to find file {0}",
                        args: [label],
                        comment: ["Label"],
                    })
                );
            } else {
                await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile() });
            }
        }
    }

    /**
     * Refreshes the names of each member within a PDS
     *
     * @param {IZoweDatasetTreeNode} node - The node which represents the parent PDS of members
     * @param datasetProvider
     */
    public static async refreshDataset(node: IZoweDatasetTreeNode, datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.refreshDataset called.");
        try {
            await node.getChildren();
            datasetProvider.refreshElement(node);
        } catch (err) {
            await AuthUtils.errorHandling(err, { apiType: ZoweExplorerApiType.Mvs, profile: node.getProfile() });
        }
    }

    /**
     * Copy data sets
     *
     * @export
     * @param {ZoweDatasetNode} node Node to copy,
     * @param {ZoweDatasetNode[]} nodeList - Multiple selected Nodes to copy
     * @param datasetProvider
     */
    public static async copyDataSets(node, nodeList: ZoweDatasetNode[], datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.copyDataSets called.");
        let selectedNodes: ZoweDatasetNode[] = [];
        if (!(node || nodeList)) {
            selectedNodes = datasetProvider.getTreeView().selection as ZoweDatasetNode[];
        } else {
            selectedNodes = SharedUtils.getSelectedNodeList(node, nodeList) as ZoweDatasetNode[];
        }

        const unique = [...new Set(selectedNodes.map((item) => item.contextValue))];
        if (unique.length > 1) {
            Gui.showMessage(vscode.l10n.t("Cannot perform the copy operation as the data sets selected have different types"));
            return;
        }
        const filePaths = [];
        for (const el of selectedNodes) {
            const element = await DatasetUtils.getNodeLabels(el);
            filePaths.push(element);
        }
        return vscode.env.clipboard.writeText(JSON.stringify(filePaths.length > 1 ? filePaths : filePaths[0]));
    }

    /**
     * Migrate data sets
     *
     * @export
     * @param {IZoweDatasetTreeNode} node - The node to migrate
     */
    public static async hMigrateDataSet(datasetProvider: Types.IZoweDatasetTreeType, node: ZoweDatasetNode): Promise<zosfiles.IZosFilesResponse> {
        ZoweLogger.trace("dataset.actions.hMigrateDataSet called.");
        await Profiles.getInstance().checkCurrentProfile(node.getProfile(), node);
        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            const nodelabels = await DatasetUtils.getNodeLabels(node);
            const dataSetName = nodelabels[0].dataSetName;
            try {
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Migration of data set {0} requested.",
                        args: [dataSetName],
                        comment: ["Data Set name"],
                    })
                );
                const response = await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).hMigrateDataSet(dataSetName);
                const resourceUri = node.resourceUri;
                node.datasetMigrated();
                if (resourceUri) {
                    DatasetFSProvider.instance.invalidateCache(resourceUri);
                }
                if (datasetProvider) {
                    const isFav = SharedContext.isFavoriteDescendant(node);
                    const equiv = datasetProvider.findEquivalentNode(node, isFav) as ZoweDatasetNode;
                    if (equiv) {
                        const equivUri = equiv.resourceUri;
                        equiv.datasetMigrated();
                        if (equivUri) {
                            DatasetFSProvider.instance.invalidateCache(equivUri);
                        }
                        datasetProvider.refreshElement(equiv.getParent() as IZoweDatasetTreeNode);
                    }
                    if (isFav || (equiv && SharedContext.isFavoriteDescendant(equiv))) {
                        void datasetProvider.updateFavorites();
                    }
                }
                datasetProvider.refreshElement(node.getParent());
                return response;
            } catch (err) {
                ZoweLogger.error(err);
                Gui.errorMessage(err.message);
                return;
            }
        } else {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
        }
    }

    /**
     * Recall data sets
     *
     * @export
     * @param {IZoweDatasetTreeNode} node - The node to recall
     */
    public static async hRecallDataSet(datasetProvider: Types.IZoweDatasetTreeType, node: ZoweDatasetNode): Promise<zosfiles.IZosFilesResponse> {
        ZoweLogger.trace("dataset.actions.hRecallDataSet called.");
        await Profiles.getInstance().checkCurrentProfile(node.getProfile(), node);
        if (Profiles.getInstance().validProfile !== Validation.ValidationType.INVALID) {
            const nodelabels = await DatasetUtils.getNodeLabels(node);
            const dataSetName = nodelabels[0].dataSetName;
            try {
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Recall of data set {0} requested.",
                        args: [dataSetName],
                        comment: ["Data Set name"],
                    })
                );
                const response = await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).hRecallDataSet(dataSetName);
                let isPds = node.wasPds ?? false;
                let isStillMigrated = true;
                try {
                    const dsResp = await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).dataSet(dataSetName, { attributes: true });
                    if (dsResp.success && dsResp.apiResponse?.items?.[0]) {
                        const item = dsResp.apiResponse.items[0];
                        isStillMigrated = item.migr?.toUpperCase() === "YES";
                        if (!isStillMigrated) {
                            isPds = item.dsorg?.startsWith("PO") ?? node.wasPds ?? false;
                        }
                    }
                } catch (e) {
                    ZoweLogger.warn(`Failed to fetch recalled dataset attributes: ${e}`);
                }

                if (!isStillMigrated) {
                    node.justRecalled = false;
                    await node.datasetRecalled(isPds);
                    if (node.resourceUri) {
                        DatasetFSProvider.instance.invalidateCache(node.resourceUri);
                    }
                    if (datasetProvider) {
                        const isFav = SharedContext.isFavoriteDescendant(node);
                        const equiv = datasetProvider.findEquivalentNode(node, isFav) as ZoweDatasetNode;
                        if (equiv) {
                            equiv.justRecalled = false;
                            await equiv.datasetRecalled(isPds);
                            if (equiv.resourceUri) {
                                DatasetFSProvider.instance.invalidateCache(equiv.resourceUri);
                            }
                            datasetProvider.refreshElement(equiv.getParent() as IZoweDatasetTreeNode);
                        }
                        if (isFav || (equiv && SharedContext.isFavoriteDescendant(equiv))) {
                            void datasetProvider.updateFavorites();
                        }
                    }
                } else {
                    node.justRecalled = true;
                    if (datasetProvider) {
                        const isFav = SharedContext.isFavoriteDescendant(node);
                        const equiv = datasetProvider.findEquivalentNode(node, isFav) as ZoweDatasetNode;
                        if (equiv) {
                            equiv.justRecalled = true;
                        }
                    }
                }
                datasetProvider.refreshElement(node.getParent());
                return response;
            } catch (err) {
                ZoweLogger.error(err);
                Gui.errorMessage(err.message);
                return;
            }
        } else {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
        }
    }

    /**
     * Show File Error details when gathering attributes for these data sets
     *
     * @export
     * @param {IZoweDatasetTreeNode} node - The node to get details from
     */
    public static async showFileErrorDetails(node: ZoweDatasetNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.showFileErrorDetails called.");
        await Profiles.getInstance().checkCurrentProfile(node.getProfile(), node);
        if (Profiles.getInstance().validProfile === Validation.ValidationType.INVALID) {
            Gui.errorMessage(DatasetActions.localizedStrings.profileInvalid);
        } else {
            const nodelabels = await DatasetUtils.getNodeLabels(node);
            const dataSetName = nodelabels[0].dataSetName;
            if (node.errorDetails) {
                ZoweLogger.error(JSON.stringify(node.errorDetails, null, 2));
                Gui.errorMessage(node.errorDetails.message);
            } else {
                try {
                    await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).hRecallDataSet(dataSetName);
                    Gui.errorMessage(vscode.l10n.t("Unable to gather more information"));
                } catch (err) {
                    ZoweLogger.error(JSON.stringify(err, null, 2));
                    Gui.errorMessage(err.message);
                }
            }
        }
    }

    /**
     * Paste Datasets
     *
     * @export
     * @param datasetProvider - the tree which contains the nodes
     * @param node - the node to which content is pasted
     */
    public static async pasteDataSet(datasetProvider: Types.IZoweDatasetTreeType, node: ZoweDatasetNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.pasteDataSet called.");
        if (!SharedContext.isDsSession(node) && (await ReadOnlyManagement.showErrorIfReadOnly(node.resourceUri))) {
            return;
        }
        let clipboardContent;
        try {
            clipboardContent = JSON.parse(await vscode.env.clipboard.readText());
        } catch (err) {
            Gui.errorMessage(vscode.l10n.t("Invalid paste. Copy data set(s) first."));
            return;
        }
        clipboardContent = clipboardContent.flat();
        if (SharedContext.isPds(clipboardContent[0].contextValue)) {
            await DatasetActions.copyPartitionedDatasets(clipboardContent, node);
        } else if (SharedContext.isDsMember(clipboardContent[0].contextValue)) {
            if (SharedContext.isDsSession(node)) {
                // A session has no data set to hold the members, so stop before prompting and keep the clipboard
                Gui.errorMessage(vscode.l10n.t("This action is only supported for partitioned data sets."));
                return;
            }
            await DatasetActions.copyDatasetMembers(clipboardContent, node);
        } else if (SharedContext.isDs(clipboardContent[0].contextValue)) {
            await DatasetActions.copySequentialDatasets(clipboardContent, node);
        }
        datasetProvider.refreshElement(node);
        vscode.env.clipboard.writeText("");
        return;
    }

    /**
     * copies given sequential dataset nodes
     *
     * @export
     * @param {ZoweDatasetNode} node - The node to which content is pasted
     * @param clipboardContent - Copied clipboard content
     */
    public static async copySequentialDatasets(clipboardContent, node: ZoweDatasetNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.copySequentialDatasets called.");
        const mvsApi = ZoweExplorerApiRegister.getMvsApi(node.getProfile());
        const copiedcontent = clipboardContent.flat() as ClipboardItem[];
        const groupedByProfile = DatasetActions.groupClipboardItemsByProfile(copiedcontent);

        const sameProfileItems = groupedByProfile.get(node.getProfile().name);
        if (sameProfileItems?.length) {
            await DatasetActions.copyProcessor(sameProfileItems, "ps", async (content, dsname: string, replace: Definitions.ShouldReplace) => {
                const lbl = content.dataSetName;
                if (mvsApi?.copyDataSet == null) {
                    await Gui.errorMessage(vscode.l10n.t("Copying data sets is not supported."));
                } else {
                    await Gui.withProgress(
                        {
                            location: vscode.ProgressLocation.Notification,
                            title: DatasetActions.localizedStrings.copyingDatasets,
                            cancellable: true,
                        },
                        async () => {
                            try {
                                const shouldReplace = ["replace", "notFound"].includes(replace);
                                return await mvsApi.copyDataSet(lbl, dsname, null, shouldReplace);
                            } catch (error) {
                                Gui.errorMessage(error.message);
                                return;
                            }
                        }
                    );
                }
            });
            groupedByProfile.delete(node.getProfile().name);
        }

        const crossProfileGroups: Array<{ profile: imperative.IProfileLoaded; items: ClipboardItem[] }> = [];
        for (const [profileName, items] of groupedByProfile) {
            const profile = DatasetActions.getProfileByName(profileName);
            if (profile) {
                crossProfileGroups.push({ profile, items });
            }
        }

        if (crossProfileGroups.length === 0) {
            return;
        }

        await Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: DatasetActions.localizedStrings.copyingDatasets,
                cancellable: true,
            },
            async (_progress, token) => {
                for (const group of crossProfileGroups) {
                    for (const content of group.items) {
                        const lbl = content.dataSetName;
                        const inputBoxOptions: vscode.InputBoxOptions = {
                            prompt: vscode.l10n.t("Enter a name for the new data set"),
                            value: lbl,
                            placeHolder: vscode.l10n.t("Name of Data Set"),
                        };
                        const dsname = await Gui.showInputBox(inputBoxOptions);
                        if (!dsname) {
                            return;
                        }
                        if (await DatasetActions.isReadOnlyDestination(node.getProfile(), dsname)) {
                            continue;
                        }
                        const replace = await DatasetActions.determineReplacement(node.getProfile(), dsname, "ps");
                        if (replace === "cancel") {
                            continue;
                        }

                        if (token.isCancellationRequested) {
                            Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                            return;
                        }
                        try {
                            if (mvsApi?.copyDataSetCrossLpar != null) {
                                const options: zosfiles.ICrossLparCopyDatasetOptions = {
                                    "from-dataset": { dsn: content.dataSetName, member: undefined },
                                    responseTimeout: node.getProfile()?.profile?.responseTimeout,
                                    replace: replace === "replace",
                                };
                                await mvsApi.copyDataSetCrossLpar(dsname, undefined, options, group.profile);
                            } else {
                                await DatasetActions.copySequentialDatasetViaFsFallback({
                                    destinationProfile: node.getProfile(),
                                    destinationDataSet: dsname,
                                    replace,
                                    sourceDataSet: content.dataSetName,
                                    sourceProfile: group.profile,
                                });
                            }
                        } catch (err) {
                            ZoweLogger.error(err);
                            void handleError(err, (error) => {
                                Gui.errorMessage(error.message);
                            });
                        }
                    }
                }
            }
        );
    }

    /**
     * copies given dataset members
     *
     * @export
     * @param {ZoweDatasetNode} node - The node to which content is pasted
     * @param clipboardContent - Copied clipboard content
     */

    public static async copyDatasetMembers(clipboardContent, node: ZoweDatasetNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.copyDatasetMembers called.");
        const mvsApi = ZoweExplorerApiRegister.getMvsApi(node.getProfile());
        const memberClipboard = clipboardContent as ClipboardItem[];
        const groupedByProfile = DatasetActions.groupClipboardItemsByProfile(memberClipboard);
        await Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: DatasetActions.localizedStrings.copyingMembers,
                cancellable: true,
            },
            async (_progress, token) => {
                for (const [profileName, items] of groupedByProfile) {
                    const sourceProfile = DatasetActions.getProfileByName(profileName);
                    if (!sourceProfile) {
                        continue;
                    }
                    for (const content of items) {
                        if (!content.memberName) {
                            continue;
                        }
                        const inputBoxOptions: vscode.InputBoxOptions = {
                            value: content.memberName,
                            placeHolder: vscode.l10n.t("Name of data set member"),
                            validateInput: (text) => {
                                return DatasetUtils.validateMemberName(text) === true ? null : vscode.l10n.t("Enter valid member name");
                            },
                        };
                        const memberName = await Gui.showInputBox(inputBoxOptions);
                        if (!memberName) {
                            return;
                        }
                        if (await DatasetActions.isReadOnlyDestination(node.getProfile(), node.getLabel() as string, memberName)) {
                            continue;
                        }
                        const replace = await DatasetActions.determineReplacement(
                            node.getProfile(),
                            `${node.getLabel() as string}(${memberName})`,
                            "mem"
                        );
                        if (replace === "cancel") {
                            continue;
                        }
                        try {
                            if (token.isCancellationRequested) {
                                Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                                return;
                            }
                            if (node.getProfile().name === profileName) {
                                await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).copyDataSetMember(
                                    { dsn: content.dataSetName, member: content.memberName },
                                    { dsn: node.getLabel().toString(), member: memberName },
                                    { replace: replace === "replace" }
                                );
                            } else if (mvsApi?.copyDataSetCrossLpar != null) {
                                const options: zosfiles.ICrossLparCopyDatasetOptions = {
                                    "from-dataset": { dsn: content.dataSetName, member: content.memberName },
                                    responseTimeout: node.getProfile()?.profile?.responseTimeout,
                                    replace: replace === "replace",
                                };
                                await mvsApi.copyDataSetCrossLpar(node.getLabel() as string, memberName, options, sourceProfile);
                            } else {
                                const sourceUri = vscode.Uri.from({
                                    scheme: ZoweScheme.DS,
                                    path: path.posix.join("/", sourceProfile.name, content.dataSetName, content.memberName),
                                });

                                const destUri = vscode.Uri.from({
                                    scheme: ZoweScheme.DS,
                                    path: path.posix.join("/", node.getProfile().name, node.getLabel().toString(), memberName),
                                });

                                const contents = await DatasetFSProvider.instance.readFile(sourceUri);

                                if (replace === "notFound") {
                                    await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).createDataSetMember(
                                        `${node.getLabel().toString()}(${memberName})`,
                                        {
                                            responseTimeout: node.getProfile()?.profile?.responseTimeout,
                                        }
                                    );
                                }

                                await DatasetFSProvider.instance.writeFile(destUri.with({ query: "forceUpload=true" }), contents, {
                                    create: true,
                                    overwrite: true,
                                });
                            }
                        } catch (err) {
                            void handleError(err, (error) => {
                                Gui.errorMessage(error.message);
                            });
                            return;
                        }
                    }
                }
            }
        );
    }

    /**
     * copies given partitioned dataset nodes
     *
     * @export
     * @param {ZoweDatasetNode} node - The node to which content is pasted
     * @param clipboardContent - Copied clipboard content
     */
    public static async copyPartitionedDatasets(clipboardContent, node: ZoweDatasetNode): Promise<void> {
        ZoweLogger.trace("dataset.actions.copyPartitionedDatasets called.");

        const clipboardItems = clipboardContent as ClipboardItem[];
        const groupedContent = clipboardItems.reduce((result, current) => {
            const { dataSetName, memberName, profileName, ...rest } = current;
            let group = result.find((item: any) => item.dataSetName === dataSetName && item.profileName === profileName);
            if (!group) {
                group = { ...rest, dataSetName, profileName, members: [] };
                result.push(group);
            }

            if (memberName && memberName !== vscode.l10n.t("No data sets found")) {
                group.members.push(memberName);
            }
            // eslint-disable-next-line @typescript-eslint/no-unsafe-return
            return result;
        }, []);
        const mvsApi = ZoweExplorerApiRegister.getMvsApi(node.getProfile());
        const sameProfileGroups = groupedContent.filter((group: any) => group.profileName === node.getProfile().name);
        if (sameProfileGroups.length > 0) {
            await DatasetActions.copyProcessor(sameProfileGroups, "po", async (content: any, dsname: string, replace: Definitions.ShouldReplace) => {
                const lbl = content.dataSetName;

                const uploadOptions: zosfiles.IUploadOptions = {
                    etag: node.getEtag(),
                    returnEtag: true,
                };

                const prof = node.getProfile();
                if (prof.profile.encoding) {
                    uploadOptions.encoding = prof.profile.encoding;
                }
                await Gui.withProgress(
                    {
                        location: vscode.ProgressLocation.Notification,
                        title: DatasetActions.localizedStrings.copyingDatasets,
                        cancellable: true,
                    },
                    () => {
                        return Promise.all(
                            content.members.map((child) =>
                                ZoweExplorerApiRegister.getMvsApi(node.getProfile()).copyDataSetMember(
                                    { dsn: lbl, member: child },
                                    { dsn: dsname, member: child },
                                    { replace: replace === "replace" }
                                )
                            )
                        );
                    }
                );
            });
        }

        const crossProfileGroups = groupedContent.filter((group: any) => group.profileName !== node.getProfile().name);
        if (crossProfileGroups.length === 0) {
            return;
        }

        await Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: DatasetActions.localizedStrings.copyingDatasets,
                cancellable: true,
            },
            async (_progress, token) => {
                for (const content of crossProfileGroups) {
                    const lbl = content.dataSetName;
                    const sourceProfile = DatasetActions.getProfileByName(content.profileName);
                    if (!sourceProfile) {
                        continue;
                    }
                    const inputBoxOptions: vscode.InputBoxOptions = {
                        prompt: vscode.l10n.t("Enter a name for the new data set"),
                        value: lbl,
                        placeHolder: vscode.l10n.t("Name of Data Set"),
                    };
                    const dsname = await Gui.showInputBox(inputBoxOptions);
                    if (!dsname) {
                        return;
                    }
                    if (await DatasetActions.isReadOnlyPdsDestination(node.getProfile(), dsname, content.members)) {
                        continue;
                    }
                    const replace = await DatasetActions.determineReplacement(node.getProfile(), dsname, "po");
                    if (replace === "cancel") {
                        continue;
                    }
                    if (token.isCancellationRequested) {
                        Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                        return;
                    }

                    if (mvsApi?.copyDataSetCrossLpar != null) {
                        const options: zosfiles.ICrossLparCopyDatasetOptions = {
                            "from-dataset": { dsn: lbl },
                            responseTimeout: node.getProfile()?.profile?.responseTimeout,
                            replace: replace === "replace",
                        };
                        try {
                            await mvsApi.copyDataSetCrossLpar(dsname, undefined, options, sourceProfile);
                        } catch (err) {
                            ZoweLogger.error(err);
                            void handleError(err, (error) => {
                                Gui.errorMessage(error.message);
                            });
                            return;
                        }
                    } else {
                        const destPdsUri = vscode.Uri.from({
                            scheme: ZoweScheme.DS,
                            path: path.posix.join("/", node.getProfile().name, dsname),
                        });
                        const destExistsLocally = DatasetFSProvider.instance.exists(destPdsUri);
                        if (replace === "notFound") {
                            try {
                                await DatasetActions.createDataSetFromSourceAttributes(sourceProfile, node.getProfile(), lbl, dsname);
                            } catch (err) {
                                void handleError(err, (error) => {
                                    Gui.errorMessage(
                                        vscode.l10n.t({
                                            message: "Failed to create {0}: {1}",
                                            args: [dsname, error.message],
                                            comment: ["Data set name", "Error message"],
                                        })
                                    );
                                });
                                return;
                            }
                        }
                        if (!destExistsLocally) {
                            DatasetFSProvider.instance.createDirectory(destPdsUri);
                        }

                        for (const child of content.members) {
                            if (token.isCancellationRequested) {
                                Gui.showMessage(DatasetActions.localizedStrings.opCancelled);
                                return;
                            }

                            try {
                                const sourceMemberUri = vscode.Uri.from({
                                    scheme: ZoweScheme.DS,
                                    path: path.posix.join("/", sourceProfile.name, lbl, child),
                                });

                                const destMemberUri = vscode.Uri.from({
                                    scheme: ZoweScheme.DS,
                                    path: path.posix.join("/", node.getProfile().name, dsname, child),
                                });

                                const contents = await DatasetFSProvider.instance.readFile(sourceMemberUri);

                                try {
                                    const entry = await DatasetFSProvider.instance.fetchDatasetAtUri(destMemberUri);
                                    if (entry == null) {
                                        await ZoweExplorerApiRegister.getMvsApi(node.getProfile()).createDataSetMember(`${dsname}(${child})`, {
                                            responseTimeout: node.getProfile()?.profile?.responseTimeout,
                                        });
                                    }
                                } catch (err) {
                                    ZoweLogger.error(err);
                                    Gui.errorMessage(
                                        vscode.l10n.t({
                                            message: "Failed to copy member {0}: {1}",
                                            args: [child, err.message],
                                            comment: ["Member name", "Error message"],
                                        })
                                    );
                                    // TODO: This should break in the event of an auth error.
                                    // Send notification w/ retry option and show auth prompt? Or show auth prompt and retry if successful/fail otherwise?
                                }

                                await DatasetFSProvider.instance.writeFile(destMemberUri.with({ query: "forceUpload=true" }), contents, {
                                    create: true,
                                    overwrite: true,
                                });
                            } catch (err) {
                                ZoweLogger.error(err);
                                void handleError(err, (error) => {
                                    Gui.errorMessage(
                                        vscode.l10n.t({
                                            message: "Failed to copy member {0}: {1}",
                                            args: [child, error.message],
                                            comment: ["Member name", "Error message"],
                                        })
                                    );
                                });
                            }
                        }
                    }
                }
            }
        );
    }

    /**
     * Helper function to determine whether or not we should replace some z/os content
     *
     * @param nodeProfile The node for which we are going to determine replacement
     * @param name The fully quallified name of the dataset (member included)
     * @param type The type of z/os dataset (or member) that we should determine whether or not to replace
     * @returns string that explain whether or not to replace the z/os content
     */
    public static async determineReplacement(
        nodeProfile: imperative.IProfileLoaded,
        name: string,
        type: Definitions.ReplaceDSType,
        uri?: vscode.Uri
    ): Promise<Definitions.ShouldReplace> {
        ZoweLogger.trace("dataset.actions.determineReplacement called.");
        const mvsApi = ZoweExplorerApiRegister.getMvsApi(nodeProfile);
        const options = { responseTimeout: nodeProfile.profile?.responseTimeout };
        const stringReplace = vscode.l10n.t("Replace");
        const stringCancel = vscode.l10n.t("Cancel");
        let q: string = null;
        let replace = false;
        if (type === "mem") {
            const dsname = name.split("(")[0];
            const member = name.split("(")[1].slice(0, -1);
            const res = await mvsApi.allMembers(dsname, options);
            if (res?.success && res.apiResponse?.items.some((m) => m.member == member.toUpperCase())) {
                if (uri) {
                    if (!DatasetFSProvider.instance.exists(uri)) {
                        DatasetFSProvider.instance.createEntry(uri, DsType.PdsMember);
                        DatasetFSProvider.instance.fireSoon({ type: vscode.FileChangeType.Created, uri: uri.with({ query: "" }) });
                    }
                }
                q = vscode.l10n.t("The data set member already exists.\nDo you want to replace it?");
                replace = stringReplace === (await Gui.showMessage(q, { items: [stringReplace, stringCancel] }));
                if (replace && uri && !DatasetFSProvider.instance.exists(uri)) {
                    DatasetFSProvider.instance.createEntry(uri, DsType.PdsMember);
                    DatasetFSProvider.instance.fireSoon({ type: vscode.FileChangeType.Created, uri: uri.with({ query: "" }) });
                }
            }
        } else {
            const res = await mvsApi.dataSet(name, options);
            // Filter results to ensure exact match (e.g., A.B should not match A.B.C)
            const exactMatch = res?.success && res.apiResponse?.items.some((item) => item.dsname?.toUpperCase() === name.toUpperCase());
            if (exactMatch) {
                if (uri) {
                    if (!DatasetFSProvider.instance.exists(uri)) {
                        DatasetFSProvider.instance.createEntry(uri, type === "po" ? DsType.Pds : DsType.Ps);
                        DatasetFSProvider.instance.fireSoon({ type: vscode.FileChangeType.Created, uri: uri.with({ query: "" }) });
                    }
                }
                if (type === "ps") {
                    q = vscode.l10n.t("The physical sequential (PS) data set already exists.\nDo you want to replace it?");
                } else if (type === "po") {
                    q = vscode.l10n.t(
                        "The partitioned (PO) data set already exists.\nDo you want to merge them while replacing any existing members?"
                    );
                }
                replace = stringReplace === (await Gui.showMessage(q, { items: [stringReplace, stringCancel] }));
                if (replace && uri && !DatasetFSProvider.instance.exists(uri)) {
                    DatasetFSProvider.instance.createEntry(uri, type === "po" ? DsType.Pds : DsType.Ps);
                    DatasetFSProvider.instance.fireSoon({ type: vscode.FileChangeType.Created, uri: uri.with({ query: "" }) });
                }
            }
        }
        // Sonar cloud code-smell :'(
        const returnValueIfNotReplacing = q === null ? "notFound" : "cancel";
        return replace ? "replace" : returnValueIfNotReplacing;
    }

    /**
     * Helper funciton to process the copy operation on all selected nodes
     *
     * @param nodes List of selected nodes to process
     * @param type Type of replacement that should occur
     * @param action Function that will perform the actual replacement/copy operation
     * @returns void - Please don't expect a return value from this method
     */
    public static async copyProcessor(
        nodes: any[],
        type: Definitions.ReplaceDSType,
        action: (_node: any, _dsname: string, _shouldReplace: Definitions.ShouldReplace) => Promise<void>
    ): Promise<void> {
        ZoweLogger.trace("dataset.actions._copyProcessor called.");
        for (const node of nodes) {
            try {
                const lbl = node.dataSetName;
                const inputBoxOptions: vscode.InputBoxOptions = {
                    prompt: vscode.l10n.t("Enter a name for the new data set"),
                    value: lbl,
                    placeHolder: vscode.l10n.t("Name of Data Set"),
                    validateInput: (text) => {
                        return DatasetUtils.validateDataSetName(text) && (lbl !== text) === true
                            ? null
                            : vscode.l10n.t("Enter a valid data set name.");
                    },
                };
                const dsname = await Gui.showInputBox(inputBoxOptions);
                if (!dsname) {
                    return;
                }
                const profileName = node.profileName ?? nodes[0]?.profileName;
                const profile = DatasetActions.getProfileByName(profileName);
                if (profile == null) {
                    continue;
                }
                if (await DatasetActions.isReadOnlyPdsDestination(profile, dsname, type === "po" ? node.members : undefined)) {
                    continue;
                }
                const replace = await DatasetActions.determineReplacement(profile, dsname, type);
                let res: zosfiles.IZosFilesResponse;
                if (replace === "notFound") {
                    res = await ZoweExplorerApiRegister.getMvsApi(profile).allocateLikeDataSet(dsname, lbl);
                }
                if (res?.success || replace !== "cancel") {
                    await action(node, dsname, replace);
                }
            } catch (error) {
                if (error instanceof Error) {
                    await AuthUtils.errorHandling(error, {
                        apiType: ZoweExplorerApiType.Mvs,
                        dsName: node.dataSetName,
                        scenario: vscode.l10n.t("Unable to copy data set."),
                    });
                }
            }
        }
    }

    public static async copyName(node: IZoweDatasetTreeNode): Promise<void> {
        if (SharedContext.isDsMember(node) && node.getParent()) {
            await vscode.env.clipboard.writeText(`${node.getParent().label as string}(${node.label as string})`);
        } else if (SharedContext.isDs(node) || SharedContext.isPds(node) || SharedContext.isMigrated(node) || SharedContext.isVsam(node)) {
            await vscode.env.clipboard.writeText(node.label as string);
        }
    }

    private static readonly missingProfileWarnings: Set<string> = new Set();

    private static groupClipboardItemsByProfile(items: ClipboardItem[]): Map<string, ClipboardItem[]> {
        const grouped = new Map<string, ClipboardItem[]>();
        for (const item of items) {
            const profileName = item.profileName ?? "";
            if (!grouped.has(profileName)) {
                grouped.set(profileName, []);
            }
            grouped.get(profileName).push(item);
        }
        return grouped;
    }

    private static getProfileByName(profileName: string): imperative.IProfileLoaded | undefined {
        if (!profileName) {
            return undefined;
        }
        const profile = Profiles.getInstance().allProfiles.find((prof) => prof.name === profileName);
        if (!profile && !DatasetActions.missingProfileWarnings.has(profileName)) {
            DatasetActions.missingProfileWarnings.add(profileName);
            Gui.errorMessage(vscode.l10n.t("Profile {0} is no longer available. Skipping item.", profileName));
        }
        return profile;
    }

    private static buildDatasetUri(profileName: string, dataSetName: string): vscode.Uri {
        const extension = DatasetUtils.getExtension(dataSetName);
        const basePath = path.posix.join("/", profileName, dataSetName);
        return vscode.Uri.from({
            scheme: ZoweScheme.DS,
            path: extension ? `${basePath}${extension}` : basePath,
        });
    }

    private static normalizePrimaryForCylinders(attributes: Record<string, unknown>): void {
        const alcunit = attributes.alcunit as string;
        if (!alcunit || typeof alcunit !== "string" || alcunit.toUpperCase() !== "CYL") {
            return;
        }
        const TRACKS_PER_CYLINDER = 15;
        const primary = Number(attributes.primary);
        if (!isNaN(primary) && primary > 0) {
            attributes.primary = Math.ceil(primary / TRACKS_PER_CYLINDER);
        }
    }

    private static async createDataSetFromSourceAttributes(
        sourceProfile: imperative.IProfileLoaded,
        destinationProfile: imperative.IProfileLoaded,
        sourceDataSet: string,
        destinationDataSet: string
    ): Promise<void> {
        const sourceAttributesResponse = await ZoweExplorerApiRegister.getMvsApi(sourceProfile).dataSet(sourceDataSet, {
            attributes: true,
            responseTimeout: sourceProfile?.profile?.responseTimeout,
        });
        const sourceItem = sourceAttributesResponse.apiResponse?.items?.[0];
        if (!sourceItem) {
            throw new Error(vscode.l10n.t("Unable to retrieve attributes for {0}", sourceDataSet));
        }
        const { dsname: _omit, ...rest } = sourceItem;
        const transformedAttrs = (zosfiles.Copy as any).generateDatasetOptions({}, rest);
        DatasetActions.normalizePrimaryForCylinders(transformedAttrs);
        if (transformedAttrs.dsorg === "PO-E") {
            transformedAttrs.dsorg = "PO";
            transformedAttrs.dsntype = "LIBRARY";
        }
        await ZoweExplorerApiRegister.getMvsApi(destinationProfile).createDataSet(
            zosfiles.CreateDataSetTypeEnum.DATA_SET_BLANK,
            destinationDataSet,
            transformedAttrs
        );
    }

    private static async copySequentialDatasetViaFsFallback(params: {
        sourceProfile: imperative.IProfileLoaded;
        destinationProfile: imperative.IProfileLoaded;
        sourceDataSet: string;
        destinationDataSet: string;
        replace: Definitions.ShouldReplace;
    }): Promise<void> {
        const sourceUri = DatasetActions.buildDatasetUri(params.sourceProfile.name, params.sourceDataSet);
        const destUri = DatasetActions.buildDatasetUri(params.destinationProfile.name, params.destinationDataSet);
        if (params.replace === "notFound") {
            await DatasetActions.createDataSetFromSourceAttributes(
                params.sourceProfile,
                params.destinationProfile,
                params.sourceDataSet,
                params.destinationDataSet
            );
        }
        const contents = await DatasetFSProvider.instance.readFile(sourceUri);
        await DatasetFSProvider.instance.writeFile(destUri.with({ query: "forceUpload=true" }), contents, { create: true, overwrite: true });
    }
    /**
     * Polls a submitted job until it completes and sends notification with link to view job in tree
     *
     * @param sessProfile - The profile used to submit the job
     * @param sessProfileName - The name of the session/profile
     * @param jobId - The job ID to poll
     * @param jobName - The job name
     */
    public static pollSubmittedJob(sessProfile: imperative.IProfileLoaded, sessProfileName: string, jobId: string, jobName: string): void {
        ZoweLogger.trace("dataset.actions.pollSubmittedJob called.");

        const pollInterval = SettingsConfig.getDirectValue<number>("zowe.jobs.pollInterval");
        const pollKey = `submitted-job-${sessProfileName}-${jobId}`;
        const displayName = `${jobName}(${jobId})`;

        ZoweLogger.info(
            vscode.l10n.t({
                message: "Starting to poll job {0} for completion.",
                args: [displayName],
                comment: ["Job display name"],
            })
        );

        Poller.addRequest(pollKey, {
            msInterval: pollInterval,
            request: async () => {
                const statusMsg = Gui.setStatusBarMessage(
                    `$(sync~spin) ${vscode.l10n.t({
                        message: "Polling job: {0}...",
                        args: [displayName],
                        comment: ["Job display name"],
                    })}`,
                    Constants.STATUS_BAR_TIMEOUT_MS
                );

                try {
                    const job = await ZoweExplorerApiRegister.getJesApi(sessProfile).getJob(jobId);
                    const status = job?.status?.toUpperCase();

                    if (status === "ACTIVE" || status === "INPUT") {
                        return;
                    }

                    Poller.pollRequests[pollKey].dispose = true;

                    const args = [sessProfileName, jobId];
                    const retcode = job?.retcode || vscode.l10n.t("unknown retcode");
                    const openJobButton = vscode.l10n.t("Open Job");
                    const message = vscode.l10n.t({
                        message: "Job {0} completed - {1}",
                        args: [displayName, retcode],
                        comment: ["Job name and ID", "Job status"],
                    });

                    Gui.showMessage(message, { items: [openJobButton] }).then((selection) => {
                        if (selection === openJobButton) {
                            vscode.commands.executeCommand("zowe.jobs.setJobSpool", ...args);
                        }
                    });
                } catch (error) {
                    // If cant get job status, stop polling
                    Poller.pollRequests[pollKey].dispose = true;
                    ZoweLogger.error(
                        vscode.l10n.t({
                            message: "Error polling job {0}: {1}",
                            args: [displayName, error instanceof Error ? error.message : String(error)],
                            comment: ["Job display name", "Error message"],
                        })
                    );
                } finally {
                    statusMsg.dispose();
                }
            },
        });
    }

    /**
     * Prompts user for profile name and dataset pattern, then filters the tree by that pattern
     */
    public static async filterDatasetTreePrompt(datasetProvider: Types.IZoweDatasetTreeType): Promise<void> {
        ZoweLogger.trace("dataset.actions.filterDatasetTreePrompt called.");
        const profileNames = ProfileManagement.getRegisteredProfileNameList(Definitions.Trees.MVS);

        if (profileNames.length === 0) {
            await Gui.errorMessage(vscode.l10n.t("No data set profiles found. Please add a profile first."));
            return;
        }

        const quickPick = vscode.window.createQuickPick();
        quickPick.placeholder = vscode.l10n.t("Select a profile");
        quickPick.ignoreFocusOut = true;
        quickPick.items = profileNames.map((name) => ({ label: name }));

        let selectedProfile: string | undefined;

        const profilePromise = new Promise<string | undefined>((resolve) => {
            quickPick.onDidAccept(() => {
                const selection = quickPick.activeItems[0];
                if (selection) {
                    selectedProfile = selection.label;
                } else if (quickPick.value) {
                    selectedProfile = quickPick.value;
                }
                quickPick.hide();
                resolve(selectedProfile);
            });

            quickPick.onDidHide(() => {
                resolve(undefined);
            });

            quickPick.show();
        });

        selectedProfile = (await profilePromise)?.trim();
        quickPick.dispose();

        if (!selectedProfile || selectedProfile.length === 0) {
            return;
        }

        const datasetPattern = await Gui.showInputBox({
            prompt: vscode.l10n.t("Enter the data set pattern to filter on"),
            placeHolder: vscode.l10n.t("HLQ.**.DATASET or HLQ.DATASET.NAME"),
            value: "",
            ignoreFocusOut: true,
            validateInput: (input) => DatasetActions.validateDatasetPattern(input),
        });

        if (!datasetPattern) {
            return;
        }
        try {
            await DatasetActions.filterDatasetTree(datasetProvider, selectedProfile, datasetPattern.trim());
        } catch (e) {
            if (e instanceof Error) {
                await Gui.errorMessage(
                    vscode.l10n.t({
                        message: "Failed to filter dataset tree: {0}",
                        args: [e.message],
                        comment: ["Error message"],
                    })
                );
            }
        }
    }

    private static validateDatasetPattern(input: string): string | vscode.InputBoxValidationMessage | undefined {
        const trimmedInput = input?.trim();

        if (!trimmedInput || trimmedInput.length === 0) {
            return vscode.l10n.t("Data set pattern cannot be empty");
        }

        // Allow member notation like HLQ.DATASET(MEMBER) or HLQ.DATASET(A*,B*) or standard patterns
        // Commas inside parentheses separate member filters; commas outside separate dataset patterns
        const validPattern = /^[A-Za-z0-9$#@*%][A-Za-z0-9$#@*%.\-(),\s]*$/;
        if (!validPattern.test(trimmedInput)) {
            return vscode.l10n.t("Invalid data set pattern. Use alphanumeric characters, $, #, @, *, %, ., -, and () for members");
        }

        return undefined;
    }

    /**
     * Filter the dataset tree by the specified pattern
     * @param datasetProvider is a dataset tree
     * @param sessionName is a profile name to use in the dataset tree
     * @param datasetPattern is a dataset pattern to filter by
     */
    public static async filterDatasetTree(datasetProvider: Types.IZoweDatasetTreeType, sessionName: string, datasetPattern: string): Promise<void> {
        ZoweLogger.trace("dataset.actions.filterDatasetTree called.");
        let sessionNode: IZoweDatasetTreeNode | undefined = datasetProvider.mSessionNodes.find(
            (dsNode) => dsNode.label.toString() === sessionName.trim()
        ) as IZoweDatasetTreeNode;

        if (!sessionNode) {
            try {
                await datasetProvider.addSession({ sessionName: sessionName.trim() });
            } catch (error) {
                await AuthUtils.errorHandling(error, { apiType: ZoweExplorerApiType.Mvs, profile: sessionName });
                return;
            }
            sessionNode = datasetProvider.mSessionNodes.find((dsNode) => dsNode.label.toString() === sessionName.trim()) as IZoweDatasetTreeNode;
        }

        if (!sessionNode) {
            await Gui.errorMessage(vscode.l10n.t("Failed to find or create session node"));
            return;
        }

        const upperPattern = datasetPattern.toUpperCase();
        let targetPattern = upperPattern;
        let targetMember: string | null = null;

        const memberMatch = upperPattern.match(/^(.+)\(([^)]+)\)$/);
        if (memberMatch) {
            targetPattern = memberMatch[1];
            targetMember = memberMatch[2];
            ZoweLogger.trace(`Detected member notation: PDS=${targetPattern}, Member=${targetMember}`);
        }

        try {
            sessionNode.pattern = targetPattern;
            const toolTipList: string[] = (sessionNode.tooltip as string).split("\n");
            const patternIndex = toolTipList.findIndex((key) => key.startsWith(vscode.l10n.t("Pattern: ")));
            if (patternIndex === -1) {
                toolTipList.push(`${vscode.l10n.t("Pattern: ")}${targetPattern}`);
            } else {
                toolTipList[patternIndex] = `${vscode.l10n.t("Pattern: ")}${targetPattern}`;
            }
            sessionNode.tooltip = toolTipList.join("\n");

            if (!SharedContext.isFilterFolder(sessionNode)) {
                sessionNode.contextValue += `_${Constants.FILTER_SEARCH}`;
            }
            sessionNode.dirty = true;

            if (sessionNode.collapsibleState !== vscode.TreeItemCollapsibleState.Expanded) {
                await TreeViewUtils.expandNode(sessionNode, datasetProvider);
            } else {
                datasetProvider.nodeDataChanged(sessionNode);
            }

            await datasetProvider.getTreeView().reveal(sessionNode, { select: true, focus: true, expand: true });

            if (targetMember && sessionNode.children && sessionNode.children.length > 0) {
                const pdsNode = sessionNode.children.find((child) => child.label.toString().toUpperCase() === targetPattern);

                if (pdsNode && SharedContext.isPds(pdsNode)) {
                    await TreeViewUtils.expandNode(pdsNode, datasetProvider);

                    if (pdsNode.children) {
                        const memberNode = pdsNode.children.find((child) => child.label.toString().toUpperCase() === targetMember);

                        if (memberNode) {
                            try {
                                await datasetProvider.getTreeView().reveal(memberNode, { select: true, focus: true });
                            } catch (err) {
                                ZoweLogger.trace(`Could not reveal member node: ${err}`);
                                await Gui.warningMessage(
                                    vscode.l10n.t({
                                        message: "Found PDS '{0}' but could not reveal member '{1}'",
                                        args: [targetPattern, targetMember],
                                        comment: ["PDS name", "Member name"],
                                    })
                                );
                            }
                        } else {
                            await Gui.warningMessage(
                                vscode.l10n.t({
                                    message: "Member '{0}' not found in PDS '{1}'",
                                    args: [targetMember, targetPattern],
                                    comment: ["Member name", "PDS name"],
                                })
                            );
                        }
                    }
                } else if (!pdsNode) {
                    await Gui.warningMessage(
                        vscode.l10n.t({
                            message: "PDS '{0}' not found",
                            args: [targetPattern],
                            comment: ["PDS name"],
                        })
                    );
                }
            }
        } catch (error) {
            await AuthUtils.errorHandling(error, { apiType: ZoweExplorerApiType.Mvs, profile: sessionName });
            return;
        }
    }
}
