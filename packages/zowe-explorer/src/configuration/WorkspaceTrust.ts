import * as vscode from "vscode";
import { FileManagement, Gui, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { AppSettings, TrustedConfigManager } from "@zowe/imperative";
import { ZoweLogger } from "../tools/ZoweLogger";



export const TRUST_PROMPT_TRUST_BUTTON = { title: vscode.l10n.t("Trust") };
export const TRUST_PROMPT_DONT_TRUST_BUTTON = { title: vscode.l10n.t("Don't Trust"), isCloseAffordance: true };
export const TRUST_PROMPT_BUTTONS: vscode.MessageItem[] = [
    TRUST_PROMPT_TRUST_BUTTON, TRUST_PROMPT_DONT_TRUST_BUTTON
];

/**
 * When an untrusted directory is detected in the opened workspace, call this with a list of all untrusted 
 * directories to prompt the user to see if Zowe Explorer should contindue to be enabled.  
 * 
 */
export async function raiseTrustPrompt(untrustedDirs: string[]): Promise<vscode.MessageItem | undefined> {
    const trustResult = await Gui.warningMessage(
        vscode.l10n.t({
            message: "The following directories have not been marked as trusted Zowe projects:\n\n{0}\n\n" +
                "Opening a directory with Zowe Explorer can allow settings for the extension to be overridden, "
                + "or result in downloading z/OS UNIX files or z/OS data sets that are added to the workspace."
                + "\n\nDo you trust these directories? Selecting '{1}' will disable all functionality of Zowe Explorer for this session.",
            args: [untrustedDirs.join("\n"), TRUST_PROMPT_DONT_TRUST_BUTTON.title],
            comment: ["List of untrusted directories", "'Don't trust' button text"],
        }),
        {
            items: TRUST_PROMPT_BUTTONS, vsCodeOpts: {
                modal: true,
                detail: vscode.l10n.t(
                    "Selecting {0} will save the directories to the array 'trustedProjectDirs' " +
                    "in the settings/imperative.json file under your ZOWE_CLI_HOME.",
                    TRUST_PROMPT_TRUST_BUTTON.title)
            }
        });
    if (trustResult === TRUST_PROMPT_TRUST_BUTTON) {
        for (const dir of untrustedDirs) {
            TrustedConfigManager.add(FileManagement.getZoweDir(), dir);
        }
        ZoweVsCodeExtension.setIsWorkspaceTrusted(true);
    } else {
        ZoweVsCodeExtension.setIsWorkspaceTrusted(false);
    }
    return trustResult;
}

/**
 * 
 * @returns true if the workspace is trusted 
 */
export async function checkWorkspaceIsTrusted(): Promise<boolean> {
    if (ZoweVsCodeExtension.isWorkspaceTrusted === false) {
        // in the same session, we can't go from false back to true.
        // we can only go from the initial undefined to true or false, 
        // and then from true to false (if untrusted workspace folders are added)
        return false;
    }
    const imperativeSettings = AppSettings.instance.getSettings();
    const trustedDirs: string[] = imperativeSettings.trustedProjectDirs || [];
    const untrustedDirs: string[] = (vscode.workspace.workspaceFolders || [])
        .filter(dir => !trustedDirs.includes(dir.uri.fsPath)).map(dir => dir.uri.fsPath);

    if (untrustedDirs.length >= 1) {
        const trustResponse = await raiseTrustPrompt(untrustedDirs);
        if (trustResponse !== TRUST_PROMPT_TRUST_BUTTON) {
            ZoweLogger.warn(`The user declined to trust the following directories: ${untrustedDirs.join(',')}.` +
                ` Zowe Explorer functionality will not be available.`);
            return false;
        }
    }
    return true;
}