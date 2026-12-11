import { ProfileConstants } from "@zowe/core-for-zowe-sdk";
import { type ISshSession, Shell, SshSession } from "@zowe/zos-uss-for-zowe-sdk";
import { Client } from "ssh2";
import * as vscode from "vscode";
import { Gui, ZoweVsCodeExtension, imperative } from "@zowe/zowe-explorer-api";
import {
    AbstractConfigManager,
    ZSshUtils,
    type IDisposable,
    type inputBoxOpts,
    MESSAGE_TYPE,
    type PrivateKeyWarningOptions,
    type ProgressCallback,
    type PromptForProfileOptions,
    type qpItem,
    type qpOpts,
} from "@zowe/zowex-for-zowe-sdk";
import { SshClientCache } from "./SshClientCache";
import { SshHostKeyPrompts } from "./SshHostKeyPrompts";

interface ProfileValidator {
    validateConfig(config: ISshSession, askForPassword?: boolean): Promise<Partial<ISshSession> | undefined>;
}

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 30_000;

export class VscePromptApi extends AbstractConfigManager {
    private readonly trustedHostKeys = new Map<string, string>();

    public constructor(private readonly profileInfo: imperative.ProfileInfo) {
        super(profileInfo);
        const validator = this as unknown as ProfileValidator;
        const validateConfig = validator.validateConfig.bind(this);
        validator.validateConfig = async (config, askForPassword): Promise<Partial<ISshSession> | undefined> => {
            const hostKey = await this.verifySetupHost(config);
            return validateConfig({ ...config, hostKey }, askForPassword);
        };
    }

    public async promptForProfile(profileName?: string, options?: PromptForProfileOptions): Promise<imperative.IProfileLoaded | undefined> {
        this.trustedHostKeys.clear();
        let profile: imperative.IProfileLoaded | undefined;
        try {
            profile = await super.promptForProfile(profileName, options);
        } catch (err) {
            if (err instanceof vscode.CancellationError) {
                return undefined;
            }
            throw err;
        }
        if (profile?.profile) {
            // The SDK's named-profile shortcut returns the properties without the profile name.
            profile.name ??= profileName;
            const key = this.trustedHostKeys.get(this.hostId(profile.profile.host, profile.profile.port));
            if (key) {
                profile.profile.hostKey = key;
                try {
                    await SshHostKeyPrompts.saveHostKey(profile, this.profileInfo, key);
                } catch (err) {
                    imperative.Logger.getAppLogger().error("Could not save SSH host key: %s", (err as Error).message);
                    Gui.warningMessage(
                        vscode.l10n.t("Could not save the host key to the ssh profile; you may be asked to confirm it again next time.")
                    );
                }
            }
        }
        return profile;
    }

    private async verifySetupHost(config: ISshSession): Promise<string | undefined> {
        if (config.insecure === true || (config.hostKey && config.hostKey !== "undefined")) {
            return config.hostKey;
        }
        const hostId = this.hostId(config.hostname, config.port);
        const accepted = this.trustedHostKeys.get(hostId);
        if (accepted) {
            return accepted;
        }

        // End this credential-free handshake at key exchange.
        const session = new SshSession({ hostname: config.hostname, port: config.port });
        const client = new Client();
        let key: Buffer;
        try {
            const connection = ZSshUtils.buildSshConfig(session);
            key = await new Promise<Buffer>((resolve, reject) => {
                client.on("error", reject);
                client.once("close", () => reject(new Error(vscode.l10n.t("SSH connection closed before presenting a host key."))));
                client.connect({
                    ...connection,
                    username: config.user ?? "",
                    readyTimeout: config.handshakeTimeout || this.getClientSetting<number>("handshakeTimeout") || DEFAULT_HANDSHAKE_TIMEOUT_MS,
                    hostVerifier: (presented: Buffer) => {
                        resolve(presented);
                        return false;
                    },
                });
            });
        } catch (err) {
            this.showMessage((err as Error).message, MESSAGE_TYPE.ERROR);
            throw new vscode.CancellationError();
        } finally {
            client.destroy();
        }

        SshHostKeyPrompts.attach(session, (trustedKey) => {
            this.trustedHostKeys.set(hostId, trustedKey);
        });
        // The USS SDK rejects revoked keys and known_hosts read errors before calling the UI hook.
        const prompt = session.hostKeyVerifier!;
        let handledByPrompt = false;
        session.hostKeyVerifier = (info): Promise<boolean> => {
            handledByPrompt = true;
            return prompt(info);
        };
        const verified = await new Promise<boolean>((resolve) => Shell.hostVerifier(session)(key, resolve));
        if (!verified) {
            if (!handledByPrompt) {
                this.showMessage(
                    vscode.l10n.t("SSH host key verification failed for {0}. Check known_hosts before reconnecting.", config.hostname ?? ""),
                    MESSAGE_TYPE.ERROR
                );
            }
            throw new vscode.CancellationError();
        }
        // A matching known_hosts entry needs no profile pin.
        return this.trustedHostKeys.get(hostId);
    }

    private hostId(host: string | undefined, port: number | undefined): string {
        return JSON.stringify([host, port ?? SshSession.DEFAULT_SSH_PORT]);
    }

