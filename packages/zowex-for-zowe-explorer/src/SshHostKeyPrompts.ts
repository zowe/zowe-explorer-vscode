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

import { type ISshHostKeyVerifierOptions, SshHostKeyVerifier, type SshSession } from "@zowe/zos-uss-for-zowe-sdk";
import { Gui, imperative } from "@zowe/zowe-explorer-api";
import * as vscode from "vscode";

/** VS Code prompts and profile persistence for the SDK's SSH trust workflow. */
export class SshHostKeyPrompts {
    public static attach(session: SshSession, onTrust: (key: string) => void | Promise<void>): void {
        SshHostKeyVerifier.attach(
            session,
            this.options(() => session.ISshSession.hostname, onTrust)
        );
    }

    public static options(getHostname: () => string | undefined, onTrust: (key: string) => void | Promise<void>): ISshHostKeyVerifierOptions {
        return {
            onChanged: (info): void => {
                const hostname = getHostname() ?? "";
                const message = info.knownHosts
                    ? vscode.l10n.t(
                          "Host key verification failed for {0}. The server's host key does not match known_hosts. " +
                              "Expected {1} but the server presented {2}. No credentials were sent. " +
                              "Verify the new key with your administrator before updating known_hosts.",
                          hostname,
                          info.pinnedFingerprint ?? vscode.l10n.t("(unknown)"),
                          info.fingerprint
                      )
                    : vscode.l10n.t(
                          "Host key verification failed for {0}. The server's host key does not match the host key saved in the ssh profile, " +
                              "so no credentials were sent. Expected {1} but the server presented {2}. " +
                              "If you trust the new key, remove 'hostKey' from the ssh profile and reconnect.",
                          hostname,
                          info.pinnedFingerprint ?? vscode.l10n.t("(unknown)"),
                          info.fingerprint
                      );
                imperative.Logger.getAppLogger().error(message);
                Gui.errorMessage(message);
            },
            confirm: async (info): Promise<boolean> => {
                const hostname = getHostname() ?? "";
                const trust = vscode.l10n.t("Trust and continue");
                const choice = await Gui.showQuickPick([trust, vscode.l10n.t("Cancel")], {
                    title: vscode.l10n.t("The authenticity of host '{0}' can't be established", hostname),
                    placeHolder: vscode.l10n.t("Host key fingerprint is {0}", info.fingerprint),
                    ignoreFocusOut: true,
                });
                if (choice !== trust) {
                    imperative.Logger.getAppLogger().warn(
                        vscode.l10n.t("Host key for {0} was not trusted, so the connection was cancelled.", hostname)
                    );
                }
                return choice === trust;
            },
            save: (key) => Promise.resolve(onTrust(key)),
            onSaveError: (err): void => {
                imperative.Logger.getAppLogger().error("Could not save SSH host key: %s", err.message);
                Gui.warningMessage(vscode.l10n.t("Could not save the host key to the ssh profile; you may be asked to confirm it again next time."));
            },
        };
    }

    public static async saveHostKey(profile: imperative.IProfileLoaded, profileInfo: imperative.ProfileInfo, key: string): Promise<void> {
        if (!profile.name) {
            throw new Error("Cannot save the SSH host key without a profile name.");
        }
        if (!profileInfo.getTeamConfig().properties.autoStore) {
            Gui.warningMessage(vscode.l10n.t("Host key not saved because autoStore is disabled; you will be asked to confirm it again next time."));
            return;
        }
        await profileInfo.updateProperty({
            profileName: profile.name,
            profileType: profile.type,
            property: "hostKey",
            value: key,
            setSecure: false,
        });
    }
}
