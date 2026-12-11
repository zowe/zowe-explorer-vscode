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
        vi.mocked(Gui.showInputBox).mockResolvedValue("");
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

        it("should pass the new names and the catalog to the restore", async () => {
            settings = { catalog: " ucat.target " };
            vi.mocked(Gui.showInputBox).mockResolvedValue("MY.DS=NEW.DS, /u/me/dir = /u/me/copy, SAME.DS=SAME.DS");

            await backupRestore.restore(makeNode("lpar1"));

            const validate = vi.mocked(Gui.showInputBox).mock.calls[0][0].validateInput!;
            expect(validate("")).toBeUndefined();
            expect(validate("MY.APP.**=NEW.APP.**, /u/a=/u/b")).toBeUndefined();
            expect(validate("MY.DS")).toBeDefined();
            expect(validate("MY.DS=/u/me")).toBeDefined();
            expect(validate("/u/me=relative")).toBeDefined();
            expect(BackupUtils.restoreFromFile).toHaveBeenCalledWith(
                client,
                "/home/me/backup.pax",
                expect.objectContaining({ catalog: "ucat.target", rename: ["MY.DS=NEW.DS", "/u/me/dir=/u/me/copy"], replace: false })
            );
        });

        it("should not restore if the user cancels the prompt for the names", async () => {
            vi.mocked(Gui.showInputBox).mockResolvedValue(undefined);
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

    describe("transfer", () => {
        const targetProfile = { name: "lpar2", type: "ssh", profile: { host: "lpar2" } } as any;
        const archive = Buffer.from("archive bytes");
        let received: Buffer[];
        let source: any;
        let target: any;

        beforeEach(() => {
            received = [];
            source = {
                backup: { create: vi.fn().mockResolvedValue({ success: true, file: "/tmp/source.pax", resourceCount: 3 }) },
                ds: { deleteDataset: vi.fn().mockResolvedValue({}), deleteVsam: vi.fn().mockResolvedValue({}) },
                uss: {
                    readFile: vi.fn((request: any, progress: (percent: number) => void) => {
                        progress(100);
                        request.stream().end(archive);
                        return Promise.resolve({ success: true });
                    }),
                    deleteFile: vi.fn().mockResolvedValue({}),
                },
            };
            target = {
                backup: { restore: vi.fn().mockResolvedValue({ success: true, resourceCount: 3 }) },
                uss: {
                    createFile: vi.fn().mockResolvedValue({}),
                    writeFile: vi.fn(async (request: any) => {
                        for await (const chunk of request.stream()) {
                            received.push(chunk);
                        }
                        return { success: true };
                    }),
                    deleteFile: vi.fn().mockResolvedValue({}),
                },
            };
            vi.mocked(SshClientCache.inst.connect).mockImplementation((profile: any) => Promise.resolve(profile === sshProfile ? source : target));
            vi.mocked(Gui.warningMessage).mockResolvedValue("Move");
        });

        const nodes = (): any[] => [
            makeNode("MY.PDS", { contextValue: "pds.profile=ssh." }),
            makeNode("MY.VSAM", { contextValue: "vsam" }),
            makeNode("dir", { fullPath: "/u/me/dir", contextValue: "directory" }),
        ];

        it("should move the resources: stream the archive, restore it, then delete the sources", async () => {
            settings = { volume: "WRK001", catalog: "UCAT.TARGET" };
            vi.mocked(Gui.showInputBox).mockResolvedValue("/u/me/dir=/u/you/dir, MY.PDS=YOUR.PDS");

            const result = await backupRestore.transfer(nodes(), targetProfile, { replace: true, rename: { "/u/me/dir": "/u/you/dir" } });

            expect(result).toBe(true);
            expect(vi.mocked(Gui.showInputBox).mock.calls[0][0].value).toBe("/u/me/dir=/u/you/dir");
            const sourceFile = source.backup.create.mock.calls[0][0].file;
            const targetFile = target.uss.createFile.mock.calls[0][0].fspath;
            expect(source.backup.create).toHaveBeenCalledWith({ resources: ["MY.PDS", "MY.VSAM", "/u/me/dir"], file: sourceFile, volume: "WRK001" });
            expect(target.uss.createFile).toHaveBeenCalledWith({ fspath: targetFile, permissions: "600" });
            expect(source.uss.readFile.mock.calls[0][0]).toMatchObject({ fspath: "/tmp/source.pax", encoding: "binary" });
            expect(Buffer.concat(received)).toEqual(archive);
            expect(target.backup.restore).toHaveBeenCalledWith({
                file: targetFile,
                volume: "WRK001",
                catalog: "UCAT.TARGET",
                rename: ["/u/me/dir=/u/you/dir", "MY.PDS=YOUR.PDS"],
                replace: true,
            });
            expect(source.ds.deleteDataset).toHaveBeenCalledWith({ dsname: "MY.PDS" });
            expect(source.ds.deleteVsam).toHaveBeenCalledWith({ dsname: "MY.VSAM" });
            expect(source.uss.deleteFile).toHaveBeenCalledWith({ fspath: "/u/me/dir", recursive: true });
            expect(source.uss.deleteFile).toHaveBeenCalledWith({ fspath: sourceFile });
            expect(target.uss.deleteFile).toHaveBeenCalledWith({ fspath: targetFile });
            expect(Gui.showMessage).toHaveBeenCalledWith("Moved 3 resource(s) to profile lpar2");
        });

        it("should keep the sources if the user selects Copy, and show the name of one resource", async () => {
            vi.mocked(Gui.warningMessage).mockResolvedValue("Copy");

            expect(await backupRestore.transfer([nodes()[0]], targetProfile)).toBe(true);

            expect(vi.mocked(Gui.showInputBox).mock.calls[0][0].value).toBe("MY.PDS=MY.PDS");
            expect(target.backup.restore).toHaveBeenCalledWith({ file: expect.any(String), replace: false });
            expect(source.ds.deleteDataset).not.toHaveBeenCalled();
            expect(Gui.showMessage).toHaveBeenCalledWith("Copied 3 resource(s) to profile lpar2");
        });

        it.each([
            ["the move or copy prompt", undefined, ""],
            ["the prompt for the names", "Move", undefined],
        ])("should do nothing if the user cancels %s", async (_name, choice, names) => {
            vi.mocked(Gui.warningMessage).mockResolvedValue(choice as any);
            vi.mocked(Gui.showInputBox).mockResolvedValue(names);
            expect(await backupRestore.transfer(nodes(), targetProfile)).toBe(false);
            expect(SshClientCache.inst.connect).not.toHaveBeenCalled();
        });

        it("should reject a member and a target profile that is not an SSH profile", async () => {
            expect(await backupRestore.transfer([makeNode("MEM1", { contextValue: "member", parent: nodes()[0] })], targetProfile)).toBe(false);
            expect(await backupRestore.transfer(nodes(), { name: "zosmf1", type: "zosmf" } as any)).toBe(false);
            expect(Gui.errorMessage).toHaveBeenCalledTimes(2);
            expect(Gui.warningMessage).not.toHaveBeenCalled();
        });

        it("should not delete the sources if the archive transfer fails", async () => {
            const error = new Error("download failed");
            source.uss.readFile.mockRejectedValue(error);

            expect(await backupRestore.transfer(nodes(), targetProfile)).toBe(false);

            expect(handleError).toHaveBeenCalledWith(error, "all", "Transfer");
            expect(target.backup.restore).not.toHaveBeenCalled();
            expect(source.ds.deleteDataset).not.toHaveBeenCalled();
            expect(source.uss.deleteFile).toHaveBeenCalledTimes(1);
            expect(target.uss.deleteFile).toHaveBeenCalledTimes(1);
        });

        it("should report the sources that the move could not delete", async () => {
            const error = new Error("in use");
            source.ds.deleteVsam.mockRejectedValue(error);

            expect(await backupRestore.transfer(nodes(), targetProfile)).toBe(true);

            expect(handleError).toHaveBeenCalledWith(error, "all", "Transfer");
            expect(source.uss.deleteFile).toHaveBeenCalledWith({ fspath: "/u/me/dir", recursive: true });
            expect(Gui.showMessage).toHaveBeenCalledWith("Copied 3 resource(s) to profile lpar2. 1 resource(s) were not deleted from profile lpar1.");
        });
    });
});
