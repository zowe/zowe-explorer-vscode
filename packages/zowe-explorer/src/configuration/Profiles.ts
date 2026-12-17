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
    Gui,
    imperative,
    IZoweTree,
    IZoweUSSTreeNode,
    IZoweDatasetTreeNode,
    IZoweJobTreeNode,
    IZoweTreeNode,
    PersistenceSchemaEnum,
    Validation,
    ProfilesCache,
    ZoweVsCodeExtension,
    FileManagement,
    IRegisterClient,
    Types,
    AuthHandler,
} from "@zowe/zowe-explorer-api";
import { SettingsConfig } from "./SettingsConfig";
import { Constants } from "./Constants";
import { Definitions } from "./Definitions";
import { ZoweExplorerApiRegister } from "../extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../tools/ZoweLogger";
import { LocalStorageAccess, ZoweLocalStorage } from "../tools/ZoweLocalStorage";
import { SharedTreeProviders } from "../trees/shared/SharedTreeProviders";
import { SharedContext } from "../trees/shared/SharedContext";
import { ZoweExplorerExtender } from "../extending/ZoweExplorerExtender";
import { FilterDescriptor, FilterItem } from "../management/FilterManagement";
import { AuthUtils } from "../utils/AuthUtils";
import { IconGenerator } from "../icons/IconGenerator";
import { IconUtils } from "../icons/IconUtils";

export class Profiles extends ProfilesCache {
    // Processing stops if there are no profiles detected
    public static async createInstance(log: imperative.Logger): Promise<Profiles> {
        Profiles.loader = new Profiles(log, ZoweVsCodeExtension.workspaceRoot?.uri.fsPath);
        Constants.PROFILES_CACHE = Profiles.loader;
        Profiles.loader.loadPersistedValidationSettings();
        try {
            await Profiles.loader.refresh(ZoweExplorerApiRegister.getInstance());
            await Profiles.getInstance().getProfileInfo();
        } catch (err) {
            ZoweLogger.error(err);
        }
        return Profiles.loader;
    }

    public static getInstance(): Profiles {
        ZoweLogger.trace("Profiles.getInstance called.");
        return Profiles.loader;
    }

    protected static loader: Profiles;

    public loadedProfile: imperative.IProfileLoaded;
    public validProfile: Validation.ValidationType = Validation.ValidationType.UNVERIFIED;
    /**
     * Validation settings that were explicitly chosen by the user for individual profiles.
     * Unlike `profilesValidationSetting`, this list only contains user choices (never the global
     * `zowe.automaticProfileValidation` default) and is persisted in local storage.
     */
    public explicitValidationSettings: Validation.IValidationSetting[] = [];
    private mProfileInfo: imperative.ProfileInfo;
    private profilesOpCancelled = vscode.l10n.t(`Operation cancelled`);
    private manualEditMsg = vscode.l10n.t(
        `The Team configuration file has been opened in the editor. Editing or removal of profiles will need to be done manually.`
    );
    public constructor(log: imperative.Logger, cwd?: string) {
        super(log, cwd);
    }

    /**
     * Initializes the Imperative ProfileInfo API and reads profiles from disk.
     * During extension activation the ProfileInfo object is cached, so this
     * method can be called multiple times without impacting performance. After
     * the extension has activated, the cache expires so that the latest profile
     * contents will be loaded.
     */
    public async getProfileInfo(): Promise<imperative.ProfileInfo> {
        ZoweLogger.trace("Profiles.getProfileInfo called.");
        if (this.mProfileInfo == null) {
            this.overrideWithEnv = SettingsConfig.getDirectValue(Constants.SETTINGS_OVERRIDE_WITH_ENV_VAR) ?? false;
            this.mProfileInfo = await super.getProfileInfo();
            // Cache profile info object until current thread is done executing
            setImmediate(() => (this.mProfileInfo = null));
        }
        return this.mProfileInfo;
    }

    public showProfileInactiveMsg(profileName: string): void {
        const inactiveMsg = vscode.l10n.t({
            message: "Profile {0} is inactive. Please check if your Zowe server is active or if the URL and port in your profile is correct.",
            args: [profileName],
            comment: ["Profile name"],
        });
        ZoweLogger.error(inactiveMsg);
        void Gui.errorMessage(inactiveMsg);
    }

    /**
     * Checks if the profile has a secure token.
     * Note: This is a workaround to maintain backward compatibility.
     * @param theProfile - The profile to check.
     * @returns True if the profile, a parent on the profile, or the default base profile has a secure token, false otherwise.
     */
    public async profileHasSecureToken(theProfile: imperative.IProfileLoaded): Promise<boolean> {
        const sessTypeFromProf = typeof theProfile === "object" && theProfile != null ? AuthHandler.sessTypeFromProfile(theProfile) : undefined;
        if (
            sessTypeFromProf &&
            sessTypeFromProf !== imperative.SessConstants.AUTH_TYPE_TOKEN &&
            sessTypeFromProf !== imperative.SessConstants.AUTH_TYPE_BEARER &&
            sessTypeFromProf !== imperative.SessConstants.AUTH_TYPE_NONE
        ) {
            // The authOrder property has already been processed and determined
            // that basic or cert auth should be used, so we shouldn't check
            // for a token value.
            return false;
        }

        const teamConfig = (await this.getProfileInfo()).getTeamConfig();
        const targetProfileName = typeof theProfile === "string" ? theProfile : theProfile?.name;
        if (teamConfig?.api?.secure?.securePropsForProfile && targetProfileName) {
            const profSecureProps = teamConfig.api.secure.securePropsForProfile(targetProfileName);
            if (
                profSecureProps &&
                profSecureProps.includes("user") &&
                profSecureProps.includes("password") &&
                !profSecureProps.includes("tokenValue")
            ) {
                return false;
            }
        }
        const profileSecure = (theProfile as any)?.secure || theProfile?.profile?.secure;
        if (
            Array.isArray(profileSecure) &&
            profileSecure.includes("user") &&
            profileSecure.includes("password") &&
            !profileSecure.includes("tokenValue")
        ) {
            return false;
        }

        const profName = teamConfig.api.profiles.getProfilePathFromName(theProfile.name);

        const getCumulativePaths = (pName: string): string[] => {
            const parts = pName.split(".profiles.");
            return parts.slice(1).reduce(
                (acc, part) => {
                    const previousPath = acc.length > 0 ? acc[acc.length - 1] : parts[0];
                    const currentPath = `${previousPath}.profiles.${part}`;
                    acc.push(currentPath);
                    return acc;
                },
                [parts[0]]
            );
        };

        const paths = getCumulativePaths(profName);

        // Add all intermediate paths by working backwards
        const allPaths: string[] = [];
        for (const thePath of paths) {
            const segments = thePath.split(".profiles.");
            for (let j = 1; j <= segments.length; j++) {
                const subPath = segments.slice(0, j).join(".profiles.");
                if (!allPaths.includes(subPath)) {
                    allPaths.push(subPath);
                }
            }
        }
        const defaultBase = Constants.PROFILES_CACHE.getDefaultProfile?.("base");
        const profilePath = defaultBase && teamConfig.api.profiles.getProfilePathFromName(defaultBase.name);
        if (profilePath && !allPaths.includes(profilePath)) {
            allPaths.push(profilePath);
        }
        if (!allPaths.includes(profName)) {
            allPaths.push(profName);
        }

        return allPaths.some((thePath: string) => teamConfig.api.secure.secureFields().includes(thePath + ".properties.tokenValue"));
    }

