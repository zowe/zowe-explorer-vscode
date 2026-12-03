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
import { Constants } from "./configuration/Constants";
import { Profiles } from "./configuration/Profiles";
import { ZoweExplorerApiRegister } from "./extending/ZoweExplorerApiRegister";
import { ZoweExplorerExtender } from "./extending/ZoweExplorerExtender";
import { ZoweLocalStorage } from "./tools/ZoweLocalStorage";
import { ZoweLogger } from "./tools/ZoweLogger";
import { ZoweSaveQueue } from "./tools/ZoweSaveQueue";
import { DatasetInit } from "./trees/dataset/DatasetInit";
import { JobInit } from "./trees/job/JobInit";
import { SharedInit } from "./trees/shared/SharedInit";
import { SharedTreeProviders } from "./trees/shared/SharedTreeProviders";
import { USSInit } from "./trees/uss/USSInit";
import { ProfilesUtils } from "./utils/ProfilesUtils";
import { TableViewUtils } from "./utils/TableViewUtils";
import { FeatureFlags, FileManagement, Poller, Validation } from "@zowe/zowe-explorer-api";
import { AppSettings } from "@zowe/imperative";
import { join } from "path";
import {
    enterRestrictedMode,
    getUntrustedDirs,
    getWorkspaceTrustState,
    markReloadRequired,
    registerRestrictedViews,
    reviewWorkspaceTrust,
    setTrustRevokedHandler,
    setWorkspaceTrustState,
    showTrustNotification,
    REVIEW_TRUST_COMMAND,
} from "./configuration/WorkspaceTrust";

/**
 * The function that runs when the extension is loaded
 *
 * @export
 * @param {vscode.ExtensionContext} context - Context of vscode at the time that the function is called
 * @returns {Promise<ZoweExplorerApiRegister>}
 */
export async function activate(context: vscode.ExtensionContext): Promise<ZoweExplorerApiRegister> {
    if (!AppSettings.initialized) {
        AppSettings.initialize(join(FileManagement.getZoweDir(), "settings", "imperative.json"), {
            overrides: undefined,
        });
    }

    // todo don't enable logging until after trust? But then can't log trust failure message.
    await SharedInit.initZoweLogger(context);

    // Registered outside context.subscriptions on purpose: the tree banner link must keep
    // working even after a trusted session is torn down (see onDidChangeWorkspaceFolders below).
    // VS Code disposes it with the extension host on shutdown.
    vscode.commands.registerCommand(REVIEW_TRUST_COMMAND, () => reviewWorkspaceTrust());

    // When trust is revoked while a full session is running, tear the session down and
    // return the tree views to the restricted state (Trust Workspace button) instead of
    // leaving half-dead trees on screen. Re-enabling afterwards requires a window reload.
    setTrustRevokedHandler(async () => {
        await teardownSession(context);
        registerRestrictedViews(context);
        markReloadRequired();
    });

    const untrustedDirs = getUntrustedDirs();
    if (untrustedDirs.length > 0) {
        // Fail closed while the user decides: instead of a blocking modal, defer activation,
        // show a non-modal notification, and leave a persistent banner in the Zowe tree views.
        await setWorkspaceTrustState("pending");
        ZoweLocalStorage.initializeZoweLocalStorage(context.globalState, context.workspaceState);
        // User-level-only profiles cache so that extenders activating before the trust
        // decision (getProfilesCache/initForZowe/reloadProfiles consumers) keep working.
        // It is upgraded in place (same object) when trust completes activation.
        await Profiles.createRestrictedInstance(ZoweLogger.imperativeLogger);
        enterRestrictedMode(context, () => activateFully(context));
        // Still hand extenders the API register: registration methods (registerUssApi, ...)
        // and the extender API work so extenders can register during their own activation,
        // while the profile API getters return the disabled proxy until trust is granted.
        return ZoweExplorerApiRegister.getInstance();
    }
    await setWorkspaceTrustState("trusted");
    return activateFully(context);
}

