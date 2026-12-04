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
     * These SSH operations connect directly (they do not go through Zowe Explorer's gated
     * mainframe API clients), so the workspace trust gate must be enforced at the command
     * entry itself: menu/keybinding `enablement` does not stop programmatic invocations.
     * Re-checked after user prompts too, since the gate can close while a prompt is open.
     */
    private static checkWorkspaceTrusted(zoweExplorerApi: IApiExplorerExtender): boolean {
        if (zoweExplorerApi.isWorkspaceTrusted?.() === false) {
            imperative.Logger.getAppLogger().warn("zowex command blocked: the workspace trust decision is pending or declined");
            void Gui.warningMessage(
                vscode.l10n.t(
                    "This command is unavailable until the workspace trust decision allows Zowe Explorer to run. " +
                        "Run 'Zowe Explorer: Review Folder Trust' to decide."
                )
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
        // The prompts above can sit open while the trust gate closes: re-check before deploying
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }
        let deployStatus = false;
        if (!(await ZSshUtils.lacksWriteAccess(sessionHandle, deployDirectory))) {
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
        // The profile prompt can sit open while the trust gate closes: re-check before SSH work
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
        // The profile prompt can sit open while the trust gate closes: re-check before SSH work
        if (!Utilities.checkWorkspaceTrusted(zoweExplorerApi)) {
            return;
        }

        SshClientCache.inst.end(profile);
        const serverPath = ConfigUtils.getServerPath(profile.profile);
        if (serverPath == null) {
            return;
        }

        await ConfigUtils.showSessionInTree(profile.name!, false, zoweExplorerApi);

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
