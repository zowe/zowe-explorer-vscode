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

import { vi } from "vitest";
import {
    flatDropMarkerKey,
    nextVisibleSiblings,
    profileDropTarget,
    profileDropPosition,
    profileDragScrollSpeed,
    resolveProfileDrop,
    sameProfileDrop,
    suppressClickAfterDrag,
} from "../../../../src/webviews/src/config-editor/utils/dragDropUtils";

describe("suppressClickAfterDrag", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("blocks the release click before it reaches a row or background selection handler", () => {
        const target = new EventTarget();
        const listen = vi.spyOn(target, "addEventListener");
        const click = new Event("click", { bubbles: true, cancelable: true });
        const stop = vi.spyOn(click, "stopPropagation");

        suppressClickAfterDrag(target);
        expect(listen).toHaveBeenCalledWith("click", expect.any(Function), { capture: true, once: true });
        expect(target.dispatchEvent(click)).toBe(false);
        expect(click.defaultPrevented).toBe(true);
        expect(stop).toHaveBeenCalledOnce();

        const nextClick = new Event("click", { cancelable: true });
        expect(target.dispatchEvent(nextClick)).toBe(true);
        expect(nextClick.defaultPrevented).toBe(false);
    });

    it("allows the next deliberate click when the drag emitted no release click", () => {
        const target = new EventTarget();
        suppressClickAfterDrag(target);
        vi.runOnlyPendingTimers();

        const click = new Event("click", { cancelable: true });
        const stop = vi.spyOn(click, "stopPropagation");
        expect(target.dispatchEvent(click)).toBe(true);
        expect(click.defaultPrevented).toBe(false);
        expect(stop).not.toHaveBeenCalled();
    });
});

describe("profileDropPosition", () => {
    it("distinguishes sibling insertion edges from the nesting target", () => {
        expect(profileDropPosition("dev", "qa", 0.1, true, "tree", true)).toBe("before");
        expect(profileDropPosition("dev", "qa", 0.5, true, "tree", true)).toBe("inside");
        expect(profileDropPosition("group.dev", "group.qa", 0.9, true, "tree", true)).toBe("after");
        expect(profileDropPosition("dev", "qa", 0.2, true, "flat")).toBe("before");
        expect(profileDropPosition("dev", "qa", 0.8, true, "flat")).toBe("after");
    });

    it("keeps the previous tree action through small movements across either boundary", () => {
        expect(profileDropPosition("dev", "qa", 0.26, true, "tree", true, "before")).toBe("before");
        expect(profileDropPosition("dev", "qa", 0.74, true, "tree", true, "after")).toBe("after");
        expect(profileDropPosition("dev", "qa", 0.23, true, "tree", true, "inside")).toBe("inside");
        expect(profileDropPosition("dev", "qa", 0.77, true, "tree", true, "inside")).toBe("inside");
        expect(profileDropPosition("dev", "qa", 0.19, true, "tree", true, "inside")).toBe("before");
        expect(profileDropPosition("dev", "qa", 0.69, true, "tree", true, "after")).toBe("inside");
    });

    it("only offers manual order for movable siblings in natural order", () => {
        expect(profileDropPosition("dev", "qa", 0.1, false, "flat")).toBeNull();
        expect(profileDropPosition("dev", "qa", 0.1, false, "tree", true)).toBe("inside");
        expect(profileDropPosition("a.dev", "b.qa", 0.1, true, "flat")).toBeNull();
        expect(profileDropPosition("1", "qa", 0.1, true, "flat")).toBeNull();
        expect(profileDropPosition("1", "qa", 0.1, true, "tree", true)).toBeNull();
        expect(profileDropPosition("a.dev", "b.qa", 0.9, true, "tree", true)).toBeNull();
        expect(profileDropPosition("a.dev", "b.qa", 0.5, true, "tree", true)).toBe("inside");
        expect(profileDropPosition("dev", "dev", 0.1, true, "flat")).toBeNull();
    });
});

