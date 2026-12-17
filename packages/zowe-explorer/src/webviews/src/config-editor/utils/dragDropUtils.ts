/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 * SPDX-License-Identifier: EPL-2.0
 * Copyright Contributors to the Zowe Project.
 */

import { canReorder, profileParent } from "./profileOrder";

export type DropPosition = "before" | "after" | "inside";

/** A shared gap can be anchored to its lower row only if both siblings are visible and consecutive in file order. */
export function nextVisibleSiblings(fileKeys: string[], visibleKeys: string[]): Map<string, string> {
    const visible = new Set(visibleKeys);
    const previousByParent = new Map<string, string>();
    const next = new Map<string, string>();
    for (const key of fileKeys) {
        const parent = profileParent(key);
        const previous = previousByParent.get(parent);
        if (previous !== undefined && visible.has(previous) && visible.has(key)) {
            next.set(previous, key);
        }
        previousByParent.set(parent, key);
    }
    return next;
}

export function profileDropTarget(
    source: string,
    target: string,
    position: DropPosition | null,
    nextSibling: ReadonlyMap<string, string>
): { target: string; position: DropPosition } | null {
    if (!position) return null;
    if (position === "inside") return { target, position };
    const next = nextSibling.get(target);
    if (position === "after" && next !== undefined) {
        return next === source ? null : { target: next, position: "before" };
    }
    if (position === "before" && nextSibling.get(source) === target) return null;
    return { target, position };
}

/** In flat view the insertion line follows the entire visible subtree, while the drop still targets its parent. */
export function flatDropMarkerKey(visibleKeys: string[], target: string, position: DropPosition): string {
    if (position !== "after") return target;
    const prefix = target + ".";
    for (let i = visibleKeys.length - 1; i >= 0 && visibleKeys[i] !== target; i--) {
        if (visibleKeys[i].startsWith(prefix)) return visibleKeys[i];
    }
    return target;
}

export function profileDropPosition(
    source: string,
    target: string,
    fraction: number,
    natural: boolean,
    view: "tree" | "flat",
    canNest = false
): DropPosition | null {
    const insertionZone = view === "flat" || fraction < 0.25 || fraction > 0.75;
    if (natural && insertionZone) {
        if (!canReorder(source, target)) return null;
        return fraction < 0.5 ? "before" : "after";
    }
    return canNest ? "inside" : null;
}

/** Block the click emitted after mouseup, including clicks on a drag's common ancestor. */
export function suppressClickAfterDrag(target: EventTarget = document): void {
    const suppressClick = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
    };
    target.addEventListener("click", suppressClick, { capture: true, once: true });
    // Some drags emit no click. Expire the guard so the next deliberate click still works.
    setTimeout(() => target.removeEventListener("click", suppressClick, { capture: true }), 0);
}
