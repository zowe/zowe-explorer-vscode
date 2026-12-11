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

import { After, Given, Then, When } from "@cucumber/cucumber";
import { browser, expect } from "@wdio/globals";
import { resolve } from "path";
import type * as vscode from "vscode";
import order from "../../../../__pageobjects__/ConfigEditorProfileOrder";
import { restoreZoweConfig } from "../../features/config-editor/utils";

const fixturePath = resolve("..", "ci", "zowe.config.json");
async function savedRootKeys(): Promise<string[]> {
    return browser.executeWorkbench(async (vsc: typeof vscode, target: string) => {
        const contents = await vsc.workspace.fs.readFile(vsc.Uri.file(target));
        return Object.keys(JSON.parse(Buffer.from(contents).toString("utf8")).profiles);
    }, fixturePath);
}

Given("the Config Editor is open with the shared team config", async function () {
    await browser.switchFrame(null);
    this.originalRootKeys = await savedRootKeys();
    await browser.executeWorkbench(async (vsc: typeof vscode, target: string) => {
        await vsc.commands.executeCommand("zowe.configEditor", vsc.Uri.file(target));
    }, fixturePath);
    const workbench = await browser.getWorkbench();
    await workbench.getEditorView().openEditor("Config Editor");
    const [webview] = await workbench.getAllWebviews();
    await webview.wait();
    await webview.open();
});

After({ tags: "@profile-order" }, async () => {
    try {
        await browser.releaseActions();
    } finally {
        await restoreZoweConfig();
    }
});

When("the user starts dragging profile {string} for reordering", (key: string) => order.startDrag(key));
When(/^the user hovers over the (top|bottom) edge of profile "([^"]+)"$/, (edge: "top" | "bottom", key: string) => order.hoverEdge(key, edge));
When("the user drops in the gap between profiles {string} and {string}", (above: string, below: string) => order.dropInGap(above, below));
When("the user releases the dragged profile", () => order.release());

Then("one insertion line is centered between profiles {string} and {string}", async (above: string, below: string) => {
    await browser.waitUntil(() => order.hasCenteredLine(above, below), {
        timeoutMsg: `Expected one insertion line halfway between ${above} and ${below}`,
    });
});

When("the user hovers over the bottom edge of the last root profile", async () => {
    const keys = await order.visibleRootKeys();
    await order.hoverEdge(keys[keys.length - 1], "bottom");
});

Then("{string} is the last root profile in the editor", async function (key: string) {
    const expected = [...this.originalRootKeys.filter((name: string) => name !== key), key];
    await order.waitForRootOrder(expected);
});

Then(/^the root profiles (in the editor|on disk) start with "([^"]+)"$/, async function (location: string, leading: string) {
    const prefix = leading.split(", ");
    // The remaining siblings must also retain their original positions, including after a rename.
    const expected = [...prefix, ...this.originalRootKeys.slice(prefix.length)];
    if (location === "on disk") {
        expect(await savedRootKeys()).toEqual(expected);
    } else {
        await order.waitForRootOrder(expected);
    }
});

When(/^the user (undoes|redoes) the profile reorder$/, async (action: string) => {
    await browser.$(`[data-testid='${action === "undoes" ? "undo" : "redo"}-change']`).click();
});
