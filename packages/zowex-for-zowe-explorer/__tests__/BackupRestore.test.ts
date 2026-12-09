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

import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { Gui } from "@zowe/zowe-explorer-api";
import { BackupUtils } from "@zowe/zowex-for-zowe-sdk";
import { BackupRestore } from "../src/BackupRestore";
import { SshClientCache } from "../src/SshClientCache";
import { SshErrorHandler } from "../src/SshErrorHandler";
import { VscePromptApi } from "../src/VscePromptApi";

vi.mock("vscode", () => ({
    l10n: { t: (msg: string, ...args: any[]) => msg.replace(/\{(\d)\}/g, (_m, index) => String(args[Number(index)])) },
    Disposable: vi.fn(),
    ProgressLocation: { Notification: 15 },
    Uri: { file: (fsPath: string) => ({ fsPath }) },
    window: { showSaveDialog: vi.fn() },
    workspace: { getConfiguration: vi.fn(), fs: { delete: vi.fn(() => Promise.resolve()) } },
    commands: { executeCommand: vi.fn() },
}));

vi.mock("@zowe/zowe-explorer-api", () => ({
    Gui: {
        showMessage: vi.fn(),
        errorMessage: vi.fn(),
        warningMessage: vi.fn(),
        showOpenDialog: vi.fn(),
        showQuickPick: vi.fn(),
        showInputBox: vi.fn(),
        withProgress: vi.fn((_opts: unknown, task: (progress: unknown) => unknown) => task({ report: vi.fn() })),
    },
    ZoweExplorerApiType: { All: "all" },
    imperative: { Logger: { getAppLogger: () => ({ error: vi.fn(), warn: vi.fn() }) } },
}));

vi.mock("@zowe/zowex-for-zowe-sdk", () => ({
    BackupUtils: { backupToFile: vi.fn(), restoreFromFile: vi.fn() },
}));
vi.mock("../src/SshClientCache", () => ({ SshClientCache: { inst: { connect: vi.fn() } } }));
vi.mock("../src/SshErrorHandler", () => ({ SshErrorHandler: { getInstance: vi.fn() } }));
vi.mock("../src/VscePromptApi", () => ({ VscePromptApi: vi.fn() }));

const sshProfile = { name: "lpar1", type: "ssh", profile: { host: "lpar1" } };
const client = { id: "client" };

function makeNode(label: string, opts: { fullPath?: string; contextValue?: string; profile?: object; parent?: object } = {}): any {
    return {
        fullPath: opts.fullPath,
        contextValue: opts.contextValue ?? "ds",
        getLabel: () => label,
        getParent: () => opts.parent,
        getProfile: () => opts.profile ?? sshProfile,
    };
}

