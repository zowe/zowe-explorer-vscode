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

const trustMocks = vi.hoisted(() => ({
    reviewWorkspaceTrust: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../../src/configuration/WorkspaceTrust", async (importOriginal) => ({
    ...(await importOriginal<any>()),
    ...trustMocks,
}));

import { ZoweExplorerExtender } from "../../../src/extending/ZoweExplorerExtender";
import { WorkspaceTrustFlag } from "../../../src/configuration/WorkspaceTrustFlag";

describe("ZoweExplorerExtender.reviewWorkspaceTrust (extender API)", () => {
    const extender = ZoweExplorerExtender.createInstance();

    afterEach(() => {
        WorkspaceTrustFlag.set(true);
        trustMocks.reviewWorkspaceTrust.mockReset().mockResolvedValue(undefined);
    });

    it("opens the folder trust dialog and resolves to true when the user trusts", async () => {
        WorkspaceTrustFlag.set(false);
        trustMocks.reviewWorkspaceTrust.mockImplementation(() => {
            WorkspaceTrustFlag.set(true);
            return Promise.resolve();
        });

        await expect(extender.reviewWorkspaceTrust()).resolves.toBe(true);
        expect(trustMocks.reviewWorkspaceTrust).toHaveBeenCalledTimes(1);
    });

    it("resolves to false when the user doesn't trust", async () => {
        WorkspaceTrustFlag.set(false);

        await expect(extender.reviewWorkspaceTrust()).resolves.toBe(false);
        expect(trustMocks.reviewWorkspaceTrust).toHaveBeenCalledTimes(1);
    });

    it("resolves to true without a dialog when Zowe Explorer is already trusted", async () => {
        WorkspaceTrustFlag.set(true);

        await expect(extender.reviewWorkspaceTrust()).resolves.toBe(true);
        // Never the keep-or-revoke dialog the command shows when everything is trusted
        expect(trustMocks.reviewWorkspaceTrust).not.toHaveBeenCalled();
    });
});