    protected showMessage(message: string, messageType: MESSAGE_TYPE): void {
        switch (messageType) {
            case MESSAGE_TYPE.INFORMATION:
                vscode.window.showInformationMessage(message);
                break;
            case MESSAGE_TYPE.WARNING:
                vscode.window.showWarningMessage(message);
                break;
            case MESSAGE_TYPE.ERROR:
                vscode.window.showErrorMessage(message);
                break;
            default:
                break;
        }
    }
    protected async showInputBox(opts: inputBoxOpts): Promise<string | undefined> {
        return vscode.window.showInputBox({ ignoreFocusOut: true, ...opts });
    }

    protected async withProgress<T>(message: string, task: (progress: ProgressCallback) => Promise<T>): Promise<T> {
        return await Gui.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: message,
                cancellable: false,
            },
            async (progress) => {
                return await task((percent) => progress.report({ increment: percent }));
            }
        );
    }
    protected async showMenu(opts: qpOpts): Promise<string | undefined> {
        const quickPick = vscode.window.createQuickPick();
        Object.assign(quickPick, {
            items: opts.items,
            title: opts.title,
            placeholder: opts.placeholder,
            ignoreFocusOut: true,
        });

        return await new Promise<string | undefined>((resolve) => {
            quickPick.onDidAccept(() => {
                resolve(quickPick.selectedItems[0]?.label);
                quickPick.hide();
            });
            quickPick.onDidHide(() => resolve(undefined)); // Handle case when user cancels
            quickPick.show();
        });
    }

    protected async showCustomMenu(opts: qpOpts): Promise<qpItem | undefined> {
        const quickPick = vscode.window.createQuickPick<vscode.QuickPickItem>();

        const mappedItems = opts.items.map((item) =>
            item.separator ? { label: item.label, kind: vscode.QuickPickItemKind.Separator } : { label: item.label, description: item.description }
        );

        quickPick.items = mappedItems;

        Object.assign(quickPick, {
            title: opts.title,
            placeholder: opts.placeholder,
            ignoreFocusOut: true,
        });

        const customItem = {
            label: ">",
            description: "Custom SSH Host",
        };

        quickPick.onDidChangeValue((value) => {
            if (value) {
                customItem.label = `> ${value}`;
                quickPick.items = [{ label: customItem.label, description: customItem.description }, ...mappedItems];
            } else {
                quickPick.items = mappedItems;
            }
        });

        return new Promise<qpItem | undefined>((resolve) => {
            quickPick.onDidAccept(() => {
                const selection = quickPick.selectedItems[0];
                if (selection) {
                    if (selection.label.startsWith(">")) {
                        resolve({
                            label: selection.label.slice(1).trim(),
                            description: "Custom SSH Host",
                        });
                    } else {
                        resolve({
                            label: selection.label,
                            description: selection.description,
                        });
                    }
                }
                quickPick.hide();
            });
            quickPick.onDidHide(() => resolve(undefined));
            quickPick.show();
        });
    }

    protected getCurrentDir(): string | undefined {
        return ZoweVsCodeExtension.workspaceRoot?.uri.fsPath;
    }

    protected getProfileSchemas(): imperative.IProfileTypeConfiguration[] {
        const profCache = SshClientCache.inst.profilesCache;

        return [
            ...profCache.getCoreProfileTypes(),
            ...profCache.getConfigArray(),
            ProfileConstants.BaseProfile,
        ] as imperative.IProfileTypeConfiguration[];
    }

    protected async showPrivateKeyWarning(opts: PrivateKeyWarningOptions): Promise<boolean> {
        const quickPick = vscode.window.createQuickPick();

        const items = [
            {
                label: "$(check) Accept and continue",
                description: "Keep the invalid private key comment and proceed",
                action: "continue",
            },
            {
                label: "$(trash) Delete comment and continue",
                description: "Remove the private key comment and proceed",
                action: "delete",
            },
            {
                label: "$(discard) Undo and cancel",
                description: "Restore the private key and cancel the operation",
                action: "undo",
            },
        ];

        quickPick.items = items;
        quickPick.title = "Invalid Private Key";
        quickPick.placeholder = `Private key for "${opts.profileName}" is invalid and was moved to a comment. How would you like to proceed?`;
        quickPick.ignoreFocusOut = true;

        const action = await new Promise<string | undefined>((resolve) => {
            quickPick.onDidAccept(() => {
                const selectedItem = quickPick.selectedItems[0] as (typeof items)[0];
                resolve(selectedItem?.action);
                quickPick.hide();
            });
            quickPick.onDidHide(() => resolve(undefined));
            quickPick.show();
        });

        switch (action) {
            case "delete":
            case "continue":
                if ("delete" === action && opts.onDelete) {
                    await opts.onDelete();
                }
                return true;
            default:
                if (opts.onUndo) {
                    await opts.onUndo();
                }
                return false;
        }
    }

    protected storeServerPath(host: string, path: string): void {
        SshClientCache.inst.storeServerPath(host, path);
    }

    protected getClientSetting<T>(setting: keyof ISshSession): T | undefined {
        const settingMap: { [K in keyof ISshSession]: string } = {
            handshakeTimeout: "zowex.defaultHandshakeTimeout",
        };
        return settingMap[setting] ? vscode.workspace.getConfiguration("zowe").get<T>(settingMap[setting]) : undefined;
    }

    protected showStatusBar(): IDisposable | undefined {
        return Gui.setStatusBarMessage("$(loading~spin) Attempting SSH connection");
    }
}
