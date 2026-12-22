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

import type { Config, IConfig, ProfileInfo } from "@zowe/imperative";
import { ZoweLogger } from "../tools/ZoweLogger";
import type { ConfigMoveAPI } from "../webviews/src/config-editor/types";
import { updateDefaultsAfterRename } from "../webviews/src/config-editor/utils/moveUtils";
import { getEffectiveProfileKeys, resolveProfileDestination, resolveProfileKey } from "../webviews/src/config-editor/utils/profileConflicts";
import { orderedProfileNames, type ProfileOrder } from "../webviews/src/config-editor/utils/profileOrder";
import { ConfigUtils } from "./ConfigUtils";
import { ConfigEditorPathUtils } from "./ConfigEditorPathUtils";
import type {
    LayerChangesPayload,
    ChangeEntry,
    NestedProfilesMap,
    PendingChangesByConfig,
    ProfileRenameEntry,
    ProfileTreeNode,
    RenameMapByConfig,
} from "./ConfigTypes";

export type ValidateProfileNameOptions = {
    profileName: string;
    rootProfile: string;
    configPath: string;
    profiles: NestedProfilesMap;
    pendingChanges: PendingChangesByConfig;
    renames: RenameMapByConfig;
};

export class ConfigEditorProfileOperations {
    /** Property names that must never appear as a profile segment (mirrors Imperative's UNSAFE_PROP_NAMES). */
    private static readonly RESERVED_PROFILE_SEGMENTS = ["__proto__", "constructor", "prototype"];

    /**
     * Validates if a profile name is available for creation
     */
    public validateProfileName(options: ValidateProfileNameOptions): { isValid: boolean; message?: string } {
        const { profileName, rootProfile, configPath, profiles, pendingChanges, renames } = options;
        if (!profileName.trim()) {
            return { isValid: true };
        }

        // Enforce Imperative's own constraint here as well: the webview validates characters, but
        // drag-and-drop renames reach the config without passing through any UI validation.
        const unsafeSegment = profileName
            .trim()
            .split(".")
            .find((segment) => segment.length === 0 || ConfigEditorProfileOperations.RESERVED_PROFILE_SEGMENTS.includes(segment));
        if (unsafeSegment !== undefined) {
            return {
                isValid: false,
                message: "Profile names may not be empty, contain consecutive dots, or use the names __proto__, constructor, or prototype",
            };
        }

        const newProfileKey = rootProfile === "root" ? profileName.trim() : `${rootProfile}.${profileName.trim()}`;
        const result = resolveProfileDestination({
            proposedKey: newProfileKey,
            profileKeys: getEffectiveProfileKeys(
                Object.keys(ConfigUtils.flattenProfiles(profiles)),
                Object.values(pendingChanges[configPath] || {}).flatMap((entry) => (entry.profile ? [entry.profile] : [])),
                renames[configPath] || {}
            ),
            onConflict: "reject",
        });
        return result.status === "conflict" ? { isValid: false, message: result.message } : { isValid: true };
    }

    /**
     * Checks if a profile rename would create a circular reference
     */
    public wouldCreateCircularReference(originalKey: string, newKey: string): boolean {
        if (!newKey.startsWith(originalKey + ".")) {
            return false;
        }
        const childPart = newKey.substring(originalKey.length + 1);
        if (childPart.includes(originalKey)) {
            return true;
        }

        const childParts = childPart.split(".");
        for (const part of childParts) {
            if (part === originalKey) {
                return true;
            }
        }

        return false;
    }

    /**
     * Checks if a rename operation is creating a nested profile structure
     */
    public isNestedProfileCreation(originalKey: string, newKey: string): boolean {
        // 1. The new key starts with the original key + "."
        // 2. The original key is a single-level profile (no dots)
        return newKey.startsWith(originalKey + ".") && !originalKey.includes(".");
    }

    /**
     * Creates a nested profile structure when renaming a profile to create a parent-child relationship
     */
    public createNestedProfileStructure(configMoveAPI: ConfigMoveAPI, originalPath: string, newPath: string): void {
        const originalProfile = configMoveAPI.get(originalPath);
        if (!originalProfile) {
            throw new Error(`Source profile not found at path: ${originalPath}`);
        }

        // The vacated path becomes a new parent. Keep the complete source subtree,
        // including credentials and their secure declarations, only at its destination.
        configMoveAPI.set(originalPath, {});
        configMoveAPI.set(newPath, originalProfile);
    }

