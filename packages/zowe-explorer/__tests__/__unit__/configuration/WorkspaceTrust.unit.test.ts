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

import { Mock } from "vitest";

import * as vscode from "vscode";

// Use the real module (instead of the manual mock applied in vitest.setup.ts) so that
// AppSettings and TrustedConfigManager exist as spy targets.
vi.mock("@zowe/imperative", async (importOriginal) => ({ ...(await importOriginal<any>()) }));
import { FileManagement, Gui, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { TrustedConfigManager } from "@zowe/imperative";
import {
    TRUST_PROMPT_TRUST_BUTTON,
    TRUST_TOAST_REVIEW_BUTTON,
    getUntrustedDirs,
    getWorkspaceTrustState,
    setWorkspaceTrustState,
    showTrustNotification,
    raiseTrustPrompt,
    reviewWorkspaceTrust,
    enterRestrictedMode,
    isSessionReady,
    setSessionState,
    getUntrustedTrustSubjects,
    applyTrustDecision,
    initializeWorkspaceTrust,
    pinStartupProject,
    gateIfProjectChanged,
    invalidateTrustDecisionCache,
    setAncestorConfigDiscovery,
    watchGlobalTrustSetting,
    trustChecksDisabledBy,
    runExclusive,
} from "../../../src/configuration/WorkspaceTrust";
import { WorkspaceTrustFlag } from "../../../src/configuration/WorkspaceTrustFlag";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";

function createGlobalMocks(): { [key: string]: Mock } {
    const executeCommand = vi.fn();
    const workspaceFolders = vi.fn().mockReturnValue([]);
    const workspaceFile = vi.fn().mockReturnValue(undefined);
    const createTreeView = vi.fn().mockReturnValue({ message: undefined, dispose: vi.fn() });

    Object.defineProperty(vscode.commands, "executeCommand", { value: executeCommand, configurable: true });
    Object.defineProperty(vscode.workspace, "workspaceFolders", { get: workspaceFolders, configurable: true });
    Object.defineProperty(ZoweVsCodeExtension, "workspaceRoot", {
        get: () => ((workspaceFolders() as vscode.WorkspaceFolder[]) ?? []).find((folder) => folder.uri.scheme === "file"),
        configurable: true,
    });
    Object.defineProperty(vscode.workspace, "workspaceFile", { get: workspaceFile, configurable: true });
    Object.defineProperty(vscode.window, "createTreeView", { value: createTreeView, configurable: true });

    // Simulates the persisted trustedProjectDirs list: add() makes a directory trusted for later list() calls.
    const persistedTrustedDirs = ["/trusted/project"];
    invalidateTrustDecisionCache();
    const trustedList = vi.spyOn(TrustedConfigManager, "list").mockImplementation(() => [...persistedTrustedDirs]);
    vi.spyOn(TrustedConfigManager, "isDirTrustedWithoutPrompt").mockImplementation((dir: string) => trustedList().includes(dir));

    const trustStorageData: Record<string, unknown> = {};
    initializeWorkspaceTrust({
        globalState: {
            get: (key: string, defaultValue?: unknown) => trustStorageData[key] ?? defaultValue,
            update: (key: string, value: unknown) => {
                trustStorageData[key] = value;
                return Promise.resolve();
            },
        },
        subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    const trustedConfigAdd = vi.spyOn(TrustedConfigManager, "add").mockImplementation((_home: string, dir: string) => {
        persistedTrustedDirs.push(dir);
    });
    const getZoweDir = vi.spyOn(FileManagement, "getZoweDir").mockReturnValue("/home/user/.zowe");
    // CI runners set CI=true, which turns trust checks off; tests opt in to that explicitly.
    vi.stubEnv("CI", "");
    vi.stubEnv("ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS", "");
    const warningMessage = vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
    const infoMessage = vi.spyOn(Gui, "infoMessage").mockResolvedValue(undefined);
    const loggerWarn = vi.spyOn(ZoweLogger, "warn").mockImplementation(() => {});

    return {
        executeCommand,
        workspaceFolders,
        workspaceFile,
        createTreeView,
        trustedList,
        trustedConfigAdd,
        trustStorageData,
        getZoweDir,
        warningMessage,
        infoMessage,
        loggerWarn,
    } as unknown as { [key: string]: Mock };
}

const decisionSet = (workspace: string[], ancestors: string[] = []) => ({ workspace, ancestors, all: [...workspace, ...ancestors] });
const folder = (fsPath: string, scheme = "file"): vscode.WorkspaceFolder => ({ uri: { fsPath, scheme } as vscode.Uri, name: fsPath, index: 0 });

describe("WorkspaceTrust Unit Tests", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("getUntrustedDirs", () => {
        it("asks only about the project folder, not about secondary folders", () => {
            const globalMocks = createGlobalMocks();
            // The project folder is trusted. The secondary folder is not, but Zowe Explorer reads
            // no configuration from it, so it doesn't need trust.
            globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project"), folder("/some/other/project")]);
            expect(getUntrustedDirs()).toEqual([]);

            // An untrusted project folder needs trust
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project"), folder("/trusted/project")]);
            expect(getUntrustedDirs()).toEqual(["/some/other/project"]);
        });

        it("returns an empty list when there are no workspace folders", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue(undefined);

            expect(getUntrustedDirs()).toEqual([]);
        });

        it("re-reads the trusted list on every call so directories trusted mid-session are respected", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/original/project"), folder("/added/project")]);
            // Before the user trusts the project folder, it needs trust...
            globalMocks.trustedList.mockReturnValueOnce([]);
            expect(getUntrustedDirs()).toEqual(["/original/project"]);
            // ...after trusting it, nothing does: the secondary folder never needs trust
            globalMocks.trustedList.mockReturnValueOnce(["/original/project"]);
            expect(getUntrustedDirs()).toEqual([]);
        });

        it("ignores virtual filesystem folders (e.g. Zowe Explorer's own mounts)", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([
                folder("/lpar.zosmf/SOME.DATASET", "zowe-ds"),
                folder("/lpar.zosmf/u/user", "zowe-uss"),
                folder("/some/other/project"),
            ]);

            expect(getUntrustedDirs()).toEqual(["/some/other/project"]);
        });

        it("canonicalizes symlinked paths before comparing against the trusted list", () => {
            const globalMocks = createGlobalMocks();
            // e.g. /tmp -> /private/tmp on macOS
            vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p.replace(/^\/tmp\//, "/private/tmp/"));
            globalMocks.trustedList.mockReturnValue(["/private/tmp/zowe-trust-test"]);
            globalMocks.workspaceFolders.mockReturnValue([folder("/tmp/zowe-trust-test")]);

            expect(getUntrustedDirs()).toEqual([]);
        });

        it("lists a saved workspace file as needing trust, even when every folder is virtual", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/lpar.zosmf/SOME.DATASET", "zowe-ds")]);
            globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/shared/project/team.code-workspace" });

            expect(getUntrustedDirs()).toEqual([]);
            expect(getUntrustedTrustSubjects()).toEqual(["/shared/project/team.code-workspace"]);
        });

        it("reviews, remembers and revokes a provider-backed workspace file independently of its folders", async () => {
            const mocks = createGlobalMocks();
            const resource = "vfs://tenant/team.code-workspace";
            const removeDir = vi.spyOn(TrustedConfigManager, "remove");
            mocks.workspaceFolders.mockReturnValue([folder("/repository", "vfs")]);
            mocks.workspaceFile.mockReturnValue(vscode.Uri.parse(resource));
            await setWorkspaceTrustState("pending");

            expect(getUntrustedTrustSubjects()).toEqual([resource]);
            mocks.warningMessage.mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);
            await reviewWorkspaceTrust();
            expect(mocks.warningMessage.mock.calls[0][1].vsCodeOpts.detail).toContain(resource);
            expect(getWorkspaceTrustState()).toBe("trusted");
            expect(mocks.trustStorageData["zowe.trustedWorkspaceFiles"]).toEqual([resource]);
            expect(mocks.trustedConfigAdd).not.toHaveBeenCalled();

            // A new URI instance for the same saved file reuses its approval.
            mocks.workspaceFile.mockReturnValue(vscode.Uri.parse(resource));
            expect(getUntrustedTrustSubjects()).toEqual([]);
            mocks.warningMessage.mockImplementation((_msg, options) => {
                // A different saved file may be open by the time the user confirms revocation.
                mocks.workspaceFile.mockReturnValue(vscode.Uri.parse("vfs://other/team.code-workspace"));
                return Promise.resolve(options.items.find((item: vscode.MessageItem) => item.title === "Revoke Trust"));
            });
            await reviewWorkspaceTrust();
            expect(mocks.trustStorageData["zowe.trustedWorkspaceFiles"]).toEqual([]);
            mocks.workspaceFile.mockReturnValue(vscode.Uri.parse(resource));
            expect(getUntrustedTrustSubjects()).toEqual([resource]);
            expect(getWorkspaceTrustState()).toBe("untrusted");
            expect(removeDir).not.toHaveBeenCalled();
        });

        it("scopes provider consent to the exact resource without disclosing private URI components", async () => {
            const mocks = createGlobalMocks();
            const file = vscode.Uri.parse("vfs://user:password@host/team.code-workspace?token=secret#revision");
            mocks.workspaceFile.mockReturnValue(file);
            const [subject] = getUntrustedTrustSubjects();
            expect(subject).toMatch(/^vfs:\/\/host\/team\.code-workspace#[0-9a-f]{64}$/);
            await applyTrustDecision(true, [subject]);
            expect(mocks.trustStorageData["zowe.trustedWorkspaceFiles"]).toEqual([subject]);
            expect(getUntrustedTrustSubjects()).toEqual([]);

            for (const change of [
                { scheme: "other" },
                { authority: "user:password@other" },
                { authority: "user:password@HOST" },
                { authority: "other:password@host" },
                { path: "/other.code-workspace" },
                { query: "token=changed" },
                { fragment: "other" },
            ]) {
                mocks.workspaceFile.mockReturnValue(file.with(change));
                expect(getUntrustedTrustSubjects()).toHaveLength(1);
            }
        });

        it("keeps a replacement workspace file pending when approval was for the previous provider URI", async () => {
            const mocks = createGlobalMocks();
            const previous = "vfs://first/team.code-workspace";
            const replacement = "vfs://second/team.code-workspace";
            mocks.workspaceFile.mockReturnValue(vscode.Uri.parse(previous));
            await setWorkspaceTrustState("pending");
            mocks.warningMessage.mockImplementationOnce(() => {
                mocks.workspaceFile.mockReturnValue(vscode.Uri.parse(replacement));
                return Promise.resolve(TRUST_PROMPT_TRUST_BUTTON);
            });

            await reviewWorkspaceTrust();
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(getUntrustedTrustSubjects()).toEqual([replacement]);
            expect(mocks.trustStorageData["zowe.trustedWorkspaceFiles"]).toBeUndefined();
            expect(mocks.trustedConfigAdd).not.toHaveBeenCalled();
        });

        it("ignores untitled workspace files", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFile.mockReturnValue({ scheme: "untitled", fsPath: "/Untitled-1.code-workspace" });

            expect(getUntrustedTrustSubjects()).toEqual([]);
        });

        it("skips a workspace file that was explicitly trusted (consent in global state)", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/shared/project/team.code-workspace" });
            globalMocks.trustStorageData["zowe.trustedWorkspaceFiles"] = ["/shared/project/team.code-workspace"];

            expect(getUntrustedTrustSubjects()).toEqual([]);
        });

        it("records workspace-file consent in global state, not in trustedProjectDirs", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/shared/project/team.code-workspace" });
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);

            await applyTrustDecision(true, ["/some/other/project", "/shared/project/team.code-workspace"]);

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/some/other/project");
            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalledWith("/home/user/.zowe", "/shared/project/team.code-workspace");
            expect(globalMocks.trustStorageData["zowe.trustedWorkspaceFiles"]).toEqual(["/shared/project/team.code-workspace"]);
        });
    });

    describe("setWorkspaceTrustState", () => {
        it("sets the tri-state context and maps pending to an untrusted boolean context", async () => {
            const globalMocks = createGlobalMocks();

            await setWorkspaceTrustState("pending");
            expect(globalMocks.executeCommand).toHaveBeenCalledWith("setContext", "zowe.workspaceTrustState", "pending");
            expect(globalMocks.executeCommand).toHaveBeenCalledWith("setContext", "zowe.workspaceTrusted", false);
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);

            await setWorkspaceTrustState("trusted");
            expect(globalMocks.executeCommand).toHaveBeenCalledWith("setContext", "zowe.workspaceTrustState", "trusted");
            expect(globalMocks.executeCommand).toHaveBeenCalledWith("setContext", "zowe.workspaceTrusted", true);
            expect(WorkspaceTrustFlag.isTrusted).toBe(true);
        });
    });

    describe("showTrustNotification", () => {
        it("offers Review Trust and Ignore on the toast", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            globalMocks.warningMessage.mockResolvedValue(undefined);

            await showTrustNotification();

            expect(globalMocks.warningMessage).toHaveBeenCalledWith(expect.any(String), {
                items: [{ title: "Review Trust" }, { title: "Ignore" }],
            });
            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
        });

        it("persists the directories and enters the trusted state after Review Trust and a modal Trust", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification();

            expect(globalMocks.warningMessage.mock.calls[1][1].vsCodeOpts.modal).toBe(true);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/some/other/project");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });

        it("persists the canonical path for a symlinked workspace folder when trust is granted", async () => {
            const globalMocks = createGlobalMocks();
            vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p.replace(/^\/tmp\//, "/private/tmp/"));
            globalMocks.workspaceFolders.mockReturnValue([folder("/tmp/zowe-trust-test")]);
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification();

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/private/tmp/zowe-trust-test");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });

        it("leaves the trust decision pending when the user selects Ignore", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            globalMocks.warningMessage.mockImplementationOnce((_message: string, options: { items: vscode.MessageItem[] }) =>
                Promise.resolve(options.items[1])
            );
            await setWorkspaceTrustState("pending");

            await showTrustNotification();

            expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
        });

        it("leaves the current state unchanged when the toast is dismissed", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.warningMessage.mockResolvedValue(undefined);
            await setWorkspaceTrustState("pending");

            await showTrustNotification();

            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("pending");
        });

        it("only trusts the locations shown in the modal, and stays pending for ones added since", async () => {
            const globalMocks = createGlobalMocks();
            await setWorkspaceTrustState("pending");
            globalMocks.workspaceFolders.mockReturnValue([folder("/first")]);
            // While the dialog is open, a saved workspace file appears (e.g. Save Workspace As).
            // The dialog never listed it, so the user's answer doesn't cover it.
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockImplementationOnce(() => {
                globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/elsewhere/team.code-workspace" });
                invalidateTrustDecisionCache();
                return Promise.resolve(TRUST_PROMPT_TRUST_BUTTON);
            });

            await showTrustNotification();

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/first");
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            // The user is asked again about the workspace file
            expect(globalMocks.warningMessage).toHaveBeenCalledTimes(3);
            expect(globalMocks.warningMessage.mock.calls[2][0]).toBe("Zowe Explorer is disabled until you review folder trust in this workspace.");
        });

        it("does not trust a folder that was removed while the toast was open", async () => {
            const globalMocks = createGlobalMocks();
            await setWorkspaceTrustState("pending");
            // The toast appears while /removed is the project folder...
            globalMocks.workspaceFolders.mockReturnValue([folder("/removed"), folder("/kept")]);
            globalMocks.warningMessage
                .mockImplementationOnce(() => {
                    // ...and the user removes it before selecting Review Trust, so /kept becomes the project folder
                    globalMocks.workspaceFolders.mockReturnValue([folder("/kept")]);
                    invalidateTrustDecisionCache();
                    return Promise.resolve(TRUST_TOAST_REVIEW_BUTTON);
                })
                .mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification();

            // the dialog lists the folders that need trust when it opens, not when the toast appeared
            expect(globalMocks.warningMessage.mock.calls[1][1].vsCodeOpts.detail).not.toContain("/removed");

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/kept");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });
    });

    describe("raiseTrustPrompt", () => {
        it("uses 'this folder' in the bullets when one workspace folder is listed", async () => {
            const showWarningMessage = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);

            await raiseTrustPrompt(decisionSet(["/projects/my-app"]));

            const detail = showWarningMessage.mock.calls[0][1].detail;
            expect(detail).toContain("Trusting allows files in this folder, now and in the future, to:\n  • Change Zowe Explorer settings");
        });

        it.each([
            {
                ancestors: ["/projects"],
                header: "/projects (parent folder with Zowe team configuration)",
                effects: "Trusting allows files in this folder, now and in the future, to define mainframe connections",
            },
            {
                ancestors: ["/projects", "/home/me"],
                header: "/projects (parent folder with Zowe team configuration)\n/home/me (parent folder with Zowe team configuration)",
                effects: "Trusting allows files in these folders, now and in the future, to define mainframe connections",
            },
        ])("lists only labelled parent folders when only $ancestors need trust", async ({ ancestors, header, effects }) => {
            const showWarningMessage = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);

            await raiseTrustPrompt(decisionSet([], ancestors));

            const detail = showWarningMessage.mock.calls[0][1].detail;
            expect(detail.startsWith(`${header}\n\n${effects}`)).toBe(true);
            expect(detail).not.toContain("no untrusted workspace folders");
            // each folder is listed once
            for (const dir of ancestors) {
                expect(detail.split(dir).length - 1).toBe(1);
            }
            // Zowe Explorer reads no settings from parent folders
            expect(detail).not.toContain("Change Zowe Explorer settings");
        });

        it.each([
            {
                subjects: decisionSet(["/projects/my-app"]),
                heading: "Trust this folder in Zowe Explorer?",
                paths: "/projects/my-app",
            },
            {
                subjects: decisionSet(["/projects/my-app", "/projects/team.code-workspace"], ["/projects"]),
                heading: "Trust these folders in Zowe Explorer?",
                paths: "/projects/my-app\n/projects/team.code-workspace\n/projects (parent folder with Zowe team configuration)",
            },
        ])("shows $heading above the paths and explanation and defaults to Don't Trust", async ({ subjects, heading, paths }) => {
            const showWarningMessage = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);

            await raiseTrustPrompt(subjects);

            expect(showWarningMessage).toHaveBeenCalledWith(
                heading,
                expect.objectContaining({
                    modal: true,
                    detail: expect.stringContaining(`${paths}\n\nTrusting allows files`),
                }),
                { title: "Don't Trust" },
                { title: "Trust" }
            );
            expect(showWarningMessage.mock.calls[0][1]).toMatchObject({
                detail: expect.stringContaining(
                    "  • Change Zowe Explorer settings (.vscode/settings.json, .code-workspace)\n" +
                        "  • Define mainframe connections (zowe.config.json, zowe.config.user.json)\n\n"
                ),
            });
            expect(showWarningMessage.mock.calls[0][1].detail).not.toContain("Possible files");
            expect(showWarningMessage.mock.calls[0][1]).toMatchObject({
                detail: expect.stringMatching(/disabled until you review folder trust\. Trust decisions are stored in Zowe's global settings\.$/),
            });
        });
    });

    describe("reviewWorkspaceTrust", () => {
        it("offers trust management when all workspace folders are already trusted", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
            await setWorkspaceTrustState("trusted");
            globalMocks.warningMessage.mockResolvedValue(undefined); // Esc = Keep Trusting

            await reviewWorkspaceTrust();

            expect(globalMocks.warningMessage).toHaveBeenCalledWith(
                expect.stringContaining("/trusted/project"),
                expect.objectContaining({ vsCodeOpts: expect.objectContaining({ modal: true }) })
            );
            expect(getWorkspaceTrustState()).toBe("trusted");
        });

        it("completes deferred activation when the last untrusted folder was removed while restricted", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            const deferredActivation = vi.fn().mockResolvedValue(undefined);
            await setWorkspaceTrustState("pending");
            enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, deferredActivation);
            // The untrusted folder is removed; only trusted folders remain.
            globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);

            await reviewWorkspaceTrust();

            expect(deferredActivation).toHaveBeenCalledTimes(1);
            expect(getWorkspaceTrustState()).toBe("trusted");
            expect(globalMocks.infoMessage).not.toHaveBeenCalled();
        });

        it("treats cancelling the modal dialog as declining trust", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            await setWorkspaceTrustState("pending");
            globalMocks.warningMessage.mockResolvedValue(undefined);

            await reviewWorkspaceTrust();

            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("untrusted");
        });
    });

    describe("enterRestrictedMode", () => {
        it("registers empty tree views with a banner message and raises the trust notification", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;

            enterRestrictedMode(context, vi.fn().mockResolvedValue(undefined));

            expect(globalMocks.createTreeView.mock.calls.map((call) => call[0])).toEqual([
                "zowe.ds.explorer",
                "zowe.uss.explorer",
                "zowe.jobs.explorer",
            ]);
            expect(context.subscriptions.length).toBe(3);
            expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        });
    });
});