describe("BackupRestore", () => {
    const profileInfo = { getAllProfiles: vi.fn() };
    const extenderApi = { getProfilesCache: () => ({ getProfileInfo: () => Promise.resolve(profileInfo) }) } as any;
    const handleError = vi.fn();
    const promptForProfile = vi.fn();
    let settings: Record<string, string>;
    let backupRestore: BackupRestore;

    beforeEach(() => {
        vi.clearAllMocks();
        settings = {};
        vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string) => settings[key] } as any);
        vi.mocked(SshClientCache.inst.connect).mockResolvedValue(client as any);
        vi.mocked(SshErrorHandler.getInstance).mockReturnValue({ handleError } as any);
        vi.mocked(VscePromptApi).mockImplementation(function () {
            return { promptForProfile };
        } as any);
        vi.mocked(BackupUtils.backupToFile).mockResolvedValue({ success: true, file: "/tmp/x.pax", resourceCount: 2 });
        vi.mocked(BackupUtils.restoreFromFile).mockResolvedValue({ success: true, resourceCount: 3 });
        vi.mocked(vscode.window.showSaveDialog).mockResolvedValue({ fsPath: "/home/me/backup.pax" } as any);
        vi.mocked(Gui.showOpenDialog).mockResolvedValue([{ fsPath: "/home/me/backup.pax" }] as any);
        vi.mocked(Gui.warningMessage).mockResolvedValue("Restore");
        vi.mocked(Gui.showQuickPick).mockResolvedValue("No" as any);
        backupRestore = new BackupRestore(extenderApi);
    });

    describe("updateContext", () => {
        it.each([
            [[{}], true],
            [[], false],
        ])("should set the context key from the SSH profiles %#", async (profiles, expected) => {
            profileInfo.getAllProfiles.mockReturnValue(profiles);
            await backupRestore.updateContext();
            expect(profileInfo.getAllProfiles).toHaveBeenCalledWith("ssh");
            expect(vscode.commands.executeCommand).toHaveBeenCalledWith("setContext", "zowe.zowex.hasSshProfile", expected);
        });
    });

    describe("backup", () => {
        it("should back up the selected nodes without duplicates and use the data set of a member", async () => {
            settings = { volume: " WRK001 ", jobCard: "//J JOB 1" };
            const pds = makeNode("MY.PDS", { contextValue: "pds.profile=ssh." });
            const nodes = [
                pds,
                makeNode("MEM1", { contextValue: "member.profile=ssh.", parent: pds }),
                makeNode({ label: "MY.VSAM" } as any, { contextValue: "vsam" }),
                makeNode("dir", { fullPath: "/u/me/dir", contextValue: "directory" }),
            ];

            await backupRestore.backup(nodes[0], nodes);

            expect(vscode.workspace.fs.delete).toHaveBeenCalledWith({ fsPath: "/home/me/backup.pax" }, { useTrash: false });
            expect(SshClientCache.inst.connect).toHaveBeenCalledWith(sshProfile);
            expect(BackupUtils.backupToFile).toHaveBeenCalledWith(
                client,
                ["MY.PDS", "MY.VSAM", "/u/me/dir"],
                "/home/me/backup.pax",
                expect.objectContaining({ volume: "WRK001", jobCard: "//J JOB 1" })
            );
            expect(Gui.showMessage).toHaveBeenCalledWith("Backup of 2 resource(s) saved to /home/me/backup.pax");
        });

        it("should prompt for the profile and the resource if there is no node", async () => {
            promptForProfile.mockResolvedValue(sshProfile);
            vi.mocked(Gui.showInputBox).mockResolvedValue(" MY.APP.** ");

            await backupRestore.backup();

            const validate = vi.mocked(Gui.showInputBox).mock.calls[0][0].validateInput!;
            expect(validate("/u/me")).toBeUndefined();
            expect(validate("MY.APP.**")).toBeUndefined();
            expect(validate("relative/path")).toBeDefined();
            expect(validate(".BAD")).toBeDefined();
            const options = vi.mocked(BackupUtils.backupToFile).mock.calls[0][3]!;
            expect(vi.mocked(BackupUtils.backupToFile).mock.calls[0][1]).toEqual(["MY.APP.**"]);
            expect(options).not.toHaveProperty("volume");
            expect(options).not.toHaveProperty("jobCard");
        });

        it.each([
            ["the profile prompt", () => promptForProfile.mockResolvedValue(undefined)],
            ["the resource prompt", () => vi.mocked(Gui.showInputBox).mockResolvedValue(undefined)],
            ["the save dialog", () => vi.mocked(vscode.window.showSaveDialog).mockResolvedValue(undefined)],
        ])("should stop if the user cancels %s", async (_name, cancel) => {
            promptForProfile.mockResolvedValue(sshProfile);
            vi.mocked(Gui.showInputBox).mockResolvedValue("MY.DS");
            cancel();
            await backupRestore.backup();
            expect(BackupUtils.backupToFile).not.toHaveBeenCalled();
        });

        it("should reject a node of a profile that is not an SSH profile", async () => {
            await backupRestore.backup(makeNode("MY.DS", { profile: { name: "zosmf1", type: "zosmf" } }));
            expect(Gui.errorMessage).toHaveBeenCalledWith("Backup and restore are available only for SSH profiles.");
            expect(BackupUtils.backupToFile).not.toHaveBeenCalled();
        });

        it("should reject nodes of different profiles", async () => {
            const nodes = [makeNode("A.B"), makeNode("C.D", { profile: { name: "lpar2", type: "ssh" } })];
            await backupRestore.backup(nodes[0], nodes);
            expect(Gui.errorMessage).toHaveBeenCalledWith("Select resources from one SSH profile.");
            expect(BackupUtils.backupToFile).not.toHaveBeenCalled();
        });

        it("should show the error and report the transfer progress if the backup fails", async () => {
            const report = vi.fn();
            vi.mocked(Gui.withProgress).mockImplementationOnce((_opts, task) => task({ report }, undefined as any));
            const error = new Error("job failed");
            vi.mocked(BackupUtils.backupToFile).mockImplementation((_client, _resources, _file, options) => {
                options!.progressCallback!(40);
                options!.progressCallback!(100);
                return Promise.reject(error);
            });

            await backupRestore.backup(makeNode("MY.DS"));

            expect(report.mock.calls).toEqual([[{ increment: 40 }], [{ increment: 60 }]]);
            expect(handleError).toHaveBeenCalledWith(error, "all", "Backup");
            expect(Gui.showMessage).not.toHaveBeenCalled();
        });
    });

    describe("restore", () => {
        it("should warn, then restore the archive without replace", async () => {
            await backupRestore.restore(makeNode("lpar1", { contextValue: "session_type=ssh" }));

            expect(vi.mocked(Gui.warningMessage).mock.calls[0][0]).toContain("trusted source");
            expect(vi.mocked(Gui.warningMessage).mock.calls[0][0]).toContain("lpar1");
            expect(vi.mocked(Gui.warningMessage).mock.calls[0][1]).toEqual({ items: ["Restore"], vsCodeOpts: { modal: true } });
            expect(vi.mocked(Gui.showQuickPick).mock.calls[0][0]).toEqual(["No", "Yes"]);
            expect(BackupUtils.restoreFromFile).toHaveBeenCalledWith(client, "/home/me/backup.pax", expect.objectContaining({ replace: false }));
            expect(Gui.showMessage).toHaveBeenCalledWith("Restore of 3 resource(s) completed with profile lpar1");
        });

        it("should replace existing resources if the user selects Yes", async () => {
            promptForProfile.mockResolvedValue(sshProfile);
            vi.mocked(Gui.showQuickPick).mockResolvedValue("Yes" as any);
            await backupRestore.restore();
            expect(BackupUtils.restoreFromFile).toHaveBeenCalledWith(client, "/home/me/backup.pax", expect.objectContaining({ replace: true }));
        });

        it.each([
            ["the open dialog", () => vi.mocked(Gui.showOpenDialog).mockResolvedValue(undefined as any)],
            ["the warning", () => vi.mocked(Gui.warningMessage).mockResolvedValue(undefined)],
            ["the replace prompt", () => vi.mocked(Gui.showQuickPick).mockResolvedValue(undefined)],
        ])("should stop if the user cancels %s", async (_name, cancel) => {
            cancel();
            await backupRestore.restore(makeNode("lpar1"));
            expect(BackupUtils.restoreFromFile).not.toHaveBeenCalled();
        });

        it("should show the error if the restore fails", async () => {
            const error = new Error("restore failed");
            vi.mocked(BackupUtils.restoreFromFile).mockRejectedValue(error);
            await backupRestore.restore(makeNode("lpar1"));
            expect(handleError).toHaveBeenCalledWith(error, "all", "Restore");
            expect(Gui.showMessage).not.toHaveBeenCalled();
        });
    });
});
