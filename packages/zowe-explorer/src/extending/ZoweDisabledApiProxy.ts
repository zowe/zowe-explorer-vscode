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

import { blockedApiMemberError } from "../configuration/WorkspaceTrust";

/**
 * Returned by the API register instead of a real API while Zowe Explorer isn't trusted.
 *
 * Every member is a function that throws a clear error, instead of a confusing "undefined is
 * not a function". It has no `then` member, so awaiting it doesn't treat it as a promise.
 */
export const ZoweDisabledApiProxy: unknown = new Proxy({} as Record<string | symbol, unknown>, {
    get(_target, name): unknown {
        if (name === "then" || typeof name === "symbol") {
            return undefined;
        }
        return (..._args: unknown[]): never => {
            throw blockedApiMemberError(String(name));
        };
    },
});