describe("project folder changes without a window reload", () => {
    afterEach(() => {
        setSessionState("inactive");
        vi.restoreAllMocks();
    });

    it("records the startup project folder before checking parent folders for team configuration", async () => {
        const mocks = createGlobalMocks();
        const { activate } = await import("../../../src/extension");
        const { ProfilesUtils } = await import("../../../src/utils/ProfilesUtils");
        const { SharedInit } = await import("../../../src/trees/shared/SharedInit");
        const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
        mocks.trustedList.mockReturnValue(["/a", "/b"]);
        mocks.workspaceFolders.mockReturnValue([folder("/a")]);
        // The project folder changes while startup checks parent folders. Both folders are trusted,
        // but the window must still reload because it started with /a.
        vi.spyOn(ProfilesUtils, "discoverUntrustedConfigDirs").mockImplementation(async () => {
            mocks.workspaceFolders.mockReturnValue([folder("/b")]);
            return [];
        });
        vi.spyOn(SharedInit, "initZoweLogger").mockResolvedValue(undefined);
        const initProfiles = vi.spyOn(ProfilesUtils, "initializeZoweProfiles");
        try {
            await activate(context);

            expect(getWorkspaceTrustState()).toBe("reloadRequired");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            expect(initProfiles).not.toHaveBeenCalled();
            expect(mocks.createTreeView).toHaveBeenCalledTimes(3);
        } finally {
            setAncestorConfigDiscovery(undefined);
        }
    });

    it.each([
        ["/a", "/b"],
        [undefined, "/b"],
        ["/a", undefined],
    ])("requires a window reload after the project folder changes from %s to %s", async (a, b) => {
        const mocks = createGlobalMocks();
        const folders = (root?: string) => [folder("/virtual", "zowe-uss"), ...(root ? [folder(root)] : [])];
        mocks.workspaceFolders.mockReturnValue(folders(a));
        pinStartupProject();
        setSessionState("active");
        await setWorkspaceTrustState("trusted");

        mocks.workspaceFolders.mockReturnValue(folders(b));
        expect(gateIfProjectChanged()).toBe(true);
        expect(WorkspaceTrustFlag.isTrusted).toBe(false);
        // Switching back to the original folder and granting trust still doesn't re-enable this window. Only a reload does.
        mocks.workspaceFolders.mockReturnValue(folders(a));
        await applyTrustDecision(true, []);
        expect(getWorkspaceTrustState()).toBe("reloadRequired");
        expect(isSessionReady()).toBe(false);
        expect(mocks.trustedConfigAdd).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(mocks.warningMessage).toHaveBeenCalledTimes(1));
        expect(mocks.executeCommand).not.toHaveBeenCalledWith("workbench.action.reloadWindow");

        mocks.warningMessage.mockResolvedValue("Reload Window");
        await reviewWorkspaceTrust();
        expect(mocks.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
    });

    it("disables Zowe Explorer as soon as the project folder changes, and ignores a trust grant already waiting", async () => {
        const mocks = createGlobalMocks();
        const { runExclusive, setTrustResumeHandler } = await import("../../../src/configuration/WorkspaceTrust");
        const { onWorkspaceFoldersChanged } = await import("../../../src/extension");
        mocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        pinStartupProject();
        setSessionState("active");
        await setWorkspaceTrustState("trusted");
        const resume = vi.fn().mockResolvedValue(undefined);
        setTrustResumeHandler(resume);
        let release!: () => void;
        const wait = new Promise<void>((resolve) => (release = resolve));
        const busy = runExclusive(() => wait);
        const queuedGrant = applyTrustDecision(true, []);
        try {
            mocks.workspaceFolders.mockReturnValue([folder("/b")]);
            const changed = onWorkspaceFoldersChanged();
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            release();
            await Promise.all([busy, queuedGrant, changed]);
            expect(resume).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("reloadRequired");
        } finally {
            release();
            setTrustResumeHandler(undefined);
        }
    });

    it("retains the startup project when a secondary folder is added", async () => {
        const mocks = createGlobalMocks();
        mocks.workspaceFolders.mockReturnValue([folder("/a")]);
        pinStartupProject();
        await setWorkspaceTrustState("trusted");
        mocks.workspaceFolders.mockReturnValue([folder("/a"), folder("/b")]);
        expect(gateIfProjectChanged()).toBe(false);
        expect(WorkspaceTrustFlag.isTrusted).toBe(true);
        expect(mocks.warningMessage).not.toHaveBeenCalled();
    });
});