describe("ZoweExplorerExtender.reloadProfiles while Zowe Explorer isn't trusted", () => {
    afterEach(() => {
        WorkspaceTrustFlag.set(true);
        vi.restoreAllMocks();
    });

    it("doesn't throw or touch the trees while paused, and runs once trust is granted", async () => {
        const { ProfilesUtils } = await import("../../../src/utils/ProfilesUtils");
        const provider = (): any => ({ addSession: vi.fn().mockResolvedValue(undefined), refreshFavorites: vi.fn().mockResolvedValue(undefined) });
        const ds = provider();
        const uss = provider();
        const jobs = provider();
        const extender = ZoweExplorerExtender.createInstance(ds, uss, jobs);
        // A paused session: the cache isn't restricted (it holds the project folder's profiles)
        const refresh = vi.fn().mockResolvedValue(undefined);
        vi.spyOn(extender, "getProfilesCache").mockReturnValue({ restrictedMode: false, refresh } as any);
        const resolveTypePromise = vi.spyOn(ProfilesUtils, "resolveTypePromise").mockResolvedValue(undefined);
        WorkspaceTrustFlag.set(false);

        await expect(extender.reloadProfiles("zftp")).resolves.toBeUndefined();
        expect(refresh).toHaveBeenCalled();
        expect(ds.addSession).not.toHaveBeenCalled();
        expect(resolveTypePromise).not.toHaveBeenCalled();

        // Trust granted: the held reload runs
        WorkspaceTrustFlag.set(true);
        await ZoweExplorerExtender.replayPendingReloads();
        expect(ds.addSession).toHaveBeenCalledWith({ profileType: "zftp" });
        expect(uss.addSession).toHaveBeenCalledWith({ profileType: "zftp" });
        expect(jobs.addSession).toHaveBeenCalledWith({ profileType: "zftp" });
        expect(resolveTypePromise).toHaveBeenCalledWith("zftp", expect.anything());
    });

    it("replays a reloadProfiles() call without a profile type that was made while paused", async () => {
        const { ProfilesUtils } = await import("../../../src/utils/ProfilesUtils");
        const provider = (): any => ({ addSession: vi.fn().mockResolvedValue(undefined), refreshFavorites: vi.fn().mockResolvedValue(undefined) });
        const ds = provider();
        const extender = ZoweExplorerExtender.createInstance(ds, provider(), provider());
        vi.spyOn(extender, "getProfilesCache").mockReturnValue({ restrictedMode: false, refresh: vi.fn().mockResolvedValue(undefined) } as any);
        vi.spyOn(ZoweExplorerExtender, "getInstance").mockReturnValue(extender);
        vi.spyOn(ProfilesUtils, "resolveTypePromise").mockResolvedValue(undefined);
        WorkspaceTrustFlag.set(false);

        await extender.reloadProfiles();
        expect(ds.addSession).not.toHaveBeenCalled();

        WorkspaceTrustFlag.set(true);
        await ZoweExplorerExtender.replayPendingReloads();
        expect(ds.addSession).toHaveBeenCalledWith({ profileType: undefined });
    });

    it("keeps a replay that failed queued, without dropping the others", async () => {
        const extender = ZoweExplorerExtender.createInstance(undefined, undefined, undefined);
        vi.spyOn(extender, "getProfilesCache").mockReturnValue({ restrictedMode: false, refresh: vi.fn().mockResolvedValue(undefined) } as any);
        vi.spyOn(ZoweExplorerExtender, "getInstance").mockReturnValue(extender);
        WorkspaceTrustFlag.set(false);
        await extender.reloadProfiles("zftp");
        await extender.reloadProfiles("ssh");
        WorkspaceTrustFlag.set(true);

        const reload = vi.spyOn(extender, "reloadProfiles").mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(undefined);
        await ZoweExplorerExtender.replayPendingReloads();
        // Both were tried; the failed one is still queued
        expect(reload.mock.calls.map((call) => call[0])).toEqual(["zftp", "ssh"]);

        reload.mockReset().mockResolvedValue(undefined);
        await ZoweExplorerExtender.replayPendingReloads();
        expect(reload.mock.calls.map((call) => call[0])).toEqual(["zftp"]);

        // Nothing is left afterwards
        reload.mockClear();
        await ZoweExplorerExtender.replayPendingReloads();
        expect(reload).not.toHaveBeenCalled();
    });

    it("still replays a reload whose cache refresh is running when trust is granted", async () => {
        const { ProfilesUtils } = await import("../../../src/utils/ProfilesUtils");
        const provider = (): any => ({ addSession: vi.fn().mockResolvedValue(undefined), refreshFavorites: vi.fn().mockResolvedValue(undefined) });
        const ds = provider();
        const extender = ZoweExplorerExtender.createInstance(ds, provider(), provider());
        // The first refresh is held open; later ones (the replay's) finish at once
        let releaseRefresh: () => void;
        const refresh = vi
            .fn()
            .mockImplementationOnce(() => new Promise<void>((resolve) => (releaseRefresh = resolve)))
            .mockResolvedValue(undefined);
        vi.spyOn(extender, "getProfilesCache").mockReturnValue({ restrictedMode: true, refresh } as any);
        vi.spyOn(ZoweExplorerExtender, "getInstance").mockReturnValue(extender);
        vi.spyOn(ProfilesUtils, "resolveTypePromise").mockResolvedValue(undefined);
        WorkspaceTrustFlag.set(false);

        const reload = extender.reloadProfiles("zftp");
        await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));

        // Trust is granted and the replay starts while the first refresh is still running
        WorkspaceTrustFlag.set(true);
        vi.mocked(extender.getProfilesCache).mockReturnValue({ restrictedMode: false, refresh } as any);
        const replay = ZoweExplorerExtender.replayPendingReloads();
        releaseRefresh!();
        await reload;
        await replay;

        // The replay picked up the type, and the trees get the session once, not twice
        expect(ds.addSession).toHaveBeenCalledTimes(1);
        expect(ds.addSession).toHaveBeenCalledWith({ profileType: "zftp" });
    });
});
