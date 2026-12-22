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
import * as zosJobs from "@zowe/zos-jobs-for-zowe-sdk";
import { Types, IZoweTreeNode, imperative, ZosEncoding, IZoweTree, Sorting } from "@zowe/zowe-explorer-api";
import type { DatasetTree } from "../trees/dataset/DatasetTree";
import type { JobTree } from "../trees/job/JobTree";
import type { USSTree } from "../trees/uss/USSTree";
import type { ConsoleCommandHandler } from "../commands/ConsoleCommandHandler";
import type { TsoCommandHandler } from "../commands/TsoCommandHandler";
import type { UnixCommandHandler } from "../commands/UnixCommandHandler";
import type { IListOptions } from "@zowe/zos-files-for-zowe-sdk";

export namespace Definitions {
    export type LocalFileInfo = {
        name: string;
        path: string;
    };
    export type TreeProvider = USSTree | DatasetTree | JobTree;
    export type History = {
        search: string[];
        sessions: string[];
        fileHistory: string[];
        dsTemplates?: Types.DataSetAllocTemplate[];
        favorites: string[];
        encodingHistory: string[];
        searchedKeywordHistory: string[];
        /** The host/group that `search` is scoped to, when history grouping is on; otherwise `undefined`. */
        groupLabel?: { key: string; source: "host" | "group" };
    };
    export type DataSetSearchOptions = {
        caseSensitive?: boolean;
        regex?: boolean;
    };
    export type DataSetDownloadOptions = {
        overwrite?: boolean;
        generateDirectory?: boolean;
        uppercaseNames?: boolean;
        chooseEncoding?: boolean;
        encoding?: ZosEncoding;
        selectedPath?: vscode.Uri;
        overrideExtension?: boolean;
        fileExtension?: string;
    };
    export type UssDownloadOptions = {
        overwrite?: boolean;
        generateDirectory?: boolean;
        chooseEncoding?: boolean;
        encoding?: ZosEncoding | null;
        selectedPath?: vscode.Uri;
        dirOptions?: UssDirOptions;
        dirFilterOptions?: UssDirFilterOptions;
    };
    export type UssDirOptions = {
        followSymlinks?: boolean;
        chooseFilterOptions?: boolean;
        directoryEncoding?: ZosEncoding;
    };
    export type UssDirFilterOptions = {
        group?: number | string;
        user?: number | string;
        mtime?: number | string;
        size?: number | string;
        perm?: string;
        type?: string;
        depth?: number;
        filesys?: boolean;
        includeHidden?: boolean;
    };
    export type FavoriteData = {
        profileName: string;
        label: string;
        contextValue?: string;
    };
    export type ProviderFunctions = {
        ds: () => Promise<Types.IZoweDatasetTreeType>;
        uss: () => Promise<Types.IZoweUSSTreeType>;
        job: () => Promise<Types.IZoweJobTreeType>;
    };
    export const favoriteFields = ["favorites", "memberFavorites", "vsamFavorites", "migratedFavorites"] as const;
    export type ZowePersistentFilter = {
        persistence: boolean;
        favorites: string[];
        vsamFavorites?: string[];
        memberFavorites?: string[];
        migratedFavorites?: string[];
        history: string[];
        sessions: string[];
        /** Ungrouped search history. Always maintained, so older Zowe Explorer versions can still read it. */
        searchHistory: string[];
        /** Search history grouped by host, populated only while `zowe.settings.historyGroupByHost` is enabled. */
        searchHistoryByGroup?: Record<string, string[]>;
        fileHistory: string[];
        encodingHistory: string[];
        templates: Types.DataSetAllocTemplate[];
        searchedKeywordHistory: string[];
        sortSettings: { [criteria: string]: Sorting.NodeSort };
    };
    export type ReplaceDSType = "ps" | "po" | "mem";
    export type ShouldReplace = "replace" | "cancel" | "notFound";
    export interface SaveRequest {
        uploadRequest: (document: SaveRequest["savedFile"], provider: SaveRequest["fileProvider"]) => Promise<void>;
        savedFile: vscode.TextDocument;
        fileProvider: IZoweTree<IZoweTreeNode>;
    }
    export interface IZoweTreeOpts {
        label: string;
        collapsibleState: vscode.TreeItemCollapsibleState;
        parentNode?: IZoweTreeNode;
        session?: imperative.Session;
        profile?: imperative.IProfileLoaded;
        contextOverride?: string;
    }
    export interface IZoweDatasetTreeOpts extends IZoweTreeOpts {
        encoding?: ZosEncoding;
        etag?: string;
        isAlias?: boolean;
        aliasTargetDsn?: string;
    }

