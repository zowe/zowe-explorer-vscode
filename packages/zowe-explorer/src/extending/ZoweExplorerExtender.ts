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

import PromiseQueue = require("promise-queue");
import * as path from "path";
import * as fs from "fs";
import * as vscode from "vscode";
import {
    IApiExplorerExtender,
    FileManagement,
    Gui,
    Types,
    IZoweTreeNode,
    ProfilesCache,
    IZoweExplorerTreeApi,
    imperative,
    ZoweVsCodeExtension,
    ErrorCorrelator,
    ILocalStorageAccess,
    TableProviderRegistry,
    TableActionProvider,
} from "@zowe/zowe-explorer-api";
import { Constants } from "../configuration/Constants";
import { ProfilesUtils } from "../utils/ProfilesUtils";
import { WorkspaceTrustFlag } from "../configuration/WorkspaceTrustFlag";
import { getApprovedProjectDir, isSessionReady, onDidChangeWorkspaceTrust, promptForUntrustedConfigDir } from "../configuration/WorkspaceTrust";
import { ZoweLogger } from "../tools/ZoweLogger";
import { LocalStorageAccess } from "../tools/ZoweLocalStorage";
/**
 * The Zowe Explorer API Register singleton that gets exposed to other VS Code
 * extensions to contribute their implementations.
 * @export
 */
export class ZoweExplorerExtender implements IApiExplorerExtender, IZoweExplorerTreeApi {
    public static ZoweExplorerExtenderInst: ZoweExplorerExtender;

    /**
     * Shows an error when the Zowe configs are improperly configured, as well as
     * an option to show the config.
     *
     * @param errorDetails Details of the error (to be parsed for config name and path)
     */
    public static showZoweConfigError(errorDetails: string): void {
        if (!WorkspaceTrustFlag.isTrusted) {
            // While the trust decision is pending, config reads happen before the profile
            // subsystem is fully initialized (e.g. an extender's initForZowe runs first), so
            // errors here may be transient. Log instead of toasting; full activation re-reads
            // the config after trust is granted and raises this error again if it is real.
            ZoweLogger.warn(`Zowe config error while workspace trust is pending: ${errorDetails}`);
            return;
        }
        Gui.errorMessage(vscode.l10n.t('Error encountered when loading your Zowe config. Click "Show Config" for more details.'), {
            items: ["Show Config"],
        }).then((selection) => {
            if (selection !== "Show Config") {
                return;
            }

            // Parse the v2 config path, or a v1 config path depending on the error message
            const configMatch = errorDetails.includes("Error parsing JSON in the file")
                ? errorDetails.match(/Error parsing JSON in the file '(.+?)'/)
                : errorDetails.match(/Error reading profile file \("(.+?)"\)/);

            let configPath = configMatch != null ? configMatch[1] : null;
            // If configPath is null, build a v2 config location based on the error details
            if (configPath == null) {
                const isRootConfigError = errorDetails.match(/(?:[\\]{1,2}|\/)(\.zowe)(?:[\\]{1,2}|\/)/) != null;
                // If the v2 config error does not apply to the global Zowe config, check for a project-level config.
                if (vscode.workspace.workspaceFolders != null && !isRootConfigError) {
                    configPath = this.getConfigLocation(ZoweVsCodeExtension.workspaceRoot?.uri.fsPath);
                } else {
                    configPath = this.getConfigLocation(FileManagement.getZoweDir());
                }

                // If the config w/ culprits cannot be found, all v2 config locations have been exhausted - exit.
                if (configPath == null) {
                    return;
                }
            }
            Gui.showTextDocument(vscode.Uri.file(configPath)).then((editor) => {
                const errorLocation = errorDetails.match(/Line (\d+), Column (\d+)/);
                if (errorLocation != null) {
                    const position = new vscode.Position(+errorLocation[1] - 1, +errorLocation[2]);
                    editor.selection = new vscode.Selection(position, position);
                }
            });
        });
    }

    /**
     * Returns the location of a Zowe config (if it exists) relative to rootPath.
     * @param rootPath The root path to check for Zowe configs
     */
    public static getConfigLocation(rootPath: string | undefined): string | null {
        if (!rootPath) {
            return null;
        }
        // First check for a user-specific v2 config
        let location = path.join(rootPath, "zowe.config.user.json");
        if (fs.existsSync(location)) {
            return location;
        }

        // Fallback to regular v2 config if user-specific config doesn't exist
        location = path.join(rootPath, "zowe.config.json");

        if (fs.existsSync(location)) {
            return location;
        }

        return null;
    }

    /**
     * Access the singleton instance.
     * @static
     * @returns {ZoweExplorerExtender} the ZoweExplorerExtender singleton instance
     */
    public static createInstance(
        datasetProvider?: Types.IZoweDatasetTreeType,
        ussFileProvider?: Types.IZoweUSSTreeType,
        jobsProvider?: Types.IZoweJobTreeType
    ): ZoweExplorerExtender {
        ZoweExplorerExtender.instance.datasetProvider = datasetProvider;
        ZoweExplorerExtender.instance.ussFileProvider = ussFileProvider;
        ZoweExplorerExtender.instance.jobsProvider = jobsProvider;
        return ZoweExplorerExtender.instance;
    }

