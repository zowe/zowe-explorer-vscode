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

import { useEffect, useRef, useState } from "react";

export interface ProfileContextMenuState {
    x: number;
    y: number;
    profileKey: string | null;
}

export interface ContextMenuTriggerEvent {
    clientX: number;
    clientY: number;
    currentTarget?: EventTarget | null;
}

export function useProfileContextMenu() {
    const [contextMenu, setContextMenu] = useState<ProfileContextMenuState | null>(null);
    const contextMenuRef = useRef<HTMLDivElement>(null);

    const openContextMenu = (event: ContextMenuTriggerEvent, profileKey: string | null) => {
        const menuWidth = 160;
        const menuHeight = profileKey === null ? 50 : 250;
        let clientX = event.clientX;
        let clientY = event.clientY;

        if ("currentTarget" in event && event.currentTarget instanceof HTMLElement) {
            const rect = event.currentTarget.getBoundingClientRect();
            clientX = rect.left;
            clientY = rect.bottom + 2;
        }

        const x = clientX + menuWidth > window.innerWidth ? Math.max(10, clientX - menuWidth + 24) : clientX;
        const y = clientY + menuHeight > window.innerHeight ? Math.max(10, clientY - menuHeight - 10) : clientY;
        setContextMenu({ x, y, profileKey });
    };

    useEffect(() => {
        if (!contextMenu) return;
        const handleClickOutside = (event: MouseEvent) => {
            if (contextMenuRef.current && !contextMenuRef.current.contains(event.target as Node)) setContextMenu(null);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") setContextMenu(null);
        };
        document.addEventListener("mousedown", handleClickOutside, true);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside, true);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [contextMenu]);

    return { contextMenu, setContextMenu, contextMenuRef, openContextMenu };
}