    /**
     * Redacts secure values from profile data
     */
    public redactSecureValues(knownArgs: unknown): unknown {
        if (!knownArgs || typeof knownArgs !== "object") {
            return knownArgs;
        }

        // Handle array case
        if (Array.isArray(knownArgs)) {
            return knownArgs.map((item: unknown) => {
                if (item && typeof item === "object" && "secure" in item && item.secure === true) {
                    const redactedItem = { ...item };

                    if ("argValue" in redactedItem && redactedItem.argValue != null) {
                        redactedItem.argValue = "REDACTED";
                    } else if ("value" in redactedItem && redactedItem.value != null) {
                        redactedItem.value = "REDACTED";
                    }

                    return redactedItem;
                } else {
                    return this.redactSecureValues(item);
                }
            });
        }

        const redacted = { ...knownArgs };
        for (const [key, value] of Object.entries(redacted)) {
            if (value && typeof value === "object") {
                if ("secure" in value && value.secure === true) {
                    const redactedValue = { ...value };

                    if ("argValue" in redactedValue && redactedValue.argValue != null) {
                        redactedValue.argValue = "REDACTED";
                    } else if ("value" in redactedValue && redactedValue.value != null) {
                        redactedValue.value = "REDACTED";
                    }

                    redacted[key] = redactedValue;
                } else {
                    redacted[key] = this.redactSecureValues(value);
                }
            }
        }
        return redacted;
    }

    /** Validate independent identities and order moves before reusing their vacated paths. */
    public prepareRenamesForProcessing(renames: ProfileRenameEntry[]): ProfileRenameEntry[] {
        const unique = new Map<string, ProfileRenameEntry>();
        const targets = new Map<string, ProfileRenameEntry>();
        for (const rename of renames) {
            const source = JSON.stringify([rename.configPath, rename.originalKey]);
            const target = JSON.stringify([rename.configPath, rename.newKey.toLowerCase()]);
            const priorSource = unique.get(source);
            const priorTarget = targets.get(target);
            if ((priorSource && priorSource.newKey !== rename.newKey) || (priorTarget && priorTarget.originalKey !== rename.originalKey)) {
                throw new Error(`Conflicting profile renames target '${rename.newKey}'`);
            }
            unique.set(source, rename);
            targets.set(target, rename);
        }
        const remaining = [...unique.values()].filter((rename) => rename.originalKey !== rename.newKey);
        const result: ProfileRenameEntry[] = [];
        const applied = new Map<string, Record<string, string>>();
        const dependsOn = (rename: ProfileRenameEntry, other: ProfileRenameEntry): boolean => {
            if (rename === other || rename.configPath !== other.configPath) return false;
            const childOfOther = rename.originalKey.startsWith(other.originalKey + ".");
            const otherChild = other.originalKey.startsWith(rename.originalKey + ".");
            // Extract a child first when it will become the moved parent's destination ancestor.
            if (otherChild) return rename.newKey.startsWith(other.newKey + ".");
            if (childOfOther) return !other.newKey.startsWith(rename.newKey + ".");
            // Vacate a saved source before another independent profile reuses its path.
            if (rename.newKey === other.originalKey || rename.newKey.startsWith(other.originalKey + ".")) return true;
            return rename.newKey.startsWith(other.newKey + ".");
        };
        while (remaining.length) {
            const index = remaining.findIndex((rename) => !remaining.some((other) => dependsOn(rename, other)));
            if (index === -1) throw new Error("Profile renames contain a circular dependency");
            const [rename] = remaining.splice(index, 1);
            const configRenames = applied.get(rename.configPath) || {};
            const originalKey = resolveProfileKey(rename.originalKey, configRenames);
            if (originalKey !== rename.newKey) result.push({ ...rename, originalKey });
            configRenames[rename.originalKey] = rename.newKey;
            applied.set(rename.configPath, configRenames);
        }
        return result;
    }

    /** Stage the entire rename batch before any configuration or credential writes. */
    public stageProfileRenames(renames: ProfileRenameEntry[], profInfo: ProfileInfo): ProfileRenameEntry[] {
        const staged: ProfileRenameEntry[] = [];
        for (const rename of this.prepareRenamesForProcessing(renames)) {
            if (this.stageSingleRename(rename, profInfo.getTeamConfig())) staged.push(rename);
        }
        return staged;
    }

