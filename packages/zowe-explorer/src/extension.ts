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
import { SharedInit } from "./trees/shared/SharedInit";
import { SharedTreeProviders } from "./trees/shared/SharedTreeProviders";
import { USSInit } from "./trees/uss/USSInit";
import { ProfilesUtils } from "./utils/ProfilesUtils";
import { TableViewUtils } from "./utils/TableViewUtils";
import { FeatureFlags, FileManagement, Poller, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { AppSettings } from "@zowe/imperative";
import { join } from "path";
import { checkWorkspaceIsTrusted } from "./configuration/WorkspaceTrust";

/**
 * The function that runs when the extension is loaded
 *
 * @export
 * @param {vscode.ExtensionContext} context - Context of vscode at the time that the function is called
 * @returns {Promise<ZoweExplorerApiRegister>}
 */
export async function activate(context: vscode.ExtensionContext): Promise<ZoweExplorerApiRegister> {
    AppSettings.initialize(join(FileManagement.getZoweDir(), "settings", "imperative.json"), {
        overrides: undefined
    });

    // todo don't enable logging until after trust? But then can't log trust failure message.
    await SharedInit.initZoweLogger(context);

    if (! await checkWorkspaceIsTrusted()) {
        return;
    }
    vscode.workspace.onDidChangeWorkspaceFolders(async (event: vscode.WorkspaceFoldersChangeEvent) => {
        if (!await checkWorkspaceIsTrusted()) {
            for (const subscription of context.subscriptions) {
                // disable all commands and filesystem providers
                subscription.dispose();
                for (const reqId of Object.keys(Poller.pollRequests)) {
                    Poller.removeRequest(reqId);
                }
            }
            await deactivate();
        }
    })
    ZoweVsCodeExtension.setIsWorkspaceTrusted(true);
    ZoweLocalStorage.initializeZoweLocalStorage(context.globalState, context.workspaceState);

    await FeatureFlags.init();

    await ProfilesUtils.initializeZoweProfiles((msg) => ZoweExplorerExtender.showZoweConfigError(msg));
    await ProfilesUtils.handleV1MigrationStatus();
    await Profiles.createInstance(ZoweLogger.imperativeLogger);

    const providers = await SharedTreeProviders.initializeProviders({
        ds: () => DatasetInit.initDatasetProvider(context),
        uss: () => USSInit.initUSSProvider(context),
        job: () => JobInit.initJobsProvider(context),
    });
    SharedInit.registerCommonCommands(context, providers);
    // eslint-disable-next-line deprecation/deprecation
    SharedInit.registerZosConsoleView(context);
    ZoweExplorerExtender.createInstance(providers.ds, providers.uss, providers.job);

    // Initialize table view context management
    await TableViewUtils.initialize(context);

    SharedInit.watchConfigProfile(context);
    await SharedInit.watchForZoweButtonClick();

    SharedInit.onDidActivateExtensionEmitter.fire();

    return ZoweExplorerApiRegister.getInstance();
}
/**
 * Called by VSCode on shutdown
 *
 * @export
 */
export async function deactivate(): Promise<void> {
    await ZoweSaveQueue.all();
    Constants.ACTIVATED = false;
    ZoweLogger.disposeZoweLogger();
}
