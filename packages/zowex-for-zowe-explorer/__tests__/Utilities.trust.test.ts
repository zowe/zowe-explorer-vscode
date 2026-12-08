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

type RegisteredCommand = { cb: (...args: unknown[]) => Promise<unknown> };

describe("zowex command trust gate", () => {
    it.each([0, 1, 2])("command #%d is blocked at entry while the workspace trust gate is closed", async (index) => {
        // SSH operations connect directly (they bypass Zowe Explorer's gated API clients),
        // and menu `enablement` does not stop programmatic invocations: the gate must be
        // enforced inside the command callback itself.
        warningMessage.mockClear();
        const getProfilesCache = vi.fn();
        const zoweExplorerApi = { isWorkspaceTrusted: () => false, getProfilesCache } as unknown as IApiExplorerExtender;
        const disposables = Utilities.registerCommands({} as any, zoweExplorerApi) as unknown as RegisteredCommand[];

        await disposables[index].cb("someProfile");

        expect(getProfilesCache).not.toHaveBeenCalled();
        expect(warningMessage).toHaveBeenCalledWith(expect.stringContaining("Review Folder Trust"));
        expect(noopLogger.warn).toHaveBeenCalledWith("zowex command blocked pending the folder trust decision in workspace /projects/my-app");
    });

    it("proceeds only when the extender API reports the workspace trusted; no trust API fails closed", async () => {
        warningMessage.mockClear();
        // getProfileInfo() rejecting proves the callback got PAST the gate
        const getProfilesCache = vi.fn().mockReturnValue({ getProfileInfo: vi.fn().mockRejectedValue(new Error("past the gate")) });
        const trustedApi = { isWorkspaceTrusted: () => true, getProfilesCache } as unknown as IApiExplorerExtender;
        let disposables = Utilities.registerCommands({} as any, trustedApi) as unknown as RegisteredCommand[];
        await expect(disposables[0].cb("someProfile")).rejects.toThrow("past the gate");
        expect(getProfilesCache).toHaveBeenCalled();
        expect(warningMessage).not.toHaveBeenCalled();

        // FAIL CLOSED: an API without isWorkspaceTrusted blocks (unreachable in practice -
        // this package ships inside the same Zowe Explorer build - but never fail open)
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
