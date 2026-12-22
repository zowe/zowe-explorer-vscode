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

import { IZoweTreeNode, PersistenceSchemaEnum } from "@zowe/zowe-explorer-api";
import { Definitions } from "../configuration/Definitions";
import { Profiles } from "../configuration/Profiles";
import { ZoweLocalStorage } from "../tools/ZoweLocalStorage";
import { ZoweLogger } from "../tools/ZoweLogger";
import { SharedTreeProviders } from "../trees/shared/SharedTreeProviders";
import { ConfigEditorPathUtils } from "./ConfigEditorPathUtils";
import type { ProfileRenameEntry } from "./ConfigTypes";
import { rebaseProfileKey } from "../webviews/src/config-editor/utils/profileConflicts";

const FAVORITES_SCHEMAS = [PersistenceSchemaEnum.Dataset, PersistenceSchemaEnum.USS, PersistenceSchemaEnum.Job] as const;

export class FavoritePersistenceUtils {
    /**
     * Rewrites one persisted favorite line when its bracketed profile key matches a completed profile rename.
     * Format: {@code [profileName]: label{context}}
     */
    public static rewriteFavoriteLine(line: string, rename: ProfileRenameEntry): string {
        const closingSquareBracket = line.indexOf("]");
        if (!line.startsWith("[") || closingSquareBracket === -1) {
            return line;
        }
        const profileName = line.substring(1, closingSquareBracket);
        const newProfileName = rebaseProfileKey(profileName, rename.originalKey, rename.newKey);
        return `[${newProfileName}]${line.substring(closingSquareBracket + 1)}`;
    }

    /** Persist each tree once, without exposing intermediate names from a multi-step move. */
    public static async applyProfileRenameToStoredTreePersistence(renames: ProfileRenameEntry[]): Promise<void> {
        // ZowePersistentFilters.addFileHistory stores uppercase profile keys.
        const historyRenames = renames.map(({ originalKey, newKey, configPath }) => ({
            originalKey: originalKey.toUpperCase(),
            newKey: newKey.toUpperCase(),
            configPath,
        }));
        for (const schema of FAVORITES_SCHEMAS) {
            const settings = ZoweLocalStorage.getValue<Definitions.ZowePersistentFilter>(schema);
            if (!settings?.persistence) {
                continue;
            }
            const updated = { ...settings };
            let changed = false;
            for (const field of ["sessions", ...Definitions.favoriteFields, "fileHistory"] as const) {
                const entries = settings[field];
                if (!entries?.length) continue;
                const steps = field === "fileHistory" ? historyRenames : renames;
                updated[field] = entries.map((entry) => {
                    const next =
                        field === "sessions"
                            ? ConfigEditorPathUtils.getRenamedProfileKey(entry, steps)
                            : steps.reduce((line, rename) => this.rewriteFavoriteLine(line, rename), entry);
                    if (next !== entry) changed = true;
                    return next;
                });
            }
            if (changed) {
                await ZoweLocalStorage.setValue(schema, updated, ZoweLocalStorage.isPersistenceKeyInWorkspace(schema));
            }
        }
    }

    /**
     * Rebuilds in-memory favorites from persistence so tree labels match renamed profiles.
     */
    public static async rebuildFavoritesTreesFromPersistence(renames: ProfileRenameEntry[]): Promise<void> {
        const trees = [SharedTreeProviders.ds, SharedTreeProviders.uss, SharedTreeProviders.job].filter(Boolean);
        for (const tree of trees) {
            if (!tree.refreshFavorites) continue;
            // Keep unrelated nodes and their children available while renamed favorites load.
            tree.mFavorites = tree.mFavorites.filter((node) => {
                const name = node.label.toString().trim();
                return ConfigEditorPathUtils.getRenamedProfileKey(name, renames) === name;
            });
            await tree.refreshFavorites();
            tree.refreshElement(tree.mFavoriteSession);
        }
    }

    /**
     * Drops session nodes whose profile name changed, then re-adds them so labels, profiles, and URIs match the new name.
     */
    public static async rebuildSessionNodesAfterProfileRename(renames: ProfileRenameEntry[]): Promise<void> {
        const trees = [SharedTreeProviders.ds, SharedTreeProviders.uss, SharedTreeProviders.job].filter(Boolean);
        const profiles = Profiles.getInstance();
        for (const tree of trees) {
            tree.reloadSessionsFromPersistence?.();
            const sessionNodes = tree.mSessionNodes.filter((n: IZoweTreeNode) => n !== tree.mFavoriteSession);
            const newNamesToAdd: string[] = [];
            const nodesToRemove: IZoweTreeNode[] = [];
            for (const node of sessionNodes) {
                const name = node.getProfileName?.() ?? String(node.label).trim();
                const newName = ConfigEditorPathUtils.getRenamedProfileKey(name, renames);
                if (newName !== name) {
                    nodesToRemove.push(node);
                    newNamesToAdd.push(newName);
                }
            }
            if (nodesToRemove.length === 0) {
                continue;
            }
            for (const node of nodesToRemove) {
                tree.mSessionNodes = tree.mSessionNodes.filter((n) => n !== node);
            }
            for (const newName of newNamesToAdd) {
                try {
                    const loaded = profiles.loadNamedProfile(newName.trim());
                    await tree.addSingleSession(loaded);
                } catch {
                    ZoweLogger.warn(`Could not reload session tree node for renamed profile "${newName}".`);
                }
            }
            tree.refresh();
        }
    }
}
