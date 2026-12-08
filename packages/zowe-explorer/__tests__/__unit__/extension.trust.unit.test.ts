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
        trustChecksDisabledBy: vi.fn(),
        initializeWorkspaceTrust: vi.fn(),
        enterRestrictedMode: vi.fn(),
        runExclusive: vi.fn((fn: () => Promise<unknown>) => fn()),
        runDetached: vi.fn((fn: () => Promise<unknown>) => void fn()),
        hasNewUntrustedSubjects: vi.fn().mockReturnValue(true),
        getWorkspaceTrustState: vi.fn().mockReturnValue("trusted"),
        hasSessionStarted: vi.fn(() => active),
        setSessionState: vi.fn((state: string) => {
            active = state !== "inactive";
        }),
        setWorkspaceTrustState: vi.fn().mockResolvedValue(undefined),
        showTrustNotification: vi.fn().mockResolvedValue(undefined),
        getEffectiveProjectDir: vi.fn().mockReturnValue(undefined),
        gateIfProjectChanged: vi.fn().mockReturnValue(false),
    };
});
vi.mock("../../src/configuration/WorkspaceTrust", async (importOriginal) => ({
    ...(await importOriginal<any>()),
    ...trustMocks,
}));

import { activate, onWorkspaceFoldersChanged } from "../../src/extension";
import { Profiles } from "../../src/configuration/Profiles";
import { SharedInit } from "../../src/trees/shared/SharedInit";
import { ZoweLocalStorage } from "../../src/tools/ZoweLocalStorage";
import { ZoweSaveQueue } from "../../src/tools/ZoweSaveQueue";

describe("extension workspace folder trust listener", () => {
    beforeEach(() => {
        // vi.restoreAllMocks() in afterEach also resets plain vi.fn implementations, so set the
        // module-mock defaults again. Otherwise work still finishing from a previous test sees undefined.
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
        trustMocks.gateIfProjectChanged.mockReturnValue(false);
    });

    afterEach(async () => {
        // Let any listener work that wasn't awaited finish before mocks are restored
        await new Promise((resolve) => setImmediate(resolve));
        trustMocks.setSessionState("inactive");
        vi.clearAllMocks();
        vi.restoreAllMocks();
    });

    it("ignores workspace settings at startup when only a parent folder with team config needs trust", async () => {
        const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: [], ancestors: ["/parent"], all: ["/parent"] });
        vi.spyOn(SharedInit, "initZoweLogger").mockImplementation(() => {
            expect(trustMocks.setWorkspaceTrustState).toHaveBeenLastCalledWith("pending");
            return Promise.resolve();
        });
        vi.spyOn(Profiles, "createRestrictedInstance").mockResolvedValue(undefined);
        vi.spyOn(ZoweLocalStorage, "initializeZoweLocalStorage").mockImplementation(() => undefined);

        await activate(context);

        expect(trustMocks.setWorkspaceTrustState).not.toHaveBeenCalledWith("trusted");
        expect(trustMocks.enterRestrictedMode).toHaveBeenCalledWith(context, expect.any(Function));
    });

    it("disables a running session without shutting it down when the project folder becomes untrusted", async () => {
        const flush = vi.spyOn(ZoweSaveQueue, "all").mockResolvedValue(undefined);
        const downgrade = vi.fn().mockResolvedValue(undefined);
        vi.spyOn(Profiles, "getInstance").mockReturnValue({ downgradeToRestricted: downgrade } as any);
        trustMocks.getUntrustedTrustSubjects.mockReturnValue(["/untrusted"]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: ["/untrusted"], ancestors: [], all: ["/untrusted"] });
        trustMocks.setSessionState("active");

        await onWorkspaceFoldersChanged();

        expect(trustMocks.setWorkspaceTrustState).toHaveBeenCalledWith("pending");
        // Disabled, not shut down: the save queue isn't flushed, nothing is disposed or
        // downgraded, and the session stays active so it can resume in place once trust is granted
        expect(flush).not.toHaveBeenCalled();
        expect(downgrade).not.toHaveBeenCalled();
        expect(trustMocks.hasSessionStarted()).toBe(true);
        expect(trustMocks.showTrustNotification).toHaveBeenCalledWith();
    });

    it("re-enables a restricted session once the last untrusted folder is removed", async () => {
        trustMocks.getUntrustedTrustSubjects.mockReturnValue([]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: [], ancestors: [], all: [] });
        trustMocks.getWorkspaceTrustState.mockReturnValue("pending");

        await onWorkspaceFoldersChanged();

        expect(trustMocks.applyTrustDecision).toHaveBeenCalledWith(true, []);
        expect(trustMocks.showTrustNotification).not.toHaveBeenCalled();
    });

    it("does nothing when all folders are trusted and the session is already trusted", async () => {
        trustMocks.getUntrustedTrustSubjects.mockReturnValue([]);
        trustMocks.getTrustDecisionSet.mockResolvedValue({ workspace: [], ancestors: [], all: [] });
        trustMocks.getWorkspaceTrustState.mockReturnValue("trusted");
        trustMocks.setSessionState("active");
        trustMocks.getEffectiveProjectDir.mockReturnValue("/same/root");
        trustMocks.gateIfProjectChanged.mockReturnValue(false);

        await onWorkspaceFoldersChanged();

        expect(trustMocks.applyTrustDecision).not.toHaveBeenCalled();
        expect(trustMocks.setWorkspaceTrustState).not.toHaveBeenCalled();
    });

    it("keeps Zowe Explorer disabled when the project folder changes, without asking about the new folder", async () => {
        trustMocks.gateIfProjectChanged.mockReturnValue(true);
        await onWorkspaceFoldersChanged();
        expect(trustMocks.applyTrustDecision).not.toHaveBeenCalled();
        expect(trustMocks.showTrustNotification).not.toHaveBeenCalled();
    });
});
