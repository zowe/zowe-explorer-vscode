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

import { it, vi } from "vitest";
import * as vscode from "vscode";
import type { IConfigLayer } from "@zowe/imperative";
import { Gui, ZoweScheme } from "@zowe/zowe-explorer-api";
import { SettingsConfig } from "../../../../src/configuration/SettingsConfig";
import { createEditorConfig, createEditorConfigWithVault } from "../../../__mocks__/mockCreators/configEditor";
import { ConfigEditorProfileOperations } from "../../../../src/utils/ConfigEditorProfileOperations";
import { ConfigEditorSaveOperations } from "../../../../src/utils/ConfigEditorSaveOperations";
import { FavoritePersistenceUtils } from "../../../../src/utils/FavoritePersistenceUtils";
import { ProfileRenameGuard } from "../../../../src/utils/ProfileRenameGuard";
import { ConfigUtils } from "../../../../src/utils/ConfigUtils";
import { ConfigChangeHandlers } from "../../../../src/utils/ConfigChangeHandlers";
import { createEditorStore } from "../../../../src/webviews/src/config-editor/store/editorStore";
import type { SaveChangesMessage } from "../../../../src/utils/ConfigTypes";

vi.mock("../../../../src/tools/ZoweLogger", () => ({ ZoweLogger: { warn: vi.fn() } }));
vi.mock("../../../../src/configuration/Profiles", () => ({ Profiles: { getInstance: () => ({ refresh: vi.fn() }) } }));
vi.mock("../../../../src/utils/FavoritePersistenceUtils", () => ({
    FavoritePersistenceUtils: {
        applyProfileRenameToStoredTreePersistence: vi.fn(),
        rebuildSessionNodesAfterProfileRename: vi.fn(),
        rebuildFavoritesTreesFromPersistence: vi.fn(),
    },
}));
const { folders, documents } = vi.hoisted(() => ({
    folders: [] as vscode.WorkspaceFolder[],
    documents: [] as Pick<vscode.TextDocument, "uri" | "isDirty">[],
}));
vi.mock("vscode", async () => {
    const api = await import("../../../__mocks__/vscode");
    return {
        ...api,
        workspace: {
            ...api.workspace,
            fs: { readFile: vi.fn(), writeFile: vi.fn() },
            textDocuments: documents,
            workspaceFolders: folders,
            updateWorkspaceFolders: vi.fn(),
        },
    };
});

function setup(withVault = false, extraProfiles: IConfigLayer["properties"]["profiles"] = {}) {
    const layers: IConfigLayer[] = [
        {
            path: "/mock/team.json",
            user: false,
            global: false,
            exists: true,
            properties: {
                profiles: {
                    base: {
                        type: "base",
                        properties: { host: "original", password: "synthetic-credential" },
                        secure: ["password"],
                        profiles: { leaf: { type: "zosmf", properties: { host: "child" } } },
                    },
                    ...extraProfiles,
                },
                defaults: { base: "base", zosmf: "base.leaf" },
            },
        },
        { path: "/mock/user.json", user: true, global: false, exists: true, properties: { profiles: {}, defaults: {} } },
    ];
    const memory = withVault ? createEditorConfigWithVault(layers) : createEditorConfig(layers);
    const bytes = Buffer.from("synthetic file revision");
    vi.mocked(vscode.workspace.fs.readFile).mockResolvedValue(bytes);
    vi.mocked(vscode.workspace.fs.writeFile).mockResolvedValue(undefined);
    vi.spyOn(ConfigUtils, "createProfileInfoAndLoad").mockResolvedValue(memory.profileInfo);
    const configs = layers.map((layer) => {
        const properties = structuredClone(layer.properties);
        ConfigUtils.processProfilesRecursively(properties.profiles);
        return { configPath: layer.path, properties, secure: [], revision: ConfigEditorSaveOperations.revision(bytes) };
    });
    const store = createEditorStore({ postMessage: vi.fn() });
    store.setState({ configurations: configs, selectedTab: 0, selectedProfileKey: "base" });
    const payload = (): SaveChangesMessage =>
        ({
            command: "SAVE_CHANGES",
            ...store.getState().formatPendingChanges(),
            revisions: Object.fromEntries(configs.map((config) => [config.configPath, config.revision])),
        }) as SaveChangesMessage;
    const save = () => new ConfigEditorSaveOperations().save(payload(), async () => true);
    return { ...memory, store, configs, payload, commit: save };
}

