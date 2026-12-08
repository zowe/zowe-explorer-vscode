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

import type { Event } from "vscode";
import * as imperative from "@zowe/imperative";
import { ProfilesCache } from "../profiles/ProfilesCache";
import { ErrorCorrelator } from "../utils/ErrorCorrelator";
import { ILocalStorageAccess } from "./ILocalStorageAccess";

/**
 * This interface can be used by other VS Code Extensions to access an alternative
 * profile types that can be employed in conjunction with the primary profile to provide
 * alternative support.
 *
 */
export interface IApiExplorerExtender {
    /**
     * Allows extenders access to the profiles loaded into Zowe Explorer.
     * This includes profiles of other extenders. Called reloadProfiles()
     * in case other extensions might have registered themselves before accessing.
     * See the ProfilesCache class for the available accessors. When making changes
     * to the profile in this cache remember that it shared with Zowe Explorer and
     * all other Zowe Explorer extensions
     * @version 1.18 or newer of Zowe Explorer
     * @returns {ProfilesCache}
     */
    getProfilesCache(): ProfilesCache;

    /**
     * After an extenders registered all its API extensions it
     * might want to request that profiles should get reloaded
     * to make them automatically appears in the Explorer drop-
     * down dialogs.
     */
    reloadProfiles(profileType?: string): void | Promise<void>;

    /**
     * After an extenders registered all its API extensions it
     * might want to check for an existing profile folder with meta-file
     * or to create them automatically if it is non-existant.
     */
    initForZowe(type: string, profileTypeConfigurations: imperative.ICommandProfileTypeConfiguration[]): void | Promise<void>;

    /**
     * Allows extenders to contribute error correlations, providing user-friendly
     * summaries of API or network errors. Also gives extenders the opportunity to
     * provide tips or additional resources for errors.
     */
    getErrorCorrelator?(): ErrorCorrelator;

    /**
     * Allows extenders to access Zowe Explorer's local storage values. Retrieve a list of
     * readable and writable keys by calling the `getReadableKeys, getWritableKeys` functions
     * on the returned instance.
     */
    getLocalStorage?(): ILocalStorageAccess;

    /**
     * Log in to the authentication service for the given profile (SSO/token-based login
     * through the API ML or the profile type's registered auth API). Behaves like the
     * "Log in to Authentication Service" tree action: prompts for credentials or certificate,
     * stores the token in the base or service profile as appropriate, fires the
     * profile-updated event, and unlocks the profile on success.
     * @version 3.7.0 or newer of Zowe Explorer
     * @param profile Name of the profile or the loaded profile to log in
     * @returns {Promise<boolean>} true if login succeeded, false otherwise
     * @throws {Error} if no profile exists with the given name
     */
    ssoLogin?(profile: string | imperative.IProfileLoaded): Promise<boolean>;

    /**
     * Log out from the authentication service for the given service or base profile.
     * Service profiles use their registered auth API; base profiles use API ML directly.
     * Revokes the token and removes it from the base or service profile.
     * When called through this interface (no tree node), active filters in Zowe
     * Explorer's trees are not cleared.
     * @version 3.7.0 or newer of Zowe Explorer
     * @param profile Name of the profile or the loaded profile to log out
     * @returns {Promise<boolean>} true if logout succeeded, false otherwise
     * @throws {Error} if no profile exists with the given name
     */
    ssoLogout?(profile: string | imperative.IProfileLoaded): Promise<boolean>;

    /**
     * Whether Zowe Explorer has finished starting and is allowed to run its commands and
     * providers. False while it's waiting for trust at startup, and while it's disabled after
     * trust is revoked. Use onDidChangeWorkspaceTrust to react when trust is granted or revoked.
     * @version 3.7.0 or newer of Zowe Explorer
     */
    isReady?(): boolean;

    /**
     * Whether Zowe Explorer trusts its workspace configuration sources. Zowe Explorer tracks this
     * separately from VS Code's `workspace.isTrusted`. A decision the user hasn't made yet counts
     * as untrusted. While untrusted, profile reads (such as `getProfiles` and `loadNamedProfile`)
     * throw `TrustPendingError`, and mainframe API lookups return a disabled client whose methods
     * throw on use. Clients obtained while trusted also stop working when trust is revoked. To get
     * a working client after trust is granted, repeat the lookup.
     * @version 3.7.0 or newer of Zowe Explorer
     */
    isWorkspaceTrusted?(): boolean;

    /**
     * Fires when Zowe Explorer becomes trusted (`true`) or untrusted (`false`). Use it to wait
     * for trust before starting, or to pause requests while untrusted, instead of catching
     * `TrustPendingError` on every call. Going from "not decided yet" to "declined" doesn't fire,
     * since both are untrusted.
     * @version 3.7.0 or newer of Zowe Explorer
     */
    onDidChangeWorkspaceTrust?: Event<boolean>;

    /**
     * Opens Zowe Explorer's folder trust dialog, the same one as the
     * "Zowe Explorer: Review Folder Trust" command, so an extension can offer its own way to
     * review trust when Zowe Explorer is disabled. Resolves once the user has
     * answered, to whether Zowe Explorer is trusted afterwards. If it's already trusted, no
     * dialog is shown and it resolves to `true`; unlike the command, it never offers to revoke
     * trust. If the project folder changed since the window opened, it offers Reload Window
     * instead and resolves to `false`.

     * @version 3.7.0 or newer of Zowe Explorer
     */
    reviewWorkspaceTrust?(): Promise<boolean>;
}
