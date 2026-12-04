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
        runDetached: vi.fn((fn: () => Promise<unknown>) => void fn()),
        hasNewUntrustedSubjects: vi.fn().mockReturnValue(true),
        getWorkspaceTrustState: vi.fn().mockReturnValue("trusted"),
        isSessionActive: vi.fn(() => active),
        setSessionState: vi.fn((state: string) => {
            active = state !== "inactive";
        }),
        setWorkspaceTrustState: vi.fn().mockResolvedValue(undefined),
        showTrustNotification: vi.fn().mockResolvedValue(undefined),
        getEffectiveProjectDir: vi.fn().mockReturnValue(undefined),
        getApprovedProjectDir: vi.fn().mockReturnValue(undefined),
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
        trustMocks.getEffectiveProjectDir.mockReturnValue(undefined);
        trustMocks.getApprovedProjectDir.mockReturnValue(undefined);
    });

    afterEach(async () => {
        // Let any not-awaited listener continuations settle before mocks are restored
        await new Promise((resolve) => setImmediate(resolve));
        trustMocks.setSessionState("inactive");
        vi.clearAllMocks();
        vi.restoreAllMocks();
    });

    it("gates a running session without tearing it down when the project directory becomes untrusted", async () => {
        const subscription = { dispose: vi.fn() };
        const context = { subscriptions: [subscription] } as unknown as vscode.ExtensionContext;
        const flush = vi.spyOn(ZoweSaveQueue, "all").mockResolvedValue(undefined);
        const downgrade = vi.fn().mockResolvedValue(undefined);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({ downgradeToRestricted: downgrade } as any);
        trustMocks.getUntrustedTrustSubjects.mockReturnValue(["/untrusted"]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: ["/untrusted"], ancestors: [], all: ["/untrusted"] });
        trustMocks.setSessionState("active");

        await onWorkspaceFoldersChanged(context);

        expect(trustMocks.setWorkspaceTrustState).toHaveBeenCalledWith("pending");
        // gated, not torn down: nothing is flushed, disposed, or downgraded, and the
        // session stays active so it can resume in place once trust is granted
        expect(flush).not.toHaveBeenCalled();
        expect(subscription.dispose).not.toHaveBeenCalled();
        expect(context.subscriptions).toHaveLength(1);
        expect(downgrade).not.toHaveBeenCalled();
        expect(trustMocks.isSessionActive()).toBe(true);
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
        trustMocks.setSessionState("active");
        trustMocks.getEffectiveProjectDir.mockReturnValue("/same/root");
        trustMocks.getApprovedProjectDir.mockReturnValue("/same/root");

        await onWorkspaceFoldersChanged({ subscriptions: [] } as unknown as vscode.ExtensionContext);

        expect(trustMocks.applyTrustDecision).not.toHaveBeenCalled();
        expect(trustMocks.setWorkspaceTrustState).not.toHaveBeenCalled();
    });

    it("re-runs the trust transition when the effective root changed within a trusted session", async () => {
        trustMocks.getUntrustedTrustSubjects.mockReturnValue([]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: [], ancestors: [], all: [] });
        trustMocks.getWorkspaceTrustState.mockReturnValue("trusted");
        trustMocks.setSessionState("active");
        // the new effective root already has directory trust, but the profiles cache and
        // project watcher still point at the previously approved root
        trustMocks.getEffectiveProjectDir.mockReturnValue("/new/root");
        trustMocks.getApprovedProjectDir.mockReturnValue("/old/root");

        await onWorkspaceFoldersChanged({ subscriptions: [] } as unknown as vscode.ExtensionContext);

        // the gate closes for the duration of the switch: commands and API clients must not
        // run against a half-retargeted cache
        expect(trustMocks.setWorkspaceTrustState).toHaveBeenCalledWith("pending");
        // applyTrustDecision(true, []) re-runs the resume transition, which rebinds the
        // cache, re-reads config and moves the watcher before reopening the gate
        expect(trustMocks.applyTrustDecision).toHaveBeenCalledWith(true, []);
        expect(trustMocks.setWorkspaceTrustState.mock.invocationCallOrder[0]).toBeLessThan(trustMocks.applyTrustDecision.mock.invocationCallOrder[0]);
        expect(trustMocks.showTrustNotification).not.toHaveBeenCalled();
    });
});
