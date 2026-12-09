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

import * as os from "node:os";
import * as path from "node:path";
import { Gui, imperative, ZoweExplorerApiType, type IApiExplorerExtender, type IZoweTreeNode } from "@zowe/zowe-explorer-api";
import { ZosUssProfile } from "@zowe/zos-uss-for-zowe-sdk";
import { BackupUtils, type BackupTransferOptions } from "@zowe/zowex-for-zowe-sdk";
import * as vscode from "vscode";
import { SshClientCache } from "./SshClientCache";
import { SshErrorHandler } from "./SshErrorHandler";
import { VscePromptApi } from "./VscePromptApi";

const DSN_FILTER = /^(?![.])(?!.*[.]{2})[A-Za-z0-9@#$.*%]{1,44}(?<![.])$/;
const ARCHIVE_FILTERS = { [vscode.l10n.t("pax archives")]: ["pax", "z"], [vscode.l10n.t("All files")]: ["*"] };

export class BackupRestore {
    public constructor(private readonly zoweExplorerApi: IApiExplorerExtender) {}

    /**
     * Sets the context key that shows the backup command on z/OS Unix nodes.
     * Their context values do not contain the profile type.
     */
    public async updateContext(): Promise<void> {
        const profInfo = await this.zoweExplorerApi.getProfilesCache().getProfileInfo();
        await vscode.commands.executeCommand("setContext", "zowe.zowex.hasSshProfile", profInfo.getAllProfiles(ZosUssProfile.type).length > 0);
    }

    /**
     * Backs up the selected data sets and z/OS Unix resources to a local archive.
     */
    public async backup(node?: IZoweTreeNode, nodeList?: IZoweTreeNode[]): Promise<void> {
        const nodes = (nodeList?.length ? nodeList : [node]).filter(Boolean) as IZoweTreeNode[];
        const profile = await this.getProfile(nodes);
        if (profile == null) {
            return;
        }
        const resources =
            nodes.length > 0 ? [...new Set(nodes.map((item) => BackupRestore.getResource(item)))] : [await BackupRestore.promptForResource()];
        if (resources[0] == null) {
            return;
        }
        const localUri = await vscode.window.showSaveDialog({
            title: vscode.l10n.t("Save Backup Archive"),
            defaultUri: vscode.Uri.file(path.join(os.homedir(), "backup.pax")),
            filters: ARCHIVE_FILTERS,
        });
        if (localUri == null) {
            return;
        }

        const count = await this.run(profile, vscode.l10n.t("Backing up to {0}", localUri.fsPath), "Backup", async (options) => {
            // The save dialog confirmed the overwrite of a file that exists
            await vscode.workspace.fs.delete(localUri, { useTrash: false }).then(undefined, () => undefined);
            const client = await SshClientCache.inst.connect(profile);
            return (await BackupUtils.backupToFile(client, resources as string[], localUri.fsPath, options)).resourceCount;
        });
        if (count != null) {
            await Gui.showMessage(vscode.l10n.t("Backup of {0} resource(s) saved to {1}", count, localUri.fsPath));
        }
    }

    /**
     * Restores the resources of a local archive to their original names on the system of the profile.
     */
    public async restore(node?: IZoweTreeNode): Promise<void> {
        const profile = await this.getProfile(node ? [node] : []);
        if (profile == null) {
            return;
        }
        const localUri = (
            await Gui.showOpenDialog({
                title: vscode.l10n.t("Select Backup Archive to Restore"),
                defaultUri: vscode.Uri.file(os.homedir()),
                canSelectMany: false,
                filters: ARCHIVE_FILTERS,
            })
        )?.[0];
        if (localUri == null) {
            return;
        }

        const restoreLabel = vscode.l10n.t("Restore");
        const confirmed = await Gui.warningMessage(
            vscode.l10n.t(
                "Restore only archives from a trusted source. The restore writes the archive resources to their original names with profile {0}.",
                profile.name!
            ),
            { items: [restoreLabel], vsCodeOpts: { modal: true } }
        );
        if (confirmed !== restoreLabel) {
            return;
        }
        const noLabel = vscode.l10n.t("No");
        const replaceChoice = await Gui.showQuickPick([noLabel, vscode.l10n.t("Yes")], {
            title: vscode.l10n.t("Replace existing resources?"),
            ignoreFocusOut: true,
        });
        if (replaceChoice == null) {
            return;
        }

        const count = await this.run(profile, vscode.l10n.t("Restoring {0}", localUri.fsPath), "Restore", async (options) => {
            const client = await SshClientCache.inst.connect(profile);
            return (await BackupUtils.restoreFromFile(client, localUri.fsPath, { ...options, replace: replaceChoice !== noLabel })).resourceCount;
        });
        if (count != null) {
            await Gui.showMessage(vscode.l10n.t("Restore of {0} resource(s) completed with profile {1}", count, profile.name!));
        }
    }

    /**
     * Runs the task with a progress notification. Shows the error and returns undefined if the task fails.
     */
    private async run(
        profile: imperative.IProfileLoaded,
        title: string,
        scenario: string,
        task: (options: BackupTransferOptions) => Promise<number>
    ): Promise<number | undefined> {
        const config = vscode.workspace.getConfiguration("zowe.zowex.backup");
        const volume = config.get<string>("volume")?.trim();
        const jobCard = config.get<string>("jobCard")?.trim();
        try {
            return await Gui.withProgress({ location: vscode.ProgressLocation.Notification, title }, (progress) => {
                let lastPercent = 0;
                return task({
                    ...(volume ? { volume } : {}),
                    ...(jobCard ? { jobCard } : {}),
                    progressCallback: (percent) => {
                        progress.report({ increment: percent - lastPercent });
                        lastPercent = percent;
                    },
                });
            });
        } catch (err) {
            imperative.Logger.getAppLogger().error(`${scenario} failed for profile ${profile.name}: ${(err as Error).message}`);
            await SshErrorHandler.getInstance().handleError(err as Error, ZoweExplorerApiType.All, scenario);
        }
    }

    /**
     * Gets the SSH profile of the nodes. Prompts for an SSH profile if there are no nodes.
     */
    private async getProfile(nodes: IZoweTreeNode[]): Promise<imperative.IProfileLoaded | undefined> {
        if (nodes.length === 0) {
            const vscePromptApi = new VscePromptApi(await this.zoweExplorerApi.getProfilesCache().getProfileInfo());
            const profile = await vscePromptApi.promptForProfile(undefined, { prioritizeProjectLevelConfig: false, disableCreateNewProfile: true });
            return profile?.profile ? profile : undefined;
        }
        const profile = nodes[0].getProfile();
        if (profile?.type !== ZosUssProfile.type) {
            await Gui.errorMessage(vscode.l10n.t("Backup and restore are available only for SSH profiles."));
        } else if (nodes.some((item) => item.getProfile()?.name !== profile.name)) {
            await Gui.errorMessage(vscode.l10n.t("Select resources from one SSH profile."));
        } else {
            return profile;
        }
    }

    /**
     * Gets the z/OS Unix path or the data set name of the node. A member gives the name of its data set.
     */
    private static getResource(node: IZoweTreeNode): string {
        if (node.fullPath?.startsWith("/")) {
            return node.fullPath;
        }
        const owner = node.contextValue?.startsWith("member") ? node.getParent() : node;
        const label = owner.getLabel();
        return typeof label === "string" ? label : label.label;
    }

    private static async promptForResource(): Promise<string | undefined> {
        const resource = await Gui.showInputBox({
            title: vscode.l10n.t("Resource to Back Up"),
            prompt: vscode.l10n.t("Enter a z/OS Unix path, a data set name, or a data set filter."),
            placeHolder: "/u/ibmuser/project, HLQ.DATA.SET, HLQ.APP.**",
            ignoreFocusOut: true,
            validateInput: (value) =>
                value.trim().startsWith("/") || DSN_FILTER.test(value.trim())
                    ? undefined
                    : vscode.l10n.t("Enter an absolute z/OS Unix path, a data set name, or a data set filter."),
        });
        return resource?.trim() || undefined;
    }
}
