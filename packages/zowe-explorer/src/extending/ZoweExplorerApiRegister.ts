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
import * as zowex from "zowex-for-zowe-explorer";
import {
    BaseProvider,
    DataSetAttributesProvider,
    IApiExplorerExtender,
    MainframeInteraction,
    Types,
    Validation,
    ZosEncoding,
    ZoweExplorerZosmf,
    ZoweScheme,
    imperative,
} from "@zowe/zowe-explorer-api";
import { ZoweExplorerExtender } from "./ZoweExplorerExtender";
import { ZoweLogger } from "../tools/ZoweLogger";
import { ProfilesUtils } from "../utils/ProfilesUtils";
import { ZoweDisabledApiProxy } from "./ZoweDisabledApiProxy";
import { WorkspaceTrustFlag } from "../configuration/WorkspaceTrustFlag";
import { blockedApiMemberError, trustLogWorkspace } from "../configuration/WorkspaceTrust";

/**
 * The Zowe Explorer API Register singleton that gets exposed to other VS Code
 * extensions to contribute their implementations.
 */
export class ZoweExplorerApiRegister implements Types.IApiRegisterClient {
    public static ZoweExplorerApiRegisterInst: ZoweExplorerApiRegister;
    private static eventMap: Record<ZoweScheme | string, vscode.Event<vscode.FileChangeEvent[]>> = {};

    public onProfileUpdatedEmitter: vscode.EventEmitter<imperative.IProfileLoaded> = new vscode.EventEmitter();
    public readonly onProfileUpdated = this.onProfileUpdatedEmitter.event;
    #fsProviders = new Map<ZoweScheme, BaseProvider>();
    #fileApi?: Types.IZoweExplorerFileApi;

    /**
     * Access the singleton instance.
     * @returns {ZoweExplorerApiRegister} the ZoweExplorerApiRegister singleton instance
     */
    public static getInstance(): ZoweExplorerApiRegister {
        return ZoweExplorerApiRegister.register;
    }

    public getDataSetAttrProvider(): DataSetAttributesProvider {
        return DataSetAttributesProvider.getInstance();
    }
    /**
     * Static lookup of an API for USS for a given profile.
     * @param {IProfileLoaded} a profile to be used with this instance of the API returned
     * @returns an instance of the API that uses the profile provided
     */
    public static getUssApi(profile: imperative.IProfileLoaded): MainframeInteraction.IUss {
        return ZoweExplorerApiRegister.getInstance().getUssApi(profile);
    }

    /**
     * Static lookup of an API for MVS for a given profile.
     * @param {IProfileLoaded} a profile to be used with this instance of the API returned
     * @returns an instance of the API that uses the profile provided
     */
    public static getMvsApi(profile: imperative.IProfileLoaded): MainframeInteraction.IMvs {
        return ZoweExplorerApiRegister.getInstance().getMvsApi(profile);
    }

    /**
     * Static lookup of an API for JES for a given profile.
     * @param {IProfileLoaded} a profile to be used with this instance of the API returned
     * @returns an instance of the API that uses the profile provided
     */
    public static getJesApi(profile: imperative.IProfileLoaded): MainframeInteraction.IJes {
        return ZoweExplorerApiRegister.getInstance().getJesApi(profile);
    }

    /**
     * Static lookup of an API for Command for a given profile.
     * @param {IProfileLoaded} a profile to be used with this instance of the API returned
     * @returns an instance of the API that uses the profile provided
     */
    public static getCommandApi(profile: imperative.IProfileLoaded): MainframeInteraction.ICommand {
        return ZoweExplorerApiRegister.getInstance().getCommandApi(profile);
    }

    /**
     * Static lookup of an API Common interface for a given profile for any of the registries supported.
     * @param profile {IProfileLoaded} a profile to be used with this instance of the API returned
     * @returns an instance of the Commin API that uses the profile provided; could be an instance any of its subclasses
     */
    public static getCommonApi(profile: imperative.IProfileLoaded): MainframeInteraction.ICommon {
        return ZoweExplorerApiRegister.getInstance().getCommonApi(profile);
    }