    export type DatasetListOpts = Omit<IListOptions, "volume" | "recall"> & { profile?: imperative.IProfileLoaded };

    export interface IZoweUssTreeOpts extends IZoweTreeOpts {
        parentPath?: string;
        encoding?: ZosEncoding;
        etag?: string;
    }
    export interface IZoweProviders {
        ds: Types.IZoweDatasetTreeType;
        uss: Types.IZoweUSSTreeType;
        job: Types.IZoweJobTreeType;
    }
    export interface IZoweCommandProviders {
        mvs: ConsoleCommandHandler;
        tso: TsoCommandHandler;
        uss: UnixCommandHandler;
    }
    export interface IZoweJobTreeOpts extends IZoweTreeOpts {
        job?: zosJobs.IJob;
    }
    export interface IJobSearchCriteria {
        Owner: string | undefined;
        Prefix: string | undefined;
        JobId: string | undefined;
        Status: string | undefined;
    }
    export interface IJobStatusOption {
        key: string;
        label: string;
        value: string;
        picked: boolean;
    }
    export interface IJobPickerOption {
        key: string;
        label: string;
        value: string;
        show: boolean;
        placeHolder: string;
        validateInput?: vscode.InputBoxOptions["validateInput"];
    }
    export enum Trees {
        USS,
        MVS,
        JES,
    }
    export enum CreateDataSetTypeWithKeysEnum {
        DATA_SET_BINARY,
        DATA_SET_C,
        DATA_SET_CLASSIC,
        DATA_SET_PARTITIONED,
        DATA_SET_SEQUENTIAL,
        DATA_SET_BLANK,
    }
    export enum JobPickerTypes {
        QuerySearch = "QuerySearch",
        IdSearch = "IdSearch",
        History = "History",
    }
    export enum JobSubmitDialogOpts {
        Disabled,
        YourJobs,
        OtherUserJobs,
        AllJobs,
    }
    export enum PdsFavoriteState {
        NotFavorited,
        EntirePds,
        SpecificMembers,
    }
    export enum V1MigrationStatus {
        None,
        JustMigrated,
    }
    export enum V3MigrationStatus {
        None,
        JustMigrated,
    }
    export enum LocalStorageKey {
        CLI_LOGGER_SETTING_PRESENTED = "zowe.cliLoggerSetting.presented",
        ENCODING_HISTORY = "zowe.encodingHistory",
        SETTINGS_LOCAL_STORAGE_MIGRATED = "zowe.settings.localStorageMigrated",
        SETTINGS_OLD_SETTINGS_MIGRATED = "zowe.settings.oldSettingsMigrated",
        V1_MIGRATION_STATUS = "zowe.v1MigrationStatus",
        V3_MIGRATION_STATUS = "zowe.v3MigrationStatus",
        DS_SEARCH_OPTIONS = "zowe.dsSearchOptions",
        DISPLAY_RELEASE_NOTES_VERSION = "zowe.displayReleaseNotes",
        CONFIG_EDITOR_SETTINGS = "zowe.configEditor.settings",
        CONFIG_EDITOR_TUTORIAL_SEEN = "zowe.configEditor.tutorialSeen",
        DS_DOWNLOAD_OPTIONS = "zowe.dsDownloadOptions",
        USS_DOWNLOAD_OPTIONS = "zowe.ussDownloadOptions",
    }
}