describe("flatDropMarkerKey", () => {
    it("marks the end of the last sibling's visible subtree without changing the drop target", () => {
        const keys = ["dev", "qa", "qa.child", "qa.child.leaf"];
        const drop = profileDropTarget("dev", "qa", "after", nextVisibleSiblings(keys, keys))!;
        expect(flatDropMarkerKey(keys, drop.target, drop.position)).toBe("qa.child.leaf");
        expect(drop).toEqual({ target: "qa", position: "after" });
    });

    it("uses only visible descendants and respects segment boundaries", () => {
        const visible = ["dev", "qa", "qa.child", "qa2.child"];
        expect(flatDropMarkerKey(visible, "qa", "after")).toBe("qa.child");
        expect(flatDropMarkerKey(visible, "qa", "before")).toBe("qa");
        expect(flatDropMarkerKey(visible, "dev", "after")).toBe("dev");
    });
});

describe("profileDropTarget", () => {
    const keys = ["qa", "qa.child", "dev", "test"];
    const next = nextVisibleSiblings(keys, keys);

    it("uses the same marker and drop destination from either side of an interior gap", () => {
        expect(profileDropTarget("test", "qa", "after", next)).toEqual({ target: "dev", position: "before" });
        expect(profileDropTarget("test", "dev", "before", next)).toEqual({ target: "dev", position: "before" });
        expect(profileDropTarget("test", "qa", "before", next)).toEqual({ target: "qa", position: "before" });
        expect(profileDropTarget("qa", "test", "after", next)).toEqual({ target: "test", position: "after" });
        expect(profileDropTarget("test", "qa", "inside", next)).toEqual({ target: "qa", position: "inside" });
    });

    it("skips the current slot and preserves distinct destinations on either side of a hidden sibling", () => {
        expect(profileDropTarget("dev", "qa", "after", next)).toBeNull();
        expect(profileDropTarget("dev", "test", "before", next)).toBeNull();
        const filtered = nextVisibleSiblings(["source", "qa", "hidden", "dev"], ["source", "qa", "dev"]);
        expect(profileDropTarget("source", "qa", "after", filtered)).toEqual({ target: "qa", position: "after" });
        expect(profileDropTarget("source", "dev", "before", filtered)).toEqual({ target: "dev", position: "before" });
    });
});

describe("profile drop preview", () => {
    const keys = ["qa", "qa.dev", "dev", "test"];
    const next = nextVisibleSiblings(keys, keys);
    const nest = (source: string, target: string) => resolveProfileDrop(source, target, "inside", next, () => keys);

    it("shows the resolved name when nesting or moving to root would collide", () => {
        expect(nest("dev", "qa")).toEqual({ target: "qa", position: "inside", destination: "qa.dev_1" });
        expect(nest("qa.dev", "")).toEqual({ target: "", position: "inside", destination: "dev_1" });
    });

    it("rejects self, descendant, current parent and redundant root moves", () => {
        expect(nest("qa", "qa")).toBeNull();
        expect(nest("qa", "qa.dev")).toBeNull();
        expect(nest("qa.dev", "qa")).toBeNull();
        expect(nest("qa", "")).toBeNull();
    });

    it("requires the release to match the preview, including the resolved name", () => {
        const preview = nest("dev", "qa");
        expect(sameProfileDrop(preview, nest("dev", "qa"))).toBe(true);
        expect(sameProfileDrop(preview, nest("dev", "test"))).toBe(false);
        expect(sameProfileDrop(preview, { target: "qa", position: "inside", destination: "qa.dev_2" })).toBe(false);
        expect(sameProfileDrop(preview, { target: "qa", position: "before" })).toBe(false);
        expect(sameProfileDrop(null, preview)).toBe(false);
        expect(sameProfileDrop(preview, null)).toBe(false);
    });

    it("accepts the same insertion gap approached from either side without resolving profile names", () => {
        const occupied = vi.fn(() => keys);
        const upper = resolveProfileDrop("test", "qa", "after", next, occupied);
        const lower = resolveProfileDrop("test", "dev", "before", next, occupied);
        expect(upper).toEqual({ target: "dev", position: "before" });
        expect(sameProfileDrop(upper, lower)).toBe(true);
        expect(occupied).not.toHaveBeenCalled();
    });
});

describe("profileDragScrollSpeed", () => {
    it("scrolls faster near either edge and stops outside the list or in its center", () => {
        const speed = (y: number) => profileDragScrollSpeed(y, 100, 300);
        expect(speed(101)).toBeLessThan(speed(110));
        expect(speed(110)).toBeLessThan(0);
        expect(speed(299)).toBeGreaterThan(speed(290));
        expect(speed(290)).toBeGreaterThan(0);
        expect([speed(99), speed(200), speed(301)]).toEqual([0, 0, 0]);
    });
});