    public static getInstance(): ZoweExplorerExtender {
        return ZoweExplorerExtender.instance;
    }

    // Queue of promises to process sequentially when multiple extension register in parallel
    private static refreshProfilesQueue = new PromiseQueue(1, Infinity);

    // Profile type configurations contributed by extenders before the profiles cache existed
    // (extender activation can run before the workspace trust decision defers full activation)
    private static pendingProfileConfigs: imperative.ICommandProfileTypeConfiguration[] = [];

    /**
     * Replays profile type configurations that extenders contributed via initForZowe before
     * the profiles cache was created. Called once full activation runs after trust is granted.
     */
    public static applyPendingProfileConfigs(): void {
        if (Constants.PROFILES_CACHE != null && ZoweExplorerExtender.pendingProfileConfigs.length > 0) {
            Constants.PROFILES_CACHE.addToConfigArray(ZoweExplorerExtender.pendingProfileConfigs);
            ZoweExplorerExtender.pendingProfileConfigs = [];
        }
    }
    /**
     * This object represents a collection of the APIs that get exposed to other VS Code
     * extensions that want to contribute alternative implementations such as alternative ways
     * of retrieving files and data from z/OS.
     */
    private static instance = new ZoweExplorerExtender();

    // Instances will be created via createInstance()
    private constructor(
        // Not all extenders will need to refresh trees
        public datasetProvider?: Types.IZoweDatasetTreeType,
        public ussFileProvider?: Types.IZoweUSSTreeType,
        public jobsProvider?: Types.IZoweJobTreeType
    ) {}

    /**
     * @implements The {@link IApiExplorerExtender.getErrorCorrelator} function
     * @returns Singleton instance of the error correlator
     */
    public getErrorCorrelator(): ErrorCorrelator {
        return ErrorCorrelator.getInstance();
    }

    public isReady(): boolean {
        return isSessionReady();
    }

    /**
     * @implements IApiExplorerExtender.isWorkspaceTrusted()
     * @returns whether Zowe Explorer's workspace trust gate currently allows it to operate
     * (a pending decision counts as untrusted, exactly like the API gate)
     */
    public isWorkspaceTrusted(): boolean {
        return WorkspaceTrustFlag.isTrusted;
    }

    /**
     * @implements IApiExplorerExtender.onDidChangeWorkspaceTrust
     * Fires on every effective trust flip, in both directions (grant/resume and gate).
     */
    public onDidChangeWorkspaceTrust = onDidChangeWorkspaceTrust;

    /**
     *
     * @implements IApiExplorerExtender.initForZowe()
     * @param {string} profileType
     * @param {imperative.ICommandProfileTypeConfiguration[]} profileTypeConfigurations
     */
    public async initForZowe(profileType: string, profileTypeConfigurations: imperative.ICommandProfileTypeConfiguration[]): Promise<void> {
        // Ensure that when a user has not installed the profile type's CLI plugin
        // and/or created a profile that the profile directory in ~/.zowe/profiles
        // will be created with the appropriate meta data. If not called the user will
        // see errors when creating a profile of any type.
        const zoweDir = FileManagement.getZoweDir();
        // The APPROVED project directory, like every other config reader: the live root while
        // trusted equals it, and a gated session keeps reading the last trusted root instead
        // of a pending one. Without an approved root (cold-start restricted, or after a
        // revocation) pass `false` to disable project config discovery entirely - Imperative
        // auto-trusts both a caller-supplied projectDir and an omitted one (which falls back
        // to the extension host's working directory).
        const approvedDir = getApprovedProjectDir();
        const projectDir: string | false = approvedDir != null ? FileManagement.getFullPath(approvedDir) : false;

        /**
         * This should create initialize the loadedConfig if it is not already
         * Check Zowe Explorer's cached instance first
         * If it doesn't exist create instance and read from disk to see if using v1 or v2
         * profile management.
         */
        let profileInfo: imperative.ProfileInfo;
        try {
            profileInfo = await ProfilesUtils.setupProfileInfo();
            await profileInfo.readProfilesFromDisk({
                homeDir: zoweDir,
                projectDir,
                // No prompting while restricted: project discovery is disabled then anyway
                trustPromptFn: WorkspaceTrustFlag.isTrusted ? promptForUntrustedConfigDir : undefined,
            });
        } catch (error) {
            ZoweLogger.warn(error);
            ZoweExplorerExtender.showZoweConfigError(error.message);
        }

        if (profileTypeConfigurations !== undefined) {
            if (this.getProfilesCache() != null) {
                this.getProfilesCache().addToConfigArray(profileTypeConfigurations);
            } else {
                // The profiles cache is created during full activation, which is deferred
                // until the workspace is trusted. Queue the configurations for replay.
                ZoweExplorerExtender.pendingProfileConfigs.push(...profileTypeConfigurations);
            }
            ProfilesUtils.updateSchema(profileInfo, profileTypeConfigurations);
        }

        // sequentially reload the internal profiles cache to satisfy all the newly added profile types
        await ZoweExplorerExtender.refreshProfilesQueue.add(async (): Promise<void> => {
            await this.getProfilesCache()?.refresh();
        });
    }