    /**
     * Lookup for generic extender API implementation.
     * @returns an instance of the API
     */
    public static getExplorerExtenderApi(): IApiExplorerExtender {
        return ZoweExplorerApiRegister.getInstance().getExplorerExtenderApi();
    }

    /**
     * This object represents a collection of the APIs that get exposed to other VS Code
     * extensions that want to contribute alternative implementations such as alternative ways
     * of retrieving files and data from z/OS.
     */
    private static register: ZoweExplorerApiRegister = new ZoweExplorerApiRegister();

    private static warnedUntrustedApis = new Set<string>();

    /** Returns the disabled API while not trusted (including pending), logging once per API type. */
    private static disabledApiIfUntrusted<T>(apiName: string): T | undefined {
        if (WorkspaceTrustFlag.isTrusted) {
            return undefined;
        }
        ZoweExplorerApiRegister.warnUntrustedOnce(apiName);
        return ZoweDisabledApiProxy as T;
    }

    private static warnUntrustedOnce(apiName: string): void {
        if (!ZoweExplorerApiRegister.warnedUntrustedApis.has(apiName)) {
            ZoweExplorerApiRegister.warnedUntrustedApis.add(apiName);
            ZoweLogger.warn(`Returning disabled API for ${apiName} pending the folder trust decision in workspace ${trustLogWorkspace()}.`);
        }
    }

    /**
     * Wraps an API object so each method call checks trust. Objects handed out while trusted
     * stop working if trust is later lost. Non-method members (such as `profile`) pass through.
     */
    /** True when reading `name` off `target` would run an accessor getter (own or inherited). */
    private static hasAccessorGetter(target: object, name: string | symbol): boolean {
        for (let obj: object | null = target; obj != null; obj = Object.getPrototypeOf(obj)) {
            const descriptor = Object.getOwnPropertyDescriptor(obj, name);
            if (descriptor != null) {
                return typeof descriptor.get === "function";
            }
        }
        return false;
    }

    private static gateUntilTrusted<T extends object>(api: T, apiName: string): T {
        // One wrapper per method, so reading a method twice returns the same function and its
        // own properties (e.g. test mock helpers) stay reachable.
        const wrappers = new WeakMap<object, unknown>();
        const proxy = new Proxy(api, {
            get(target, name, receiver): unknown {
                if (!WorkspaceTrustFlag.isTrusted && ZoweExplorerApiRegister.hasAccessorGetter(target, name)) {
                    // Property getters can have side effects (e.g. an SSH API's `client`
                    // getter connects on read), so while untrusted they must not be
                    // EVALUATED at all - Reflect.get would run them before the function
                    // check below ever sees the result. Plain data members stay readable.
                    ZoweExplorerApiRegister.warnUntrustedOnce(apiName);
                    throw blockedApiMemberError(String(name));
                }
                const value = Reflect.get(target, name, receiver);
                if (typeof value !== "function") {
                    return value;
                }
                if (!wrappers.has(value)) {
                    // Check on call, not on read: an extender may keep a method reference.
                    wrappers.set(
                        value,
                        new Proxy(value as object, {
                            apply(fn, thisArg, args: unknown[]): unknown {
                                if (!WorkspaceTrustFlag.isTrusted) {
                                    ZoweExplorerApiRegister.warnUntrustedOnce(apiName);
                                    const disabled = Reflect.get(ZoweDisabledApiProxy as object, name) as (...fnArgs: unknown[]) => unknown;
                                    return disabled(...args);
                                }
                                return Reflect.apply(fn as (...fnArgs: unknown[]) => unknown, thisArg === proxy ? target : thisArg, args);
                            },
                        })
                    );
                }
                return wrappers.get(value);
            },
        });
        return proxy;
    }

