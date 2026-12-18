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

import * as os from "os";
import * as vscode from "vscode";
import { Gui } from "@zowe/zowe-explorer-api";
import { Constants } from "../configuration/Constants";
import { Profiles } from "../configuration/Profiles";
import { SettingsConfig } from "../configuration/SettingsConfig";
import { ZoweExplorerApiRegister } from "../extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../tools/ZoweLogger";
import { ProfilesUtils } from "./ProfilesUtils";

/**
 * Summarizes the Zowe Explorer environment for bug reports, like `zowe config report-env` does for Zowe CLI.
 *
 * Reports end up in public GitHub issues, so they hold only versions, settings and counts: never profile names,
 * hosts, user IDs, file paths or environment variable values. The labels stay in English for whoever reads the report.
 */
export class EnvironmentDetails {
    /** Opens the report in a new editor, where the user can review it before sharing it. */
    public static async show(context: vscode.ExtensionContext): Promise<void> {
        ZoweLogger.trace("EnvironmentDetails.show called.");
        const report = await vscode.workspace.openTextDocument({ language: "markdown", content: await EnvironmentDetails.build(context) });
        await Gui.showTextDocument(report, { preview: false });
    }

    /** Builds the report as a Markdown table, which reads well as plain text and renders in GitHub issues. */
    public static async build(context: vscode.ExtensionContext): Promise<string> {
        const rows = [
            ["Zowe Explorer", context.extension.packageJSON.version as string],
            ["VS Code", `${vscode.env.appName} ${vscode.version}`],
            ["Remote", vscode.env.remoteName ?? "none"],
            ["OS", `${os.type()} ${os.release()} (${process.arch})`],
            ["Node.js", process.versions.node],
            ["Display language", vscode.env.language],
            ["Secure credentials", SettingsConfig.getDirectValue(Constants.SETTINGS_SECURE_CREDENTIALS_ENABLED, true) ? "enabled" : "disabled"],
            ["Credential manager", EnvironmentDetails.getCredentialManager()],
            ["Zowe home", process.env.ZOWE_CLI_HOME ? "custom (ZOWE_CLI_HOME)" : "default"],
            ["Zowe environment variables", EnvironmentDetails.getZoweEnvVarNames()],
            ["Team configuration files", await EnvironmentDetails.getConfigLayers()],
            ["Profiles", EnvironmentDetails.getProfileCounts()],
            ["Registered profile types", ZoweExplorerApiRegister.getInstance().registeredApiTypes().join(", ") || "none"],
            ["Extensions for Zowe Explorer", EnvironmentDetails.getDependentExtensions(context.extension.id)],
            ["Log level", ZoweLogger.getLogSetting()],
        ];
        return [
            "## Zowe Explorer Environment Details",
            "",
            "|Item|Value|",
            "|---|---|",
            ...rows.map(([item, value]) => `|${item}|${value}|`),
            "",
        ].join("\n");
    }

    private static getCredentialManager(): string {
        const credentialManager = ProfilesUtils.PROFILE_SECURITY;
        if (typeof credentialManager !== "string") {
            return "none (profiles are unsecured)";
        }
        return credentialManager === Constants.ZOWE_CLI_SCM ? `default (${credentialManager})` : `custom (${credentialManager})`;
    }

    /** Lists the names of the Zowe environment variables that are set, which override profile properties. */
    private static getZoweEnvVarNames(): string {
        const names = Object.keys(process.env)
            .filter((name) => name.toUpperCase().startsWith("ZOWE_") && process.env[name])
            .sort();
        return names.join(", ") || "none";
    }

    /** Lists the team configuration files that exist, by location: for example, "project, global (user)". */
    private static async getConfigLayers(): Promise<string> {
        try {
            const layers = (await Profiles.getInstance().getProfileInfo()).getTeamConfig().layers;
            const found = layers
                .filter((layer) => layer.exists)
                .map((layer) => `${layer.global ? "global" : "project"}${layer.user ? " (user)" : ""}`);
            return found.join(", ") || "none";
        } catch (err) {
            ZoweLogger.warn(`Could not read the team configuration for the environment details: ${(err as Error).message}`);
            return "could not be read (see the Zowe Explorer log)";
        }
    }

    /**
     * Counts the loaded profiles by type: for example, "zosmf (2), ssh (1)".
     * Says "none loaded" rather than "none" because profiles that fail to load are missing here too.
     */
    private static getProfileCounts(): string {
        const counts = new Map<string, number>();
        for (const profile of Profiles.getInstance().allProfiles) {
            counts.set(profile.type, (counts.get(profile.type) ?? 0) + 1);
        }
        return [...counts].map(([type, count]) => `${type} (${count})`).join(", ") || "none loaded";
    }

    /** Lists the installed extensions that depend on Zowe Explorer, with their versions. */
    private static getDependentExtensions(extensionId: string): string {
        const id = extensionId.toLowerCase();
        const dependents = vscode.extensions.all
            .filter((ext) => (ext.packageJSON.extensionDependencies as string[] | undefined)?.some((dependency) => dependency.toLowerCase() === id))
            .map((ext) => `${ext.id} ${ext.packageJSON.version as string}`);
        return dependents.join(", ") || "none";
    }
}