    private stageSingleRename(rename: ProfileRenameEntry, teamConfig: Config): boolean {
        const originalPath = ConfigEditorPathUtils.constructNestedProfilePath(rename.originalKey);
        const newPath = ConfigEditorPathUtils.constructNestedProfilePath(rename.newKey);

        if (this.wouldCreateCircularReference(rename.originalKey, rename.newKey)) {
            throw new Error(`Cannot rename profile '${rename.originalKey}' to '${rename.newKey}': Would create circular reference`);
        }

        if (teamConfig.layerActive().path !== rename.configPath) {
            const targetLayer = teamConfig.layers.find((layer) => layer.path === rename.configPath);
            if (!targetLayer) {
                throw new Error(`Configuration layer not found for path: ${rename.configPath}`);
            }
            teamConfig.api.layers.activate(targetLayer.user, targetLayer.global);
        }

        const sourceParents = rename.originalKey.split(".");
        const targetParents = rename.newKey.split(".");
        if ([...sourceParents, ...targetParents].some((name) => ConfigEditorProfileOperations.RESERVED_PROFILE_SEGMENTS.includes(name))) {
            throw new Error("Invalid profile rename path");
        }
        const sourceName = sourceParents.pop();
        const targetName = targetParents.pop();
        const profiles = teamConfig.layerActive().properties.profiles;
        const siblings = sourceParents.reduce((group, name) => group?.[name]?.profiles, profiles);
        if (!siblings || !Object.prototype.hasOwnProperty.call(siblings, sourceName)) {
            // Pending changes for a newly created profile already target its effective name.
            return false;
        }
        this.validateProfileRename(profiles, rename);

        if (sourceParents.join(".") === targetParents.join(".")) {
            this.renameSibling(siblings, sourceName, targetName);
        } else if (this.isNestedProfileCreation(rename.originalKey, rename.newKey)) {
            this.createNestedProfileStructureDirectly(teamConfig, originalPath, newPath);
        } else {
            this.moveProfileDirectly(teamConfig, originalPath, newPath);
        }

        this.updateDefaultsAfterRename(teamConfig, rename);
        return true;
    }

    public stageProfileOrder(profiles: IConfig["profiles"], { parentKey, names }: ProfileOrder): void {
        let siblings = profiles;
        for (const parent of parentKey ? parentKey.split(".") : []) {
            siblings = siblings && Object.prototype.hasOwnProperty.call(siblings, parent) ? siblings[parent].profiles : undefined;
        }
        // A later edit in this draft may have removed the group.
        if (!siblings) return;
        const current = Object.keys(siblings);
        const ordered = orderedProfileNames(current, names);
        // Keep the longest prefix already in relative order. Only the remaining keys need to be appended.
        let next = 0;
        for (const name of current) {
            if (name === ordered[next]) {
                next++;
            }
        }
        for (; next < ordered.length; next++) {
            this.reinsertSibling(siblings, ordered[next]);
        }
    }

    private reinsertSibling(siblings: NestedProfilesMap, name: string, newName = name): void {
        const descriptor = Object.getOwnPropertyDescriptor(siblings, name);
        delete siblings[name];
        Object.defineProperty(siblings, newName, descriptor);
    }

    private renameSibling(siblings: NestedProfilesMap, oldName: string, newName: string): void {
        // Object keys follow insertion order. Reinsert the suffix by reference so the renamed
        // key keeps its slot and even large subtrees stay intact.
        const names = Object.keys(siblings);
        for (let index = names.indexOf(oldName); index < names.length; index++) {
            const name = names[index];
            this.reinsertSibling(siblings, name, name === oldName ? newName : name);
        }
        // Imperative's JSONC parser stores comments on the parent keyed by their position and property name.
        for (const symbol of Object.getOwnPropertySymbols(siblings)) {
            const key = Symbol.keyFor(symbol) ?? "";
            const separator = key.indexOf(":");
            if (separator >= 0 && key.slice(separator + 1) === oldName) {
                const target = Symbol.for(key.slice(0, separator + 1) + newName);
                Object.defineProperty(siblings, target, Object.getOwnPropertyDescriptor(siblings, symbol));
                Reflect.deleteProperty(siblings, symbol);
            }
        }
    }

    private getProfileFromTeamConfig(teamConfig: Config, path: string): ProfileTreeNode | null {
        const currentLayer = teamConfig.api.layers.get();
        const profiles = currentLayer.properties.profiles as NestedProfilesMap | undefined;
        const profileKey = path.replace("profiles.", "");
        return this.findNestedProfile(profileKey, profiles);
    }

    private moveProfileDirectly(teamConfig: Config, sourcePath: string, targetPath: string): void {
        const sourceProfile = this.getProfileFromTeamConfig(teamConfig, sourcePath);
        if (!sourceProfile) {
            throw new Error(`Source profile not found at path: ${sourcePath}`);
        }

        const targetProfile = this.getProfileFromTeamConfig(teamConfig, targetPath);
        if (targetProfile) {
            throw new Error(`Target profile already exists at path: ${targetPath}`);
        }

        teamConfig.set(targetPath, sourceProfile as unknown, { parseString: true });
        teamConfig.delete(sourcePath);
    }

