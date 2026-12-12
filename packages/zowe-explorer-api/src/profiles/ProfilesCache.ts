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

import * as imperative from "@zowe/imperative";

import * as vscode from "vscode";
import type { IRegisterClient } from "../extend/IRegisterClient";
import { ProfileLike, AuthHandler } from "./AuthHandler";
import { FileManagement } from "../utils/FileManagement";
import { errorMessage } from "../utils/ErrorUtils";
import { Validation } from "./Validation";
import { ZosmfProfile } from "@zowe/zosmf-for-zowe-sdk";
import { ZosTsoProfile } from "@zowe/zos-tso-for-zowe-sdk";
import { ZosUssProfile } from "@zowe/zos-uss-for-zowe-sdk";
import { Types } from "../Types";
import { VscSettings } from "../vscode/doc/VscSettings";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

export interface CertPromptResponse {
    cert: string;
    certKey: string;
    action: "save" | "login";
}
export interface CertificatePromptOptions {
    /**
     * Shown at the top of the wizard. Defaults to "Log in to authentication service."
     */
    title?: string;
    openDialogOptions?: vscode.OpenDialogOptions;
    profile?: imperative.IProfileLoaded;
    rePrompt?: boolean;
    userInputBoxOptions?: vscode.InputBoxOptions;
    passwordInputBoxOptions?: vscode.InputBoxOptions;
    saveButtonText?: string;
    showLoginButton?: boolean;
}
export class ProfilesCache {
    private profileInfo: imperative.ProfileInfo;

    public profilesForValidation: Validation.IValidationProfile[] = [];
    public profilesValidationSetting: Validation.IValidationSetting[] = [];
    public allProfiles: imperative.IProfileLoaded[] = [];
    /**
     * @deprecated
     * Use ProfilesCache.seesionProfileTypeConfigurations for Zowe Explorer VS Code session registered and Zowe core types list of meta-data.
     * */
    public profileTypeConfigurations: imperative.ICommandProfileTypeConfiguration[] = [];
    public static sessionProfileTypeConfigurations: imperative.ICommandProfileTypeConfiguration[] = [];
    protected allTypes: string[] = [];
    protected allExternalTypes = new Set<string>();
    protected profilesByType = new Map<string, imperative.IProfileLoaded[]>();
    protected defaultProfileByType = new Map<string, imperative.IProfileLoaded>();
    protected overrideWithEnv = false;

    public constructor(
        protected log: imperative.Logger,
        protected cwd?: string
    ) {
        this.cwd = cwd != null ? FileManagement.getFullPath(cwd) : undefined;
    }

    /**
     * Loads the keyring module from the Secrets SDK.
     *
     * @throws If the Secrets SDK could not be loaded, or if it loaded without exporting a keyring.
     * The latter happens when the module threw on a previous attempt in the same session: bundlers
     * such as webpack keep the failed module in their require cache with empty exports, so
     * re-requiring it silently yields `undefined` rather than re-throwing the original error.
     * Callers rely on this function throwing to detect that secure credential storage is
     * unavailable, so a nullish keyring must never be returned.
     */
    public static requireKeyring(this: void): NodeJS.Module {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const keyring = require("@zowe/secrets-for-zowe-sdk").keyring as NodeJS.Module;
        if (keyring == null) {
            throw new Error(
                "The @zowe/secrets-for-zowe-sdk module was loaded, but it did not export a keyring. " +
                    "This usually means that the module failed to load earlier in this session."
            );
        }
        return keyring;
    }

    /**
     * Adds profile type meta-data to array for future use with team configuration actions,
     * ie. Zowe Explorer uses upon extender registration in VS Code.
     *
     * @param {imperative.ICommandProfileTypeConfiguration[]} extendermetadata Profile type meta-data used with Zowe team configurations
     *
     * @returns {void}
     */
    public addToConfigArray(extendermetadata: imperative.ICommandProfileTypeConfiguration[]): void {
        // Disabling deprecation warning in method as to not break extenders.
        // Will need to continue updating array in case of use of the deprecated constant.
        extendermetadata?.forEach((item) => {
            const index = ProfilesCache.sessionProfileTypeConfigurations.findIndex((ele) => ele.type == item.type);
            if (index !== -1) {
                // eslint-disable-next-line deprecation/deprecation
                ProfilesCache.sessionProfileTypeConfigurations[index] = this.profileTypeConfigurations[index] = item;
            } else {
                // eslint-disable-next-line deprecation/deprecation
                this.profileTypeConfigurations.push(item);
                ProfilesCache.sessionProfileTypeConfigurations.push(item);
            }
        });
    }

