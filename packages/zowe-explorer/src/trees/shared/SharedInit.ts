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
import {
    FileManagement,
    handleError,
    Gui,
    CorrelatedError,
    IZoweTree,
    IZoweTreeNode,
    TableViewProvider,
    Validation,
    ZosEncoding,
    ZoweScheme,
    imperative,
    AuthHandler,
    FsAbstractUtils,
    UriFsInfo,
    FsJobsUtils,
} from "@zowe/zowe-explorer-api";
import { SharedActions } from "./SharedActions";
import { SharedHistoryView } from "./SharedHistoryView";
import { SharedTreeProviders } from "./SharedTreeProviders";
import { JobActions } from "../job/JobActions";
import { UssFSProvider } from "../uss/UssFSProvider";
import { Constants } from "../../configuration/Constants";
import { ConsoleCommandHandler } from "../../commands/ConsoleCommandHandler";
import { TsoCommandHandler } from "../../commands/TsoCommandHandler";
import { UnixCommandHandler } from "../../commands/UnixCommandHandler";
import { Profiles } from "../../configuration/Profiles";
import { SettingsConfig } from "../../configuration/SettingsConfig";
import { ZoweExplorerApiRegister } from "../../extending/ZoweExplorerApiRegister";
import { ConfigRedactManagement } from "../../management/ConfigRedactManagement";
import { LocalFileManagement } from "../../management/LocalFileManagement";
import { ReadOnlyManagement } from "../../management/ReadOnlyManagement";
import { ProfileManagement } from "../../management/ProfileManagement";
import { ZoweLogger } from "../../tools/ZoweLogger";
import { LoggerUtils } from "../../utils/LoggerUtils";
import { ProfilesUtils } from "../../utils/ProfilesUtils";
import { DatasetFSProvider } from "../dataset/DatasetFSProvider";
import type { Definitions } from "../../configuration/Definitions";
import { SharedUtils } from "./SharedUtils";
import { SharedContext } from "./SharedContext";
import { TreeViewUtils } from "../../utils/TreeViewUtils";
import { CertificateWizard } from "../../utils/CertificateWizard";
import { ZosConsoleViewProvider } from "../../zosconsole/ZosConsolePanel";
import { ZoweUriHandler } from "../../utils/UriHandler";
import { TroubleshootError } from "../../utils/TroubleshootError";
import { ReleaseNotes } from "../../utils/ReleaseNotes";
import { JobFSProvider } from "../job/JobFSProvider";
import { ZosmfRestClient } from "@zowe/core-for-zowe-sdk";
import * as zowex from "zowex-for-zowe-explorer";
import { WorkspaceTrustFlag } from "../../configuration/WorkspaceTrustFlag";
import { gateIfProjectChanged, getApprovedProjectDir, runExclusive } from "../../configuration/WorkspaceTrust";

export class SharedInit {
    public static lastFocusedNode: { provider: IZoweTree<IZoweTreeNode>; node: IZoweTreeNode };
    public static onDidActivateExtensionEmitter = new vscode.EventEmitter<void>();
    public static onDidActivateExtension = SharedInit.onDidActivateExtensionEmitter.event;

    private static isRestoringFocus = false;

