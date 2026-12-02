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

import { commands, Uri } from "vscode";
import { Gui } from "@zowe/zowe-explorer-api";
import { ZoweUriHandler } from "../../../src/utils/UriHandler";
import { DatasetFSProvider } from "../../../src/trees/dataset/DatasetFSProvider";
import { Profiles } from "../../../src/configuration/Profiles";
import { SettingsConfig } from "../../../src/configuration/SettingsConfig";

describe("ZoweUriHandler", () => {
    function getBlockMocks(opts?: { profileExists?: boolean; confirmSetting?: boolean }) {
        const profile = {
            name: "lpar.zosmf",
            type: "zosmf",
            profile: { host: "example.com" },
        };
        const loadNamedProfile = vi.fn().mockImplementation((name: string) => {
            if (opts?.profileExists === false) {
                throw new Error(`Could not find profile named: ${name}`);
            }
            return profile;
        });
        return {
            profile,
            loadNamedProfile,
            profilesInstance: vi.spyOn(Profiles, "getInstance").mockReturnValue({ loadNamedProfile } as unknown as Profiles),
            getDirectValue: vi.spyOn(SettingsConfig, "getDirectValue").mockReturnValue(opts?.confirmSetting ?? false),
            remoteLookupForResource: vi.spyOn(DatasetFSProvider.instance, "remoteLookupForResource").mockResolvedValue({ name: "TEST.PS" } as any),
        };
    }

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("does nothing if the parsed query does not start with a Zowe scheme", async () => {
        const blockMocks = getBlockMocks();
        await ZoweUriHandler.getInstance().handleUri(Uri.parse("vscode://Zowe.vscode-extension-for-zowe?blah-some-unknown-query"));
        expect(blockMocks.remoteLookupForResource).not.toHaveBeenCalled();
    });

    it("calls remoteLookupForResource with the parsed URI if a Zowe resource URI was provided", async () => {
        const blockMocks = getBlockMocks();
        const uri = Uri.parse("vscode://Zowe.vscode-extension-for-zowe?zowe-ds:/lpar.zosmf/TEST.PS");
        await ZoweUriHandler.getInstance().handleUri(uri);
        const zoweUri = Uri.parse(uri.query);
        expect(blockMocks.remoteLookupForResource).toHaveBeenCalledWith(zoweUri);
    });

    it("opens the resource after a successful remote lookup", async () => {
        const blockMocks = getBlockMocks();
        const executeCommandSpy = vi.spyOn(commands, "executeCommand").mockResolvedValue(undefined);
        const uri = Uri.parse("vscode://Zowe.vscode-extension-for-zowe?zowe-ds:/lpar.zosmf/TEST.PS");
        await ZoweUriHandler.getInstance().handleUri(uri);
        const zoweUri = Uri.parse(uri.query);
        expect(blockMocks.remoteLookupForResource).toHaveBeenCalledWith(zoweUri);
        expect(executeCommandSpy).toHaveBeenCalledWith("vscode.open", zoweUri, { preview: false });
    });

    it("rejects the request when the referenced profile does not exist", async () => {
        const blockMocks = getBlockMocks({ profileExists: false });
        const uri = Uri.parse("vscode://Zowe.vscode-extension-for-zowe?zowe-ds:/unknown.profile/TEST.PS");
        await ZoweUriHandler.getInstance().handleUri(uri);
        expect(blockMocks.loadNamedProfile).toHaveBeenCalledWith("unknown.profile");
        expect(blockMocks.remoteLookupForResource).not.toHaveBeenCalled();
    });

    describe("confirmExternalUriRequests setting enabled", () => {
        it("proceeds when the user confirms the request", async () => {
            const blockMocks = getBlockMocks({ confirmSetting: true });
            const warningMessage = vi.spyOn(Gui, "warningMessage").mockResolvedValue("Open");
            const uri = Uri.parse("vscode://Zowe.vscode-extension-for-zowe?zowe-ds:/lpar.zosmf/TEST.PS");
            await ZoweUriHandler.getInstance().handleUri(uri);
            expect(warningMessage).toHaveBeenCalledWith(
                expect.stringContaining("/TEST.PS"),
                expect.objectContaining({ vsCodeOpts: expect.objectContaining({ modal: true }) })
            );
            expect(warningMessage.mock.calls[0][0]).toContain("lpar.zosmf");
            expect(warningMessage.mock.calls[0][0]).toContain("example.com");
            expect(blockMocks.remoteLookupForResource).toHaveBeenCalled();
        });

        it("does not access the resource when the user dismisses the confirmation", async () => {
            const blockMocks = getBlockMocks({ confirmSetting: true });
            vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
            const uri = Uri.parse("vscode://Zowe.vscode-extension-for-zowe?zowe-ds:/lpar.zosmf/TEST.PS");
            await ZoweUriHandler.getInstance().handleUri(uri);
            expect(blockMocks.remoteLookupForResource).not.toHaveBeenCalled();
        });
    });
});
