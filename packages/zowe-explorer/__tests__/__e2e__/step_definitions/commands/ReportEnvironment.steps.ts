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

import { After, Then, When } from "@cucumber/cucumber";
import { IConfigProfile, ProfileInfo } from "@zowe/imperative";
import * as path from "path";

const REPORT_TITLE = "## Zowe Explorer Environment Details";

/** Returns the value of a `|Item|Value|` row in the report table. */
function getRow(report: string, item: string): string {
    const row = report.split("\n").find((line) => line.startsWith(`|${item}|`));
    if (row == null) {
        throw new Error(`The environment details have no "${item}" row:\n${report}`);
    }
    return row.slice(item.length + 2, -1);
}

/** Reads the team configuration from the Zowe home folder that wdio.conf.ts points Zowe Explorer at. */
async function readTeamConfig(): Promise<ProfileInfo> {
    const profileInfo = new ProfileInfo("zowe");
    await profileInfo.readProfilesFromDisk({ homeDir: process.env.ZOWE_TEST_DIR ? path.resolve(process.env.ZOWE_TEST_DIR) : undefined });
    return profileInfo;
}

/** Collects the hosts and user IDs written in the given profiles and the profiles nested in them. */
function collectHostsAndUsers(profiles: Record<string, IConfigProfile> | undefined, values: Set<string>): void {
    for (const profile of Object.values(profiles ?? {})) {
        for (const key of ["host", "user"]) {
            const value: unknown = profile.properties?.[key];
            if (typeof value === "string" && value.length > 0) {
                values.add(value);
            }
        }
        collectHostsAndUsers(profile.profiles, values);
    }
}

After(async function () {
    if (this.reportEditor == null) {
        return;
    }
    // Close the untitled report without the prompt to save it.
    await browser.executeWorkbench(async (vscode, title: string) => {
        const report = vscode.workspace.textDocuments.find((doc) => doc.isUntitled && doc.getText().startsWith(title));
        if (report) {
            await vscode.window.showTextDocument(report);
            await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
        }
    }, REPORT_TITLE);
    this.reportEditor = undefined;
});

When("a user runs {string} from the command palette", async function (command: string) {
    await (await browser.getWorkbench()).executeQuickPick(`Zowe Explorer: ${command}`);
});

Then("a Markdown editor opens with the environment details", async function () {
    await browser.waitUntil(
        async () => {
            this.reportEditor = await browser.executeWorkbench((vscode) => {
                const doc = vscode.window.activeTextEditor?.document;
                return doc ? { languageId: doc.languageId, isUntitled: doc.isUntitled, text: doc.getText() } : undefined;
            });
            return this.reportEditor?.text.startsWith(REPORT_TITLE) ?? false;
        },
        { timeout: 10000, timeoutMsg: "The environment details did not open in an editor." }
    );
    await expect(this.reportEditor.languageId).toBe("markdown");
    await expect(this.reportEditor.isUntitled).toBe(true);
});

Then("the environment details show the running Zowe Explorer and VS Code versions", async function () {
    const running = await browser.executeWorkbench((vscode) => ({
        zoweExplorer: vscode.extensions.getExtension("Zowe.vscode-extension-for-zowe")?.packageJSON.version as string,
        vscode: `${vscode.env.appName} ${vscode.version}`,
    }));
    await expect(getRow(this.reportEditor.text, "Zowe Explorer")).toBe(running.zoweExplorer);
    await expect(getRow(this.reportEditor.text, "VS Code")).toBe(running.vscode);
});

Then("the environment details count the profiles in the team configuration by type", async function () {
    const profiles = (await readTeamConfig()).getAllProfiles();
    const reported = getRow(this.reportEditor.text, "Profiles");
    await expect(reported).not.toBe("none loaded");

    // Zowe Explorer only loads the profile types it supports, so compare the types it reports rather than every type in the config.
    for (const [, type, count] of reported.matchAll(/([\w-]+) \((\d+)\)/g)) {
        await expect(Number(count)).toBe(profiles.filter((profile) => profile.profType === type).length);
    }

    const testProfile = profiles.find((profile) => profile.profName === process.env.ZE_TEST_PROFILE_NAME);
    if (testProfile) {
        await expect(reported).toContain(`${testProfile.profType} (`);
    }
});

Then("the environment details describe the workspace by its kind and folder schemes only", async function () {
    // Anything beyond the kind, the shape and the "scheme (count)" pairs, such as a folder name, path or profile name, fails the match.
    const schemeCount = String.raw`[a-z][a-z0-9+.-]* \(\d+\)`;
    const kind = String.raw`(local|remote|virtual|mixed \((local, remote|local, virtual|remote, virtual|local, remote, virtual)\))`;
    const folders = String.raw`${kind}, (single folder|multi-root): ${schemeCount}(, ${schemeCount})*`;
    await expect(getRow(this.reportEditor.text, "Workspace")).toMatch(new RegExp(String.raw`^(none \(no folder open\)|${folders})$`));
});

Then("the environment details leave out profile names, hosts and user IDs", async function () {
    const report: string = this.reportEditor.text;
    const profileInfo = await readTeamConfig();
    const profiles = profileInfo.getAllProfiles();

    const hostsAndUsers = new Set<string>(process.env.ZE_TEST_PROFILE_USER ? [process.env.ZE_TEST_PROFILE_USER] : []);
    for (const layer of profileInfo.getTeamConfig().layers) {
        collectHostsAndUsers(layer.properties?.profiles, hostsAndUsers);
    }
    await expect([...hostsAndUsers].filter((value) => report.includes(value))).toEqual([]);

    // The report lists profile types on purpose, so skip profile names that are also type names, such as a profile named "zosmf".
    const types = new Set(profiles.map((profile) => profile.profType));
    const words = new Set(report.split(/[\s|,()]+/));
    const names = new Set(profiles.flatMap((profile) => profile.profName.split(".")));
    await expect([...names].filter((name) => !types.has(name) && words.has(name))).toEqual([]);
});
