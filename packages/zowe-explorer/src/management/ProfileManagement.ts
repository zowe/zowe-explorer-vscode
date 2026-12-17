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
import { AuthHandler, Gui, IZoweTreeNode, imperative } from "@zowe/zowe-explorer-api";
import { Constants } from "../configuration/Constants";
import { Profiles } from "../configuration/Profiles";
import { ZoweLogger } from "../tools/ZoweLogger";
import { ProfilesUtils } from "../utils/ProfilesUtils";
import { ZoweExplorerApiRegister } from "../extending/ZoweExplorerApiRegister";
import { Definitions } from "../configuration/Definitions";
import { SharedTreeProviders } from "../trees/shared/SharedTreeProviders";

export class ProfileManagement {
    public static getRegisteredProfileNameList(registeredTree: Definitions.Trees): string[] {
        let profileNamesList: string[] = [];
        try {
            profileNamesList = Profiles.getInstance()
                .allProfiles.map((profile) => profile.name)
                .filter((profileName) => {
                    const profile = Profiles.getInstance().loadNamedProfile(profileName);
                    if (profile) {
                        return this.isProfileRegisteredWithTree(registeredTree, profile);
                    }
                    return false;
                });
            return profileNamesList;
        } catch (err) {
            ZoweLogger.warn(err);
            return profileNamesList;
        }
    }
    public static async manageProfile(node: IZoweTreeNode): Promise<void> {
        const profile = node.getProfile();
        const sessTypeFromProf = AuthHandler.sessTypeFromSession(AuthHandler.getSessFromProfile(profile));
        let selected: vscode.QuickPickItem;
        if (sessTypeFromProf === imperative.SessConstants.AUTH_TYPE_BASIC) {
            ZoweLogger.debug(`Profile ${profile.name} is using basic authentication.`);
            selected = await this.setupProfileManagementQp(imperative.SessConstants.AUTH_TYPE_BASIC, node);
        } else if (sessTypeFromProf === imperative.SessConstants.AUTH_TYPE_TOKEN || sessTypeFromProf === imperative.SessConstants.AUTH_TYPE_BEARER) {
            ZoweLogger.debug(`Profile ${profile.name} is using token authentication.`);
            selected = await this.setupProfileManagementQp(imperative.SessConstants.AUTH_TYPE_TOKEN, node);
        } else {
            ZoweLogger.debug(`Profile ${profile.name} authentication method is unknown.`);
            selected = await this.setupProfileManagementQp(null, node);
        }
        await this.handleAuthSelection(selected, node, profile);
    }
    public static AuthQpLabels = {
        add: "add-credentials",
        disable: "disable-validation",
        edit: "edit-profile",
        enable: "enable-validation",
        hide: "hide-profile",
        resetValidation: "reset-validation",
        switch: "switch-auth",
        login: "obtain-token",
        logout: "invalidate-token",
        update: "update-credentials",
    };
    public static readonly basicAuthAddQpItems: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.add]: {
            label: `$(plus) ${vscode.l10n.t("Add Credentials")}`,
            description: vscode.l10n.t("Add username and password for basic authentication"),
        },
    };
    public static readonly basicAuthUpdateQpItems: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.update]: {
            label: `$(refresh) ${vscode.l10n.t("Update Credentials")}`,
            description: vscode.l10n.t("Update stored username and password"),
        },
    };
    public static readonly disableProfileValildationQpItem: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.disable]: {
            label: `$(workspace-untrusted) ${vscode.l10n.t("Disable Profile Validation")}`,
            description: vscode.l10n.t("Disable validation of server check for profile"),
        },
    };
    public static readonly enableProfileValildationQpItem: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.enable]: {
            label: `$(workspace-trusted) ${vscode.l10n.t("Enable Profile Validation")}`,
            description: vscode.l10n.t("Enable validation of server check for profile"),
        },
    };
    public static readonly useGlobalValidationQpItem: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.resetValidation]: {
            label: `$(globe) ${vscode.l10n.t("Use Global Profile Validation Setting")}`,
            description: vscode.l10n.t("Follow the zowe.automaticProfileValidation setting for this profile"),
        },
    };
    public static readonly editProfileQpItems: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.edit]: {
            label: `$(pencil) ${vscode.l10n.t("Edit Profile")}`,
            description: vscode.l10n.t("Update profile connection information"),
        },
    };
    public static readonly hideProfileQpItems: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.hide]: {
            label: `$(eye-closed) ${vscode.l10n.t("Hide Profile")}`,
            description: vscode.l10n.t("Hide profile name from tree view"),
        },
    };
    public static readonly switchAuthenticationQpItems: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.switch]: {
            label: `$(key) ${vscode.l10n.t("Change the Authentication Method")}`,
            description: vscode.l10n.t("Change the Authentication Method"),
        },
    };
    public static readonly tokenAuthLoginQpItem: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.login]: {
            label: `$(arrow-right) ${vscode.l10n.t("Log in to Authentication Service")}`,
            description: vscode.l10n.t("Log in to obtain a new token value"),
        },
    };
    public static readonly tokenAuthLogoutQpItem: Record<string, vscode.QuickPickItem> = {
        [ProfileManagement.AuthQpLabels.logout]: {
            label: `$(arrow-left) ${vscode.l10n.t("Log out of Authentication Service")}`,
            description: vscode.l10n.t("Log out to invalidate and remove stored token value"),
        },
    };
    private static async setupProfileManagementQp(managementType: string, node: IZoweTreeNode): Promise<vscode.QuickPickItem> {
        const profile = node.getProfile();
        const qp = Gui.createQuickPick();
        let quickPickOptions: vscode.QuickPickItem[];
        const placeholders = this.getQpPlaceholders(profile);
        switch (managementType) {
            case imperative.SessConstants.AUTH_TYPE_BASIC: {
                quickPickOptions = this.basicAuthQp(node);
                qp.placeholder = placeholders.basicAuth;
                break;
            }
            case imperative.SessConstants.AUTH_TYPE_TOKEN: {
                quickPickOptions = this.tokenAuthQp(node);
                qp.placeholder = placeholders.tokenAuth;
                break;
            }
            default: {
                quickPickOptions = this.chooseAuthQp(node);
                qp.placeholder = placeholders.chooseAuth;
                break;
            }
        }
        let selectedItem = quickPickOptions[0];
        qp.items = quickPickOptions;
        qp.activeItems = [selectedItem];
        qp.show();
        selectedItem = await Gui.resolveQuickPick(qp);
        qp.hide();
        return selectedItem;
    }
    private static async handleAuthSelection(selected: vscode.QuickPickItem, node: IZoweTreeNode, profile: imperative.IProfileLoaded): Promise<void> {
        switch (selected) {
            case this.basicAuthAddQpItems[this.AuthQpLabels.add]: {
                await ProfilesUtils.promptCredentials(node);
                break;
            }
            case this.editProfileQpItems[this.AuthQpLabels.edit]: {
                await Profiles.getInstance().editSession(profile);
                break;
            }
            case this.tokenAuthLoginQpItem[this.AuthQpLabels.login]: {
                const checkNode = await Profiles.getInstance().ssoLogin(node, profile.name);
                if (checkNode) {
                    node.collapsibleState = vscode.TreeItemCollapsibleState.None;
                    SharedTreeProviders.getProviderForNode(node).nodeDataChanged(node);
                }
                break;
            }
            case this.tokenAuthLogoutQpItem[this.AuthQpLabels.logout]: {
                await Profiles.getInstance().ssoLogout(node);
                break;
            }
            case this.basicAuthUpdateQpItems[this.AuthQpLabels.update]: {
                await ProfilesUtils.promptCredentials(node);
                break;
            }
            case this.hideProfileQpItems[this.AuthQpLabels.hide]: {
                await this.handleHideProfiles(node);
                break;
            }
            case this.switchAuthenticationQpItems[this.AuthQpLabels.switch]: {
                await Profiles.getInstance().handleSwitchAuthentication(node);
                break;
            }
            case this.enableProfileValildationQpItem[this.AuthQpLabels.enable]: {
                await this.handleEnableProfileValidation(node);
                break;
            }
            case this.disableProfileValildationQpItem[this.AuthQpLabels.disable]: {
                await this.handleDisableProfileValidation(node);
                break;
            }
            case this.useGlobalValidationQpItem[this.AuthQpLabels.resetValidation]: {
                await this.handleUseGlobalProfileValidation(node);
                break;
            }
            default: {
                Gui.infoMessage(vscode.l10n.t("Operation cancelled"));
                break;
            }
        }
    }

    private static getQpPlaceholders(profile: imperative.IProfileLoaded): { basicAuth: string; tokenAuth: string; chooseAuth: string } {
        return {
            basicAuth: vscode.l10n.t({
                message: "Profile {0} is using basic authentication. Choose a profile action.",
                args: [profile.name],
                comment: ["Profile name"],
            }),
            tokenAuth: vscode.l10n.t({
                message: "Profile {0} is using token authentication. Choose a profile action.",
                args: [profile.name],
                comment: ["Profile name"],
            }),
            chooseAuth: vscode.l10n.t({
                message: "Profile {0} doesn't specify an authentication method. Choose a profile action.",
                args: [profile.name],
                comment: ["Profile name"],
            }),
        };
    }

    private static basicAuthQp(node: IZoweTreeNode): vscode.QuickPickItem[] {
        const quickPickOptions: vscode.QuickPickItem[] = Object.values(this.basicAuthUpdateQpItems);
        quickPickOptions.push(this.switchAuthenticationQpItems[this.AuthQpLabels.switch]);
        return this.addFinalQpOptions(node, quickPickOptions);
    }
    private static tokenAuthQp(node: IZoweTreeNode): vscode.QuickPickItem[] {
        const profile = node.getProfile();
        const quickPickOptions: vscode.QuickPickItem[] = Object.values(this.tokenAuthLoginQpItem);
        if (profile.profile.tokenValue) {
            quickPickOptions.push(this.tokenAuthLogoutQpItem[this.AuthQpLabels.logout]);
        }
        quickPickOptions.push(this.switchAuthenticationQpItems[this.AuthQpLabels.switch]);
        return this.addFinalQpOptions(node, quickPickOptions);
    }
    private static chooseAuthQp(node: IZoweTreeNode): vscode.QuickPickItem[] {
        const profile = node.getProfile();
        const quickPickOptions: vscode.QuickPickItem[] = Object.values(this.basicAuthAddQpItems);
        try {
            ZoweExplorerApiRegister.getInstance().getCommonApi(profile).getTokenTypeName();
            quickPickOptions.push(this.tokenAuthLoginQpItem[this.AuthQpLabels.login]);
        } catch {
            ZoweLogger.debug(`Profile ${profile.name} doesn't support token authentication, will not provide option.`);
        }
        return this.addFinalQpOptions(node, quickPickOptions);
    }
    private static addFinalQpOptions(node: IZoweTreeNode, quickPickOptions: vscode.QuickPickItem[]): vscode.QuickPickItem[] {
        quickPickOptions.push(this.editProfileQpItems[this.AuthQpLabels.edit]);
        quickPickOptions.push(this.hideProfileQpItems[this.AuthQpLabels.hide]);
        if (node.contextValue.includes(Constants.NO_VALIDATE_SUFFIX)) {
            quickPickOptions.push(this.enableProfileValildationQpItem[this.AuthQpLabels.enable]);
        } else {
            quickPickOptions.push(this.disableProfileValildationQpItem[this.AuthQpLabels.disable]);
        }
        const profileName = node.getProfile()?.name ?? node.getLabel().toString();
        if (Profiles.getInstance().getExplicitValidationSetting(profileName) !== undefined) {
            quickPickOptions.push(this.useGlobalValidationQpItem[this.AuthQpLabels.resetValidation]);
        }
        return quickPickOptions;
    }

    private static async handleHideProfiles(node: IZoweTreeNode): Promise<void> {
        const shouldHideFromAllTrees = await Profiles.handleChangeForAllTrees(node.getLabel().toString(), false);
        if (shouldHideFromAllTrees === undefined) {
            Gui.infoMessage(vscode.l10n.t("Operation cancelled"));
            return;
        }
        return vscode.commands.executeCommand("zowe.removeSession", node, null, shouldHideFromAllTrees);
    }

    private static async handleEnableProfileValidation(node: IZoweTreeNode): Promise<void> {
        return vscode.commands.executeCommand("zowe.enableValidation", node);
    }

    private static async handleDisableProfileValidation(node: IZoweTreeNode): Promise<void> {
        return vscode.commands.executeCommand("zowe.disableValidation", node);
    }

    private static async handleUseGlobalProfileValidation(node: IZoweTreeNode): Promise<void> {
        return vscode.commands.executeCommand("zowe.resetValidation", node);
    }

    private static isProfileRegisteredWithTree(tree: Definitions.Trees, profile: imperative.IProfileLoaded): boolean {
        switch (tree) {
            case Definitions.Trees.MVS: {
                const mvsProfileTypes = ZoweExplorerApiRegister.getInstance().registeredMvsApiTypes();
                return mvsProfileTypes.includes(profile.type);
            }
            case Definitions.Trees.USS: {
                const ussProfileTypes = ZoweExplorerApiRegister.getInstance().registeredUssApiTypes();
                return ussProfileTypes.includes(profile.type);
            }
            case Definitions.Trees.JES: {
                const jesProfileTypes = ZoweExplorerApiRegister.getInstance().registeredJesApiTypes();
                return jesProfileTypes.includes(profile.type);
            }
            default: {
                return false;
            }
        }
    }
}