    // These are the different API registries currently available to extenders
    private ussApiImplementations = new Map<string, MainframeInteraction.IUss>();
    private mvsApiImplementations = new Map<string, MainframeInteraction.IMvs>();
    private jesApiImplementations = new Map<string, MainframeInteraction.IJes>();
    private commandApiImplementations = new Map<string, MainframeInteraction.ICommand>();

    // Event emitter extenders can subscribe to
    public onProfilesUpdateEmitter = new vscode.EventEmitter<Validation.EventType>();
    public onVaultUpdateEmitter = new vscode.EventEmitter<Validation.EventType>();
    public onCredMgrUpdateEmitter = new vscode.EventEmitter<Validation.EventType>();
    public onProfileValidatedEmitter = new vscode.EventEmitter<imperative.IProfileLoaded>();
    public onProfileInvalidatedEmitter = new vscode.EventEmitter<imperative.IProfileLoaded>();
    public onProfileHiddenEmitter = new vscode.EventEmitter<imperative.IProfileLoaded>();

    /**
     * Private constructor that creates the singleton instance of ZoweExplorerApiRegister.
     * It automatically registers the zosmf implementation as it is the default for Zowe Explorer.
     */
    private constructor() {
        ProfilesUtils.setApiRegister(this);

        this.registerUssApi(new ZoweExplorerZosmf.UssApi());
        this.registerMvsApi(new ZoweExplorerZosmf.MvsApi());
        this.registerJesApi(new ZoweExplorerZosmf.JesApi());
        this.registerCommandApi(new ZoweExplorerZosmf.CommandApi());

        this.registerMvsApi(new zowex.SshMvsApi());
        this.registerUssApi(new zowex.SshUssApi());
        this.registerJesApi(new zowex.SshJesApi());
        this.registerCommandApi(new zowex.SshCommandApi());
    }

    // TODO: the redundant functions that follow could be done with generics, but as we are using
    // interfaces here that do not have type meta data it would require that they have type info
    // added. On the other these functions make the client code easier to read and understand.

    /**
     * Other VS Code extension need to call this to register their USS API implementation.
     * @param {IUss} ussApi
     */
    public registerUssApi(ussApi: MainframeInteraction.IUss): void {
        if (ussApi && ussApi.getProfileTypeName()) {
            this.ussApiImplementations.set(ussApi.getProfileTypeName(), ussApi);
        } else {
            throw new Error(vscode.l10n.t("Internal error: A Zowe Explorer extension client tried to register an invalid USS API."));
        }
    }

    /**
     * Other VS Code extension need to call this to register their MVS API implementation.
     * @param {IMvs} mvsApi
     */
    public registerMvsApi(mvsApi: MainframeInteraction.IMvs): void {
        if (mvsApi && mvsApi.getProfileTypeName()) {
            this.mvsApiImplementations.set(mvsApi.getProfileTypeName(), mvsApi);
        } else {
            throw new Error(vscode.l10n.t("Internal error: A Zowe Explorer extension client tried to register an invalid MVS API."));
        }
    }

    /**
     * Other VS Code extension need to call this to register their MVS API implementation.
     * @param {IMvs} api
     */
    public registerJesApi(jesApi: MainframeInteraction.IJes): void {
        if (jesApi && jesApi.getProfileTypeName()) {
            this.jesApiImplementations.set(jesApi.getProfileTypeName(), jesApi);
        } else {
            throw new Error(vscode.l10n.t("Internal error: A Zowe Explorer extension client tried to register an invalid JES API."));
        }
    }

    /**
     * Other VS Code extension need to call this to register their Command API implementation.
     * @param {ICommand} api
     */
    public registerCommandApi(commandApi: MainframeInteraction.ICommand): void {
        if (commandApi && commandApi.getProfileTypeName()) {
            this.commandApiImplementations.set(commandApi.getProfileTypeName(), commandApi);
        } else {
            throw new Error(vscode.l10n.t("Internal error: A Zowe Explorer extension client tried to register an invalid Command API."));
        }
    }