describe("declining trust while Zowe Explorer is running (disabled, not shut down)", () => {
    afterEach(() => {
        // Without this, spies keep their call history across tests: vi.spyOn on an
        // already-spied method returns the same spy
        vi.restoreAllMocks();
    });

    it("declining disables Zowe Explorer but keeps the session so it can resume later", async () => {
        const globalMocks = createGlobalMocks();
        const { hasSessionStarted } = await import("../../../src/configuration/WorkspaceTrust");
        setSessionState("active");
        try {
            await applyTrustDecision(false, ["/some/other/project"]);
            expect(getWorkspaceTrustState()).toBe("untrusted");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            // The session isn't shut down, so trusting again resumes it in place
            expect(hasSessionStarted()).toBe(true);
            expect(isSessionReady()).toBe(false);
        } finally {
            setSessionState("inactive");
        }
    });

    it("declining while running shows the disabled message and refreshes the trees", async () => {
        const globalMocks = createGlobalMocks();
        const { setTreeVisibilityRefresher } = await import("../../../src/configuration/WorkspaceTrust");
        const treeRefresh = vi.fn();
        setTreeVisibilityRefresher(treeRefresh);
        globalMocks.warningMessage.mockResolvedValue(undefined);
        await setWorkspaceTrustState("trusted");
        setSessionState("active");
        try {
            await applyTrustDecision(false, ["/some/other/project"]);
            // The trees refresh to show the welcome content for an untrusted folder
            expect(treeRefresh).toHaveBeenCalled();
            // The user is told once that Zowe Explorer is disabled, with a Review Trust button
            await vi.waitFor(() =>
                expect(globalMocks.warningMessage).toHaveBeenCalledWith(expect.stringContaining("disabled"), {
                    items: [TRUST_TOAST_REVIEW_BUTTON],
                })
            );
        } finally {
            setSessionState("inactive");
            setTreeVisibilityRefresher(undefined);
        }
    });

    it("trusting a disabled session resumes it in place", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const { setTrustResumeHandler } = await import("../../../src/configuration/WorkspaceTrust");
        const resume = vi.fn().mockResolvedValue(undefined);
        setTrustResumeHandler(resume);
        setSessionState("active");
        try {
            await applyTrustDecision(true, []);
            expect(getWorkspaceTrustState()).toBe("trusted");
            expect(resume).toHaveBeenCalledTimes(1);
        } finally {
            setSessionState("inactive");
            setTrustResumeHandler(undefined);
        }
    });

    it("reports the trusted state only after resuming succeeds, then notifies extenders", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const { setTrustResumeHandler, setTrustResumedNotifier } = await import("../../../src/configuration/WorkspaceTrust");
        const order: string[] = [];
        const resume = vi.fn().mockImplementation(() => {
            expect(isSessionReady()).toBe(false);
            // Commands and API clients stay disabled until resuming finishes
            order.push(`resume:${getWorkspaceTrustState()}:${String(WorkspaceTrustFlag.isTrusted)}`);
            return Promise.resolve();
        });
        const notify = vi.fn().mockImplementation(() => {
            order.push(`notify:${getWorkspaceTrustState()}`);
        });
        setTrustResumeHandler(resume);
        setTrustResumedNotifier(notify);
        setSessionState("active");
        await setWorkspaceTrustState("pending");
        try {
            await applyTrustDecision(true, []);
            expect(order).toEqual(["resume:pending:false", "notify:trusted"]);
            expect(isSessionReady()).toBe(true);
        } finally {
            setSessionState("inactive");
            setTrustResumeHandler(undefined);
            setTrustResumedNotifier(undefined);
        }
    });

    it("does not re-prompt when the remaining untrusted locations were all previously declined", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/declined/project")]);
        globalMocks.trustedList.mockReturnValue([]);
        // The user declined this folder earlier in the session
        await applyTrustDecision(false, ["/declined/project"]);
        globalMocks.warningMessage.mockClear();

        // An unrelated change runs the trust check again (e.g. a secondary folder is added)
        await applyTrustDecision(true, []);

        expect(getWorkspaceTrustState()).toBe("untrusted");
        expect(globalMocks.warningMessage).not.toHaveBeenCalled();
    });

    it("requires a reload when the project folder changes while resuming", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        pinStartupProject();
        globalMocks.trustedList.mockReturnValue(["/trusted/project", "/other/root"]);
        const { setTrustResumeHandler, setTrustResumedNotifier, setApprovedProjectDir } = await import("../../../src/configuration/WorkspaceTrust");
        const notify = vi.fn();
        const resume = vi.fn().mockImplementation(() => {
            // Like the real handler, record the folder being resumed. Then the project
            // folder changes before resuming finishes.
            setApprovedProjectDir("/trusted/project");
            globalMocks.workspaceFolders.mockReturnValue([folder("/other/root")]);
            return Promise.resolve();
        });
        setTrustResumeHandler(resume);
        setTrustResumedNotifier(notify);
        setSessionState("active");
        await setWorkspaceTrustState("pending");
        try {
            await applyTrustDecision(true, []);
            expect(getWorkspaceTrustState()).toBe("reloadRequired");
            expect(notify).not.toHaveBeenCalled();
        } finally {
            setSessionState("inactive");
            setTrustResumeHandler(undefined);
            setTrustResumedNotifier(undefined);
            setApprovedProjectDir(undefined);
        }
    });

    it("requires reload if the folder changes during the trust check before resume", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        pinStartupProject();
        globalMocks.trustedList.mockReturnValue(["/trusted/project", "/other/root"]);
        const { setTrustResumeHandler, setTrustResumedNotifier } = await import("../../../src/configuration/WorkspaceTrust");
        const notify = vi.fn();
        const resume = vi.fn().mockResolvedValue(undefined);
        setTrustResumeHandler(resume);
        setTrustResumedNotifier(notify);
        // The folder changes while the check scans for parent team configuration
        setAncestorConfigDiscovery(() => {
            globalMocks.workspaceFolders.mockReturnValue([folder("/other/root")]);
            return Promise.resolve([]);
        });
        setSessionState("active");
        await setWorkspaceTrustState("pending");
        try {
            await applyTrustDecision(true, []);
            expect(resume).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("reloadRequired");
            expect(notify).not.toHaveBeenCalled();
        } finally {
            setAncestorConfigDiscovery(undefined);
            setSessionState("inactive");
            setTrustResumeHandler(undefined);
            setTrustResumedNotifier(undefined);
        }
    });

    it("a failed resume keeps Zowe Explorer disabled, and Retry tries again", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const { setTrustResumeHandler, setTrustResumedNotifier } = await import("../../../src/configuration/WorkspaceTrust");
        const resume = vi.fn().mockRejectedValueOnce(new Error("refresh failed")).mockResolvedValueOnce(undefined);
        const notify = vi.fn();
        const errorMessage = vi
            .spyOn(Gui, "errorMessage")
            .mockImplementation((_msg: string, opts?: any) => Promise.resolve(opts?.items?.find((item: any) => item?.title === "Retry")));
        setTrustResumeHandler(resume);
        setTrustResumedNotifier(notify);
        setSessionState("active");
        try {
            await applyTrustDecision(true, []);
            // The first attempt failed: still disabled, extenders not notified
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(notify).not.toHaveBeenCalled();
            expect(errorMessage).toHaveBeenCalledWith(expect.stringContaining("refresh failed"), expect.anything());
            // The user selects Retry in the error message, and the second attempt succeeds
            await vi.waitFor(() => expect(getWorkspaceTrustState()).toBe("trusted"));
            expect(resume).toHaveBeenCalledTimes(2);
            expect(notify).toHaveBeenCalledTimes(1);
        } finally {
            setSessionState("inactive");
            setTrustResumeHandler(undefined);
            setTrustResumedNotifier(undefined);
        }
    });
});