describe("ConfigEditorSaveOperations", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
        vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue([]);
        folders.length = 0;
        documents.length = 0;
    });

    afterEach(() => vi.unstubAllEnvs());

    describe("profile references outside the Explorer trees", () => {
        it.each([ZoweScheme.DS, ZoweScheme.USS])("warns before committing a parent rename for a %s workspace folder", async (scheme) => {
            const { store, save, commit } = setup();
            folders.push({ name: "Custom folder name", index: 0, uri: vscode.Uri.from({ scheme, path: "/base.leaf/TEST", query: "readonly=true" }) });
            store.getState().handleRenameProfile("base", "renamed");

            await expect(commit()).resolves.toBe(false);
            expect(Gui.warningMessage).toHaveBeenCalledWith(expect.stringContaining("Continue renaming"), {
                items: ["Rename Anyway"],
                vsCodeOpts: { modal: true, detail: expect.stringContaining("base.leaf → renamed.leaf") },
            });
            expect(save).not.toHaveBeenCalled();
            expect(vscode.workspace.fs.writeFile).not.toHaveBeenCalled();
            expect(FavoritePersistenceUtils.applyProfileRenameToStoredTreePersistence).not.toHaveBeenCalled();
            expect(store.getState().hasPendingChanges()).toBe(true);
        });

        it("shows one warning for all matching resources and leaves them untouched after confirmation", async () => {
            const { store, commit, saved, configs } = setup();
            const folder = { name: "Custom", index: 0, uri: vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/base.leaf" }) };
            folders.push(folder);
            documents.push({ uri: vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/base.leaf/u/test" }), isDirty: false });
            const rules = [{ profile: "base.leaf", ds: "TEST.**" }];
            vi.mocked(SettingsConfig.getDirectValue).mockReturnValue(rules);
            vi.mocked(Gui.warningMessage).mockResolvedValue("Rename Anyway");
            store.getState().handleRenameProfile("base.leaf", "base.newleaf");

            await expect(commit()).resolves.toBe(true);
            expect(Gui.warningMessage).toHaveBeenCalledOnce();
            const detail = vi.mocked(Gui.warningMessage).mock.calls[0][1].vsCodeOpts.detail;
            expect(detail).toContain("Remove and re-add these workspace folders using the new profile name.\nCustom");
            expect(detail).toContain("Reopen affected files");
            expect(detail).toContain("zowe.readOnly.rules");
            expect(saved.get(configs[0].configPath).profiles.base.profiles.newleaf).toBeDefined();
            expect(vscode.workspace.updateWorkspaceFolders).not.toHaveBeenCalled();
            expect(documents[0].uri.path).toBe("/base.leaf/u/test");
            expect(rules[0].profile).toBe("base.leaf");
        });

        it.each([ZoweScheme.DS, ZoweScheme.USS])("prevents a rename while an affected %s file has unsaved edits", async (scheme) => {
            const { store, save, commit } = setup();
            documents.push({ uri: vscode.Uri.from({ scheme, path: "/base.leaf/TEST" }), isDirty: true });
            store.getState().handleRenameProfile("base", "renamed");
            await expect(commit()).rejects.toThrow("Save or close unsaved files");
            expect(save).not.toHaveBeenCalled();
            expect(Gui.warningMessage).not.toHaveBeenCalled();
        });

        it("ignores local files, unrelated profiles, global rules and similar profile names", async () => {
            const { store, commit } = setup();
            folders.push({ name: "[base] test", index: 0, uri: vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/base2/TEST" }) });
            documents.push(
                { uri: vscode.Uri.file("/base/TEST"), isDirty: true },
                { uri: vscode.Uri.from({ scheme: ZoweScheme.USS, path: "/other/base" }), isDirty: true }
            );
            vi.mocked(SettingsConfig.getDirectValue).mockReturnValue([{ ds: "*" }, { profile: "base2" }, null]);
            store.getState().handleRenameProfile("base", "renamed");
            await expect(commit()).resolves.toBe(true);
            expect(Gui.warningMessage).not.toHaveBeenCalled();
        });

        it("warns for an open member even when its data set is outside the workspace", async () => {
            const { store, commit } = setup();
            documents.push({ uri: vscode.Uri.from({ scheme: ZoweScheme.DS, path: "/base.leaf/TEST.PDS/MEM1" }), isDirty: false });
            store.getState().handleRenameProfile("base", "renamed");
            await expect(commit()).resolves.toBe(false);
            expect(Gui.warningMessage).toHaveBeenCalledOnce();
        });

        it("detects a profile-specific rule even with no open files or folders", async () => {
            const { store, commit, save } = setup();
            vi.mocked(SettingsConfig.getDirectValue).mockReturnValue([{ profile: "base.leaf" }]);
            store.getState().handleRenameProfile("base", "renamed");
            await expect(commit()).resolves.toBe(false);
            expect(Gui.warningMessage).toHaveBeenCalledOnce();
            expect(save).not.toHaveBeenCalled();
        });
    });

    it("protects the original names from the first write until the trees finish rebuilding", async () => {
        const { store, save, commit } = setup();
        store.getState().handleRenameProfile("base", "renamed");
        const persist = save.getMockImplementation();
        save.mockImplementationOnce(async () => {
            expect(ProfileRenameGuard.includes("base.leaf")).toBe(true);
            expect(FavoritePersistenceUtils.applyProfileRenameToStoredTreePersistence).not.toHaveBeenCalled();
            await persist();
        });
        let guardedDuringRefresh = false;
        vi.mocked(FavoritePersistenceUtils.rebuildFavoritesTreesFromPersistence).mockImplementationOnce(async () => {
            guardedDuringRefresh = ProfileRenameGuard.includes("base");
        });

        await expect(commit()).resolves.toBe(true);
        expect(FavoritePersistenceUtils.applyProfileRenameToStoredTreePersistence).toHaveBeenCalledWith([
            expect.objectContaining({ originalKey: "base", newKey: "renamed" }),
        ]);
        expect(guardedDuringRefresh).toBe(true);
        expect(ProfileRenameGuard.includes("base")).toBe(false);
    });

    it("releases the guard without migrating references when a rename rolls back", async () => {
        const { store, save, commit } = setup();
        store.getState().handleRenameProfile("base", "renamed");
        save.mockRejectedValueOnce(new Error("write failed"));
        await expect(commit()).rejects.toThrow("original configuration was restored");
        expect(FavoritePersistenceUtils.applyProfileRenameToStoredTreePersistence).not.toHaveBeenCalled();
        expect(ProfileRenameGuard.includes("base")).toBe(false);
    });

    it("releases the guard and keeps a successful save if the tree refresh fails", async () => {
        const { store, commit } = setup();
        store.getState().handleRenameProfile("base", "renamed");
        vi.mocked(FavoritePersistenceUtils.rebuildFavoritesTreesFromPersistence).mockRejectedValueOnce(new Error("refresh failed"));
        await expect(commit()).resolves.toBe(true);
        expect(FavoritePersistenceUtils.rebuildFavoritesTreesFromPersistence).toHaveBeenCalled();
        expect(ProfileRenameGuard.includes("base")).toBe(false);
    });

    describe.each([false, true])("credential loaded from vault: %s", (fromVault) => {
        it.each(["unrelated", "rename", "copy", "cut", "edit"])("preserves credential storage during %s", async (operation) => {
            vi.stubEnv("ZE_REVIEW_PASSWORD", "synthetic-resolved");
            const { store, config, saved, configs, commit } = setup(true);
            const password = fromVault ? "vault$ZE_REVIEW_PASSWORD" : "$ZE_REVIEW_PASSWORD";
            config.set("profiles.base.properties.password", password);
            if (fromVault) await config.api.secure.save();
            let targetPath = configs[0].configPath;
            let targetName = "base";
            if (operation === "rename") {
                store.getState().handleRenameProfile("base", "renamed");
                targetName = "renamed";
            } else if (operation === "copy" || operation === "cut") {
                store.getState().copyProfile("base", operation === "cut", true);
                store.getState().handleTabChange(1);
                store.getState().pasteProfile(null);
                targetPath = configs[1].configPath;
            } else if (operation === "edit") {
                store.getState().handleChange("profiles.base.properties.password", "replacement-credential");
            } else {
                store.getState().handleChange("profiles.base.properties.host", "updated");
            }

            await expect(commit()).resolves.toBe(true);
            const profile = saved.get(targetPath)?.profiles[targetName];
            if (operation === "edit" || fromVault) {
                expect(profile?.properties.password).toBeUndefined();
                expect(config.api.secure.securePropsForLayer(targetPath)).toMatchObject({
                    [`profiles.${targetName}.properties.password`]: operation === "edit" ? "replacement-credential" : password,
                });
            } else {
                expect(profile?.properties.password).toBe("$ZE_REVIEW_PASSWORD");
                expect(config.api.secure.securePropsForLayer(targetPath)?.[`profiles.${targetName}.properties.password`]).toBeUndefined();
            }
            expect(config.envVarManaged).toEqual([]);
        });
    });

    it("saves sibling order once for the edited layer, preserving subtrees, JSONC comments, defaults and secure values", async () => {
        const { store, config, configs, saved, save } = setup(true, {
            dev: { properties: {} },
            test: { properties: {}, profiles: { one: { properties: {} }, two: { properties: {} } } },
        });
        const api = store.getState();
        const root = config.layerActive().properties.profiles;
        const base = root.base;
        const children = root.test.profiles;
        const comment = { type: "LineComment", value: " group comment", inline: false };
        Reflect.defineProperty(root, Symbol.for("before:base"), { value: [comment], configurable: true });

        api.reorderProfile("dev", "base", "before");
        api.reorderProfile("test.one", "test.two", "after");
        expect(api.hasPendingChanges()).toBe(true);
        expect(api.getAvailableProfiles()).toEqual(["root", "dev", "base", "base.leaf", "test", "test.two", "test.one"]);
        api.undo();
        expect(api.getAvailableProfiles().slice(-2)).toEqual(["test.one", "test.two"]);
        api.redo();
        api.handleSave();
        const payload = vi.mocked(api.vscodeApi.postMessage).mock.lastCall![0] as SaveChangesMessage;
        expect(payload.renames).toEqual([]);
        expect(payload.changes).toEqual([]);
        await expect(new ConfigEditorSaveOperations().save(payload, async () => true)).resolves.toBe(true);

        const persisted = saved.get(configs[0].configPath)!;
        expect(Object.keys(persisted.profiles)).toEqual(["dev", "base", "test"]);
        expect(Object.keys(persisted.profiles.test.profiles)).toEqual(["two", "one"]);
        expect(root.base).toBe(base);
        expect(root.test.profiles).toBe(children);
        expect(Reflect.get(persisted.profiles, Symbol.for("before:base"))).toMatchObject([comment]);
        expect(persisted.defaults).toEqual({ base: "base", zosmf: "base.leaf" });
        expect(persisted.profiles.base.properties.password).toBeUndefined();
        expect(config.api.secure.securePropsForLayer(configs[0].configPath)).toMatchObject({
            "profiles.base.properties.password": "synthetic-credential",
        });
        expect(save).toHaveBeenCalledTimes(1);
        expect(config.api.layers.write).toHaveBeenCalledTimes(1);
    });

    it("honors the final drop when a profile also changes parent in the same save", async () => {
        const { store, configs, saved } = setup(true, { test: { properties: {}, profiles: { one: { properties: {} }, two: { properties: {} } } } });
        const api = store.getState();
        expect(api.handleRenameProfile("base.leaf", "test.leaf", true)).toBe(true);
        api.reorderProfile("test.leaf", "test.two", "after");
        api.reorderProfile("test.leaf", "test.one", "before");
        api.handleSave();
        const payload = vi.mocked(api.vscodeApi.postMessage).mock.lastCall![0] as SaveChangesMessage;
        await expect(new ConfigEditorSaveOperations().save(payload, async () => true)).resolves.toBe(true);
        expect(Object.keys(saved.get(configs[0].configPath)!.profiles.test.profiles)).toEqual(["leaf", "one", "two"]);
    });

    it("clears a restored order and rebases outstanding orders through renames and deletions", async () => {
        const { store, configs, saved } = setup(true, { other: { properties: {} }, last: { properties: {} } });
        const api = store.getState();
        api.reorderProfile("other", "base", "before");
        api.reorderProfile("other", "base", "after");
        expect(api.hasPendingChanges()).toBe(false);
        api.reorderProfile("other", "base", "before");
        api.handleRenameProfile("other", "dev");
        api.confirmDeleteProfile("last");
        api.handleSave();
        const payload = vi.mocked(api.vscodeApi.postMessage).mock.lastCall![0] as SaveChangesMessage;
        await expect(new ConfigEditorSaveOperations().save(payload, async () => true)).resolves.toBe(true);
        expect(Object.keys(saved.get(configs[0].configPath)!.profiles)).toEqual(["dev", "base"]);
    });

    it.each(["edit", "rename"])("keeps root and nested profiles in file order on %s", async (operation) => {
        const { store, config, configs, saved, commit } = setup(true);
        const comment = { type: "LineComment", value: " production settings", inline: false };
        Reflect.defineProperty(config.layerActive().properties.profiles, Symbol.for("before:base"), { value: [comment], configurable: true });
        config.set("profiles.last", { properties: {} });
        config.set("profiles.base.profiles.lastChild", { properties: {} });

        store.getState().handleChange("profiles.base.properties.host", "new-host");
        store.getState().handleChange("profiles.base.profiles.leaf.properties.host", "new-child-host");
        if (operation === "rename") {
            expect(store.getState().handleRenameProfile("base.leaf", "base.child")).toBe(true);
            expect(store.getState().handleRenameProfile("base", "group")).toBe(true);
        }
        await expect(commit()).resolves.toBe(true);

        const parent = operation === "rename" ? "group" : "base";
        const child = operation === "rename" ? "child" : "leaf";
        const profiles = saved.get(configs[0].configPath).profiles;
        expect(Object.keys(profiles)).toEqual([parent, "last"]);
        expect(Object.keys(profiles[parent].profiles)).toEqual([child, "lastChild"]);
        expect(Reflect.get(profiles, Symbol.for(`before:${parent}`))).toMatchObject([comment]);
        expect(profiles[parent].properties.host).toBe("new-host");
        expect(profiles[parent].profiles[child].properties.host).toBe("new-child-host");
        expect(config.api.layers.write).toHaveBeenCalledTimes(1);
    });

    it("retains the newly chosen default when cutting the saved default into another layer", async () => {
        const { store, config, configs, saved, commit } = setup();
        const other = { type: "base", properties: { host: "other" } };
        config.set("profiles.other", other);
        configs[0].properties.profiles.other = other;
        store.getState().handleDefaultsChange("base", "other");
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);

        await commit();
        expect(saved.get(configs[0].configPath)?.defaults.base).toBe("other");
    });

    it.each([false, true])("restores credential storage after a failed write (from vault: %s)", async (fromVault) => {
        vi.stubEnv("ZE_REVIEW_PASSWORD", "synthetic-resolved");
        const { store, config, saved, configs, commit } = setup(true);
        const password = fromVault ? "vault$ZE_REVIEW_PASSWORD" : "$ZE_REVIEW_PASSWORD";
        config.set("profiles.base.properties.password", password);
        if (fromVault) await config.api.secure.save();
        store.getState().handleChange("profiles.base.properties.password", "replacement-credential");
        vi.mocked(config.api.layers.write).mockImplementationOnce(() => {
            throw new Error("synthetic write failure");
        });

        await expect(commit()).rejects.toThrow("The original configuration was restored");
        expect(saved.get(configs[0].configPath)?.profiles.base.properties.password).toBe(fromVault ? undefined : password);
        expect(config.api.secure.securePropsForLayer(configs[0].configPath)?.["profiles.base.properties.password"]).toBe(
            fromVault ? password : undefined
        );
        expect(config.envVarManaged).toEqual([]);
    });

    it("redirects edits and deletions independently when layers rename the same profile", () => {
        setup();
        const row = (configPath: string) => ({
            configPath,
            profile: "base",
            key: "profiles.base.properties.host",
            path: ["profiles", "base", "properties", "host"],
            value: "new",
            secure: false,
        });
        const changes = [row("/mock/team.json"), row("/mock/user.json")];
        const result = new ConfigEditorProfileOperations().updateProfileChangesForRenames({ changes, deletions: changes }, [
            { configPath: "/mock/team.json", originalKey: "base", newKey: "team" },
            { configPath: "/mock/user.json", originalKey: "base", newKey: "user" },
        ]);
        for (const rows of [result.changes, result.deletions]) {
            expect(rows?.map((change) => [change.profile, change.key, change.path])).toEqual([
                ["team", "profiles.team.properties.host", ["profiles", "team", "properties", "host"]],
                ["user", "profiles.user.properties.host", ["profiles", "user", "properties", "host"]],
            ]);
        }
        expect(changes.map((change) => change.profile)).toEqual(["base", "base"]);
        expect(ConfigUtils.createProfileInfoAndLoad).not.toHaveBeenCalled();
    });

    it("preserves profiles dragged beneath a newly added unsaved parent", async () => {
        const { store, saved, commit, configs } = setup();
        store.setState({ wizardProfileName: "group", wizardSelectedType: "", wizardProperties: [] });
        store.getState().handleWizardCreateProfile();
        expect(store.getState().handleRenameProfile("base", "group.base", true)).toBe(true);
        await commit();
        expect(saved.get(configs[0].configPath)?.profiles.group.profiles?.base).toMatchObject({
            properties: { host: "original", password: "synthetic-credential" },
            profiles: { leaf: { properties: { host: "child" } } },
        });
    });

    it("cuts a renamed subtree across layers without losing properties or stored credentials", async () => {
        const { store, saved, commit, configs } = setup();
        expect(store.getState().handleRenameProfile("base", "renamed")).toBe(true);
        store.getState().copyProfile("renamed", true);
        expect(JSON.stringify(store.getState().profileClipboard)).not.toContain("synthetic-credential");
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        await commit();
        expect(saved.get(configs[0].configPath)?.profiles).toEqual({});
        expect(saved.get(configs[1].configPath)?.profiles.renamed).toMatchObject({
            type: "base",
            properties: { host: "original", password: "synthetic-credential" },
            secure: ["password"],
            profiles: { leaf: { type: "zosmf", properties: { host: "child" } } },
        });
    });

    it("preserves unset secure fields in a subprofile during cross-layer cut", async () => {
        const { store, config, saved, commit, configs } = setup();
        config.set("profiles.base.profiles.leaf.secure", ["password", "tokenValue"]);
        configs[0].properties.profiles.base.profiles.leaf.secure = ["password", "tokenValue"];
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);

        await expect(commit()).resolves.toBe(true);

        const destination = saved.get(configs[1].configPath)?.profiles.base;
        expect(destination.properties.password).toBe("synthetic-credential");
        expect(destination.profiles.leaf.secure).toEqual(["password", "tokenValue"]);
        expect(destination.profiles.leaf.properties).toEqual({ host: "child" });
        expect(saved.get(configs[0].configPath)?.profiles.base).toBeUndefined();
    });

    it("preserves unset secure fields in a subprofile during cross-layer copy with secure values", async () => {
        const { store, config, saved, commit, configs } = setup();
        config.set("profiles.base.profiles.leaf.secure", ["password", "tokenValue"]);
        configs[0].properties.profiles.base.profiles.leaf.secure = ["password", "tokenValue"];
        store.getState().copyProfile("base", false, true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);

        await expect(commit()).resolves.toBe(true);

        const destination = saved.get(configs[1].configPath)?.profiles.base;
        expect(destination.properties.password).toBe("synthetic-credential");
        expect(destination.profiles.leaf.secure).toEqual(["password", "tokenValue"]);
        expect(destination.profiles.leaf.properties).toEqual({ host: "child" });
        expect(saved.get(configs[0].configPath)?.profiles.base).toBeDefined();
    });

    it("does not carry credentials or secure fields over during cross-layer copy", async () => {
        const { store, config, saved, commit, configs } = setup();
        config.set("profiles.base.profiles.leaf.secure", ["password", "tokenValue"]);
        configs[0].properties.profiles.base.profiles.leaf.secure = ["password", "tokenValue"];
        store.getState().copyProfile("base", false, false);
        expect(JSON.stringify(store.getState().profileClipboard)).not.toContain("synthetic-credential");
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);

        await expect(commit()).resolves.toBe(true);

        const destination = saved.get(configs[1].configPath)?.profiles.base;
        expect(destination.properties.password).toBeUndefined();
        expect(destination.secure ?? []).toEqual([]);
        expect(destination.profiles.leaf.secure ?? []).toEqual([]);
        expect(destination.profiles.leaf.properties).toEqual({ host: "child" });
        expect(saved.get(configs[0].configPath)?.profiles.base).toBeDefined();
    });

    it("preserves an explicitly empty secure value during a cross-layer move", async () => {
        const { store, config, saved, commit, configs } = setup();
        config.set("profiles.base.properties.password", "", { secure: true });
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);

        await expect(commit()).resolves.toBe(true);

        expect(saved.get(configs[0].configPath)?.profiles).toEqual({});
        expect(saved.get(configs[1].configPath)?.profiles.base).toMatchObject({ properties: { password: "" }, secure: ["password"] });
    });

    it("rejects an unavailable source profile before saving", async () => {
        const { store, config, saved, commit, configs, save } = setup();
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        config.delete("profiles.base");
        await expect(commit()).rejects.toThrow("source profile is unavailable");
        expect(save).not.toHaveBeenCalled();
        expect(saved.get(configs[0].configPath)?.profiles.base).toBeDefined();
    });

    it("rejects a secure-storage load failure before deleting the source", async () => {
        const { store, config, saved, commit, configs, save } = setup();
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        vi.spyOn(config.api.secure, "loadFailed", "get").mockReturnValue(true);

        await expect(commit()).rejects.toThrow("Secure storage could not be loaded");

        expect(save).not.toHaveBeenCalled();
        expect(saved.get(configs[0].configPath)?.profiles.base).toBeDefined();
    });

    it("moves the latest source edits and new descendants made after Cut", async () => {
        const { store, saved, commit, configs } = setup();
        store.getState().copyProfile("base", true);
        store.getState().handleChange("profiles.base.properties.host", "edited after cut");
        store.getState().handleChange("profiles.base.properties.password", "new synthetic credential");
        store.setState({ wizardProfileName: "newChild", wizardRootProfile: "base", wizardSelectedType: "", wizardProperties: [] });
        store.getState().handleWizardCreateProfile();
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        await commit();
        expect(saved.get(configs[0].configPath)?.profiles).toEqual({});
        expect(saved.get(configs[1].configPath)?.profiles.base).toMatchObject({
            properties: { host: "edited after cut", password: "new synthetic credential" },
            secure: ["password"],
            profiles: { newChild: { properties: {} }, leaf: { type: "zosmf" } },
        });
    });

    it("follows a rename made after Cut and respects property and subtree deletions", async () => {
        const { store, saved, commit, configs } = setup();
        store.getState().copyProfile("base", true);
        expect(store.getState().handleRenameProfile("base", "renamed")).toBe(true);
        store.getState().confirmDeleteProperty("profiles.renamed.properties.host");
        store.getState().confirmDeleteProperty("profiles.renamed.properties.password", true);
        store.getState().confirmDeleteProfile("renamed.leaf");
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        await commit();
        expect(saved.get(configs[0].configPath)?.profiles).toEqual({});
        const moved = saved.get(configs[1].configPath)?.profiles.renamed;
        expect(moved).toBeDefined();
        expect(moved.properties).toEqual({});
        expect(moved.profiles?.leaf).toBeUndefined();
        expect(moved.secure ?? []).not.toContain("password");
    });

    it("preserves empty grouping profiles and empty descendants when moving across layers", async () => {
        const { store, config, saved, commit, configs } = setup();
        const profiles = { empty: {}, group: { profiles: { empty: {} } } };
        config.api.layers.set({ profiles, defaults: {} });
        store.setState({ configurations: [{ ...configs[0], properties: { profiles, defaults: {} } }, configs[1]], selectedProfileKey: "empty" });
        store.getState().copyProfile("empty", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        store.getState().handleTabChange(0);
        store.getState().copyProfile("group", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        await commit();
        expect(saved.get(configs[0].configPath)?.profiles).toEqual({});
        expect(saved.get(configs[1].configPath)?.profiles).toMatchObject({ empty: {}, group: { profiles: { empty: {} } } });
    });

    it("does not paste or delete a Cut source that has since been deleted", () => {
        const { store } = setup();
        store.getState().copyProfile("base", true);
        store.getState().confirmDeleteProfile("base");
        store.getState().handleTabChange(1);
        const before = store.getState();
        store.getState().pasteProfile(null);
        expect(store.getState()).toBe(before);
    });

    it("rejects a stale target path without touching the active layer", async () => {
        const { config, save } = setup();
        await expect(
            ConfigChangeHandlers.handleProfileChanges(
                [],
                [{ key: "profiles.base", value: "", path: ["profiles", "base"], configPath: "/mock/missing.json", secure: false }],
                "/mock/missing.json",
                undefined,
                config
            )
        ).rejects.toThrow("no longer exists");
        expect(config.api.layers.get().properties.profiles.base).toBeDefined();
        expect(save).not.toHaveBeenCalled();
    });

    it("cancels without writing when the external-change confirmation is dismissed", async () => {
        const { store, commit, save } = setup();
        store.getState().handleChange("profiles.base.properties.host", "edited");
        vi.mocked(vscode.workspace.fs.readFile).mockResolvedValue(Buffer.from("external edit"));
        await expect(commit()).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(Gui.warningMessage).toHaveBeenCalledWith(expect.stringContaining("changed outside"), {
            items: ["Save Anyway"],
            vsCodeOpts: { modal: true },
        });
    });

    it.each(["property", "rename", "default", "autostore"])("confirms an external change before saving %s edits", async (kind) => {
        const { store, commit, save, payload } = setup();
        if (kind === "property") store.getState().handleChange("profiles.base.properties.host", "edited");
        if (kind === "rename") store.getState().handleRenameProfile("base", "renamed");
        if (kind === "default") store.getState().handleDefaultsChange("base", "base.leaf");
        if (kind === "autostore") store.getState().handleAutostoreToggle("/mock/team.json");
        vi.mocked(vscode.workspace.fs.readFile).mockResolvedValue(Buffer.from("external edit"));
        vi.mocked(Gui.warningMessage).mockResolvedValue("Save Anyway");
        if (kind === "autostore") {
            await new ConfigEditorSaveOperations().save(
                { ...payload(), otherChanges: [{ type: "autostore", configPath: "/mock/team.json", value: true }] },
                async () => true
            );
        } else {
            await commit();
        }
        expect(Gui.warningMessage).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it("rejects another change made while awaiting confirmation", async () => {
        const { store, commit, save } = setup();
        store.getState().handleChange("profiles.base.properties.host", "edited");
        vi.mocked(vscode.workspace.fs.readFile)
            .mockResolvedValueOnce(Buffer.from("external edit"))
            .mockResolvedValue(Buffer.from("another external edit"));
        vi.mocked(Gui.warningMessage).mockResolvedValue("Save Anyway");
        await expect(commit()).rejects.toThrow("changed outside");
        expect(save).not.toHaveBeenCalled();
    });

    it("keeps unrelated external additions when an initial conflict is approved", async () => {
        const { store, config, saved, configs, commit } = setup();
        store.getState().handleChange("profiles.base.properties.host", "edited");
        config.set("profiles.external", { type: "base", properties: { host: "external" } });
        vi.mocked(vscode.workspace.fs.readFile).mockResolvedValue(Buffer.from("external addition"));
        vi.mocked(Gui.warningMessage).mockResolvedValue("Save Anyway");
        await commit();
        expect(saved.get(configs[0].configPath)?.profiles).toMatchObject({
            base: { properties: { host: "edited" } },
            external: { properties: { host: "external" } },
        });
    });

    it("checks each layer again and restores earlier commits when a later overwrite is declined", async () => {
        const { store, saved, commit, save, configs } = setup();
        const originals = structuredClone([...saved.entries()]);
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        const persist = save.getMockImplementation();
        save.mockImplementationOnce(async () => {
            await persist();
            vi.mocked(vscode.workspace.fs.readFile).mockImplementation(async (uri) =>
                Buffer.from(uri.fsPath === configs[0].configPath ? "external edit between commits" : "synthetic file revision")
            );
        });
        await commit();
        expect(Gui.warningMessage).toHaveBeenCalledTimes(1);
        expect([...saved.entries()]).toEqual(originals);
        expect(vscode.workspace.fs.writeFile).toHaveBeenCalledTimes(1);
    });

    it("saves a later layer changed between commits only after explicit approval", async () => {
        const { store, saved, commit, save, configs } = setup();
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        const persist = save.getMockImplementation();
        save.mockImplementationOnce(async () => {
            await persist();
            vi.mocked(vscode.workspace.fs.readFile).mockImplementation(async (uri) =>
                Buffer.from(uri.fsPath === configs[0].configPath ? "external edit between commits" : "synthetic file revision")
            );
        });
        vi.mocked(Gui.warningMessage).mockResolvedValue("Save Anyway");
        await commit();
        expect(Gui.warningMessage).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledTimes(2);
        expect(saved.get(configs[0].configPath)?.profiles).toEqual({});
        expect(saved.get(configs[1].configPath)?.profiles.base).toBeDefined();
    });

    it("does not overwrite a later external edit to an earlier layer during rollback", async () => {
        const { store, commit, save, configs } = setup();
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        const persist = save.getMockImplementation();
        save.mockImplementationOnce(persist).mockImplementationOnce(async () => {
            vi.mocked(vscode.workspace.fs.readFile).mockImplementation(async (uri) =>
                Buffer.from(uri.fsPath === configs[1].configPath ? "external edit after commit" : "synthetic file revision")
            );
            throw new Error("write failed");
        });
        await expect(commit()).rejects.toThrow(`could not restore these files: ${configs[1].configPath}`);
        expect(vscode.workspace.fs.writeFile).toHaveBeenCalledTimes(1);
        expect(vscode.workspace.fs.writeFile).toHaveBeenCalledWith(vscode.Uri.file(configs[0].configPath), expect.any(Uint8Array));
    });

    it("does not save any layer when staging a change fails", async () => {
        const { store, config, commit, save } = setup();
        store.getState().handleChange("profiles.base.properties.host", "edited");
        vi.spyOn(config, "set").mockImplementationOnce(() => {
            throw new Error("invalid edit");
        });
        await expect(commit()).rejects.toThrow("invalid edit");
        expect(save).not.toHaveBeenCalled();
    });

    it("rejects a dirty text document instead of overwriting its contents", async () => {
        const { store, commit, save } = setup();
        store.getState().handleChange("profiles.base.properties.host", "edited");
        const documents = vscode.workspace.textDocuments as vscode.TextDocument[];
        documents.push({ uri: vscode.Uri.file("/mock/team.json"), isDirty: true } as vscode.TextDocument);
        try {
            await expect(commit()).rejects.toThrow("changed outside");
            expect(save).not.toHaveBeenCalled();
        } finally {
            documents.pop();
        }
    });

    it("does not rewrite credentials if the vault failed to load", async () => {
        const { store, config, commit, save } = setup();
        store.getState().handleChange("profiles.base.properties.host", "edited");
        vi.spyOn(config.api.secure, "loadFailed", "get").mockReturnValue(true);
        await expect(commit()).rejects.toThrow("Secure storage could not be loaded");
        expect(save).not.toHaveBeenCalled();
    });

    it("restores already committed layers when a later layer fails", async () => {
        const { store, saved, commit, save, configs } = setup();
        const originals = structuredClone([...saved.entries()]);
        store.getState().copyProfile("base", true);
        store.getState().handleTabChange(1);
        store.getState().pasteProfile(null);
        save.mockImplementationOnce(async () => {
            saved.set(configs[1].configPath, { profiles: {}, defaults: {} });
        });
        save.mockRejectedValueOnce(new Error("write failed"));
        await expect(commit()).rejects.toThrow("original configuration was restored");
        expect([...saved.entries()]).toEqual(originals);
        expect(vscode.workspace.fs.writeFile).toHaveBeenCalledTimes(2);
    });
});
