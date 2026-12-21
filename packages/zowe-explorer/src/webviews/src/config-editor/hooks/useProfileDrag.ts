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
import * as l10n from "@vscode/l10n";
import {
    profileDragScrollSpeed,
    profileDropPosition,
    resolveProfileDrop,
    sameProfileDrop,
    suppressClickAfterDrag,
    type ProfileDrop,
} from "../utils/dragDropUtils";

const DRAG_THRESHOLD = 4;
const LABEL_GAP = 22;

interface ProfileDragOptions {
    configPath: string;
    nextSibling: ReadonlyMap<string, string>;
    naturalOrder: boolean;
    viewMode: "tree" | "flat";
    getOccupiedKeys: () => string[];
    onDrop: (source: string, hit: ProfileDrop) => void;
}

function describeDrop(source: string, hit: ProfileDrop | null) {
    if (!hit) return { icon: "circle-slash", text: source };
    if (hit.position === "inside") {
        return hit.target
            ? { icon: "indent", text: l10n.t("Nest as {0}", hit.destination) }
            : { icon: "arrow-up", text: l10n.t("Move to root as {0}", hit.destination) };
    }
    return hit.position === "before"
        ? { icon: "arrow-up", text: l10n.t("Move {0} before {1}", source, hit.target) }
        : { icon: "arrow-down", text: l10n.t("Move {0} after {1}", source, hit.target) };
}