    /**
     * Returns an array of Zowe Explorer registered profile types and core Zowe supported profile types meta-data ,
     * used with Zowe team configuration actions.
     *
     * @returns {imperative.ICommandProfileTypeConfiguration[]}
     */
    public static getConfigArray(): imperative.ICommandProfileTypeConfiguration[] {
        return ProfilesCache.sessionProfileTypeConfigurations;
    }

    /**
     * Consider using the static ProfilesCache.getConfigArray() instead as `sessionProfileTypeConfigurations` (return value) is a static property.
     * @returns {imperative.ICommandProfileTypeConfiguration[]}
     */
    public getConfigArray(): imperative.ICommandProfileTypeConfiguration[] {
        return ProfilesCache.getConfigArray();
    }

    /**
     * Get the credential manager options from imperative.json
     * @returns Record<string, any> | undefined the credential manager options, or undefined if not specified
     */
    public static getCredentialManagerOptions(): Record<string, any> | undefined {
        try {
            const settingsFilePath = path.join(FileManagement.getZoweDir(), "settings", "imperative.json");
            if (!fs.existsSync(settingsFilePath)) {
                return undefined;
            }
            const settingsFile = fs.readFileSync(settingsFilePath, "utf-8");
            const imperativeConfig = JSON.parse(settingsFile);
            const credentialManagerOptions = imperativeConfig?.credentialManagerOptions;
            if (credentialManagerOptions && typeof credentialManagerOptions === "object") {
                return credentialManagerOptions as Record<string, any>;
            }
            return undefined;
        } catch (err) {
            // Log the error but don't throw - credential manager options are optional
            imperative.Logger.getAppLogger().warn(`Failed to read credential manager options from imperative.json: ${errorMessage(err)}`);
            return undefined;
        }
    }

    public async getProfileInfo(_envTheia = false): Promise<imperative.ProfileInfo> {
        if (this.profileInfo == null) {
            // Get credential manager options from imperative.json if available
            const credMgrOptions = ProfilesCache.getCredentialManagerOptions();
            const defaultCredentialManager = imperative.ProfileCredentials.defaultCredMgrWithKeytar(ProfilesCache.requireKeyring);

            // Apply options to the credential manager if they exist
            if (credMgrOptions && defaultCredentialManager) {
                defaultCredentialManager.options = credMgrOptions;
            }

            this.profileInfo = new imperative.ProfileInfo("zowe", {
                overrideWithEnv: this.overrideWithEnv,
                credMgrOverride: defaultCredentialManager,
            });
        }
        await this.profileInfo.readProfilesFromDisk({ homeDir: FileManagement.getZoweDir(), projectDir: this.cwd });
        this.checkForEnvVarAndUpdate();
        return this.profileInfo;
    }

    /**
     * Loads the named profile from allProfiles
     *
     * @param {string} name Name of Profile
     * @param {string} type Type of Profile, optional
     * @param {boolean} optional Whether or not to throw an error if profile is not found
     *
     * @throws {Error} Throws an error if profile is not found (unless optional is true)
     * @returns {IProfileLoaded}
     */
    public loadNamedProfile(name: string, type?: string, optional = false): imperative.IProfileLoaded {
        for (const profile of this.allProfiles) {
            if (profile.name === name && (!type || profile.type === type)) {
                return profile;
            }
        }
        if (!optional) {
            throw new Error(`Zowe Explorer Profiles Cache error: Could not find profile named: ${name}.`);
        }
    }

    /**
     * Updates profile in allProfiles array and if default updates defaultProfileByType
     * @deprecated Use `updateCachedProfile` instead
     * @param {string} profileLoaded
     * @returns {void}
     */
    public updateProfilesArrays(profileLoaded: imperative.IProfileLoaded): void {
        // update allProfiles array
        const promptedTypeIndex = this.allProfiles.findIndex(
            (profile) => profile?.type === profileLoaded?.type && profile?.name === profileLoaded?.name
        );
        this.allProfiles[promptedTypeIndex] = profileLoaded;
        // checks if default, if true update defaultProfileByType
        const defaultProf = this.defaultProfileByType.get(profileLoaded?.type);
        if (defaultProf?.name === profileLoaded?.name) {
            this.defaultProfileByType.set(profileLoaded?.type, profileLoaded);
        }
    }

