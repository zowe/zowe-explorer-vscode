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
 * Zowe Explorer's internal record of whether the workspace trust decision allows full
 * functionality. Kept dependency-free and internal to Zowe Explorer on purpose: extenders
 * bundle their own copy of zowe-explorer-api, so a flag on the API package would never be
 * shared with them. Fails closed: the flag is false until the workspace is explicitly trusted.
 */
export class WorkspaceTrustFlag {
    private static trusted = false;

    public static get isTrusted(): boolean {
        return WorkspaceTrustFlag.trusted;
    }

    /** Only WorkspaceTrust (and unit tests) should change the flag. */
    public static set(trusted: boolean): void {
        WorkspaceTrustFlag.trusted = trusted;
    }
}
