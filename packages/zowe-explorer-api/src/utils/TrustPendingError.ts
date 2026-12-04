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

/**
 * Thrown by Zowe Explorer features (API clients, profile reads, file systems) while Zowe
 * Explorer isn't trusted. The same operation works once trust is granted, so code that retries
 * on a schedule (pollers, watchers) should treat it as temporary.
 */
export class TrustPendingError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = TrustPendingError.errorName;
    }

    public static readonly errorName = "TrustPendingError";

    /** Checks by name rather than `instanceof`, since the error may come from another copy of this package. */
    public static is(err: unknown): boolean {
        return err instanceof Error && err.name === TrustPendingError.errorName;
    }
}