    public async checkCurrentProfile(theProfile: imperative.IProfileLoaded, node?: Types.IZoweNodeType): Promise<Validation.IValidationProfile> {
        ZoweLogger.trace("Profiles.checkCurrentProfile called.");
        let profileStatus: Validation.IValidationProfile = { name: theProfile.name, status: "unverified" };
        let usingBasicAuth: boolean = false;
        let usingCertAuth: boolean = false;
        let usingTokenAuth: boolean = false;
        const allowedLoginMethod: string = this.getAllowedLoginMethod(theProfile);

        let profileSession: imperative.Session;
        let iSessFromProf: imperative.ISession;
        const usingPrivateKey = theProfile.type === "ssh" && theProfile.profile.privateKey;
        try {
            profileSession = AuthHandler.getSessFromProfile(theProfile);
            iSessFromProf = profileSession.ISession;
        } catch (error) {
            ZoweLogger.error(error);
            return profileStatus;
        }
        if (typeof profileSession.isUsingApiml !== "function") {
            throw new imperative.ImperativeError({
                msg:
                    "The session provided to checkCurrentProfile has no isUsingApiml function. " +
                    "The extension providing the session must be updated to implement isUsingApiml() on the session object",
            });
        }
        imperative.AuthOrder.addCredsToSession(iSessFromProf, Profiles.getCommandArgs(theProfile));
        switch (iSessFromProf.type) {
            case imperative.SessConstants.AUTH_TYPE_BASIC:
                usingBasicAuth = true;
                break;
            case imperative.SessConstants.AUTH_TYPE_TOKEN:
            case imperative.SessConstants.AUTH_TYPE_BEARER:
                usingTokenAuth = true;
                break;
            case imperative.SessConstants.AUTH_TYPE_CERT_PEM:
                usingCertAuth = true;
                break;
        }
        // addCredsToSession resolves type from available credentials only, so honor the user's token/bearer intent when none are present
        if (!usingBasicAuth && !usingTokenAuth && !usingCertAuth) {
            const firstInOrder = iSessFromProf.authTypeOrder?.[0];
            if (firstInOrder === imperative.SessConstants.AUTH_TYPE_TOKEN || firstInOrder === imperative.SessConstants.AUTH_TYPE_BEARER) {
                usingTokenAuth = true;
            }
        }

        let tokenType: string;
        try {
            tokenType = ZoweExplorerApiRegister.getInstance().getCommonApi(theProfile).getTokenTypeName();
        } catch {
            // Ignore error
        }

        if (
            allowedLoginMethod === imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_BASIC ||
            allowedLoginMethod === imperative.SessConstants.ALLOWED_LOGIN_METHOD_APIML_CERT_PEM
        ) {
            usingTokenAuth = true;
            usingBasicAuth = false;
            usingCertAuth = false;
        } else if (allowedLoginMethod === imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM) {
            usingCertAuth = true;
            usingTokenAuth = false;
            usingBasicAuth = false;
        } else if (allowedLoginMethod === imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_BASIC) {
            usingTokenAuth = false;
            usingCertAuth = false;
        }

        ZoweLogger.debug(
            `checkCurrentProfile(): profile ${theProfile.name} (type ${theProfile.type}), ` +
                `session type from profile=${iSessFromProf.type}, tokenType = ${tokenType} ` +
                ` allowedLoginMethod = ${allowedLoginMethod} `
        );

        if (
            usingTokenAuth ||
            // if the service profile specifies a direct login method,
            // then we should not try to use ssoLogin even if the base or parent profile has a token
            (allowedLoginMethod !== imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM &&
                allowedLoginMethod !== imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_BASIC &&
                (await this.profileHasSecureToken(theProfile)) &&
                tokenType)
        ) {
            // The profile will need to be reactivated, so remove it from profilesForValidation
            this.profilesForValidation = this.profilesForValidation.filter(
                (profile) => !(profile.name === theProfile.name && profile.status !== "unverified")
            );

            if (!theProfile.profile.tokenValue) {
                ZoweLogger.debug(`Profile ${theProfile.name} is using token auth, prompting for missing credentials`);
                try {
                    const loggedIn = await Profiles.getInstance().ssoLogin(null, theProfile.name);
                    if (node && loggedIn) {
                        // To ensure the node is properly refreshed, set the collapsible state to none and then retrigger with the expanded state
                        node.collapsibleState = vscode.TreeItemCollapsibleState.None;
                        SharedTreeProviders.getProviderForNode(node).nodeDataChanged(node);
                    }
                    theProfile = Profiles.getInstance().loadNamedProfile(theProfile.name);

                    if (!loggedIn) {
                        ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter.fire(theProfile);
                        return { ...profileStatus, status: "inactive" };
                    }
                } catch (error) {
                    await AuthUtils.errorHandling(error, { profile: theProfile });
                    return profileStatus;
                }
            }
        } else if (!usingTokenAuth && !usingBasicAuth && !usingCertAuth && !usingPrivateKey) {
            ZoweLogger.debug(`Profile ${theProfile.name} is using basic auth, prompting for missing credentials`);
            // The profile will need to be reactivated, so remove it from profilesForValidation
            this.profilesForValidation = this.profilesForValidation.filter(
                (profile) => !(profile.name === theProfile.name && profile.status !== "unverified")
            );
            let values: string[];
            try {
                values = await Profiles.getInstance().promptCredentials(theProfile);
            } catch (error) {
                await AuthUtils.errorHandling(error, { profile: theProfile });
                return profileStatus;
            }
            if (values) {
                theProfile.profile.user = values[0];
                theProfile.profile.password = values[1];
            } else {
                this.validProfile = Validation.ValidationType.INVALID;
                ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter.fire(theProfile);
                return { ...profileStatus, status: "inactive" };
            }
        } else if (!usingTokenAuth && !usingBasicAuth && usingCertAuth) {
            if (theProfile.profile.certAccount == null && !this.isCertFileValid(theProfile.profile.certFile)) {
                const certResponse = await Profiles.getInstance().promptCertificate({
                    profile: theProfile,
                    title: vscode.l10n.t(`Update Certificate`),
                    rePrompt: true,
                    // don't show 'log in' button /text if direct cert pem because that uses no token.
                    showLoginButton: false,
                });
                if (!certResponse || !certResponse.cert || !certResponse.certKey) {
                    ZoweLogger.error(`Profile ${theProfile.name} has an invalid SSL certificate`);
                    Gui.errorMessage(
                        vscode.l10n.t({
                            message: `Profile {0} has an invalid SSL certificate.`,
                            args: [theProfile.name],
                            comment: ["Profile name"],
                        })
                    );
                    this.validProfile = Validation.ValidationType.INVALID;
                    ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter.fire(theProfile);
                    return { ...profileStatus, status: "inactive" };
                } else {
                    Profiles.getInstance().updateCachedProfile({
                        ...theProfile,
                        profile: { ...theProfile.profile, certFile: certResponse.cert, certKeyFile: certResponse.certKey },
                    });
                }
            }
        }

        if (node !== undefined) {
            await this.updateProfileHoverInfo(node);
        }

        // Profile should have enough information to allow validation
        profileStatus = await this.getProfileSetting(theProfile);

        switch (profileStatus.status) {
            case "unverified":
                this.validProfile = Validation.ValidationType.UNVERIFIED;
                break;
            case "inactive":
                this.validProfile = Validation.ValidationType.INVALID;
                break;
            case "active":
                this.validProfile = Validation.ValidationType.VALID;
                break;
        }
        return profileStatus;
    }