    public updateCachedProfile(
        profileLoaded: imperative.IProfileLoaded,
        profileNode?: Types.IZoweNodeType,
        _zeRegister?: Types.IApiRegisterClient
    ): void {
        // Note: When autoStore is disabled, nested profiles within this service profile may not have their credentials updated.
        const profIndex = this.allProfiles.findIndex((profile) => profile.type === profileLoaded.type && profile.name === profileLoaded.name);
        this.allProfiles[profIndex].profile = profileLoaded.profile;
        const defaultProf = this.defaultProfileByType.get(profileLoaded.type);
        if (defaultProf != null && defaultProf.name === profileLoaded.name) {
            this.defaultProfileByType.set(profileLoaded.type, profileLoaded);
        }
        profileNode?.setProfileToChoice(profileLoaded);
    }

    /**
     * This returns default profile by type from defaultProfileByType
     *
     * @param {string} type Name of Profile, defaults to "zosmf" if nothing passed.
     *
     * @returns {IProfileLoaded}
     */
    public getDefaultProfile(type = "zosmf"): imperative.IProfileLoaded {
        return this.defaultProfileByType.get(type);
    }

    /**
     * Gets default Profile attributes from imperative
     *
     * @param {ProfileInfo} mProfileInfo
     * @param {string} profileType Type of Profile
     *
     * @returns {IProfAttrs}
     */
    public getDefaultConfigProfile(mProfileInfo: imperative.ProfileInfo, profileType: string): imperative.IProfAttrs {
        return mProfileInfo.getDefaultProfile(profileType);
    }

    /**
     * Gets array of profiles by type
     *
     * @param {string} type Type of Profile, defaults to "zosmf" if nothing passed.
     *
     * @returns {IProfileLoaded[]}
     */
    public getProfiles(type = "zosmf"): imperative.IProfileLoaded[] {
        return this.profilesByType.get(type) ?? [];
    }

    /**
     * Used for extenders to register with Zowe Explorer that do not need their
     * profile type in the existing MVS, USS, and JES
     *
     * @param {string} profileTypeName Type of Profile
     *
     * @returns {void}
     */
    public registerCustomProfilesType(profileTypeName: string): void {
        this.allExternalTypes.add(profileTypeName);
    }

    public async refresh(apiRegister?: IRegisterClient): Promise<void> {
        const allProfiles: imperative.IProfileLoaded[] = [];
        const mProfileInfo = await this.getProfileInfo();
        const allTypes = new Set(this.getAllProfileTypes(apiRegister?.registeredApiTypes() ?? []));
        allTypes.add("ssh");
        allTypes.add("base");
        for (const type of allTypes) {
            const tmpAllProfiles: imperative.IProfileLoaded[] = [];
            // Step 1: Get all profiles for each registered type
            const profilesForType = mProfileInfo.getAllProfiles(type).filter((temp) => temp.profLoc.osLoc?.length > 0);
            if (profilesForType && profilesForType.length > 0) {
                for (const prof of profilesForType) {
                    // Step 2: Merge args for each profile
                    const profAttr = this.getMergedAttrs(mProfileInfo, prof);
                    // Work-around. TODO: Discuss with imperative team
                    const profileFix = this.getProfileLoaded(prof.profName, prof.profType, profAttr);
                    // set default for type
                    if (prof.isDefaultProfile) {
                        this.defaultProfileByType.set(type, profileFix);
                    }

                    // Step 3: Update allProfiles list
                    const existingProfile = this.allProfiles.find((tmpProf) => tmpProf.name === prof.profName && tmpProf.type === prof.profType);
                    tmpAllProfiles.push(existingProfile ? Object.assign(existingProfile, profileFix) : profileFix);
                }
                allProfiles.push(...tmpAllProfiles);
                this.profilesByType.set(type, tmpAllProfiles);
            }
        }
        this.allProfiles = allProfiles;
        this.allTypes = [...allTypes];
        for (const oldType of [...this.profilesByType.keys()].filter((type) => !allProfiles.some((prof) => prof.type === type))) {
            this.profilesByType.delete(oldType);
            this.defaultProfileByType.delete(oldType);
        }
        this.checkForEnvVarAndUpdate();
        this.profilesForValidation = [];

        imperative.Censor.setCensoredOptions({
            config: mProfileInfo.getTeamConfig(),
            profiles: [...this.getCoreProfileTypes(), ...ProfilesCache.getConfigArray()],
        });
    }

