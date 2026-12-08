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
import { createHash } from "crypto";
import { FileManagement, Gui, TrustPendingError, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { TrustedConfigManager } from "@zowe/imperative";
import { ZoweLogger } from "../tools/ZoweLogger";
import { WorkspaceTrustFlag } from "./WorkspaceTrustFlag";
import { Constants } from "./Constants";

/**
 * "pending" covers an unanswered decision or a transition that must finish before access
 * can reopen. "untrusted" records a decline or revocation. Both states show the same banner.
 *
 * A session that loses trust after it started is "gated": it stays loaded, but commands, API
 * calls and profile reads are blocked until trust is granted again. A change of project
 * sets "reloadRequired", which lasts for the rest of this host's lifetime.
 * See the [workspace trust lifecycle](../../../../docs/ARCHITECTURE.md#workspace-trust-lifecycle)
 * for the order of activation, resume, revocation, and extender notifications.
 */
export type WorkspaceTrustState = "trusted" | "untrusted" | "pending" | "reloadRequired";

export const TRUST_PROMPT_TRUST_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Trust") };
export const TRUST_PROMPT_DONT_TRUST_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Don't Trust") };
// VS Code defaults to the first regular button and supplies Cancel separately.
export const TRUST_PROMPT_BUTTONS: vscode.MessageItem[] = [TRUST_PROMPT_DONT_TRUST_BUTTON, TRUST_PROMPT_TRUST_BUTTON];
export const TRUST_TOAST_REVIEW_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Review Trust") };
const TRUST_TOAST_IGNORE_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Ignore") };

export const REVIEW_TRUST_COMMAND = "zowe.reviewWorkspaceTrust";
const GLOBAL_TRUST_SETTING = "zowe.security.allowUntrustedDirectories";
// Imperative reads this environment variable independently during discovery and layer access.
let environmentOverride: { previous: string | undefined } | undefined;
let trustSettingRevision = 0;
const WORKSPACE_TRUST_STATE_CONTEXT = "zowe.workspaceTrustState";
const WORKSPACE_TRUSTED_CONTEXT = "zowe.workspaceTrusted";
const ZOWE_TREE_VIEW_IDS = ["zowe.ds.explorer", "zowe.uss.explorer", "zowe.jobs.explorer"];

// The project folder this extension host started with (`dir` is undefined if there was none).
// Set once by pinStartupProject; any later change means "reloadRequired".
let startupProject: { dir: string | undefined } | undefined;
let currentTrustState: WorkspaceTrustState | undefined;
let trustContext: vscode.ExtensionContext | undefined;
let declinedSubjects = new Set<string>();
const TRUSTED_WORKSPACE_FILES_KEY = "zowe.trustedWorkspaceFiles";

/** Stores the extension context, used to record trusted workspace files and to show the restricted views again if activation fails. */
export function initializeWorkspaceTrust(context: vscode.ExtensionContext): void {
    trustContext = context;
    startupProject = undefined;
    currentTrustState = undefined;
}

// Trust transitions (activation, resume, revocation, folder changes) run one at a time, so a
// folder change can't arrive halfway through activation, for example.
let lifecycleChain: Promise<unknown> = Promise.resolve();
const lifecycleContext = new AsyncLocalStorage<boolean>();

// Trust dialogs are shown one at a time, so two can never stack (e.g. a parent-folder prompt
// or the reload offer arriving while the trust dialog is open waits its turn).
let modalChain: Promise<unknown> = Promise.resolve();

function showTrustModal<T>(show: () => Thenable<T>): Promise<T> {
    const next = modalChain.then(show, show);
    modalChain = next.catch(() => undefined);
    return next;
}

/**
 * Starts work such as prompts and notifications without waiting for it, outside the lifecycle
 * lock. Use this for anything started inside a transition: async work started there counts as
 * "inside" the lock (AsyncLocalStorage), so a toast answered minutes later would otherwise skip
 * the queue and run alongside whatever transition holds the lock then.
 */
export function runDetached(task: () => Promise<unknown>): void {
    void lifecycleContext.exit(() =>
        task().catch((err) => ZoweLogger.error(`Detached trust task failed: ${err instanceof Error ? err.message : String(err)}`))
    );
}

/**
 * Runs a trust transition after earlier ones finish. A call made from inside a running
 * transition runs immediately instead of queueing behind itself, which would deadlock (e.g.
 * granting trust completes the deferred activation, which also takes the lock).
 */
export function runExclusive<T>(task: () => Promise<T>): Promise<T> {
    if (lifecycleContext.getStore() === true) {
        return task();
    }
    const wrapped = (): Promise<T> => lifecycleContext.run(true, task);
    const next = lifecycleChain.then(wrapped, wrapped);
    lifecycleChain = next.catch(() => undefined);
    return next;
}

/** Everything a single trust decision must cover. */
export interface TrustDecisionSet {
    /** The untrusted project folder and saved workspace file. */
    workspace: string[];
    /** The saved file in this decision, so a later workspace change cannot turn it into an SDK directory. */
    workspaceFile?: string;
    /** Untrusted parent directories that team configuration would load from. */
    ancestors: string[];
    /** Both lists combined. Zowe Explorer needs trust for all of it. */
    all: string[];
}

let ancestorConfigDiscovery: (() => Promise<string[]>) | undefined;

/** Sets how parent directories with team configuration are found (provided by extension.ts). */
export function setAncestorConfigDiscovery(discovery?: () => Promise<string[]>): void {
    ancestorConfigDiscovery = discovery;
}

// One user decision recomputes the set several times, and each pass scans for config files,
// so the result is cached briefly.
let cachedDecisionSet: { at: number; value: TrustDecisionSet } | undefined;
const DECISION_CACHE_TTL_MS = 2000;

/** Clears the cached decision set after trust or the folders change. */
export function invalidateTrustDecisionCache(): void {
    cachedDecisionSet = undefined;
}

/**
 * Lists everything the trust prompt must show: untrusted workspace locations, plus untrusted
 * parent directories that team configuration would load from.
 */
export async function getTrustDecisionSet(): Promise<TrustDecisionSet> {
    if (cachedDecisionSet != null && Date.now() - cachedDecisionSet.at < DECISION_CACHE_TTL_MS) {
        return cachedDecisionSet.value;
    }
    const { workspace, workspaceFile } = getUntrustedWorkspaceLocations();
    let ancestors: string[] = [];
    if (ancestorConfigDiscovery != null) {
        try {
            // The SDK reports every untrusted config it skipped on its upward search, including
            // ones a closer config would override. Asking about a few extra directories is
            // fine; missing one is not.
            ancestors = [...new Set((await ancestorConfigDiscovery()).map(canonicalPath))].filter(
                (dir) => !workspace.includes(dir) && !TrustedConfigManager.isDirTrustedWithoutPrompt(dir, FileManagement.getZoweDir())
            );
        } catch (err) {
            // A failed scan counts as "none found" on purpose: every config read still checks
            // each file and asks before using an untrusted parent folder.
            ZoweLogger.warn(`Ancestor config discovery failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    const value: TrustDecisionSet = { workspace, workspaceFile, ancestors, all: [...workspace, ...ancestors] };
    cachedDecisionSet = { at: Date.now(), value };
    return value;
}

/** True if any of `subjects` wasn't already declined this session. */
export function hasNewUntrustedSubjects(subjects: string[]): boolean {
    return subjects.some((subject) => !declinedSubjects.has(subject));
}
let sessionTeardownHandler: (() => Promise<void>) | undefined;
let trustResumeHandler: ((projectDir: string | undefined) => Promise<void>) | undefined;
let trustResumedNotifier: (() => void) | undefined;
let trustRevokeHandler: (() => Promise<void>) | undefined;

/** Sets the cleanup that undoes a failed activation. */
export function setSessionTeardownHandler(handler: (() => Promise<void>) | undefined): void {
    sessionTeardownHandler = handler;
}

/**
 * Sets the action that brings a gated session back once trust is granted (it points profiles
 * and the config watcher at `projectDir`, the project folder the trust check covered). It runs
 * before the trusted state is set, so commands and API clients reopen only if it succeeds; if it
 * fails, the session stays gated.
 */
export function setTrustResumeHandler(handler: ((projectDir: string | undefined) => Promise<void>) | undefined): void {
    trustResumeHandler = handler;
}

/** Sets the extender notification sent after a successful resume, so listeners that refresh profiles don't hit the gate. */
export function setTrustResumedNotifier(notifier: (() => void) | undefined): void {
    trustResumedNotifier = notifier;
}

/**
 * Sets the action run when the user revokes trust in the project. It stops using that folder's
 * configuration, including credentials already loaded into memory.
 */
export function setTrustRevokeHandler(handler: (() => Promise<void>) | undefined): void {
    trustRevokeHandler = handler;
}

// Refreshes the Zowe trees when the trust state changes (set by extension.ts). While gated,
// the trees show the same "Enable Zowe Explorer" welcome content as an untrusted startup. The
// providers keep their sessions, so the trees come back on resume without a reload.
let treeVisibilityRefresher: (() => void) | undefined;

export function setTreeVisibilityRefresher(refresher: (() => void) | undefined): void {
    treeVisibilityRefresher = refresher;
}

/**
 * The project folder whose configuration Zowe Explorer is using. Configuration is read from
 * this folder (or none) instead of the current workspace root, so a folder that isn't trusted
 * yet can never supply configuration. Cleared when the user revokes trust in it.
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
export function hasSessionStarted(): boolean {
    return sessionState !== "inactive";
}

export function isSessionReady(): boolean {
    return sessionState === "active" && WorkspaceTrustFlag.isTrusted;
}

export function setSessionState(state: SessionState): void {
    sessionState = state;
}

let restrictedViews: vscode.Disposable[] = [];
// Gets the project folder the trust check covered, so activation uses that folder and not one
// that became the project folder afterwards.
let pendingActivation: ((projectDir: string | undefined) => Promise<unknown>) | undefined;

export function getWorkspaceTrustState(): WorkspaceTrustState | undefined {
    return currentTrustState;
}

let notifiedBlockedAccess = false;

// Extender event (IApiExplorerExtender.onDidChangeWorkspaceTrust). Fires only when the
// trusted/untrusted value changes; "pending" and "untrusted" both count as untrusted.
const trustChangeEmitter = new vscode.EventEmitter<boolean>();
export const onDidChangeWorkspaceTrust = trustChangeEmitter.event;

/**
 * Creates the error thrown by Zowe Explorer features while trust is pending or declined. Also
 * shows a one-time notification, so the user learns why other extensions are failing even if
 * those extensions hide the error.
 */
export function blockedFeatureError(member: string): Error {
    runDetached(() => notifyZoweNotStarted());
    return createBlockedFeatureError(member);
}

/** Same as {@link blockedFeatureError}, without the notification, for callers that tell the user themselves. */
export function createBlockedFeatureError(member: string): Error {
    if (currentTrustState === "reloadRequired") {
        return new TrustPendingError(projectReloadMessage());
    }
    const message = vscode.l10n.t({
        message: "{0} is unavailable because Zowe Explorer is disabled. To enable it, run 'Zowe Explorer: Review Folder Trust'.",
        args: [member],
        comment: ["Name of the unavailable feature or API member"],
    });
    return new TrustPendingError(message);
}

/** Error for a blocked extender API member, with the same one-time notification. */
export function blockedApiMemberError(memberName: string): Error {
    if (currentTrustState === "reloadRequired") {
        return createBlockedFeatureError(memberName);
    }
    runDetached(() => notifyZoweNotStarted());
    const message = vscode.l10n.t({
        message:
            "Zowe Explorer API member '{0}' is unavailable because Zowe Explorer is disabled. To enable it, run 'Zowe Explorer: Review Folder Trust'.",
        args: [memberName],
        comment: ["API member name"],
    });
    return new TrustPendingError(message);
}

async function notifyZoweNotStarted(): Promise<void> {
    if (notifiedBlockedAccess || currentTrustState === "trusted" || currentTrustState === "reloadRequired") {
        return;
    }
    notifiedBlockedAccess = true;
    const message = hasSessionStarted()
        ? vscode.l10n.t("Zowe Explorer is disabled until you review folder trust in this workspace.")
        : vscode.l10n.t("An extension tried to use Zowe Explorer, but Zowe Explorer is disabled until you review folder trust in this workspace.");
    const choice = await Gui.warningMessage(message, { items: [TRUST_TOAST_REVIEW_BUTTON] });
    if (choice === TRUST_TOAST_REVIEW_BUTTON) {
        await reviewWorkspaceTrust();
    }
}

// The trust value extenders were last told about. Kept separate from the flag because at
// startup the flag must turn true before the deferred activation runs (activation reads it),
// but extenders are told only once activation succeeds, so they never see a half-started session.
let lastPublishedTrust = false;

function publishTrustToExtenders(effectiveTrusted: boolean): void {
    if (effectiveTrusted === lastPublishedTrust) {
        return;
    }
    lastPublishedTrust = effectiveTrusted;
    // Detached so listeners (other extensions' code) don't run inside the lifecycle lock.
    runDetached(() => Promise.resolve(trustChangeEmitter.fire(effectiveTrusted)));
}

// Counts how often trust was granted, so a stale action (a revocation retry) can tell it was superseded.
let trustGrants = 0;

/**
 * Sets the trust state and applies it to the flag, VS Code contexts, trees and extenders. This is
 * the only way Zowe Explorer becomes trusted, so it does the project check itself: "trusted" is
 * refused if the project folder changed (the host goes to "reloadRequired" instead). The check runs
 * before the flag turns on and again after every awaited context update. "reloadRequired" is final.
 *
 * Resolves to whether `state` is still the state in effect when it finishes. Callers that do more
 * work after setting "trusted" should stop when it's false.
 */
export async function setWorkspaceTrustState(state: WorkspaceTrustState): Promise<boolean> {
    if (currentTrustState === "reloadRequired" && state !== "reloadRequired") {
        return false;
    }
    // `state` is still current and, for "trusted", the project folder hasn't changed.
    const stillInEffect = (): boolean => currentTrustState === state && !(state === "trusted" && gateIfProjectChanged());
    if (state === "trusted" && gateIfProjectChanged()) {
        return false;
    }
    if (state !== currentTrustState) {
        notifiedBlockedAccess = false;
        if (state === "trusted") {
            trustGrants++;
        }
    }
    currentTrustState = state;
    // "pending" counts as untrusted for the flag and context that gate commands, views and extender APIs.
    const effectiveTrusted = state === "trusted";
    WorkspaceTrustFlag.set(effectiveTrusted);
    if (state === "trusted") {
        declinedSubjects = new Set<string>();
    }
    await vscode.commands.executeCommand("setContext", WORKSPACE_TRUST_STATE_CONTEXT, state);
    if (!stillInEffect()) {
        return false;
    }
    await vscode.commands.executeCommand("setContext", WORKSPACE_TRUSTED_CONTEXT, effectiveTrusted);
    if (!stillInEffect()) {
        return false;
    }
    if (hasSessionStarted()) {
        treeVisibilityRefresher?.();
    }
    // Tell extenders last, once everything above is consistent. If trust was just granted at
    // startup, wait: completeDeferredActivation tells them once activation succeeds.
    if (!(effectiveTrusted && pendingActivation != null)) {
        publishTrustToExtenders(effectiveTrusted);
    }
    return stillInEffect();
}

/**
 * Runs a "Zowe Explorer is ready" signal (extender trust event, resume notifier, activation
 * events) only if trusted and the project folder hasn't changed. Send every such signal through
 * here, including new ones.
 */
export function notifyWhenTrusted(signal: () => void): void {
    if (currentTrustState === "trusted" && !gateIfProjectChanged()) {
        signal();
    }
}

/**
 * Records the project folder this host started with. Must be called before activation's first
 * await, so a folder change during startup is still caught.
 */
export function pinStartupProject(): void {
    startupProject = { dir: getEffectiveProjectDir() };
}

/**
 * Returns true if the project folder differs from the one this host started with. On the first
 * such call it disables Zowe Explorer right away (without waiting for any running transition),
 * enters "reloadRequired" and offers a reload once; later calls just return true.
 */
export function gateIfProjectChanged(): boolean {
    if (currentTrustState === "reloadRequired") {
        return true;
    }
    if (startupProject == null || getEffectiveProjectDir() === startupProject.dir) {
        return false;
    }
    pendingActivation = undefined;
    const gated = setWorkspaceTrustState("reloadRequired");
    runDetached(async () => {
        await gated;
        await offerProjectReload();
    });
    return true;
}

function projectReloadMessage(): string {
    return vscode.l10n.t("The project folder changed. Reload the window to use Zowe Explorer in this workspace.");
}

async function offerProjectReload(): Promise<void> {
    const reload = vscode.l10n.t("Reload Window");
    const selection = await Gui.warningMessage(projectReloadMessage(), {
        items: [reload],
    });
    if (selection === reload) {
        await vscode.commands.executeCommand("workbench.action.reloadWindow");
    }
}

/**
 * Resolves symlinks in a path. The SDK's trusted list stores real paths and rejects paths
 * that contain symlinks (e.g. /tmp is really /private/tmp on macOS).
 */
function canonicalPath(fsPath: string): string {
    try {
        return FileManagement.getFullPath(fsPath);
    } catch (err) {
        return fsPath;
    }
}

/**
 * The project folder, if it isn't trusted.
 *
 * Only the project folder can supply configuration. Team config loads only from
 * `ZoweVsCodeExtension.workspaceRoot` (the first local folder that exists). Other workspace
 * folders can't supply any: a folder's .vscode/settings.json applies window-wide only in a
 * single-folder window, where it is the project folder anyway, and Zowe Explorer never reads
 * settings for a specific folder. TrustInvariants.unit.test.ts checks both. Virtual folders
 * (zowe-ds/zowe-uss) have no local config either.
 *
 * Saved workspace files are checked separately, see {@link getUntrustedWorkspaceFile}.
 */
export function getUntrustedDirs(): string[] {
    // Use the SDK's check so Zowe Explorer and the CLI agree, including the CI and
    // ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS overrides. Read fresh each time so decisions made
    // during the session count.
    const isDirTrusted = (dir: string): boolean => {
        try {
            return TrustedConfigManager.isDirTrustedWithoutPrompt(dir, FileManagement.getZoweDir());
        } catch (err) {
            // If the trust store can't be read, treat nothing as trusted.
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

/** Restore only the environment value supplied by this extension. */
function releaseEnvironmentOverride(): void {
    if (!environmentOverride) {
        return;
    }
    const key = TrustedConfigManager.ENV_ALLOW_UNTRUSTED;
    if (process.env[key] === "1") {
        if (environmentOverride.previous === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = environmentOverride.previous;
        }
    }
    environmentOverride = undefined;
}

function syncGlobalTrustSetting(): boolean {
    const enabled = vscode.workspace.getConfiguration().inspect<boolean>(GLOBAL_TRUST_SETTING)?.globalValue === true;
    if (enabled && trustChecksDisabledBy() == null) {
        const key = TrustedConfigManager.ENV_ALLOW_UNTRUSTED;
        environmentOverride = { previous: process.env[key] };
        process.env[key] = "1";
    } else if (!enabled && environmentOverride) {
        releaseEnvironmentOverride();
    } else {
        return false;
    }
    trustSettingRevision++;
    resetAncestorDecisions();
    invalidateTrustDecisionCache();
    return true;
}

async function applyGlobalTrustSetting(): Promise<void> {
    if (!syncGlobalTrustSetting() || gateIfProjectChanged()) {
        return;
    }
    const override = trustChecksDisabledBy();
    if (override != null) {
        ZoweLogger.warn(`Folder trust checks are off because ${override} is set.`);
        if (currentTrustState !== "trusted") {
            await applyTrustDecision(true, []);
        }
        return;
    }
    // Close access before checking the stored approvals, including parent configurations.
    await setWorkspaceTrustState("pending");
    if (hasSessionStarted()) {
        await discardProjectProfiles();
    }
    await applyTrustDecision(true, []);
}

/** Install before initial discovery; continue watching even while full activation is deferred. */
export function watchGlobalTrustSetting(): vscode.Disposable {
    let disposed = false;
    syncGlobalTrustSetting();
    const listener = vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(GLOBAL_TRUST_SETTING)) {
            runDetached(() =>
                runExclusive(async () => {
                    if (!disposed) {
                        await applyGlobalTrustSetting();
                    }
                })
            );
        }
    });
    return new vscode.Disposable(() => {
        disposed = true;
        listener.dispose();
        releaseEnvironmentOverride();
    });
}

/**
 * The setting or environment variable that turns off folder trust checks: CI (anything other
 * than empty, "false" or "0") or ZOWE_CONFIG_ALLOW_UNTRUSTED_DIRS ("1" or "true"). Same rules as
 * the SDK, which applies them to folders; Zowe Explorer applies them to workspace files too.
 */
export function trustChecksDisabledBy(): string | undefined {
    const ci = process.env.CI;
    if (ci && ci !== "false" && ci !== "0") {
        return "CI";
    }
    const allow = process.env[TrustedConfigManager.ENV_ALLOW_UNTRUSTED]?.toLowerCase();
    if (allow === "1" || allow === "true") {
        return environmentOverride ? GLOBAL_TRUST_SETTING : TrustedConfigManager.ENV_ALLOW_UNTRUSTED;
    }
    return undefined;
}

/** The project folder to name in log messages about the folder trust decision. */
export function trustLogWorkspace(): string {
    return getEffectiveProjectDir() ?? "(no local folder)";
}

/** Resolved path of the project folder (the first local workspace folder that exists), if any. */
export function getEffectiveProjectDir(): string | undefined {
    const projectDir = ZoweVsCodeExtension.workspaceRoot?.uri;
    return projectDir?.scheme === "file" ? canonicalPath(projectDir.fsPath) : undefined;
}

/** The saved workspace file as shown in the trust dialog and recorded in global state. */
function currentWorkspaceFileId(): string | undefined {
    const file = vscode.workspace.workspaceFile;
    if (file == null || file.scheme === "untitled") {
        return undefined;
    }
    if (file.scheme === "file") {
        return canonicalPath(file.fsPath); // Keep existing local approvals valid.
    }

    // A provider can use userinfo, a query or a fragment to identify the resource.
    // Keep those parts out of prompts and storage without sharing trust between resources.
    const authority = file.authority.slice(file.authority.lastIndexOf("@") + 1);
    const location = file.with({ authority, query: "", fragment: "" }).toString();
    if (authority === file.authority && !file.query && !file.fragment && authority === authority.toLowerCase()) {
        return location;
    }
    // URI serialization can also fold case in a provider's authority.
    const identity = JSON.stringify([file.scheme, file.authority, file.path, file.query, file.fragment]);
    return `${location}#${createHash("sha256").update(identity).digest("hex")}`;
}

function getTrustedWorkspaceFiles(): string[] {
    return trustContext?.globalState?.get<string[]>(TRUSTED_WORKSPACE_FILES_KEY, []) ?? [];
}

/**
 * The saved .code-workspace file, if the user hasn't trusted it.
 *
 * A workspace file can set Zowe settings and reopen zowe-ds/zowe-uss folders, which are read
 * with the user's credentials at startup. So it needs trust even when its folders are trusted.
 * Trust is stored per file in the extension's global state rather than in the SDK's trusted
 * list: the file isn't a team config location, and trusting its whole directory would grant too much.
 */
export function getUntrustedWorkspaceFile(): string | undefined {
    const fileId = currentWorkspaceFileId();
    if (fileId == null || trustChecksDisabledBy() != null) {
        return undefined;
    }
    return getTrustedWorkspaceFiles().includes(fileId) ? undefined : fileId;
}

function getUntrustedWorkspaceLocations(): Pick<TrustDecisionSet, "workspace" | "workspaceFile"> {
    const workspace = getUntrustedDirs();
    const workspaceFile = getUntrustedWorkspaceFile();
    if (workspaceFile != null) {
        workspace.push(workspaceFile);
    }
    return { workspace, workspaceFile };
}

/** All untrusted locations: the project folder and the saved workspace file. */
export function getUntrustedTrustSubjects(): string[] {
    return getUntrustedWorkspaceLocations().workspace;
}

/**
 * Saves and applies the user's decision for `subjects` (the locations they were shown).
 * Trusting enables Zowe Explorer only if nothing untrusted remains; otherwise the user is
 * asked about the rest. Declining leaves Zowe Explorer disabled, with the tree banner shown.
 */
export function applyTrustDecision(trusted: boolean, subjects: string[], options?: { announceGate?: boolean; reviewedFile?: string }): Promise<void> {
    // Runs as a lifecycle transition so it can't overlap activation or a folder change.
    return runExclusive(() => applyTrustDecisionInternal(trusted, subjects, options));
}

async function applyTrustDecisionInternal(
    trusted: boolean,
    subjects: string[],
    options?: { announceGate?: boolean; reviewedFile?: string }
): Promise<void> {
    if (gateIfProjectChanged()) {
        return;
    }
    invalidateTrustDecisionCache();
    const workspaceFileId = currentWorkspaceFileId();
    const dirs = subjects.filter((subject) => subject !== workspaceFileId && subject !== options?.reviewedFile);

    if (!trusted) {
        declinedSubjects = new Set((await getTrustDecisionSet()).all);
        ZoweLogger.warn(
            `Folder trust declined in workspace ${trustLogWorkspace()} for: ${dirs.join(",")}. Zowe Explorer is disabled until folder trust is reviewed.`
        );
        await setWorkspaceTrustState("untrusted");
        // A running session isn't torn down. It stays loaded but disabled: commands and API
        // calls are blocked and the trees show the welcome content. Trusting later resumes it
        // in place.
        if (hasSessionStarted() && options?.announceGate !== false) {
            // Tell the user now rather than at the first blocked operation. Skipped for
            // revocation, which the user just confirmed.
            runDetached(() => notifyZoweNotStarted());
        }
        return;
    }

    // 1. Save approval for the locations the user saw.
    try {
        for (const dir of dirs) {
            TrustedConfigManager.add(FileManagement.getZoweDir(), dir);
        }
        if (workspaceFileId != null && subjects.includes(workspaceFileId)) {
            const trustedFiles = new Set(getTrustedWorkspaceFiles());
            trustedFiles.add(workspaceFileId);
            await trustContext?.globalState?.update(TRUSTED_WORKSPACE_FILES_KEY, [...trustedFiles]);
        }
    } catch (err) {
        // TrustedConfigManager rejects relative paths and paths containing symbolic links
        Gui.errorMessage(
            vscode.l10n.t({
                message: "Couldn't trust this folder: {0}",
                args: [err instanceof Error ? err.message : String(err)],
                comment: ["Error message"],
            })
        );
        return;
    }

    // 2. Check what still needs approval. The project folder is noted first: discovery waits on
    // the file system, and a folder change meanwhile must not go unnoticed (see step 3).
    const checkedProjectDir = getEffectiveProjectDir();
    const remaining = await getTrustDecisionSet();
    if (gateIfProjectChanged()) {
        return;
    }
    if (remaining.all.length > 0) {
        if (!hasNewUntrustedSubjects(remaining.all)) {
            // Everything still untrusted was already declined this session. Don't ask
            // again just because something unrelated changed (e.g. a folder was added).
            ZoweLogger.debug(`Folders still untrusted in workspace ${trustLogWorkspace()} were all declined earlier: ${remaining.all.join(",")}`);
            await setWorkspaceTrustState("untrusted");
            return;
        }
        // New locations appeared after the prompt was shown, so the user hasn't agreed to them.
        ZoweLogger.info(`Folders still need a folder trust decision in workspace ${trustLogWorkspace()}: ${remaining.all.join(",")}`);
        await setWorkspaceTrustState("pending");
        runDetached(() => showTrustNotification());
        return;
    }

    // 3. Resume a running session, or start one. The order differs: a running session must
    // finish pointing at the trusted folder before it's marked trusted, while a first start is
    // marked trusted first so activation itself can read profiles.
    if (hasSessionStarted()) {
        await resumeSessionAfterTrust(checkedProjectDir);
        return;
    }
    // Refused (and gated) if the project folder changed, including during the context updates.
    if (!(await setWorkspaceTrustState("trusted"))) {
        return;
    }
    await completeDeferredActivation(checkedProjectDir);
}

/**
 * Brings a gated session back once trust is granted, without a reload. The resume must succeed
 * before the trusted state is set, so commands and API clients reopen only then. Runs inside the
 * lifecycle lock (called from applyTrustDecision).
 */
async function resumeSessionAfterTrust(checkedProjectDir: string | undefined): Promise<void> {
    try {
        await trustResumeHandler?.(checkedProjectDir);
    } catch (err) {
        ZoweLogger.error(`Resume after trust failed: ${err instanceof Error ? err.message : String(err)}`);
        await setWorkspaceTrustState("pending");
        runDetached(async () => {
            const retryButton: vscode.MessageItem = { title: vscode.l10n.t("Retry") };
            const choice = await Gui.errorMessage(
                vscode.l10n.t({
                    message: "Zowe Explorer couldn't resume after you granted trust: {0}",
                    args: [err instanceof Error ? err.message : String(err)],
                    comment: ["Error message"],
                }),
                { items: [retryButton] }
            );
            if (choice === retryButton) {
                // Trust is already saved, so this just runs the resume again. Through the
                // public entry point, so it waits its turn behind other transitions.
                await applyTrustDecision(true, []);
            }
        });
        return;
    }
    invalidateTrustDecisionCache();
    // Refused (and gated) if the project folder changed during the resume.
    if (await setWorkspaceTrustState("trusted")) {
        notifyWhenTrusted(() => trustResumedNotifier?.());
    }
}

/**
 * Toast saying a trust decision is needed, without blocking the window. "Review Trust" opens
 * the dialog that lists every folder. "Ignore" closes the toast and leaves the decision
 * pending; the tree banner stays so the user can decide later.
 */
export async function showTrustNotification(): Promise<void> {
    // A changed project gets the reload offer instead (shown once when it was detected).
    if (currentTrustState === "reloadRequired") {
        return;
    }
    const choice = await Gui.warningMessage(vscode.l10n.t("Zowe Explorer is disabled until you review folder trust in this workspace."), {
        items: [TRUST_TOAST_REVIEW_BUTTON, TRUST_TOAST_IGNORE_BUTTON],
    });
    if (choice === TRUST_TOAST_REVIEW_BUTTON) {
        await reviewWorkspaceTrust();
    }
}

/**
 * After the user trusts folders, offers a window reload in a dialog: extensions that use Zowe
 * Explorer and started before trust was granted may not recover on their own. "Reload" comes
 * first so it is the default button. VS Code supplies a separate Cancel action.
 */
async function offerReloadAfterTrust(): Promise<void> {
    const dontReloadButton: vscode.MessageItem = { title: vscode.l10n.t("Don't Reload") };
    const reloadButton: vscode.MessageItem = { title: vscode.l10n.t("Reload") };
    const choice = await showTrustModal(() =>
        Gui.infoMessage(vscode.l10n.t("Some Zowe Explorer extensions may require reloading after trust. Reload?"), {
            items: [reloadButton, dontReloadButton],
            vsCodeOpts: { modal: true },
        })
    );
    if (choice === reloadButton) {
        await vscode.commands.executeCommand("workbench.action.reloadWindow");
    }
}

/**
 * Applies the dialog's answer, which may come after the untrusted list changed. Trust is granted
 * only for locations that were shown and are still untrusted; anything new is asked about
 * separately. Declining applies to everything currently untrusted.
 */
async function applyPromptChoice(trusted: boolean, shown: TrustDecisionSet): Promise<void> {
    const currentUntrustedDirs = (await getTrustDecisionSet()).all;
    if (trusted) {
        await applyTrustDecision(
            true,
            shown.all.filter((subject) => currentUntrustedDirs.includes(subject)),
            { reviewedFile: shown.workspaceFile }
        );
        // Only once Zowe Explorer actually started or resumed (not if more folders still need a decision).
        if (currentTrustState === "trusted") {
            runDetached(() => offerReloadAfterTrust());
        }
    } else if (currentUntrustedDirs.length === 0) {
        // Everything became trusted while the prompt was open; still finish starting up.
        await applyTrustDecision(true, []);
    } else {
        await applyTrustDecision(false, currentUntrustedDirs);
    }
}

/**
 * Dialog listing every untrusted location. Shown only when the user asks (the toast's
 * "Review Trust" button, the tree banner, or the command palette). Returns the chosen button;
 * the caller applies it.
 */
export async function raiseTrustPrompt(decisionSet: TrustDecisionSet): Promise<vscode.MessageItem | undefined> {
    const message =
        decisionSet.all.length === 1 ? vscode.l10n.t("Trust this folder in Zowe Explorer?") : vscode.l10n.t("Trust these folders in Zowe Explorer?");
    const single = decisionSet.all.length === 1;
    // One list of every folder that needs trust. Parent folders are labelled, since they are
    // outside the workspace and only matter because of their team configuration.
    const folderList = [
        ...decisionSet.workspace,
        ...decisionSet.ancestors.map((dir) =>
            vscode.l10n.t({
                message: "{0} (parent folder with Zowe team configuration)",
                args: [dir],
                comment: ["Parent folder path"],
            })
        ),
    ].join("\n");
    let trustEffects: string;
    if (decisionSet.workspace.length === 0) {
        // Only parent folders need trust: they can define connections, but Zowe Explorer reads
        // no settings from them.
        trustEffects = single
            ? vscode.l10n.t(
                  "Trusting allows files in this folder, now and in the future, to define mainframe connections (zowe.config.json, zowe.config.user.json)."
              )
            : vscode.l10n.t(
                  "Trusting allows files in these folders, now and in the future, to define mainframe connections (zowe.config.json, zowe.config.user.json)."
              );
    } else {
        trustEffects = single
            ? vscode.l10n.t(
                  "Trusting allows files in this folder, now and in the future, to:\n  • Change Zowe Explorer settings (.vscode/settings.json, .code-workspace)\n  • Define mainframe connections (zowe.config.json, zowe.config.user.json)"
              )
            : vscode.l10n.t(
                  "Trusting allows files in these folders, now and in the future, to:\n  • Change Zowe Explorer settings (.vscode/settings.json, .code-workspace)\n  • Define mainframe connections (zowe.config.json, zowe.config.user.json)"
              );
    }
    const trustRequirement = decisionSet.all.length > 1 ? vscode.l10n.t("Zowe Explorer requires trust for all listed folders.") : undefined;
    const declineNote = vscode.l10n.t({
        message: "If you select '{0}', Zowe Explorer stays disabled until you review folder trust.",
        args: [TRUST_PROMPT_DONT_TRUST_BUTTON.title],
        comment: ["'Don't trust' button text"],
    });
    const storageNote = vscode.l10n.t("Trust decisions are stored in Zowe's global settings.");
    return showTrustModal(() =>
        Gui.warningMessage(message, {
            items: TRUST_PROMPT_BUTTONS,
            vsCodeOpts: {
                modal: true,
                detail: [folderList, trustEffects, trustRequirement, `${declineNote} ${storageNote}`].filter(Boolean).join("\n\n"),
            },
        })
    );
}

let reviewInFlight: Promise<void> | undefined;

/**
 * Handler for the zowe.reviewWorkspaceTrust command, the toast and notification "Review Trust"
 * buttons, and the extender API. Callers share one review: a second call while a review is in
 * progress waits for that review's answer instead of opening another dialog.
 */
export function reviewWorkspaceTrust(): Promise<void> {
    if (currentTrustState === "reloadRequired") {
        return offerProjectReload();
    }
    reviewInFlight ??= runReview().finally(() => {
        reviewInFlight = undefined;
    });
    return reviewInFlight;
}

async function runReview(): Promise<void> {
    if (environmentOverride && currentTrustState === "trusted") {
        await vscode.commands.executeCommand("workbench.action.openSettings", GLOBAL_TRUST_SETTING);
        return;
    }
    const revision = trustSettingRevision;
    // A review reopens every decision, so parent config directories declined earlier are asked about again.
    resetAncestorDecisions();
    const decisionSet = await getTrustDecisionSet();
    if (revision !== trustSettingRevision) {
        return;
    }
    if (decisionSet.all.length === 0) {
        if (currentTrustState !== "trusted") {
            // Nothing is untrusted any more (e.g. trusted from another window or the Zowe CLI): enable Zowe Explorer.
            await applyTrustDecision(true, []);
            return;
        }
        await reviewTrustedSubjects();
        return;
    }
    const result = await raiseTrustPrompt(decisionSet);
    // Cancel and Esc return nothing, which counts as "Don't Trust".
    await runExclusive(async () => {
        if (revision === trustSettingRevision) {
            await applyPromptChoice(result === TRUST_PROMPT_TRUST_BUTTON, decisionSet);
        }
    });
}

/** Starts in restricted mode: shows the tree banner and the trust toast, and saves the full activation to run once trust is granted. */
export function enterRestrictedMode(
    context: vscode.ExtensionContext,
    deferredActivation: (projectDir: string | undefined) => Promise<unknown>
): void {
    pendingActivation = deferredActivation;
    registerRestrictedViews(context);
    runDetached(() => showTrustNotification());
}

/**
 * Registers empty Zowe trees so their welcome content (explanation and "Enable Zowe Explorer"
 * button) shows. Used at startup before trust is granted, and after a failed activation.
 */
export function registerRestrictedViews(context: vscode.ExtensionContext): void {
    const emptyProvider: vscode.TreeDataProvider<vscode.TreeItem> = {
        getChildren: () => [],
        getTreeItem: (item: vscode.TreeItem) => item,
    };
    for (const viewId of ZOWE_TREE_VIEW_IDS) {
        // No TreeView.message: setting one hides the welcome content (microsoft/vscode#193435).
        const view = vscode.window.createTreeView(viewId, { treeDataProvider: emptyProvider });
        restrictedViews.push(view);
        context.subscriptions.push(view);
    }
}

/**
 * Removes the restricted views and runs the saved activation, if any. Only called from
 * applyTrustDecision, which already holds the lifecycle lock.
 */
async function completeDeferredActivation(checkedProjectDir: string | undefined): Promise<void> {
    if (pendingActivation == null) {
        return;
    }
    for (const view of restrictedViews) {
        view.dispose();
    }
    restrictedViews = [];
    const run = pendingActivation;
    pendingActivation = undefined;
    try {
        await run(checkedProjectDir);
        // Activation succeeded, so extenders can now be told trust was granted.
        notifyWhenTrusted(() => publishTrustToExtenders(true));
    } catch (err) {
        // Activation failed after trust was granted. Go back to the restricted state so the user can retry.
        ZoweLogger.error(`Activation after trust failed: ${err instanceof Error ? err.message : String(err)}`);
        // Undo what the failed attempt registered, so a retry doesn't hit duplicate registrations.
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
                message: "Zowe Explorer couldn't start after you granted trust: {0}",
                args: [err instanceof Error ? err.message : String(err)],
                comment: ["Error message"],
            })
        );
    }
}

// This session's decisions for parent config directories, shared by reads that happen at the
// same time. Declines last for the session; trusted directories are saved by the SDK.
const ancestorDirDecisions = new Map<string, Promise<boolean>>();

/**
 * Called by the SDK when its upward search finds team configuration in an untrusted
 * directory. Asks once per directory per session. Trusting saves the directory. Declining
 * skips that configuration and disables Zowe Explorer, since every source must be trusted.
 */
export function promptForUntrustedConfigDir(dirPath: string): Promise<boolean> {
    const dir = canonicalPath(dirPath);
    if (!WorkspaceTrustFlag.isTrusted) {
        // While gated, don't prompt from inside a config read: trust is granted only through
        // the main trust flow.
        ZoweLogger.debug(`Parent folder prompt skipped pending the folder trust decision in workspace ${trustLogWorkspace()}: ${dir}`);
        return Promise.resolve(false);
    }
    if (getEffectiveProjectDir() === dir) {
        // The project folder itself lost trust (e.g. revoked from the CLI). Ask through the
        // main trust flow rather than treating it as a parent config directory.
        ZoweLogger.warn(`The project folder is no longer trusted; asking for the folder trust decision in workspace ${dir} again.`);
        runDetached(() =>
            runExclusive(async () => {
                invalidateTrustDecisionCache();
                const decisionSet = await getTrustDecisionSet();
                if (decisionSet.all.length > 0 && currentTrustState === "trusted") {
                    await setWorkspaceTrustState("pending");
                    runDetached(() => showTrustNotification());
                }
            })
        );
        return Promise.resolve(false);
    }
    const revision = trustSettingRevision;
    let decision = ancestorDirDecisions.get(dir);
    if (decision == null) {
        decision = (async (): Promise<boolean> => {
            const trustButton = vscode.l10n.t("Trust");
            const choice = await showTrustModal(() =>
                Gui.warningMessage(
                    vscode.l10n.t({
                        message:
                            "Zowe team configuration was found in a parent folder:\n\n{0}\n\nTrusting allows files in this folder, now and in the future, to define mainframe connections (zowe.config.json, zowe.config.user.json). If you don't trust it, Zowe Explorer stays disabled until you review folder trust.",
                        args: [dir],
                        comment: ["Directory path"],
                    }),
                    { items: [trustButton], vsCodeOpts: { modal: true } }
                )
            );
            if (revision !== trustSettingRevision) {
                return false;
            }
            if (choice === trustButton) {
                try {
                    TrustedConfigManager.add(FileManagement.getZoweDir(), dir);
                } catch (err) {
                    ZoweLogger.warn(`Unable to persist trust for ${dir}: ${err instanceof Error ? err.message : String(err)}`);
                }
                return true;
            }
            ZoweLogger.warn(`Declined team configuration from untrusted directory: ${dir}`);
            if (hasSessionStarted()) {
                // Every configuration source must be trusted, so declining one disables Zowe
                // Explorer. Detached because this runs inside a config read that may hold the
                // lifecycle lock.
                runDetached(() => applyTrustDecision(false, []));
            }
            return false;
        })();
        ancestorDirDecisions.set(dir, decision);
    }
    return decision;
}

/**
 * Review for a fully trusted workspace: keep or revoke trust. Keeping re-reads configuration,
 * so untrusted parent config directories are asked about again.
 */
async function reviewTrustedSubjects(): Promise<void> {
    const revision = trustSettingRevision;
    const workspaceFileId = currentWorkspaceFileId();
    const subjects = getAllTrustSubjects(workspaceFileId);
    const keepButton: vscode.MessageItem = { title: vscode.l10n.t("Keep Trusting"), isCloseAffordance: true };
    const revokeButton: vscode.MessageItem = { title: vscode.l10n.t("Revoke Trust") };
    const choice =
        subjects.length === 0
            ? keepButton
            : await showTrustModal(() =>
                  Gui.warningMessage(
                      vscode.l10n.t({
                          message:
                              "Zowe Explorer trusts these folders:\n\n{0}\n\nIf you revoke trust, Zowe Explorer is disabled until you trust them again from the Zowe views or with 'Zowe Explorer: Review Folder Trust'.",
                          args: [subjects.join("\n")],
                          comment: ["List of trusted folders and workspace files"],
                      }),
                      { items: [keepButton, revokeButton], vsCodeOpts: { modal: true } }
                  )
              );
    if (choice === revokeButton) {
        // One transition for the whole revocation, so nothing sees the untrusted state while
        // the revoked folder's configuration is still loaded.
        await runExclusive(async () => {
            if (revision !== trustSettingRevision) {
                return;
            }
            await setWorkspaceTrustState("untrusted");
            // Each target's kind is fixed now, so a later retry treats it the same way.
            const failedRemovals = await removeTrustFor(subjects.map((subject) => ({ subject, workspaceFile: subject === workspaceFileId })));
            if (failedRemovals.length > 0) {
                // This window is disabled either way, but the location stays trusted for other
                // windows and Zowe clients until it's removed. Tell the user and offer a retry.
                notifyFailedRevocations(failedRemovals);
            }
            // No extra notification: the user just confirmed this.
            await applyTrustDecision(false, subjects, { announceGate: false });
            // Stop using the revoked folder's configuration, including credentials already in memory.
            await discardProjectProfiles();
        });
        return;
    }
    // Kept: re-read configuration so untrusted parent config directories are asked about again.
    try {
        await Constants.PROFILES_CACHE?.refresh();
    } catch (err) {
        ZoweLogger.warn(`Trust review refresh failed: ${err instanceof Error ? err.message : String(err)}`);
    }
}

async function discardProjectProfiles(): Promise<void> {
    setApprovedProjectDir(undefined);
    try {
        await trustRevokeHandler?.();
    } catch (err) {
        ZoweLogger.error(`Cache downgrade after revocation failed: ${err instanceof Error ? err.message : String(err)}`);
    }
}

/** A folder or saved workspace file whose trust is being revoked. */
type RevocationTarget = { subject: string; workspaceFile: boolean };

/**
 * Removes trust for one folder or the saved workspace file. Returns false if it couldn't be
 * saved, instead of throwing, so a failure never stops a revocation before Zowe Explorer is disabled.
 */
async function removeTrust({ subject, workspaceFile }: RevocationTarget): Promise<boolean> {
    try {
        if (workspaceFile) {
            await trustContext?.globalState?.update(
                TRUSTED_WORKSPACE_FILES_KEY,
                getTrustedWorkspaceFiles().filter((file) => file !== subject)
            );
        } else {
            TrustedConfigManager.remove(FileManagement.getZoweDir(), subject);
        }
        return true;
    } catch (err) {
        ZoweLogger.warn(`Unable to revoke trust for ${subject}: ${err instanceof Error ? err.message : String(err)}`);
        return false;
    }
}

/** Removes trust for each target in turn. Returns the ones that couldn't be saved. */
async function removeTrustFor(targets: RevocationTarget[]): Promise<RevocationTarget[]> {
    const failed: RevocationTarget[] = [];
    for (const target of targets) {
        if (!(await removeTrust(target))) {
            failed.push(target);
        }
    }
    return failed;
}

/**
 * Reports folders that couldn't be revoked. They would still be trusted in new windows and
 * other Zowe clients, so the user is offered a retry. The retry does nothing if trust was
 * granted again in the meantime, so it can't undo that newer decision.
 */
function notifyFailedRevocations(failed: RevocationTarget[]): void {
    const grantsAtRevocation = trustGrants;
    runDetached(async () => {
        const retryButton: vscode.MessageItem = { title: vscode.l10n.t("Retry") };
        const choice = await Gui.errorMessage(
            vscode.l10n.t({
                message:
                    "Couldn't revoke trust for: {0}. Until it's revoked, these folders are still trusted in new windows and in other Zowe tools, such as the Zowe CLI.",
                args: [failed.map((target) => target.subject).join(", ")],
                comment: ["List of directories"],
            }),
            { items: [retryButton] }
        );
        if (choice !== retryButton) {
            return;
        }
        if (trustGrants !== grantsAtRevocation) {
            ZoweLogger.info("Revocation retry skipped: trust was granted again since.");
            return;
        }
        const stillFailing = await removeTrustFor(failed);
        if (stillFailing.length > 0) {
            notifyFailedRevocations(stillFailing);
        }
    });
}

/** Forgets this session's parent-directory decisions so a review asks again. */
export function resetAncestorDecisions(): void {
    ancestorDirDecisions.clear();
}

/**
 * The locations this workspace's trust covers: the project folder and the saved workspace
 * file. Parent config directories are left out on purpose: the trusted list is shared with
 * the CLI and other workspaces, so revoking them here could break those.
 */
function getAllTrustSubjects(workspaceFileId: string | undefined): string[] {
    const candidates: string[] = [];
    const projectDir = getEffectiveProjectDir();
    if (projectDir != null) {
        candidates.push(projectDir);
    }
    if (workspaceFileId != null) {
        candidates.push(workspaceFileId);
    }
    return [...new Set(candidates)];
}
