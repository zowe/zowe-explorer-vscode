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
    hasSessionStarted,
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
    gateIfProjectChanged,
    notifyWhenTrusted,
    pinStartupProject,
    registerRestrictedViews,
    getEffectiveProjectDir,
    setTreeVisibilityRefresher,
    trustChecksDisabledBy,
    watchGlobalTrustSetting,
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
    // Must run before the first trust check, which reads trusted .code-workspace files from this context's storage.
    initializeWorkspaceTrust(context);
    pinStartupProject();
    disposeTrustDisposables();
    trustDisposables.push(
        watchGlobalTrustSetting(),
        // Used by the tree banner, so it must work before activation completes.
        vscode.commands.registerCommand(REVIEW_TRUST_COMMAND, () => reviewWorkspaceTrust()),
        vscode.workspace.onDidChangeWorkspaceFolders(() => onWorkspaceFoldersChanged())
    );
    // Resumes a disabled session, without a reload, once trust is granted.
    setTrustResumeHandler((projectDir) =>
        Profiles.runWithInternalAccess(async () => {
            // projectDir is the folder the trust check covered (see resumeSessionAfterTrust).
            // Copy the names first: a refresh updates the cache's profile objects in place.
            const profilesBefore = (Profiles.getInstance()?.allProfiles ?? []).map((profile) => profile.name);
            setApprovedProjectDir(projectDir);
            await Profiles.getInstance()?.restoreApprovedProject();
            // Restore profiles that were hidden when this same project lost trust.
            SharedActions.updateProfilesHiddenByTrust(
                profilesBefore,
                (Profiles.getInstance()?.allProfiles ?? []).map((profile) => profile.name)
            );
            // ProfilesUtils keeps its own copy of the configuration; re-read it too.
            await ProfilesUtils.readConfigFromDisk();
            // Revocation removed this project's watcher.
            SharedInit.rebindProjectConfigWatcher(context);
        })
    );
    setTrustResumedNotifier(() => {
        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
        runDetached(async () => {
            await SharedActions.refreshAll();
            // Remote workspace folders added while disabled were skipped.
            await SharedInit.replaySkippedRemoteWorkspaceFolders();
        });
        // Apply settings changes made while disabled.
        runDetached(() => SharedInit.replayDeferredConfigChanges());
        // Replay extender reloadProfiles calls held while Zowe Explorer wasn't trusted.
        runDetached(() => ZoweExplorerExtender.replayPendingReloads());
    });
    // Revoking trust falls back to user-level configuration, so the project's profiles (and
    // credentials already in memory) stop being used.
    setTrustRevokeHandler(async () => {
        const profilesBefore = (Profiles.getInstance()?.allProfiles ?? []).map((profile) => profile.name);
        await Profiles.getInstance()?.downgradeToRestricted();
        // Keep this project's persisted sessions while its profiles are hidden by revocation.
        SharedActions.updateProfilesHiddenByTrust(
            profilesBefore,
            (Profiles.getInstance()?.allProfiles ?? []).map((profile) => profile.name)
        );
        // The approved folder is already cleared, so this just removes the old watcher.
        SharedInit.rebindProjectConfigWatcher(context);
        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
    });
    setSessionTeardownHandler(() => teardownSession(context));

    // Lets the trust prompt also list parent folders that have team configuration.
    setAncestorConfigDiscovery(() => ProfilesUtils.discoverUntrustedConfigDirs());

    // A folder change that arrives during startup waits until this finishes. Otherwise it could
    // grant trust before deferred activation is set up, leaving empty trees with no banner.
    return runExclusive(async () => {
        // Read before discovery: the workspace folders can change while it runs.
        const checkedProjectDir = getEffectiveProjectDir();
        const trustSet = await getTrustDecisionSet();
        // Set the trust state, parent folders included, before the logger reads workspace settings.
        // "trusted" is refused, and Zowe Explorer stays disabled, if the project folder changed during discovery.
        await setWorkspaceTrustState(trustSet.all.length > 0 ? "pending" : "trusted");
        await SharedInit.initZoweLogger(context);
        const trustOverride = trustChecksDisabledBy();
        if (trustOverride != null) {
            ZoweLogger.warn(`Folder trust checks are off because ${trustOverride} is set. All folders and workspace files are treated as trusted.`);
        }
        // The project folder changed: show the Reload Window views and return the disabled API.
        if (gateIfProjectChanged()) {
            registerRestrictedViews(context);
            return ZoweExplorerApiRegister.getInstance();
        }
        if (trustSet.all.length > 0) {
            // Don't block the window while the user decides: defer activation and show a toast
            // plus a banner in the Zowe trees.
            ZoweLocalStorage.initializeZoweLocalStorage(context.globalState, context.workspaceState);
            // A profiles cache with user-level configuration only, so extenders that start
            // before the decision still work. Trusting upgrades this same object.
            await Profiles.createRestrictedInstance(ZoweLogger.imperativeLogger);
            enterRestrictedMode(context, (projectDir) => activateFully(context, true, projectDir));
            // Return the API register anyway, so extenders can register during their own
            // activation. Its API getters stay blocked until trust is granted.
            return ZoweExplorerApiRegister.getInstance();
        }
        return activateFully(context, false, checkedProjectDir);
    });
}

