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

import type { EditorStore } from "../store/editorStore";

/** Refresh on return to a visible, clean editor, regardless of which profile is selected. */
export function listenForConfigurationRefresh(
    store: EditorStore,
    window: EventTarget,
    document: EventTarget & { readonly hidden: boolean }
): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            const state = store.getState();
            // The constructor supplies the first snapshot. Drafts keep their original save revision.
            if (
                document.hidden ||
                !state.hasLoadedConfigurations ||
                state.isSaving ||
                state.hasPendingChanges() ||
                state.pendingConfigurationsRequestId !== null
            )
                return;
            state.requestConfigurations();
            state.vscodeApi.postMessage({ command: "GET_ENV_INFORMATION" });
        }, 100);
    };
    const onFocus = () => {
        store.getState().vscodeApi.postMessage({ command: "GET_KEYBINDS" });
        schedule();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", schedule);
    return () => {
        clearTimeout(timer);
        window.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", schedule);
    };
}