describe("Profiles restricted instance (workspace trust)", () => {
    it("createRestrictedInstance creates a user-level cache that createInstance upgrades in place", async () => {
        const { Profiles } = await import("../../../src/configuration/Profiles");
        const { setApprovedProjectDir } = await import("../../../src/configuration/WorkspaceTrust");
        const refreshSpy = vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        const getProfileInfoSpy = vi.spyOn(Profiles.prototype, "getProfileInfo").mockResolvedValue({} as any);
        vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p);
        Object.defineProperty(ZoweVsCodeExtension, "workspaceRoot", {
            get: () => ({ uri: { fsPath: "/some/workspace" } }),
            configurable: true,
        });
        // createInstance uses the project folder approved at startup, not the folder open now
        setApprovedProjectDir("/some/workspace");

        try {
            const restricted = await Profiles.createRestrictedInstance({} as any);
            expect(restricted.restrictedMode).toBe(true);
            // User-level configuration only: no project folder
            expect((restricted as any).cwd).toBeUndefined();

            const upgraded = await Profiles.createInstance({} as any);
            // The same object is upgraded in place, so references extenders already hold stay valid
            expect(upgraded).toBe(restricted);
            expect(upgraded.restrictedMode).toBe(false);
            expect((upgraded as any).cwd).toBe("/some/workspace");
            expect(refreshSpy).toHaveBeenCalledTimes(2);
            expect(getProfileInfoSpy).toHaveBeenCalledTimes(1);

            // Revoking trust downgrades the same object back to user-level configuration
            await upgraded.downgradeToRestricted();
            expect(Profiles.getInstance()).toBe(restricted);
            expect(upgraded.restrictedMode).toBe(true);
            expect((upgraded as any).cwd).toBeUndefined();
        } finally {
            setApprovedProjectDir(undefined);
            refreshSpy.mockRestore();
            getProfileInfoSpy.mockRestore();
        }
    });

    it("disables project config discovery (projectDir: false) while restricted", async () => {
        const { Profiles } = await import("../../../src/configuration/Profiles");
        const { imperative } = await import("@zowe/zowe-explorer-api");
        const refreshSpy = vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        const readProfilesFromDisk = vi.spyOn(imperative.ProfileInfo.prototype, "readProfilesFromDisk").mockResolvedValue(undefined);
        WorkspaceTrustFlag.set(false);
        try {
            const restricted = await Profiles.createRestrictedInstance({} as any);
            await restricted.getProfileInfo();

            expect(readProfilesFromDisk).toHaveBeenCalledWith(expect.objectContaining({ projectDir: false }));
        } finally {
            refreshSpy.mockRestore();
            readProfilesFromDisk.mockRestore();
        }
    });
});

