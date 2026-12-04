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
import { AsyncLocalStorage } from "async_hooks";
import { FileManagement, Gui, TrustPendingError, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { TrustedConfigManager } from "@zowe/imperative";
import { ZoweLogger } from "../tools/ZoweLogger";
import { WorkspaceTrustFlag } from "./WorkspaceTrustFlag";
import { Constants } from "./Constants";

/**
 * Trust is tri-state: "pending" means the user has not yet answered the trust notification.
 * While pending, Zowe Explorer behaves exactly as if the workspace were untrusted (fail closed):
 * activation is deferred, contributed commands are disabled, and extender APIs return the
 * disabled proxy. The only difference between "pending" and "untrusted" is the banner text
 * shown in the Zowe tree views.
 */
export type WorkspaceTrustState = "trusted" | "untrusted" | "pending";

export const TRUST_PROMPT_TRUST_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Trust") };
export const TRUST_PROMPT_DONT_TRUST_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Don't Trust") };
// VS Code defaults to the first regular button and supplies Cancel separately.
export const TRUST_PROMPT_BUTTONS: vscode.MessageItem[] = [TRUST_PROMPT_DONT_TRUST_BUTTON, TRUST_PROMPT_TRUST_BUTTON];
export const TRUST_TOAST_REVIEW_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Review Trust") };

export const REVIEW_TRUST_COMMAND = "zowe.reviewWorkspaceTrust";
const WORKSPACE_TRUST_STATE_CONTEXT = "zowe.workspaceTrustState";
const WORKSPACE_TRUSTED_CONTEXT = "zowe.workspaceTrusted";
const ZOWE_TREE_VIEW_IDS = ["zowe.ds.explorer", "zowe.uss.explorer", "zowe.jobs.explorer"];

let currentTrustState: WorkspaceTrustState | undefined;
let trustStorage: vscode.Memento | undefined;
let trustContext: vscode.ExtensionContext | undefined;
let declinedSubjects = new Set<string>();
const TRUSTED_WORKSPACE_FILES_KEY = "zowe.trustedWorkspaceFiles";

/** Captures the extension context (global-state memento for trusted workspace files, and the
 * context used to re-register restricted views if a deferred activation fails). */
export function initializeWorkspaceTrust(context: vscode.ExtensionContext): void {
    trustContext = context;
    trustStorage = context.globalState;
}

// Trust lifecycle transitions (activation, teardown, folder changes) must not interleave:
// e.g. removing the last untrusted folder while a revocation teardown is in flight, or adding
// a folder while deferred activation is still registering subscriptions.
let lifecycleChain: Promise<unknown> = Promise.resolve();
const lifecycleContext = new AsyncLocalStorage<boolean>();

/**
 * Serializes trust lifecycle transitions. Re-entrant: a task already running inside the
 * lock executes nested runExclusive calls directly instead of queueing them behind itself
 * (queueing deadlocked e.g. the folder-removal path, where the locked listener applies
 * trust, which completes the deferred activation, which takes the lock again).
 */
/**
 * Launches fire-and-forget work (user prompts, notifications) WITHOUT inheriting the
 * lifecycle lock's AsyncLocalStorage context: continuations created inside the lock keep the
 * context forever, so a toast answered minutes later would otherwise bypass the queue and run
 * concurrently with whatever transition holds the lock at that time.
 */
export function runDetached(task: () => Promise<unknown>): void {
    void lifecycleContext.exit(() =>
        task().catch((err) => ZoweLogger.error(`Detached trust task failed: ${err instanceof Error ? err.message : String(err)}`))
    );
}

export function runExclusive<T>(task: () => Promise<T>): Promise<T> {
    if (lifecycleContext.getStore() === true) {
        return task();
    }
    const wrapped = (): Promise<T> => lifecycleContext.run(true, task);
    const next = lifecycleChain.then(wrapped, wrapped);
    lifecycleChain = next.catch(() => undefined);
    return next;
}

/** The complete set of locations the trust decision must cover. */
export interface TrustDecisionSet {
    /** Untrusted workspace folders plus the saved workspace file. */
    workspace: string[];
    /** Untrusted ancestor directories the SDK would load team configuration from. */
    ancestors: string[];
    /** Union of the above; Zowe Explorer requires trust for all of it. */
    all: string[];
}

let ancestorConfigDiscovery: (() => Promise<string[]>) | undefined;

/** Injects the SDK-based discovery of ancestor team-config directories (set by extension.ts). */
export function setAncestorConfigDiscovery(discovery?: () => Promise<string[]>): void {
    ancestorConfigDiscovery = discovery;
}

/**
 * Computes everything the single trust prompt must list: untrusted workspace subjects plus
 * every untrusted ancestor directory from which the SDK would load team configuration.
 * Zowe Explorer requires complete trust for the whole set.
 */
let cachedDecisionSet: { at: number; value: TrustDecisionSet } | undefined;
const DECISION_CACHE_TTL_MS = 2000;

/** Invalidates the short-lived decision-set cache (trust state or folders changed). */
export function invalidateTrustDecisionCache(): void {
    cachedDecisionSet = undefined;
}

export async function getTrustDecisionSet(): Promise<TrustDecisionSet> {
    // One user decision triggers several recomputations (prompt choice, remaining-set check);
    // each includes an SDK config scan, so cache briefly within a decision.
    if (cachedDecisionSet != null && Date.now() - cachedDecisionSet.at < DECISION_CACHE_TTL_MS) {
        return cachedDecisionSet.value;
    }
    const workspace = getUntrustedTrustSubjects();
    let ancestors: string[] = [];
    if (ancestorConfigDiscovery != null) {
        try {
            // Deliberately a superset: the SDK records every skipped candidate on the upward
            // search, including ones a closer config would shadow. Over-asking is accepted;
            // trusting a shadowed source is harmless and never under-asks.
            ancestors = [...new Set((await ancestorConfigDiscovery()).map(canonicalPath))].filter(
                (dir) => !workspace.includes(dir) && !TrustedConfigManager.isDirTrustedWithoutPrompt(dir, FileManagement.getZoweDir())
            );
        } catch (err) {
            ZoweLogger.warn(`Ancestor config discovery failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    const value: TrustDecisionSet = { workspace, ancestors, all: [...workspace, ...ancestors] };
    cachedDecisionSet = { at: Date.now(), value };
    return value;
}

/** True when `subjects` contains anything beyond what the user already declined. */
export function hasNewUntrustedSubjects(subjects: string[]): boolean {
    return subjects.some((subject) => !declinedSubjects.has(subject));
}
let sessionTeardownHandler: (() => Promise<void>) | undefined;
let trustResumeHandler: (() => Promise<void>) | undefined;
let trustResumedNotifier: (() => void) | undefined;
let trustRevokeHandler: (() => Promise<void>) | undefined;

/** Registers the teardown used to roll back a partially registered, failed activation. */
export function setSessionTeardownHandler(handler: (() => Promise<void>) | undefined): void {
    sessionTeardownHandler = handler;
}

/** Registers the resume action for a gated session once trust is granted again (set by
 * extension.ts: retargets the profiles cache and watchers to the trusted root). It runs
 * BEFORE the trusted state is published, so commands and API clients reopen only after the
 * transition succeeded; a failure keeps the session gated with a retry path. */
export function setTrustResumeHandler(handler: (() => Promise<void>) | undefined): void {
    trustResumeHandler = handler;
}

/** Registers the extender notification fired AFTER a successful resume publishes the trusted
 * state, so listeners reacting to it (profile refreshes) never hit a still-closed gate. */
export function setTrustResumedNotifier(notifier: (() => void) | undefined): void {
    trustResumedNotifier = notifier;
}

/** Registers the cache downgrade run when the user revokes trust of the current subjects:
 * the revoked root's configuration (including secure fields already in memory) must stop
 * being served, unlike a declined NEW root, where the last trusted root remains valid. */
export function setTrustRevokeHandler(handler: (() => Promise<void>) | undefined): void {
    trustRevokeHandler = handler;
}

// Re-queries the Zowe tree views on every trust-state change (set by extension.ts once the
// real providers exist). While gated, the providers return no root children, so the trees
// show the same viewsWelcome content (explanation + "Enable Zowe Explorer" button) as an
// untrusted cold start instead of populated-but-inert content; on resume the providers still
// hold their session nodes and the trees come back without a reload.
let treeVisibilityRefresher: (() => void) | undefined;

export function setTreeVisibilityRefresher(refresher: (() => void) | undefined): void {
    treeVisibilityRefresher = refresher;
}

/**
 * The project directory whose configuration the session currently serves. Set at activation,
 * after a successful resume, and on a trusted effective-root change; cleared when the user
 * revokes trust of the current root. While the session is gated, configuration readers use
 * this directory (or none) instead of the live workspace root, so a pending or declined root
 * can never supply configuration before it is trusted.
 */
let approvedProjectDir: string | undefined;

export function setApprovedProjectDir(dir: string | undefined): void {
    approvedProjectDir = dir != null ? canonicalPath(dir) : undefined;
}

export function getApprovedProjectDir(): string | undefined {
    return approvedProjectDir;
}

type SessionState = "inactive" | "activating" | "active";
let sessionState: SessionState = "inactive";

// A session owns registrations from the start of activation so a failed attempt can roll them back.
export function isSessionActive(): boolean {
    return sessionState !== "inactive";
}

export function isSessionReady(): boolean {
    return sessionState === "active" && WorkspaceTrustFlag.isTrusted;
}

export function setSessionState(state: SessionState): void {
    sessionState = state;
}

let restrictedViews: vscode.Disposable[] = [];
let pendingActivation: (() => Promise<unknown>) | undefined;

export function getWorkspaceTrustState(): WorkspaceTrustState | undefined {
    return currentTrustState;
}

let notifiedBlockedAccess = false;

// Extender-facing trust event (surfaced as IApiExplorerExtender.onDidChangeWorkspaceTrust):
// fires only when the EFFECTIVE boolean flips. Pending counts as untrusted, so transitions
// between pending and untrusted do not fire — extenders see exactly the gate they experience.
const trustChangeEmitter = new vscode.EventEmitter<boolean>();
export const onDidChangeWorkspaceTrust = trustChangeEmitter.event;

/**
 * Builds the error thrown by every Zowe Explorer surface that is unavailable while the
 * workspace trust decision is pending, and raises a once-per-decision notification so the
 * user learns why dependent extensions are failing even if those extensions swallow the
 * error. Gives extenders one consistent, attributable failure mode.
 */
export function blockedFeatureError(member: string): Error {
    runDetached(() => notifyZoweNotStarted());
    return createBlockedFeatureError(member);
}

/** Same error as {@link blockedFeatureError} but without raising the user notification; for
 * internal callers that handle the restricted state themselves. */
export function createBlockedFeatureError(member: string): Error {
    // A gated session HAS started; "has not started" is only accurate before first activation.
    const message = isSessionActive()
        ? vscode.l10n.t({
              message:
                  "{0} is unavailable: Zowe Explorer is disabled because its folders or configuration sources are no longer trusted. " +
                  "Run 'Zowe Explorer: Review Folder Trust' to enable it again.",
              args: [member],
              comment: ["Name of the unavailable feature or API member"],
          })
        : vscode.l10n.t({
              message:
                  "{0} is unavailable: Zowe Explorer has not started because the opened folders have not been trusted. " +
                  "Use the Enable Zowe Explorer button in the Zowe views or run 'Zowe Explorer: Review Folder Trust'.",
              args: [member],
              comment: ["Name of the unavailable feature or API member"],
          });
    return new TrustPendingError(message);
}

/** Blocked-access error for extender API members (single localized sentence), with notification. */
export function blockedApiMemberError(memberName: string): Error {
    runDetached(() => notifyZoweNotStarted());
    const message = isSessionActive()
        ? vscode.l10n.t({
              message:
                  "Zowe Explorer API member '{0}' is unavailable: Zowe Explorer is disabled because its folders or configuration " +
                  "sources are no longer trusted. Run 'Zowe Explorer: Review Folder Trust' to enable it again.",
              args: [memberName],
              comment: ["API member name"],
          })
        : vscode.l10n.t({
              message:
                  "Zowe Explorer API member '{0}' is unavailable: Zowe Explorer has not started because the opened folders " +
                  "have not been trusted. Use the Enable Zowe Explorer button in the Zowe views or run 'Zowe Explorer: Review Folder Trust'.",
              args: [memberName],
              comment: ["API member name"],
          });
    return new TrustPendingError(message);
}

async function notifyZoweNotStarted(): Promise<void> {
    if (notifiedBlockedAccess || currentTrustState === "trusted") {
        return;
    }
    notifiedBlockedAccess = true;
    const message = isSessionActive()
        ? vscode.l10n.t("Zowe Explorer is disabled because its folders or configuration sources are no longer trusted.")
        : vscode.l10n.t(
              "An extension requested Zowe Explorer features, but Zowe Explorer has not started because the opened folders have not been trusted."
          );
    const choice = await Gui.warningMessage(message, { items: [TRUST_TOAST_REVIEW_BUTTON] });
    if (choice === TRUST_TOAST_REVIEW_BUTTON) {
        await reviewWorkspaceTrust();
    }
}

// The trust value last PUBLISHED to extenders through onDidChangeWorkspaceTrust. Tracked
// separately from the flag: on a cold start the flag must flip before the deferred
// activation runs (activation reads it), but `true` is published only once the activation
// succeeded, so a listener that reacts to it never finds a restricted cache or missing
// providers. See publishTrustToExtenders / completeDeferredActivation.
let lastPublishedTrust = false;

function publishTrustToExtenders(effectiveTrusted: boolean): void {
    if (effectiveTrusted === lastPublishedTrust) {
        return;
    }
    lastPublishedTrust = effectiveTrusted;
    // Detached: listeners are third-party code and must not inherit the lifecycle lock's
    // AsyncLocalStorage context through the synchronous emit.
    runDetached(() => Promise.resolve(trustChangeEmitter.fire(effectiveTrusted)));
}

export async function setWorkspaceTrustState(state: WorkspaceTrustState): Promise<void> {
    if (state !== currentTrustState) {
        notifiedBlockedAccess = false;
    }
    currentTrustState = state;
    // "pending" counts as untrusted for the boolean flag and context that gate commands, panel views and extender APIs.
    const effectiveTrusted = state === "trusted";
    WorkspaceTrustFlag.set(effectiveTrusted);
    if (state === "trusted") {
        declinedSubjects = new Set<string>();
    }
    await vscode.commands.executeCommand("setContext", WORKSPACE_TRUST_STATE_CONTEXT, state);
    await vscode.commands.executeCommand("setContext", WORKSPACE_TRUSTED_CONTEXT, effectiveTrusted);
    if (isSessionActive()) {
        treeVisibilityRefresher?.();
    }
    // Publish last, once the flag, contexts and tree state are consistent. On resume this
    // runs AFTER the resume transition succeeded (the trusted state is only published then).
    // On a COLD-START grant a deferred activation is still queued: hold the `true` event
    // until completeDeferredActivation succeeds, so a listener that defers its startup to
    // this event never hits the still-restricted cache or unregistered providers.
    if (!(effectiveTrusted && pendingActivation != null)) {
        publishTrustToExtenders(effectiveTrusted);
    }
}

/** Suppresses the once-per-decision blocked-access notification for the CURRENT state, e.g.
 * during the brief gate of a trusted root switch, where "no longer trusted" would mislead. */
export function suppressBlockedAccessNotification(): void {
    notifiedBlockedAccess = true;
}

/**
 * Resolve a path to its canonical (symlink-free) form. TrustedConfigManager stores and
 * compares realpaths and rejects paths containing symlink components (e.g. /tmp on macOS
 * resolves to /private/tmp), so workspace folder paths must be canonicalized before they
 * are compared against or added to the trusted list.
 */
function canonicalPath(fsPath: string): string {
    try {
        return FileManagement.getFullPath(fsPath);
    } catch (err) {
        return fsPath;
    }
}

/**
 * The untrusted effective project directory, if any.
 *
 * Trust is scoped to what can actually supply configuration. Team config loads only from the
 * effective project directory — ZoweVsCodeExtension.workspaceRoot, the first existing
 * file-scheme folder — because Imperative searches upward from that one directory. Secondary
 * workspace folders cannot feed configuration into Zowe Explorer: their .vscode/settings.json
 * only applies to window/application-scoped settings in a single-folder window (where that
 * folder IS the project directory), and Zowe Explorer reads its resource-scoped settings
 * without a resource (both facts are asserted by the trust invariant tests). Virtual
 * filesystem folders (zowe-ds/zowe-uss mounts) are likewise not subjects: they cannot carry
 * local config and have no local realpath to trust.
 *
 * A saved workspace file (.code-workspace) is handled separately: see
 * {@link getUntrustedWorkspaceFile} and {@link getUntrustedTrustSubjects}.
 */
export function getUntrustedDirs(): string[] {
    // Delegated to the SDK so Zowe Explorer and the CLI agree on trust semantics, including
    // the CI / ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS environment overrides. Read fresh on every
    // check so decisions made during the session are respected.
    const isDirTrusted = (dir: string): boolean => {
        try {
            return TrustedConfigManager.isDirTrustedWithoutPrompt(dir, FileManagement.getZoweDir());
        } catch (err) {
            // Fail closed: an unreadable trust store means nothing is trusted
            ZoweLogger.warn(`Unable to check trusted directories: ${err instanceof Error ? err.message : String(err)}`);
            return false;
        }
    };
    const canonical = getEffectiveProjectDir();
    if (canonical == null) {
        return [];
    }
    return isDirTrusted(canonical) ? [] : [canonical];
}

/** Canonical path of the effective project directory (the first existing file-scheme
 * workspace folder — the only directory Imperative searches for team config), if any. */
export function getEffectiveProjectDir(): string | undefined {
    const projectDir = ZoweVsCodeExtension.workspaceRoot?.uri;
    return projectDir?.scheme === "file" ? canonicalPath(projectDir.fsPath) : undefined;
}

/** Canonical path of the saved workspace file, or undefined for single-folder and untitled workspaces. */
function currentWorkspaceFilePath(): string | undefined {
    const workspaceFile = vscode.workspace.workspaceFile;
    // Untitled workspaces are composed by the user in this session and stored by VS Code
    // itself; they are not a shippable artifact, so they are not a trust subject.
    return workspaceFile?.scheme === "file" ? canonicalPath(workspaceFile.fsPath) : undefined;
}

/**
 * The saved workspace file (.code-workspace), when it has not been explicitly trusted.
 *
 * A workspace file can carry workspace-wide Zowe settings and restore virtual
 * zowe-ds/zowe-uss mounts that are read with the user's credentials on activation, so it is
 * a trust subject of its own even when every member folder is already trusted. Consent is
 * recorded per canonical file path in the extension's global state (not in
 * trustedProjectDirs: the workspace file is a VS Code construct, not an SDK config source,
 * and trusting its containing directory would over-grant).
 */
export function getUntrustedWorkspaceFile(): string | undefined {
    const filePath = currentWorkspaceFilePath();
    if (filePath == null) {
        return undefined;
    }
    const trustedFiles = trustStorage?.get<string[]>(TRUSTED_WORKSPACE_FILES_KEY, []) ?? [];
    return trustedFiles.includes(filePath) ? undefined : filePath;
}

/** Every subject the trust decision must cover: untrusted folders plus the workspace file. */
export function getUntrustedTrustSubjects(): string[] {
    const subjects = getUntrustedDirs();
    const untrustedFile = getUntrustedWorkspaceFile();
    return untrustedFile != null ? [...subjects, untrustedFile] : subjects;
}

/**
 * Persist and apply the user's trust decision. Trusting completes any deferred activation;
 * declining leaves (or puts) the extension in the restricted state with the tree banner visible.
 *
 * Trust is only granted for `dirs` (the folders the user was shown). The session is enabled
 * only if no untrusted folder remains afterwards; otherwise the state stays pending and the
 * user is asked about the remaining folders.
 */
export function applyTrustDecision(trusted: boolean, subjects: string[], options?: { announceGate?: boolean }): Promise<void> {
    // Serialized (re-entrant) with the other lifecycle transitions: revocations triggered
    // from prompts must not interleave with an in-flight activation or folder change.
    return runExclusive(() => applyTrustDecisionInternal(trusted, subjects, options));
}

async function applyTrustDecisionInternal(trusted: boolean, subjects: string[], options?: { announceGate?: boolean }): Promise<void> {
    invalidateTrustDecisionCache();
    const workspaceFilePath = currentWorkspaceFilePath();
    const dirs = workspaceFilePath != null ? subjects.filter((subject) => subject !== workspaceFilePath) : subjects;
    if (trusted) {
        try {
            for (const dir of dirs) {
                TrustedConfigManager.add(FileManagement.getZoweDir(), dir);
            }
            if (workspaceFilePath != null && subjects.includes(workspaceFilePath)) {
                const trustedFiles = trustStorage?.get<string[]>(TRUSTED_WORKSPACE_FILES_KEY, []) ?? [];
                await trustStorage?.update(TRUSTED_WORKSPACE_FILES_KEY, [...new Set([...trustedFiles, workspaceFilePath])]);
            }
        } catch (err) {
            // TrustedConfigManager rejects relative paths and paths containing symbolic links
            Gui.errorMessage(
                vscode.l10n.t({
                    message: "Unable to mark directory as trusted: {0}",
                    args: [err instanceof Error ? err.message : String(err)],
                    comment: ["Error message"],
                })
            );
            return;
        }
        const remaining = await getTrustDecisionSet();
        if (remaining.all.length > 0) {
            if (!hasNewUntrustedSubjects(remaining.all)) {
                // Everything still untrusted was already declined in this session (e.g. an
                // ancestor config source): an unrelated change (a secondary folder added)
                // must not re-raise the prompt for the same declined locations.
                ZoweLogger.debug(`Remaining untrusted locations were all previously declined: ${remaining.all.join(",")}`);
                await setWorkspaceTrustState("untrusted");
                return;
            }
            // Locations appeared after the prompt was shown: they were not part of the consent.
            ZoweLogger.info(`Locations still require a trust decision: ${remaining.all.join(",")}`);
            await setWorkspaceTrustState("pending");
            runDetached(() => showTrustNotification(remaining));
            return;
        }
        if (isSessionActive()) {
            // A gated (but still registered) session resumes in place: the handler points the
            // profiles cache and watchers at the now-trusted project directory and re-reads
            // configuration. It runs BEFORE the trusted state is published so commands and
            // API clients reopen only once the transition succeeded; extenders are notified
            // afterwards so their refreshes never hit a still-closed gate. No window reload.
            try {
                await trustResumeHandler?.();
            } catch (err) {
                ZoweLogger.error(`Resume after trust failed: ${err instanceof Error ? err.message : String(err)}`);
                await setWorkspaceTrustState("pending");
                runDetached(async () => {
                    const retryButton: vscode.MessageItem = { title: vscode.l10n.t("Retry") };
                    const choice = await Gui.errorMessage(
                        vscode.l10n.t({
                            message: "Zowe Explorer could not resume after trust was granted: {0}",
                            args: [err instanceof Error ? err.message : String(err)],
                            comment: ["Error message"],
                        }),
                        { items: [retryButton] }
                    );
                    if (choice === retryButton) {
                        // Trust is already persisted, so this recomputes an empty decision
                        // set and simply re-runs the resume transition.
                        await applyTrustDecision(true, []);
                    }
                });
                return;
            }
            // Confirm the resumed root is still the effective one: the folder set can change
            // while the retarget awaited (the folder listener queues behind this lock and
            // will re-evaluate), and trust must not be published for a stale root.
            invalidateTrustDecisionCache();
            if (getEffectiveProjectDir() !== getApprovedProjectDir()) {
                ZoweLogger.info("The effective project directory changed during resume; the session stays gated for re-evaluation.");
                await setWorkspaceTrustState("pending");
                return;
            }
            await setWorkspaceTrustState("trusted");
            trustResumedNotifier?.();
        } else {
            await setWorkspaceTrustState("trusted");
            await completeDeferredActivation();
        }
    } else {
        declinedSubjects = new Set((await getTrustDecisionSet()).all);
        ZoweLogger.warn(
            `The user declined to trust the following directories: ${dirs.join(",")}. Zowe Explorer functionality will not be available.`
        );
        await setWorkspaceTrustState("untrusted");
        // A running session is NOT torn down: everything stays registered but gated — the
        // contexts above disable contributed commands, the invocation-time API proxies block
        // mainframe operations, the tree views return to the untrusted welcome state (the
        // providers keep their session nodes but serve no root children), and profile reads
        // keep using the last trusted project directory (the profiles cache cwd never
        // retargets while untrusted). Granting trust again resumes in place with no reload.
        if (isSessionActive() && options?.announceGate !== false) {
            // Announce the gate once, up front, instead of waiting for the first blocked
            // operation to raise it (notifyZoweNotStarted stays once-per-decision either way).
            // Suppressed for revocation: the user just confirmed it in the revoke modal, and
            // the first blocked operation still re-raises the notification if needed.
            runDetached(() => notifyZoweNotStarted());
        }
    }
}

/**
 * Non-modal counterpart of {@link raiseTrustPrompt}: a toast that announces the pending
 * decision without blocking the window. The toast never GRANTS trust: granting requires the
 * modal, which lists every location in full — "Review Trust" opens it. Declining is offered
 * directly (it needs no informed consent). Dismissing the toast leaves the current state
 * unchanged — the banner in the Zowe tree views remains as the persistent affordance.
 */
export async function showTrustNotification(decisionSet: TrustDecisionSet): Promise<void> {
    const choice = await Gui.warningMessage(
        vscode.l10n.t({
            message:
                "{0} location(s) require a trust decision before Zowe Explorer can start " +
                "(workspace folders and any directories supplying Zowe team configuration).",
            args: [decisionSet.all.length],
            comment: ["Number of locations requiring a trust decision"],
        }),
        { items: [TRUST_TOAST_REVIEW_BUTTON, TRUST_PROMPT_DONT_TRUST_BUTTON] }
    );
    if (choice === TRUST_TOAST_REVIEW_BUTTON) {
        await reviewWorkspaceTrust();
        return;
    }
    if (choice === TRUST_PROMPT_DONT_TRUST_BUTTON) {
        await applyPromptChoice(false, decisionSet.all);
    }
}

/**
 * Applies a choice from a prompt that may have been answered after the folder set changed
 * (the toast can sit unanswered while folders are added or trusted through the tree banner).
 * Trust is granted only for folders that were shown in the prompt and are still untrusted;
 * {@link applyTrustDecision} re-prompts for any folders added since. Declining applies to
 * every currently untrusted folder (fail closed).
 */
async function applyPromptChoice(trusted: boolean, shownDirs: string[]): Promise<void> {
    const currentUntrustedDirs = (await getTrustDecisionSet()).all;
    if (trusted) {
        await applyTrustDecision(
            true,
            shownDirs.filter((dir) => currentUntrustedDirs.includes(dir))
        );
    } else if (currentUntrustedDirs.length === 0) {
        // Everything became trusted while the prompt was open; make sure any deferred
        // activation still completes.
        await applyTrustDecision(true, []);
    } else {
        await applyTrustDecision(false, currentUntrustedDirs);
    }
}

/**
 * Modal dialog listing the untrusted directories in full. Only shown on an explicit user
 * gesture (the "Review" button on the toast, the tree banner link, or the command palette),
 * never unprompted. Returns the selected button without applying it.
 */
export async function raiseTrustPrompt(decisionSet: TrustDecisionSet): Promise<vscode.MessageItem | undefined> {
    const message =
        decisionSet.ancestors.length > 0
            ? vscode.l10n.t({
                  message:
                      "Do you trust the authors of the files in these folders?\n\n{0}\n\n" +
                      "Zowe team configuration will also load from:\n\n{1}\n\n" +
                      "Trusting allows files in all of these locations, now and in the future, to:\n\n" +
                      "    •  Change Zowe Explorer settings\n" +
                      "    •  Define mainframe connections\n\n" +
                      "Zowe Explorer requires trust for all listed locations. If you select '{2}', it stays disabled for this session.",
                  args: [
                      decisionSet.workspace.length > 0 ? decisionSet.workspace.join("\n") : vscode.l10n.t("(no untrusted workspace folders)"),
                      decisionSet.ancestors.join("\n"),
                      TRUST_PROMPT_DONT_TRUST_BUTTON.title,
                  ],
                  comment: ["List of untrusted directories", "List of ancestor config directories", "'Don't trust' button text"],
              })
            : vscode.l10n.t({
                  message:
                      "Do you trust the authors of the files in these folders?\n\n{0}\n\n" +
                      "Trusting allows files in these folders, now and in the future, to:\n\n" +
                      "    •  Change Zowe Explorer settings\n" +
                      "    •  Define mainframe connections\n\n" +
                      "If you select '{1}', Zowe Explorer stays disabled for this session.",
                  args: [decisionSet.workspace.join("\n"), TRUST_PROMPT_DONT_TRUST_BUTTON.title],
                  comment: ["List of untrusted directories", "'Don't trust' button text"],
              });
    return Gui.warningMessage(message, {
        items: TRUST_PROMPT_BUTTONS,
        vsCodeOpts: {
            modal: true,
            detail: vscode.l10n.t("Trust decisions are stored in Zowe's global settings."),
        },
    });
}

/** Handler for the zowe.reviewWorkspaceTrust command (tree banner link and command palette). */
export async function reviewWorkspaceTrust(): Promise<void> {
    // A review re-opens every trust decision: ancestor-config directories declined earlier
    // in this session are re-prompted on the next configuration read.
    resetAncestorDecisions();
    const decisionSet = await getTrustDecisionSet();
    if (decisionSet.all.length === 0) {
        if (currentTrustState !== "trusted") {
            // The last untrusted folder was removed while restricted: enable Zowe Explorer.
            await applyTrustDecision(true, []);
            return;
        }
        await reviewTrustedSubjects();
        return;
    }
    const result = await raiseTrustPrompt(decisionSet);
    // Cancel and Escape return undefined and follow the same path as "Don't Trust".
    await applyPromptChoice(result === TRUST_PROMPT_TRUST_BUTTON, decisionSet.all);
}

/**
 * Enter restricted mode: register empty tree data providers for the Zowe views so the
 * viewsWelcome banner renders, set a short message above each tree, and raise the non-modal
 * trust notification. Full activation is deferred until the user grants trust.
 */
export function enterRestrictedMode(
    context: vscode.ExtensionContext,
    deferredActivation: () => Promise<unknown>,
    decisionSet: TrustDecisionSet
): void {
    pendingActivation = deferredActivation;
    registerRestrictedViews(context);
    runDetached(() => showTrustNotification(decisionSet));
}

/**
 * Registers empty tree data providers for the Zowe views so the viewsWelcome content (the
 * explanation and "Enable Zowe Explorer" button) renders. Used at startup while the trust
 * decision is pending, and again after trust is revoked mid-session.
 */
export function registerRestrictedViews(context: vscode.ExtensionContext): void {
    const emptyProvider: vscode.TreeDataProvider<vscode.TreeItem> = {
        getChildren: () => [],
        getTreeItem: (item: vscode.TreeItem) => item,
    };
    for (const viewId of ZOWE_TREE_VIEW_IDS) {
        // Deliberately no TreeView.message here: setting a message suppresses the viewsWelcome
        // content (microsoft/vscode#193435), which carries the explanation and the
        // "Enable Zowe Explorer" button for these empty views.
        const view = vscode.window.createTreeView(viewId, { treeDataProvider: emptyProvider });
        restrictedViews.push(view);
        context.subscriptions.push(view);
    }
}

/** Dispose the restricted-mode views and run the deferred activation, if any. */
async function completeDeferredActivation(): Promise<void> {
    await runExclusive(async () => {
        if (pendingActivation != null) {
            for (const view of restrictedViews) {
                view.dispose();
            }
            restrictedViews = [];
            const run = pendingActivation;
            pendingActivation = undefined;
            try {
                await run();
                // The deferred activation succeeded: the profiles cache is upgraded and the
                // providers are registered, so the extender trust event can be published now.
                if (currentTrustState === "trusted") {
                    publishTrustToExtenders(true);
                }
            } catch (err) {
                // Activation failed after trust was granted: return to a recoverable
                // restricted state instead of a session that is marked active but empty.
                ZoweLogger.error(`Activation after trust failed: ${err instanceof Error ? err.message : String(err)}`);
                // Roll back whatever the failed attempt registered (providers, commands,
                // session flag) so a retry does not fail on duplicate registrations.
                try {
                    await sessionTeardownHandler?.();
                } catch (teardownErr) {
                    ZoweLogger.warn(`Rollback after failed activation: ${teardownErr instanceof Error ? teardownErr.message : String(teardownErr)}`);
                }
                setSessionState("inactive");
                pendingActivation = run;
                await setWorkspaceTrustState("pending");
                if (trustContext != null) {
                    registerRestrictedViews(trustContext);
                }
                Gui.errorMessage(
                    vscode.l10n.t({
                        message: "Zowe Explorer failed to start after trust was granted: {0}",
                        args: [err instanceof Error ? err.message : String(err)],
                        comment: ["Error message"],
                    })
                );
            }
        }
    });
}

// Per-session decisions for ancestor config directories, deduplicating concurrent reads
// (declines are remembered for the session; accepts persist via TrustedConfigManager).
const ancestorDirDecisions = new Map<string, Promise<boolean>>();

/**
 * SDK trust callback: invoked by Imperative when its upward search for team configuration
 * reaches a config file in a directory that is not on the trusted list. Prompts once per
 * directory per session; trusting persists the directory, declining skips that config layer
 * while the rest of the session keeps working with the trusted workspace configuration.
 */
export function promptForUntrustedConfigDir(dirPath: string): Promise<boolean> {
    const dir = canonicalPath(dirPath);
    if (!WorkspaceTrustFlag.isTrusted) {
        // Fail closed with no modal while the session is gated: configuration reads during a
        // pending or declined decision must not offer a side-channel trust grant — the
        // combined trust flow is the only consent surface until the session is trusted again.
        ZoweLogger.debug(`Trust prompt suppressed while the session is gated: ${dir}`);
        return Promise.resolve(false);
    }
    if (getEffectiveProjectDir() === dir) {
        // The effective project root itself lost trust (e.g. revoked through the CLI while
        // this session was running). That is a workspace trust decision, not an ancestor
        // config source: route it through the normal combined flow instead of mislabeling it
        // as "a folder outside the trusted workspace folders".
        ZoweLogger.warn(`The project directory is no longer trusted; re-raising the workspace trust decision: ${dir}`);
        runDetached(() =>
            runExclusive(async () => {
                invalidateTrustDecisionCache();
                const decisionSet = await getTrustDecisionSet();
                if (decisionSet.all.length > 0 && currentTrustState === "trusted") {
                    await setWorkspaceTrustState("pending");
                    runDetached(() => showTrustNotification(decisionSet));
                }
            })
        );
        return Promise.resolve(false);
    }
    let decision = ancestorDirDecisions.get(dir);
    if (decision == null) {
        decision = (async (): Promise<boolean> => {
            const trustButton = vscode.l10n.t("Trust");
            const choice = await Gui.warningMessage(
                vscode.l10n.t({
                    message:
                        "A Zowe team configuration was found in a folder outside the trusted workspace folders:\n\n{0}\n\n" +
                        "Its files can define mainframe connections. Zowe Explorer requires trust for every configuration source; " +
                        "declining disables Zowe Explorer for this session.",
                    args: [dir],
                    comment: ["Directory path"],
                }),
                { items: [trustButton], vsCodeOpts: { modal: true } }
            );
            if (choice === trustButton) {
                try {
                    TrustedConfigManager.add(FileManagement.getZoweDir(), dir);
                } catch (err) {
                    ZoweLogger.warn(`Unable to persist trust for ${dir}: ${err instanceof Error ? err.message : String(err)}`);
                }
                return true;
            }
            ZoweLogger.warn(`Declined team configuration from untrusted directory: ${dir}`);
            if (isSessionActive()) {
                // Zowe Explorer requires complete trust for every configuration source; a
                // declined source that appears mid-session disables the extension. Detached:
                // this runs inside a config read that may hold the lifecycle lock, and the
                // revocation must queue behind that transition, not interleave with it.
                runDetached(() => applyTrustDecision(false, []));
            }
            return false;
        })();
        ancestorDirDecisions.set(dir, decision);
    }
    return decision;
}

/**
 * Trust management for a fully trusted workspace: offers to keep or revoke the current
 * decisions, then re-reads configuration so that team config in untrusted ancestor
 * directories is prompted for again. Declining a configuration source that appears
 * mid-session disables Zowe Explorer (complete-trust policy).
 */
async function reviewTrustedSubjects(): Promise<void> {
    const subjects = getAllTrustSubjects();
    const keepButton: vscode.MessageItem = { title: vscode.l10n.t("Keep Trusting"), isCloseAffordance: true };
    const revokeButton: vscode.MessageItem = { title: vscode.l10n.t("Revoke Trust") };
    const choice =
        subjects.length === 0
            ? keepButton
            : await Gui.warningMessage(
                  vscode.l10n.t({
                      message:
                          "Zowe Explorer currently trusts:\n\n{0}\n\n" +
                          "Revoking trust disables Zowe Explorer until you enable it again from the Zowe views or by running " +
                          "'Zowe Explorer: Review Folder Trust'.",
                      args: [subjects.join("\n")],
                      comment: ["List of trusted folders and workspace files"],
                  }),
                  { items: [keepButton, revokeButton], vsCodeOpts: { modal: true } }
              );
    if (choice === revokeButton) {
        // One lock scope for the whole revocation: no other transition may observe the
        // untrusted state with the old approved root (and an un-downgraded cache) still set.
        await runExclusive(async () => {
            const workspaceFilePath = currentWorkspaceFilePath();
            const failedRemovals: string[] = [];
            for (const subject of subjects) {
                if (subject === workspaceFilePath) {
                    const trustedFiles = trustStorage?.get<string[]>(TRUSTED_WORKSPACE_FILES_KEY, []) ?? [];
                    await trustStorage?.update(
                        TRUSTED_WORKSPACE_FILES_KEY,
                        trustedFiles.filter((file) => file !== subject)
                    );
                } else {
                    try {
                        TrustedConfigManager.remove(FileManagement.getZoweDir(), subject);
                    } catch (err) {
                        failedRemovals.push(subject);
                        ZoweLogger.warn(`Unable to remove trusted directory ${subject}: ${err instanceof Error ? err.message : String(err)}`);
                    }
                }
            }
            if (failedRemovals.length > 0) {
                // The local gate still closes below, but a failed trust-store write means the
                // location stays trusted for OTHER windows and Zowe clients: say so and retry.
                notifyFailedRevocations(failedRemovals);
            }
            // No up-front gate announcement: the user just confirmed this in the revoke modal.
            await applyTrustDecision(false, subjects, { announceGate: false });
            // Unlike declining a NEW root (where the last trusted root stays valid), revocation
            // targets the root currently being served: stop serving it, including profiles and
            // secure fields already loaded into memory.
            setApprovedProjectDir(undefined);
            try {
                await trustRevokeHandler?.();
            } catch (err) {
                ZoweLogger.error(`Cache downgrade after revocation failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        });
        return;
    }
    // Kept: re-read configuration so untrusted ancestor config directories prompt again.
    try {
        await Constants.PROFILES_CACHE?.refresh();
    } catch (err) {
        ZoweLogger.warn(`Trust review refresh failed: ${err instanceof Error ? err.message : String(err)}`);
    }
}

/**
 * Surfaces trust-store write failures from a revocation: the current window gates either
 * way, but a directory that could not be removed from trustedProjectDirs would silently
 * re-enable a later window (and other Zowe clients). Offers a retry per failure.
 */
function notifyFailedRevocations(failedDirs: string[]): void {
    runDetached(async () => {
        const retryButton: vscode.MessageItem = { title: vscode.l10n.t("Retry") };
        const choice = await Gui.errorMessage(
            vscode.l10n.t({
                message:
                    "Trust could not be revoked for: {0}. Until this succeeds, these locations stay trusted for new windows and other Zowe clients.",
                args: [failedDirs.join(", ")],
                comment: ["List of directories"],
            }),
            { items: [retryButton] }
        );
        if (choice !== retryButton) {
            return;
        }
        const stillFailing: string[] = [];
        for (const dir of failedDirs) {
            try {
                TrustedConfigManager.remove(FileManagement.getZoweDir(), dir);
            } catch (err) {
                stillFailing.push(dir);
                ZoweLogger.warn(`Unable to remove trusted directory ${dir}: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        if (stillFailing.length > 0) {
            notifyFailedRevocations(stillFailing);
        }
    });
}

/** Clears per-session ancestor-config decisions so a trust review can re-prompt them. */
export function resetAncestorDecisions(): void {
    ancestorDirDecisions.clear();
}

/**
 * The effective trust subjects regardless of trust state: the project directory that can
 * actually supply configuration, plus the saved workspace file. Secondary workspace folders
 * are NOT listed (they were never subjects), and ancestor config directories are deliberately
 * excluded: trustedProjectDirs is shared with the CLI and other workspaces, so revoking
 * entries irrelevant to this session could break other clients.
 */
function getAllTrustSubjects(): string[] {
    const candidates: string[] = [];
    const projectDir = getEffectiveProjectDir();
    if (projectDir != null) {
        candidates.push(projectDir);
    }
    const filePath = currentWorkspaceFilePath();
    if (filePath != null) {
        candidates.push(filePath);
    }
    return [...new Set(candidates)];
}