    public static registerCommonCommands(context: vscode.ExtensionContext, providers: Definitions.IZoweProviders): void {
        ZoweLogger.trace("shared.init.registerCommonCommands called.");

        context.subscriptions.push(
            vscode.window.tabGroups.onDidChangeTabs(async (e) => {
                if (e.closed.length > 0 && !SharedInit.isRestoringFocus) {
                    const closedTab = e.closed[0];

                    if (
                        !(closedTab.input instanceof vscode.TabInputText) ||
                        (closedTab.input.uri.scheme !== ZoweScheme.DS &&
                            closedTab.input.uri.scheme !== ZoweScheme.USS &&
                            closedTab.input.uri.scheme !== ZoweScheme.Jobs)
                    ) {
                        return;
                    }

                    SharedInit.isRestoringFocus = true;
                    try {
                        const closedUri = closedTab.input.uri;

                        const allTabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
                        if (allTabs.length === 0) {
                            return;
                        }

                        const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;

                        let uriToFocus: vscode.Uri;

                        if (!activeTab || !(activeTab.input instanceof vscode.TabInputText)) {
                            // No active tab left (only tab was closed) — don't shift tree focus
                            return;
                        }
                        const activeUri = activeTab.input.uri;
                        const activeScheme = activeUri.scheme;

                        if (activeUri.path === closedUri.path) {
                            // Active tab is same as closed — focus closed node
                            return;
                        } else if (activeScheme !== ZoweScheme.DS && activeScheme !== ZoweScheme.USS && activeScheme !== ZoweScheme.Jobs) {
                            return;
                        } else {
                            // Active tab is a different Zowe resource — focus it
                            uriToFocus = activeUri;
                        }

                        const findNodeByUri = async (provider: IZoweTree<IZoweTreeNode>, uri: vscode.Uri): Promise<IZoweTreeNode | undefined> => {
                            const searchInChildren = async (nodes: IZoweTreeNode[]): Promise<IZoweTreeNode | undefined> => {
                                for (const node of nodes) {
                                    if (node.resourceUri?.path === uri.path) {
                                        return node;
                                    }
                                    if (node.children && node.children.length > 0) {
                                        const found = await searchInChildren(node.children);
                                        if (found) {
                                            return found;
                                        }
                                    }
                                }
                                return undefined;
                            };

                            const rootNodes = provider.mSessionNodes;
                            return searchInChildren(rootNodes);
                        };

                        const uriScheme = uriToFocus.scheme;
                        let provider: IZoweTree<IZoweTreeNode> | undefined;
                        if (uriScheme === ZoweScheme.DS && SharedTreeProviders.ds) {
                            provider = SharedTreeProviders.ds;
                        } else if (uriScheme === ZoweScheme.USS && SharedTreeProviders.uss) {
                            provider = SharedTreeProviders.uss;
                        } else if (uriScheme === ZoweScheme.Jobs && SharedTreeProviders.job) {
                            provider = SharedTreeProviders.job;
                        }

                        if (!provider) {
                            return;
                        }

                        const node = await findNodeByUri(provider, uriToFocus);
                        if (!node) {
                            return;
                        }

                        await provider.getTreeView().reveal(node, { select: true, focus: true });

                        const nodeLabel = typeof node.label === "string" ? node.label : node.label?.label || "item";
                        ZoweLogger.trace(`Focus restored to tree node: ${nodeLabel}`);
                    } catch (err) {
                        ZoweLogger.trace(`Could not restore focus to tree node: ${(err as Error).message ?? String(err)}`);
                    } finally {
                        SharedInit.isRestoringFocus = false;
                    }
                }
            })
        );

        // Update imperative.json to false only when VS Code setting is set to false
        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.updateSecureCredentials", (customCredentialManager?: string) => {
                ProfilesUtils.updateCredentialManagerSetting(customCredentialManager);
                ProfilesUtils.writeOverridesFile();
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.manualPoll", async (_args) => {
                if (vscode.window.activeTextEditor) {
                    // Notify spool provider for "manual poll" key event in open spool files
                    const doc = vscode.window.activeTextEditor.document;
                    if (SharedInit.isDocumentASpool(doc.uri)) {
                        await JobActions.spoolFilePollEvent(doc);
                    }
                }
            })
        );

        // Contribute the "Zowe Resources" view as a WebviewView panel in Zowe Explorer.
        context.subscriptions.push(vscode.window.registerWebviewViewProvider("zowe-resources", TableViewProvider.getInstance()));

        const commandProviders: Definitions.IZoweCommandProviders = {
            mvs: ConsoleCommandHandler.getInstance(),
            tso: TsoCommandHandler.getInstance(),
            uss: UnixCommandHandler.getInstance(),
        };

        // Zowe Native registrations
        const zoweExplorerApi = ZoweExplorerApiRegister.getInstance().getExplorerExtenderApi();
        context.subscriptions.push(...zowex.Utilities.registerCommands(context, zoweExplorerApi));
        context.subscriptions.push(zowex.SshClientCache.initialize(zoweExplorerApi.getProfilesCache()));
        zowex.handleNativeSshSettings(context);

        zowex.registerSshErrorCorrelations();

        // Webview for editing persistent items on Zowe Explorer
        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.editHistory", (node?: IZoweTreeNode) => {
                return new SharedHistoryView(context, providers, commandProviders, node);
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.displayReleaseNotes", () => {
                ReleaseNotes.display(context, true); // Always display when command is run
            })
        );

        // Display release notes on activation
        ReleaseNotes.display(context, false);

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.promptCredentials", async (node: IZoweTreeNode) => {
                await ProfilesUtils.promptCredentials(node);
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.profileManagement", async (node: IZoweTreeNode) => {
                await ProfileManagement.manageProfile(node);
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.all.config.exportRedacted", async () => {
                await ConfigRedactManagement.exportRedactedConfig();
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.changePassword", async (node: IZoweTreeNode) => {
                await ProfilesUtils.changePassword(node);
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.updateSchema", async () => {
                await SharedActions.updateSchemaCommand();
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.diff.useLocalContent", async (localUri) => {
                if (localUri.scheme === ZoweScheme.USS) {
                    await UssFSProvider.instance.diffOverwrite(localUri);
                } else if (localUri.scheme === ZoweScheme.DS) {
                    await DatasetFSProvider.instance.diffOverwrite(localUri);
                }
            })
        );
        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.diff.useRemoteContent", async (localUri) => {
                if (localUri.scheme === ZoweScheme.USS) {
                    await UssFSProvider.instance.diffUseRemote(localUri);
                } else if (localUri.scheme === ZoweScheme.DS) {
                    await DatasetFSProvider.instance.diffUseRemote(localUri);
                }
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.certificateWizard", async (opts) => {
                const certWizard = new CertificateWizard(context, opts);
                const ret = await certWizard.userSubmission.promise;
                certWizard.panel.dispose();
                return ret;
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand("zowe.executeNavCallback", async (callback: () => void | PromiseLike<void>) => {
                await callback();
            })
        );

        // Register functions & event listeners
        SharedInit.registerConfigurationListener(context, async (e) => {
            // Each step can await, and trust can be lost meanwhile: check again before each one.
            if (e.affectsConfiguration(Constants.SETTINGS_EXPERIMENTAL_NATIVE_SSH)) {
                if (SharedInit.holdIfUntrusted(e)) {
                    return;
                }
                zowex.handleNativeSshSettings(context);
            }
            // If the log folder location has been changed, update current log folder preference
            if (e.affectsConfiguration(Constants.SETTINGS_LOGS_FOLDER_PATH) || e.affectsConfiguration(Constants.LOGGER_SETTINGS)) {
                if (SharedInit.holdIfUntrusted(e)) {
                    return;
                }
                await SharedInit.initZoweLogger(context);
            }
            if (e.affectsConfiguration(Constants.SETTINGS_AUTOMATIC_PROFILE_VALIDATION)) {
                if (SharedInit.holdIfUntrusted(e)) {
                    return;
                }
                await Profiles.getInstance().refresh(ZoweExplorerApiRegister.getInstance());
                await SharedActions.refreshAll();
            }
            if (e.affectsConfiguration(Constants.SETTINGS_SECURE_CREDENTIALS_ENABLED)) {
                if (SharedInit.holdIfUntrusted(e)) {
                    return;
                }
                await vscode.commands.executeCommand("zowe.updateSecureCredentials");
            }
            if (e.affectsConfiguration(Constants.SETTINGS_ZOSMF_MAX_CONCURRENT_REQUESTS)) {
                if (SharedInit.holdIfUntrusted(e)) {
                    return;
                }
                const maxConcurrentRequests = SettingsConfig.getDirectValue(
                    Constants.SETTINGS_ZOSMF_MAX_CONCURRENT_REQUESTS,
                    Constants.ZOSMF_DEFAULT_MAX_CONCURRENT_REQUESTS
                );
                ZosmfRestClient.setThrottlingOptions({
                    maxConcurrentRequests,
                });
                ZoweLogger.info(`z/OSMF throttling set to ${maxConcurrentRequests} concurrent requests.`);
            }
            if (e.affectsConfiguration(Constants.SETTINGS_ZOSMF_QUEUE_TIMEOUT)) {
                if (SharedInit.holdIfUntrusted(e)) {
                    return;
                }
                const queueTimeout = SettingsConfig.getDirectValue(
                    Constants.SETTINGS_ZOSMF_QUEUE_TIMEOUT,
                    Constants.ZOSMF_DEFAULT_REQUEST_QUEUE_TIMEOUT
                );
                ZosmfRestClient.setThrottlingOptions({
                    queueTimeout,
                });
                ZoweLogger.info(`z/OSMF queue timeout set to ${queueTimeout} milliseconds.`);
            }
            if (e.affectsConfiguration(Constants.SETTINGS_READ_ONLY_RULES)) {
                if (SharedInit.holdIfUntrusted(e)) {
                    return;
                }
                await SharedTreeProviders.ds?.refresh();
                await SharedTreeProviders.uss?.refresh();
            }
        });

        context.subscriptions.push(
            ZoweExplorerApiRegister.getInstance().onProfileUpdated((profile) => SharedUtils.handleProfileChange(providers, profile))
        );

        if (providers.ds || providers.uss) {
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.openRecentMember", () => SharedActions.openRecentMemberPrompt(providers.ds, providers.uss))
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.searchInAllLoadedItems", async () =>
                    SharedActions.searchInAllLoadedItems(providers.ds, providers.uss)
                )
            );
        }
        if (providers.ds || providers.uss || providers.job) {
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.disableValidation", (node) => {
                    Profiles.getInstance().disableValidation(node);
                    SharedTreeProviders.getProviderForNode(node).refreshElement(node);
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.enableValidation", (node) => {
                    Profiles.getInstance().enableValidation(node);
                    SharedTreeProviders.getProviderForNode(node).refreshElement(node);
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.ssoLogin", (node: IZoweTreeNode) => SharedTreeProviders.getProviderForNode(node).ssoLogin(node))
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.ssoLogout", (node: IZoweTreeNode) =>
                    SharedTreeProviders.getProviderForNode(node).ssoLogout(node)
                )
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.deleteProfile", (node: IZoweTreeNode) => Profiles.getInstance().deleteProfile(node))
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.editSession", async (node: IZoweTreeNode) => {
                    await SharedTreeProviders.getProviderForNode(node).editSession(node);
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand(
                    "zowe.removeSession",
                    async (node: IZoweTreeNode, nodeList: IZoweTreeNode[], hideFromAllTrees: boolean) => {
                        const selectedNodes = SharedUtils.getSelectedNodeList(node, nodeList).filter((sNode) => SharedContext.isSession(sNode));
                        for (const item of selectedNodes) {
                            SharedTreeProviders.getProviderForNode(item).deleteSession(item, hideFromAllTrees);
                        }
                        if (selectedNodes.length) {
                            await TreeViewUtils.fixVsCodeMultiSelect(SharedTreeProviders.getProviderForNode(selectedNodes[0]));
                        }
                    }
                )
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.saveSearch", async (node: IZoweTreeNode) => {
                    await SharedTreeProviders.getProviderForNode(node).saveSearch(node);
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.addFavorite", async (node: IZoweTreeNode, nodeList: IZoweTreeNode[]) => {
                    const selectedNodes = SharedUtils.getSelectedNodeList(node, nodeList);
                    for (const item of selectedNodes) {
                        await SharedTreeProviders.getProviderForNode(item).addFavorite(item);
                    }
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.removeFavorite", async (node: IZoweTreeNode, nodeList: IZoweTreeNode[]) => {
                    const selectedNodes = SharedUtils.getSelectedNodeList(node, nodeList);
                    for (const item of selectedNodes) {
                        await SharedTreeProviders.getProviderForNode(item).removeFavorite(item);
                    }
                })
            );
            context.subscriptions.push(vscode.commands.registerCommand("zowe.addToWorkspace", SharedUtils.addToWorkspace));
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.removeFavProfile", (node: IZoweTreeNode) =>
                    SharedTreeProviders.getProviderForNode(node).removeFavProfile(node.label as string, true)
                )
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.openWithEncoding", async (node: IZoweTreeNode, encoding?: ZosEncoding): Promise<void> => {
                    const treeProvider = SharedTreeProviders.getProviderForNode(node);
                    if (treeProvider.openWithEncoding) {
                        await treeProvider.openWithEncoding(node, encoding);
                    } else {
                        throw new Error("Method not implemented.");
                    }
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.issueTsoCmd", async (node?, command?) => {
                    if (node) {
                        await commandProviders.tso.issueTsoCommand(node.session, command, node);
                    } else {
                        await commandProviders.tso.issueTsoCommand();
                    }
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.issueUnixCmd", async (node?, command?) => {
                    if (node) {
                        await commandProviders.uss.issueUnixCommand(node, command);
                    } else {
                        await commandProviders.uss.issueUnixCommand();
                    }
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.issueMvsCmd", async (node?, command?) => {
                    if (node) {
                        await commandProviders.mvs.issueMvsCommand(node.session, command, node);
                    } else {
                        await commandProviders.mvs.issueMvsCommand();
                    }
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.selectForCompare", (node: IZoweTreeNode) => {
                    LocalFileManagement.selectFileForCompare(node);
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.compareWithSelected", async (node: IZoweTreeNode) => {
                    await LocalFileManagement.compareChosenFileContent(node);
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.compareWithSelectedReadOnly", async (node: IZoweTreeNode) => {
                    await LocalFileManagement.compareChosenFileContent(node, true);
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.compareFileStarted", (): boolean => {
                    return LocalFileManagement.fileSelectedToCompare;
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.copyExternalLink", (node: IZoweTreeNode) => SharedUtils.copyExternalLink(context, node))
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.revealOutputChannel", (): void => {
                    ZoweLogger.zeOutputChannel.show();
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand(
                    "zowe.troubleshootError",
                    (error: CorrelatedError, stackTrace?: string) => new TroubleshootError(context, { error, stackTrace })
                )
            );
            context.subscriptions.push(vscode.window.registerUriHandler(ZoweUriHandler.getInstance()));
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.placeholderCommand", () => {
                    // This command does nothing, its here to let us disable individual items in the tree view
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.setupRemoteWorkspaceFolders", async (profileType?: string) => {
                    await this.setupRemoteWorkspaceFolders(undefined, profileType);
                })
            );

            ReadOnlyManagement.initialize(context);
            context.subscriptions.push(
                ReadOnlyManagement.onDidChange(() => {
                    for (const [scheme, provider] of [
                        [ZoweScheme.DS, DatasetFSProvider.instance],
                        [ZoweScheme.USS, UssFSProvider.instance],
                    ] as const) {
                        const events = vscode.workspace.textDocuments
                            .filter((doc) => (doc.uri.scheme as ZoweScheme) === scheme)
                            .map((doc) => ({ type: vscode.FileChangeType.Changed, uri: doc.uri }));
                        if (events.length > 0) {
                            provider.fireSoon(...events);
                        }
                    }
                })
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.readOnly.makeReadOnly", async (target: IZoweTreeNode | vscode.Uri) =>
                    SharedActions.toggleReadOnly(target, true)
                )
            );
            context.subscriptions.push(
                vscode.commands.registerCommand("zowe.readOnly.makeReadWrite", async (target: IZoweTreeNode | vscode.Uri) =>
                    SharedActions.toggleReadOnly(target, false)
                )
            );

            // initialize the Constants.filesToCompare array during initialization
            LocalFileManagement.resetCompareSelection();
        }

        const maxConcurrentRequests = SettingsConfig.getDirectValue(
            Constants.SETTINGS_ZOSMF_MAX_CONCURRENT_REQUESTS,
            Constants.ZOSMF_DEFAULT_MAX_CONCURRENT_REQUESTS
        );
        const queueTimeout = SettingsConfig.getDirectValue(Constants.SETTINGS_ZOSMF_QUEUE_TIMEOUT, Constants.ZOSMF_DEFAULT_REQUEST_QUEUE_TIMEOUT);
        ZosmfRestClient.setThrottlingOptions({ maxConcurrentRequests, queueTimeout });
        ZoweLogger.info(`z/OSMF throttling set to ${maxConcurrentRequests} concurrent requests.`);
        ZoweLogger.info(`z/OSMF queue timeout set to ${queueTimeout} milliseconds.`);

        SharedInit.onDidActivateExtension((_e) => vscode.commands.executeCommand("zowe.setupRemoteWorkspaceFolders", "zosmf"));

        // Prevent VS Code from restoring selected the webview panels after restart
        // This is a workaround for issue where the webview panels are not restored properly when VS Code is closed & reopened
        context.subscriptions.push(
            vscode.window.registerWebviewPanelSerializer("ZEAPIWebview", {
                deserializeWebviewPanel(panel) {
                    if (panel.title.startsWith(Constants.RELEASE_NOTES_PANEL_TITLE) || panel.title.startsWith(Constants.SHARED_HISTORY_PANEL_TITLE)) {
                        panel.dispose();
                    }
                    return Promise.resolve();
                },
            })
        );
    }

    public static isDocumentASpool(uri: vscode.Uri): boolean {
        const entry = JobFSProvider.instance.lookup(uri, false);
        return FsJobsUtils.isSpoolEntry(entry);
    }

    private static projectConfigWatcher: vscode.FileSystemWatcher | undefined;

    private static attachConfigWatcherHandlers(watcher: vscode.FileSystemWatcher): void {
        watcher.onDidCreate(
            SharedUtils.debounceAsync(async () => {
                ZoweLogger.info(vscode.l10n.t("Team config file created, refreshing Zowe Explorer."));
                await SharedActions.refreshAll();
                ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.CREATE);
            }, 100) // eslint-disable-line no-magic-numbers
        );
        watcher.onDidDelete(
            SharedUtils.debounceAsync(async () => {
                ZoweLogger.info(vscode.l10n.t("Team config file deleted, refreshing Zowe Explorer."));
                await SharedActions.refreshAll();
                ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.DELETE);
            }, 100) // eslint-disable-line no-magic-numbers
        );
        watcher.onDidChange(
            SharedUtils.debounceAsync(async () => {
                ZoweLogger.info(vscode.l10n.t("Team config file updated, refreshing Zowe Explorer."));
                await SharedActions.refreshAll();
                ZoweExplorerApiRegister.getInstance().onProfilesUpdateEmitter.fire(Validation.EventType.UPDATE);
            }, 100) // eslint-disable-line no-magic-numbers
        );
    }

    /** Recreates the team config watcher for the approved project folder, or just removes it when there is none. Call whenever trust is granted or revoked. */
    public static rebindProjectConfigWatcher(context: vscode.ExtensionContext): void {
        SharedInit.projectConfigWatcher?.dispose();
        SharedInit.projectConfigWatcher = undefined;
        const projectDir = getApprovedProjectDir();
        if (projectDir != null) {
            const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(projectDir, "{zowe.config,zowe.config.user}.json"));
            SharedInit.attachConfigWatcherHandlers(watcher);
            SharedInit.projectConfigWatcher = watcher;
            context.subscriptions.push(watcher);
        }
    }

    public static watchConfigProfile(context: vscode.ExtensionContext): void {
        ZoweLogger.trace("shared.init.watchConfigProfile called.");
        const homeWatcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(FileManagement.getZoweDir(), "{zowe.config,zowe.config.user}.json")
        );
        SharedInit.attachConfigWatcherHandlers(homeWatcher);
        context.subscriptions.push(homeWatcher);

        SharedInit.rebindProjectConfigWatcher(context);

        try {
            const zoweWatcher = imperative.EventOperator.getWatcher().subscribeUser(
                imperative.ZoweUserEvents.ON_VAULT_CHANGED,
                SharedUtils.debounceAsync(async () => {
                    ZoweLogger.info(vscode.l10n.t("Changes in the credential vault detected, refreshing Zowe Explorer."));
                    AuthHandler.unlockAllProfiles();
                    await ProfilesUtils.readConfigFromDisk();
                    await SharedActions.refreshAll();
                    ZoweExplorerApiRegister.getInstance().onVaultUpdateEmitter.fire(Validation.EventType.UPDATE);
                }, 100) // eslint-disable-line no-magic-numbers
            );
            context.subscriptions.push(new vscode.Disposable(zoweWatcher.close.bind(zoweWatcher)));
        } catch (err) {
            Gui.errorMessage("Unable to watch for vault changes. " + JSON.stringify(err));
        }

        try {
            const zoweWatcher = imperative.EventOperator.getWatcher().subscribeShared(
                imperative.ZoweSharedEvents.ON_CREDENTIAL_MANAGER_CHANGED,
                async () => {
                    ZoweLogger.info(vscode.l10n.t("Changes in credential management detected, refreshing Zowe Explorer."));
                    await ProfilesUtils.setupProfileInfo();
                    await SharedActions.refreshAll();
                    ZoweExplorerApiRegister.getInstance().onCredMgrUpdateEmitter.fire(Validation.EventType.UPDATE);
                }
            );
            context.subscriptions.push(new vscode.Disposable(zoweWatcher.close.bind(zoweWatcher)));
        } catch (err) {
            Gui.errorMessage("Unable to watch for credential manager changes. " + JSON.stringify(err));
        }
    }

    public static initSubscribers(context: vscode.ExtensionContext, theProvider: IZoweTree<IZoweTreeNode>): void {
        ZoweLogger.trace("shared.init.initSubscribers called.");
        const theTreeView = theProvider.getTreeView();
        context.subscriptions.push(theTreeView);
        context.subscriptions.push(
            vscode.workspace.onDidChangeWorkspaceFolders(async (e) => {
                // A changed project folder needs a reload: don't read anything. Checked here too, so
                // this doesn't depend on the trust listener in extension.ts running first.
                if (gateIfProjectChanged()) {
                    return;
                }
                // Wait for the trust check this folder change started (it may disable Zowe
                // Explorer), so remote folders are read only after it finishes.
                await runExclusive(() => Promise.resolve());
                await SharedInit.setupRemoteWorkspaceFolders(e);
            })
        );
        theTreeView.onDidCollapseElement(async (e) => {
            await theProvider.onCollapsibleStateChange?.(e.element, vscode.TreeItemCollapsibleState.Collapsed);
        });
        theTreeView.onDidExpandElement(async (e) => {
            await theProvider.onCollapsibleStateChange?.(e.element, vscode.TreeItemCollapsibleState.Expanded);
        });

        theTreeView.onDidChangeSelection((e) => {
            if (e.selection.length > 0) {
                SharedInit.lastFocusedNode = {
                    provider: theProvider,
                    node: e.selection[0],
                };
            }
        });
    }

    private static configListeners: ((e: vscode.ConfigurationChangeEvent) => Promise<void>)[] = [];
    private static deferredConfigChanges = new Set<vscode.ConfigurationChangeEvent>();

    /**
     * Registers a settings listener that only acts while Zowe Explorer is trusted. Changes made
     * while it isn't are held and replayed by
     * {@link replayDeferredConfigChanges} once trust is granted, so a workspace setting can't
     * trigger actions such as a credential manager update or clearing history in the meantime.
     */
    public static registerConfigurationListener(
        context: vscode.ExtensionContext,
        listener: (e: vscode.ConfigurationChangeEvent) => Promise<void>
    ): void {
        SharedInit.configListeners.push(listener);
        context.subscriptions.push(
            vscode.workspace.onDidChangeConfiguration(async (e) => {
                if (!WorkspaceTrustFlag.isTrusted) {
                    SharedInit.deferredConfigChanges.add(e);
                    return;
                }
                await listener(e);
            }),
            { dispose: () => (SharedInit.configListeners = SharedInit.configListeners.filter((l) => l !== listener)) }
        );
    }

    /**
     * For listeners that run several steps: true (and the change is held for later) if Zowe
     * Explorer is no longer trusted, so the remaining steps wait until trust is granted again.
     */
    public static holdIfUntrusted(e: vscode.ConfigurationChangeEvent): boolean {
        if (WorkspaceTrustFlag.isTrusted) {
            return false;
        }
        SharedInit.deferredConfigChanges.add(e);
        return true;
    }

    /**
     * Replays settings changes held while Zowe Explorer wasn't trusted, merged into one change so
     * each listener runs once. Listeners read the current values. If Zowe Explorer becomes
     * untrusted again partway through, the changes stay held.
     */
    public static async replayDeferredConfigChanges(): Promise<void> {
        const changes = [...SharedInit.deferredConfigChanges];
        if (changes.length === 0) {
            return;
        }
        SharedInit.deferredConfigChanges.clear();
        const merged: vscode.ConfigurationChangeEvent = {
            affectsConfiguration: (section, scope) => changes.some((change) => change.affectsConfiguration(section, scope)),
        };
        for (const listener of SharedInit.configListeners) {
            if (!WorkspaceTrustFlag.isTrusted) {
                // Listeners only read current values, so running one again later is harmless.
                for (const change of changes) {
                    SharedInit.deferredConfigChanges.add(change);
                }
                return;
            }
            try {
                await listener(merged);
            } catch (err) {
                ZoweLogger.warn(`Applying a settings change after trust was granted failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
    }

    // Set when remote workspace folders were skipped because Zowe Explorer wasn't trusted.
    private static remoteFoldersPending = false;

    /** Reads the remote workspace folders skipped while Zowe Explorer wasn't trusted. Called when a disabled session resumes after trust is granted. */

    public static async replaySkippedRemoteWorkspaceFolders(): Promise<void> {
        if (!SharedInit.remoteFoldersPending) {
            return;
        }
        SharedInit.remoteFoldersPending = false;
        await SharedInit.setupRemoteWorkspaceFolders();
    }

    public static async setupRemoteWorkspaceFolders(e?: vscode.WorkspaceFoldersChangeEvent, profileType?: string): Promise<void> {
        // Reopened zowe-ds/zowe-uss folders are read with the user's credentials, so don't read them before trust is granted.
        if (!WorkspaceTrustFlag.isTrusted) {
            // Read them once trust is granted (all current remote folders, so none are missed).
            SharedInit.remoteFoldersPending = true;
            return;
        }
        const profInfo = Profiles.getInstance();
        const uriMap = new Map<string, UriFsInfo>();
        const profileNames = new Set<string>(profInfo.getProfiles(profileType).map((prof) => prof.name));
        // Perform remote lookup for workspace folders that fit the `zowe-ds` or `zowe-uss` schemes.
        const newWorkspaces = (e?.added ?? vscode.workspace.workspaceFolders ?? [])
            .filter((f) => f.uri.scheme === ZoweScheme.DS || f.uri.scheme === ZoweScheme.USS)
            .filter((f) => {
                const uriInfo = FsAbstractUtils.getInfoForUri(f.uri, profInfo);
                uriMap[f.uri.path] = uriInfo;
                return profileNames.has(uriInfo.profileName);
            });
        const readDirRequests = [];
        for (const folder of newWorkspaces) {
            const uriInfo: UriFsInfo = uriMap[folder.uri.path];
            const session = ZoweExplorerApiRegister.getInstance().getCommonApi(uriInfo.profile).getSession(uriInfo.profile);
            try {
                if (ProfilesUtils.hasNoCredentials(session.ISession, uriInfo.profile)) {
                    continue;
                }
                readDirRequests.push(vscode.workspace.fs.readDirectory(folder.uri));
            } catch (err) {
                void handleError(err, (error) => {
                    ZoweLogger.error(error.message);
                });
            }
        }
        try {
            await Promise.all(readDirRequests);
        } catch (err) {
            void handleError(err, (error) => {
                ZoweLogger.error(error.message);
            });
        }
        if (profileType !== "zosmf" && newWorkspaces.length > 0) {
            await vscode.commands.executeCommand("workbench.files.action.refreshFilesExplorer");
        }
    }

    /**
     * Listener for when Zowe button is clicked on activity bar,
     * this event only fires one time upon clicking the Zowe button the first time.
     * @returns Promise<void>
     */
    public static async watchForZoweButtonClick(): Promise<void> {
        const availableTreeProviders: string[] = Object.keys(SharedTreeProviders.providers).filter(
            (provider) => (SharedTreeProviders.providers[provider] as IZoweTree<IZoweTreeNode>).getTreeView() !== undefined
        );
        if (!availableTreeProviders.length) {
            return;
        }
        for (const availableTreeProvider of availableTreeProviders) {
            const treeView: vscode.TreeView<IZoweTreeNode> = SharedTreeProviders.providers[availableTreeProvider].getTreeView();
            // handle case where Zowe Explorer is already visible when loading VS Code
            if (treeView.visible) {
                await SharedInit.initZoweExplorerUI();
            }
            // Wait for visible tree provider and activate UI
            treeView.onDidChangeVisibility(async () => {
                await SharedInit.initZoweExplorerUI();
            });
        }
    }

    public static async initZoweLogger(context: vscode.ExtensionContext): Promise<void> {
        const logsPath = await ZoweLogger.initializeZoweLogger(context);
        ZoweLogger.zeOutputChannel = await LoggerUtils.initVscLogger(context, logsPath);
    }

    /**
     *
     * @param context @deprecated
     */
    public static registerZosConsoleView(context: vscode.ExtensionContext): void {
        // eslint-disable-next-line deprecation/deprecation
        const provider = new ZosConsoleViewProvider(context.extensionUri);
        // eslint-disable-next-line deprecation/deprecation
        context.subscriptions.push(vscode.window.registerWebviewViewProvider(ZosConsoleViewProvider.viewType, provider));
    }

    /**
     * Initialize Zowe Explorer UI functions
     * Function can only run one time during runtime, otherwise it will immediately return
     * @returns Promise<void>
     */
    private static async initZoweExplorerUI(): Promise<void> {
        if (Constants.ACTIVATED) {
            return;
        }
        await SettingsConfig.standardizeSettings();
        ZoweLogger.info(vscode.l10n.t(`Zowe Explorer has activated successfully.`));
        Constants.ACTIVATED = true;
    }
}