describe("blocked feature access while trust is pending", () => {
    it("a restricted profiles cache blocks profile reads and logins with a clear error", async () => {
        const globalMocks = createGlobalMocks();
        // The notification only shows while not trusted
        await setWorkspaceTrustState("pending");
        const { Profiles } = await import("../../../src/configuration/Profiles");
        vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        const restricted = await Profiles.createRestrictedInstance({} as any);

        for (const call of [
            () => restricted.getProfiles("endevor"),
            () => restricted.getDefaultProfile("endevor"),
            () => restricted.loadNamedProfile("lpar.zosmf"),
        ]) {
            expect(call).toThrow(/Zowe Explorer is disabled/);
        }
        await expect(restricted.fetchAllProfiles()).rejects.toThrow(/Review Folder Trust/);
        await expect(restricted.ssoLogin(undefined, "lpar.zosmf")).rejects.toThrow(/Review Folder Trust/);
        // The user is notified once, not once per blocked call
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        expect(globalMocks.warningMessage.mock.calls[0][0]).toBe(
            "An extension tried to use Zowe Explorer, but Zowe Explorer is disabled until you review folder trust in this workspace."
        );
    });

    it("a paused session's cache blocks extender reads, but Zowe Explorer's resume work can read", async () => {
        createGlobalMocks();
        const { Profiles } = await import("../../../src/configuration/Profiles");
        vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        // A session that started trusted: the cache is not restricted and holds the project folder's profiles.
        const cache = await Profiles.createRestrictedInstance({} as any);
        cache.restrictedMode = false;
        await setWorkspaceTrustState("pending");
        try {
            expect(() => cache.getProfiles("zosmf")).toThrow(/Zowe Explorer is disabled/);
            expect(() => cache.loadNamedProfile("lpar.zosmf")).toThrow(/Zowe Explorer is disabled/);
            await expect(cache.ssoLogin(undefined, "lpar.zosmf")).rejects.toThrow(/Review Folder Trust/);
            // Reads inside Zowe Explorer's own resume work are allowed...
            await expect(Profiles.runWithInternalAccess(async () => cache.getProfiles("zosmf"))).resolves.toEqual(expect.any(Array));
            // ...but only inside it
            expect(() => cache.getProfiles("zosmf")).toThrow(/Zowe Explorer is disabled/);
        } finally {
            await setWorkspaceTrustState("trusted");
        }
        expect(() => cache.getProfiles("zosmf")).not.toThrow();
    });

    it("members used during startup keep working on the restricted cache", async () => {
        createGlobalMocks();
        const { Profiles } = await import("../../../src/configuration/Profiles");
        vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        const restricted = await Profiles.createRestrictedInstance({} as any);
        expect(() => restricted.registerCustomProfilesType("endevor" as any)).not.toThrow();
    });

    it("re-notifies after the trust state changes", async () => {
        const globalMocks = createGlobalMocks();
        const { blockedFeatureError } = await import("../../../src/configuration/WorkspaceTrust");
        // Change the state so the notification can show again, whatever state the previous test left
        await setWorkspaceTrustState("trusted");
        await setWorkspaceTrustState("pending");
        globalMocks.warningMessage.mockClear();
        blockedFeatureError("featureA");
        blockedFeatureError("featureB");
        await Promise.resolve();
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        await setWorkspaceTrustState("untrusted");
        blockedFeatureError("featureC");
        await Promise.resolve();
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(2);
    });
});

describe("promptForUntrustedConfigDir (SDK trust callback)", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("persists the directory when the user trusts it", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockClear();
        globalMocks.trustedConfigAdd.mockClear();
        globalMocks.warningMessage.mockResolvedValue("Trust");
        const { promptForUntrustedConfigDir } = await import("../../../src/configuration/WorkspaceTrust");

        await expect(promptForUntrustedConfigDir("/outside/team-config")).resolves.toBe(true);
        expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/outside/team-config");
        expect(globalMocks.warningMessage.mock.calls[0][1].vsCodeOpts.modal).toBe(true);
    });

    it("declines are remembered for the session without re-prompting", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockClear();
        globalMocks.trustedConfigAdd.mockClear();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        const { promptForUntrustedConfigDir } = await import("../../../src/configuration/WorkspaceTrust");

        await expect(promptForUntrustedConfigDir("/declined/dir")).resolves.toBe(false);
        const promptCount = globalMocks.warningMessage.mock.calls.length;
        await expect(promptForUntrustedConfigDir("/declined/dir")).resolves.toBe(false);
        expect(globalMocks.warningMessage.mock.calls.length).toBe(promptCount);
        expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
    });

    it("deduplicates concurrent prompts for the same directory", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockClear();
        globalMocks.warningMessage.mockResolvedValue("Trust");
        const { promptForUntrustedConfigDir } = await import("../../../src/configuration/WorkspaceTrust");

        const [first, second] = await Promise.all([promptForUntrustedConfigDir("/concurrent/dir"), promptForUntrustedConfigDir("/concurrent/dir")]);
        expect(first).toBe(true);
        expect(second).toBe(true);
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
    });

    it("declines without a dialog while Zowe Explorer is disabled", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockClear();
        globalMocks.trustedConfigAdd.mockClear();
        const { promptForUntrustedConfigDir } = await import("../../../src/configuration/WorkspaceTrust");
        await setWorkspaceTrustState("untrusted");

        // A config read while disabled (e.g. a credential vault watcher or an extender refresh)
        // must not open its own trust dialog. The user decides in the folder trust dialog only.
        await expect(promptForUntrustedConfigDir("/gated/dir")).resolves.toBe(false);
        expect(globalMocks.warningMessage).not.toHaveBeenCalled();
        expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
    });

    it("asks about the project folder through the folder trust toast, not the parent folder dialog", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockClear();
        globalMocks.trustedConfigAdd.mockClear();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        const { promptForUntrustedConfigDir } = await import("../../../src/configuration/WorkspaceTrust");
        // A trusted session whose project folder loses trust outside Zowe Explorer (e.g. revoked with the Zowe CLI)
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue([]);
        await setWorkspaceTrustState("trusted");
        invalidateTrustDecisionCache();

        await expect(promptForUntrustedConfigDir("/trusted/project")).resolves.toBe(false);
        expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
        // The user is asked again through the toast (pending state), never through a dialog that
        // wrongly calls the project folder "outside the trusted workspace folders"
        await vi.waitFor(() => expect(getWorkspaceTrustState()).toBe("pending"));
        for (const call of globalMocks.warningMessage.mock.calls) {
            expect(call[1]?.vsCodeOpts?.modal).not.toBe(true);
        }
    });
});

