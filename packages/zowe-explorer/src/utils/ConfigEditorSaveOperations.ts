/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 * SPDX-License-Identifier: EPL-2.0
 * Copyright Contributors to the Zowe Project.
 */

import { createHash } from "crypto";
import * as vscode from "vscode";
import type { Config, IConfigLayer } from "@zowe/imperative";
import { FsAbstractUtils, Gui, ZoweScheme } from "@zowe/zowe-explorer-api";
import { ConfigUtils } from "./ConfigUtils";
import { ConfigChangeHandlers } from "./ConfigChangeHandlers";
import { ConfigEditorProfileOperations } from "./ConfigEditorProfileOperations";
import { ConfigEditorPathUtils } from "./ConfigEditorPathUtils";
import { FavoritePersistenceUtils } from "./FavoritePersistenceUtils";
import { ProfileRenameGuard } from "./ProfileRenameGuard";
import { Constants } from "../configuration/Constants";
import { SettingsConfig } from "../configuration/SettingsConfig";
import { Profiles } from "../configuration/Profiles";
import { ZoweLogger } from "../tools/ZoweLogger";
import type { ChangeEntry, ProfileRenameEntry, SaveChangesMessage } from "./ConfigTypes";

class ConfigEditorSaveCancelled extends Error {}

export class ConfigEditorSaveOperations {
    public static revision(contents: Uint8Array): string {
        return createHash("sha256").update(contents).digest("hex");
    }

    public static async readRevision(configPath: string): Promise<string> {
        return this.revision(await vscode.workspace.fs.readFile(vscode.Uri.file(configPath)));
    }

    /** One in-memory edit followed by recoverable layer commits. No writes during validation. */
    public async save(message: SaveChangesMessage, areSecureValuesAllowed: () => Promise<boolean>): Promise<boolean> {
        try {
            await this.saveChanges(message, areSecureValuesAllowed);
            return true;
        } catch (error) {
            if (!(error instanceof ConfigEditorSaveCancelled)) {
                throw error;
            }
            return false;
        }
    }

    private async saveChanges(message: SaveChangesMessage, areSecureValuesAllowed: () => Promise<boolean>): Promise<void> {
        const operations = new ConfigEditorProfileOperations();
        const grouped = ConfigUtils.parseConfigChanges({
            changes: message.changes ?? [],
            deletions: message.deletions ?? [],
            defaultsChanges: message.defaultsChanges ?? [],
            defaultsDeleteKeys: message.defaultsDeleteKeys ?? [],
        });
        const paths = new Set([
            ...grouped.map((group) => group.configPath),
            ...(message.profileOrders ?? []).map((order) => order.configPath),
            ...(message.renames ?? []).map((rename) => rename.configPath),
            ...(message.otherChanges ?? []).map((change) => change.configPath),
        ]);
        const contentsByPath = new Map<string, Uint8Array>();
        for (const configPath of new Set([
            ...paths,
            ...(message.changes ?? []).flatMap((change) => (change.secureSource ? [change.secureSource.configPath] : [])),
        ])) {
            const contents = await this.confirmOverwriteIfChanged(configPath, message.revisions?.[configPath]);
            contentsByPath.set(configPath, contents);
        }
        const profInfo = await ConfigUtils.createProfileInfoAndLoad();
        const config = profInfo.getTeamConfig();
        if (config.api.secure.loadFailed) {
            throw new Error("Secure storage could not be loaded. Your changes have not been saved.");
        }
        const originals = new Map<string, { layer: IConfigLayer; contents: Uint8Array }>();
        for (const configPath of paths) {
            ConfigChangeHandlers.activateLayerIfNeeded(config, configPath);
            const layer = config.api.layers.get();
            originals.set(configPath, { layer, contents: contentsByPath.get(configPath) });
        }

        // Capture credentials before renames/deletions can change their source location.
        const changes: ChangeEntry[] = [];
        for (const change of message.changes ?? []) {
            if (!change.secureSource) {
                changes.push({ ...change });
                continue;
            }
            const source = change.secureSource;
            ConfigChangeHandlers.activateLayerIfNeeded(config, source.configPath);
            await this.assertUnchanged(source.configPath, ConfigEditorSaveOperations.revision(contentsByPath.get(source.configPath)));
            const profilePath = ConfigEditorPathUtils.constructNestedProfilePath(source.profileKey);
            const sourceProperties = config.api.layers.get().properties;
            if (!this.getValue(sourceProperties, profilePath)) {
                throw new Error("A source profile is unavailable. Your changes have not been saved.");
            }
            const value = this.getValue(sourceProperties, `${profilePath}.properties.${source.propertyKey}`);
            // A secure declaration may have no stored value. Keep the copied secure array,
            // but omit the webview placeholder rather than creating an empty credential.
            if (value === undefined) {
                continue;
            }
            changes.push({ ...change, value: value as string, secure: true });
        }
        if (changes.some((change) => change.secure) && !(await areSecureValuesAllowed())) {
            throw new Error("Secure storage is unavailable. Your changes have not been saved.");
        }
        const renames = operations.stageProfileRenames(message.renames ?? [], profInfo);
        const updated = operations.updateProfileChangesForRenames({ ...message, changes }, message.renames ?? []);
        await ConfigChangeHandlers.stageChanges(updated, config, areSecureValuesAllowed);
        await ConfigChangeHandlers.handleAutostoreToggle(message.otherChanges ?? [], config);

        for (const order of message.profileOrders ?? []) {
            const { user, global } = originals.get(order.configPath).layer;
            config.api.layers.activate(user, global);
            operations.stageProfileOrder(config.layerActive().properties.profiles, order);
        }

        if (renames.length) await this.confirmRenameReferences(renames);
        await ProfileRenameGuard.run(
            renames,
            () => this.commitLayers(config, originals),
            async () => {
                // A refresh failure must not invite a retry of an already committed save.
                try {
                    await FavoritePersistenceUtils.applyProfileRenameToStoredTreePersistence(renames);
                    await Profiles.getInstance().refresh();
                    await FavoritePersistenceUtils.rebuildSessionNodesAfterProfileRename(renames);
                    await FavoritePersistenceUtils.rebuildFavoritesTreesFromPersistence(renames);
                } catch {
                    ZoweLogger.warn("Configuration saved, but Explorer profile references could not be refreshed.");
                }
            }
        );
    }