    /**
     * Get an array of all the registered APIs identified by the CLI profile type names,
     * such as ["zosmf", "zftp"].
     * @returns {string[]}
     */
    public registeredApiTypes(): string[] {
        return [
            ...new Set([
                ...this.registeredUssApiTypes(),
                ...this.registeredMvsApiTypes(),
                ...this.registeredJesApiTypes(),
                ...this.registeredCommandApiTypes(),
            ]),
        ];
    }

    /**
     * Get an array of all the registered USS APIs identified by the CLI profile types,
     * such as ["zosmf", "ftp"].
     * @returns {string[]}
     */
    public registeredUssApiTypes(): string[] {
        return [...this.ussApiImplementations.keys()];
    }

    /**
     * Get an array of all the registered MVS APIs identified by the CLI profile types,
     * such as ["zosmf", "zftp"].
     * @returns {string[]}
     */
    public registeredMvsApiTypes(): string[] {
        return [...this.mvsApiImplementations.keys()];
    }

    /**
     * Get an array of all the registered JES APIs identified by the CLI profile types,
     * such as ["zosmf", "zftp"].
     * @returns {string[]}
     */
    public registeredJesApiTypes(): string[] {
        return [...this.jesApiImplementations.keys()];
    }

    /**
     * Get an array of all the registered Command APIs identified by the CLI profile types,
     * such as ["zosmf", "ftp"].
     * @returns {string[]}
     */
    public registeredCommandApiTypes(): string[] {
        return [...this.commandApiImplementations.keys()];
    }

    /**
     * Lookup of an API implementation for USS for a given profile.
     * @param {IProfileLoaded} profile
     * @returns an instance of the API for the profile provided
     */
    public getUssApi(profile: imperative.IProfileLoaded): MainframeInteraction.IUss {
        const disabledApi = ZoweExplorerApiRegister.disabledApiIfUntrusted<MainframeInteraction.IUss>("getUssApi");
        if (disabledApi != null) {
            return disabledApi;
        }
        if (profile && profile.type && this.registeredUssApiTypes().includes(profile.type)) {
            // create a clone of the API object that remembers the profile with which it was created
            const api = Object.create(this.ussApiImplementations.get(profile.type)) as MainframeInteraction.IUss;
            api.profile = profile;
            return ZoweExplorerApiRegister.gateUntilTrusted(api, "getUssApi");
        } else {
            throw new Error(
                vscode.l10n.t({
                    message: "Internal error: Tried to call a non-existing USS API in API register: {0}",
                    args: [profile.type],
                    comment: ["Profile type"],
                })
            );
        }
    }

    /**
     * Lookup of an API implementation for MVS for a given profile.
     * @param {IProfileLoaded} profile
     * @returns an instance of the API for the profile provided
     */
    public getMvsApi(profile: imperative.IProfileLoaded): MainframeInteraction.IMvs {
        const disabledApi = ZoweExplorerApiRegister.disabledApiIfUntrusted<MainframeInteraction.IMvs>("getMvsApi");
        if (disabledApi != null) {
            return disabledApi;
        }
        if (profile && profile.type && this.registeredMvsApiTypes().includes(profile.type)) {
            // create a clone of the API object that remembers the profile with which it was created
            const api = Object.create(this.mvsApiImplementations.get(profile.type)) as MainframeInteraction.IMvs;
            api.profile = profile;
            return ZoweExplorerApiRegister.gateUntilTrusted(api, "getMvsApi");
        } else {
            throw new Error(
                vscode.l10n.t({
                    message: "Internal error: Tried to call a non-existing MVS API in API register: {0}",
                    args: [profile.type],
                    comment: ["Profile type"],
                })
            );
        }
    }

