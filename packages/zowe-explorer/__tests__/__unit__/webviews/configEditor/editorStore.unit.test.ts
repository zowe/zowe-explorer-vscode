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

import { describe, expect, it, vi } from "vitest";
import type { Configuration } from "../../../../src/webviews/src/config-editor/types";
import { createEditorConfig, createEditorLayer } from "../../../__mocks__/mockCreators/configEditor";
import { ConfigEditorProfileOperations } from "../../../../src/utils/ConfigEditorProfileOperations";
import { ConfigChangeHandlers } from "../../../../src/utils/ConfigChangeHandlers";
import type { LayerChangesPayload } from "../../../../src/utils/ConfigTypes";
import { getProfileType } from "../../../../src/webviews/src/config-editor/utils/profileTypeResolution";
import { createEditorStore } from "../../../../src/webviews/src/config-editor/store/editorStore";

function makeEditor() {
    const team: Configuration = {
        configPath: "/mock/team.json",
        secure: [],
        properties: { profiles: { base: { type: "base", properties: { host: "original" } } }, defaults: { base: "base" } },
    };
    const store = createEditorStore({ postMessage: vi.fn() });
    store.setState({ configurations: [team], selectedTab: 0, selectedProfileKey: "base" });
    return { store, team };
}

describe("editorStore", () => {
    it.each(["custom.key", ".key", "key.", ".", "", "   "])("rejects invalid property key %j in the profile wizard", (key) => {
        const { store } = makeEditor();
        store.setState({ wizardNewPropertyKey: key, wizardNewPropertyValue: "value", wizardNewPropertySecure: true });

        store.getState().handleWizardAddProperty();

        expect(store.getState().wizardProperties).toEqual([]);
        expect(store.getState().wizardNewPropertyKey).toBe(key);
    });

    it.each(["custom.key", ".key", "key.", ".", "", "   "])("rejects invalid property key %j in Add Property", (key) => {
        const { store } = makeEditor();
        store.getState().openAddProfileModalAtPath(["profiles", "base", "properties"], key, "value");
        store.setState({
            isSecure: true,
        });

        store.getState().handleAddNewProfileKey();

        expect(store.getState().pendingChanges).toEqual({});
        expect(store.getState().newProfileModalOpen).toBe(true);
        expect(store.getState().newProfileKey).toBe(key);
    });

    it.each([false, true])("adds a valid custom property through the wizard (secure: %j)", (secure) => {
        const { store } = makeEditor();
        store.setState({ wizardNewPropertyKey: "custom-key_1", wizardNewPropertyValue: "example.com", wizardNewPropertySecure: secure });

        store.getState().handleWizardAddProperty();

        expect(store.getState().wizardProperties).toEqual([{ key: "custom-key_1", value: "example.com", secure }]);
    });

    it.each([false, true])("adds a valid custom property through Add Property (secure: %j)", (secure) => {
        const { store, team } = makeEditor();
        store.getState().openAddProfileModalAtPath(["profiles", "base", "properties"], "custom-key_1", "example.com");
        store.setState({
            isSecure: secure,
        });

        store.getState().handleAddNewProfileKey();

        expect(store.getState().pendingChanges[team.configPath]["profiles.base.properties.custom-key_1"]).toMatchObject({
            value: "example.com",
            secure,
        });
        expect(store.getState().newProfileModalOpen).toBe(false);
    });

    it("stages a property against the file captured at dialog open after layers and selection change", () => {
        const { store, team } = makeEditor();
        store.getState().openAddProfileModalAtPath(["profiles", "base", "properties"], "port", "443");
        store.setState({
            configurations: [{ ...team, configPath: "/mock/user.json" }, team],
            selectedTab: 0,
            selectedProfileKey: null,
            schemaValidations: { [team.configPath]: { validDefaults: ["base"], propertySchema: { base: { port: { type: "number" } } } } },
        });

        store.getState().handleAddNewProfileKey();

        expect(store.getState().pendingChanges).toEqual({
            [team.configPath]: { "profiles.base.properties.port": { value: 443, path: ["port"], profile: "base", secure: false } },
        });
        expect(store.getState().newProfileModalOpen).toBe(false);
    });

    it.each(["missing layer", "missing profile", "deleted profile"])("keeps Add Property open with its input when targeting a %s", (target) => {
        const { store, team } = makeEditor();
        store.getState().openAddProfileModalAtPath(["profiles", "base", "properties"], "port", "443");
        if (target === "missing layer") store.setState({ configurations: [], selectedTab: null });
        if (target === "missing profile") store.setState({ configurations: [{ ...team, properties: { profiles: {} } }] });
        if (target === "deleted profile") store.getState().confirmDeleteProfile("base");
        const before = store.getState();

        expect(() => store.getState().handleAddNewProfileKey()).not.toThrow();

        expect(store.getState().pendingChanges).toBe(before.pendingChanges);
        expect(store.getState().undoStack).toBe(before.undoStack);
        expect(store.getState()).toMatchObject({ newProfileModalOpen: true, newProfileKey: "port", newProfileValue: "443" });
    });

    it.each(["renamed", "pending"])("allows adding a property to a %s profile", (kind) => {
        const { store, team } = makeEditor();
        if (kind === "renamed") store.getState().handleRenameProfile("base", "target");
        else {
            store.setState({ wizardProfileName: "target", wizardRootProfile: "root" });
            store.getState().handleWizardCreateProfile();
        }
        store.getState().openAddProfileModalAtPath(["profiles", "target", "properties"], "custom", "value");

        store.getState().handleAddNewProfileKey();

        expect(store.getState().pendingChanges[team.configPath]["profiles.target.properties.custom"].value).toBe("value");
        expect(store.getState().newProfileModalOpen).toBe(false);
    });

    it("pins the target file when overriding an inherited property", () => {
        const { store, team } = makeEditor();
        store.getState().handleUnlinkMergedProperty("host", "profiles.base.properties.host");
        store.getState().setNewProfileValue("overridden");
        store.setState({ configurations: [{ ...team, configPath: "/mock/user.json" }, team], selectedTab: 0 });

        store.getState().handleAddNewProfileKey();

        expect(store.getState().pendingChanges[team.configPath]["profiles.base.properties.host"].value).toBe("overridden");
        expect(store.getState().newProfileModalOpen).toBe(false);
    });

    it("keeps search and type filters isolated between editor instances", () => {
        const first = createEditorStore();
        const second = createEditorStore();
        first.getState().setProfileSearchTerm("nested");
        first.getState().setProfileFilterType("zosmf");

        expect(first.getState()).toMatchObject({ profileSearchTerm: "nested", profileFilterType: "zosmf" });
        expect(second.getState()).toMatchObject({ profileSearchTerm: "", profileFilterType: null });
    });

    it("clears search without losing the active type filter", () => {
        const store = createEditorStore();
        store.getState().setProfileSearchTerm("nested");
        store.getState().setProfileFilterType("zosmf");
        store.getState().setProfileSearchTerm("");

        expect(store.getState()).toMatchObject({ profileSearchTerm: "", profileFilterType: "zosmf" });
    });

    it("supports existing React-style updater callbacks using the latest state", () => {
        const store = createEditorStore();
        const { setProfileSearchTerm, setProfileFilterType } = store.getState();
        setProfileSearchTerm("nested");
        setProfileSearchTerm((previous) => `${previous}.child1`);
        setProfileFilterType("zosmf");
        setProfileFilterType((previous) => (previous === "zosmf" ? "ssh" : null));

        expect(store.getState()).toMatchObject({ profileSearchTerm: "nested.child1", profileFilterType: "ssh" });
    });

    it("lets existing refresh handlers reset filters through stable actions", () => {
        const store = createEditorStore();
        const { setProfileSearchTerm, setProfileFilterType } = store.getState();
        setProfileSearchTerm("nested");
        setProfileFilterType("zosmf");
        setProfileSearchTerm("");
        setProfileFilterType(null);

        expect(store.getState()).toMatchObject({ profileSearchTerm: "", profileFilterType: null });
        expect(store.getState().setProfileSearchTerm).toBe(setProfileSearchTerm);
        expect(store.getState().setProfileFilterType).toBe(setProfileFilterType);
    });
    it("publishes a compound edit once and restores every edited field with undo/redo", () => {
        const { store, team } = makeEditor();
        const notified = vi.fn();
        store.subscribe(notified);
        store.getState().transaction(() => {
            store
                .getState()
                .setPendingChanges({ [team.configPath]: { "profiles.base.properties.host": { value: "changed", path: ["host"], profile: "base" } } });
            store.getState().setPendingDefaults({ [team.configPath]: { base: { value: "other", path: ["defaults", "base"] } } });
        });
        expect(notified).toHaveBeenCalledTimes(1);
        expect(store.getState().undoStack).toHaveLength(1);
        store.getState().undo();
        expect(store.getState()).toMatchObject({ pendingChanges: {}, pendingDefaults: {} });
        store.getState().redo();
        expect(store.getState().pendingChanges[team.configPath]["profiles.base.properties.host"].value).toBe("changed");
        expect(store.getState().pendingDefaults[team.configPath].base.value).toBe("other");
    });

    it("discards an interrupted transaction without notifying subscribers", () => {
        const { store } = makeEditor();
        const before = store.getState();
        const notified = vi.fn();
        store.subscribe(notified);
        expect(() =>
            store.getState().transaction(() => {
                store.getState().setPendingDefaults({ file: { base: { value: "changed", path: ["base"] } } });
                throw new Error("interrupted edit");
            })
        ).toThrow("interrupted edit");
        expect(store.getState()).toBe(before);
        expect(notified).not.toHaveBeenCalled();
    });

    it("reads the latest configuration even when an action was retained before loading it", () => {
        const store = createEditorStore();
        const change = store.getState().handleChange;
        const { team } = makeEditor();
        store.setState({ configurations: [team], selectedTab: 0, selectedProfileKey: "base" });
        change("profiles.base.properties.host", "changed");
        expect(store.getState().pendingChanges[team.configPath]["profiles.base.properties.host"].value).toBe("changed");
        change("profiles.base.properties.host", "original");
        expect(store.getState().hasPendingChanges()).toBe(false);
    });

    it("persists preferences through the host without creating undo entries", () => {
        const { store } = makeEditor();
        store.getState().setViewModeWithStorage("flat");
        expect(store.getState().configEditorSettings.viewMode).toBe("flat");
        expect(store.getState().vscodeApi.postMessage).toHaveBeenCalledWith({
            command: "SET_LOCAL_STORAGE_VALUE",
            key: "zowe.configEditor.settings",
            value: expect.objectContaining({ viewMode: "flat" }),
        });
        expect(store.getState().undoStack).toHaveLength(0);
    });

    it("renames a profile and its defaults as one undoable operation", () => {
        const { store, team } = makeEditor();
        expect(store.getState().handleRenameProfile("base", "renamed")).toBe(true);
        expect(store.getState().selectedProfileKey).toBe("renamed");
        expect(store.getState().renames[team.configPath]).toMatchObject({ base: "renamed" });
        expect(store.getState().pendingDefaults[team.configPath].base.value).toBe("renamed");
        expect(store.getState().undoStack).toHaveLength(1);
        store.getState().undo();
        expect(store.getState()).toMatchObject({ renames: {}, pendingDefaults: {} });
    });

    it.each(["base", "base.child"])("keeps %s selected when its profile tree is moved", (selectedProfile) => {
        const { store, team } = makeEditor();
        team.properties.profiles.base.profiles = { child: { type: "zosmf", properties: { host: "child-host" } } };
        team.properties.profiles.target = { type: "base", properties: {} };
        store.getState().handleProfileSelection(selectedProfile);
        const notified = vi.fn();
        store.subscribe(notified);

        expect(store.getState().handleRenameProfile("base", "target.base", true)).toBe(true);
        expect(notified).toHaveBeenCalledTimes(1);
        expect(store.getState().selectedProfileKey).toBe(`target.${selectedProfile}`);
        expect(store.getState().selectedProfilesByConfig[team.configPath]).toBe(`target.${selectedProfile}`);
        expect(store.getState().expandedNodesByConfig[team.configPath].has("target")).toBe(true);
    });

    it("preserves identities, edits and defaults through vacated-name reuse, preview and staging", async () => {
        const { store, team } = makeEditor();
        team.properties.profiles.other = { type: "ssh", properties: { host: "second" } };
        store.getState().handleChange("profiles.base.properties.host", "first edit");
        store.getState().handleRenameProfile("base", "moved");
        store.getState().handleProfileSelection("other");
        store.getState().handleChange("profiles.other.properties.host", "second edit");
        expect(store.getState().handleRenameProfile("other", "base")).toBe(true);
        expect(store.getState().renames[team.configPath]).toEqual({ base: "moved", other: "base" });
        expect(store.getState().getAvailableProfiles()).toEqual(["root", "moved", "base"]);
        expect(getProfileType({ ...store.getState(), profileKey: "base" })).toBe("ssh");
        store.getState().copyProfile("base", false);
        expect(store.getState().profileClipboard?.profiles.base).toMatchObject({ type: "ssh", properties: { host: "second edit" } });
        const draft = store.getState().formatPendingChanges();
        expect(draft.profilePathsAreEffective).toBe(true);
        expect(draft.changes.find((entry) => entry.profile === "base")?.value).toBe("second edit");
        const operations = new ConfigEditorProfileOperations();
        for (const mode of ["preview", "stage"]) {
            const memory = createEditorConfig([createEditorLayer({ properties: structuredClone(team.properties) })]);
            if (mode === "preview") operations.simulateProfileRenames(draft.renames, memory.config);
            else operations.stageProfileRenames(draft.renames, memory.profileInfo);
            await ConfigChangeHandlers.stageChanges(
                operations.updateProfileChangesForRenames(draft as unknown as LayerChangesPayload, draft.renames),
                memory.config
            );
            expect(memory.config.layers[0].properties).toMatchObject({
                profiles: { moved: { type: "base", properties: { host: "first edit" } }, base: { type: "ssh", properties: { host: "second edit" } } },
                defaults: { base: "moved" },
            });
            expect(memory.config.layers[0].properties.profiles).not.toHaveProperty("other");
            expect(memory.save).not.toHaveBeenCalled();
        }
    });

    it.each(["preview", "stage"])("preserves credentials and descendants when nesting under a reused name during %s", async (mode) => {
        const { store, team } = makeEditor();
        team.properties.profiles.base.secure = ["password"];
        team.properties.profiles.base.profiles = { child: { type: "zosmf", properties: { port: 443 } } };
        team.properties.defaults.zosmf = "base.child";
        const loadedProfile = { ...structuredClone(team.properties.profiles.base), properties: { host: "original", password: "synthetic" } };

        expect(store.getState().handleRenameProfile("base", "moved")).toBe(true);
        store.setState({ wizardProfileName: "base", wizardSelectedType: "ssh", wizardProperties: [] });
        store.getState().handleWizardCreateProfile();
        expect(store.getState().handleRenameProfile("moved", "base.moved", true)).toBe(true);

        const draft = store.getState().formatPendingChanges();
        const memory = createEditorConfig([
            createEditorLayer({ properties: { ...structuredClone(team.properties), profiles: { base: loadedProfile } } }),
        ]);
        const originalProfile = structuredClone(loadedProfile);
        const operations = new ConfigEditorProfileOperations();
        if (mode === "preview") operations.simulateProfileRenames(draft.renames, memory.config);
        else operations.stageProfileRenames(draft.renames, memory.profileInfo);
        await ConfigChangeHandlers.stageChanges(draft as unknown as LayerChangesPayload, memory.config);

        expect(memory.config.layers[0].properties.profiles.base).toEqual({ type: "ssh", profiles: { moved: originalProfile } });
        expect(memory.config.layers[0].properties.defaults).toEqual({ base: "base.moved", zosmf: "base.moved.child" });
        expect(memory.save).not.toHaveBeenCalled();
    });

    it.each([
        ["base", "other", "base", "other"],
        ["base.child", "other", "base", "other"],
        ["base", "other", "other", undefined],
        ["base", undefined, "base", undefined],
    ] as const)("uses the effective default after changing %s to %s and deleting %s", async (savedDefault, pendingDefault, deleted, expected) => {
        const { store, team } = makeEditor();
        team.properties.profiles.base.profiles = { child: { type: "base" } };
        team.properties.profiles.other = { type: "base" };
        team.properties.defaults.base = savedDefault;
        if (pendingDefault !== undefined) store.getState().handleDefaultsChange("base", pendingDefault);
        store.getState().confirmDeleteProfile(deleted);

        const memory = createEditorConfig([createEditorLayer({ properties: structuredClone(team.properties) })]);
        await ConfigChangeHandlers.stageChanges(store.getState().formatPendingChanges() as unknown as LayerChangesPayload, memory.config);
        expect(memory.config.layers[0].properties.defaults.base).toBe(expected);
    });
    it("drops the pending default when Set as Default returns to the saved value", () => {
        const { store, team } = makeEditor();
        team.properties.profiles.other = { type: "base" };

        store.getState().handleSetAsDefault("other");
        expect(store.getState().pendingDefaults[team.configPath]?.base?.value).toBe("other");

        store.getState().handleSetAsDefault("base");
        expect(store.getState().pendingDefaults).toEqual({});
        expect(store.getState().hasPendingChanges()).toBe(false);
    });

    it("stages the same pending default from Set as Default and from the Defaults dropdown", () => {
        const viaMenu = makeEditor();
        const viaDropdown = makeEditor();
        for (const { team } of [viaMenu, viaDropdown]) team.properties.profiles.other = { type: "base" };

        viaMenu.store.getState().handleSetAsDefault("other");
        viaDropdown.store.getState().handleDefaultsChange("base", "other");

        expect(viaMenu.store.getState().pendingDefaults).toEqual(viaDropdown.store.getState().pendingDefaults);
    });

    it("moves a new profile independently after reusing a saved profile's old name", () => {
        const { store, team } = makeEditor();
        store.getState().handleRenameProfile("base", "moved");
        store.setState({ wizardProfileName: "base", wizardSelectedType: "ssh", wizardProperties: [{ key: "host", value: "new host" }] });
        store.getState().handleWizardCreateProfile();
        expect(store.getState().selectedProfileKey).toBe("base");
        expect(store.getState().handleRenameProfile("base", "created")).toBe(true);
        expect(store.getState().renames[team.configPath]).toEqual({ base: "moved" });
        expect(store.getState().getAvailableProfiles()).toEqual(["root", "moved", "created"]);
        expect(store.getState().pendingChanges[team.configPath]["profiles.created.properties.host"].value).toBe("new host");
    });

    it("rejects a conflict without modifying the draft or history", () => {
        const { store, team } = makeEditor();
        team.properties.profiles.other = { type: "ssh" };
        const before = store.getState();
        expect(store.getState().handleRenameProfile("base", "OTHER")).toBe(false);
        expect(store.getState().renames).toEqual(before.renames);
        expect(store.getState().pendingChanges).toEqual(before.pendingChanges);
        expect(store.getState().undoStack).toHaveLength(0);
    });

    it.each([null, "group"])("keeps a cut profile in its current location when pasted into %s", (parent) => {
        const { store, team } = makeEditor();
        const source = parent ? "group.base" : "base";
        if (parent) team.properties.profiles = { group: { profiles: team.properties.profiles } };
        store.getState().copyProfile(source, true);
        store.getState().pasteProfile(parent);
        expect(store.getState().renames).toEqual({});
        expect(store.getState().pendingChanges).toEqual({});
        expect(store.getState().undoStack).toHaveLength(0);
        expect(store.getState().profileClipboard?.type).toBe("cut");
    });

    it("clears a cancelled move when no other edits remain", () => {
        const { store } = makeEditor();
        store.getState().handleRenameProfile("base", "renamed", true);
        store.getState().handleRenameProfile("renamed", "base");
        expect(store.getState()).toMatchObject({ renames: {}, pendingChanges: {}, pendingDefaults: {} });
        expect(store.getState().hasPendingChanges()).toBe(false);
    });

    it("cancels a move and keeps a renamed child, selection and pending edits attached", () => {
        const { store, team } = makeEditor();
        team.properties.profiles.base.profiles = { child: { type: "zosmf" } };
        store.getState().handleRenameProfile("base", "renamed");
        store.getState().handleRenameProfile("renamed.child", "renamed.other");
        store.getState().handleProfileSelection("renamed.other");
        store.getState().handleChange("profiles.renamed.profiles.other.properties.host", "child edit");
        expect(store.getState().handleRenameProfile("renamed", "base")).toBe(true);
        expect(store.getState().renames[team.configPath]).toEqual({ "base.child": "base.other" });
        expect(store.getState().selectedProfileKey).toBe("base.other");
        expect(store.getState().pendingChanges[team.configPath]["profiles.base.profiles.other.properties.host"].value).toBe("child edit");
    });

    it("creates a wizard profile with one history entry and resets the wizard session", () => {
        const { store, team } = makeEditor();
        store.setState({
            wizardModalOpen: true,
            wizardProfileName: "created",
            wizardSelectedType: "base",
            wizardProperties: [{ key: "host", value: "wizard-host" }],
        });
        store.getState().handleWizardCreateProfile();
        expect(store.getState()).toMatchObject({ wizardModalOpen: false, wizardProfileName: "", selectedProfileKey: "created" });
        expect(store.getState().pendingChanges[team.configPath]["profiles.created.properties.host"].value).toBe("wizard-host");
        expect(store.getState().undoStack).toHaveLength(1);
        store.getState().undo();
        expect(store.getState().pendingChanges).toEqual({});
    });

    it("requests and cancels profile deletion without edits, then confirms it as one undoable action", () => {
        const { store, team } = makeEditor();
        store.getState().handleProfileSelection("base");
        const { handleDeleteProfile, confirmDeleteProfile, setPendingProfileDeletion } = store.getState();

        handleDeleteProfile("base");
        expect(store.getState().pendingProfileDeletion).toBe("base");
        expect(store.getState().hasPendingChanges()).toBe(false);
        expect(store.getState().undoStack).toHaveLength(0);

        setPendingProfileDeletion(null);
        expect(store.getState().pendingProfileDeletion).toBeNull();
        expect(store.getState().hasPendingChanges()).toBe(false);

        handleDeleteProfile("base");
        const notified = vi.fn();
        store.subscribe(notified);
        confirmDeleteProfile("base");
        expect(notified).toHaveBeenCalledTimes(1);
        expect(store.getState()).toMatchObject({ pendingProfileDeletion: null, selectedProfileKey: null });
        expect(store.getState().deletions[team.configPath]).toEqual(["profiles.base"]);
        expect(store.getState().pendingDefaults[team.configPath].base.value).toBe("");
        expect(store.getState().undoStack).toHaveLength(1);

        store.getState().undo();
        expect(store.getState()).toMatchObject({ deletions: {}, pendingDefaults: {} });
        expect(store.getState().hasPendingChanges()).toBe(false);
    });

    it("retains immutable deletion snapshots so undo restores preexisting draft edits", () => {
        const { store, team } = makeEditor();
        const pendingChanges = { [team.configPath]: { "profiles.base.properties.host": { value: "edited", path: ["host"], profile: "base" } } };
        const deletions = { [team.configPath]: ["profiles.old"] };
        store.setState({ pendingChanges, deletions });
        store.getState().confirmDeleteProfile("base");
        expect(deletions[team.configPath]).toEqual(["profiles.old"]);
        expect(pendingChanges[team.configPath]["profiles.base.properties.host"].value).toBe("edited");
        store.getState().undo();
        expect(store.getState().pendingChanges).toEqual(pendingChanges);
        expect(store.getState().deletions).toEqual(deletions);
    });

    it("cuts and pastes across files atomically, including source defaults and undo", () => {
        const { store, team } = makeEditor();
        team.properties = {
            profiles: {
                container: {
                    type: "base",
                    properties: { host: "parent-host" },
                    profiles: { leaf: { type: "zosmf", properties: { host: "leaf-host" } } },
                },
            },
            defaults: { base: "container", zosmf: "container.leaf" },
        };
        const user: Configuration = {
            configPath: "/mock/user.json",
            secure: [],
            properties: { profiles: { target: { type: "base", properties: {} } }, defaults: {} },
        };
        store.setState({ configurations: [team, user], selectedProfileKey: "container" });
        store.getState().copyProfile("container", true);
        expect(store.getState().undoStack).toHaveLength(0);
        store.getState().handleTabChange(1);
        const notified = vi.fn();
        store.subscribe(notified);
        store.getState().pasteProfile("target");
        expect(notified).toHaveBeenCalledTimes(1);
        expect(store.getState().pendingChanges[user.configPath]["profiles.target.profiles.container.profiles.leaf.properties.host"].value).toBe(
            "leaf-host"
        );
        expect(store.getState().deletions[team.configPath]).toContain("profiles.container");
        expect(store.getState().pendingDefaults[team.configPath].zosmf.value).toBe("");
        expect(store.getState().profileClipboard).toBeNull();
        expect(store.getState().undoStack).toHaveLength(1);
        store.getState().undo();
        expect(store.getState()).toMatchObject({ pendingChanges: {}, pendingDefaults: {}, deletions: {} });
        expect(team.properties.profiles.container.profiles.leaf.properties.host).toBe("leaf-host");
    });

    it("submits the latest draft while retaining its edits and history until acknowledged", () => {
        const { store, team } = makeEditor();
        store.getState().handleChange("profiles.base.properties.host", "changed");
        const pendingChanges = store.getState().pendingChanges;
        const undoStack = store.getState().undoStack;
        const save = store.getState().handleSave;
        save();
        expect(store.getState().vscodeApi.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                command: "SAVE_CHANGES",
                saveRequestId: 1,
                changes: expect.arrayContaining([expect.objectContaining({ configPath: team.configPath, value: "changed" })]),
            })
        );
        expect(store.getState()).toMatchObject({ isSaving: true, saveModalOpen: true, pendingSaveRequestId: 1 });
        expect(store.getState().pendingChanges).toBe(pendingChanges);
        expect(store.getState().undoStack).toBe(undoStack);
        save();
        store.getState().handleRefresh();
        store.getState().undo();
        store.getState().handleChange("profiles.base.properties.host", "edit while saving");
        expect(store.getState().vscodeApi.postMessage).toHaveBeenCalledTimes(1);
        expect(store.getState().pendingChanges).toBe(pendingChanges);
        expect(store.getState().undoStack).toBe(undoStack);
    });

    it("opens the add property modal in edit mode when a key is provided", () => {
        const { store } = makeEditor();
        store.getState().openAddProfileModalAtPath(["profiles", "base", "properties"], "authOrder", "basic");
        expect(store.getState()).toMatchObject({
            newProfileModalOpen: true,
            newProfileKey: "authOrder",
            newProfileValue: "basic",
            newProfileKeyPath: ["profiles", "base", "properties"],
            focusValueInput: true,
        });
    });

    it("opens the add property modal in add mode when no key is provided", () => {
        const { store } = makeEditor();
        store.setState({ focusValueInput: true });
        store.getState().openAddProfileModalAtPath(["profiles", "base", "properties"]);
        expect(store.getState()).toMatchObject({
            newProfileModalOpen: true,
            newProfileKey: "",
            newProfileValue: "",
            focusValueInput: false,
        });
    });

    it("adds property when adding new schema or custom property key", () => {
        const { store, team } = makeEditor();
        store.getState().openAddProfileModalAtPath(["profiles", "base", "properties"]);
        store.setState({
            newProfileKey: "customProp",
            newProfileValue: "customValue",
        });
        store.getState().handleAddNewProfileKey();
        expect(store.getState().pendingChanges[team.configPath]["profiles.base.properties.customProp"].value).toBe("customValue");
    });

    it("overwrites an existing property when the same key is re-added in profile wizard", () => {
        const store = createEditorStore();
        store.setState({
            wizardProperties: [
                { key: "host", value: "example.com", secure: false },
                { key: "port", value: 443, secure: false },
            ],
            wizardNewPropertyKey: "host",
            wizardNewPropertyValue: "other.com",
            wizardNewPropertySecure: true,
        });
        store.getState().handleWizardAddProperty();
        const properties = store.getState().wizardProperties;
        expect(properties).toHaveLength(2);
        expect(properties[0]).toMatchObject({ key: "host", value: "other.com", secure: true });
        expect(properties[1]).toMatchObject({ key: "port", value: 443 });
        expect(store.getState().wizardNewPropertyKey).toBe("");
    });

    it("trims the key when adding a property in profile wizard", () => {
        const store = createEditorStore();
        store.setState({ wizardProperties: [], wizardNewPropertyKey: "  host  ", wizardNewPropertyValue: "example.com" });
        store.getState().handleWizardAddProperty();
        expect(store.getState().wizardProperties).toMatchObject([{ key: "host", value: "example.com" }]);
    });

    it("ignores an empty key in profile wizard", () => {
        const store = createEditorStore();
        store.setState({ wizardProperties: [], wizardNewPropertyKey: "   ", wizardNewPropertyValue: "x" });
        store.getState().handleWizardAddProperty();
        expect(store.getState().wizardProperties).toHaveLength(0);
    });

    it("adds new property key in profile wizard", () => {
        const store = createEditorStore();
        store.setState({
            wizardProperties: [{ key: "host", value: "example.com", secure: false }],
            wizardNewPropertyKey: "port",
            wizardNewPropertyValue: "443",
        });
        store.getState().handleWizardAddProperty();
        expect(store.getState().wizardProperties).toHaveLength(2);
        expect(store.getState().wizardProperties[1]).toMatchObject({ key: "port", value: "443" });
    });
});
