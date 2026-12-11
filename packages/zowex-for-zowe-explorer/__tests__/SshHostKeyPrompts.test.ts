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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { Gui, imperative } from "@zowe/zowe-explorer-api";
import { Shell, SshKnownHosts, SshSession } from "@zowe/zos-uss-for-zowe-sdk";
import * as vscode from "vscode";
import { SshHostKeyPrompts } from "../src/SshHostKeyPrompts";

describe("SshHostKeyPrompts", () => {
    const key = Buffer.from("server host key");
    const pinnedKey = key.toString("base64");
    let session: SshSession;
    let save: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(SshKnownHosts, "verify").mockReturnValue({ status: "unknown" });
        vi.spyOn(vscode.l10n, "t").mockImplementation((message, ...args) =>
            (typeof message === "string" ? message : message.message).replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)]))
        );
        session = new SshSession({ hostname: "mainframe", port: 22, user: "user" });
        save = vi.fn().mockResolvedValue(undefined);
        vi.spyOn(Gui, "errorMessage").mockResolvedValue(undefined);
        vi.spyOn(Gui, "warningMessage").mockResolvedValue(undefined);
        vi.spyOn(Gui, "showQuickPick").mockResolvedValue("Trust and continue");
        SshHostKeyPrompts.attach(session, save);
    });

    const verify = (targetSession: SshSession): Promise<boolean> => new Promise((resolve) => Shell.hostVerifier(targetSession)(key, resolve));

    it("prompts with the fingerprint and pins an explicitly trusted key", async () => {
        expect(await verify(session)).toBe(true);
        expect(Gui.showQuickPick).toHaveBeenCalledWith(["Trust and continue", "Cancel"], {
            title: "The authenticity of host 'mainframe' can't be established",
            placeHolder: expect.stringMatching(/^Host key fingerprint is SHA256:/),
            ignoreFocusOut: true,
        });
        expect(session.ISshSession.hostKey).toBe(pinnedKey);
        expect(save).toHaveBeenCalledExactlyOnceWith(pinnedKey);
        expect(await verify(session)).toBe(true);
        expect(Gui.showQuickPick).toHaveBeenCalledTimes(1);
    });

    it.each(["Cancel", undefined])("rejects an unknown key when the choice is %s", async (choice) => {
        vi.mocked(Gui.showQuickPick).mockResolvedValue(choice);
        expect(await verify(session)).toBe(false);
        expect(session.ISshSession.hostKey).toBeUndefined();
        expect(save).not.toHaveBeenCalled();
    });

    it("rejects changed keys and shows both fingerprints without an overwrite prompt", async () => {
        session.ISshSession.hostKey = Buffer.from("old host key").toString("base64");
        expect(await verify(session)).toBe(false);
        expect(Gui.showQuickPick).not.toHaveBeenCalled();
        expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringMatching(/Expected SHA256:.+server presented SHA256:/));
        expect(save).not.toHaveBeenCalled();
        expect(session.ISshSession.hostKey).not.toBe(pinnedKey);
    });

    it("continues with an accepted key when saving fails and warns the user", async () => {
        save.mockRejectedValue(new Error("read-only config"));
        expect(await verify(session)).toBe(true);
        expect(session.ISshSession.hostKey).toBe(pinnedKey);
        expect(Gui.warningMessage).toHaveBeenCalledWith(expect.stringContaining("Could not save the host key"));
    });

    it("lets the SDK trust matching known_hosts keys without prompting or copying them to the profile", async () => {
        vi.mocked(SshKnownHosts.verify).mockReturnValue({ status: "trusted" });
        expect(await verify(session)).toBe(true);
        expect(SshKnownHosts.verify).toHaveBeenCalledWith("mainframe", key, 22);
        expect(Gui.showQuickPick).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it("reports a known_hosts conflict supplied by the SDK without offering to overwrite it", async () => {
        vi.mocked(SshKnownHosts.verify).mockReturnValue({ status: "changed", knownFingerprint: "SHA256:saved-key" });
        expect(await verify(session)).toBe(false);
        expect(Gui.showQuickPick).not.toHaveBeenCalled();
        expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringContaining("does not match known_hosts"));
        expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringContaining("SHA256:saved-key"));
        expect(save).not.toHaveBeenCalled();
    });

    it("leaves rejection of revoked keys to the SDK", async () => {
        vi.mocked(SshKnownHosts.verify).mockReturnValue({ status: "revoked" });
        expect(await verify(session)).toBe(false);
        expect(Gui.showQuickPick).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it("keeps a conflicting profile pin authoritative when known_hosts trusts the presented key", async () => {
        session.ISshSession.hostKey = Buffer.from("old host key").toString("base64");
        vi.mocked(SshKnownHosts.verify).mockReturnValue({ status: "trusted" });
        expect(await verify(session)).toBe(false);
        expect(Gui.errorMessage).toHaveBeenCalledWith(expect.stringContaining("saved in the ssh profile"));
        expect(Gui.showQuickPick).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it.each([{ hostKey: pinnedKey }, { insecure: true }])("leaves SDK handling of trusted or insecure sessions intact: %s", async (props) => {
        Object.assign(session.ISshSession, props);
        expect(await verify(session)).toBe(true);
        expect(Gui.showQuickPick).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it.each([true, false])("saves the public key only when autoStore is %s", async (autoStore) => {
        const updateProperty = vi.fn().mockResolvedValue(undefined);
        const profileInfo = {
            getTeamConfig: () => ({ properties: { autoStore } }),
            updateProperty,
        } as unknown as imperative.ProfileInfo;
        const profile: imperative.IProfileLoaded = { name: "ssh", type: "ssh", message: "", failNotFound: false };
        await SshHostKeyPrompts.saveHostKey(profile, profileInfo, pinnedKey);
        if (autoStore) {
            expect(updateProperty).toHaveBeenCalledExactlyOnceWith({
                profileName: "ssh",
                profileType: "ssh",
                property: "hostKey",
                value: pinnedKey,
                setSecure: false,
            });
        } else {
            expect(updateProperty).not.toHaveBeenCalled();
            expect(Gui.warningMessage).toHaveBeenCalledWith(expect.stringContaining("autoStore is disabled"));
        }
    });
});