    /**
     * Lookup of an API implementation for JES for a given profile.
     * @param {IProfileLoaded} profile
     * @returns an instance of the API for the profile provided
     */
    public getJesApi(profile: imperative.IProfileLoaded): MainframeInteraction.IJes {
        const disabledApi = ZoweExplorerApiRegister.disabledApiIfUntrusted<MainframeInteraction.IJes>("getJesApi");
        if (disabledApi != null) {
            return disabledApi;
        }
        if (profile && profile.type && this.registeredJesApiTypes().includes(profile.type)) {
            // create a clone of the API object that remembers the profile with which it was created
            const api = Object.create(this.jesApiImplementations.get(profile.type)) as MainframeInteraction.IJes;
            api.profile = profile;
            return ZoweExplorerApiRegister.gateUntilTrusted(api, "getJesApi");
        } else {
            throw new Error(
                vscode.l10n.t({
                    message: "Internal error: Tried to call a non-existing JES API in API register: {0}",
                    args: [profile.type],
                    comment: ["Profile type"],
                })
            );
        }
    }

    /**
     * Lookup of an API implementation for Command for a given profile.
     * @param {IProfileLoaded} profile
     * @returns an instance of the API for the profile provided
     */
    public getCommandApi(profile: imperative.IProfileLoaded): MainframeInteraction.ICommand {
        const disabledApi = ZoweExplorerApiRegister.disabledApiIfUntrusted<MainframeInteraction.ICommand>("getCommandApi");
        if (disabledApi != null) {
            return disabledApi;
        }
        if (profile && profile.type && this.registeredCommandApiTypes().includes(profile.type)) {
            // create a clone of the API object that remembers the profile with which it was created
            const api = Object.create(this.commandApiImplementations.get(profile.type)) as MainframeInteraction.ICommand;
            api.profile = profile;
            return ZoweExplorerApiRegister.gateUntilTrusted(api, "getCommandApi");
        } else {
            throw new Error(
                vscode.l10n.t({
                    message: "Internal error: Tried to call a non-existing Command API in API register: {0}",
                    args: [profile.type],
                    comment: ["Profile type"],
                })
            );
        }
    }

    public getCommonApi(profile: imperative.IProfileLoaded): MainframeInteraction.ICommon {
        const disabledApi = ZoweExplorerApiRegister.disabledApiIfUntrusted<MainframeInteraction.ICommon>("getCommonApi");
        if (disabledApi != null) {
            return disabledApi;
        }
        let result: MainframeInteraction.ICommon;
        try {
            result = this.getUssApi(profile);
        } catch (ussError) {
            ZoweLogger.debug(ussError);
            try {
                result = this.getMvsApi(profile);
            } catch (mvsError) {
                ZoweLogger.debug(mvsError);
                try {
                    result = this.getJesApi(profile);
                } catch (JesError) {
                    ZoweLogger.debug(JesError);
                    try {
                        result = this.getCommandApi(profile);
                    } catch (cmdError) {
                        ZoweLogger.error(cmdError);
                        throw new Error(
                            vscode.l10n.t({
                                message: "Internal error: Tried to call a non-existing Common API in API register: {0}",
                                args: [profile.type],
                                comment: ["Profile type"],
                            })
                        );
                    }
                }
            }
        }
        return result;
    }

    /**
     * Lookup of the API implementation extender implementation.
     * @returns the instance of the API for the profile provided
     */
    public getExplorerExtenderApi(): IApiExplorerExtender {
        // Not blocked before trust: extenders call initForZowe/reloadProfiles during their own
        // activation, which can happen first. Until trust, these read user-level config only.
        return ZoweExplorerExtender.getInstance();
    }

    /**
     * Event for extenders to subscribe to that will fire upon profile change.
     * @returns event that can be attached that will be called upon profile change
     */
    public get onProfilesUpdate(): vscode.Event<Validation.EventType> {
        return this.onProfilesUpdateEmitter.event;
    }

    /**
     * Event for extenders to subscribe to that will fire upon credential changes.
     * @returns event that can be attached that will be called upon credential changes.
     */
    public get onVaultUpdate(): vscode.Event<Validation.EventType> {
        return this.onVaultUpdateEmitter.event;
    }