    public async updateProfileHoverInfo(node: Types.IZoweNodeType): Promise<void> {
        const toolTipList = (node.tooltip as string)?.split("\n") ?? [];

        const autoStoreValue = (await this.getProfileInfo()).getTeamConfig().properties.autoStore ?? true;
        const autoStoreIndex = toolTipList.findIndex((key) => key.startsWith(vscode.l10n.t("Auto Store: ")));
        if (autoStoreIndex === -1) {
            toolTipList.push(`${vscode.l10n.t("Auto Store: ")}${autoStoreValue.toString()} `);
        } else {
            toolTipList[autoStoreIndex] = `${vscode.l10n.t("Auto Store: ")}${autoStoreValue.toString()} `;
        }

        const layers = await this.uniqueExistingLayers();
        const configFileIndex = toolTipList.findIndex((key) => key.startsWith(vscode.l10n.t("Config File: ")));
        if (configFileIndex === -1) {
            toolTipList.push(`${vscode.l10n.t("Config File: ")}${layers[0].global ? vscode.l10n.t("Global") : vscode.l10n.t("Project")} `);
        } else {
            toolTipList[configFileIndex] = `${vscode.l10n.t("Config File: ")}${
                layers[0].global ? vscode.l10n.t("Global") : vscode.l10n.t("Project")
            } `;
        }

        const isSecureCredsEnabled: boolean = SettingsConfig.getDirectValue(Constants.SETTINGS_SECURE_CREDENTIALS_ENABLED);
        const secureCredentialsIndex = toolTipList.findIndex((key) => key.startsWith(vscode.l10n.t("Secure Credentials Enabled: ")));
        if (secureCredentialsIndex === -1) {
            toolTipList.push(`${vscode.l10n.t("Secure Credentials Enabled: ")}${isSecureCredsEnabled.toString()} `);
        } else {
            toolTipList[secureCredentialsIndex] = `${vscode.l10n.t("Secure Credentials Enabled: ")}${isSecureCredsEnabled.toString()} `;
        }

        node.tooltip = toolTipList.join("\n");
    }

    public async getProfileSetting(theProfile: imperative.IProfileLoaded): Promise<Validation.IValidationProfile> {
        ZoweLogger.trace("Profiles.getProfileSetting called.");
        let profileStatus: Validation.IValidationProfile;
        let found: boolean = false;
        this.profilesValidationSetting.forEach((instance) => {
            if (instance.name === theProfile.name && instance.setting === false) {
                profileStatus = {
                    status: "unverified",
                    name: instance.name,
                };
                if (this.profilesForValidation.length > 0) {
                    this.profilesForValidation.forEach((profile) => {
                        if (profile.name === theProfile.name && profile.status === "unverified") {
                            found = true;
                        }
                        if (profile.name === theProfile.name && profile.status !== "unverified") {
                            found = true;
                            const index = this.profilesForValidation.lastIndexOf(profile);
                            this.profilesForValidation.splice(index, 1, profileStatus);
                        }
                    });
                }
                if (!found) {
                    this.profilesForValidation.push(profileStatus);
                }
            }
        });
        if (profileStatus === undefined) {
            profileStatus = await this.validateProfiles(theProfile);
        }
        return profileStatus;
    }

    public disableValidation(node: Types.IZoweNodeType): Types.IZoweNodeType {
        ZoweLogger.trace("Profiles.disableValidation called.");
        const nodesToUpdate = new Set<Types.IZoweNodeType>([node, ...SharedTreeProviders.getSessionForAllTrees(node.getLabel().toString())]);
        nodesToUpdate.forEach((treeNode) => {
            this.disableValidationContext(treeNode);
            this.resetValidationDisplay(treeNode);
        });
        this.setExplicitValidationSetting(this.getProfileNameForNode(node), false);
        return node;
    }

    public disableValidationContext(node: Types.IZoweNodeType): Types.IZoweNodeType {
        ZoweLogger.trace("Profiles.disableValidationContext called.");
        const theProfile: imperative.IProfileLoaded = node.getProfile();
        if (theProfile) {
            this.validationArraySetup(theProfile, false);
        }

        node.contextValue = node.contextValue.replace(/(?<=.*)(_Active|_Inactive|_Unverified)$/, "");
        if (node.contextValue.includes(Constants.VALIDATE_SUFFIX)) {
            node.contextValue = node.contextValue.replace(Constants.VALIDATE_SUFFIX, Constants.NO_VALIDATE_SUFFIX);
        } else if (!node.contextValue.includes(Constants.NO_VALIDATE_SUFFIX)) {
            node.contextValue += Constants.NO_VALIDATE_SUFFIX;
        }
        return node;
    }

    public enableValidation(node: Types.IZoweNodeType): Types.IZoweNodeType {
        ZoweLogger.trace("Profiles.enableValidation called.");
        const nodesToUpdate = new Set<Types.IZoweNodeType>([node, ...SharedTreeProviders.getSessionForAllTrees(node.getLabel().toString())]);
        nodesToUpdate.forEach((treeNode) => {
            this.enableValidationContext(treeNode);
            this.resetValidationDisplay(treeNode);
        });
        this.setExplicitValidationSetting(this.getProfileNameForNode(node), true);
        return node;
    }

    public enableValidationContext(node: Types.IZoweNodeType): Types.IZoweNodeType {
        ZoweLogger.trace("Profiles.enableValidationContext called.");
        const theProfile: imperative.IProfileLoaded = node.getProfile();
        if (theProfile) {
            this.validationArraySetup(theProfile, true);
        }
        node.contextValue = node.contextValue.replace(/(?<=.*)(_Active|_Inactive|_Unverified)$/, "");
        if (node.contextValue.includes(Constants.NO_VALIDATE_SUFFIX)) {
            node.contextValue = node.contextValue.replace(Constants.NO_VALIDATE_SUFFIX, Constants.VALIDATE_SUFFIX);
        } else if (!node.contextValue.includes(Constants.VALIDATE_SUFFIX)) {
            node.contextValue += Constants.VALIDATE_SUFFIX;
        }

        return node;
    }

    /**
     * Returns the name of the profile that the given node refers to. Falls back to the node label
     * for nodes that do not have a profile loaded (e.g. a profile node under Favorites).
     * @param node The node that was interacted with
     * @returns The profile name associated with the node
     */
    private getProfileNameForNode(node: Types.IZoweNodeType): string {
        return node.getProfile()?.name ?? node.getLabel().toString();
    }

    /**
     * Stores a validation setting that was explicitly chosen by the user for a profile and
     * persists it so that it can be reapplied after the window or extension is reloaded.
     * @param profileName The name of the profile that the setting applies to
     * @param setting Whether profile validation is enabled for the profile
     */
    public setExplicitValidationSetting(profileName: string, setting: boolean): void {
        ZoweLogger.trace("Profiles.setExplicitValidationSetting called.");
        Profiles.upsertValidationSetting(this.explicitValidationSettings, profileName, setting);
        Profiles.upsertValidationSetting(this.profilesValidationSetting, profileName, setting);
        this.persistExplicitValidationSettings();
    }

    /**
     * Returns the validation setting that the user explicitly chose for the given profile.
     * @param profileName The name of the profile to look up
     * @returns The chosen setting, or `undefined` if the user never toggled validation for that profile
     */
    public getExplicitValidationSetting(profileName: string): boolean | undefined {
        return this.explicitValidationSettings.find((instance) => instance.name === profileName)?.setting;
    }

    /**
     * Removes the explicit per-profile validation choice so that the profile follows the
     * global `zowe.automaticProfileValidation` setting again.
     * @param profileName The name of the profile whose explicit choice should be cleared
     */
    public clearExplicitValidationSetting(profileName: string): void {
        ZoweLogger.trace("Profiles.clearExplicitValidationSetting called.");
        this.explicitValidationSettings = this.explicitValidationSettings.filter((instance) => instance.name !== profileName);
        this.profilesValidationSetting = this.profilesValidationSetting.filter((instance) => instance.name !== profileName);
        this.persistExplicitValidationSettings();
    }

    /**
     * Clears the explicit validation choice for the node's profile and reapplies the global
     * `zowe.automaticProfileValidation` setting to the clicked node and all matching tree nodes.
     * @param node The node that was interacted with
     * @returns The updated node
     */
    public resetValidationSetting(node: Types.IZoweNodeType): Types.IZoweNodeType {
        ZoweLogger.trace("Profiles.resetValidationSetting called.");
        const profileName = this.getProfileNameForNode(node);
        this.clearExplicitValidationSetting(profileName);
        const globalSetting = Boolean(SettingsConfig.getDirectValue(Constants.SETTINGS_AUTOMATIC_PROFILE_VALIDATION));
        const nodesToUpdate = new Set<Types.IZoweNodeType>([node, ...SharedTreeProviders.getSessionForAllTrees(node.getLabel().toString())]);
        nodesToUpdate.forEach((treeNode) => {
            if (globalSetting) {
                this.enableValidationContext(treeNode);
            } else {
                this.disableValidationContext(treeNode);
            }
            this.resetValidationDisplay(treeNode);
        });
        return node;
    }

