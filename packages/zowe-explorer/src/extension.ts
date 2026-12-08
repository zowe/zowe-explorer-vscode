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
import { SharedActions } from "./trees/shared/SharedActions";
import { SharedInit } from "./trees/shared/SharedInit";
import { SharedTreeProviders } from "./trees/shared/SharedTreeProviders";
import { USSInit } from "./trees/uss/USSInit";
import { ProfilesUtils } from "./utils/ProfilesUtils";
import { TableViewUtils } from "./utils/TableViewUtils";
import { FeatureFlags, Poller, Validation } from "@zowe/zowe-explorer-api";
import {
    applyTrustDecision,
    enterRestrictedMode,
    getUntrustedTrustSubjects,
    hasNewUntrustedSubjects,
    initializeWorkspaceTrust,
    runExclusive,
    getWorkspaceTrustState,
    isSessionActive,
    reviewWorkspaceTrust,
    setSessionState,
    setTrustResumeHandler,
    setTrustResumedNotifier,
    setTrustRevokeHandler,
    setWorkspaceTrustState,
    showTrustNotification,
    REVIEW_TRUST_COMMAND,
    getTrustDecisionSet,
    setAncestorConfigDiscovery,
    setSessionTeardownHandler,
    invalidateTrustDecisionCache,
    runDetached,
    setApprovedProjectDir,
    getApprovedProjectDir,
    getEffectiveProjectDir,
    setTreeVisibilityRefresher,
    suppressBlockedAccessNotification,
    trustChecksDisabledBy,
} from "./configuration/WorkspaceTrust";

// The trust review command and folder listener. Kept out of context.subscriptions so they
// survive a failed activation's cleanup; disposed in deactivate().
let trustDisposables: vscode.Disposable[] = [];

/**
 * The function that runs when the extension is loaded
 *
 * @export
 * @param {vscode.ExtensionContext} context - Context of vscode at the time that the function is called
 * @returns {Promise<ZoweExplorerApiRegister>}
 */