describe("reviewWorkspaceTrust full re-review", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("asks again about declined parent folders after a review", async () => {
        const globalMocks = createGlobalMocks();
        const { promptForUntrustedConfigDir, resetAncestorDecisions } = await import("../../../src/configuration/WorkspaceTrust");
        globalMocks.warningMessage.mockClear();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        await promptForUntrustedConfigDir("/review/ancestor");
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        // Without a review, the decline is remembered...
        await promptForUntrustedConfigDir("/review/ancestor");
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        // ...a review clears it, so the user is asked again
        resetAncestorDecisions();
        await promptForUntrustedConfigDir("/review/ancestor");
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(2);
    });

    it("keeping trust refreshes configuration without disabling Zowe Explorer", async () => {
        const globalMocks = createGlobalMocks();
        const { Constants } = await import("../../../src/configuration/Constants");
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue(["/trusted/project"]);
        await setWorkspaceTrustState("trusted");
        const refresh = vi.fn().mockResolvedValue(undefined);
        const cacheBackup = Constants.PROFILES_CACHE;
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: { refresh }, configurable: true, writable: true });
        // Esc closes the dialog, which means Keep Trusting
        globalMocks.warningMessage.mockResolvedValue(undefined);

        try {
            await reviewWorkspaceTrust();
            expect(refresh).toHaveBeenCalledTimes(1);
            expect(getWorkspaceTrustState()).toBe("trusted");
        } finally {
            Object.defineProperty(Constants, "PROFILES_CACHE", { value: cacheBackup, configurable: true, writable: true });
        }
    });

    it("revoking trust removes persisted decisions and disables the session", async () => {
        const globalMocks = createGlobalMocks();
        const removeSpy = vi.spyOn(TrustedConfigManager, "remove").mockImplementation(() => {});
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/trusted/team.code-workspace" });
        globalMocks.trustStorageData["zowe.trustedWorkspaceFiles"] = ["/trusted/team.code-workspace"];
        globalMocks.trustedList.mockReturnValue(["/trusted/project"]);
        await setWorkspaceTrustState("trusted");
        globalMocks.warningMessage.mockImplementation((_msg: string, opts: any) =>
            Promise.resolve(opts?.items?.find((item: any) => item?.title === "Revoke Trust"))
        );

        await reviewWorkspaceTrust();

        expect(removeSpy).toHaveBeenCalledWith("/home/user/.zowe", "/trusted/project");
        expect(globalMocks.trustStorageData["zowe.trustedWorkspaceFiles"]).toEqual([]);
        expect(getWorkspaceTrustState()).toBe("untrusted");
    });

    it("lists and revokes only the project folder, not secondary or parent folders", async () => {
        const globalMocks = createGlobalMocks();
        const removeSpy = vi.spyOn(TrustedConfigManager, "remove").mockImplementation(() => {});
        // The trusted list is shared with the Zowe CLI. A secondary folder that happens to be
        // trusted (/second/project) and a parent folder with team configuration (/ancestor)
        // must not be listed in the dialog or removed from the list.
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project"), folder("/second/project")]);
        globalMocks.trustedList.mockReturnValue(["/trusted/project", "/second/project", "/ancestor"]);
        await setWorkspaceTrustState("trusted");
        globalMocks.warningMessage.mockImplementation((_msg: string, opts: any) =>
            Promise.resolve(opts?.items?.find((item: any) => item?.title === "Revoke Trust"))
        );

        await reviewWorkspaceTrust();

        expect(globalMocks.warningMessage.mock.calls[0][0]).toContain("/trusted/project");
        expect(globalMocks.warningMessage.mock.calls[0][0]).not.toContain("/second/project");
        expect(removeSpy).toHaveBeenCalledWith("/home/user/.zowe", "/trusted/project");
        expect(removeSpy).not.toHaveBeenCalledWith("/home/user/.zowe", "/second/project");
        expect(removeSpy).not.toHaveBeenCalledWith("/home/user/.zowe", "/ancestor");
    });

    it("still disables Zowe Explorer and offers Retry when the workspace file's revocation can't be saved", async () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(TrustedConfigManager, "remove").mockImplementation(() => {});
        const errorMessage = vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
        const workspaceFile = "/shared/team.code-workspace";
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project"), folder("/other")]);
        globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: workspaceFile });
        // The workspace file is trusted, but saving its revocation fails (e.g. VS Code's storage is full)
        initializeWorkspaceTrust({
            globalState: {
                get: () => [workspaceFile],
                update: () => Promise.reject(new Error("storage unavailable")),
            },
            subscriptions: [],
        } as unknown as vscode.ExtensionContext);
        await setWorkspaceTrustState("trusted");
        globalMocks.warningMessage.mockImplementation((_msg: string, opts: any) =>
            Promise.resolve(opts?.items?.find((item: any) => item?.title === "Revoke Trust"))
        );

        await reviewWorkspaceTrust();
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Zowe Explorer is disabled even though the save failed...
        expect(getWorkspaceTrustState()).toBe("untrusted");
        expect(WorkspaceTrustFlag.isTrusted).toBe(false);
        // ...and the user is told, with a retry
        expect(errorMessage).toHaveBeenCalledWith(expect.stringContaining(workspaceFile), { items: [{ title: "Retry" }] });
    });

    it("a revocation Retry does nothing if trust was granted again since", async () => {
        const globalMocks = createGlobalMocks();
        const remove = vi
            .spyOn(TrustedConfigManager, "remove")
            .mockImplementation(() => {})
            .mockImplementationOnce(() => {
                throw new Error("settings file is read-only");
            });
        let answerRetry: () => void = () => {};
        vi.spyOn(Gui, "errorMessage").mockImplementation(
            (_message: string, opts: any) => new Promise((resolve) => (answerRetry = () => resolve(opts.items[0]))) as any
        );
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        await setWorkspaceTrustState("trusted");
        globalMocks.warningMessage.mockImplementation((_msg: string, opts: any) =>
            Promise.resolve(opts?.items?.find((item: any) => item?.title === "Revoke Trust"))
        );

        await reviewWorkspaceTrust();
        expect(getWorkspaceTrustState()).toBe("untrusted");
        expect(remove).toHaveBeenCalledTimes(1);

        // The user trusts the folder again before answering the old "Couldn't revoke trust" message
        await setWorkspaceTrustState("trusted");
        answerRetry();
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The retry does nothing, so the folder the user just trusted again stays trusted
        expect(remove).toHaveBeenCalledTimes(1);
    });

    it("revoking doesn't show the disabled message right after the revoke dialog", async () => {
        const globalMocks = createGlobalMocks();
        vi.spyOn(TrustedConfigManager, "remove").mockImplementation(() => {});
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue(["/trusted/project"]);
        await setWorkspaceTrustState("trusted");
        setSessionState("active");
        globalMocks.warningMessage.mockImplementation((_msg: string, opts: any) =>
            Promise.resolve(opts?.items?.find((item: any) => item?.title === "Revoke Trust"))
        );

        try {
            await reviewWorkspaceTrust();
            await new Promise((resolve) => setImmediate(resolve));
            // The user just confirmed in the dialog, so no "disabled" toast now.
            // The first blocked operation still shows the notification.
            const announceCalls = globalMocks.warningMessage.mock.calls.filter((call: any[]) => call[1]?.items?.includes(TRUST_TOAST_REVIEW_BUTTON));
            expect(announceCalls).toEqual([]);
        } finally {
            setSessionState("inactive");
        }
    });

    it("reports a failed save when revoking and retries it", async () => {
        const globalMocks = createGlobalMocks();
        const removeSpy = vi
            .spyOn(TrustedConfigManager, "remove")
            .mockImplementationOnce(() => {
                throw new Error("EACCES: imperative.json is read-only");
            })
            .mockImplementation(() => {});
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue(["/trusted/project"]);
        await setWorkspaceTrustState("trusted");
        globalMocks.warningMessage.mockImplementation((_msg: string, opts: any) =>
            Promise.resolve(opts?.items?.find((item: any) => item?.title === "Revoke Trust"))
        );
        const errorMessage = vi
            .spyOn(Gui, "errorMessage")
            .mockImplementation((_msg: string, opts?: any) => Promise.resolve(opts?.items?.find((item: any) => item?.title === "Retry")));

        await reviewWorkspaceTrust();

        // The user is told, because other windows and the Zowe CLI still trust the folder until
        // the save succeeds. Retry tries the removal again.
        await vi.waitFor(() => expect(errorMessage).toHaveBeenCalledWith(expect.stringContaining("/trusted/project"), expect.anything()));
        await vi.waitFor(() => expect(removeSpy).toHaveBeenCalledTimes(2));
        // This window is disabled either way
        expect(getWorkspaceTrustState()).toBe("untrusted");
    });

    it("revoking runs the revoke handler and forgets the approved project folder", async () => {
        const globalMocks = createGlobalMocks();
        const { setTrustRevokeHandler, setApprovedProjectDir, getApprovedProjectDir } = await import("../../../src/configuration/WorkspaceTrust");
        vi.spyOn(TrustedConfigManager, "remove").mockImplementation(() => {});
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue(["/trusted/project"]);
        await setWorkspaceTrustState("trusted");
        setApprovedProjectDir("/trusted/project");
        const revokeHandler = vi.fn().mockResolvedValue(undefined);
        setTrustRevokeHandler(revokeHandler);
        globalMocks.warningMessage.mockImplementation((_msg: string, opts: any) =>
            Promise.resolve(opts?.items?.find((item: any) => item?.title === "Revoke Trust"))
        );

        try {
            await reviewWorkspaceTrust();
            expect(revokeHandler).toHaveBeenCalledTimes(1);
            expect(getApprovedProjectDir()).toBeUndefined();
        } finally {
            setTrustRevokeHandler(undefined);
            setApprovedProjectDir(undefined);
        }
    });
});

describe("onDidChangeWorkspaceTrust (extender event)", () => {
    it("fires only when Zowe Explorer becomes trusted or stops being trusted (pending and untrusted count the same)", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const { onDidChangeWorkspaceTrust } = await import("../../../src/configuration/WorkspaceTrust");
        // Finish any startup that earlier tests left waiting for trust. A waiting startup holds
        // back the `true` event (see the next test), which would hide this test's events.
        await applyTrustDecision(true, []);
        await setWorkspaceTrustState("pending");
        const events: boolean[] = [];
        const subscription = onDidChangeWorkspaceTrust((trusted) => events.push(trusted));
        try {
            await setWorkspaceTrustState("untrusted"); // pending -> untrusted: no effective change
            await setWorkspaceTrustState("trusted"); // fires true
            await setWorkspaceTrustState("trusted"); // same state: no fire
            await setWorkspaceTrustState("pending"); // fires false (disabled)
            expect(events).toEqual([true, false]);
            // The trusted flag is already set when the event fires (checked by a later subscriber)
            const lateEvents: boolean[] = [];
            const late = onDidChangeWorkspaceTrust((trusted) => lateEvents.push(trusted && WorkspaceTrustFlag.isTrusted));
            await setWorkspaceTrustState("trusted");
            expect(lateEvents).toEqual([true]);
            late.dispose();
        } finally {
            subscription.dispose();
        }
    });

    it("holds the `true` event until a startup that waited for trust succeeds", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
        const { onDidChangeWorkspaceTrust } = await import("../../../src/configuration/WorkspaceTrust");
        const order: string[] = [];
        const deferredActivation = vi.fn().mockImplementation(() => {
            order.push("activation");
            return Promise.resolve();
        });
        await setWorkspaceTrustState("pending");
        enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, deferredActivation);
        const subscription = onDidChangeWorkspaceTrust((trusted) => order.push(`event:${String(trusted)}`));
        try {
            await applyTrustDecision(true, ["/some/other/project"]);
            // An extender that waits for this event must find the profiles cache upgraded and
            // the providers registered, so the event fires only after startup succeeds.
            await vi.waitFor(() => expect(order).toContain("event:true"));
            expect(order).toEqual(["activation", "event:true"]);
            expect(getWorkspaceTrustState()).toBe("trusted");
        } finally {
            subscription.dispose();
        }
    });

    it("doesn't start with a project folder that changed while a first grant was being applied", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
        pinStartupProject();
        const deferredActivation = vi.fn().mockResolvedValue(undefined);
        await setWorkspaceTrustState("pending");
        enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, deferredActivation);
        // While the trusted state is being set (VS Code context updates are awaited), the first
        // folder is swapped for one the user didn't review
        globalMocks.executeCommand.mockImplementation((command: string, key: string, value: unknown) => {
            if (command === "setContext" && value === "trusted") {
                globalMocks.workspaceFolders.mockReturnValue([folder("/not/reviewed")]);
            }
            return Promise.resolve();
        });

        await applyTrustDecision(true, ["/some/other/project"]);

        expect(deferredActivation).not.toHaveBeenCalled();
        expect(getWorkspaceTrustState()).toBe("reloadRequired");

        // Even switching to an already-trusted folder needs a window reload
        globalMocks.executeCommand.mockResolvedValue(undefined);
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        await applyTrustDecision(true, []);
        expect(deferredActivation).not.toHaveBeenCalled();
        expect(getWorkspaceTrustState()).toBe("reloadRequired");
    });

    it("doesn't start with a project folder that changed while parent folders were being checked", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
        pinStartupProject();
        const deferredActivation = vi.fn().mockResolvedValue(undefined);
        await setWorkspaceTrustState("pending");
        enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, deferredActivation);
        let discoveries = 0;
        // The project folder changes during the first check for parent team configuration, right after approval is saved
        setAncestorConfigDiscovery(() => {
            if (++discoveries === 1) {
                globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
            }
            return Promise.resolve([]);
        });
        try {
            await applyTrustDecision(true, ["/some/other/project"]);
            expect(deferredActivation).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("reloadRequired");
        } finally {
            setAncestorConfigDiscovery(undefined);
        }
    });
});

