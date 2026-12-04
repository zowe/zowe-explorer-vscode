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
 * Error thrown by Zowe Explorer surfaces (API clients, profile reads, filesystem providers)
 * that are unavailable while the workspace trust decision is pending or declined. The session
 * is gated, not torn down: the same operation succeeds once trust is granted, so callers that
 * retry on a schedule (pollers, watchers) should treat this error as transient.
 */
export class TrustPendingError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = TrustPendingError.errorName;
    }

    public static readonly errorName = "TrustPendingError";

    /** Recognizes a trust-gate error across package boundaries (by name, not identity:
     * the error may originate from a different copy or version of this module). */
    public static is(err: unknown): boolean {
        return err instanceof Error && err.name === TrustPendingError.errorName;
    }
}