export async function activate(context: vscode.ExtensionContext): Promise<ZoweExplorerApiRegister> {
    // Must come before the first trust check: trusted .code-workspace files are recorded there.
    initializeWorkspaceTrust(context);
    // Check trust before starting the logger, so a log folder set in workspace settings is
    // only used once the workspace is trusted.
    const untrustedDirs = getUntrustedTrustSubjects();
    await setWorkspaceTrustState(untrustedDirs.length > 0 ? "pending" : "trusted");
    await SharedInit.initZoweLogger(context);
    const trustOverride = trustChecksDisabledBy();
    if (trustOverride != null) {
        ZoweLogger.warn(`Folder trust checks are off because ${trustOverride} is set. All folders and workspace files are treated as trusted.`);
    }

    disposeTrustDisposables();
    trustDisposables.push(
        // Used by the tree banner, so it must work before activation completes.
        vscode.commands.registerCommand(REVIEW_TRUST_COMMAND, () => reviewWorkspaceTrust()),
        vscode.workspace.onDidChangeWorkspaceFolders(() => onWorkspaceFoldersChanged(context))
    );

    // Brings a gated session back once trust is granted, without a reload: approve the
    // current project folder, then point profiles and the config watcher at it.
    setTrustResumeHandler(async () => {
        const projectDir = getEffectiveProjectDir();
        setApprovedProjectDir(projectDir);
        await Profiles.getInstance()?.retargetProjectDir(projectDir);
        // ProfilesUtils keeps its own copy of the configuration; re-read it too.
        await ProfilesUtils.readConfigFromDisk();
        // The current watcher may point at a previous folder, or at nothing.
        SharedInit.rebindProjectConfigWatcher(context);
        // Replay extender reloadProfiles calls queued while profiles were restricted. A failure
        // here shouldn't keep the session gated.
        try {
            await ZoweExplorerExtender.replayPendingReloads();
        } catch (err) {
            ZoweLogger.error(`Replaying extender profile reloads after resume failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    });
    setTrustResumedNotifier(() => {
        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
        // Update the trees to match the approved folder's profiles. `true` keeps saved
        // sessions, favorites and history for profiles of the previous folder, which may come
        // back if the user switches back to it.
        runDetached(() => SharedActions.refreshAll(true));
    });
    // Revoking trust in the current folder: fall back to user-level configuration, so the
    // folder's profiles (and credentials already in memory) stop being used, and tell
    // extenders that profiles changed.
    setTrustRevokeHandler(async () => {
        await Profiles.getInstance()?.downgradeToRestricted();
        // The approved folder is already cleared, so this just removes the old watcher.
        SharedInit.rebindProjectConfigWatcher(context);
        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
    });
    // Undoes a failed activation before it's retried.
    setSessionTeardownHandler(() => teardownSession(context));

    // Finds parent directories with team configuration, so the trust prompt can list them too.
    setAncestorConfigDiscovery(() => ProfilesUtils.discoverUntrustedConfigDirs());

    // The startup decision runs as one lifecycle transition. A folder change that arrives
    // meanwhile waits, rather than granting trust before the deferred activation is set up
    // (which would leave empty trees with no session and no banner).
    return runExclusive(async () => {
        const trustSet = await getTrustDecisionSet();
        if (trustSet.all.length > 0) {
            // The early check above skipped parent config directories; they need a decision too.
            await setWorkspaceTrustState("pending");
            // Don't block the window while the user decides: defer activation and show a toast
            // plus a banner in the Zowe trees.
            ZoweLocalStorage.initializeZoweLocalStorage(context.globalState, context.workspaceState);
            // A profiles cache with user-level configuration only, so extenders that start
            // before the decision still work. Trusting upgrades this same object.
            await Profiles.createRestrictedInstance(ZoweLogger.imperativeLogger);
            enterRestrictedMode(context, () => activateFully(context, true), trustSet);
            // Return the API register anyway, so extenders can register during their own
            // activation. Its API getters stay blocked until trust is granted.
            return ZoweExplorerApiRegister.getInstance();
        }
        // The early check above didn't include parent config directories; set the final state now.
        await setWorkspaceTrustState("trusted");
        return activateFully(context, false);
    });
}

function disposeTrustDisposables(): void {
    for (const disposable of trustDisposables) {
        disposable?.dispose();
    }
    trustDisposables = [];
}

/**
 * Re-checks trust when workspace folders change. If something is now untrusted, the session is
 * gated (not torn down) before the user is asked. Removing the last untrusted location enables
 * it again, and switching to another trusted project folder repoints profiles and the config watcher.
 */
export async function onWorkspaceFoldersChanged(context: vscode.ExtensionContext): Promise<void> {
    // Waits for any other transition; the folders are read once it runs.
    await runExclusive(async () => {
        // The folders changed, so the cached decision set is out of date.
        invalidateTrustDecisionCache();
        const newUntrustedDirs = getUntrustedTrustSubjects();
        if (newUntrustedDirs.length === 0) {
            // Everything is trusted. Run the trust transition if we weren't trusted yet, or if
            // the project folder changed to another trusted folder (e.g. the first folder is
            // virtual and the local folder was swapped): profiles and the watcher still point
            // at the old folder.
            const rootChanged = isSessionActive() && getEffectiveProjectDir() !== getApprovedProjectDir();
            if (getWorkspaceTrustState() !== "trusted" || rootChanged) {
                if (rootChanged && getWorkspaceTrustState() === "trusted") {
                    // Gate during the switch so nothing runs against half-updated profiles. The
                    // gate reopens once the resume succeeds.
                    await setWorkspaceTrustState("pending");
                    // Nothing was declined, so don't show the "Zowe Explorer is disabled" notification.
                    suppressBlockedAccessNotification();
                }
                await applyTrustDecision(true, []);
            }
            return;
        }
        if (getWorkspaceTrustState() === "untrusted" && !hasNewUntrustedSubjects(newUntrustedDirs)) {
            // These were already declined; an unrelated folder change shouldn't ask again.
            return;
        }
        // The project folder, workspace file or a parent config directory is untrusted, e.g.
        // the first folder was virtual and a newly added local folder became the project
        // folder. Gate the session (don't tear it down) and ask; it resumes if the user trusts.
        // Other workspace folders never get here: they can't supply configuration (see getUntrustedDirs).
        await setWorkspaceTrustState("pending");
        const decisionSet = await getTrustDecisionSet();
        // Detached: the toast may stay unanswered, and its answer must wait its turn like any other transition.
        runDetached(() => showTrustNotification(decisionSet));
    });
}

/** The part of activation that waits for trust. Runs at startup if everything is trusted, otherwise once the user grants trust. */
async function activateFully(context: vscode.ExtensionContext, startedRestricted: boolean): Promise<ZoweExplorerApiRegister> {
    setSessionState("activating");
    // Record which folder configuration comes from. Config readers use this instead of the
    // current workspace root, so a folder added later can't supply configuration before it's trusted.
    setApprovedProjectDir(getEffectiveProjectDir());
    if (startedRestricted) {
        // The logger was initialized with user-level settings only; apply workspace settings now.
        await SharedInit.initZoweLogger(context);
    }
    ZoweLocalStorage.initializeZoweLocalStorage(context.globalState, context.workspaceState);

    await FeatureFlags.init();

    await ProfilesUtils.initializeZoweProfiles((msg) => ZoweExplorerExtender.showZoweConfigError(msg));
    await ProfilesUtils.handleV1MigrationStatus();
    await Profiles.createInstance(ZoweLogger.imperativeLogger);
    // Apply profile types that extenders registered before the profiles cache existed.
    ZoweExplorerExtender.applyPendingProfileConfigs();

    const providers = await SharedTreeProviders.initializeProviders({
        ds: () => DatasetInit.initDatasetProvider(context),
        uss: () => USSInit.initUSSProvider(context),
        job: () => JobInit.initJobsProvider(context),
    });
    // Refresh the trees on each trust change: while gated they show the welcome content
    // instead of data that can't be used, and they come back on resume.
    setTreeVisibilityRefresher(() => {
        for (const provider of [providers.ds, providers.uss, providers.job]) {
            provider.refresh();
        }
    });
    SharedInit.registerCommonCommands(context, providers);
    // eslint-disable-next-line deprecation/deprecation
    SharedInit.registerZosConsoleView(context);
    ZoweExplorerExtender.createInstance(providers.ds, providers.uss, providers.job);
    // Replay profile reloads that extenders requested before the tree providers existed.
    await ZoweExplorerExtender.replayPendingReloads();

    // Initialize table view context management
    await TableViewUtils.initialize(context);

    SharedInit.watchConfigProfile(context);
    await SharedInit.watchForZoweButtonClick();

    setSessionState("active");
    SharedInit.onDidActivateExtensionEmitter.fire();
    // Tell extenders that subscribed before trust was granted that profiles are loaded.
    // Harmless at a normal startup.
    ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);

    return ZoweExplorerApiRegister.getInstance();
}

/**
 * Undoes a failed activation so a retry doesn't hit duplicate registrations: flushes saves,
 * disposes commands and providers, stops pollers, and falls back to user-level configuration.
 * The logger stays running. (Revoking trust doesn't use this; it gates the session instead.)
 */
async function teardownSession(context: vscode.ExtensionContext): Promise<void> {
    if (!isSessionActive()) {
        return;
    }
    setSessionState("inactive");
    Constants.ACTIVATED = false;
    // Flush pending saves while the filesystem providers are still registered.
    await ZoweSaveQueue.all();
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
    await Profiles.getInstance()?.downgradeToRestricted();
}

/**
 * Called by VSCode on shutdown
 *
 * @export
 */
export async function deactivate(): Promise<void> {
    await ZoweSaveQueue.all();
    disposeTrustDisposables();
    setSessionState("inactive");
    Constants.ACTIVATED = false;
    ZoweLogger.disposeZoweLogger();
}
