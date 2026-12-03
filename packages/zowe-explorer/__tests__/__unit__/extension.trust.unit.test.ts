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

import type * as vscode from "vscode";

const trustMocks = vi.hoisted(() => {
    let active = false;
    return {
        applyTrustDecision: vi.fn().mockResolvedValue(undefined),
        getUntrustedDirs: vi.fn().mockReturnValue([]),
        getUntrustedTrustSubjects: vi.fn().mockReturnValue([]),
        getTrustDecisionSet: vi.fn().mockResolvedValue({ workspace: [], ancestors: [], all: [] }),
        setAncestorConfigDiscovery: vi.fn(),
        initializeWorkspaceTrust: vi.fn(),
        runExclusive: vi.fn((fn: () => Promise<unknown>) => fn()),
        hasNewUntrustedSubjects: vi.fn().mockReturnValue(true),
        getWorkspaceTrustState: vi.fn().mockReturnValue("trusted"),
        isSessionActive: vi.fn(() => active),
        setSessionActive: vi.fn((value: boolean) => {
            active = value;
        }),
        markReloadRequired: vi.fn(),
        registerRestrictedViews: vi.fn(),
        setWorkspaceTrustState: vi.fn().mockResolvedValue(undefined),
        showTrustNotification: vi.fn().mockResolvedValue(undefined),
    };
});
vi.mock("../../src/configuration/WorkspaceTrust", async (importOriginal) => ({
    ...(await importOriginal<any>()),
    ...trustMocks,
}));

import { onWorkspaceFoldersChanged } from "../../src/extension";
import { Profiles } from "../../src/configuration/Profiles";
import { ZoweSaveQueue } from "../../src/tools/ZoweSaveQueue";

describe("extension workspace folder trust listener", () => {
    beforeEach(() => {
        // vi.restoreAllMocks() in afterEach resets plain vi.fn implementations too;
        // re-prime the module-mock defaults so late continuations never see undefined.
        trustMocks.applyTrustDecision.mockResolvedValue(undefined);
        trustMocks.getUntrustedDirs.mockReturnValue([]);
        trustMocks.getUntrustedTrustSubjects.mockReturnValue([]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: [], ancestors: [], all: [] });
        trustMocks.runExclusive.mockImplementation((fn: () => Promise<unknown>) => fn());
        trustMocks.hasNewUntrustedSubjects.mockReturnValue(true);
        trustMocks.getWorkspaceTrustState.mockReturnValue("trusted");
        trustMocks.setWorkspaceTrustState.mockResolvedValue(undefined);
        trustMocks.showTrustNotification.mockResolvedValue(undefined);
    });

    afterEach(async () => {
        // Let any not-awaited listener continuations settle before mocks are restored
        await new Promise((resolve) => setImmediate(resolve));
        trustMocks.setSessionActive(false);
        vi.clearAllMocks();
        vi.restoreAllMocks();
    });

    it("tears a running session down immediately when an untrusted folder is added, flushing saves first", async () => {
        const order: string[] = [];
        const subscription = { dispose: vi.fn(() => order.push("dispose")) };
        const context = { subscriptions: [subscription] } as unknown as vscode.ExtensionContext;
        vi.spyOn(ZoweSaveQueue, "all").mockImplementation(async () => {
            order.push("flush");
        });
        const downgrade = vi.fn().mockResolvedValue(undefined);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({ downgradeToRestricted: downgrade } as any);
        trustMocks.getUntrustedTrustSubjects.mockReturnValue(["/untrusted"]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: ["/untrusted"], ancestors: [], all: ["/untrusted"] });
        trustMocks.setSessionActive(true);

        await onWorkspaceFoldersChanged(context);

        expect(trustMocks.setWorkspaceTrustState).toHaveBeenCalledWith("pending");
        expect(order).toEqual(["flush", "dispose"]);
        expect(context.subscriptions).toHaveLength(0);
        expect(downgrade).toHaveBeenCalled();
        expect(trustMocks.isSessionActive()).toBe(false);
        expect(trustMocks.registerRestrictedViews).toHaveBeenCalledWith(context);
        expect(trustMocks.markReloadRequired).toHaveBeenCalled();
        expect(trustMocks.showTrustNotification).toHaveBeenCalledWith({ workspace: ["/untrusted"], ancestors: [], all: ["/untrusted"] });
    });

    it("re-enables a restricted session once the last untrusted folder is removed", async () => {
        trustMocks.getUntrustedTrustSubjects.mockReturnValue([]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: [], ancestors: [], all: [] });
        trustMocks.getWorkspaceTrustState.mockReturnValue("pending");

        await onWorkspaceFoldersChanged({ subscriptions: [] } as unknown as vscode.ExtensionContext);

        expect(trustMocks.applyTrustDecision).toHaveBeenCalledWith(true, []);
        expect(trustMocks.showTrustNotification).not.toHaveBeenCalled();
    });

    it("does nothing when all folders are trusted and the session is already trusted", async () => {
        trustMocks.getUntrustedTrustSubjects.mockReturnValue([]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: [], ancestors: [], all: [] });
        trustMocks.getWorkspaceTrustState.mockReturnValue("trusted");

        await onWorkspaceFoldersChanged({ subscriptions: [] } as unknown as vscode.ExtensionContext);

        expect(trustMocks.applyTrustDecision).not.toHaveBeenCalled();
        expect(trustMocks.setWorkspaceTrustState).not.toHaveBeenCalled();
    });
});
