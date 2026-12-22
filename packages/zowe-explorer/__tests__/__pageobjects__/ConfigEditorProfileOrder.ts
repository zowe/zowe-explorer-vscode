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

import { browser } from "@wdio/globals";

const listSelector = ".panel.active [data-profile-list]";

class ConfigEditorProfileOrder {
    private row(key: string) {
        return browser.$(`${listSelector} [data-profile-drop-key=${JSON.stringify(key)}]`);
    }

    private pointer() {
        // Reuse the same pressed mouse across steps so assertions can inspect the drag before release.
        return browser.action("pointer", { id: "profile-drag", parameters: { pointerType: "mouse" } });
    }

    public async startDrag(key: string): Promise<void> {
        const row = this.row(key);
        await row.waitForDisplayed();
        await row.execute((element: HTMLElement) => element.scrollIntoView({ block: "nearest" }));
        await this.pointer().move({ origin: row }).down().move({ origin: row, x: 8 }).perform(true);
    }

    public async hoverEdge(key: string, edge: "top" | "bottom"): Promise<void> {
        const row = this.row(key);
        const offset = await row.execute((element: HTMLElement) => {
            element.scrollIntoView({ block: "center", inline: "nearest" });
            // Center the pointer in the insertion zone to leave room for WebDriver coordinate rounding.
            // Flat rows use each half for reordering. Tree rows reserve the middle half for nesting.
            const flat = element.closest("[data-profile-list]")?.getAttribute("data-view-mode") === "flat";
            return Math.round(element.getBoundingClientRect().height * (flat ? 1 / 4 : 3 / 8));
        });
        await this.pointer()
            .move({ origin: row, y: edge === "top" ? -offset : offset })
            .perform(true);
    }

    public async hoverAfterLastRoot(): Promise<void> {
        const keys = await this.visibleRootKeys();
        await this.hoverEdge(keys[keys.length - 1], "bottom");
        // In flat view the last root's insertion marker appears on its last visible descendant.
        await browser.$(`${listSelector} [data-drop-position="after"]`).waitForExist({
            timeoutMsg: "Expected an insertion line after the last root profile before releasing the drag",
        });
    }

    public async release(): Promise<void> {
        await this.pointer().up().perform();
    }

    public async dropInGap(upper: string, lower: string): Promise<void> {
        const upperRow = this.row(upper);
        const offset = await browser.execute(
            (above: HTMLElement, below: HTMLElement) => {
                const a = above.getBoundingClientRect();
                const b = below.getBoundingClientRect();
                return Math.round((a.bottom + b.top) / 2 - (a.top + a.height / 2));
            },
            await upperRow.getElement(),
            await this.row(lower).getElement()
        );
        await this.pointer().move({ origin: upperRow, y: offset }).up().perform();
    }

    private async visibleRootKeys(): Promise<string[]> {
        return browser.execute(
            (list: string) =>
                Array.from(document.querySelectorAll<HTMLElement>(`${list} [data-profile-drop-key]`), (row) => row.dataset.profileDropKey).filter(
                    (key) => key && !key.includes(".")
                ),
            listSelector
        );
    }

    public async waitForRootOrder(expected: string[]): Promise<void> {
        await browser.waitUntil(async () => JSON.stringify(await this.visibleRootKeys()) === JSON.stringify(expected), {
            timeoutMsg: `Expected root profile order: ${expected.join(", ")}`,
        });
    }

    public async hasCenteredLine(upper: string, lower: string): Promise<boolean> {
        return browser.execute(
            (list: string, upperKey: string, lowerKey: string) => {
                const container = document.querySelector(list);
                const rowBounds = (key: string) => container.querySelector(`[data-profile-drop-key="${CSS.escape(key)}"]`).getBoundingClientRect();
                const gapTop = rowBounds(upperKey).bottom;
                const gapBottom = rowBounds(lowerKey).top;
                // The insertion line is a CSS pseudo-element on the tree wrapper or flat row.
                const lines = Array.from(container.querySelectorAll(".profile-tree-node, .profile-list-item")).flatMap((host) => {
                    const line = getComputedStyle(host, "::before");
                    if (line.content === "none" || line.content === "normal" || line.visibility !== "visible" || parseFloat(line.height) <= 0)
                        return [];
                    const top = host.getBoundingClientRect().top + host.clientTop + parseFloat(line.top) + new DOMMatrixReadOnly(line.transform).m42;
                    const height = parseFloat(line.height);
                    return [{ top, bottom: top + height }];
                });
                return (
                    lines.length === 1 &&
                    lines[0].top > gapTop &&
                    lines[0].bottom < gapBottom &&
                    Math.abs((lines[0].top + lines[0].bottom) / 2 - (gapTop + gapBottom) / 2) <= 0.5
                );
            },
            listSelector,
            upper,
            lower
        );
    }
}

export default new ConfigEditorProfileOrder();