describe("errors while Zowe Explorer is disabled", () => {
    it("carry the TrustPendingError name and the same wording before and after Zowe Explorer starts", async () => {
        createGlobalMocks();
        const { createBlockedFeatureError, blockedApiMemberError } = await import("../../../src/configuration/WorkspaceTrust");
        await setWorkspaceTrustState("pending");
        const expectedFeature =
            "getProfiles is unavailable because Zowe Explorer is disabled. To enable it, run 'Zowe Explorer: Review Folder Trust'.";
        const expectedApi =
            "Zowe Explorer API member 'getUssApi' is unavailable because Zowe Explorer is disabled. To enable it, run 'Zowe Explorer: Review Folder Trust'.";
        // before Zowe Explorer has started
        const cold = createBlockedFeatureError("getProfiles");
        expect(cold.name).toBe("TrustPendingError");
        expect(cold.message).toBe(expectedFeature);
        // a running session that is disabled
        setSessionState("active");
        try {
            const gated = createBlockedFeatureError("getProfiles");
            expect(gated.name).toBe("TrustPendingError");
            expect(gated.message).toBe(expectedFeature);
            const gatedApi = blockedApiMemberError("getUssApi");
            expect(gatedApi.name).toBe("TrustPendingError");
            expect(gatedApi.message).toBe(expectedApi);
        } finally {
            setSessionState("inactive");
        }
    });

    it("the blocked-access notification offers Review Trust", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        const { blockedFeatureError } = await import("../../../src/configuration/WorkspaceTrust");
        // Change the state so the notification can show again
        await setWorkspaceTrustState("trusted");
        await setWorkspaceTrustState("pending");
        globalMocks.warningMessage.mockClear();

        blockedFeatureError("getProfiles");

        await vi.waitFor(() => expect(globalMocks.warningMessage).toHaveBeenCalled());
        expect(globalMocks.warningMessage).toHaveBeenCalledWith(expect.any(String), { items: [TRUST_TOAST_REVIEW_BUTTON] });
    });
});

describe("running a trust change inside the trust lock", () => {
    it("does not deadlock when a locked transition applies trust and completes activation", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const deferredActivation = vi.fn().mockResolvedValue(undefined);
        await setWorkspaceTrustState("pending");
        enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, deferredActivation);

        // As in onWorkspaceFoldersChanged, applyTrustDecision runs inside the lock
        const { runExclusive } = await import("../../../src/configuration/WorkspaceTrust");
        const transition = runExclusive(async () => {
            await applyTrustDecision(true, []);
        });
        const result = await Promise.race([
            transition.then(() => "completed"),
            new Promise((resolve) => setTimeout(() => resolve("deadlocked"), 1500)),
        ]);

        expect(result).toBe("completed");
        expect(deferredActivation).toHaveBeenCalledTimes(1);
        expect(getWorkspaceTrustState()).toBe("trusted");
    });
});

describe("reload offer after Trust", () => {
    const RELOAD_TEXT = "Some Zowe Explorer extensions may require reloading after trust. Reload?";
    // The reload offer runs in the background after Trust; wait for it
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("offers a reload with Reload first (the default button) once Zowe Explorer is trusted", async () => {
        const globalMocks = createGlobalMocks();
        await setWorkspaceTrustState("pending");
        globalMocks.workspaceFolders.mockReturnValue([folder("/new/project")]);
        globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

        await showTrustNotification();
        await settle();

        expect(getWorkspaceTrustState()).toBe("trusted");
        expect(globalMocks.infoMessage).toHaveBeenCalledWith(RELOAD_TEXT, {
            items: [{ title: "Reload" }, { title: "Don't Reload" }],
            vsCodeOpts: { modal: true },
        });
        expect(globalMocks.executeCommand).not.toHaveBeenCalledWith("workbench.action.reloadWindow");
    });

    it("reloads the window when the user selects Reload", async () => {
        const globalMocks = createGlobalMocks();
        await setWorkspaceTrustState("pending");
        globalMocks.workspaceFolders.mockReturnValue([folder("/new/project")]);
        globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);
        globalMocks.infoMessage.mockImplementation((_message: string, opts: { items: vscode.MessageItem[] }) =>
            Promise.resolve(opts.items.find((item) => item.title === "Reload"))
        );

        await showTrustNotification();
        await settle();

        expect(globalMocks.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
    });

    it("doesn't offer a reload while more folders still need a decision", async () => {
        const globalMocks = createGlobalMocks();
        await setWorkspaceTrustState("pending");
        // /first was shown; a saved workspace file with a zowe-ds folder appeared before the answer.
        globalMocks.workspaceFolders.mockReturnValue([folder("/first")]);
        globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockImplementationOnce(() => {
            globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/elsewhere/team.code-workspace" });
            globalMocks.workspaceFolders.mockReturnValue([folder("/first"), folder("/lpar.zosmf/A.B", "zowe-ds")]);
            invalidateTrustDecisionCache();
            return Promise.resolve(TRUST_PROMPT_TRUST_BUTTON);
        });

        await showTrustNotification();
        await settle();

        expect(getWorkspaceTrustState()).toBe("pending");
        expect(globalMocks.infoMessage).not.toHaveBeenCalledWith(RELOAD_TEXT, expect.anything());
    });
});

describe("global folder trust setting", () => {
    const setting = "zowe.security.allowUntrustedDirectories";
    let inspect: Mock;
    let changed: (event: vscode.ConfigurationChangeEvent) => void;
    let watcher: vscode.Disposable;

    beforeEach(() => {
        inspect = vi.fn();
        vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ inspect } as unknown as vscode.WorkspaceConfiguration);
        vi.spyOn(vscode.workspace, "onDidChangeConfiguration").mockImplementation((listener) => {
            changed = listener;
            return { dispose: vi.fn() };
        });
    });

    afterEach(() => {
        watcher?.dispose();
        setAncestorConfigDiscovery(undefined);
        setSessionState("inactive");
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    async function changeSetting(globalValue: boolean): Promise<void> {
        inspect.mockReturnValue({ globalValue });
        changed({ affectsConfiguration: (key: string) => key === setting });
        await runExclusive(async () => undefined);
    }

    it("ignores workspace, folder, language and default overrides", () => {
        createGlobalMocks();
        inspect.mockReturnValue({ workspaceValue: true, workspaceFolderValue: true, globalLanguageValue: true, defaultValue: true });
        watcher = watchGlobalTrustSetting();
        expect(inspect).toHaveBeenCalledWith(setting);
        expect(trustChecksDisabledBy()).toBeUndefined();
    });

    it("uses an explicit global true before discovery and restores the inherited environment on disposal", () => {
        const mocks = createGlobalMocks();
        vi.stubEnv("ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS", "false");
        inspect.mockReturnValue({ globalValue: true, workspaceValue: false });
        watcher = watchGlobalTrustSetting();
        expect(trustChecksDisabledBy()).toBe(setting);
        expect(process.env.ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS).toBe("1");
        expect(mocks.trustedConfigAdd).not.toHaveBeenCalled();
        watcher.dispose();
        expect(process.env.ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS).toBe("false");
    });

    it.each([
        ["CI", "1"],
        ["ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS", "TRUE"],
    ])("preserves an inherited %s override when the setting changes", async (key, value) => {
        createGlobalMocks();
        vi.stubEnv(key, value);
        inspect.mockReturnValue({ globalValue: true });
        watcher = watchGlobalTrustSetting();
        await changeSetting(false);
        expect(trustChecksDisabledBy()).toBe(key);
        expect(process.env[key]).toBe(value);
    });

    it("discards a trust dialog answered after the global override changed", async () => {
        const mocks = createGlobalMocks();
        mocks.workspaceFolders.mockReturnValue([folder("/untrusted")]);
        vi.spyOn(TrustedConfigManager, "isDirTrustedWithoutPrompt").mockImplementation(() => process.env.ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS === "1");
        await setWorkspaceTrustState("pending");
        let answer: (choice: vscode.MessageItem) => void;
        mocks.warningMessage.mockImplementationOnce(
            () =>
                new Promise<vscode.MessageItem>((resolve) => {
                    answer = resolve;
                })
        );
        watcher = watchGlobalTrustSetting();
        const review = reviewWorkspaceTrust();
        await vi.waitFor(() => expect(mocks.warningMessage).toHaveBeenCalled());
        await changeSetting(true);
        await changeSetting(false);
        answer!(TRUST_PROMPT_TRUST_BUTTON);
        await review;
        expect(mocks.trustedConfigAdd).not.toHaveBeenCalled();
        expect(getWorkspaceTrustState()).toBe("pending");
    });

    it("starts a pending project without recording approvals and gates it again on opt-in, including for a parent directory alone", async () => {
        const mocks = createGlobalMocks();
        mocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        setAncestorConfigDiscovery(async () => ["/parent"]);
        vi.spyOn(TrustedConfigManager, "isDirTrustedWithoutPrompt").mockImplementation(
            (dir) => process.env.ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS === "1" || dir === "/trusted/project"
        );
        await setWorkspaceTrustState("pending");
        const start = vi.fn(async () => setSessionState("active"));
        enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, start);
        watcher = watchGlobalTrustSetting();

        await changeSetting(true);
        expect(start).toHaveBeenCalledTimes(1);
        expect(isSessionReady()).toBe(true);
        await changeSetting(false);
        expect(isSessionReady()).toBe(false);
        expect(getWorkspaceTrustState()).toBe("pending");
        expect(mocks.trustedConfigAdd).not.toHaveBeenCalled();
    });
});