function disposeTrustDisposables(): void {
    for (const disposable of trustDisposables) {
        disposable?.dispose();
    }
    trustDisposables = [];
}

/**
 * Re-checks trust when workspace folders change. Adding or removing secondary folders keeps the
 * startup project. If the project folder itself changes, Zowe Explorer stays disabled until the
 * window is reloaded.
 */
export async function onWorkspaceFoldersChanged(): Promise<void> {
    if (gateIfProjectChanged()) {
        return;
    }
    await runExclusive(async () => {
        if (gateIfProjectChanged()) {
            return;
        }
        invalidateTrustDecisionCache();
        const newUntrustedDirs = getUntrustedTrustSubjects();
        if (newUntrustedDirs.length === 0) {
            if (getWorkspaceTrustState() !== "trusted") {
                await applyTrustDecision(true, []);
            }
            return;
        }
        if (getWorkspaceTrustState() === "untrusted" && !hasNewUntrustedSubjects(newUntrustedDirs)) {
            // These were already declined; an unrelated folder change shouldn't ask again.
            return;
        }
        // The project folder, workspace file or a parent config folder is untrusted (for example,
        // trust in the workspace file was revoked). Disable and ask about it.
        // Other workspace folders never get here: they can't supply configuration (see getUntrustedDirs).
        await setWorkspaceTrustState("pending");
        // Not awaited: the toast may never be answered, and its answer must wait its turn like any other trust change.
        runDetached(() => showTrustNotification());
    });
}

/** The part of activation that waits for trust. Runs at startup if everything is trusted, otherwise once the user grants trust. */
async function activateFully(
    context: vscode.ExtensionContext,
    startedRestricted: boolean,
    projectDir: string | undefined
): Promise<ZoweExplorerApiRegister> {
    setSessionState("activating");
    // Config readers use this folder (the one the trust check covered) instead of the current
    // workspace root, so a folder added later can't supply configuration before it's trusted.
    setApprovedProjectDir(projectDir);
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
    // Refresh the trees on each trust change: while disabled they show welcome content instead
    // of data that can't be used.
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
    notifyWhenTrusted(() => {
        SharedInit.onDidActivateExtensionEmitter.fire();
        ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
    });

    return ZoweExplorerApiRegister.getInstance();
}

/**
 * Undoes a failed activation so a retry doesn't hit duplicate registrations: flushes saves,
 * disposes commands and providers, stops pollers, and falls back to user-level configuration.
 * The logger stays running. Revoking trust doesn't use this; it disables the session in place.

 */
async function teardownSession(context: vscode.ExtensionContext): Promise<void> {
    if (!hasSessionStarted()) {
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