/**
 * The portion of activation that only runs once the workspace trust decision allows it.
 * Runs immediately when all workspace folders are already trusted, or later from the
 * trust notification / tree banner when the user grants trust.
 */
async function activateFully(context: vscode.ExtensionContext): Promise<ZoweExplorerApiRegister> {
    // The logger starts with user-scope settings only (it initializes before the trust
    // decision); re-initialize it here so a trusted workspace's custom log path and level
    // take effect for the full session.
    await ZoweLogger.initializeZoweLogger(context);
    context.subscriptions.push(
        vscode.workspace.onDidChangeWorkspaceFolders(async (_event: vscode.WorkspaceFoldersChangeEvent) => {
            const newUntrustedDirs = getUntrustedDirs();
            if (newUntrustedDirs.length === 0) {
                return;
            }
            // Fail closed immediately (disables contributed commands, panel views and extender
            // APIs), then ask. Unlike at startup there is no modal: the session keeps running
            // in the restricted state until the user answers the toast or the tree banner.
            await setWorkspaceTrustState("pending");
            await showTrustNotification(newUntrustedDirs);
            if (getWorkspaceTrustState() !== "trusted" && Constants.ACTIVATED) {
                // Still undecided after dismissing the toast: fail closed the same way an
                // explicit decline does (the decline path runs the revocation handler from
                // applyTrustDecision, in which case ACTIVATED is already false here).
                await teardownSession(context);
                registerRestrictedViews(context);
                markReloadRequired();
            }
        })
    );
    ZoweLocalStorage.initializeZoweLocalStorage(context.globalState, context.workspaceState);

    await FeatureFlags.init();

    await ProfilesUtils.initializeZoweProfiles((msg) => ZoweExplorerExtender.showZoweConfigError(msg));
    await ProfilesUtils.handleV1MigrationStatus();
    await Profiles.createInstance(ZoweLogger.imperativeLogger);
    // Replay profile type configurations contributed by extenders that activated while the
    // workspace trust decision was still pending (before the profiles cache existed)
    ZoweExplorerExtender.applyPendingProfileConfigs();

    const providers = await SharedTreeProviders.initializeProviders({
        ds: () => DatasetInit.initDatasetProvider(context),
        uss: () => USSInit.initUSSProvider(context),
        job: () => JobInit.initJobsProvider(context),
    });
    SharedInit.registerCommonCommands(context, providers);
    // eslint-disable-next-line deprecation/deprecation
    SharedInit.registerZosConsoleView(context);
    ZoweExplorerExtender.createInstance(providers.ds, providers.uss, providers.job);

    // Initialize table view context management
    await TableViewUtils.initialize(context);

    SharedInit.watchConfigProfile(context);
    await SharedInit.watchForZoweButtonClick();

    SharedInit.onDidActivateExtensionEmitter.fire();
    // Notify extenders that subscribed while the workspace trust decision was pending
    // (e.g. onProfilesUpdate listeners) that profiles are now fully loaded. Harmless at
    // a cold start, where extenders typically subscribe after this point and refresh anyway.
    ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);

    return ZoweExplorerApiRegister.getInstance();
}
/**
 * Tears down a fully activated session after trust is revoked: disposes commands, tree and
 * filesystem providers, stops pollers and flushes the save queue. The logger stays alive so
 * the continuing restricted session (trust banner, review command) can still log.
 */
async function teardownSession(context: vscode.ExtensionContext): Promise<void> {
    if (!Constants.ACTIVATED) {
        return;
    }
    Constants.ACTIVATED = false;
    for (const subscription of context.subscriptions.splice(0)) {
        try {
            subscription.dispose();
        } catch (err) {
            ZoweLogger.debug(`Error disposing subscription during trust teardown: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    for (const reqId of Object.keys(Poller.pollRequests)) {
        Poller.removeRequest(reqId);
    }
    await ZoweSaveQueue.all();
}

/**
 * Called by VSCode on shutdown
 *
 * @export
 */
export async function deactivate(): Promise<void> {
    await ZoweSaveQueue.all();
    Constants.ACTIVATED = false;
    ZoweLogger.disposeZoweLogger();
}
