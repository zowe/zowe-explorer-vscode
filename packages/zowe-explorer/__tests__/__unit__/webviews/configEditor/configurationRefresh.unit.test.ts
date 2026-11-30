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

import { createEditorStore } from "../../../../src/webviews/src/config-editor/store/editorStore";
import { handleMessage } from "../../../../src/webviews/src/config-editor/handlers/messageHandlers";
import { listenForConfigurationRefresh } from "../../../../src/webviews/src/config-editor/utils/extensionRequests";
import { createWebviewConfiguration } from "../../../__mocks__/mockCreators/configEditor";

describe("configuration refresh", () => {
    const config = createWebviewConfiguration();
    let store: ReturnType<typeof createEditorStore>;
    let view: EventTarget;
    let document: EventTarget & { hidden: boolean };
    let stop: () => void;

    const receive = (data: object) => handleMessage({ data } as MessageEvent, store);
    const refreshed = (revision = "external", configurationRequestId = store.getState().pendingConfigurationsRequestId) =>
        receive({ command: "CONFIGURATIONS", contents: [{ ...config, revision }], configurationRequestId });
    const focus = () => {
        view.dispatchEvent(new Event("focus"));
        vi.runAllTimers();
    };

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.useFakeTimers();
        store = createEditorStore({ postMessage: vi.fn() });
        receive({ command: "CONFIGURATIONS", contents: [config], tutorialSeen: true });
        vi.mocked(store.getState().vscodeApi.postMessage).mockClear();
        view = new EventTarget();
        document = Object.assign(new EventTarget(), { hidden: false });
        stop = listenForConfigurationRefresh(store, view, document);
    });

    afterEach(() => {
        stop();
        vi.useRealTimers();
    });

    it.each([null, "real"])("refreshes a clean editor with selection %s", (selectedProfileKey) => {
        store.setState({ selectedProfileKey });
        focus();
        expect(store.getState().vscodeApi.postMessage).toHaveBeenCalledWith({ command: "GET_PROFILES", configurationRequestId: 1 });
    });

    it("combines focus and visibility events and allows only one outstanding automatic read", () => {
        view.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
        vi.runAllTimers();
        focus();
        const reads = vi
            .mocked(store.getState().vscodeApi.postMessage)
            .mock.calls.filter(([message]) => "command" in message && message.command === "GET_PROFILES");
        expect(reads).toHaveLength(1);
        refreshed();
        focus();
        expect(store.getState().vscodeApi.postMessage).toHaveBeenCalledWith({ command: "GET_PROFILES", configurationRequestId: 2 });
    });

    it.each(["initializing", "hidden", "editing", "saving"])("skips an automatic read while %s", (reason) => {
        if (reason === "initializing") store.setState({ hasLoadedConfigurations: false });
        if (reason === "hidden") document.hidden = true;
        if (reason === "editing") store.getState().handleDefaultsChange("zosmf", "edited");
        if (reason === "saving") store.getState().handleSave();
        vi.mocked(store.getState().vscodeApi.postMessage).mockClear();
        focus();
        expect(store.getState().pendingConfigurationsRequestId).toBeNull();
        expect(store.getState().vscodeApi.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ command: "GET_PROFILES" }));
    });

    it("checks current draft state when a scheduled refresh runs", () => {
        view.dispatchEvent(new Event("focus"));
        store.getState().handleDefaultsChange("zosmf", "edited");
        vi.runAllTimers();
        expect(store.getState().pendingConfigurationsRequestId).toBeNull();
    });

    it("cancels scheduled work and removes listeners when disposed", () => {
        view.dispatchEvent(new Event("focus"));
        stop();
        focus();
        expect(store.getState().pendingConfigurationsRequestId).toBeNull();
    });

    it("adopts fresh data without changing the selected file or profile when a layer is added", () => {
        store.setState({ selectedProfileKey: "real", selectedProfilesByConfig: { [config.configPath]: "real" } });
        focus();
        const added = createWebviewConfiguration({ configPath: "/fixture/user.json" });
        receive({ command: "CONFIGURATIONS", contents: [added, { ...config, revision: "updated" }], configurationRequestId: 1 });
        expect(store.getState()).toMatchObject({ selectedTab: 1, selectedProfileKey: "real" });
        expect(store.getState().configurations[1].revision).toBe("updated");
    });

    it("clears selections for externally deleted profiles", () => {
        store.setState({ selectedProfileKey: "real", selectedProfilesByConfig: { [config.configPath]: "real" } });
        focus();
        receive({
            command: "CONFIGURATIONS",
            contents: [{ ...config, revision: "deleted", properties: { profiles: {} } }],
            configurationRequestId: 1,
        });
        expect(store.getState()).toMatchObject({
            selectedProfileKey: null,
            selectedProfilesByConfig: { [config.configPath]: null },
            mergedProperties: null,
        });
    });

    it("ignores an older automatic response after an explicit Revert", () => {
        focus();
        store.getState().handleRefresh();
        refreshed("newest", 2);
        const newest = store.getState();
        refreshed("stale", 1);
        expect(store.getState()).toBe(newest);
        expect(newest.configurations[0].revision).toBe("newest");
    });

    it("retains the draft and original revision if editing begins during a read", () => {
        focus();
        store.getState().handleDefaultsChange("zosmf", "edited");
        const draft = store.getState();
        refreshed();
        expect(store.getState().configurations[0]).toBe(config);
        expect(store.getState().pendingDefaults).toBe(draft.pendingDefaults);
        expect(store.getState().undoStack).toBe(draft.undoStack);
    });

    it("ignores a pre-save response that arrives after a successful save", () => {
        focus();
        store.getState().handleDefaultsChange("zosmf", "edited");
        store.getState().handleSave();
        receive({ command: "SAVE_SUCCESS", saveRequestId: 1, contents: [{ ...config, revision: "saved" }] });
        const saved = store.getState();
        refreshed("before-save", 1);
        expect(store.getState()).toBe(saved);
        expect(saved.configurations[0].revision).toBe("saved");
    });

    it.each(["original", "external"])("retains redo only when the refreshed disk revision is unchanged (%s)", (revision) => {
        store.getState().handleDefaultsChange("zosmf", "edited");
        store.getState().undo();
        expect(store.getState().redoStack).toHaveLength(1);
        focus();
        refreshed(revision);
        expect(store.getState().redoStack).toHaveLength(revision === "original" ? 1 : 0);
    });
});
