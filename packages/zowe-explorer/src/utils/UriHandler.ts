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

import { commands, l10n, ProviderResult, Uri, UriHandler } from "vscode";
import { FsAbstractUtils, Gui, ZoweScheme, handleError } from "../../../zowe-explorer-api/src";
import { DatasetFSProvider } from "../trees/dataset/DatasetFSProvider";
import { UssFSProvider } from "../trees/uss/UssFSProvider";
import { ZoweLogger } from "../tools/ZoweLogger";
import { Profiles } from "../configuration/Profiles";
import { SettingsConfig } from "../configuration/SettingsConfig";

export class ZoweUriHandler implements UriHandler {
    /**
     * Optional setting: confirm before a link from another application opens a mainframe
     * resource. User-level only, so a workspace can't turn it off.
     */
    public static readonly CONFIRM_SETTING = "zowe.security.confirmExternalUriRequests";

    private static readonly SUPPORTED_SCHEMES: string[] = [ZoweScheme.DS, ZoweScheme.USS];

    private static instance: ZoweUriHandler = null;
    private constructor() {}

    public static getInstance(): ZoweUriHandler {
        if (ZoweUriHandler.instance == null) {
            ZoweUriHandler.instance = new ZoweUriHandler();
        }

        return ZoweUriHandler.instance;
    }

    public handleUri(uri: Uri): ProviderResult<void> {
        return this.handleUriRequest(uri).catch(async (err) => {
            await handleError(err, (error) => {
                ZoweLogger.error(`Failed to open external URL: ${error.message}`);
            });
        });
    }

    private async handleUriRequest(uri: Uri): Promise<void> {
        let parsedUri: Uri;
        try {
            parsedUri = Uri.parse(uri.query, true);
        } catch (err) {
            ZoweLogger.warn("Rejected external URI request: the provided URI is malformed.");
            return;
        }
        // Only data set and USS resources can be opened from an external link.
        if (!ZoweUriHandler.SUPPORTED_SCHEMES.includes(parsedUri.scheme)) {
            ZoweLogger.warn(`Rejected external URI request: unsupported scheme "${parsedUri.scheme}".`);
            return;
        }

        // Only act on URIs that reference a profile that exists in the user's configuration.
        let uriInfo: ReturnType<typeof FsAbstractUtils.getInfoForUri>;
        try {
            uriInfo = FsAbstractUtils.getInfoForUri(parsedUri, Profiles.getInstance());
        } catch (err) {
            uriInfo = undefined;
        }
        if (uriInfo?.profile == null) {
            ZoweLogger.warn(
                `Rejected external URI request: profile "${uriInfo?.profileName ?? "<unknown>"}" does not exist in the current configuration.`
            );
            return;
        }

        if (SettingsConfig.getDirectValue<boolean>(ZoweUriHandler.CONFIRM_SETTING, false)) {
            // Save this before asking: the profile object can be updated while the dialog is open.
            const approvedEndpoint = ZoweUriHandler.endpointOf(uriInfo);
            if (!(await this.confirmRequest(parsedUri, uriInfo))) {
                ZoweLogger.info(`The user declined the external URI request for ${parsedUri.toString()}`);
                return;
            }
            // Only continue if the profile still points at the host the user approved.
            let confirmedInfo: ReturnType<typeof FsAbstractUtils.getInfoForUri>;
            try {
                confirmedInfo = FsAbstractUtils.getInfoForUri(parsedUri, Profiles.getInstance());
            } catch (err) {
                confirmedInfo = undefined;
            }
            if (ZoweUriHandler.endpointOf(confirmedInfo) !== approvedEndpoint) {
                ZoweLogger.warn(`Rejected external URI request: the endpoint of profile "${uriInfo.profileName}" changed during confirmation.`);
                return;
            }
        }

        const fsProvider = parsedUri.scheme === ZoweScheme.DS ? DatasetFSProvider.instance : UssFSProvider.instance;
        await fsProvider.remoteLookupForResource(parsedUri);
        await commands.executeCommand("vscode.open", parsedUri, { preview: false });
    }

    /** Asks the user to confirm the profile, host and resource a link will open. Dismissing it counts as no. */
    private async confirmRequest(parsedUri: Uri, uriInfo: ReturnType<typeof FsAbstractUtils.getInfoForUri>): Promise<boolean> {
        const resourcePath = ZoweUriHandler.effectiveResource(parsedUri, uriInfo);
        const host: string = uriInfo.profile.profile?.host ?? "?";
        const openButton = l10n.t("Open");
        const choice = await Gui.warningMessage(
            l10n.t({
                message:
                    "An external application is requesting to open {0} with profile {1} (host: {2}). " +
                    "This accesses the mainframe using your credentials. Only continue if you trust the source of this link.",
                args: [resourcePath, uriInfo.profile.name, host],
                comment: ["Resource path", "Profile name", "Host name"],
            }),
            { items: [openButton], vsCodeOpts: { modal: true } }
        );
        return choice === openButton;
    }

    /** Host and port of the link's profile, to detect a change while the dialog is open. */
    private static endpointOf(uriInfo: ReturnType<typeof FsAbstractUtils.getInfoForUri> | undefined): string | undefined {
        const profile = uriInfo?.profile?.profile;
        return profile == null ? undefined : `${String(profile.host)}:${String(profile.port)}`;
    }

    /** The resource that will actually be fetched, including a data set pattern or USS search path from the query. */
    private static effectiveResource(parsedUri: Uri, uriInfo: ReturnType<typeof FsAbstractUtils.getInfoForUri>): string {
        const query = new URLSearchParams(parsedUri.query);
        if (parsedUri.scheme === (ZoweScheme.USS as string)) {
            // Like UssFSProvider.listFiles, a searchPath query overrides the path at any depth.
            const searchPath = query.get("searchPath");
            if (searchPath) {
                return searchPath;
            }
        }
        if (!uriInfo.isRoot) {
            return parsedUri.path.substring(uriInfo.slashAfterProfilePos);
        }
        const selector = parsedUri.scheme === (ZoweScheme.DS as string) ? query.get("pattern") : undefined;
        return selector || "/";
    }
}
