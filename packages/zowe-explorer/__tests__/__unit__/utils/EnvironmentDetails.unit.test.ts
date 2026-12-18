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

import { Mock } from "vitest";
import * as vscode from "vscode";
import { Gui, imperative } from "@zowe/zowe-explorer-api";
import { EnvironmentDetails } from "../../../src/utils/EnvironmentDetails";
import { Profiles } from "../../../src/configuration/Profiles";
import { SettingsConfig } from "../../../src/configuration/SettingsConfig";
import { ZoweExplorerApiRegister } from "../../../src/extending/ZoweExplorerApiRegister";
import { ZoweLogger } from "../../../src/tools/ZoweLogger";
import { ProfilesUtils } from "../../../src/utils/ProfilesUtils";

vi.mock("../../../src/tools/ZoweLogger");

describe("EnvironmentDetails", () => {
    const context = {
        extension: { id: "Zowe.vscode-extension-for-zowe", packageJSON: { version: "3.7.0" } },
    } as unknown as vscode.ExtensionContext;
    const originalProfileSecurity = ProfilesUtils.PROFILE_SECURITY;

    const profile = (name: string, type: string): imperative.IProfileLoaded => ({
        name,
        type,
        profile: { host: `${name}.example.com`, user: "IBMUSER" },
        message: "",
        failNotFound: false,
    });
    const layer = (path: string, global: boolean, user: boolean, exists: boolean): imperative.IConfigLayer => ({
        path,
        global,
        user,
        exists,
        properties: {} as imperative.IConfig,
    });

    let getProfileInfo: Mock;

    beforeEach(() => {
        vi.restoreAllMocks();
        for (const name of Object.keys(process.env).filter((key) => key.toUpperCase().startsWith("ZOWE_"))) {
            vi.stubEnv(name, "");
        }
        ProfilesUtils.PROFILE_SECURITY = "@zowe/cli";
        vi.mocked(ZoweLogger.getLogSetting).mockReturnValue("INFO");
        vi.spyOn(SettingsConfig, "getDirectValue").mockImplementation((_key, defaultValue) => defaultValue);
        vi.spyOn(ZoweExplorerApiRegister, "getInstance").mockReturnValue({
            registeredApiTypes: () => ["zosmf", "zftp"],
        } as unknown as ZoweExplorerApiRegister);

        const layers = [
            layer("/home/jdoe/project/zowe.config.user.json", false, true, false),
            layer("/home/jdoe/project/zowe.config.json", false, false, true),
            layer("/home/jdoe/.zowe/zowe.config.user.json", true, true, true),
            layer("/home/jdoe/.zowe/zowe.config.json", true, false, true),
        ];
        getProfileInfo = vi.fn().mockResolvedValue({ getTeamConfig: () => ({ layers }) });
        vi.spyOn(Profiles, "getInstance").mockReturnValue({
            allProfiles: [profile("lpar1", "zosmf"), profile("lpar2", "zosmf"), profile("lpar1ssh", "ssh")],
            getProfileInfo,
        } as unknown as Profiles);

        vi.spyOn(vscode.extensions, "all", "get").mockReturnValue([
            { id: "Zowe.zowe-explorer-ftp-extension", packageJSON: { version: "3.7.0", extensionDependencies: ["Zowe.vscode-extension-for-zowe"] } },
            { id: "acme.unrelated", packageJSON: { version: "1.0.0", extensionDependencies: ["ms-python.python"] } },
            { id: "acme.no-dependencies", packageJSON: { version: "2.0.0" } },
            // Extension IDs are case-insensitive.
            { id: "acme.zos-editor", packageJSON: { version: "5.0.0", extensionDependencies: ["zowe.vscode-extension-for-zowe"] } },
        ] as unknown as vscode.Extension<unknown>[]);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        ProfilesUtils.PROFILE_SECURITY = originalProfileSecurity;
    });

    describe("build", () => {
        it("summarizes versions, credentials, configuration and extensions", async () => {
            const report = await EnvironmentDetails.build(context);

            for (const row of [
                "|Zowe Explorer|3.7.0|",
                `|VS Code|${vscode.env.appName} ${vscode.version}|`,
                "|Remote|none|",
                "|Secure credentials|enabled|",
                "|Credential manager|default (@zowe/cli)|",
                "|Zowe home|default|",
                "|Zowe environment variables|none|",
                "|Team configuration files|project, global (user), global|",
                "|Profiles|zosmf (2), ssh (1)|",
                "|Registered profile types|zosmf, zftp|",
                "|Extensions for Zowe Explorer|Zowe.zowe-explorer-ftp-extension 3.7.0, acme.zos-editor 5.0.0|",
                "|Log level|INFO|",
            ]) {
                expect(report).toContain(row);
            }
        });

        it("leaves out profile names, hosts, user IDs, paths and environment variable values", async () => {
            vi.stubEnv("ZOWE_CLI_HOME", "/home/jdoe/zowe-home");
            vi.stubEnv("ZOWE_OPT_HOST", "lpar3.example.com");
            vi.stubEnv("ZOWE_OPT_USER", "IBMUSER");

            const report = await EnvironmentDetails.build(context);

            expect(report).toContain("|Zowe home|custom (ZOWE_CLI_HOME)|");
            expect(report).toContain("|Zowe environment variables|ZOWE_CLI_HOME, ZOWE_OPT_HOST, ZOWE_OPT_USER|");
            for (const secret of ["lpar1", "lpar2", "lpar3", "example.com", "IBMUSER", "jdoe"]) {
                expect(report).not.toContain(secret);
            }
        });

        it.each([
            ["Kubernetes Secrets", "custom (Kubernetes Secrets)"],
            [false, "none (profiles are unsecured)"],
        ])("reports credential manager %s as %s", async (credentialManager, label) => {
            ProfilesUtils.PROFILE_SECURITY = credentialManager;
            expect(await EnvironmentDetails.build(context)).toContain(`|Credential manager|${label}|`);
        });

        it("still builds the report when the team configuration cannot be read", async () => {
            getProfileInfo.mockRejectedValueOnce(new Error("Unexpected token in /home/jdoe/.zowe/zowe.config.json"));

            const report = await EnvironmentDetails.build(context);

            expect(report).toContain("|Team configuration files|could not be read (see the Zowe Explorer log)|");
            expect(report).not.toContain("jdoe");
            expect(ZoweLogger.warn).toHaveBeenCalledWith(expect.stringContaining("Unexpected token"));
        });
    });

    describe("show", () => {
        it("opens the report in a Markdown editor", async () => {
            const document = { uri: vscode.Uri.parse("untitled:Untitled-1") } as vscode.TextDocument;
            const openTextDocument = vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue(document as never);
            const showTextDocument = vi.spyOn(Gui, "showTextDocument").mockResolvedValue({} as vscode.TextEditor);

            await EnvironmentDetails.show(context);

            expect(openTextDocument).toHaveBeenCalledWith({
                language: "markdown",
                content: expect.stringContaining("## Zowe Explorer Environment Details"),
            });
            expect(showTextDocument).toHaveBeenCalledWith(document, { preview: false });
        });
    });
});
