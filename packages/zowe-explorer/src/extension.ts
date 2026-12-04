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
} from "./configuration/WorkspaceTrust";

// Disposables that must stay alive while the session is gated (trust review command,
// workspace folder listener), so they are kept out of context.subscriptions and disposed
// in deactivate().
let trustDisposables: vscode.Disposable[] = [];

/**
 * The function that runs when the extension is loaded
 *
 * @export
 * @param {vscode.ExtensionContext} context - Context of vscode at the time that the function is called
 * @returns {Promise<ZoweExplorerApiRegister>}
 */
export async function activate(context: vscode.ExtensionContext): Promise<ZoweExplorerApiRegister> {
    // Attach trust storage BEFORE the first check: a previously trusted .code-workspace is
    // recorded in globalState, and checking without it mis-reports the file as untrusted.
    initializeWorkspaceTrust(context);
    // Decide trust before initializing the logger, so that a workspace-scoped log folder
    // setting is only honored once the workspace is trusted (see ZoweLogger).
    const untrustedDirs = getUntrustedTrustSubjects();
    await setWorkspaceTrustState(untrustedDirs.length > 0 ? "pending" : "trusted");
    await SharedInit.initZoweLogger(context);

    disposeTrustDisposables();
    trustDisposables.push(
        // Must keep working after a trusted session is torn down (tree banner link).
        vscode.commands.registerCommand(REVIEW_TRUST_COMMAND, () => reviewWorkspaceTrust()),
        vscode.workspace.onDidChangeWorkspaceFolders(() => onWorkspaceFoldersChanged(context))
    );

    // A gated session resumes in place once trust is granted again (no window reload):
    // approve the current effective root, retarget the profiles cache, re-read the
    // ProfileInfo that internal readers use, and move the project config watcher. This runs
    // BEFORE the trusted state is published (a failure keeps the session gated with a retry
    // path), so extenders are notified separately once the gate has reopened.
    setTrustResumeHandler(async () => {
        const projectDir = getEffectiveProjectDir();
        setApprovedProjectDir(projectDir);
        await Profiles.getInstance()?.retargetProjectDir(projectDir);
        // ProfilesUtils keeps its own ProfileInfo for internal readers; re-read it too.
        await ProfilesUtils.readConfigFromDisk();
        // The watcher from activation may point at a previous root (or at nothing, if the
        // session started without a local root).
        SharedInit.rebindProjectConfigWatcher(context);
        // Extender reloadProfiles calls made while the session was gated were queued; replay
        // them now that the cache is unrestricted and points at the approved root. Replay
        // failures must not keep the whole session gated.
        try {
            await ZoweExplorerExtender.replayPendingReloads();
        } catch (err) {
            ZoweLogger.error(`Replaying extender profile reloads after resume failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    });
    setTrustResumedNotifier(() => {
        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
        // Reconcile the visible tree sessions with the approved root's profile set (profiles
        // removed by a root switch disappear, its defaults appear). Detached and after the
        // gate reopened, so the refresh reads succeed and never inherit the lifecycle lock.
        // preservePersisted: profiles of the PREVIOUS root are only temporarily unavailable -
        // their saved sessions, favorites and history must survive a switch back.
        runDetached(() => SharedActions.refreshAll(true));
    });
    // Revoking trust of the served root downgrades the shared cache to user-level
    // configuration so the revoked folder's profiles (and secure fields already in memory)
    // stop being served; extenders are told profiles changed so they drop stale data.
    setTrustRevokeHandler(async () => {
        await Profiles.getInstance()?.downgradeToRestricted();
        // The revoked root must not keep a live config watcher: the approved directory is
        // already cleared, so this disposes the old watcher without creating a new one.
        SharedInit.rebindProjectConfigWatcher(context);
        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
    });
    // Used to roll back a partially registered activation attempt before it is retried.
    setSessionTeardownHandler(() => teardownSession(context));

    // SDK-backed discovery of ancestor directories containing team configuration, so the
    // single trust prompt can list every location a decision is required for.
    setAncestorConfigDiscovery(() => ProfilesUtils.discoverUntrustedConfigDirs());

    // The whole startup decision runs inside the lifecycle lock: evaluating the decision
    // set, standing up restricted mode (which records the deferred activation), or running
    // full activation. A folder change arriving in between queues behind the lock instead of
    // publishing trust before the deferred activation exists (which would leave empty trees
    // with neither a session nor the welcome banner).
    return runExclusive(async () => {
        const trustSet = await getTrustDecisionSet();
        if (trustSet.all.length > 0) {
            // The early state above only considers workspace subjects; ancestor config
            // directories discovered via the SDK also require a decision.
            await setWorkspaceTrustState("pending");
            // Fail closed while the user decides: instead of a blocking modal, defer activation,
            // show a non-modal notification, and leave a persistent banner in the Zowe tree views.
            ZoweLocalStorage.initializeZoweLocalStorage(context.globalState, context.workspaceState);
            // User-level-only profiles cache so that extenders activating before the trust
            // decision (getProfilesCache/initForZowe/reloadProfiles consumers) keep working.
            // It is upgraded in place (same object) when trust completes activation.
            await Profiles.createRestrictedInstance(ZoweLogger.imperativeLogger);
            enterRestrictedMode(context, () => activateFully(context, true), trustSet);
            // Still hand extenders the API register: registration methods (registerUssApi, ...)
            // and the extender API work so extenders can register during their own activation,
            // while the profile API getters return the disabled proxy until trust is granted.
            return ZoweExplorerApiRegister.getInstance();
        }
        // The early state above is a workspace-subjects approximation; publish the combined
        // decision explicitly before full activation.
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
 * Re-evaluates trust whenever workspace folders change. A change that leaves an untrusted
 * subject fails closed immediately: the running session is gated (not torn down) before the
 * user is asked, so no command, provider or previously obtained API client keeps working
 * while trust is pending. Removing the last untrusted subject re-enables the session, and a
 * trusted change of the effective project root rebinds the profiles cache and the config
 * watcher to the new root.
 */
export async function onWorkspaceFoldersChanged(context: vscode.ExtensionContext): Promise<void> {
    // Serialized with the other lifecycle transitions: a folder change during a deferred
    // activation must not interleave with it; the folder set is re-read once the lock is held.
    await runExclusive(async () => {
        // The folder set changed: any cached trust decision set is stale.
        invalidateTrustDecisionCache();
        const newUntrustedDirs = getUntrustedTrustSubjects();
        if (newUntrustedDirs.length === 0) {
            // Everything is trusted. Re-run the trust transition when the state is not
            // trusted yet (the last untrusted subject was removed), and also when the
            // EFFECTIVE PROJECT ROOT changed within a trusted session (e.g. a virtual first
            // folder with a swapped local folder): the new root already has directory trust,
            // but the profiles cache and project watcher still point at the previous root.
            const rootChanged = isSessionActive() && getEffectiveProjectDir() !== getApprovedProjectDir();
            if (getWorkspaceTrustState() !== "trusted" || rootChanged) {
                if (rootChanged && getWorkspaceTrustState() === "trusted") {
                    // Close the gate for the duration of the switch: commands and API clients
                    // must not run against a half-retargeted cache. applyTrustDecision reopens
                    // it only once the resume transition succeeded on the new root.
                    await setWorkspaceTrustState("pending");
                    // An extender call racing this brief window must not raise the "no longer
                    // trusted" notification: nothing was declined, the root is being switched.
                    suppressBlockedAccessNotification();
                }
                await applyTrustDecision(true, []);
            }
            return;
        }
        if (getWorkspaceTrustState() === "untrusted" && !hasNewUntrustedSubjects(newUntrustedDirs)) {
            // The user already declined exactly these subjects; an unrelated folder change
            // should not re-prompt or flip the state back to pending.
            return;
        }
        // The effective project directory (or workspace file / an ancestor config source)
        // is untrusted — e.g. the first folder was virtual or missing and a newly added
        // local folder became the project root. The running session is NOT torn down: it is
        // gated (contexts off, API proxies block operations, profile reads keep the last
        // trusted root) and resumes in place when the user trusts. Secondary folders never
        // reach this path: they are not trust subjects because they cannot supply
        // configuration (see getUntrustedDirs and the trust invariant tests).
        await setWorkspaceTrustState("pending");
        const decisionSet = await getTrustDecisionSet();
        // Detached: the toast settles only when answered, and the user's response must queue
        // for the lock rather than inherit this transition's ownership of it.
        runDetached(() => showTrustNotification(decisionSet));
    });
}

/**
 * The portion of activation that only runs once the workspace trust decision allows it.
 * Runs immediately when all workspace folders are already trusted, or later from the
 * trust notification / tree banner when the user grants trust.
 */
async function activateFully(context: vscode.ExtensionContext, startedRestricted: boolean): Promise<ZoweExplorerApiRegister> {
    setSessionState("activating");
    // Pin the directory configuration is served from: every config reader (profiles cache,
    // ProfilesUtils, config watcher) uses this instead of the live workspace root, so a root
    // that changes while a later decision is pending cannot supply configuration early.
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
    // Replay profile type configurations contributed by extenders that activated while the
    // workspace trust decision was still pending (before the profiles cache existed)
    ZoweExplorerExtender.applyPendingProfileConfigs();

    const providers = await SharedTreeProviders.initializeProviders({
        ds: () => DatasetInit.initDatasetProvider(context),
        uss: () => USSInit.initUSSProvider(context),
        job: () => JobInit.initJobsProvider(context),
    });
    // Re-query the trees on every trust-state change: while gated they serve no root
    // children, so the views show the untrusted welcome content (Enable Zowe Explorer)
    // instead of populated-but-inert trees, and they come back in place on resume.
    setTreeVisibilityRefresher(() => {
        for (const provider of [providers.ds, providers.uss, providers.job]) {
            provider.refresh();
        }
    });
    SharedInit.registerCommonCommands(context, providers);
    // eslint-disable-next-line deprecation/deprecation
    SharedInit.registerZosConsoleView(context);
    ZoweExplorerExtender.createInstance(providers.ds, providers.uss, providers.job);
    // Replay type-specific profile reloads that extenders requested while activation was
    // deferred (their addSession/favorites calls were skipped when no providers existed)
    await ZoweExplorerExtender.replayPendingReloads();

    // Initialize table view context management
    await TableViewUtils.initialize(context);

    SharedInit.watchConfigProfile(context);
    await SharedInit.watchForZoweButtonClick();

    setSessionState("active");
    SharedInit.onDidActivateExtensionEmitter.fire();
    // Notify extenders that subscribed while the workspace trust decision was pending
    // (e.g. onProfilesUpdate listeners) that profiles are now fully loaded. Harmless at
    // a cold start, where extenders typically subscribe after this point and refresh anyway.
    ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);

    return ZoweExplorerApiRegister.getInstance();
}

/**
 * Rolls back a partially registered activation attempt after a failure, so a retry does not
 * fail on duplicate registrations: flushes the save queue, disposes commands, tree and
 * filesystem providers, stops pollers and downgrades the shared profiles cache to user-level
 * configuration. (Trust revocation does NOT tear the session down anymore — it gates in
 * place.) The logger stays alive so the restricted state (banner, review command) can log.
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