    /**
     * Loads the explicit per-profile validation settings from local storage.
     * Called during extension activation, before any tree provider applies the global validation setting.
     */
    public loadPersistedValidationSettings(): void {
        ZoweLogger.trace("Profiles.loadPersistedValidationSettings called.");
        let storedSettings: Validation.IValidationSetting[] | undefined;
        try {
            storedSettings = LocalStorageAccess.getValue<Validation.IValidationSetting[]>(Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS);
        } catch (err) {
            ZoweLogger.warn(err);
        }
        this.explicitValidationSettings = Array.isArray(storedSettings)
            ? storedSettings.filter((setting) => setting && typeof setting.name === "string" && typeof setting.setting === "boolean")
            : [];
        // Seed the effective settings so that validation is skipped for those profiles from the very first check.
        this.profilesValidationSetting = this.explicitValidationSettings.map((setting) => ({ ...setting }));
    }

    private persistExplicitValidationSettings(): void {
        ZoweLocalStorage.setValue<Validation.IValidationSetting[]>(
            Definitions.LocalStorageKey.PROFILE_VALIDATION_SETTINGS,
            this.explicitValidationSettings
        ).then(undefined, (err) => ZoweLogger.warn(err));
    }

    private static upsertValidationSetting(settings: Validation.IValidationSetting[], profileName: string, setting: boolean): void {
        const existingSetting = settings.find((instance) => instance.name === profileName);
        if (existingSetting) {
            existingSetting.setting = setting;
        } else {
            settings.push({ name: profileName, setting });
        }
    }

    /**
     * Clears the cached validation status of a node after its validation setting was toggled so that
     * the node does not keep displaying an active/inactive icon for a stale validation result.
     * @param node The node whose validation display state should be reset
     */
    private resetValidationDisplay(node: Types.IZoweNodeType): void {
        const profileName = this.getProfileNameForNode(node);
        const cachedStatus = this.profilesForValidation.find((profile) => profile.name === profileName);
        if (cachedStatus) {
            cachedStatus.status = "unverified";
        }
        if (!SharedContext.isSession(node)) {
            return;
        }
        const iconId = node.collapsibleState === vscode.TreeItemCollapsibleState.Expanded ? IconUtils.IconId.sessionOpen : IconUtils.IconId.session;
        const icon = IconGenerator.getIconById(iconId);
        if (icon) {
            node.iconPath = icon.path;
        }
    }

    public validationArraySetup(theProfile: imperative.IProfileLoaded, validationSetting: boolean): Validation.IValidationSetting {
        ZoweLogger.trace("Profiles.validationArraySetup called.");
        let found: boolean = false;
        let profileSetting: Validation.IValidationSetting;
        if (this.profilesValidationSetting.length > 0) {
            this.profilesValidationSetting.forEach((instance) => {
                if (instance.name === theProfile.name && instance.setting === validationSetting) {
                    found = true;
                    profileSetting = {
                        name: instance.name,
                        setting: instance.setting,
                    };
                }
                if (instance.name === theProfile.name && instance.setting !== validationSetting) {
                    found = true;
                    profileSetting = {
                        name: instance.name,
                        setting: validationSetting,
                    };
                    const index = this.profilesValidationSetting.lastIndexOf(instance);
                    this.profilesValidationSetting.splice(index, 1, profileSetting);
                }
            });
            if (!found) {
                profileSetting = {
                    name: theProfile.name,
                    setting: validationSetting,
                };
                this.profilesValidationSetting.push(profileSetting);
            }
        } else {
            profileSetting = {
                name: theProfile.name,
                setting: validationSetting,
            };
            this.profilesValidationSetting.push(profileSetting);
        }
        return profileSetting;
    }

    /**
     * Adds a new Profile to the provided treeview by clicking the 'Plus' button and
     * selecting which profile you would like to add from the drop-down that appears.
     * The profiles that are in the tree view already will not appear in the
     * drop-down.
     *
     * @export
     * @param {USSTree} zoweFileProvider - either the USS, MVS, JES tree
     */
    public async createZoweSession(zoweFileProvider: IZoweTree<IZoweTreeNode>): Promise<void> {
        ZoweLogger.trace("Profiles.createZoweSession called.");
        let profileNamesList: string[] = [];
        const treeType = zoweFileProvider.getTreeType();
        let allProfiles: imperative.IProfileLoaded[];
        try {
            allProfiles = Profiles.getInstance().allProfiles;
            if (allProfiles) {
                // Get all profiles and filter to list of the APIs available for current tree explorer
                profileNamesList = allProfiles
                    .map((profile) => profile.name)
                    .filter((profileName) => {
                        const profile = Profiles.getInstance().loadNamedProfile(profileName);
                        const notInSessionNodes = !zoweFileProvider.mSessionNodes?.find(
                            (sessionNode) => sessionNode.getProfileName() === profileName
                        );
                        if (profile) {
                            if (zoweFileProvider.getTreeType() === PersistenceSchemaEnum.USS) {
                                const ussProfileTypes = ZoweExplorerApiRegister.getInstance().registeredUssApiTypes();
                                return ussProfileTypes.includes(profile.type) && notInSessionNodes;
                            }
                            if (zoweFileProvider.getTreeType() === PersistenceSchemaEnum.Dataset) {
                                const mvsProfileTypes = ZoweExplorerApiRegister.getInstance().registeredMvsApiTypes();
                                return mvsProfileTypes.includes(profile.type) && notInSessionNodes;
                            }
                            if (zoweFileProvider.getTreeType() === PersistenceSchemaEnum.Job) {
                                const jesProfileTypes = ZoweExplorerApiRegister.getInstance().registeredJesApiTypes();
                                return jesProfileTypes.includes(profile.type) && notInSessionNodes;
                            }
                        }

                        return false;
                    });
            }
        } catch (err) {
            ZoweLogger.warn(err);
        }
        // Set Options according to profile management in use

        const createNewConfig = "Create a New Team Configuration File";
        const editConfig = "Edit Team Configuration File";

        const configPick = new FilterDescriptor("\uFF0B " + createNewConfig);
        const configEdit = new FilterDescriptor("\u270F " + editConfig);
        const items: vscode.QuickPickItem[] = [];
        let mProfileInfo: imperative.ProfileInfo;
        try {
            mProfileInfo = await this.getProfileInfo();
        } catch (err) {
            ZoweLogger.error(err);
            ZoweExplorerExtender.showZoweConfigError(err.message);
            return;
        }
        const profAllAttrs = mProfileInfo.getAllProfiles();
        for (const pName of profileNamesList) {
            const osLocInfo = mProfileInfo.getOsLocInfo(profAllAttrs.find((p) => p.profName === pName));
            items.push(new FilterItem({ text: pName, icon: this.getProfileIcon(osLocInfo)[0] }));
        }

        const quickpick = Gui.createQuickPick();
        let addProfilePlaceholder = "";
        const createNewInstruction = vscode.l10n.t(
            "Select 'Create a New Team Configuration File' to define profiles, or 'Edit Team Configuration File' to update existing profiles"
        );
        switch (zoweFileProvider.getTreeType()) {
            case PersistenceSchemaEnum.Dataset:
                addProfilePlaceholder = vscode.l10n.t({
                    message: "{0}. Or select a profile to add to the DATA SETS tree.",
                    args: [createNewInstruction],
                    comment: ["Instruction for add profile quick pick"],
                });
                break;
            case PersistenceSchemaEnum.Job:
                addProfilePlaceholder = vscode.l10n.t({
                    message: "{0}. Or select a profile to add to the JOBS tree.",
                    args: [createNewInstruction],
                    comment: ["Instruction for add profile quick pick"],
                });
                break;
            default:
                // Use USS View as default for placeholder text
                addProfilePlaceholder = vscode.l10n.t({
                    message: "{0}. Or select a profile to add to the USS tree.",
                    args: [createNewInstruction],
                    comment: ["Instruction for add profile quick pick"],
                });
        }
        if (allProfiles.length > 0) {
            quickpick.items = [configPick, configEdit, ...items];
        } else {
            quickpick.items = [configPick, ...items];
        }
        quickpick.placeholder = addProfilePlaceholder;
        quickpick.title = vscode.l10n.t("Add Profile to Tree");
        quickpick.ignoreFocusOut = true;
        quickpick.show();
        const choice = await Gui.resolveQuickPick(quickpick);
        quickpick.hide();
        const debugMsg = vscode.l10n.t(`Profile selection has been cancelled.`);
        if (!choice) {
            ZoweLogger.debug(debugMsg);
            Gui.showMessage(debugMsg);
            return;
        }
        if (choice === configPick) {
            await this.createZoweSchema(zoweFileProvider);
            return;
        }
        if (choice === configEdit) {
            await this.editZoweConfigFile();
            return;
        }
        let chosenProfile: string = "";
        if (choice instanceof FilterDescriptor) {
            chosenProfile = "";
        } else {
            // remove any icons from the label
            chosenProfile = choice.label.replace(/\$\(.*\)\s/g, "");
        }
        if (chosenProfile === "") {
            let config: imperative.ProfileInfo;
            try {
                config = await this.getProfileInfo();
            } catch (error) {
                ZoweLogger.error(error);
                ZoweExplorerExtender.showZoweConfigError(error.message);
                return;
            }
            const profiles = config.getAllProfiles();
            const currentProfile = await this.getProfileFromConfig(profiles[0].profName);
            const filePath = currentProfile.profLoc.osLoc[0];
            await this.openConfigFile(filePath);
        } else if (chosenProfile) {
            const addToAllTrees = await Profiles.handleChangeForAllTrees(chosenProfile, true);
            if (addToAllTrees === undefined) {
                ZoweLogger.debug(debugMsg);
                Gui.showMessage(debugMsg);
                return;
            }
            ZoweLogger.info(
                vscode.l10n.t({
                    message: `The profile {0} has been added to the {1} tree.`,
                    args: [chosenProfile, treeType],
                    comment: ["chosen profile", "tree type"],
                })
            );
            await zoweFileProvider.addSession({ sessionName: chosenProfile, addToAllTrees });
        } else {
            ZoweLogger.debug(debugMsg);
        }
    }