    private async confirmRenameReferences(renames: ProfileRenameEntry[]): Promise<void> {
        const affected = new Map<string, string>();
        const matches = (name: string): boolean => {
            const target = ConfigEditorPathUtils.getRenamedProfileKey(name, renames);
            if (target === name) return false;
            affected.set(name, target);
            return true;
        };
        const usesRenamedProfile = (uri: vscode.Uri): boolean =>
            (uri.scheme === ZoweScheme.DS || uri.scheme === ZoweScheme.USS) && matches(FsAbstractUtils.getInfoForUri(uri).profileName);

        const folders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => usesRenamedProfile(folder.uri));
        const documents = vscode.workspace.textDocuments.filter((doc) => usesRenamedProfile(doc.uri));
        const rules = SettingsConfig.getDirectValue<{ profile?: string }[]>(Constants.SETTINGS_READ_ONLY_RULES);
        const ruleCount = Array.isArray(rules) ? rules.filter((rule) => typeof rule?.profile === "string" && matches(rule.profile)).length : 0;
        if (!affected.size) return;

        const dirty = documents.find((doc) => doc.isDirty);
        if (dirty) {
            throw new Error(
                vscode.l10n.t(
                    "Save or close unsaved files for profile '{0}' before renaming it.",
                    FsAbstractUtils.getInfoForUri(dirty.uri).profileName
                )
            );
        }