    public getLocalStorage(): ILocalStorageAccess {
        return LocalStorageAccess;
    }

    /**
     * This method can be used by other VS Code Extensions to access the primary profile.
     *
     * @param primaryNode represents the Tree item that is being used
     * @return The requested profile
     *
     */
    public getProfile(primaryNode: IZoweTreeNode): imperative.IProfileLoaded {
        return ProfilesUtils.getProfile(primaryNode);
    }

    /**
     * Gives extenders access to the profiles loaded into memory by Zowe Explorer.
     *
     * @implements IApiExplorerExtender.getProfilesCache()
     * @returns {ProfilesCache}
     */
    public getProfilesCache(): ProfilesCache {
        return Constants.PROFILES_CACHE;
    }

    /**
     * @implements IApiExplorerExtender.ssoLogin()
     * @param profile Name of the profile or the loaded profile to log in
     * @returns {Promise<boolean>} true if login succeeded
     */
    public async ssoLogin(profile: string | imperative.IProfileLoaded): Promise<boolean> {
        const profileName = typeof profile === "string" ? profile : profile.name;
        return Constants.PROFILES_CACHE.ssoLogin(null, profileName);
    }

    /**
     * @implements IApiExplorerExtender.ssoLogout()
     * @param profile Name of the profile or the loaded profile to log out
     * @returns {Promise<boolean>} true if logout succeeded
     */
    public async ssoLogout(profile: string | imperative.IProfileLoaded): Promise<boolean> {
        const profileName = typeof profile === "string" ? profile : profile.name;
        return Constants.PROFILES_CACHE.ssoLogout(null, profileName);
    }

    /**
     * After an extenders registered all its API extensions it
     * might want to request that profiles should get reloaded
     * to make them automatically appears in the Explorer drop-
     * down dialogs.
     *
     * @implements IApiExplorerExtender.reloadProfiles()
     * @param profileType optional profile type that the extender can specify
     */
    // Profile types whose reloadProfiles ran while activation was deferred (no tree
    // providers existed); replayed by replayPendingReloads once activation completes.
    private static pendingReloadTypes = new Set<string>();

    /** Re-runs reloadProfiles for types requested while the trust decision was pending. */
    public static async replayPendingReloads(): Promise<void> {
        const types = [...ZoweExplorerExtender.pendingReloadTypes];
        ZoweExplorerExtender.pendingReloadTypes.clear();
        for (const profileType of types) {
            await ZoweExplorerExtender.getInstance().reloadProfiles(profileType);
        }
    }

    public async reloadProfiles(profileType?: string): Promise<void> {
        if ((this.getProfilesCache() as unknown as { restrictedMode?: boolean })?.restrictedMode && profileType != null) {
            // Tree providers do not exist yet; replayed after deferred activation so that
            // extender sessions (e.g. the FTP default profile) still populate the trees.
            ZoweExplorerExtender.pendingReloadTypes.add(profileType);
        }
        // sequentially reload the internal profiles cache to satisfy all the newly added profile types
        await ZoweExplorerExtender.refreshProfilesQueue.add(async (): Promise<void> => {
            await this.getProfilesCache()?.refresh();
        });
        // profileType is used to load a default extender profile if no other profiles are populating the trees
        await this.datasetProvider?.addSession({ profileType });
        await this.datasetProvider?.refreshFavorites(profileType);
        await this.ussFileProvider?.addSession({ profileType });
        await this.ussFileProvider?.refreshFavorites(profileType);
        await this.jobsProvider?.addSession({ profileType });
        await this.jobsProvider?.refreshFavorites(profileType);

        // Release deferred promise for extender profile type
        await ProfilesUtils.resolveTypePromise(profileType, this.getProfilesCache());
    }

    /**
     * Register a table action provider for a specific table
     * @param tableId The table identifier to register for
     * @param provider The action provider implementation
     */
    public registerTableActionProvider(tableId: string, provider: TableActionProvider): vscode.Disposable {
        this.getTableProviderRegistry().registerProvider(tableId, provider);
        return new vscode.Disposable(() => this.getTableProviderRegistry().unregisterProvider(tableId, provider));
    }

    /**
     * Get the table provider registry instance for advanced usage.
     * Most extenders should use registerTableActionProvider instead.
     *
     * @returns The singleton table provider registry instance
     */
    public getTableProviderRegistry(): TableProviderRegistry {
        return TableProviderRegistry.getInstance();
    }
}