    /**
     * Event for extenders to subscribe to that will fire upon credential manager changes.
     * @returns event that can be attached that will be called upon credential manager changes.
     */
    public get onCredMgrUpdate(): vscode.Event<Validation.EventType> {
        return this.onCredMgrUpdateEmitter.event;
    }

    /**
     * Event for extenders to subscribe to that will fire when a profile is validated as active.
     * @returns event that can be attached that will be called with the validated profile
     */
    public get onProfileValidated(): vscode.Event<imperative.IProfileLoaded> {
        return this.onProfileValidatedEmitter.event;
    }

    /**
     * Event for extenders to subscribe to that will fire when a profile is validated as inactive.
     * @returns event that can be attached that will be called with the inactive profile
     */
    public get onProfileInvalidated(): vscode.Event<imperative.IProfileLoaded> {
        return this.onProfileInvalidatedEmitter.event;
    }

    /**
     * Event for extenders to subscribe to that will fire when a profile is hidden from the tree views.
     * @returns event that can be attached that will be called with the hidden profile
     */
    public get onProfileHidden(): vscode.Event<imperative.IProfileLoaded> {
        return this.onProfileHiddenEmitter.event;
    }

    /**
     * Access the specific event that fires when a resource from the given scheme is updated (changed/created/deleted).
     * @param scheme The scheme of the resource (Data Sets, USS, Jobs, or an extender scheme)
     * @returns an instance of the event to add listeners to
     */
    public static onResourceChanged(scheme: ZoweScheme | string): vscode.Event<vscode.FileChangeEvent[]> {
        return ZoweExplorerApiRegister.eventMap[scheme];
    }

    /**
     * Access the specific event that fires when a resource from the given scheme is updated (changed/created/deleted).
     * @param scheme The scheme of the resource (Data Sets, USS, or Jobs, or an extender scheme)
     * @param event The event that fires when changes are made to URIs matching the given scheme
     */
    public static addFileSystemEvent(scheme: ZoweScheme | string, event: vscode.Event<vscode.FileChangeEvent[]>): void {
        ZoweExplorerApiRegister.eventMap[scheme] = event;
    }

    /**
     * Registers a filesystem provider so it can be queried through {@link getFileApi}.
     * Called by each FS provider during singleton construction.
     * @param scheme the Zowe URI scheme the provider handles
     * @param provider the provider instance
     */
    public registerFSProvider(scheme: ZoweScheme, provider: BaseProvider): void {
        this.#fsProviders.set(scheme, provider);
        this.#fileApi = undefined; // reset cached API so next call picks up the new provider
    }

    /**
     * Invalidates the cached entry for the given URI and fires a `FileChangeType.Changed`
     * event so VS Code re-reads the file from the provider.
     * @param uri the URI of the resource that changed
     */
    public static doNotifyFileChanged(uri: vscode.Uri): void {
        ZoweLogger.info(`[ZoweExplorerApiRegister] notifyFileChanged called for ${uri.toString()}`);
        const provider = ZoweExplorerApiRegister.getInstance().#fsProviders.get(uri.scheme as ZoweScheme);
        if (provider) {
            provider.invalidateCache(uri);
            provider.fireSoon({ type: vscode.FileChangeType.Changed, uri });
        }
    }

    /**
     * Gets the helper API for mainframe file-system and cache queries.
     * @returns the Zowe Explorer file API instance
     */
    public getFileApi(): Types.IZoweExplorerFileApi {
        if (this.#fileApi) {
            return this.#fileApi;
        }
        this.#fileApi = {
            getEncodingForUri: (uri: vscode.Uri): ZosEncoding | undefined => {
                const provider = this.#fsProviders.get(uri.scheme as ZoweScheme);
                if (!provider) {
                    return undefined;
                }
                try {
                    return provider.getEncodingForFile(uri) ?? provider.encodingMap[uri.path];
                } catch {
                    return provider.encodingMap[uri.path];
                }
            },
            notifyFileChanged: (uri: vscode.Uri): void => ZoweExplorerApiRegister.doNotifyFileChanged(uri),
        };
        return this.#fileApi;
    }
}