    public async editSession(profileLoaded: imperative.IProfileLoaded): Promise<void> {
        let currentProfile: imperative.IProfAttrs;
        try {
            currentProfile = await this.getProfileFromConfig(profileLoaded.name);
        } catch (err) {
            ZoweLogger.error(err);
            ZoweExplorerExtender.showZoweConfigError(err.message);
            return;
        }
        const filePath = currentProfile.profLoc.osLoc[0];
        await this.openConfigFile(filePath);
    }

    public async getProfileType(): Promise<string> {
        ZoweLogger.trace("Profiles.getProfileType called.");
        let profileType: string;
        const profTypes = ZoweExplorerApiRegister.getInstance().registeredApiTypes();
        const typeOptions = Array.from(profTypes);
        if (typeOptions.length === 1 && typeOptions[0] === "zosmf") {
            profileType = typeOptions[0];
        } else {
            const quickPickTypeOptions: vscode.QuickPickOptions = {
                placeHolder: vscode.l10n.t(`Profile Type`),
                ignoreFocusOut: true,
                canPickMany: false,
            };
            profileType = await Gui.showQuickPick(typeOptions, quickPickTypeOptions);
        }
        return profileType;
    }

    public async createZoweSchema(_zoweFileProvider: IZoweTree<IZoweTreeNode>): Promise<void> {
        ZoweLogger.trace("Profiles.createZoweSchema called.");
        try {
            await ZoweVsCodeExtension.createTeamConfiguration();
        } catch (err) {
            ZoweLogger.error(err);
            ZoweExplorerExtender.showZoweConfigError(err.message);
        }
    }

    private async uniqueExistingLayers(): Promise<imperative.IConfigLayer[]> {
        const configLayers = await this.getConfigLayers();
        const uniquePaths = new Set();
        const existingLayers = configLayers.filter((layer) => {
            const normalized = path.normalize(layer.path);
            if (!uniquePaths.has(normalized)) {
                uniquePaths.add(normalized);
                return true;
            }
            return false;
        });
        return existingLayers;
    }

    public async editZoweConfigFile(): Promise<void> {
        ZoweLogger.trace("Profiles.editZoweConfigFile called.");
        const existingLayers = await this.uniqueExistingLayers();
        if (existingLayers.length === 1) {
            await this.openConfigFile(existingLayers[0].path);
            Gui.showMessage(this.manualEditMsg);
        }
        if (existingLayers && existingLayers.length > 1) {
            const choice = await this.getConfigLocationPrompt("edit");
            switch (choice) {
                case "project":
                    for (const file of existingLayers) {
                        if (!file.global) {
                            await this.openConfigFile(file.path);
                        }
                    }
                    Gui.showMessage(this.manualEditMsg);
                    break;
                case "global":
                    for (const file of existingLayers) {
                        if (file.global) {
                            await this.openConfigFile(file.path);
                        }
                    }
                    Gui.showMessage(this.manualEditMsg);
                    break;
                default:
                    Gui.showMessage(this.profilesOpCancelled);
                    break;
            }
        }
    }

    public async promptCredentials(profile: string | imperative.IProfileLoaded, rePrompt?: boolean): Promise<string[]> {
        ZoweLogger.trace("Profiles.promptCredentials called.");

        const isProfileString = typeof profile === "string";
        const profilename = isProfileString ? profile : profile.name;
        // When re-prompting, a blank value is rejected, so the "leave blank" hint would be misleading.
        const userInputBoxOptions: vscode.InputBoxOptions = {
            placeHolder: vscode.l10n.t(`User Name`),
            prompt: rePrompt
                ? vscode.l10n.t({
                      message: "Enter the user name for the {0} connection.",
                      args: [profilename],
                      comment: ["Profile name"],
                  })
                : vscode.l10n.t({
                      message: "Enter the user name for the {0} connection. Leave blank to cancel.",
                      args: [profilename],
                      comment: ["Profile name"],
                  }),
        };
        const passwordInputBoxOptions: vscode.InputBoxOptions = {
            placeHolder: vscode.l10n.t(`Password`),
            prompt: rePrompt
                ? vscode.l10n.t({
                      message: "Enter the password for the {0} connection.",
                      args: [profilename],
                      comment: ["Profile name"],
                  })
                : vscode.l10n.t({
                      message: "Enter the password for the {0} connection. Leave blank to cancel.",
                      args: [profilename],
                      comment: ["Profile name"],
                  }),
        };

        let mProfileInfo: imperative.ProfileInfo;
        try {
            mProfileInfo = await this.getProfileInfo();
        } catch (err) {
            ZoweLogger.error(err);
            ZoweExplorerExtender.showZoweConfigError(err.message);
            return;
        }
        const promptInfo = await ZoweVsCodeExtension.updateCredentials(
            {
                profile: isProfileString ? undefined : profile,
                sessionName: isProfileString ? profile : undefined,
                rePrompt,
                secure: mProfileInfo.isSecured(),
                userInputBoxOptions,
                passwordInputBoxOptions,
                zeProfiles: this,
            },
            ZoweExplorerApiRegister.getInstance()
        );
        if (!promptInfo) {
            return; // See https://github.com/zowe/zowe-explorer-vscode/issues/1827
        }

        const returnValue: string[] = [promptInfo.profile.user, promptInfo.profile.password];

        // If secure credentials are enabled, the config file won't change after updating existing credentials
        // (as the "secure" fields are already set). Fire the event emitter to notify extenders of the change.
        if (SettingsConfig.getDirectValue<boolean>(Constants.SETTINGS_SECURE_CREDENTIALS_ENABLED)) {
            ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
        }
        return returnValue;
    }

