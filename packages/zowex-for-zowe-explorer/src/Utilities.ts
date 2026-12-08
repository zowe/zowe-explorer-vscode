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

import { Gui, imperative, ZoweExplorerApiType, type IApiExplorerExtender } from "@zowe/zowe-explorer-api";
import * as vscode from "vscode";
import { SessionContext, ZSshClient, ZSshUtils } from "@zowe/zowex-for-zowe-sdk";
import { ConfigUtils } from "./ConfigUtils";
import { VscePromptApi } from "./VscePromptApi";
import { SshClientCache } from "./SshClientCache";
import { SshErrorHandler } from "./SshErrorHandler";
import { deployWithProgress } from "./ServerDeployment";
import { ImperativeError } from "@zowe/imperative";

export class Utilities {
    public static registerCommands(_context: vscode.ExtensionContext, zoweExplorerApi: IApiExplorerExtender): vscode.Disposable[] {
        return [
            vscode.commands.registerCommand(`zowe.zowex.connect`, async (profName?: string) => {
                await Utilities.connectCallback(zoweExplorerApi, profName);
            }),
            vscode.commands.registerCommand(`zowe.zowex.restart`, async (profName?: string) => {
                await Utilities.restartCallback(zoweExplorerApi, profName);
            }),
            vscode.commands.registerCommand(`zowe.zowex.uninstall`, async (profName?: string) => {
                await Utilities.uninstallCallback(zoweExplorerApi, profName);
            }),
        ];
    }

    /**
     * Blocks the command if Zowe Explorer isn't trusted. Needed because these SSH commands
     * connect directly rather than through Zowe Explorer's API, and disabled menu items don't
     * stop a command being run from code. Checked again after prompts, since trust can change meanwhile.
     * An API without isWorkspaceTrusted also blocks the command. That isn't expected, since this
     * package ships inside the same Zowe Explorer build.

     */
    private static checkWorkspaceTrusted(zoweExplorerApi: IApiExplorerExtender): boolean {
        if (zoweExplorerApi.isWorkspaceTrusted?.() !== true) {
            const workspace = vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === "file")?.uri.fsPath ?? "(no local folder)";
            imperative.Logger.getAppLogger().warn(`zowex command blocked pending the folder trust decision in workspace ${workspace}`);
            void Gui.warningMessage(
                vscode.l10n.t("This command is unavailable while Zowe Explorer is disabled. To enable it, run 'Zowe Explorer: Review Folder Trust'.")
            );
            return false;
        }
        return true;
    }

    private static async connectCallback(zoweExplorerApi: IApiExplorerExtender, profName?: string): Promise<void> {
        imperative.Logger.getAppLogger().trace("Running connect command for profile %s", profName);
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }
        const profCache = zoweExplorerApi.getProfilesCache();
        const vscePromptApi = new VscePromptApi(await profCache.getProfileInfo());
        const profile = await vscePromptApi.promptForProfile(profName, { prioritizeProjectLevelConfig: false });
        if (!profile?.profile) {
            return;
        }
        // Trust may have been lost while the profile prompt was open; check before contacting the host.
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }
        let configuredServerPath = ConfigUtils.getServerPath(profile.profile);
        const sshSession = ZSshUtils.buildSession(profile.profile);
        using sessionHandle = new SessionContext(sshSession);
        let onEnvPathServer: string | undefined = undefined;
        if (configuredServerPath == null) {
            onEnvPathServer = await SshClientCache.inst.detectServerOnPath(sessionHandle);
            configuredServerPath = onEnvPathServer ?? ZSshClient.DEFAULT_SERVER_PATH;
        }

        const deployDirectory = onEnvPathServer
            ? configuredServerPath
            : await vscePromptApi.promptForDeployDirectory(profile.profile.host, configuredServerPath);
        if (!deployDirectory) {
            return;
        }
        // Trust may have been lost while the prompts were open, so check again.
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }
        let deployStatus = false;
        if (!(await ZSshUtils.lacksWriteAccess(sessionHandle, deployDirectory))) {
            // The permission check went to the host; check trust again before deploying.
            if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
                return;
            }
            deployStatus = await deployWithProgress(sessionHandle, deployDirectory);
            if (!deployStatus) {
                return;
            }
        } else {
            const errMsg = vscode.l10n.t(SshClientCache.WRITE_ACCESS_TO_SERVER_PATH_ERR, deployDirectory);
            imperative.Logger.getAppLogger().error(errMsg);
            throw new ImperativeError({ msg: errMsg });
        }

        await ConfigUtils.showSessionInTree(profile.name!, true, zoweExplorerApi);
        if (deployStatus) {
            const infoMsg = `Installed zo server on ${(profile.profile.host as string) ?? profile.name}`;
            imperative.Logger.getAppLogger().info(infoMsg);
            await Gui.showMessage(infoMsg);
        }
    }

    private static async restartCallback(zoweExplorerApi: IApiExplorerExtender, profName?: string): Promise<void> {
        imperative.Logger.getAppLogger().trace("Running restart command for profile %s", profName);
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }
        const profCache = zoweExplorerApi.getProfilesCache();
        const vscePromptApi = new VscePromptApi(await profCache.getProfileInfo());
        const profile = await vscePromptApi.promptForProfile(profName, { prioritizeProjectLevelConfig: false, disableCreateNewProfile: true });
        if (!profile?.profile) {
            return;
        }
        // Trust may have been lost while the prompt was open, so check again.
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }

        await SshClientCache.inst.connect(profile, { restart: true, retryRequests: false });

        imperative.Logger.getAppLogger().info(`Restarted zo server on ${(profile.profile?.host as string) ?? profile.name}`);
        const statusMsg = Gui.setStatusBarMessage("Restarted zo server");
        setTimeout(() => {
            statusMsg.dispose();
            // eslint-disable-next-line no-magic-numbers
        }, 5000);
    }

    private static async uninstallCallback(zoweExplorerApi: IApiExplorerExtender, profName?: string): Promise<void> {
        imperative.Logger.getAppLogger().trace("Running uninstall command for profile %s", profName);
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }
        const profCache = zoweExplorerApi.getProfilesCache();
        const vscePromptApi = new VscePromptApi(await profCache.getProfileInfo());
        const profile = await vscePromptApi.promptForProfile(profName, { prioritizeProjectLevelConfig: false, disableCreateNewProfile: true });
        if (!profile?.profile) {
            return;
        }
        // Trust may have been lost while the prompt was open, so check again.
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }

        SshClientCache.inst.end(profile);
        const serverPath = ConfigUtils.getServerPath(profile.profile);
        if (serverPath == null) {
            return;
        }

        await ConfigUtils.showSessionInTree(profile.name!, false, zoweExplorerApi);
        // Trust may have changed while the tree updated; check before contacting the host.
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }

        // Create error callback for uninstall operation
        const errorCallback = SshErrorHandler.getInstance().createErrorCallback(ZoweExplorerApiType.All, "Server uninstall");
        await ZSshUtils.uninstallServer(ZSshUtils.buildSession(profile.profile), serverPath, {
            onError: errorCallback,
        });

        const infoMsg = `Uninstalled zo server from ${(profile.profile.host as string) ?? profile.name}`;
        imperative.Logger.getAppLogger().info(infoMsg);
        await Gui.showMessage(infoMsg);
    }
}
