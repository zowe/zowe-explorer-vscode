/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 * SPDX-License-Identifier: EPL-2.0
 * Copyright Contributors to the Zowe Project.
 */

import { resolveProfileDestination } from "./profileConflicts";
import { canReorder, profileLeaf, profileParent } from "./profileOrder";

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
    canNest = false,
    previous?: DropPosition
): DropPosition | null {
    // Keep a small buffer around each boundary once the pointer has picked a zone.
    const edge = previous === "inside" ? 0.2 : previous ? 0.3 : 0.25;
    const insertionZone = view === "flat" || fraction < edge || fraction > 1 - edge;
    if (natural && insertionZone) {
        if (!canReorder(source, target)) return null;
        return fraction < 0.5 ? "before" : "after";
    }
    return canNest ? "inside" : null;
}

export type ProfileDrop = { target: string; position: "before" | "after" } | { target: string; position: "inside"; destination: string };

export function resolveProfileDrop(
    source: string,
    target: string,
    position: DropPosition | null,
    nextSibling: ReadonlyMap<string, string>,
    getOccupiedKeys: () => string[]
): ProfileDrop | null {
    const hit = profileDropTarget(source, target, position, nextSibling);
    if (!hit) return null;
    if (hit.position !== "inside") return { target: hit.target, position: hit.position };
    if (target === profileParent(source)) return null;
    const name = profileLeaf(source);
    const result = resolveProfileDestination({
        sourceKey: source,
        proposedKey: target ? `${target}.${name}` : name,
        profileKeys: getOccupiedKeys(),
        onConflict: "suffix",
    });
    return result.status === "ready" ? { target, position: "inside", destination: result.key } : null;
}

/** A changed target or conflict suffix needs a new preview before it can be applied. */
export function sameProfileDrop(a: ProfileDrop | null, b: ProfileDrop | null): boolean {
    if (!a || !b) return a === b;
    if (a.target !== b.target || a.position !== b.position) return false;
    return a.position !== "inside" || (b.position === "inside" && a.destination === b.destination);
}

/** Pixels per second, ramping up near the visible list edges. */
export function profileDragScrollSpeed(y: number, top: number, bottom: number): number {
    if (y < top || y > bottom || bottom <= top) return 0;
    const edge = Math.min(20, (bottom - top) / 3);
    const distance = Math.min(y - top, bottom - y);
    return distance >= edge ? 0 : (y - top < edge ? -1 : 1) * 360 * (1 - distance / edge);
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