    private async getDeleteProfile(): Promise<imperative.IProfileLoaded> {
        ZoweLogger.trace("Profiles.getDeleteProfile called.");
        const allProfiles: imperative.IProfileLoaded[] = this.allProfiles;
        const profileNamesList = allProfiles.map((temprofile) => {
            return temprofile.name;
        });

        if (!profileNamesList.length) {
            Gui.showMessage(vscode.l10n.t(`No profiles available`));
            return;
        }

        const quickPickList: vscode.QuickPickOptions = {
            placeHolder: vscode.l10n.t(`Select the profile you want to delete`),
            ignoreFocusOut: true,
            canPickMany: false,
        };
        const sesName = await Gui.showQuickPick(profileNamesList, quickPickList);

        if (sesName === undefined) {
            Gui.showMessage(this.profilesOpCancelled);
            return;
        }

        return allProfiles.find((temprofile) => temprofile.name === sesName);
    }

    public async deleteProfile(node?: Types.IZoweNodeType): Promise<void> {
        ZoweLogger.trace("Profiles.deleteProfile called.");
        let deletedProfile: imperative.IProfileLoaded;
        if (!node) {
            deletedProfile = await this.getDeleteProfile();
        } else {
            deletedProfile = node.getProfile();
        }
        if (!deletedProfile) {
            return;
        }

        // As of ZE 3.0 we don't support the action of deleting profiles
        // Command to open config file is kept for backwards compatibility
        const deleteLabel = deletedProfile.name;

        let currentProfile: imperative.IProfAttrs;
        try {
            currentProfile = await this.getProfileFromConfig(deleteLabel);
        } catch (err) {
            ZoweLogger.error(err);
            ZoweExplorerExtender.showZoweConfigError(err.message);
            return;
        }
        const filePath = currentProfile.profLoc.osLoc[0];
        await this.openConfigFile(filePath);
    }

