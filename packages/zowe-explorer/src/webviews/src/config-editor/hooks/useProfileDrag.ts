/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Copyright Contributors to the Zowe Project.
 */

import { useEffect, useRef, useState } from "react";
import { profileDropTarget, suppressClickAfterDrag, type DropPosition } from "../utils/dragDropUtils";

interface ProfileDrop {
    target: string;
    position: DropPosition;
}

export function useProfileDrag(
    configPath: string | undefined,
    nextSibling: ReadonlyMap<string, string>,
    position: (source: string, target: string, fraction: number) => DropPosition | null,
    drop: (source: string, hit: ProfileDrop) => void
) {
    const [draggedProfile, setDraggedProfile] = useState<string | null>(null);
    const [hover, setHover] = useState<ProfileDrop | null>(null);
    const handlers = useRef({ position, drop, nextSibling });
    handlers.current = { position, drop, nextSibling };
    const activeDragCleanupRef = useRef<(() => void) | null>(null);
    useEffect(() => {
        setDraggedProfile(null);
        setHover(null);
        return () => activeDragCleanupRef.current?.();
    }, [configPath]);

    const DRAG_MOVE_THRESHOLD_PX = 4;

    const handleRowMouseDown = (e: MouseEvent & { currentTarget: HTMLElement }, profileKey: string) => {
        if (e.button !== 0) {
            return;
        }

        activeDragCleanupRef.current?.();
        const rowEl = e.currentTarget;
        const list = rowEl.closest("[data-profile-list]");
        const rect = rowEl.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const offsetX = startX - rect.left;
        const offsetY = startY - rect.top;

        let moved = false;
        let ghost: HTMLDivElement | null = null;

        const positionGhost = (clientX: number, clientY: number) => {
            if (ghost) {
                ghost.style.transform = `translate(${clientX - offsetX}px, ${clientY - offsetY}px)`;
            }
        };

        const hitTest = (event: MouseEvent): ProfileDrop | null => {
            const under = document.elementFromPoint(event.clientX, event.clientY);
            if (!under || !list?.contains(under)) return null;
            const rowAt = (y: number) => document.elementFromPoint(event.clientX, y)?.closest<HTMLElement>("[data-profile-drop-key]");
            // The small gap between rows is also an insertion target.
            const row = under.closest<HTMLElement>("[data-profile-drop-key]") ?? rowAt(event.clientY + 3) ?? rowAt(event.clientY - 3);
            if (!row || !list.contains(row)) return null;
            const target = row.dataset.profileDropKey!;
            const bounds = row.getBoundingClientRect();
            const fraction = (event.clientY - bounds.top) / bounds.height;
            const position = handlers.current.position(profileKey, target, fraction);
            if (position === "inside" && (fraction < 0 || fraction > 1)) return null;
            return profileDropTarget(profileKey, target, position, handlers.current.nextSibling);
        };

        const onMouseMove = (moveEvent: MouseEvent) => {
            if (!moved) {
                const dx = moveEvent.clientX - startX;
                const dy = moveEvent.clientY - startY;
                if (Math.hypot(dx, dy) < DRAG_MOVE_THRESHOLD_PX) {
                    return;
                }

                moved = true;
                setDraggedProfile(profileKey);
                document.body.style.cursor = "grabbing";

                ghost = rowEl.cloneNode(true) as HTMLDivElement;
                // A drag preview must follow the cursor immediately, regardless of row transitions.
                ghost.style.transition = "none";
                ghost.style.position = "fixed";
                ghost.style.left = "0";
                ghost.style.top = "0";
                ghost.style.width = `${rect.width}px`;
                ghost.style.margin = "0";
                ghost.style.pointerEvents = "none";
                ghost.style.zIndex = "10000";
                ghost.style.opacity = "0.9";
                ghost.style.boxShadow = "0 4px 14px rgba(0, 0, 0, 0.35)";
                ghost.style.willChange = "transform";
                document.body.appendChild(ghost);
            }

            positionGhost(moveEvent.clientX, moveEvent.clientY);
            const hit = hitTest(moveEvent);
            setHover((previous) => (previous?.target === hit?.target && previous?.position === hit?.position ? previous : hit));
        };

        const cleanup = () => {
            document.removeEventListener("mousemove", onMouseMove);
            document.removeEventListener("mouseup", onMouseUp);
            document.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("blur", onWindowBlur);
            document.body.style.cursor = "";
            ghost?.remove();
            ghost = null;
            activeDragCleanupRef.current = null;
        };

        const onMouseUp = (event: MouseEvent) => {
            if (moved) {
                suppressClickAfterDrag();
                const hit = hitTest(event);
                if (hit) handlers.current.drop(profileKey, hit);
            }
            setDraggedProfile(null);
            setHover(null);
            cleanup();
        };

        const onKeyDown = (keyEvent: KeyboardEvent) => {
            if (keyEvent.key === "Escape") {
                setDraggedProfile(null);
                setHover(null);
                cleanup();
            }
        };

        // If the mouse is released outside the webview (e.g. over the editor pane), no mouseup ever
        // reaches us. Losing window focus mid-drag is a reliable signal that this has happened, so
        // treat it the same as an Escape cancel instead of leaving the drag state stuck.
        const onWindowBlur = () => {
            setDraggedProfile(null);
            setHover(null);
            cleanup();
        };

        document.addEventListener("mousemove", onMouseMove);
        document.addEventListener("mouseup", onMouseUp);
        document.addEventListener("keydown", onKeyDown);
        window.addEventListener("blur", onWindowBlur);
        activeDragCleanupRef.current = cleanup;
    };

    return { draggedProfile, hover, handleRowMouseDown };
}
