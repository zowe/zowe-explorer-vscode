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
 * Whether Zowe Explorer is trusted to run. False until the user grants trust, and again after
 * trust is revoked or the project folder changes.
 *
 * It lives in Zowe Explorer rather than zowe-explorer-api because each extender bundles its
 * own copy of the API package, so a flag there wouldn't be shared. It has no imports so the
 * test setup can load it without loading anything else.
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
