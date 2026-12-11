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

import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { Gui, imperative, ZoweExplorerApiType, type IApiExplorerExtender, type IZoweTreeNode } from "@zowe/zowe-explorer-api";
import { ZosUssProfile } from "@zowe/zos-uss-for-zowe-sdk";
import { BackupUtils, type backup, type BackupTransferOptions, type ZSshClient } from "@zowe/zowex-for-zowe-sdk";
import * as vscode from "vscode";
import { SshClientCache } from "./SshClientCache";
import { SshErrorHandler } from "./SshErrorHandler";
import { VscePromptApi } from "./VscePromptApi";

const DSN_FILTER = /^(?![.])(?!.*[.]{2})[A-Za-z0-9@#$.*%]{1,44}(?<![.])$/;
const ARCHIVE_FILTERS = { [vscode.l10n.t("pax archives")]: ["pax", "z"], [vscode.l10n.t("All files")]: ["*"] };

type RestoreOptions = Pick<backup.RestoreBackupRequest, "replace" | "catalog" | "rename">;

export interface TransferOptions {
    /**
     * Replace resources that exist on the system of the target profile
     */
    replace?: boolean;
    /**
     * Suggested names on the system of the target profile. The key is the data set name or the z/OS Unix path of a resource.
     */
    rename?: Record<string, string>;
}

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
        const rename = await BackupRestore.promptForRename(profile.name!);
        if (rename == null) {
            return;
        }

        const count = await this.run(profile, vscode.l10n.t("Restoring {0}", localUri.fsPath), "Restore", async (options) => {
            const client = await SshClientCache.inst.connect(profile);
            const restoreOptions = { ...options, ...BackupRestore.getRestoreOptions(rename), replace: replaceChoice !== noLabel };
            return (await BackupUtils.restoreFromFile(client, localUri.fsPath, restoreOptions)).resourceCount;
        });
        if (count != null) {
            await Gui.showMessage(vscode.l10n.t("Restore of {0} resource(s) completed with profile {1}", count, profile.name!));
        }
    }

    /**
     * Moves or copies the resources of the nodes to the system of the target profile.
     * The archive goes from one system to the other as a stream. No local file is written.
     * The user can change the names that the resources get on the system of the target profile.
     * @returns true if the restore on the system of the target profile completed
     */
    public async transfer(nodes: IZoweTreeNode[], targetProfile: imperative.IProfileLoaded, options: TransferOptions = {}): Promise<boolean> {
        const sourceProfile = await this.getProfile(nodes);
        if (sourceProfile == null) {
            return false;
        }
        if (targetProfile?.type !== ZosUssProfile.type) {
            await Gui.errorMessage(vscode.l10n.t("Backup and restore are available only for SSH profiles."));
            return false;
        }
        // A member gives the name of its data set, and a move must not delete the full data set
        if (nodes.some((item) => item.contextValue?.startsWith("member"))) {
            await Gui.errorMessage(vscode.l10n.t("Select data sets, not members."));
            return false;
        }
        const resources = [...new Set(nodes.map((item) => BackupRestore.getResource(item)))];

        const moveLabel = vscode.l10n.t("Move");
        const copyLabel = vscode.l10n.t("Copy");
        const choice = await Gui.warningMessage(
            vscode.l10n.t(
                "Move {0} resource(s) from {1} to {2}? A move deletes the resources from {1}. Select Copy to keep them.",
                resources.length,
                sourceProfile.name!,
                targetProfile.name!
            ),
            { items: [moveLabel, copyLabel], vsCodeOpts: { modal: true } }
        );
        if (choice == null) {
            return false;
        }
        // Show the names that differ. For one resource, always show the name so that the user can change it.
        const suggested = resources
            .map((resource) => [resource, options.rename?.[resource] ?? resource])
            .filter(([oldName, newName]) => oldName !== newName || resources.length === 1);
        const rename = await BackupRestore.promptForRename(targetProfile.name!, suggested.map((pair) => pair.join("=")).join(", "));
        if (rename == null) {
            return false;
        }

        const title = vscode.l10n.t("Transferring {0} resource(s) from {1} to {2}", resources.length, sourceProfile.name!, targetProfile.name!);
        let source: ZSshClient | undefined;
        const count = await this.run(sourceProfile, title, "Transfer", async (jobOptions) => {
            source = await SshClientCache.inst.connect(sourceProfile);
            const target = await SshClientCache.inst.connect(targetProfile);
            return BackupRestore.transferArchive(source, target, resources, jobOptions, {
                ...BackupRestore.getRestoreOptions(rename),
                replace: options.replace === true,
            });
        });
        if (count == null || source == null) {
            return false;
        }
        if (choice !== moveLabel) {
            // Do not wait for the user to close the message, because the caller refreshes the trees
            void Gui.showMessage(vscode.l10n.t("Copied {0} resource(s) to profile {1}", count, targetProfile.name!));
            return true;
        }

        // Delete a resource only after the restore of all the resources completed
        let deleted = 0;
        for (const resource of resources) {
            try {
                if (resource.startsWith("/")) {
                    await source.uss.deleteFile({ fspath: resource, recursive: true });
                } else if (nodes.some((item) => item.contextValue?.startsWith("vsam") && BackupRestore.getResource(item) === resource)) {
                    await source.ds.deleteVsam({ dsname: resource });
                } else {
                    await source.ds.deleteDataset({ dsname: resource });
                }
                deleted++;
            } catch (err) {
                imperative.Logger.getAppLogger().error(`Delete of ${resource} failed for profile ${sourceProfile.name}: ${(err as Error).message}`);
                await SshErrorHandler.getInstance().handleError(err as Error, ZoweExplorerApiType.All, "Transfer");
            }
        }
        void Gui.showMessage(
            deleted === resources.length
                ? vscode.l10n.t("Moved {0} resource(s) to profile {1}", count, targetProfile.name!)
                : vscode.l10n.t(
                      "Copied {0} resource(s) to profile {1}. {2} resource(s) were not deleted from profile {3}.",
                      count,
                      targetProfile.name!,
                      resources.length - deleted,
                      sourceProfile.name!
                  )
        );
        return true;
    }

    /**
     * Backs up the resources on the source system, sends the archive to the target system as a stream, and restores it.
     * The temporary archives on the two systems are always deleted.
     * @returns The number of resources that were restored
     */
    private static async transferArchive(
        source: ZSshClient,
        target: ZSshClient,
        resources: string[],
        options: BackupTransferOptions,
        restoreOptions: RestoreOptions
    ): Promise<number> {
        const { progressCallback, ...jobOptions } = options;
        const sourceFile = `/tmp/zowex-backup-${randomUUID()}.pax`;
        const targetFile = `/tmp/zowex-backup-${randomUUID()}.pax`;
        try {
            const archive = await source.backup.create({ resources, file: sourceFile, ...jobOptions });
            // Create the file first so that only its owner can read the archive
            await target.uss.createFile({ fspath: targetFile, permissions: "600" });
            const pipe = new PassThrough();
            // If one side fails before its stream starts, the other side must not wait for data
            const stopOnError = (err: Error): never => {
                pipe.destroy(err);
                throw err;
            };
            const results = await Promise.allSettled([
                source.uss.readFile({ fspath: archive.file, encoding: "binary", stream: () => pipe }, progressCallback).catch(stopOnError),
                target.uss.writeFile({ fspath: targetFile, encoding: "binary", stream: () => pipe }).catch(stopOnError),
            ]);
            const failure = results.find((result) => result.status === "rejected");
            if (failure != null) {
                throw failure.reason;
            }
            return (await target.backup.restore({ file: targetFile, ...jobOptions, ...restoreOptions })).resourceCount;
        } finally {
            // The file does not exist if the operation failed before the server created it
            await source.uss.deleteFile({ fspath: sourceFile }).catch(() => undefined);
            await target.uss.deleteFile({ fspath: targetFile }).catch(() => undefined);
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

    /**
     * Gets the restore options: the new names, and the catalog from the settings.
     */
    private static getRestoreOptions(rename: string[]): RestoreOptions {
        const catalog = vscode.workspace.getConfiguration("zowe.zowex.backup").get<string>("catalog")?.trim();
        return { ...(catalog ? { catalog } : {}), ...(rename.length > 0 ? { rename } : {}) };
    }

    /**
     * Prompts for the new names of the restored resources.
     * @returns The "OLD=NEW" items that change a name, or undefined if the user cancelled
     */
    private static async promptForRename(profileName: string, value = ""): Promise<string[] | undefined> {
        const parse = (input: string): string[][] =>
            input
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean)
                .map((item) => (item.includes("=") ? [item.slice(0, item.indexOf("=")).trim(), item.slice(item.indexOf("=") + 1).trim()] : [item]));
        const isValid = ([oldName, newName]: string[]): boolean =>
            newName != null &&
            (oldName.startsWith("/")
                ? newName.startsWith("/") && oldName.length > 1 && newName.length > 1
                : [oldName, newName].every((name) => DSN_FILTER.test(name)));
        const input = await Gui.showInputBox({
            title: vscode.l10n.t("Names on {0}", profileName),
            prompt: vscode.l10n.t("Press Enter to keep the names. To change names, enter OLD=NEW items. Separate the items with commas."),
            placeHolder: "HLQ.DATA.SET=NEWHLQ.DATA.SET, HLQ.APP.**=NEWHLQ.APP.**, /u/ibmuser/project=/u/ibmuser/copy",
            value,
            // Select the new name of the first item
            valueSelection: value.includes("=") ? [value.indexOf("=") + 1, value.includes(",") ? value.indexOf(",") : value.length] : undefined,
            ignoreFocusOut: true,
            validateInput: (text) =>
                parse(text).every(isValid)
                    ? undefined
                    : vscode.l10n.t("Enter OLD=NEW items. Use two data set names or filters, or two absolute z/OS Unix paths."),
        });
        return input == null
            ? undefined
            : parse(input)
                  .filter(([oldName, newName]) => oldName !== newName)
                  .map((pair) => pair.join("="));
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