    /**
     * Used to check validity of a profile's certfile used for authentication
     *
     * @param {string} certFile Path to certFile from profile
     *
     * @returns {boolean} True if certFile is valid and false otherwise
     */
    public isCertFileValid(certFile: string): boolean {
        try {
            const certPem = fs.readFileSync(certFile, "utf8");
            const certificate = new crypto.X509Certificate(certPem);

            // Check validity dates
            const now = new Date();
            if (now >= new Date(certificate.validFrom) && now <= new Date(certificate.validTo)) {
                return true;
            } else {
                this.log.error(`Certificate file ${certFile} is outside its validity period.`);
            }
        } catch (e) {
            this.log.error(`Certificate file validation failed for ${certFile}: ${(e as Error).message}`);
        }
        return false;
    }

    public validateAndParseUrl(newUrl: string): Validation.IValidationUrl {
        let url: URL;

        const validationResult: Validation.IValidationUrl = {
            valid: false,
            protocol: null,
            host: null,
            port: null,
        };

        try {
            url = new URL(newUrl);
        } catch (error) {
            this.log.debug(error as string);
            return validationResult;
        }

        if (newUrl.includes(":443")) {
            validationResult.port = imperative.AbstractSession.DEFAULT_HTTPS_PORT;
        } else {
            validationResult.port = Number(url.port);
        }

        validationResult.protocol = url.protocol.slice(0, -1);
        validationResult.host = url.hostname;
        validationResult.valid = true;
        return validationResult;
    }

    /**
     * get array of profile types
     * @returns string[]
     */
    public getAllTypes(): string[] {
        return this.allTypes;
    }

    /**
     * get array of Profile names by type
     * @param type  profile type
     * @returns string[]
     */
    public async getNamesForType(type: string): Promise<string[]> {
        const mProfileInfo = await this.getProfileInfo();
        const profilesForType = mProfileInfo.getAllProfiles(type);
        return profilesForType.map((profAttrs) => profAttrs.profName);
    }

    /**
     * get array of IProfileLoaded by type
     * @param type profile type
     * @returns IProfileLoaded[]
     */
    public async fetchAllProfilesByType(type: string): Promise<imperative.IProfileLoaded[]> {
        const profByType: imperative.IProfileLoaded[] = [];
        const mProfileInfo = await this.getProfileInfo();
        const profilesForType = mProfileInfo.getAllProfiles(type);
        if (profilesForType && profilesForType.length > 0) {
            for (const prof of profilesForType) {
                const profAttr = this.getMergedAttrs(mProfileInfo, prof);
                const profile = this.getProfileLoaded(prof.profName, prof.profType, profAttr);
                profByType.push(profile);
            }
        }
        return profByType;
    }

    /**
     * get array of IProfileLoaded for all profiles
     * @returns IProfileLoaded[]
     */
    public async fetchAllProfiles(): Promise<imperative.IProfileLoaded[]> {
        const profiles: imperative.IProfileLoaded[] = [];
        for (const type of this.allTypes) {
            const profsByType = await this.fetchAllProfilesByType(type);
            profiles.push(...profsByType);
        }
        this.allProfiles = profiles;
        return profiles;
    }

    /**
     * Direct load and return of particular IProfileLoaded
     * @param type profile type
     * @param name profile name
     * @returns IProfileLoaded
     */
    public async directLoad(type: string, name: string): Promise<imperative.IProfileLoaded | undefined> {
        const profsOfType = await this.fetchAllProfilesByType(type);
        if (profsOfType && profsOfType.length > 0) {
            for (const profile of profsOfType) {
                if (profile.name === name) {
                    return profile;
                }
            }
        }
    }

