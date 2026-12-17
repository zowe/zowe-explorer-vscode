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
import * as path from "path";
import * as fs from "fs";
import { Config, ConfigBuilder, ConfigSchema } from "@zowe/imperative";
import { ZoweVsCodeExtension, FileManagement } from "@zowe/zowe-explorer-api";
import { ProfileConstants } from "@zowe/core-for-zowe-sdk";
import type { CreateNewConfigMessage, LocalConfigsResult } from "./ConfigTypes";

export class ConfigEditorFileOperations {
    public constructor(private getLocalConfigs: () => Promise<LocalConfigsResult>) {}

    /**
     * Creates a new configuration file
     */
    public async createNewConfig(message: CreateNewConfigMessage): Promise<LocalConfigsResult | undefined> {
        try {
            const configType = message.configType;
            let global = false;
            let user = false;
            let rootPath = "";

            // Parse config type
            if (configType === "global-team") {
                global = true;
                user = false;
                rootPath = FileManagement.getZoweDir();
            } else if (configType === "global-user") {
                global = true;
                user = true;
                rootPath = FileManagement.getZoweDir();
            } else if (configType === "project-team") {
                global = false;
                user = false;
                rootPath = ZoweVsCodeExtension.workspaceRoot?.uri.fsPath || "";
            } else if (configType === "project-user") {
                global = false;
                user = true;
                rootPath = ZoweVsCodeExtension.workspaceRoot?.uri.fsPath || "";
            }

            if (!rootPath) {
                vscode.window.showErrorMessage("Cannot create project configuration: No workspace is open.");
                return;
            }

            if (global && !fs.existsSync(rootPath)) {
                try {
                    fs.mkdirSync(rootPath, { recursive: true });
                } catch (dirError) {
                    vscode.window.showErrorMessage(
                        `Cannot create directory ${rootPath}: ${dirError instanceof Error ? dirError.message : String(dirError)}`
                    );
                    return;
                }
            }

            const existingFile = await this.checkExistingConfig(rootPath, user);
            if (existingFile === false) {
                return;
            }
            if (existingFile != null) {
                user = existingFile.includes("user");
            }

            const config = await Config.load("zowe", {
                homeDir: FileManagement.getZoweDir(),
                projectDir: FileManagement.getFullPath(rootPath),
            });

            if (global) {
                config.api.layers.activate(user, global);
            } else if (ZoweVsCodeExtension.workspaceRoot != null) {
                config.api.layers.activate(user, global, rootPath);
            }

            const zoweWithCache = ZoweVsCodeExtension as typeof ZoweVsCodeExtension & {
                profilesCache: { getCoreProfileTypes: () => unknown[]; getConfigArray: () => unknown[] };
            };
            const knownCliConfig: unknown[] = [...zoweWithCache.profilesCache.getCoreProfileTypes()];
            knownCliConfig.push(...zoweWithCache.profilesCache.getConfigArray());
            knownCliConfig.push(ProfileConstants.BaseProfile);
            config.setSchema(ConfigSchema.buildSchema(knownCliConfig as never));

            const opts: { populateProperties: boolean } = {
                populateProperties: true,
            };

            const impConfig = {
                profiles: [...knownCliConfig],
                baseProfile: ProfileConstants.BaseProfile,
            };

            const newConfig = await ConfigBuilder.build(impConfig as never, global, opts as never);

            config.api.layers.merge(newConfig as never);
            await config.save(false);

            let configName;
            if (user) {
                configName = config.userConfigName;
            } else {
                configName = config.configName;
            }

            const configFilePath = path.join(rootPath, configName);

            await new Promise((resolve) => setTimeout(resolve, 100));

            if (fs.existsSync(configFilePath)) {
                // await ZoweVsCodeExtension.openConfigFile(configFilePath);
                vscode.window.showInformationMessage(`Configuration file created: ${configFilePath}`);
            } else {
                vscode.window.showErrorMessage(`Failed to create configuration file at: ${configFilePath}. Please check permissions and try again.`);
            }

            return await this.getLocalConfigs();
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Error creating new configuration: ${errorMessage}`);
            return undefined;
        }
    }

    /**
     * Checks if a configuration file already exists in the specified location
     */
    private async checkExistingConfig(filePath: string, user: boolean): Promise<string | false | null> {
        const existingLayers = await ZoweVsCodeExtension.getConfigLayers();

        const configFiles = user ? ["zowe.config.user.json"] : ["zowe.config.json"];
        const foundLayer = existingLayers.find((layer) => {
            const layerDir = path.dirname(layer.path);
            const layerFile = path.basename(layer.path);
            return layerDir === filePath && configFiles.includes(layerFile);
        });

        if (foundLayer == null) {
            return null;
        }

        const createButton = "Create New";
        const message =
            `A Team Configuration File already exists in this location\n${foundLayer.path}\n` +
            `Continuing may alter the existing file, would you like to proceed?`;
        const response = await vscode.window.showInformationMessage(message, { modal: true }, createButton);
        if (response) {
            return path.basename(foundLayer.path);
        } else {
            await ZoweVsCodeExtension.openConfigFile(foundLayer.path);
        }
        return false;
    }
}
