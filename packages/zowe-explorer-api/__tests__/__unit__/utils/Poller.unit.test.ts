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

import { Poller } from "../../../src/utils/Poller";
import { TrustPendingError } from "../../../src/utils/TrustPendingError";

describe("Poller", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        for (const reqId of Object.keys(Poller.pollRequests)) {
            Poller.removeRequest(reqId);
        }
        vi.useRealTimers();
    });

    it("keeps polling while Zowe Explorer is disabled and succeeds once it is trusted again", async () => {
        // Being disabled is temporary: the same request works once trust is granted. So a
        // TrustPendingError must skip this poll instead of removing the request.
        const request = vi
            .fn()
            .mockRejectedValueOnce(new TrustPendingError("gated"))
            .mockRejectedValueOnce(new TrustPendingError("gated"))
            .mockResolvedValue("spool data");
        const resolve = vi.fn();
        const reject = vi.fn();

        Poller.addRequest("gated-job", { msInterval: 1000, request, resolve, reject });
        await vi.advanceTimersByTimeAsync(0); // first poll (blocked)
        await vi.advanceTimersByTimeAsync(1000); // second poll (blocked)
        expect(reject).not.toHaveBeenCalled();
        expect(resolve).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1000); // trusted again: polling resumed by itself
        expect(request).toHaveBeenCalledTimes(3);
        expect(resolve).toHaveBeenCalledWith("gated-job", "spool data");
        expect(reject).not.toHaveBeenCalled();
    });

    it("still rejects and stops on other errors", async () => {
        const request = vi.fn().mockRejectedValue(new Error("connection refused"));
        const reject = vi.fn();

        Poller.addRequest("broken-job", { msInterval: 1000, request, resolve: vi.fn(), reject });
        await vi.advanceTimersByTimeAsync(0);
        expect(reject).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(5000);
        expect(request).toHaveBeenCalledTimes(1);
    });
});