    private createTeamConfigAdapter(teamConfig: Config): ConfigMoveAPI {
        return {
            get: (path: string) => this.getProfileFromTeamConfig(teamConfig, path),
            set: (path: string, value: unknown) => teamConfig.set(path, value, { parseString: true }),
            delete: (path: string) => teamConfig.delete(path),
        };
    }

    private createNestedProfileStructureDirectly(teamConfig: Config, originalPath: string, newPath: string): void {
        const configAdapter = this.createTeamConfigAdapter(teamConfig);
        this.createNestedProfileStructure(configAdapter, originalPath, newPath);
    }

    private findNestedProfile(key: string, profilesObj: NestedProfilesMap | ProfileTreeNode | null | undefined): ProfileTreeNode | null {
        const parts = key.split(".");
        let current: unknown = profilesObj;

        for (let i = 0; i < parts.length; i++) {
            const part = parts[i];

            if (part === "profiles") {
                continue;
            }

            const cur = current as Record<string, unknown>;
            if (!cur || cur[part] === undefined) {
                return null;
            }
            current = cur[part];

            if (i === parts.length - 1) {
                return current as ProfileTreeNode;
            }

            if (current && typeof current === "object" && current !== null && "profiles" in current) {
                current = (current as ProfileTreeNode).profiles;
            } else if (i < parts.length - 1) {
                return null;
            }
        }
        return current as ProfileTreeNode | null;
    }

    private validateProfileRename(profiles: IConfig["profiles"], rename: ProfileRenameEntry): void {
        const destination = rename.newKey.toLowerCase().split(".");
        // Follow only branches matching the destination, including legacy profiles that differ in case.
        const isOccupied = (siblings: IConfig["profiles"], depth: number, prefix: string): boolean =>
            Object.keys(siblings).some((name) => {
                const key = prefix + name;
                if (name.toLowerCase() !== destination[depth] || key === rename.originalKey) {
                    return false;
                }
                return depth === destination.length - 1 || isOccupied(siblings[name].profiles ?? {}, depth + 1, key + ".");
            });
        if (isOccupied(profiles, 0, "")) {
            throw new Error(`Cannot rename profile '${rename.originalKey}' to '${rename.newKey}': Profile '${rename.newKey}' already exists`);
        }
    }

    private updateDefaultsAfterRename(teamConfig: Config, rename: { originalKey: string; newKey: string }): void {
        updateDefaultsAfterRename(
            () => teamConfig.layerActive(),
            rename.originalKey,
            rename.newKey,
            (updatedDefaults) => teamConfig.set("defaults", updatedDefaults, { parseString: true })
        );
    }

    /**
     * Updates profile changes to use new profile names before processing
     * This prevents duplicate profiles by ensuring changes target the correct names
     */
    public updateProfileChangesForRenames(message: LayerChangesPayload, renames: ProfileRenameEntry[]): LayerChangesPayload {
        if (message.profilePathsAreEffective || !renames || renames.length === 0) {
            return message;
        }

        const mapsByConfig = new Map<string, Map<string, { oldKey: string; newKey: string; configPath: string }>>();
        for (const rename of renames) {
            let map = mapsByConfig.get(rename.configPath);
            if (!map) {
                map = new Map();
                mapsByConfig.set(rename.configPath, map);
            }
            map.set(rename.originalKey, { oldKey: rename.originalKey, newKey: rename.newKey, configPath: rename.configPath });
        }
        const update = (change: ChangeEntry): ChangeEntry => {
            const map = mapsByConfig.get(change.configPath);
            if (!map) {
                return change;
            }
            const updated = {
                ...change,
                ...(change.profile && { profile: ConfigEditorPathUtils.getNewProfilePath(change.profile, change.configPath, map) }),
            };
            return ConfigEditorPathUtils.updateChangePath(
                ConfigEditorPathUtils.updateChangeKey(updated, change.configPath, map),
                change.configPath,
                map
            ) as ChangeEntry;
        };
        return {
            ...message,
            ...(message.changes && { changes: message.changes.map(update) }),
            ...(message.deletions && { deletions: message.deletions.map(update) }),
        };
    }

    /**
     * Simulates a batch of profile renames against an in-memory team config (no disk writes),
     * used to compute merged/effective properties as if the renames had already been applied.
     */
    public simulateProfileRenames(renames: ProfileRenameEntry[], teamConfig: Config): void {
        if (!renames || renames.length === 0) {
            return;
        }

        if (!teamConfig) {
            ZoweLogger.warn("Cannot simulate profile renames: teamConfig is null or undefined");
            return;
        }

        for (const rename of this.prepareRenamesForProcessing(renames)) {
            try {
                this.stageSingleRename(rename, teamConfig);
            } catch {
                // An incomplete draft can fail validation; previews keep processing other renames.
                continue;
            }
        }
    }
}
