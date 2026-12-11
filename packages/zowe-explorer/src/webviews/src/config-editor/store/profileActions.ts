/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 * SPDX-License-Identifier: EPL-2.0
 * Copyright Contributors to the Zowe Project.
 */

import { handleRenameProfile, handleDeleteProfile, handleProfileSelection, handleNavigateToSource } from "../handlers/profileHandlers";
import { findProfile } from "../utils/configUtils";
import { getEffectiveProfileKeys } from "../utils/profileConflicts";
import { getAllQualifiedProfileKeys } from "../utils/profileRenames";
import { orderedProfileNames, canReorder, profileLeaf, profileParent } from "../utils/profileOrder";
import { getProfileType } from "../utils/profileUtils";
import { createProfileUtils } from "./profileUtils";
import { createPropertyActions } from "./propertyActions";
import { createUtilityHelpers } from "./utilityHelpers";
import type { EditorRuntime } from "./types";

export type ProfileHandlerContext = EditorRuntime &
    Pick<ReturnType<typeof createProfileUtils>, "formatPendingChanges" | "getAvailableProfilesForConfig"> &
    Pick<ReturnType<typeof createUtilityHelpers>, "extractPendingProfiles">;

export function createProfileActions(state: EditorRuntime) {
    const context: ProfileHandlerContext = {
        ...state,
        ...createProfileUtils(state),
        extractPendingProfiles: createUtilityHelpers(state).extractPendingProfiles,
    };
    return {
        reorderProfile: (source: string, target: string, position: "before" | "after") => {
            const config = state.selectedTab === null ? undefined : state.configurations[state.selectedTab];
            if (!config || (state.configEditorSettings.profileSortOrder ?? "natural") !== "natural" || !canReorder(source, target)) return;
            const { configPath } = config;
            const parentKey = profileParent(source);
            const renames = state.renames[configPath] ?? {};
            const root = config.properties.profiles;
            const siblings = parentKey ? findProfile(root, parentKey)?.profiles : root;
            // Renames can bring a sibling in from elsewhere. An ordinary drop needs only its own parent.
            const saved = Object.keys(renames).length
                ? getAllQualifiedProfileKeys(root)
                : Object.keys(siblings ?? {}).map((name) => (parentKey ? parentKey + "." + name : name));
            const baseline = getEffectiveProfileKeys(
                saved,
                Object.keys(context.extractPendingProfiles(configPath)),
                renames,
                state.deletions[configPath]
            )
                .filter((key) => profileParent(key) === parentKey)
                .map(profileLeaf);
            const previous = state.profileOrders.find((order) => order.configPath === configPath && order.parentKey === parentKey);
            const names = previous ? orderedProfileNames(baseline, previous.names) : [...baseline];
            const from = names.indexOf(profileLeaf(source));
            const to = names.indexOf(profileLeaf(target));
            if (from < 0 || to < 0) return;
            const insert = to + Number(position === "after") - Number(from < to);
            if (from === insert) return;
            names.splice(from, 1);
            names.splice(insert, 0, profileLeaf(source));
            const orders = state.profileOrders.filter((order) => order !== previous);
            // A reparented profile is appended by the SDK when saved. Keep its explicitly chosen slot.
            const hasIncomingMove = Object.entries(renames).some(
                ([from, to]) => profileParent(to) === parentKey && profileParent(from) !== parentKey
            );
            if (hasIncomingMove || names.some((name, index) => name !== baseline[index])) {
                orders.push({ configPath, parentKey, names });
            }
            state.setProfileOrders(orders);
        },
        openRenameProfile: () => {
            state.setPendingProfileDeletion(null);
            state.setRenameProfileModalOpen(true);
        },
        handleRenameProfile: (profileKey: string, newKey: string, isDragDrop = false) => handleRenameProfile(profileKey, newKey, isDragDrop, context),
        confirmDeleteProfile: (profileKey: string) => {
            handleDeleteProfile(profileKey, context);
            state.setPendingProfileDeletion(null);
        },
        handleDeleteProfile: (profileKey: string) => state.setPendingProfileDeletion(profileKey),
        handleProfileSelection: (profileKey: string) => {
            state.setPendingProfileDeletion(null);
            state.setPendingPropertyDeletion(null);
            handleProfileSelection(profileKey, context);
        },
        handleNavigateToSource: (jsonLoc: string, osLoc?: string[]) => handleNavigateToSource(context)(jsonLoc, osLoc),
        handleSetAsDefault: (profileKey: string) => {
            state.setPendingProfileDeletion(null);
            const type = getProfileType({ profileKey, ...state });
            const config = state.selectedTab === null ? undefined : state.configurations[state.selectedTab];
            if (!type || !config) return;
            // Same change tracking as the Defaults dropdown: a value equal to the saved one stages nothing.
            createPropertyActions(state).handleDefaultsChange(type, profileKey);
        },
    };
}