export function useProfileDrag(options: ProfileDragOptions) {
    const [draggedProfile, setDraggedProfile] = useState<string | null>(null);
    const [hover, setHover] = useState<ProfileDrop | null>(null);
    const handlers = useRef(options);
    handlers.current = options;
    const activeDragCleanupRef = useRef<(() => void) | null>(null);
    useEffect(() => {
        setDraggedProfile(null);
        setHover(null);
        return () => activeDragCleanupRef.current?.();
    }, [options.configPath, options.viewMode, options.naturalOrder]);

    const handleRowMouseDown = (e: MouseEvent & { currentTarget: HTMLElement }, source: string) => {
        const list = e.currentTarget.closest("[data-profile-list]");
        const scroll = e.currentTarget.closest<HTMLElement>(".profile-list-scroll");
        if (e.button !== 0 || !list || !scroll) return;

        activeDragCleanupRef.current?.();
        const startX = e.clientX;
        const startY = e.clientY;
        let x = startX;
        let y = startY;
        let label: HTMLDivElement | null = null;
        let preview: ProfileDrop | null = null;
        let previousRow: HTMLElement | null = null;
        let scrollFrame = 0;
        let lastFrame = 0;
        let scrollRemainder = 0;

        const hitTest = (clientX: number, clientY: number, releasing = false): ProfileDrop | null => {
            const under = document.elementFromPoint(clientX, clientY);
            if (!under || !list.contains(under)) return null;
            const { naturalOrder, viewMode, nextSibling, getOccupiedKeys } = handlers.current;
            // A single fast move can reach the toolbar before the root overlay has rendered.
            if (viewMode === "tree" && source.includes(".") && under.closest(".profile-list-toolbar")) {
                if (!releasing && preview?.target === "") return preview;
                return resolveProfileDrop(source, "", "inside", nextSibling, getOccupiedKeys);
            }
            const rowAt = (rowY: number) => document.elementFromPoint(clientX, rowY)?.closest<HTMLElement>("[data-profile-drop-key]");
            // The small gap between rows is also an insertion target.
            const row = under.closest<HTMLElement>("[data-profile-drop-key]") ?? rowAt(clientY + 3) ?? rowAt(clientY - 3);
            if (!row || !list.contains(row)) return null;
            const target = row.dataset.profileDropKey!;
            const bounds = row.getBoundingClientRect();
            const fraction = (clientY - bounds.top) / bounds.height;
            if (!target || target === source || target.startsWith(source + ".")) return null;
            const previous = previousRow === row ? preview?.position : undefined;
            previousRow = row;
            const position = profileDropPosition(source, target, fraction, naturalOrder, viewMode, viewMode === "tree", previous);
            if (position === "inside") {
                if (fraction < 0 || fraction > 1) return null;
                // Avoid resolving all profile names on every pixel of motion. Revalidate on release.
                if (!releasing && previous === "inside" && preview?.target === target) return preview;
            }
            return resolveProfileDrop(source, target, position, nextSibling, getOccupiedKeys);
        };

        const updatePreview = () => {
            if (!label) return;
            const hit = hitTest(x, y);
            if (!label.hasChildNodes() || !sameProfileDrop(preview, hit)) {
                preview = hit;
                setHover(hit);
                const { icon, text } = describeDrop(source, hit);
                const glyph = document.createElement("span");
                glyph.className = `codicon codicon-${icon}`;
                label.replaceChildren(glyph, text);
                document.body.dataset.profileDrag = hit ? "allowed" : "blocked";
            }

            const left = Math.max(6, Math.min(x + 16, window.innerWidth - label.offsetWidth - 6));
            const top = y + LABEL_GAP + label.offsetHeight <= window.innerHeight ? y + LABEL_GAP : y - label.offsetHeight - LABEL_GAP;
            label.style.transform = `translate(${left}px, ${Math.max(0, top)}px)`;
        };

        const autoScroll = (time: number) => {
            scrollFrame = 0;
            const rect = scroll.getBoundingClientRect();
            if (x < rect.left || x > rect.right) return;
            const speed = profileDragScrollSpeed(y, rect.top, rect.bottom);
            if (!speed || (speed < 0 ? scroll.scrollTop <= 0 : scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight)) return;
            // Keep subpixel motion across frames on high refresh rate displays.
            scrollRemainder += (speed * Math.min(32, Math.max(0, time - lastFrame))) / 1000;
            lastFrame = time;
            const pixels = Math.trunc(scrollRemainder);
            scrollRemainder -= pixels;
            if (pixels) scroll.scrollTop += pixels;
            scrollFrame = requestAnimationFrame(autoScroll);
        };

        const onMouseMove = (event: MouseEvent) => {
            x = event.clientX;
            y = event.clientY;
            if (!label) {
                if (Math.hypot(x - startX, y - startY) < DRAG_THRESHOLD) return;
                setDraggedProfile(source);
                label = document.createElement("div");
                label.className = "profile-drag-label";
                document.body.appendChild(label);
                window.addEventListener("scroll", updatePreview, true);
                window.addEventListener("resize", updatePreview);
            }
            updatePreview();
            if (!scrollFrame) {
                lastFrame = performance.now();
                scrollFrame = requestAnimationFrame(autoScroll);
            }
        };

        const cleanup = () => {
            document.removeEventListener("mousemove", onMouseMove);
            document.removeEventListener("mouseup", onMouseUp);
            document.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("blur", cancel);
            window.removeEventListener("scroll", updatePreview, true);
            window.removeEventListener("resize", updatePreview);
            cancelAnimationFrame(scrollFrame);
            delete document.body.dataset.profileDrag;
            label?.remove();
            activeDragCleanupRef.current = null;
        };

        const cancel = () => {
            setDraggedProfile(null);
            setHover(null);
            cleanup();
        };

        const onMouseUp = (event: MouseEvent) => {
            if (label) suppressClickAfterDrag();
            const hit = label && hitTest(event.clientX, event.clientY, true);
            cancel();
            if (hit && sameProfileDrop(preview, hit)) handlers.current.onDrop(source, hit);
        };

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") cancel();
        };

        document.addEventListener("mousemove", onMouseMove);
        document.addEventListener("mouseup", onMouseUp);
        document.addEventListener("keydown", onKeyDown);
        window.addEventListener("blur", cancel);
        activeDragCleanupRef.current = cleanup;
    };

    return { draggedProfile, hover, handleRowMouseDown };
}