    public async getProfileFromConfig(profileName: string, profileType?: string): Promise<imperative.IProfAttrs | undefined> {
        const mProfileInfo = await this.getProfileInfo();
        const configAllProfiles = mProfileInfo.getAllProfiles().filter((prof) => prof.profLoc.osLoc.length !== 0);
        return configAllProfiles.find((prof) => prof.profName === profileName && (!profileType || prof.profType === profileType));
    }

    public async getLoadedProfConfig(profileName: string, profileType?: string): Promise<imperative.IProfileLoaded | undefined> {
        const mProfileInfo = await this.getProfileInfo();
        const currentProfile = await this.getProfileFromConfig(profileName, profileType);
        if (currentProfile == null) {
            return undefined;
        }
        const profile = this.getMergedAttrs(mProfileInfo, currentProfile);
        return this.getProfileLoaded(currentProfile.profName, currentProfile.profType, profile);
    }

    // This will retrieve the saved base profile in the allProfiles array
    public getBaseProfile(): imperative.IProfileLoaded | undefined {
        let baseProfile: imperative.IProfileLoaded;
        for (const baseP of this.allProfiles) {
            if (baseP.type === "base") {
                baseProfile = baseP;
            }
        }
        return baseProfile;
    }

    /**
     * Retrieves the base profile from Imperative to use for log in/out. If a
     * nested profile name is specified (e.g. "lpar.zosmf"), then its parent
     * profile is returned unless token is already stored in the base profile.
     * @param profileName Name of profile that was selected in the tree
     * @returns IProfileLoaded object or undefined if no profile was found
     */
    public async fetchBaseProfile(profileName?: string): Promise<imperative.IProfileLoaded | undefined> {
        const mProfileInfo = await this.getProfileInfo();
        const baseProfileAttrs = mProfileInfo.getDefaultProfile("base");
        const config = mProfileInfo.getTeamConfig();
        if (
            profileName?.includes(".") &&
            (baseProfileAttrs == null || !config.api.secure.securePropsForProfile(baseProfileAttrs.profName).includes("tokenValue"))
        ) {
            // Retrieve parent typeless profile as base profile if:
            // (1) The active profile name is nested (contains a period) AND
            // (2) No default base profile was found OR
            //     Default base profile does not have tokenValue in secure array
            const parentProfile = this.getParentProfileForToken(profileName, config);
            return this.getProfileLoaded(parentProfile, "base", config.api.profiles.get(parentProfile));
        } else if (baseProfileAttrs == null) {
            return undefined;
        }
        const profAttr = this.getMergedAttrs(mProfileInfo, baseProfileAttrs);
        return this.getProfileLoaded(baseProfileAttrs.profName, baseProfileAttrs.profType, profAttr);
    }

    /**
     * This returns true or false depending on if credentials are stored securely.
     *
     * @returns {boolean}
     */
    public async isCredentialsSecured(): Promise<boolean> {
        try {
            return (await this.getProfileInfo()).isSecured();
        } catch (error) {
            this.log.error(error as string);
        }
        return true;
    }

    public getProfileLoaded(profileName: string, profileType: string, profile: imperative.IProfile): imperative.IProfileLoaded {
        return {
            message: "",
            name: profileName,
            type: profileType,
            profile,
            failNotFound: false,
        };
    }

    public static async convertV1ProfToConfig(
        profileInfo: imperative.ProfileInfo,
        deleteV1Profs: boolean = false
    ): Promise<imperative.IConvertV1ProfResult> {
        const convertResult = await imperative.ConvertV1Profiles.convert({ deleteV1Profs, profileInfo });
        return convertResult;
    }

    public static getProfileSessionWithVscProxy(session: imperative.Session): imperative.Session {
        const VsCodeProxySettings = VscSettings.getVsCodeProxySettings();
        if (session.ISession) {
            session.ISession.proxy = VsCodeProxySettings;
        }
        return session;
    }

    public getCoreProfileTypes(): imperative.IProfileTypeConfiguration[] {
        return [ZosmfProfile, ZosTsoProfile, ZosUssProfile];
    }

