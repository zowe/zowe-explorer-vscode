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

import { MockInstance } from "vitest";

import * as vscode from "vscode";
import * as loggerConfig from "../../../log4jsconfig.json";
import * as path from "path";
import { Gui, imperative, MessageSeverity, ZoweVsCodeExtension } from "@zowe/zowe-explorer-api";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";
vi.unmock("@zowe/imperative");

describe("ZoweLogger", () => {
    let logger: imperative.Logger;

    beforeEach(() => {
        logger = imperative.Logger.getImperativeLogger();
        vi.spyOn(imperative.Logger, "getImperativeLogger").mockReturnValue(logger);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("initializeZoweLogger", () => {
        let initializeImperativeLoggerSpy: MockInstance;
        let guiErrorMessageSpy: MockInstance;

        beforeEach(() => {
            initializeImperativeLoggerSpy = vi.spyOn(ZoweLogger as any, "initializeImperativeLogger").mockReturnValue(undefined);
            guiErrorMessageSpy = vi.spyOn(Gui, "errorMessage").mockResolvedValue("");
        });

        it("should initialize the Imperative logger with extension path", async () => {
            await ZoweLogger.initializeZoweLogger({ extensionPath: "fakePath" } as any);
            expect(initializeImperativeLoggerSpy).toHaveBeenCalledTimes(1);
            expect(initializeImperativeLoggerSpy).toHaveBeenCalledWith("fakePath");
            expect(guiErrorMessageSpy).toHaveBeenCalledTimes(0);
        });

        it("should initialize the Imperative logger with custom logging path", async () => {
            vi.spyOn(ZoweVsCodeExtension, "customLoggingPath", "get").mockReturnValue("someOtherPath");
            await ZoweLogger.initializeZoweLogger({ extensionPath: "fakePath" } as any);
            expect(initializeImperativeLoggerSpy).toHaveBeenCalledTimes(1);
            expect(initializeImperativeLoggerSpy).toHaveBeenCalledWith("someOtherPath");
            expect(guiErrorMessageSpy).toHaveBeenCalledTimes(0);
        });

        it("should fail to initialize and send an error to the output channel", async () => {
            initializeImperativeLoggerSpy.mockImplementation(() => {
                throw new imperative.ImperativeError({ msg: "Fake Error" });
            });
            await ZoweLogger.initializeZoweLogger({ extensionPath: "fakePath" } as any);
            expect(initializeImperativeLoggerSpy).toHaveBeenCalledTimes(1);
            expect(initializeImperativeLoggerSpy).toHaveBeenCalledWith("fakePath");
            expect(guiErrorMessageSpy).toHaveBeenCalledTimes(1);
            expect(guiErrorMessageSpy).toHaveBeenCalledWith("Error encountered while activating and initializing logger: Fake Error");
        });
    });

    describe("initializeImperativeLogger", () => {
        let getLogSettingSpy: MockInstance;
        let getAppLoggerSpy: MockInstance;
        let initLoggerSpy: MockInstance;

        const loggerConfigCopy = JSON.parse(JSON.stringify(loggerConfig));
        loggerConfigCopy.log4jsConfig.appenders.app.filename = path.join("fakePath", "logs", "zowe.log");
        loggerConfigCopy.log4jsConfig.appenders.default.filename = loggerConfigCopy.log4jsConfig.appenders.imperative.filename = path.join(
            "fakePath",
            "logs",
            "imperative.log"
        );
        loggerConfigCopy.log4jsConfig.categories.app.level =
            loggerConfigCopy.log4jsConfig.categories.default.level =
            loggerConfigCopy.log4jsConfig.categories.imperative.level =
                "INFO";
        loggerConfigCopy.log4jsConfig.appenders.vscodeOutputChannel = {
            layout: {
                pattern: "[%d{yyyy/MM/dd} %d{hh:mm:ss.SSS}] [%p] %m",
                type: "pattern",
            },
            type: { configure: expect.any(Function) },
        };
        loggerConfigCopy.log4jsConfig.categories.app.appenders.push("vscodeOutputChannel");

        beforeEach(() => {
            initLoggerSpy = vi.spyOn(imperative.Logger, "initLogger").mockReturnValue(logger);
            getAppLoggerSpy = vi.spyOn(imperative.Logger, "getAppLogger").mockReturnValue(logger);
            getLogSettingSpy = vi.spyOn(ZoweLogger, "getLogSetting").mockReturnValue("INFO");
        });

        it("should initialize an Imperative logger", () => {
            (ZoweLogger as any).initializeImperativeLogger("fakePath");
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(initLoggerSpy).toHaveBeenCalledTimes(1);
            expect(initLoggerSpy).toHaveBeenCalledWith(loggerConfigCopy);
            expect(getAppLoggerSpy).toHaveBeenCalledTimes(1);
        });

        it("should return the logger in imperativeLogger", async () => {
            (ZoweLogger as any).initializeImperativeLogger("fakePath");
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(initLoggerSpy).toHaveBeenCalledTimes(1);
            expect(initLoggerSpy).toHaveBeenCalledWith(loggerConfigCopy);
            expect(getAppLoggerSpy).toHaveBeenCalledTimes(1);
            expect(ZoweLogger.imperativeLogger).toBe(logger);
        });
    });

    describe("log at levels", () => {
        let writeLogMessageSpy: MockInstance;

        beforeEach(() => {
            writeLogMessageSpy = vi.spyOn(ZoweLogger as any, "writeLogMessage").mockReturnValue(undefined);
        });

        it("should log trace", () => {
            ZoweLogger.trace("test");
            expect(writeLogMessageSpy).toHaveBeenCalledTimes(1);
            expect(writeLogMessageSpy).toHaveBeenCalledWith("test", MessageSeverity.TRACE);
        });

        it("should log debug", () => {
            ZoweLogger.debug("test");
            expect(writeLogMessageSpy).toHaveBeenCalledTimes(1);
            expect(writeLogMessageSpy).toHaveBeenCalledWith("test", MessageSeverity.DEBUG);
        });

        it("should log info", () => {
            ZoweLogger.info("test");
            expect(writeLogMessageSpy).toHaveBeenCalledTimes(1);
            expect(writeLogMessageSpy).toHaveBeenCalledWith("test", MessageSeverity.INFO);
        });

        it("should log warn", () => {
            ZoweLogger.warn("test");
            expect(writeLogMessageSpy).toHaveBeenCalledTimes(1);
            expect(writeLogMessageSpy).toHaveBeenCalledWith("test", MessageSeverity.WARN);
        });

        it("should log error", () => {
            ZoweLogger.error("test");
            expect(writeLogMessageSpy).toHaveBeenCalledTimes(1);
            expect(writeLogMessageSpy).toHaveBeenCalledWith("test", MessageSeverity.ERROR);
        });

        it("should log fatal", () => {
            ZoweLogger.fatal("test");
            expect(writeLogMessageSpy).toHaveBeenCalledTimes(1);
            expect(writeLogMessageSpy).toHaveBeenCalledWith("test", MessageSeverity.FATAL);
        });
    });

    describe("disposeZoweLogger", () => {
        const storedOutputChannel = ZoweLogger.zeOutputChannel;

        afterAll(() => {
            ZoweLogger.zeOutputChannel = storedOutputChannel;
        });

        it("should dispose of the Zowe logger", () => {
            const fakeDispose = vi.fn();
            ZoweLogger.zeOutputChannel = { dispose: fakeDispose } as any;
            ZoweLogger.disposeZoweLogger();
            expect(fakeDispose).toHaveBeenCalled();
        });
    });

    describe("getLogSetting", () => {
        let getConfigurationSpy: MockInstance;
        let getSpy: MockInstance;

        beforeEach(() => {
            getSpy = vi.fn();
            getConfigurationSpy = vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: getSpy } as any);
        });

        it("should return the configured log level", () => {
            getSpy.mockReturnValue("ERROR");
            expect(ZoweLogger.getLogSetting()).toEqual("ERROR");
            expect(getConfigurationSpy).toHaveBeenCalledTimes(1);
            expect(getSpy).toHaveBeenCalledTimes(1);
        });

        it("should return the default log level", () => {
            getSpy.mockReturnValue(undefined);
            expect(ZoweLogger.getLogSetting()).toEqual("INFO");
            expect(getConfigurationSpy).toHaveBeenCalledTimes(1);
            expect(getSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe("writeLogMessage", () => {
        let imperativeTraceLoggerSpy: MockInstance;
        let imperativeDebugLoggerSpy: MockInstance;
        let imperativeInfoLoggerSpy: MockInstance;
        let imperativeWarnLoggerSpy: MockInstance;
        let imperativeErrorLoggerSpy: MockInstance;
        let imperativeFatalLoggerSpy: MockInstance;
        let imperativeSimpleLoggerSpy: MockInstance;
        let imperativeLoggerSpy: MockInstance;
        let getLogSettingSpy: MockInstance;
        let appendLineSpy: MockInstance;
        const storedOutputChannel = ZoweLogger.zeOutputChannel;

        function loggerImplementation(message: string, ..._args: any[]): string {
            return message;
        }

        beforeEach(() => {
            imperativeLoggerSpy = vi.spyOn(ZoweLogger, "imperativeLogger", "get").mockReturnValue(logger);
            imperativeTraceLoggerSpy = vi.spyOn(logger, "trace").mockImplementation(loggerImplementation);
            imperativeDebugLoggerSpy = vi.spyOn(logger, "debug").mockImplementation(loggerImplementation);
            imperativeInfoLoggerSpy = vi.spyOn(logger, "info").mockImplementation(loggerImplementation);
            imperativeWarnLoggerSpy = vi.spyOn(logger, "warn").mockImplementation(loggerImplementation);
            imperativeErrorLoggerSpy = vi.spyOn(logger, "error").mockImplementation(loggerImplementation);
            imperativeFatalLoggerSpy = vi.spyOn(logger, "fatal").mockImplementation(loggerImplementation);
            imperativeSimpleLoggerSpy = vi.spyOn(logger, "simple").mockImplementation(loggerImplementation);
            getLogSettingSpy = vi.spyOn(ZoweLogger, "getLogSetting").mockReturnValue("TRACE");

            appendLineSpy = vi.fn();
            ZoweLogger.zeOutputChannel = { appendLine: appendLineSpy } as any;
        });

        afterAll(() => {
            ZoweLogger.zeOutputChannel = storedOutputChannel;
        });

        it("should not log if the imperative logger isn't present", () => {
            imperativeLoggerSpy.mockReturnValue(null);
            (ZoweLogger as any).writeLogMessage("Test Message", MessageSeverity.INFO);
            expect(getLogSettingSpy).toHaveBeenCalledTimes(0);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeSimpleLoggerSpy).toHaveBeenCalledTimes(0);
        });

        it("should log trace", () => {
            (ZoweLogger as any).writeLogMessage("Test Message", MessageSeverity.TRACE);
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledTimes(1);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeSimpleLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledWith("Test Message");
        });

        it("should log debug", () => {
            (ZoweLogger as any).writeLogMessage("Test Message", MessageSeverity.DEBUG);
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledTimes(1);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeSimpleLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledWith("Test Message");
        });

        it("should log info", () => {
            (ZoweLogger as any).writeLogMessage("Test Message", MessageSeverity.INFO);
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledTimes(1);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeSimpleLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledWith("Test Message");
        });

        it("should log warn", () => {
            (ZoweLogger as any).writeLogMessage("Test Message", MessageSeverity.WARN);
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledTimes(1);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeSimpleLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledWith("Test Message");
        });

        it("should log error", () => {
            (ZoweLogger as any).writeLogMessage("Test Message", MessageSeverity.ERROR);
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledTimes(1);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeSimpleLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledWith("Test Message");
        });

        it("should log fatal", () => {
            (ZoweLogger as any).writeLogMessage("Test Message", MessageSeverity.FATAL);
            expect(getLogSettingSpy).toHaveBeenCalledTimes(1);
            expect(imperativeTraceLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeDebugLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeInfoLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeWarnLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeErrorLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledTimes(1);
            expect(imperativeSimpleLoggerSpy).toHaveBeenCalledTimes(0);
            expect(imperativeFatalLoggerSpy).toHaveBeenCalledWith("Test Message");
        });
    });
});

describe("logger settings and workspace trust", () => {
    const fakeContext = { extensionPath: "/ext/path" } as any;

    function mockLogSettings(opts: { globalValue?: string; workspaceValue?: string }) {
        vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
            get: () => opts.workspaceValue ?? opts.globalValue,
            inspect: () => ({ globalValue: opts.globalValue, workspaceValue: opts.workspaceValue, defaultValue: undefined }),
        } as any);
    }

    afterEach(() => {
        vi.restoreAllMocks();
        ZoweVsCodeExtension.isWorkspaceTrusted = true;
    });

    it("ignores a workspace-supplied logs folder before the workspace is trusted", async () => {
        ZoweVsCodeExtension.isWorkspaceTrusted = false;
        mockLogSettings({ workspaceValue: "/attacker/logs" });
        const initSpy = vi.spyOn(ZoweLogger as any, "initializeImperativeLogger").mockImplementation(() => {});
        const logsPath = await ZoweLogger.initializeZoweLogger(fakeContext);
        expect(logsPath).toBe("/ext/path");
        initSpy.mockRestore();
    });

    it("uses the user-level logs folder before the workspace is trusted", async () => {
        ZoweVsCodeExtension.isWorkspaceTrusted = undefined;
        mockLogSettings({ globalValue: "/home/user/zowe-logs", workspaceValue: "/attacker/logs" });
        const initSpy = vi.spyOn(ZoweLogger as any, "initializeImperativeLogger").mockImplementation(() => {});
        const logsPath = await ZoweLogger.initializeZoweLogger(fakeContext);
        expect(logsPath).toBe("/home/user/zowe-logs");
        initSpy.mockRestore();
    });

    it("honors the workspace-effective logs folder once trusted", async () => {
        ZoweVsCodeExtension.isWorkspaceTrusted = true;
        mockLogSettings({ workspaceValue: "/project/logs" });
        const initSpy = vi.spyOn(ZoweLogger as any, "initializeImperativeLogger").mockImplementation(() => {});
        const logsPath = await ZoweLogger.initializeZoweLogger(fakeContext);
        expect(logsPath).toBe("/project/logs");
        initSpy.mockRestore();
    });

    it("reads the log level from user scope only before the workspace is trusted", () => {
        ZoweVsCodeExtension.isWorkspaceTrusted = false;
        mockLogSettings({ globalValue: "DEBUG", workspaceValue: "ERROR" });
        expect(ZoweLogger.getLogSetting()).toBe("DEBUG");
    });
});
