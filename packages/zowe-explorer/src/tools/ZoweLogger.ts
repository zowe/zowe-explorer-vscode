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

/* eslint-disable @typescript-eslint/restrict-plus-operands */

import * as vscode from "vscode";
import * as loggerConfig from "../../log4jsconfig.json";
import * as path from "path";
import { Gui, handleError, imperative, MessageSeverity, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import type { Config, LayoutFunction, LayoutsParam, LoggingEvent } from "log4js";

export class ZoweLogger {
    public static zeOutputChannel: vscode.OutputChannel;
    public static log: imperative.Logger;
    private static defaultLogLevel = "INFO";
    private static zeLogLevel: string;

    private static impLogger: imperative.Logger;

    /**
     * Reads a setting from user scope only (ignores workspace/folder values). Implemented
     * locally because importing SettingsConfig here would create a circular dependency
     * (SettingsConfig -> ZoweLocalStorage -> ZoweLogger).
     */
    private static userScopedSetting<T>(section: string, key: string): T | undefined {
        const info = vscode.workspace.getConfiguration(section).inspect<T>(key);
        return info?.globalValue ?? info?.defaultValue;
    }

    public static async initializeZoweLogger(context: vscode.ExtensionContext): Promise<string> {
        try {
            // Until the workspace is trusted, only user-level settings may decide where logs
            // are written; activateFully re-initializes the logger with workspace-effective
            // values once trust is granted.
            const customPath =
                ZoweVsCodeExtension.isWorkspaceTrusted === true
                    ? ZoweVsCodeExtension.customLoggingPath
                    : ZoweLogger.userScopedSetting<string>("zowe", "files.logsFolder.path") || undefined;
            const logsPath: string = customPath ?? context.extensionPath;
            this.initializeImperativeLogger(logsPath);
            return logsPath;
        } catch (err) {
            // Don't log error if logger failed to initialize
            await handleError(err, async (error) => {
                const errorMessage = vscode.l10n.t("Error encountered while activating and initializing logger");
                await Gui.errorMessage(`${errorMessage}: ${error.message}`);
            });
        }
    }

    /**
     * Initializes Imperative Logger
     * @param logsPath File path for logs folder defined in preferences
     */
    private static initializeImperativeLogger(logsPath: string): void {
        const zeLogLevel = ZoweLogger.getLogSetting();
        const loggerConfigCopy = JSON.parse(JSON.stringify(loggerConfig));
        for (const appenderName of Object.keys(loggerConfigCopy.log4jsConfig.appenders)) {
            loggerConfigCopy.log4jsConfig.appenders[appenderName].filename = path.join(
                logsPath,
                loggerConfigCopy.log4jsConfig.appenders[appenderName].filename
            );
            loggerConfigCopy.log4jsConfig.categories[appenderName].level = zeLogLevel;
        }
        loggerConfigCopy.log4jsConfig.appenders.vscodeOutputChannel = {
            type: { configure: this.zoweOutputChannelAppenderConfigurer.bind(this) },
            layout: loggerConfigCopy.log4jsConfig.appenders.app.layout,
        };
        loggerConfigCopy.log4jsConfig.categories.app.appenders.push("vscodeOutputChannel");
        imperative.Logger.initLogger(loggerConfigCopy);
        this.impLogger = imperative.Logger.getAppLogger();
    }

    public static trace(message: string): void {
        this.writeLogMessage(message, MessageSeverity.TRACE);
    }

    public static debug(message: string): void {
        this.writeLogMessage(message, MessageSeverity.DEBUG);
    }

    public static info(message: string): void {
        this.writeLogMessage(message, MessageSeverity.INFO);
    }

    public static warn(message: string): void {
        this.writeLogMessage(message, MessageSeverity.WARN);
    }

    public static error(message: string): void {
        this.writeLogMessage(message, MessageSeverity.ERROR);
    }

    public static fatal(message: string): void {
        this.writeLogMessage(message, MessageSeverity.FATAL);
    }

    public static disposeZoweLogger(): void {
        this.zeOutputChannel.dispose();
    }

    public static getLogSetting(): string {
        this.zeLogLevel =
            ZoweVsCodeExtension.isWorkspaceTrusted === true
                ? vscode.workspace.getConfiguration("zowe").get("logger")
                : ZoweLogger.userScopedSetting<string>("zowe", "logger");
        return this.zeLogLevel ?? this.defaultLogLevel;
    }

    public static get imperativeLogger(): imperative.Logger {
        return this.impLogger;
    }

    private static writeLogMessage(message: string, severity: MessageSeverity): void {
        // Do not use Imperative logger if it hasn't been initialized.
        if (ZoweLogger.imperativeLogger == null) {
            return;
        }

        if (+MessageSeverity[this.getLogSetting()] <= +severity) {
            const severityName = MessageSeverity[severity];
            this.imperativeLogger[severityName?.toLowerCase()](message);
        }
    }

    private static vscodeOutputChannelAppender(layout: LayoutFunction): (loggingEvent: LoggingEvent) => void {
        return (loggingEvent: LoggingEvent) => {
            ZoweLogger.zeOutputChannel?.appendLine(layout(loggingEvent));
        };
    }

    private static zoweOutputChannelAppenderConfigurer(config: Config, layouts: LayoutsParam): (LoggingEvent: LoggingEvent) => void {
        return ZoweLogger.vscodeOutputChannelAppender(layouts.layout(config.layout.type, config.layout));
    }
}
