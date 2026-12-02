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

import * as vscode from "vscode";

/**
 * Stand-in returned by the API register while the workspace is not trusted.
 *
 * Any property access yields a function that throws a descriptive error, so that extender
 * calls fail loudly and diagnosably ("API unavailable: workspace not trusted") instead of
 * with "undefined is not a function". Awaiting the proxy itself is safe: it does not
 * present a `then` property, so it is not treated as a thenable.
 */
export const ZoweDisabledApiProxy: unknown = new Proxy({} as Record<string | symbol, unknown>, {
    get(_target, name): unknown {
        if (name === "then" || typeof name === "symbol") {
            return undefined;
        }
        return (..._args: unknown[]): never => {
            throw new Error(
                vscode.l10n.t({
                    message:
                        "Zowe Explorer API member '{0}' is unavailable because the workspace has not been trusted. " +
                        "Grant trust using the 'Zowe Explorer: Review Workspace Trust' command.",
                    args: [String(name)],
                    comment: ["API member name"],
                })
            );
        };
    },
});
