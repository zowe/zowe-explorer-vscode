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
import { FileManagement, Gui, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { TrustedConfigManager } from "@zowe/imperative";
import { ZoweLogger } from "../tools/ZoweLogger";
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
export const TRUST_PROMPT_DONT_TRUST_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Don't Trust"), isCloseAffordance: true };
export const TRUST_PROMPT_BUTTONS: vscode.MessageItem[] = [TRUST_PROMPT_TRUST_BUTTON, TRUST_PROMPT_DONT_TRUST_BUTTON];
export const TRUST_TOAST_REVIEW_BUTTON: vscode.MessageItem = { title: vscode.l10n.t("Review") };

export const REVIEW_TRUST_COMMAND = "zowe.reviewWorkspaceTrust";
const WORKSPACE_TRUST_STATE_CONTEXT = "zowe.workspaceTrustState";
const ZOWE_TREE_VIEW_IDS = ["zowe.ds.explorer", "zowe.uss.explorer", "zowe.jobs.explorer"];

let currentTrustState: WorkspaceTrustState | undefined;
let trustRevokedHandler: (() => Promise<void>) | undefined;

/**
 * Registers the callback invoked when trust is revoked while a fully activated session is
 * running (set by extension.ts to tear the session down and restore the restricted views).
 */
export function setTrustRevokedHandler(handler: (() => Promise<void>) | undefined): void {
    trustRevokedHandler = handler;
}
let restrictedViews: vscode.Disposable[] = [];
let pendingActivation: (() => Promise<unknown>) | undefined;
let reloadRequired = false;

export function getWorkspaceTrustState(): WorkspaceTrustState | undefined {
    return currentTrustState;
}

let notifiedBlockedAccess = false;

/**
 * Builds the error thrown by every Zowe Explorer surface that is unavailable while the
 * workspace trust decision is pending, and raises a once-per-decision notification so the
 * user learns why dependent extensions are failing even if those extensions swallow the
 * error. Gives extenders one consistent, attributable failure mode.
 */
export function blockedFeatureError(member: string): Error {
    void notifyZoweNotStarted();
    return new Error(
        vscode.l10n.t({
            message:
                "{0} is unavailable: Zowe Explorer has not started because the opened folders have not been trusted. " +
                "Use the Enable Zowe Explorer button in the Zowe views or run 'Zowe Explorer: Review Folder Trust'.",
            args: [member],
            comment: ["Name of the unavailable feature or API member"],
        })
    );
}

async function notifyZoweNotStarted(): Promise<void> {
    if (notifiedBlockedAccess || currentTrustState === "trusted") {
        return;
    }
    notifiedBlockedAccess = true;
    const enableButton: vscode.MessageItem = { title: vscode.l10n.t("Enable Zowe Explorer") };
    const choice = await Gui.warningMessage(
        vscode.l10n.t(
            "An extension requested Zowe Explorer features, but Zowe Explorer has not started because the opened folders have not been trusted."
        ),
        { items: [enableButton] }
    );
    if (choice === enableButton) {
        await reviewWorkspaceTrust();
    }
}

/**
 * Call when a previously trusted session had to be torn down (e.g. an untrusted folder was
 * added and the user declined trust). Granting trust afterwards requires a window reload,
 * since disposed providers and commands cannot be re-registered safely in-session.
 */
export function markReloadRequired(): void {
    reloadRequired = true;
}

export async function setWorkspaceTrustState(state: WorkspaceTrustState): Promise<void> {
    if (state !== currentTrustState) {
        notifiedBlockedAccess = false;
    }
    currentTrustState = state;
    await vscode.commands.executeCommand("setContext", WORKSPACE_TRUST_STATE_CONTEXT, state);
    // "pending" counts as untrusted for the boolean context that gates commands, panel views and extender APIs.
    await ZoweVsCodeExtension.setIsWorkspaceTrusted(state === "trusted");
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
 * Workspace folders that are not in the persisted trustedProjectDirs list.
 *
 * Only local (file-scheme) folders participate in the directory trust model. Virtual
 * filesystem folders — in particular Zowe Explorer's own zowe-ds/zowe-uss/zowe-jobs mounts
 * added via "Add to Workspace" — are excluded: they cannot carry local project team config,
 * they cannot be stored in trustedProjectDirs (no local realpath exists for them), and their
 * content is fetched from the mainframe with the user's own credentials via an action the
 * user initiated from an already-trusted session.
 */
export function getUntrustedDirs(): string[] {
    // Read the trusted list fresh from disk on every check: AppSettings caches the settings
    // file from activation time, so it misses directories trusted during this session
    // (TrustedConfigManager writes the file directly), which made later prompts re-list
    // already-trusted folders as untrusted.
    const trustedDirs: string[] = TrustedConfigManager.list(FileManagement.getZoweDir()).map(canonicalPath);
    return (vscode.workspace.workspaceFolders ?? [])
        .filter((folder) => folder.uri.scheme === "file")
        .map((folder) => canonicalPath(folder.uri.fsPath))
        .filter((fsPath) => !trustedDirs.includes(fsPath));
}

/**
 * Persist and apply the user's trust decision. Trusting completes any deferred activation;
 * declining leaves (or puts) the extension in the restricted state with the tree banner visible.
 */
export async function applyTrustDecision(trusted: boolean, dirs: string[]): Promise<void> {
    if (trusted) {
        try {
            for (const dir of dirs) {
                TrustedConfigManager.add(FileManagement.getZoweDir(), dir);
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
        await setWorkspaceTrustState("trusted");
        await completeDeferredActivation();
    } else {
        ZoweLogger.warn(
            `The user declined to trust the following directories: ${dirs.join(",")}. Zowe Explorer functionality will not be available.`
        );
        await setWorkspaceTrustState("untrusted");
        if (Constants.ACTIVATED && trustRevokedHandler != null) {
            // Trust was revoked while a fully activated session was running (e.g. an
            // untrusted folder was added and the user declined): tear the session down and
            // return the tree views to the restricted state with the Trust Workspace button.
            await trustRevokedHandler();
        }
    }
}

/**
 * Non-modal counterpart of {@link raiseTrustPrompt}: a toast that offers the trust decision
 * without blocking the window. Dismissing it leaves the current state unchanged — the banner
 * in the Zowe tree views remains as the persistent affordance to decide later.
 */
export async function showTrustNotification(untrustedDirs: string[]): Promise<void> {
    const choice = await Gui.warningMessage(
        vscode.l10n.t({
            message:
                "{0} workspace folder(s) have not been trusted as Zowe project directories. " +
                "Zowe Explorer features are unavailable until you make a trust decision.",
            args: [untrustedDirs.length],
            comment: ["Number of untrusted workspace folders"],
        }),
        { items: [TRUST_PROMPT_TRUST_BUTTON, TRUST_PROMPT_DONT_TRUST_BUTTON, TRUST_TOAST_REVIEW_BUTTON] }
    );
    if (choice === TRUST_TOAST_REVIEW_BUTTON) {
        await reviewWorkspaceTrust();
        return;
    }
    if (choice === TRUST_PROMPT_TRUST_BUTTON || choice === TRUST_PROMPT_DONT_TRUST_BUTTON) {
        // The toast can sit unanswered while the trust state moves on (folders added, or a
        // decision made through the tree banner); apply the choice to the live state, not
        // the list captured when the toast was shown.
        const currentUntrustedDirs = getUntrustedDirs();
        if (currentUntrustedDirs.length === 0) {
            // Everything became trusted while the toast was open (e.g. through the tree
            // banner); make sure any deferred activation still completes.
            await applyTrustDecision(true, []);
            return;
        }
        await applyTrustDecision(choice === TRUST_PROMPT_TRUST_BUTTON, currentUntrustedDirs);
    }
}

/**
 * Modal dialog listing the untrusted directories in full. Only shown on an explicit user
 * gesture (the "Review" button on the toast, the tree banner link, or the command palette),
 * never unprompted. Returns the selected button without applying it.
 */
export async function raiseTrustPrompt(untrustedDirs: string[]): Promise<vscode.MessageItem | undefined> {
    return Gui.warningMessage(
        vscode.l10n.t({
            message:
                "Do you trust the authors of the files in these folders?\n\n{0}\n\n" +
                "Trusting allows files in these folders, now and in the future, to:\n\n" +
                "    •  Change Zowe Explorer settings\n" +
                "    •  Define mainframe connections (Zowe team configuration)\n\n" +
                "If you select '{1}', Zowe Explorer stays disabled for this session.",
            args: [untrustedDirs.join("\n"), TRUST_PROMPT_DONT_TRUST_BUTTON.title],
            comment: ["List of untrusted directories", "'Don't trust' button text"],
        }),
        {
            items: TRUST_PROMPT_BUTTONS,
            vsCodeOpts: {
                modal: true,
                detail: vscode.l10n.t("Trust decisions are stored in Zowe's global settings."),
            },
        }
    );
}

/** Handler for the zowe.reviewWorkspaceTrust command (tree banner link and command palette). */
export async function reviewWorkspaceTrust(): Promise<void> {
    const untrustedDirs = getUntrustedDirs();
    if (untrustedDirs.length === 0) {
        Gui.infoMessage(vscode.l10n.t("All workspace folders are trusted Zowe project directories."));
        return;
    }
    const result = await raiseTrustPrompt(untrustedDirs);
    // In a modal dialog, cancelling (Esc) returns the close-affordance item ("Don't Trust").
    await applyTrustDecision(result === TRUST_PROMPT_TRUST_BUTTON, untrustedDirs);
}

/**
 * Enter restricted mode: register empty tree data providers for the Zowe views so the
 * viewsWelcome banner renders, set a short message above each tree, and raise the non-modal
 * trust notification. Full activation is deferred until the user grants trust.
 */
export function enterRestrictedMode(context: vscode.ExtensionContext, deferredActivation: () => Promise<unknown>): void {
    pendingActivation = deferredActivation;
    registerRestrictedViews(context);
    void showTrustNotification(getUntrustedDirs());
}

/**
 * Registers empty tree data providers for the Zowe views so the viewsWelcome content (the
 * explanation and "Trust Workspace" button) renders. Used at startup while the trust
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
        // "Trust Workspace" button for these empty views.
        const view = vscode.window.createTreeView(viewId, { treeDataProvider: emptyProvider });
        restrictedViews.push(view);
        context.subscriptions.push(view);
    }
}

/** Dispose the restricted-mode views and run the deferred activation, if any. */
async function completeDeferredActivation(): Promise<void> {
    for (const view of restrictedViews) {
        view.dispose();
    }
    restrictedViews = [];
    if (pendingActivation != null) {
        const run = pendingActivation;
        pendingActivation = undefined;
        await run();
    } else if (reloadRequired) {
        const reloadButton = vscode.l10n.t("Reload Window");
        const choice = await Gui.infoMessage(vscode.l10n.t("Reload the window to re-enable Zowe Explorer."), { items: [reloadButton] });
        if (choice === reloadButton) {
            await vscode.commands.executeCommand("workbench.action.reloadWindow");
        }
    }
}