describe("trust checks turned off by environment variables", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it.each([
        ["CI", "true", "CI"],
        ["CI", "1", "CI"],
        ["ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS", "1", "ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS"],
        ["ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS", "TRUE", "ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS"],
    ])("%s=%s treats a saved workspace file as trusted", async (name, value, expected) => {
        const globalMocks = createGlobalMocks();
        const { trustChecksDisabledBy } = await import("../../../src/configuration/WorkspaceTrust");
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project"), folder("/other")]);
        globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/shared/team.code-workspace" });
        vi.stubEnv(name, value);

        expect(trustChecksDisabledBy()).toBe(expected);
        expect(getUntrustedTrustSubjects()).toEqual([]);
    });

    it.each([
        ["CI", "false"],
        ["CI", "0"],
        ["ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS", "yes"],
    ])("%s=%s leaves trust checks on", async (name, value) => {
        const globalMocks = createGlobalMocks();
        const { trustChecksDisabledBy } = await import("../../../src/configuration/WorkspaceTrust");
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project"), folder("/other")]);
        globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/shared/team.code-workspace" });
        vi.stubEnv(name, value);

        expect(trustChecksDisabledBy()).toBeUndefined();
        expect(getUntrustedTrustSubjects()).toEqual(["/shared/team.code-workspace"]);
    });
});

describe("one trust review and one dialog at a time", () => {
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("concurrent reviews share one dialog and one answer", async () => {
        const globalMocks = createGlobalMocks();
        await setWorkspaceTrustState("pending");
        globalMocks.workspaceFolders.mockReturnValue([folder("/new/project")]);
        let answer: (item: vscode.MessageItem) => void = () => {};
        globalMocks.warningMessage.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));

        // e.g. two extensions' buttons, or an extension plus the toast's Review Trust
        const first = reviewWorkspaceTrust();
        const second = reviewWorkspaceTrust();
        await settle();
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);

        answer(TRUST_PROMPT_TRUST_BUTTON);
        await Promise.all([first, second]);
        await settle();

        expect(globalMocks.trustedConfigAdd).toHaveBeenCalledTimes(1);
        expect(getWorkspaceTrustState()).toBe("trusted");
        // the second caller got the first caller's answer: no second dialog afterwards
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        // one reload offer, not one per caller
        expect(globalMocks.infoMessage).toHaveBeenCalledTimes(1);
    });

    it("a trust dialog requested while another is open waits until it closes", async () => {
        const globalMocks = createGlobalMocks();
        await setWorkspaceTrustState("pending");
        globalMocks.workspaceFolders.mockReturnValue([folder("/new/project")]);
        globalMocks.warningMessage.mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);
        // The reload dialog after Trust stays open...
        let closeReload: (item: vscode.MessageItem | undefined) => void = () => {};
        globalMocks.infoMessage.mockImplementationOnce(() => new Promise((resolve) => (closeReload = resolve)));

        await reviewWorkspaceTrust();
        await settle();
        expect(globalMocks.infoMessage).toHaveBeenCalledTimes(1);

        // ...while the user starts another review (now trusted: the keep-or-revoke dialog)
        const again = reviewWorkspaceTrust();
        await settle();
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);

        closeReload(undefined);
        await again;
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(2);
        expect(globalMocks.warningMessage.mock.calls[1][0]).toContain("Zowe Explorer trusts these folders");
    });
});

describe("project folder changes at any step while trust is being applied", () => {
    // Each scenario runs once without a change, to count the steps it waits on (VS Code
    // commands, parent-folder checks and startup). Then it runs once per step N, with the
    // project folder changed during step N. Whatever N is, Zowe Explorer must end in
    // reloadRequired and never report trusted. A new wait is only covered if it goes through
    // one of these steps; add any other kind of wait to runScenario.
    // completed: the scenario did its work (checked on the run without a change).
    // readySignal: a "ready" notification other than the extender trust event, which is
    // checked for every scenario.
    type Scenario = {
        start: () => Promise<{ run: () => Promise<void>; completed: () => boolean; readySignal: () => boolean; cleanup: () => void }>;
    };

    const runScenario = async (scenario: Scenario, changeAtStep?: number) => {
        const globalMocks = createGlobalMocks();
        const { onDidChangeWorkspaceTrust } = await import("../../../src/configuration/WorkspaceTrust");
        const { run, completed, readySignal, cleanup } = await scenario.start();
        let steps = 0;
        const step = (): void => {
            if (++steps === changeAtStep) {
                globalMocks.workspaceFolders.mockReturnValue([folder("/elsewhere")]);
            }
        };
        globalMocks.executeCommand.mockImplementation(() => {
            step();
            return Promise.resolve();
        });
        setAncestorConfigDiscovery(() => {
            step();
            return Promise.resolve([]);
        });
        const trustEvents: boolean[] = [];
        const subscription = onDidChangeWorkspaceTrust((trusted) => trustEvents.push(trusted));
        try {
            await run();
            // Let detached work (extender events, notifications) settle
            await new Promise((resolve) => setImmediate(resolve));
            return {
                steps,
                trustEvents,
                completed: completed(),
                readySignal: readySignal(),
                state: getWorkspaceTrustState(),
                flag: WorkspaceTrustFlag.isTrusted,
            };
        } finally {
            subscription.dispose();
            setAncestorConfigDiscovery(undefined);
            cleanup();
        }
    };

    const firstGrant: Scenario = {
        start: async () => {
            const { pinStartupProject } = await import("../../../src/configuration/WorkspaceTrust");
            const folders = vi.mocked(Object.getOwnPropertyDescriptor(vscode.workspace, "workspaceFolders")!.get as any);
            folders.mockReturnValue([folder("/some/other/project")]);
            pinStartupProject();
            // Activation awaits VS Code too, so a change during it is one of the injected steps.
            const activation = vi.fn().mockImplementation(() => vscode.commands.executeCommand("test.activationStep"));
            await setWorkspaceTrustState("pending");
            enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, activation);
            return {
                run: () => applyTrustDecision(true, ["/some/other/project"]),
                completed: () => activation.mock.calls.length > 0,
                readySignal: () => false,
                cleanup: () => undefined,
            };
        },
    };

    const sameProjectRegrant: Scenario = {
        start: async () => {
            const { pinStartupProject, setTrustResumeHandler, setTrustResumedNotifier } = await import("../../../src/configuration/WorkspaceTrust");
            const folders = vi.mocked(Object.getOwnPropertyDescriptor(vscode.workspace, "workspaceFolders")!.get as any);
            folders.mockReturnValue([folder("/trusted/project")]);
            pinStartupProject();
            const resume = vi.fn().mockResolvedValue(undefined);
            const notify = vi.fn();
            setTrustResumeHandler(resume);
            setTrustResumedNotifier(notify);
            setSessionState("active");
            await setWorkspaceTrustState("pending");
            return {
                run: () => applyTrustDecision(true, []),
                completed: () => notify.mock.calls.length > 0,
                readySignal: () => notify.mock.calls.length > 0,
                cleanup: () => {
                    setSessionState("inactive");
                    setTrustResumeHandler(undefined);
                    setTrustResumedNotifier(undefined);
                },
            };
        },
    };

    for (const [name, scenario] of [
        ["first trust at startup", firstGrant],
        ["trusting the same project again (resume)", sameProjectRegrant],
    ] as const) {
        it(`${name}: never reports trusted when the project folder changes at any step`, async () => {
            const clean = await runScenario(scenario);
            // Without a change it reaches trusted, so the runs with a change below are meaningful
            expect(clean.state).toBe("trusted");
            expect(clean.completed).toBe(true);
            expect(clean.trustEvents).toContain(true);
            expect(clean.steps).toBeGreaterThan(1);

            for (let n = 1; n <= clean.steps; n++) {
                const result = await runScenario(scenario, n);
                expect({ n, state: result.state }).toEqual({ n, state: "reloadRequired" });
                expect({ n, flag: result.flag }).toEqual({ n, flag: false });
                expect({ n, trustEvents: result.trustEvents.includes(true) }).toEqual({ n, trustEvents: false });
                expect({ n, readySignal: result.readySignal }).toEqual({ n, readySignal: false });
            }
        });
    }
});