    public async profileValidationHelper(theProfile: imperative.IProfileLoaded, getStatus: (...args: unknown[]) => Promise<string>): Promise<string> {
        return Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: vscode.l10n.t({
                    message: `Validating {0} Profile.`,
                    args: [theProfile.name],
                    comment: [`The profile name`],
                }),
                cancellable: true,
            },
            async (progress, token) => {
                token.onCancellationRequested(() => {
                    // will be returned as undefined
                    Gui.showMessage(
                        vscode.l10n.t({
                            message: `Validating {0} was cancelled.`,
                            args: [theProfile.name],
                            comment: [`The profile name`],
                        })
                    );
                });
                return getStatus(theProfile, theProfile.type);
            }
        );
    }

    public async validateProfiles(theProfile: imperative.IProfileLoaded): Promise<Validation.IValidationProfile> {
        ZoweLogger.trace("Profiles.validateProfiles called.");
        let filteredProfile: Validation.IValidationProfile;
        let profileStatus;
        const getSessStatus = ZoweExplorerApiRegister.getInstance().getCommonApi(theProfile);

        // Check if the profile is already validated as active
        const desiredProfile = this.profilesForValidation.find((profile) => profile.name === theProfile.name && profile.status === "active");
        if (desiredProfile) {
            filteredProfile = {
                status: desiredProfile.status,
                name: desiredProfile.name,
            };
        }

        // If not yet validated or inactive, call getStatus and validate the profile
        // status will be stored in profilesForValidation
        if (filteredProfile === undefined) {
            try {
                if (getSessStatus.getStatus) {
                    profileStatus = await this.profileValidationHelper(
                        ProfilesCache.withTokenTypeForAuthOrder(theProfile, getSessStatus),
                        getSessStatus.getStatus.bind(getSessStatus)
                    );
                } else {
                    profileStatus = "unverified";
                }

                switch (profileStatus) {
                    case "active":
                        filteredProfile = {
                            status: "active",
                            name: theProfile.name,
                        };
                        this.profilesForValidation.push(filteredProfile);
                        ZoweExplorerApiRegister.getInstance().onProfileValidatedEmitter.fire(theProfile);
                        break;
                    case "inactive":
                        filteredProfile = {
                            status: "inactive",
                            name: theProfile.name,
                        };
                        this.profilesForValidation.push(filteredProfile);
                        ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter.fire(theProfile);
                        break;
                    // default will cover "unverified" and undefined
                    default:
                        filteredProfile = {
                            status: "unverified",
                            name: theProfile.name,
                        };
                        this.profilesForValidation.push(filteredProfile);
                        break;
                }
            } catch (error) {
                ZoweLogger.info(
                    vscode.l10n.t({
                        message: `Profile validation failed for {0}.`,
                        args: [theProfile.name],
                        comment: [`The profile name`],
                    })
                );
                const updated = await AuthUtils.errorHandling(error, { profile: theProfile });
                if (updated) {
                    this.profilesForValidation = this.profilesForValidation.filter((p) => p.name !== theProfile.name);
                    return this.checkCurrentProfile(theProfile);
                }
                filteredProfile = {
                    status: "inactive",
                    name: theProfile.name,
                };
                this.profilesForValidation.push(filteredProfile);
                ZoweExplorerApiRegister.getInstance().onProfileInvalidatedEmitter.fire(theProfile);
            }
        }

        return filteredProfile;
    }

    public async ssoLogin(node?: Types.IZoweNodeType, label?: string): Promise<boolean> {
        ZoweLogger.trace("Profiles.ssoLogin called.");
        let loginTokenType: string;
        let serviceProfile: imperative.IProfileLoaded;
        if (node) {
            serviceProfile = node.getProfile();
        } else {
            serviceProfile = this.loadNamedProfile(label.trim());
        }
        const allowedLoginMethod: string = this.getAllowedLoginMethod(serviceProfile);
        if (
            allowedLoginMethod === imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_BASIC ||
            allowedLoginMethod === imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM
        ) {
            // Direct auth uses credentials or certificates without getting a token.
            return false;
        }
        const zeInstance = ZoweExplorerApiRegister.getInstance();
        try {
            loginTokenType = zeInstance.getCommonApi(serviceProfile).getTokenTypeName();
        } catch (error) {
            ZoweLogger.warn(error);
            Gui.showMessage(
                vscode.l10n.t({
                    message: `Error getting supported tokenType value for profile {0}`,
                    args: [serviceProfile.name],
                    comment: [`Service profile name`],
                })
            );
            return false;
        }
        try {
            let loginOk = false;
            if (loginTokenType && !loginTokenType.startsWith(imperative.SessConstants.TOKEN_TYPE_APIML)) {
                loginOk = await ZoweVsCodeExtension.directConnectLogin(serviceProfile, zeInstance, node);
            } else {
                loginOk = await ZoweVsCodeExtension.ssoLogin({
                    serviceProfile,
                    defaultTokenType: loginTokenType,
                    profileNode: node,
                    zeRegister: zeInstance,
                    zeProfiles: this,
                    preferBaseToken: true,
                });
            }
            if (loginOk) {
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Login to authentication service was successful for {0}.",
                        args: [serviceProfile.name],
                        comment: ["Service profile name"],
                    })
                );
                ZoweVsCodeExtension.onProfileUpdatedEmitter.fire(serviceProfile);
                AuthHandler.unlockProfile(serviceProfile, true);
            }
            return loginOk;
        } catch (err) {
            const message = vscode.l10n.t({
                message: `Unable to log in with {0}. {1}`,
                args: [serviceProfile.name, err?.message],
                comment: [`Service profile name`, `Error message`],
            });
            ZoweLogger.error(message);
            Gui.errorMessage(message);
            return false;
        }
    }

    public async handleSwitchAuthentication(node: Types.IZoweNodeType): Promise<void> {
        const qp = Gui.createQuickPick();
        const qpItemYes: vscode.QuickPickItem = {
            label: vscode.l10n.t("Yes"),
            description: vscode.l10n.t("To change the authentication"),
        };
        const qpItemNo: vscode.QuickPickItem = {
            label: vscode.l10n.t("No"),
            description: vscode.l10n.t("To continue in current authentication"),
        };
        qp.items = [qpItemYes, qpItemNo];
        qp.placeholder = vscode.l10n.t("Do you wish to change the authentication");
        qp.activeItems = [qpItemYes];
        qp.show();
        const qpSelection = await Gui.resolveQuickPick(qp);
        qp.hide();

        if (qpSelection === undefined) {
            Gui.infoMessage(vscode.l10n.t("Operation cancelled"));
            return;
        }
        if (qpSelection.label === vscode.l10n.t("No")) {
            return;
        }

        let loginTokenType: string;
        const serviceProfile = node.getProfile() ?? this.loadNamedProfile(node.label.toString().trim());
        const zeInstance = ZoweExplorerApiRegister.getInstance();
        try {
            loginTokenType = await zeInstance.getCommonApi(serviceProfile).getTokenTypeName();
        } catch (error) {
            ZoweLogger.warn(error);
            Gui.errorMessage(vscode.l10n.t("Cannot switch to token-based authentication for profile {0}.", serviceProfile.name));
            return;
        }
        await this.checkCurrentProfile(serviceProfile, node);

        switch (AuthHandler.sessTypeFromProfile(serviceProfile)) {
            case imperative.SessConstants.AUTH_TYPE_BASIC: {
                let loginOk = false;
                if (loginTokenType?.startsWith("apimlAuthenticationToken")) {
                    loginOk = await ZoweVsCodeExtension.ssoLogin({
                        serviceProfile,
                        defaultTokenType: loginTokenType,
                        profileNode: node,
                        zeRegister: zeInstance,
                        zeProfiles: this,
                        preferBaseToken: true,
                    });
                } else {
                    loginOk = await ZoweVsCodeExtension.directConnectLogin(serviceProfile, zeInstance, node);
                }

                if (loginOk) {
                    Gui.showMessage(
                        vscode.l10n.t("Login using token-based authentication service was successful for profile {0}.", serviceProfile.name)
                    );
                    if (!loginTokenType?.startsWith("apimlAuthenticationToken")) {
                        await imperative.AuthOrder.putNewAuthsFirstOnDisk(
                            serviceProfile.name,
                            [imperative.SessConstants.AUTH_TYPE_TOKEN, imperative.SessConstants.AUTH_TYPE_BEARER],
                            {
                                onlyTheseAuths: false,
                                clientConfig: await (await this.getProfileInfo()).getTeamConfig(),
                            }
                        );
                    }
                    ZoweVsCodeExtension.onProfileUpdatedEmitter.fire(serviceProfile);
                } else {
                    Gui.errorMessage(vscode.l10n.t("Unable to switch to token-based authentication for profile {0}.", serviceProfile.name));
                    return;
                }
                break;
            }
            case imperative.SessConstants.AUTH_TYPE_TOKEN:
            case imperative.SessConstants.AUTH_TYPE_BEARER: {
                try {
                    const profile: string | imperative.IProfileLoaded = node.getProfile();
                    const isApimlToken = profile.profile.tokenType?.startsWith(imperative.SessConstants.TOKEN_TYPE_APIML) ?? false;
                    await this.ssoLogout(node);
                    const creds = await Profiles.getInstance().promptCredentials(profile, true);

                    if (creds !== undefined) {
                        const successMsg = vscode.l10n.t(
                            "Changing authentication to basic was successful for profile {0}.",
                            typeof profile === "string" ? profile : profile.name
                        );
                        ZoweLogger.info(successMsg);
                        Gui.showMessage(successMsg);

                        await imperative.AuthOrder.putNewAuthsFirstOnDisk(serviceProfile.name, [imperative.SessConstants.AUTH_TYPE_BASIC], {
                            onlyTheseAuths: isApimlToken,
                            clientConfig: await (await this.getProfileInfo()).getTeamConfig(),
                        });
                        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
                    } else {
                        Gui.errorMessage(vscode.l10n.t("Unable to switch to basic authentication for profile {0}.", serviceProfile.name));
                        return;
                    }
                } catch (err) {
                    Gui.errorMessage(vscode.l10n.t("Unable to switch to basic authentication for profile {0}.", serviceProfile.name));
                    return;
                }
                break;
            }
            default: {
                Gui.errorMessage(vscode.l10n.t("Unable to switch authentication for profile {0}.", serviceProfile.name));
            }
        }
    }

    public clearDSFilterFromTree(node: Types.IZoweNodeType): void {
        if (!SharedTreeProviders.ds?.mSessionNodes || !SharedTreeProviders.ds?.mSessionNodes.length) {
            return;
        }
        const dsNode = SharedTreeProviders.ds.mSessionNodes.find(
            (sessionNode: IZoweDatasetTreeNode) => sessionNode.getProfile()?.name === node.getProfile()?.name
        ) as IZoweDatasetTreeNode;
        if (!dsNode) {
            return;
        }
        dsNode.description &&= "";
        dsNode.pattern &&= "";

        // ---------------------------------------------------------------
        // Given that the providers defined in `SharedTreeProviders` (e.g. ds, uss, job) extend `ZoweTreeProvider`,
        // we are guaranteed to have implemented the `onCollapsibleStateChange` function.
        // Thus it is safe to ignore the compiler warning about using an optional function defined in `IZoweTree`
        void SharedTreeProviders.ds.onCollapsibleStateChange(dsNode, vscode.TreeItemCollapsibleState.Collapsed);
        // ---------------------------------------------------------------

        SharedTreeProviders.ds.refreshElement(dsNode);
    }

    public clearUSSFilterFromTree(node: Types.IZoweNodeType): void {
        if (!SharedTreeProviders.uss?.mSessionNodes || !SharedTreeProviders.uss?.mSessionNodes.length) {
            return;
        }
        const ussNode = SharedTreeProviders.uss.mSessionNodes.find(
            (sessionNode: IZoweUSSTreeNode) => sessionNode.getProfile()?.name === node.getProfile()?.name
        );
        if (!ussNode) {
            return;
        }
        ussNode.description &&= "";
        ussNode.fullPath &&= "";

        // ---------------------------------------------------------------
        // Given that the providers defined in `SharedTreeProviders` (e.g. ds, uss, job) extend `ZoweTreeProvider`,
        // we are guaranteed to have implemented the `onCollapsibleStateChange` function.
        // Thus it is safe to ignore the compiler warning about using an optional function defined in `IZoweTree`
        void SharedTreeProviders.uss.onCollapsibleStateChange(ussNode, vscode.TreeItemCollapsibleState.Collapsed);
        // ---------------------------------------------------------------

        SharedTreeProviders.uss.refreshElement(ussNode);
    }

    public clearJobFilterFromTree(node: Types.IZoweNodeType): void {
        if (!SharedTreeProviders.job?.mSessionNodes || !SharedTreeProviders.job?.mSessionNodes.length) {
            return;
        }
        const jobNode: IZoweJobTreeNode = SharedTreeProviders.job.mSessionNodes.find(
            (sessionNode: IZoweJobTreeNode) => sessionNode.getProfile()?.name === node.getProfile()?.name
        );
        if (!jobNode) {
            return;
        }
        jobNode.description &&= "";
        jobNode.owner &&= "";
        jobNode.prefix &&= "";
        jobNode.status &&= "";
        jobNode.filtered &&= false;
        jobNode.children &&= [];

        // ---------------------------------------------------------------
        // Given that the providers defined in `SharedTreeProviders` (e.g. ds, uss, job) extend `ZoweTreeProvider`,
        // we are guaranteed to have implemented the `onCollapsibleStateChange` function.
        // Thus it is safe to ignore the compiler warning about using an optional function defined in `IZoweTree`
        void SharedTreeProviders.job.onCollapsibleStateChange(jobNode, vscode.TreeItemCollapsibleState.Collapsed);
        // ---------------------------------------------------------------

        SharedTreeProviders.job.refreshElement(jobNode);
    }

    public clearFilterFromAllTrees(node: Types.IZoweNodeType): void {
        this.clearDSFilterFromTree(node);
        this.clearUSSFilterFromTree(node);
        this.clearJobFilterFromTree(node);
    }

    public async ssoLogout(node?: Types.IZoweNodeType, label?: string): Promise<boolean> {
        ZoweLogger.trace("Profiles.ssoLogout called.");
        const serviceProfile = node ? node.getProfile() : this.loadNamedProfile(label.trim());
        try {
            if (node) {
                this.clearFilterFromAllTrees(node);
            }
            let logoutOk: boolean;
            const zeRegister = ZoweExplorerApiRegister.getInstance();
            const isBaseProfile = serviceProfile.type === "base";

            // this will handle extenders
            if (
                !isBaseProfile &&
                serviceProfile.type !== "zosmf" &&
                serviceProfile.profile != null &&
                !serviceProfile.profile.tokenType?.startsWith(imperative.SessConstants.TOKEN_TYPE_APIML)
            ) {
                logoutOk = await ZoweVsCodeExtension.directConnectLogout(serviceProfile, zeRegister, node);
            } else {
                logoutOk = await ZoweVsCodeExtension.ssoLogout({
                    serviceProfile,
                    defaultTokenType: isBaseProfile
                        ? imperative.SessConstants.TOKEN_TYPE_APIML
                        : zeRegister?.getCommonApi(serviceProfile).getTokenTypeName(),
                    profileNode: node,
                    zeRegister,
                    zeProfiles: this,
                    preferBaseToken: true,
                });
            }
            if (logoutOk) {
                Gui.showMessage(
                    vscode.l10n.t({
                        message: "Logout from authentication service was successful for {0}.",
                        args: [serviceProfile.name],
                        comment: ["Service profile name"],
                    })
                );
                ZoweVsCodeExtension.onProfileUpdatedEmitter.fire(serviceProfile);
            }
            return logoutOk;
        } catch (error) {
            const message = vscode.l10n.t({
                message: "Unable to log out with {0}. {1}",
                args: [serviceProfile.name, error?.message],
                comment: ["Service profile name", "Error message"],
            });
            ZoweLogger.error(message);
            Gui.errorMessage(message);
            return false;
        }
    }

    public async openConfigFile(filePath: string): Promise<void> {
        ZoweLogger.trace("Profiles.openConfigFile called.");
        const document = await vscode.workspace.openTextDocument(filePath);
        await Gui.showTextDocument(document, { preview: false });
    }

    /**
     * gets secure properties for a profile
     * @param profileName the name of the profile
     * @returns {string[]} an array with the secure properties
     */
    public async getPropsForProfile(profileName: string, onlySecure = true): Promise<string[]> {
        if (!profileName) {
            return [];
        }
        const usingSecureCreds = SettingsConfig.getDirectValue(Constants.SETTINGS_SECURE_CREDENTIALS_ENABLED);
        const profInfo = await this.getProfileInfo();

        const secureProps = profInfo.getTeamConfig().api.secure.securePropsForProfile(profileName);

        if (usingSecureCreds && profInfo.getTeamConfig().exists && onlySecure) {
            return secureProps;
        }

        const profAttrs = await this.getProfileFromConfig(profileName);
        const mergedArgs = profInfo.mergeArgsForProfile(profAttrs);
        return mergedArgs.knownArgs
            .filter((arg) => (onlySecure ? arg.secure : arg.argValue) || arg.argName === "tokenType" || arg.argName === "tokenValue")
            .map((arg) => arg.argName)
            .concat(secureProps);
    }

    private async getConfigLocationPrompt(action: string): Promise<string> {
        ZoweLogger.trace("Profiles.getConfigLocationPrompt called.");
        let placeHolderText: string;
        if (action === "create") {
            placeHolderText = vscode.l10n.t("Select the location where the config file will be initialized");
        } else {
            placeHolderText = vscode.l10n.t("Select the location of the config file to edit");
        }
        const quickPickOptions: vscode.QuickPickOptions = {
            placeHolder: placeHolderText,
            ignoreFocusOut: true,
            canPickMany: false,
        };
        const globalText = vscode.l10n.t("Global: in the Zowe home directory");
        const projectText = vscode.l10n.t("Project: in the current working directory");
        const location = await Gui.showQuickPick([globalText, projectText], quickPickOptions);
        // call check for existing and prompt here
        switch (location) {
            case globalText:
                return "global";
            case projectText:
                return "project";
        }
    }

    public async getConfigLayers(): Promise<imperative.IConfigLayer[]> {
        ZoweLogger.trace("Profiles.getConfigLayers called.");
        const existingLayers: imperative.IConfigLayer[] = [];
        const config = await imperative.Config.load("zowe", {
            homeDir: FileManagement.getZoweDir(),
            projectDir: ZoweVsCodeExtension.workspaceRoot?.uri.fsPath,
        });
        const layers = config.layers;
        layers.forEach((layer) => {
            if (layer.exists) {
                existingLayers.push(layer);
            }
        });
        return existingLayers;
    }

    private getProfileIcon(osLocInfo: imperative.IProfLocOsLoc[]): string[] {
        ZoweLogger.trace("Profiles.getProfileIcon called.");
        const ret: string[] = [];
        for (const loc of osLocInfo ?? []) {
            if (loc.global) {
                ret.push("$(home)");
            } else {
                ret.push("$(folder)");
            }
        }
        return ret;
    }

    public async refresh(apiRegister?: IRegisterClient): Promise<void> {
        await super.refresh(apiRegister ?? ZoweExplorerApiRegister.getInstance());
        this.pruneExplicitValidationSettings();
    }

    /**
     * Removes persisted validation settings for profiles that no longer exist, such as after a
     * profile is deleted or renamed.
     */
    private pruneExplicitValidationSettings(): void {
        if (!Array.isArray(this.allProfiles)) {
            return;
        }
        const knownProfiles = new Set(this.allProfiles.map((profile) => profile.name));
        const nextExplicit = this.explicitValidationSettings.filter((instance) => knownProfiles.has(instance.name));
        const nextEffective = this.profilesValidationSetting.filter((instance) => knownProfiles.has(instance.name));
        const explicitChanged = nextExplicit.length !== this.explicitValidationSettings.length;
        this.explicitValidationSettings = nextExplicit;
        this.profilesValidationSetting = nextEffective;
        if (explicitChanged) {
            this.persistExplicitValidationSettings();
        }
    }

    public static async handleChangeForAllTrees(nodeName: string, checkPresence: boolean): Promise<boolean> {
        const selection = await this.promptChangeForAllTrees(nodeName, checkPresence);
        if (!selection) {
            return;
        }
        const [all] = this.getPromptChangeForAllTreesOptions();
        return selection.label === all.label;
    }
    private static async promptChangeForAllTrees(nodeName: string, checkPresence: boolean): Promise<vscode.QuickPickItem> {
        const [qpItemAll, qpItemCurrent] = this.getPromptChangeForAllTreesOptions();
        if (SharedTreeProviders.sessionIsPresentInOtherTrees(nodeName) === checkPresence) {
            return qpItemCurrent;
        }
        const qp = Gui.createQuickPick();
        qp.placeholder = vscode.l10n.t("Do you wish to apply this for all trees?");
        qp.items = [qpItemAll, qpItemCurrent];
        qp.activeItems = [qp.items[0]];
        qp.show();
        const selection = await Gui.resolveQuickPick(qp);
        qp.hide();
        return selection;
    }
    private static getPromptChangeForAllTreesOptions(): vscode.QuickPickItem[] {
        const qpItemAll: vscode.QuickPickItem = {
            label: vscode.l10n.t("Yes"),
            description: vscode.l10n.t("Apply to all trees"),
        };
        const qpItemCurrent: vscode.QuickPickItem = {
            label: vscode.l10n.t("No"),
            description: vscode.l10n.t("Apply to current tree selected"),
        };
        return [qpItemAll, qpItemCurrent];
    }
}
