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
    invalidateTrustDecisionCache,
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
    vi.spyOn(TrustedConfigManager, "isDirTrustedWithoutPrompt").mockImplementation((dir: string) => (trustedList() as string[]).includes(dir));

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
        it("only the effective project directory is a trust subject; secondary folders are not", () => {
            const globalMocks = createGlobalMocks();
            // first folder (the project directory) is trusted; the secondary folder is not on
            // the trusted list but cannot supply configuration, so it is NOT a subject
            globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project"), folder("/some/other/project")]);
            expect(getUntrustedDirs()).toEqual([]);

            // when the project directory itself is untrusted, it IS the subject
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
            // before the user trusts the project directory, it shows as untrusted...
            globalMocks.trustedList.mockReturnValueOnce([]);
            expect(getUntrustedDirs()).toEqual(["/original/project"]);
            // ...after trusting it (persisted by TrustedConfigManager), nothing remains:
            // the secondary folder is not a subject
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

        it("lists a saved workspace file as its own trust subject, even with only virtual roots", () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/lpar.zosmf/SOME.DATASET", "zowe-ds")]);
            globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/shared/project/team.code-workspace" });

            expect(getUntrustedDirs()).toEqual([]);
            expect(getUntrustedTrustSubjects()).toEqual(["/shared/project/team.code-workspace"]);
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

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.warningMessage).toHaveBeenCalledWith(expect.any(String), {
                items: [{ title: "Review Trust" }, { title: "Ignore" }],
            });
            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
        });

        it("persists the directories and enters the trusted state after Review Trust and a modal Trust", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.warningMessage.mock.calls[1][1].vsCodeOpts.modal).toBe(true);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/some/other/project");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });

        it("persists the canonical path for a symlinked workspace folder when trust is granted", async () => {
            const globalMocks = createGlobalMocks();
            vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p.replace(/^\/tmp\//, "/private/tmp/"));
            globalMocks.workspaceFolders.mockReturnValue([folder("/tmp/zowe-trust-test")]);
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification(decisionSet(getUntrustedDirs()));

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

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
        });

        it("leaves the current state unchanged when the toast is dismissed", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.warningMessage.mockResolvedValue(undefined);
            await setWorkspaceTrustState("pending");

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("pending");
        });

        it("only trusts the locations shown in the modal, and stays pending for ones added since", async () => {
            const globalMocks = createGlobalMocks();
            await setWorkspaceTrustState("pending");
            globalMocks.workspaceFolders.mockReturnValue([folder("/first")]);
            // After selecting Review Trust on the toast, a saved workspace file appears while the modal is open
            // (e.g. Save Workspace As), adding a subject the modal never listed.
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockImplementationOnce(() => {
                globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/elsewhere/team.code-workspace" });
                invalidateTrustDecisionCache();
                return Promise.resolve(TRUST_PROMPT_TRUST_BUTTON);
            });

            await showTrustNotification(decisionSet(["/first"]));

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/first");
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            // The user is asked again about the remaining subject
            expect(globalMocks.warningMessage).toHaveBeenCalledTimes(3);
            expect(globalMocks.warningMessage.mock.calls[2][0]).toBe("Zowe Explorer is disabled until you review folder trust in this workspace.");
        });

        it("does not trust folders shown in the toast that were removed before the user answered", async () => {
            const globalMocks = createGlobalMocks();
            await setWorkspaceTrustState("pending");
            globalMocks.workspaceFolders.mockReturnValue([folder("/kept")]);
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification(decisionSet(["/kept", "/removed"]));

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/kept");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });
    });

    describe("raiseTrustPrompt", () => {
        it("uses 'this folder' in the bullets when one workspace folder is listed", async () => {
            const showWarningMessage = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);

            await raiseTrustPrompt(decisionSet(["/projects/my-app"]));

            const detail: string = (showWarningMessage.mock.calls[0][1] as vscode.MessageOptions).detail;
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

            const detail: string = (showWarningMessage.mock.calls[0][1] as vscode.MessageOptions).detail;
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
            enterRestrictedMode(
                { subscriptions: [] } as unknown as vscode.ExtensionContext,
                deferredActivation,
                decisionSet(["/some/other/project"])
            );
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

            enterRestrictedMode(context, vi.fn().mockResolvedValue(undefined), decisionSet(["/some/other/project"]));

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

describe("trust decline while a session is running (gated, no teardown)", () => {
    afterEach(() => {
        // spies accumulate across tests without this: vi.spyOn on an already-spied method
        // returns the same spy object, carrying the previous test's call history
        vi.restoreAllMocks();
    });

    it("declining leaves the session registered but gated: state untrusted, flag off", async () => {
        const globalMocks = createGlobalMocks();
        const { isSessionActive } = await import("../../../src/configuration/WorkspaceTrust");
        setSessionState("active");
        try {
            await applyTrustDecision(false, ["/some/other/project"]);
            expect(getWorkspaceTrustState()).toBe("untrusted");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            // the session is NOT torn down: it stays active and resumes in place on trust
            expect(isSessionActive()).toBe(true);
            expect(isSessionReady()).toBe(false);
        } finally {
            setSessionState("inactive");
        }
    });

    it("declining mid-session announces the gate immediately and re-queries the trees", async () => {
        const globalMocks = createGlobalMocks();
        const { setTreeVisibilityRefresher } = await import("../../../src/configuration/WorkspaceTrust");
        const treeRefresh = vi.fn();
        setTreeVisibilityRefresher(treeRefresh);
        globalMocks.warningMessage.mockResolvedValue(undefined);
        await setWorkspaceTrustState("trusted");
        setSessionState("active");
        try {
            await applyTrustDecision(false, ["/some/other/project"]);
            // trees are re-queried so they fall back to the untrusted welcome content
            expect(treeRefresh).toHaveBeenCalled();
            // The gate is announced up front (once per decision), with the Review Trust action.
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

    it("granting trust to a gated session resumes it in place via the resume handler", async () => {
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

    it("publishes the trusted state only after the resume handler succeeds, then notifies extenders", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const { setTrustResumeHandler, setTrustResumedNotifier } = await import("../../../src/configuration/WorkspaceTrust");
        const order: string[] = [];
        const resume = vi.fn().mockImplementation(() => {
            expect(isSessionReady()).toBe(false);
            // commands and API clients must still be gated while the transition runs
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
        // the user declined this subject earlier in the session
        await applyTrustDecision(false, ["/declined/project"]);
        globalMocks.warningMessage.mockClear();

        // an unrelated change re-runs the trust transition (e.g. a secondary folder added)
        await applyTrustDecision(true, []);

        expect(getWorkspaceTrustState()).toBe("untrusted");
        expect(globalMocks.warningMessage).not.toHaveBeenCalled();
    });

    it("stays gated when the effective root changes while the resume transition runs", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue(["/trusted/project", "/other/root"]);
        const { setTrustResumeHandler, setTrustResumedNotifier, setApprovedProjectDir } = await import("../../../src/configuration/WorkspaceTrust");
        const notify = vi.fn();
        const resume = vi.fn().mockImplementation(() => {
            // the real handler pins the root it resumed on; the folder set changes while
            // the retarget is awaited (the folder listener queues behind the lock)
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
            // trust must not be published for a stale root; the queued listener re-evaluates
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(notify).not.toHaveBeenCalled();
        } finally {
            setSessionState("inactive");
            setTrustResumeHandler(undefined);
            setTrustResumedNotifier(undefined);
            setApprovedProjectDir(undefined);
        }
    });

    it("a failed resume keeps the session gated and the Retry button re-runs the transition", async () => {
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
            // the first attempt failed: still gated, extenders not notified
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(notify).not.toHaveBeenCalled();
            expect(errorMessage).toHaveBeenCalledWith(expect.stringContaining("refresh failed"), expect.anything());
            // the detached Retry re-runs the transition, which now succeeds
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
        const { ZoweVsCodeExtension, FileManagement } = await import("@zowe/zowe-explorer-api");
        const { setApprovedProjectDir } = await import("../../../src/configuration/WorkspaceTrust");
        const refreshSpy = vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        const getProfileInfoSpy = vi.spyOn(Profiles.prototype, "getProfileInfo").mockResolvedValue({} as any);
        vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p);
        Object.defineProperty(ZoweVsCodeExtension, "workspaceRoot", {
            get: () => ({ uri: { fsPath: "/some/workspace" } }),
            configurable: true,
        });
        // createInstance reads the APPROVED project directory (pinned by activation), not the
        // live workspace root
        setApprovedProjectDir("/some/workspace");

        try {
            const restricted = await Profiles.createRestrictedInstance({} as any);
            expect(restricted.restrictedMode).toBe(true);
            // user-level only: no cwd captured from the workspace
            expect((restricted as any).cwd).toBeUndefined();

            const upgraded = await Profiles.createInstance({} as any);
            // the same object is upgraded in place so extender-held references stay valid
            expect(upgraded).toBe(restricted);
            expect(upgraded.restrictedMode).toBe(false);
            expect((upgraded as any).cwd).toBe("/some/workspace");
            expect(refreshSpy).toHaveBeenCalledTimes(2);
            expect(getProfileInfoSpy).toHaveBeenCalledTimes(1);

            // Revocation downgrades the same object back to user-level configuration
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
    it("restricted Profiles blocks data reads and credentialed ops with an attributable error", async () => {
        const globalMocks = createGlobalMocks();
        // the one-time notification only fires while not trusted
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
        // the user is notified once (not once per blocked call)
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        expect(globalMocks.warningMessage.mock.calls[0][0]).toBe(
            "An extension tried to use Zowe Explorer, but Zowe Explorer is disabled until you review folder trust in this workspace."
        );
    });

    it("activation-path members keep working on the restricted cache", async () => {
        createGlobalMocks();
        const { Profiles } = await import("../../../src/configuration/Profiles");
        vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        const restricted = await Profiles.createRestrictedInstance({} as any);
        expect(() => restricted.registerCustomProfilesType("endevor" as any)).not.toThrow();
    });

    it("re-notifies after the trust state changes", async () => {
        const globalMocks = createGlobalMocks();
        const { blockedFeatureError } = await import("../../../src/configuration/WorkspaceTrust");
        // force a state CHANGE so the once-per-state notification re-arms regardless of
        // whatever state the previous test left behind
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

    it("fails closed with no modal while the session is gated", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockClear();
        globalMocks.trustedConfigAdd.mockClear();
        const { promptForUntrustedConfigDir } = await import("../../../src/configuration/WorkspaceTrust");
        await setWorkspaceTrustState("untrusted");

        // A gated config read (vault watcher, extender refresh) must not open a side-channel
        // consent dialog: the combined trust flow is the only consent surface while gated.
        await expect(promptForUntrustedConfigDir("/gated/dir")).resolves.toBe(false);
        expect(globalMocks.warningMessage).not.toHaveBeenCalled();
        expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
    });

    it("routes the effective project root through the normal trust flow instead of the ancestor modal", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockClear();
        globalMocks.trustedConfigAdd.mockClear();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        const { promptForUntrustedConfigDir } = await import("../../../src/configuration/WorkspaceTrust");
        // Trusted running session whose project root loses trust externally (e.g. CLI revoke)
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue([]);
        await setWorkspaceTrustState("trusted");
        invalidateTrustDecisionCache();

        await expect(promptForUntrustedConfigDir("/trusted/project")).resolves.toBe(false);
        expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
        // the decision is re-raised through the combined flow (pending state + toast),
        // never as a modal mislabeling the root as "outside the trusted workspace folders"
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

    it("re-prompts previously declined ancestor config dirs after a review", async () => {
        const globalMocks = createGlobalMocks();
        const { promptForUntrustedConfigDir, resetAncestorDecisions } = await import("../../../src/configuration/WorkspaceTrust");
        globalMocks.warningMessage.mockClear();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        await promptForUntrustedConfigDir("/review/ancestor");
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        // without a reset the decline is cached...
        await promptForUntrustedConfigDir("/review/ancestor");
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        // ...a review clears it, so the user is asked again
        resetAncestorDecisions();
        await promptForUntrustedConfigDir("/review/ancestor");
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(2);
    });

    it("keeping trust refreshes configuration without disabling Zowe Explorer", async () => {
        const globalMocks = createGlobalMocks();
        const { reviewWorkspaceTrust, setWorkspaceTrustState, getWorkspaceTrustState } = await import("../../../src/configuration/WorkspaceTrust");
        const { Constants } = await import("../../../src/configuration/Constants");
        globalMocks.workspaceFolders.mockReturnValue([folder("/trusted/project")]);
        globalMocks.trustedList.mockReturnValue(["/trusted/project"]);
        await setWorkspaceTrustState("trusted");
        const refresh = vi.fn().mockResolvedValue(undefined);
        const cacheBackup = Constants.PROFILES_CACHE;
        Object.defineProperty(Constants, "PROFILES_CACHE", { value: { refresh }, configurable: true, writable: true });
        // Esc / "Keep Trusting" is the close affordance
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
        const { reviewWorkspaceTrust, setWorkspaceTrustState, getWorkspaceTrustState } = await import("../../../src/configuration/WorkspaceTrust");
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

    it("lists and revokes only the effective subjects: secondary folders and ancestors are untouched", async () => {
        const globalMocks = createGlobalMocks();
        const removeSpy = vi.spyOn(TrustedConfigManager, "remove").mockImplementation(() => {});
        // trustedProjectDirs is shared with the CLI: /second/project (a secondary folder that
        // happens to be trusted) and /ancestor (an ancestor config source) must not be listed
        // in the dialog or removed from the shared store.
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

    it("revoking does not raise the gate announcement on top of the revoke modal", async () => {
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
            // the user just confirmed revocation in the modal: no immediate "disabled" toast
            // (the first blocked operation still raises the once-per-decision notification)
            const announceCalls = globalMocks.warningMessage.mock.calls.filter((call: any[]) => call[1]?.items?.includes(TRUST_TOAST_REVIEW_BUTTON));
            expect(announceCalls).toEqual([]);
        } finally {
            setSessionState("inactive");
        }
    });

    it("surfaces a failed trust-store write on revocation and retries it", async () => {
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

        // the failure is surfaced (the location stays trusted for other windows/clients
        // until the write succeeds), and Retry re-attempts the removal
        await vi.waitFor(() => expect(errorMessage).toHaveBeenCalledWith(expect.stringContaining("/trusted/project"), expect.anything()));
        await vi.waitFor(() => expect(removeSpy).toHaveBeenCalledTimes(2));
        // the local window still gated regardless
        expect(getWorkspaceTrustState()).toBe("untrusted");
    });

    it("revoking runs the revoke handler and stops serving the revoked root", async () => {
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
    it("fires only when the EFFECTIVE trust flips; pending and untrusted are equivalent", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const { onDidChangeWorkspaceTrust } = await import("../../../src/configuration/WorkspaceTrust");
        // Drain any deferred activation left by earlier tests: a pending cold-start
        // activation deliberately holds back the `true` publication (see the cold-start
        // ordering test), which would otherwise suppress this test's events.
        await applyTrustDecision(true, []);
        await setWorkspaceTrustState("pending");
        const events: boolean[] = [];
        const subscription = onDidChangeWorkspaceTrust((trusted) => events.push(trusted));
        try {
            await setWorkspaceTrustState("untrusted"); // pending -> untrusted: no effective change
            await setWorkspaceTrustState("trusted"); // fires true
            await setWorkspaceTrustState("trusted"); // same state: no fire
            await setWorkspaceTrustState("pending"); // fires false (gate engaged)
            expect(events).toEqual([true, false]);
            // the flag is already consistent when the event fires (checked via a late subscriber)
            const lateEvents: boolean[] = [];
            const late = onDidChangeWorkspaceTrust((trusted) => lateEvents.push(trusted && WorkspaceTrustFlag.isTrusted));
            await setWorkspaceTrustState("trusted");
            expect(lateEvents).toEqual([true]);
            late.dispose();
        } finally {
            subscription.dispose();
        }
    });

    it("holds the `true` event until a deferred cold-start activation succeeds", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
        const { onDidChangeWorkspaceTrust } = await import("../../../src/configuration/WorkspaceTrust");
        const order: string[] = [];
        const deferredActivation = vi.fn().mockImplementation(() => {
            order.push("activation");
            return Promise.resolve();
        });
        await setWorkspaceTrustState("pending");
        enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, deferredActivation, decisionSet(["/some/other/project"]));
        const subscription = onDidChangeWorkspaceTrust((trusted) => order.push(`event:${String(trusted)}`));
        try {
            await applyTrustDecision(true, ["/some/other/project"]);
            // An extender deferring its startup to the event must find the cache upgraded and
            // the providers registered: the event fires only AFTER the activation succeeded.
            await vi.waitFor(() => expect(order).toContain("event:true"));
            expect(order).toEqual(["activation", "event:true"]);
            expect(getWorkspaceTrustState()).toBe("trusted");
        } finally {
            subscription.dispose();
        }
    });
});

describe("trust gate errors", () => {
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
        // a running session that is gated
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

    it("suppressBlockedAccessNotification silences the notification for the current state only", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        const { blockedFeatureError, suppressBlockedAccessNotification } = await import("../../../src/configuration/WorkspaceTrust");
        await setWorkspaceTrustState("trusted");
        await setWorkspaceTrustState("pending");
        globalMocks.warningMessage.mockClear();

        // e.g. the brief gate of a trusted root switch: nothing was declined, so an extender
        // call racing the window must not raise the "disabled" notification
        suppressBlockedAccessNotification();
        blockedFeatureError("getProfiles");
        await new Promise((resolve) => setImmediate(resolve));
        expect(globalMocks.warningMessage).not.toHaveBeenCalled();

        // a real decision change re-arms it
        await setWorkspaceTrustState("untrusted");
        blockedFeatureError("getProfiles");
        await vi.waitFor(() => expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1));
    });

    it("the blocked-access notification offers Review Trust", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.warningMessage.mockResolvedValue(undefined);
        const { blockedFeatureError } = await import("../../../src/configuration/WorkspaceTrust");
        // force a state change so the once-per-decision notification is re-armed
        await setWorkspaceTrustState("trusted");
        await setWorkspaceTrustState("pending");
        globalMocks.warningMessage.mockClear();

        blockedFeatureError("getProfiles");

        await vi.waitFor(() => expect(globalMocks.warningMessage).toHaveBeenCalled());
        expect(globalMocks.warningMessage).toHaveBeenCalledWith(expect.any(String), { items: [TRUST_TOAST_REVIEW_BUTTON] });
    });
});

describe("lifecycle lock re-entrancy", () => {
    it("does not deadlock when a locked transition applies trust and completes activation", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const deferredActivation = vi.fn().mockResolvedValue(undefined);
        await setWorkspaceTrustState("pending");
        enterRestrictedMode({ subscriptions: [] } as unknown as vscode.ExtensionContext, deferredActivation, decisionSet([]));

        // Mirrors onWorkspaceFoldersChanged: applyTrustDecision runs INSIDE the lock.
        const { runExclusive, applyTrustDecision } = await import("../../../src/configuration/WorkspaceTrust");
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
    // The offer runs detached from the trust transition; let it settle.
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("offers a reload with Reload first (the default button) once Zowe Explorer is trusted", async () => {
        const globalMocks = createGlobalMocks();
        await setWorkspaceTrustState("pending");
        globalMocks.workspaceFolders.mockReturnValue([folder("/new/project")]);
        globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

        await showTrustNotification(decisionSet(["/new/project"]));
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

        await showTrustNotification(decisionSet(["/new/project"]));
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

        await showTrustNotification(decisionSet(["/first"]));
        await settle();

        expect(getWorkspaceTrustState()).toBe("pending");
        expect(globalMocks.infoMessage).not.toHaveBeenCalledWith(RELOAD_TEXT, expect.anything());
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