    protected getMergedAttrs(mProfileInfo: imperative.ProfileInfo, profAttrs: imperative.IProfAttrs): imperative.IProfile {
        const profile: imperative.IProfile = {};
        if (profAttrs != null) {
            const mergedArgs = mProfileInfo.mergeArgsForProfile(profAttrs, { getSecureVals: true });
            let envVarConfig: Pick<imperative.Config, "envVarManaged" | "layers"> | undefined;
            for (const arg of mergedArgs.knownArgs) {
                profile[arg.argName] = arg.argValue;
                const isParsedCredential =
                    (arg.argName === "user" || arg.argName === "password") &&
                    typeof arg.argValue !== "string" &&
                    arg.argLoc?.locType === imperative.ProfLocType.TEAM_CONFIG;
                if (isParsedCredential) {
                    if (envVarConfig == null) {
                        // Both getters return a fresh copy on every read, so read them once per profile
                        const teamConfig = mProfileInfo.getTeamConfig();
                        envVarConfig = { envVarManaged: teamConfig?.envVarManaged ?? [], layers: teamConfig?.layers ?? [] };
                    }
                    profile[arg.argName] = this.getEnvVarText(arg, envVarConfig) ?? arg.argValue;
                }
            }
        }
        return profile;
    }

    /**
     * Imperative replaces `$VAR` and `${VAR}` in team config values and then parses the result as JSON,
     * so a user or password env var such as `12345`, `1e5` or `true` arrives as a number or a boolean.
     * `String()` can't undo that for values like `1e5` or `1.50`, so rebuild the text from the original config value.
     *
     * @returns the env var text, or `undefined` if no env var in the argument's config layer supplied the value
     */
    private getEnvVarText(arg: imperative.IProfArgAttrs, envVarConfig: Pick<imperative.Config, "envVarManaged" | "layers">): string | undefined {
        // The same property path can hold an env var in more than one layer, so match the layer the value came from
        const layer = envVarConfig.layers.find((configLayer) => arg.argLoc.osLoc?.includes(configLayer.path));
        const entry =
            layer &&
            envVarConfig.envVarManaged.find(
                (managed) => managed.propPath === arg.argLoc.jsonLoc && managed.global === layer.global && managed.user === layer.user
            );
        // Same two passes and patterns as Imperative's ConfigEnvironmentVariables, which isn't exported
        return entry?.originalValue
            .replace(/\$(\w+)/g, (text, name: string) => process.env[name] || text)
            .replace(/\$\{([^}]+)\}/g, (text, name: string) => process.env[name] || text);
    }

    // create an array that includes registered types from apiRegister.registeredApiTypes()
    // and allExternalTypes
    private getAllProfileTypes(registeredTypes: string[]): string[] {
        const externalTypeArray: string[] = Array.from(this.allExternalTypes);
        const allTypes = registeredTypes.concat(externalTypeArray.filter((exType) => registeredTypes.every((type) => type !== exType)));
        return allTypes;
    }

    private getParentProfileForToken(profileName: string, config: imperative.Config): string {
        const secureProps = config.api.secure.secureFields();
        let parentProfile = profileName.slice(0, profileName.lastIndexOf("."));
        let tempProfile = profileName;
        while (tempProfile.includes(".")) {
            tempProfile = tempProfile.slice(0, tempProfile.lastIndexOf("."));
            if (secureProps.includes(`${config.api.profiles.getProfilePathFromName(tempProfile)}.properties.tokenValue`)) {
                parentProfile = tempProfile;
                break;
            }
        }
        return parentProfile;
    }

    public shouldRemoveTokenFromProfile(profile: imperative.IProfileLoaded, baseProfile: imperative.IProfileLoaded): boolean {
        return ((baseProfile?.profile?.host || baseProfile?.profile?.port) &&
            profile?.profile?.host &&
            profile?.profile?.port &&
            (baseProfile?.profile.host !== profile?.profile.host ||
                baseProfile?.profile.port !== profile?.profile.port ||
                (profile?.profile.user && profile?.profile.password)) &&
            profile?.profile.tokenType?.startsWith(imperative.SessConstants.TOKEN_TYPE_APIML)) as boolean;
    }

    public async updateBaseProfileFileLogin(
        profile: imperative.IProfileLoaded,
        updProfile: imperative.IProfile,
        forceUpdate?: boolean
    ): Promise<void> {
        const upd = { profileName: profile.name, profileType: profile.type };
        const mProfileInfo = await this.getProfileInfo();
        const setSecure = mProfileInfo.isSecured();
        await mProfileInfo.updateProperty({ ...upd, property: "tokenType", value: updProfile.tokenType, forceUpdate });
        await mProfileInfo.updateProperty({ ...upd, property: "tokenValue", value: updProfile.tokenValue, setSecure, forceUpdate });
    }

    public async updateBaseProfileFileLogout(profile: imperative.IProfileLoaded): Promise<void> {
        const mProfileInfo = await this.getProfileInfo();
        const setSecure = mProfileInfo.isSecured();
        const prof = mProfileInfo.getAllProfiles(profile.type).find((p) => p.profName === profile.name);
        const mergedArgs = mProfileInfo.mergeArgsForProfile(prof);
        await mProfileInfo.updateKnownProperty({ mergedArgs, property: "tokenValue", value: undefined, setSecure });
        await mProfileInfo.updateKnownProperty({ mergedArgs, property: "tokenType", value: undefined });
    }

    public checkForEnvVarAndUpdate(): void {
        for (const profile of this.allProfiles) {
            if (typeof profile.profile.user === "string" && profile.profile.user.startsWith("$")) {
                const userEnvVar = profile.profile.user.match(/^\$(\w+)$/)?.[1];
                if (!userEnvVar || !process.env[userEnvVar]) {
                    continue;
                }
                profile.profile.user = process.env[userEnvVar];
            }
            if (typeof profile.profile.password === "string" && profile.profile.password.startsWith("$")) {
                const passwordEnvVar = profile.profile.password.match(/^\$(\w+)$/)?.[1];
                if (!passwordEnvVar || !process.env[passwordEnvVar]) {
                    continue;
                }
                profile.profile.password = process.env[passwordEnvVar];
            }
        }
    }
    /**
     * Detect if sessions created from the specified profile will connect to APIML.
     * see {@link AbstractSession.isUsingApiml}
     * @param profile
     * @returns
     */
    public isUsingApiml(profile: ProfileLike): boolean {
        const profileLoaded: imperative.IProfileLoaded = typeof profile === "string" ? this.loadNamedProfile(profile) : profile;
        return this.getApimlDecision(profileLoaded).usingApiml;
    }
    /**
     * Detect if sessions created from the specified profile connect to APIML, and report the reason for that decision.
     * see {@link AbstractSession.getApimlDecision}
     * @param profile
     * @returns
     */
    public getApimlDecision(profile: ProfileLike): imperative.IApimlDecision {
        const profileLoaded: imperative.IProfileLoaded = typeof profile === "string" ? this.loadNamedProfile(profile) : profile;
        return this.sessionForApimlDecision(profileLoaded).getApimlDecision();
    }

    /**
     * Get the session object for the APIML decision in imperative. If the session can't be created from an extender's
     * registered getSession API, use the profile properties to create a session instead.
     *
     * @param profile
     * @returns
     */
    private sessionForApimlDecision(profile: imperative.IProfileLoaded): imperative.Session {
        try {
            return AuthHandler.getSessFromProfile(profile);
        } catch (err) {
            this.log.debug(`No session from the common API for profile ${profile.name}; using profile properties for the APIML decision. ${err}`);
            const p = profile.profile ?? {};
            return new imperative.Session({
                hostname: p.host,
                port: p.port,
                protocol: p.protocol,
                basePath: p.basePath,
                tokenType: p.tokenType,
                allowedLoginMethod: p.allowedLoginMethod,
            });
        }
    }

    /**
     * Get the allowedLoginMethod field from the profile, defaulting to "prompt" if there is no value,
     * or if the value is invalid.
     * @param profile - the loaded profile to check
     * @returns the specified allowedLoginMethod field on the profile, or "prompt"
     */
    public getAllowedLoginMethod(profile: ProfileLike): string {
        const profileLoaded: imperative.IProfileLoaded = typeof profile === "string" ? this.loadNamedProfile(profile) : profile;
        let method: string = profileLoaded.profile?.allowedLoginMethod || imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT;
        if (imperative.SessConstants.ALL_ALLOWED_LOGIN_METHODS.indexOf(method) < 0) {
            this.log.debug(
                `Unknown allowed login method value '${method}'.` + ` Falling back to '${imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT}'`
            );
            method = imperative.SessConstants.ALLOWED_LOGIN_METHOD_PROMPT;
        }
        return method;
    }

    /**
     * Prompt the user for a certificate to use for cert-pem auth.
     * If the save button is clicked, the cert and certKey paths will be saved to the base profile if any,
     * unless allowedLoginMethod is direct-cert-pem, in which case the paths will be saved to the service profile.
     *
     * You can optionally show a "login" button for SSO use cases, which will not store the cert nor certKey paths
     * in any profile but just use the provided paths to log in.
     *
     * @returns The {@link CertPromptResponse} describing the user's entries, or undefined if the prompt was dismissed.
     */
    public async promptCertificate(options: CertificatePromptOptions): Promise<CertPromptResponse | undefined> {
        if (!options.profile) {
            imperative.Logger.getAppLogger().error(`Attempted to prompt for an authentication certificate without specifying a profile`);
            return undefined;
        }
        let response: CertPromptResponse | undefined = undefined;

        try {
            response = await vscode.commands.executeCommand("zowe.certificateWizard", {
                cert: options.profile.profile?.certFile,
                certKey: options.profile.profile?.certKeyFile,
                title: options.title,
                profileName: options.profile.name,
                saveButtonText: options.saveButtonText,
                showLoginButton: options.showLoginButton,
                dialogOpts: { ...(options.openDialogOptions ?? {}), canSelectFiles: true, canSelectFolders: false, canSelectMany: false },
            });
        } catch (error) {
            this.log.error(error as string);
            return response;
        }

        if (response?.action === "save") {
            imperative.Logger.getAppLogger().debug("User requested to save certificate to config.");
            let profileToSave = options.profile;
            const allowedLoginMethod = this.getAllowedLoginMethod(options.profile);
            if (allowedLoginMethod !== imperative.SessConstants.ALLOWED_LOGIN_METHOD_DIRECT_CERT_PEM) {
                // if this is not direct cert-pem authentication, save to the base profile.
                profileToSave = (await this.fetchBaseProfile(options.profile?.name)) || options.profile;
                profileToSave = options.profile.name?.startsWith(profileToSave.name + ".") ? { ...profileToSave, type: null } : profileToSave;
            }

            const profileInfo = await this.getProfileInfo();
            const updateSettings = { profileName: profileToSave.name, profileType: profileToSave.type };
            await profileInfo.updateProperty({ ...updateSettings, property: "certFile", value: response.cert });
            await profileInfo.updateProperty({ ...updateSettings, property: "certKeyFile", value: response.certKey });
            imperative.Logger.getAppLogger().debug(
                `Updated profile ${profileToSave.name} (type: ${profileToSave.type}) with certificate auth details`
            );
        }
        return response;
    }

    /**
     * When authOrder puts token/bearer first but the token was removed (e.g. by a logout), the profile has no
     * tokenType, and extenders cannot build a token session ("You must provide a token type to use cookie authentication").
     * Supply the extender's token type on a copy of the profile so a session can still be created.
     */
    public static withTokenTypeForAuthOrder(
        profile: imperative.IProfileLoaded,
        commonApi: { getTokenTypeName?: () => string }
    ): imperative.IProfileLoaded {
        const props = profile?.profile;
        if (!props || props.tokenType || typeof props.authOrder !== "string") {
            return profile;
        }
        const firstAuth = props.authOrder.split(",")[0].trim();
        if (firstAuth !== imperative.SessConstants.AUTH_TYPE_TOKEN && firstAuth !== imperative.SessConstants.AUTH_TYPE_BEARER) {
            return profile;
        }
        let tokenType: string | undefined;
        try {
            tokenType = commonApi.getTokenTypeName?.();
        } catch {
            // extender does not support tokens
        }
        return tokenType ? { ...profile, profile: { ...props, tokenType } } : profile;
    }

    /**
     * Constructs command arguments for a loaded profile to be used with Imperative AuthOrder / ConnectionProps.
     * @param profile The loaded profile
     * @returns {imperative.ICommandArguments} Command arguments containing profile properties
     */
    public static getCommandArgs(profile: imperative.IProfileLoaded): imperative.ICommandArguments {
        const cmdArgs: imperative.ICommandArguments = {
            $0: "zowe",
            _: [""],
            ...profile?.profile,
        };
        return cmdArgs;
    }
}
