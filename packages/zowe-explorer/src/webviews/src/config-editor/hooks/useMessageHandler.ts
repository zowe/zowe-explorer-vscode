import { useEffect } from "react";
import { isSecureOrigin } from "../../utils";
import { handleMessage } from "../handlers/messageHandlers";
import { useEditorStoreApi } from "../context/EditorStoreContext";
import { listenForConfigurationRefresh } from "../utils/extensionRequests";
import { CONFIG_EDITOR_SETTINGS_KEY } from "../store/initialization";

/** The extension owns disk access; this hook connects its messages to the scoped store. */
export function useMessageHandler() {
    const store = useEditorStoreApi();
    useEffect(() => {
        const { vscodeApi } = store.getState();
        const onMessage = (event: MessageEvent) => {
            if (isSecureOrigin(event.origin)) handleMessage(event, store);
        };
        window.addEventListener("message", onMessage);
        const stopRefreshing = listenForConfigurationRefresh(store, window, document);
        // Request the first snapshot only after the listener can receive the response.
        store.getState().requestConfigurations();
        vscodeApi.postMessage({ command: "GET_ENV_INFORMATION" });
        vscodeApi.postMessage({ command: "GET_LOCAL_STORAGE_VALUE", key: CONFIG_EDITOR_SETTINGS_KEY });
        return () => {
            window.removeEventListener("message", onMessage);
            stopRefreshing();
        };
    }, [store]);
}
