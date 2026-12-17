import type { SshSession } from "@zowe/zos-uss-for-zowe-sdk";
import { Gui, imperative, ZoweExplorerApiType } from "@zowe/zowe-explorer-api";
import * as vscode from "vscode";
import { SshErrorHandler } from "./SshErrorHandler";
import { type SessionContext, ZSshUtils } from "@zowe/zowex-for-zowe-sdk";

export function deployWithProgress(session: SshSession | SessionContext, serverPath: string, profileName?: string): Thenable<boolean> {
    return Gui.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: vscode.l10n.t("Deploying zo server to {0}...", profileName || session.ISshSession.hostname || "host"),
        },
        async (progress) => {
            // Create error callback that uses error correlations
            const errorCallback = SshErrorHandler.getInstance().createErrorCallback(ZoweExplorerApiType.All, "Server installation");
            // Pass callbacks for both progress and error handling
            return await ZSshUtils.installServer(session, serverPath, {
                onProgress: (progressIncrement) => {
                    progress.report({ increment: progressIncrement });
                },
                onError: errorCallback,
                onInsufficientSpaceWarning: async (remainingMB: number, recommendedMB: number) => {
                    const deployButton = vscode.l10n.t("Deploy");
                    const cancelButton = vscode.l10n.t("Cancel");
                    let message = "";

                    if (remainingMB == -1) {
                        message = vscode.l10n.t({
                            message: "We couldn't detect how much space is available in the remote directory '{0}'. ",
                            args: [serverPath],
                            comment: ["The user-specified or default server path"],
                        });
                    } else {
                        message = vscode.l10n.t({
                            message:
                                "Only {0} MB of available space detected in the '{1}' remote directory," +
                                " less than the recommended {2} MB of free space. ",
                            args: [serverPath, remainingMB, recommendedMB],
                            comment: [
                                "The available space for the server path",
                                "The user-specified or default server path",
                                "The recommended available space in megabytes",
                            ],
                        });
                    }
                    message += vscode.l10n.t("\n\nWould you like to attempt deployment anyway?");
                    imperative.Logger.getAppLogger().info(
                        `Prompting the user to determine whether we should proceed` +
                        ` with the deployment despite the apparent lack of disk space (${remainingMB} vs the recommended ${recommendedMB} MB)`
                    );
                    const selection = await Gui.showMessage(message, { items: [deployButton], vsCodeOpts: { modal: true } });
                    if (selection === deployButton) {
                        imperative.Logger.getAppLogger().info("User accepted the risk of insufficient disk space");
                        return true;
                    } else {
                        imperative.Logger.getAppLogger().info("User declined to continue with the deployment after disk space warning");
                        return false;
                    }
                },
            });
        }
    );
}
