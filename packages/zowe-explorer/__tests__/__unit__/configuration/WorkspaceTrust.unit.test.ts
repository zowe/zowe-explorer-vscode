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
    TRUST_PROMPT_DONT_TRUST_BUTTON,
    TRUST_TOAST_REVIEW_BUTTON,
    getUntrustedDirs,
    getWorkspaceTrustState,
    setWorkspaceTrustState,
    showTrustNotification,
    reviewWorkspaceTrust,
    enterRestrictedMode,
    setSessionActive,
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
        it("persists the directories and enters the trusted state when the user selects Trust", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            globalMocks.warningMessage.mockResolvedValue(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/some/other/project");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });

        it("persists the canonical path for a symlinked workspace folder when the user selects Trust", async () => {
            const globalMocks = createGlobalMocks();
            vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p.replace(/^\/tmp\//, "/private/tmp/"));
            globalMocks.workspaceFolders.mockReturnValue([folder("/tmp/zowe-trust-test")]);
            globalMocks.warningMessage.mockResolvedValue(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification(decisionSet(getUntrustedDirs()));

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/private/tmp/zowe-trust-test");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });

        it("enters the untrusted state without persisting anything when the user selects Don't Trust", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            globalMocks.warningMessage.mockResolvedValue(TRUST_PROMPT_DONT_TRUST_BUTTON);
            await setWorkspaceTrustState("pending");

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
            expect(globalMocks.loggerWarn).toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("untrusted");
        });

        it("leaves the current state unchanged when the toast is dismissed", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.warningMessage.mockResolvedValue(undefined);
            await setWorkspaceTrustState("pending");

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.trustedConfigAdd).not.toHaveBeenCalled();
            expect(getWorkspaceTrustState()).toBe("pending");
        });

        it("only trusts the locations shown in the toast, and stays pending for ones added since", async () => {
            const globalMocks = createGlobalMocks();
            await setWorkspaceTrustState("pending");
            // The toast was shown for /first; a saved workspace file appeared before the user
            // clicked Trust (e.g. Save Workspace As), adding a new subject.
            globalMocks.workspaceFolders.mockReturnValue([folder("/first")]);
            globalMocks.workspaceFile.mockReturnValue({ scheme: "file", fsPath: "/elsewhere/team.code-workspace" });
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON).mockResolvedValueOnce(undefined);

            await showTrustNotification(decisionSet(["/first"]));

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/first");
            expect(getWorkspaceTrustState()).toBe("pending");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            // The user is asked again about the remaining folder
            expect(globalMocks.warningMessage).toHaveBeenCalledTimes(2);
            expect(globalMocks.warningMessage.mock.calls[1][0]).toContain("1");
        });

        it("does not trust folders shown in the toast that were removed before the user answered", async () => {
            const globalMocks = createGlobalMocks();
            await setWorkspaceTrustState("pending");
            globalMocks.workspaceFolders.mockReturnValue([folder("/kept")]);
            globalMocks.warningMessage.mockResolvedValue(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification(decisionSet(["/kept", "/removed"]));

            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledTimes(1);
            expect(globalMocks.trustedConfigAdd).toHaveBeenCalledWith("/home/user/.zowe", "/kept");
            expect(getWorkspaceTrustState()).toBe("trusted");
        });

        it("opens the modal review dialog when the user selects Review", async () => {
            const globalMocks = createGlobalMocks();
            globalMocks.workspaceFolders.mockReturnValue([folder("/some/other/project")]);
            // First call resolves the toast with Review; second call is the modal dialog.
            globalMocks.warningMessage.mockResolvedValueOnce(TRUST_TOAST_REVIEW_BUTTON).mockResolvedValueOnce(TRUST_PROMPT_TRUST_BUTTON);

            await showTrustNotification(decisionSet(["/some/other/project"]));

            expect(globalMocks.warningMessage).toHaveBeenCalledTimes(2);
            expect(globalMocks.warningMessage.mock.calls[1][1].vsCodeOpts.modal).toBe(true);
            expect(getWorkspaceTrustState()).toBe("trusted");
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
    it("declining leaves the session registered but gated: state untrusted, flag off", async () => {
        const globalMocks = createGlobalMocks();
        const { setSessionActive, isSessionActive } = await import("../../../src/configuration/WorkspaceTrust");
        setSessionActive(true);
        try {
            await applyTrustDecision(false, ["/some/other/project"]);
            expect(getWorkspaceTrustState()).toBe("untrusted");
            expect(WorkspaceTrustFlag.isTrusted).toBe(false);
            // the session is NOT torn down: it stays active and resumes in place on trust
            expect(isSessionActive()).toBe(true);
        } finally {
            setSessionActive(false);
        }
    });

    it("granting trust to a gated session resumes it in place via the resume handler", async () => {
        const globalMocks = createGlobalMocks();
        globalMocks.workspaceFolders.mockReturnValue([]);
        const { setSessionActive, setTrustResumeHandler } = await import("../../../src/configuration/WorkspaceTrust");
        const resume = vi.fn().mockResolvedValue(undefined);
        setTrustResumeHandler(resume);
        setSessionActive(true);
        try {
            await applyTrustDecision(true, []);
            expect(getWorkspaceTrustState()).toBe("trusted");
            expect(resume).toHaveBeenCalledTimes(1);
        } finally {
            setSessionActive(false);
            setTrustResumeHandler(undefined);
        }
    });
});

describe("Profiles restricted instance (workspace trust)", () => {
    it("createRestrictedInstance creates a user-level cache that createInstance upgrades in place", async () => {
        const { Profiles } = await import("../../../src/configuration/Profiles");
        const { ZoweVsCodeExtension, FileManagement } = await import("@zowe/zowe-explorer-api");
        const refreshSpy = vi.spyOn(Profiles.prototype, "refresh").mockResolvedValue(undefined);
        const getProfileInfoSpy = vi.spyOn(Profiles.prototype, "getProfileInfo").mockResolvedValue({} as any);
        vi.spyOn(FileManagement, "getFullPath").mockImplementation((p: string) => p);
        Object.defineProperty(ZoweVsCodeExtension, "workspaceRoot", {
            get: () => ({ uri: { fsPath: "/some/workspace" } }),
            configurable: true,
        });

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
            expect(call).toThrow(/Zowe Explorer has not started/);
        }
        await expect(restricted.fetchAllProfiles()).rejects.toThrow(/have not been trusted/);
        await expect(restricted.ssoLogin(undefined, "lpar.zosmf")).rejects.toThrow(/have not been trusted/);
        // the user is notified once (not once per blocked call)
        expect(globalMocks.warningMessage).toHaveBeenCalledTimes(1);
        expect(globalMocks.warningMessage.mock.calls[0][0]).toContain("Zowe Explorer has not started");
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
