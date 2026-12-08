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

import { describe, expect, it, vi } from "vitest";
import type { IApiExplorerExtender } from "@zowe/zowe-explorer-api";

const warningMessage = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const noopLogger = vi.hoisted(() => ({ trace: vi.fn(), debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock("vscode", () => ({
    commands: {
        registerCommand: vi.fn((_name: string, cb: (...args: unknown[]) => unknown) => ({ dispose: vi.fn(), cb })),
    },
    l10n: { t: (msg: string) => msg },
    workspace: { workspaceFolders: [{ uri: { scheme: "file", fsPath: "/projects/my-app" } }] },
}));
vi.mock("@zowe/zowe-explorer-api", () => ({
    Gui: { warningMessage },
    ZoweExplorerApiType: { All: "all" },
    imperative: { Logger: { getAppLogger: () => noopLogger } },
}));
vi.mock("@zowe/imperative", () => ({ ImperativeError: class extends Error {} }));
vi.mock("../src/VscePromptApi", () => ({ VscePromptApi: vi.fn() }));
vi.mock("../src/SshClientCache", () => ({ SshClientCache: { inst: {}, WRITE_ACCESS_TO_SERVER_PATH_ERR: "" } }));
vi.mock("../src/SshErrorHandler", () => ({ SshErrorHandler: { getInstance: vi.fn() } }));
vi.mock("../src/ServerDeployment", () => ({ deployWithProgress: vi.fn() }));
vi.mock("../src/ConfigUtils", () => ({ ConfigUtils: { getServerPath: vi.fn(), showSessionInTree: vi.fn() } }));
vi.mock("@zowe/zowex-for-zowe-sdk", () => ({ SessionContext: vi.fn(), ZSshClient: {}, ZSshUtils: {} }));

import { Utilities } from "../src/Utilities";
import { VscePromptApi } from "../src/VscePromptApi";
import { SshClientCache } from "../src/SshClientCache";
import { ConfigUtils } from "../src/ConfigUtils";
import { deployWithProgress } from "../src/ServerDeployment";
import { SessionContext, ZSshUtils } from "@zowe/zowex-for-zowe-sdk";

type RegisteredCommand = { cb: (...args: unknown[]) => Promise<unknown> };

describe("zowex command trust check", () => {
    it.each([0, 1, 2])("command #%d is blocked right away while Zowe Explorer is disabled by folder trust", async (index) => {
        // SSH operations connect directly, without Zowe Explorer's API clients (which are
        // blocked while disabled). Menu `enablement` doesn't stop a command run from code.
        // So each command must check trust itself.
        warningMessage.mockClear();
        const getProfilesCache = vi.fn();
        const zoweExplorerApi = { isWorkspaceTrusted: () => false, getProfilesCache } as unknown as IApiExplorerExtender;
        const disposables = Utilities.registerCommands({} as any, zoweExplorerApi) as unknown as RegisteredCommand[];

        await disposables[index].cb("someProfile");

        expect(getProfilesCache).not.toHaveBeenCalled();
        expect(warningMessage).toHaveBeenCalledWith(expect.stringContaining("Review Folder Trust"));
        expect(noopLogger.warn).toHaveBeenCalledWith("zowex command blocked pending the folder trust decision in workspace /projects/my-app");
    });

    it("runs only when the extender API reports the workspace trusted, and is blocked if the API can't tell", async () => {
        warningMessage.mockClear();
        // getProfileInfo() rejecting shows the command got past the trust check
        const getProfilesCache = vi.fn().mockReturnValue({ getProfileInfo: vi.fn().mockRejectedValue(new Error("past the gate")) });
        const trustedApi = { isWorkspaceTrusted: () => true, getProfilesCache } as unknown as IApiExplorerExtender;
        let disposables = Utilities.registerCommands({} as any, trustedApi) as unknown as RegisteredCommand[];
        await expect(disposables[0].cb("someProfile")).rejects.toThrow("past the gate");
        expect(getProfilesCache).toHaveBeenCalled();
        expect(warningMessage).not.toHaveBeenCalled();

        // An API without isWorkspaceTrusted blocks the command. This can't happen in practice
        // (this package ships with Zowe Explorer), but a missing check must never allow it.
        getProfilesCache.mockClear();
        disposables = Utilities.registerCommands(
            {} as any,
            { getProfilesCache } as unknown as IApiExplorerExtender
        ) as unknown as RegisteredCommand[];
        await disposables[0].cb("someProfile");
        expect(getProfilesCache).not.toHaveBeenCalled();
        expect(warningMessage).toHaveBeenCalledWith(expect.stringContaining("Review Folder Trust"));
    });
});

describe("zowex commands recheck trust before each remote action", () => {
    const sshProfile = { name: "lpar", profile: { host: "lpar.example.com" } };
    let trusted = true;
    const api = (): IApiExplorerExtender =>
        ({
            isWorkspaceTrusted: () => trusted,
            getProfilesCache: () => ({ getProfileInfo: vi.fn().mockResolvedValue({}) }),
        }) as unknown as IApiExplorerExtender;

    beforeEach(() => {
        trusted = true;
        vi.mocked(SessionContext).mockImplementation(function (this: any) {
            this[Symbol.dispose] = vi.fn();
        } as any);
        (ZSshUtils as any).buildSession = vi.fn().mockReturnValue({});
        (ZSshUtils as any).lacksWriteAccess = vi.fn().mockResolvedValue(false);
        (ZSshUtils as any).uninstallServer = vi.fn().mockResolvedValue(undefined);
        (SshClientCache.inst as any).detectServerOnPath = vi.fn().mockResolvedValue(undefined);
        (SshClientCache.inst as any).end = vi.fn();
        vi.mocked(deployWithProgress).mockReset().mockResolvedValue(true);
        vi.mocked(ConfigUtils.getServerPath)
            .mockReset()
            .mockReturnValue("/opt/zowex" as any);
        vi.mocked(ConfigUtils.showSessionInTree)
            .mockReset()
            .mockResolvedValue(undefined as any);
    });

    const prompts = (overrides: Record<string, unknown> = {}): void => {
        vi.mocked(VscePromptApi).mockImplementation(function (this: any) {
            this.promptForProfile = vi.fn().mockResolvedValue(sshProfile);
            this.promptForDeployDirectory = vi.fn().mockResolvedValue("/opt/zowex");
            Object.assign(this, overrides);
        } as any);
    };

    it("Connect doesn't contact the host if trust is lost while the profile prompt is open", async () => {
        prompts({
            promptForProfile: vi.fn().mockImplementation(() => {
                trusted = false;
                return Promise.resolve(sshProfile);
            }),
        });
        vi.mocked(ConfigUtils.getServerPath).mockReturnValue(undefined as any);
        const [connect] = Utilities.registerCommands({} as any, api()) as unknown as RegisteredCommand[];

        await connect.cb("lpar");

        expect((SshClientCache.inst as any).detectServerOnPath).not.toHaveBeenCalled();
        expect(deployWithProgress).not.toHaveBeenCalled();
    });

    it("Connect doesn't deploy if trust is lost during the remote permission check", async () => {
        prompts();
        (ZSshUtils as any).lacksWriteAccess = vi.fn().mockImplementation(() => {
            trusted = false;
            return Promise.resolve(false);
        });
        const [connect] = Utilities.registerCommands({} as any, api()) as unknown as RegisteredCommand[];

        await connect.cb("lpar");

        expect((ZSshUtils as any).lacksWriteAccess).toHaveBeenCalled();
        expect(deployWithProgress).not.toHaveBeenCalled();
    });

    it("Uninstall doesn't contact the host if trust is lost while the tree updates", async () => {
        prompts();
        vi.mocked(ConfigUtils.showSessionInTree).mockImplementation(() => {
            trusted = false;
            return Promise.resolve(undefined as any);
        });
        const commands = Utilities.registerCommands({} as any, api()) as unknown as RegisteredCommand[];

        await commands[2].cb("lpar");

        expect((ZSshUtils as any).uninstallServer).not.toHaveBeenCalled();
    });
});