        const details = [Array.from(affected, ([name, target]) => `${name} → ${target}`).join("\n")];
        if (folders.length) {
            details.push(
                vscode.l10n.t({
                    message: "Remove and re-add these workspace folders using the new profile name.\n{0}",
                    args: [folders.map((folder) => folder.name).join("\n")],
                    comment: ["Names of the affected workspace folders, one per line"],
                })
            );
        }
        if (documents.length) details.push(vscode.l10n.t("Reopen affected files ({0}) using the new profile name before editing.", documents.length));
        if (ruleCount)
            details.push(
                vscode.l10n.t("Update the affected rules ({0}) in zowe.readOnly.rules. They will no longer apply to the renamed profile.", ruleCount)
            );
        const proceed = vscode.l10n.t("Rename Anyway");
        const choice = await Gui.warningMessage(vscode.l10n.t("Continue renaming without updating these references?"), {
            items: [proceed],
            vsCodeOpts: { modal: true, detail: details.join("\n\n") },
        });
        if (choice !== proceed) throw new ConfigEditorSaveCancelled();
    }

    private async commitLayers(config: Config, originals: Map<string, { layer: IConfigLayer; contents: Uint8Array }>): Promise<void> {
        const attempted: string[] = [];
        const committedRevisions = new Map<string, string>();
        try {
            for (const [configPath, original] of originals) {
                const contents = await this.confirmOverwriteIfChanged(configPath, ConfigEditorSaveOperations.revision(original.contents));
                if (ConfigEditorSaveOperations.revision(contents) !== ConfigEditorSaveOperations.revision(original.contents)) {
                    // An explicitly approved overwrite must still roll back to the latest external version.
                    const latestConfig = (await ConfigUtils.createProfileInfoAndLoad()).getTeamConfig();
                    ConfigChangeHandlers.activateLayerIfNeeded(latestConfig, configPath);
                    original.layer = latestConfig.api.layers.get();
                    original.contents = contents;
                    await this.assertUnchanged(configPath, ConfigEditorSaveOperations.revision(contents));
                }
                ConfigChangeHandlers.activateLayerIfNeeded(config, configPath);
                attempted.push(configPath); // save may update the vault before a file write fails
                await ConfigUtils.saveConfig(config);
                committedRevisions.set(configPath, await ConfigEditorSaveOperations.readRevision(configPath));
            }
        } catch (error) {
            const failedRestores: string[] = [];
            for (const configPath of attempted.reverse()) {
                const original = originals.get(configPath);
                try {
                    // Do not undo a later edit made by another writer while this save was running.
                    const committedRevision = committedRevisions.get(configPath);
                    if (committedRevision) {
                        await this.assertUnchanged(configPath, committedRevision);
                    }
                    ConfigChangeHandlers.activateLayerIfNeeded(config, configPath);
                    config.api.layers.set(original.layer.properties);
                    await ConfigUtils.saveConfig(config);
                    await vscode.workspace.fs.writeFile(vscode.Uri.file(configPath), original.contents);
                } catch {
                    failedRestores.push(configPath);
                }
            }
            if (failedRestores.length > 0) {
                throw new Error(`Save failed and could not restore these files: ${failedRestores.join(", ")}. Check these files before retrying.`);
            }
            if (error instanceof ConfigEditorSaveCancelled) {
                throw error;
            }
            throw new Error("Save failed. The original configuration was restored.");
        }
    }

    private async confirmOverwriteIfChanged(configPath: string, revision: string | undefined): Promise<Uint8Array> {
        const contents = await vscode.workspace.fs.readFile(vscode.Uri.file(configPath));
        this.assertNoDirtyTextDocument(configPath);
        const currentRevision = ConfigEditorSaveOperations.revision(contents);
        if (currentRevision !== revision) {
            const saveAnyway = vscode.l10n.t("Save Anyway");
            const response = await Gui.warningMessage(
                vscode.l10n.t(
                    "This configuration file changed outside the configuration editor. Saving may overwrite external changes.\n{0}",
                    configPath
                ),
                { items: [saveAnyway], vsCodeOpts: { modal: true } }
            );
            if (response !== saveAnyway) {
                throw new ConfigEditorSaveCancelled();
            }
            // Approval applies only to the version shown in the confirmation.
            await this.assertUnchanged(configPath, currentRevision);
        }
        return contents;
    }

    private assertNoDirtyTextDocument(configPath: string): void {
        if (vscode.workspace.textDocuments.some((doc) => doc.uri.fsPath === configPath && doc.isDirty)) {
            throw new Error(vscode.l10n.t("Configuration changed outside this editor: {0}. Save any text edits before retrying.", configPath));
        }
    }

    private async assertUnchanged(configPath: string, revision: string | undefined): Promise<void> {
        this.assertNoDirtyTextDocument(configPath);
        if (!revision || revision !== (await ConfigEditorSaveOperations.readRevision(configPath))) {
            throw new Error(
                `Configuration changed outside this editor: ${configPath}. ` +
                    "Save any text edits, then refresh the configuration editor before retrying."
            );
        }
    }

    private getValue(root: unknown, key: string): unknown {
        return key
            .split(".")
            .reduce<unknown>((value, part) => (value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined), root);
    }
}
