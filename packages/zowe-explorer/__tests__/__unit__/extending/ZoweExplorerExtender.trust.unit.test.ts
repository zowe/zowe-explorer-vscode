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

const trustMocks = vi.hoisted(() => ({
    reviewWorkspaceTrust: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../../src/configuration/WorkspaceTrust", async (importOriginal) => ({
    ...(await importOriginal<any>()),
    ...trustMocks,
}));

import { ZoweExplorerExtender } from "../../../src/extending/ZoweExplorerExtender";
import { WorkspaceTrustFlag } from "../../../src/configuration/WorkspaceTrustFlag";

describe("ZoweExplorerExtender.reviewWorkspaceTrust (extender API)", () => {
    const extender = ZoweExplorerExtender.createInstance();

    afterEach(() => {
        WorkspaceTrustFlag.set(true);
        trustMocks.reviewWorkspaceTrust.mockReset().mockResolvedValue(undefined);
    });

    it("opens the folder trust dialog and resolves to true when the user trusts", async () => {
        WorkspaceTrustFlag.set(false);
        trustMocks.reviewWorkspaceTrust.mockImplementation(() => {
            WorkspaceTrustFlag.set(true);
            return Promise.resolve();
        });

        await expect(extender.reviewWorkspaceTrust()).resolves.toBe(true);
        expect(trustMocks.reviewWorkspaceTrust).toHaveBeenCalledTimes(1);
    });

    it("resolves to false when the user doesn't trust", async () => {
        WorkspaceTrustFlag.set(false);

        await expect(extender.reviewWorkspaceTrust()).resolves.toBe(false);
        expect(trustMocks.reviewWorkspaceTrust).toHaveBeenCalledTimes(1);
    });

    it("resolves to true without a dialog when Zowe Explorer is already trusted", async () => {
        WorkspaceTrustFlag.set(true);

        await expect(extender.reviewWorkspaceTrust()).resolves.toBe(true);
        // Never the keep-or-revoke dialog the command shows when everything is trusted
        expect(trustMocks.reviewWorkspaceTrust).not.toHaveBeenCalled();
    });
});
