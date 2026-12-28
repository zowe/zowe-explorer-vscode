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
import { DS_EXTENSION_MAP, Sorting, Types } from "@zowe/zowe-explorer-api";
import { Constants } from "../../configuration/Constants";
import { ZoweLogger } from "../../tools/ZoweLogger";
import dayjs = require("dayjs");
export class DatasetUtils {
    public static DATASET_SORT_OPTS = [
        `$(case-sensitive) ${vscode.l10n.t("Name")}`,
        `$(calendar) ${vscode.l10n.t("Date Created")}`,
        `$(calendar) ${vscode.l10n.t("Date Modified")}`,
        `$(account) ${vscode.l10n.t("User ID")}`,
        `$(fold) ${vscode.l10n.t("Sort Direction")}`,
    ];

    // Reorder the filter opts to match the sort options
    // as changing the order in the API would be a breaking change
    public static readonly DATASET_FILTER_OPTS: { label: string; method: Sorting.DatasetFilterOpts }[] = [
        { label: this.DATASET_SORT_OPTS[0], method: Sorting.DatasetFilterOpts.Name },
        { label: this.DATASET_SORT_OPTS[1], method: Sorting.DatasetFilterOpts.DateCreated },
        { label: this.DATASET_SORT_OPTS[2], method: Sorting.DatasetFilterOpts.LastModified },
        // eslint-disable-next-line no-magic-numbers
        { label: this.DATASET_SORT_OPTS[3], method: Sorting.DatasetFilterOpts.UserId },
    ];

    /**
     * Gets the space to request when creating a data set like one that was listed with an SSH profile.
     *
     * z/OSMF lists the first extent in tracks (`sizex`). SSH lists `primary` and `secondary` in the unit given by `spacu`.
     * @param attributes Data set attributes returned by the SSH API
     * @returns Primary and secondary space, in cylinders if `spacu` is `CYLINDERS` and in tracks otherwise
     */
    public static getSpaceFromSshAttributes(attributes: Record<string, any>): { primary: number; secondary: number } {
        const { allocx, blksz, primary, secondary, spacu } = attributes;
        if (spacu === "CYLINDERS" || spacu === "TRACKS") {
            return { primary, secondary };
        }
        // For BYTES, the server multiplies the number of tracks by the bytes that fit on each track in whole blocks (3390 by default)
        const TRACK_CAPACITY = 56664;
        const bytesPerTrack = spacu === "BYTES" && blksz > 0 ? Math.max(1, Math.floor(TRACK_CAPACITY / blksz)) * blksz : 1;
        // For other units, primary is already in tracks. Secondary is not, so use the number of extents as is done for z/OSMF.
        return { primary: Math.ceil(primary / bytesPerTrack), secondary: allocx };
    }

    public static getProfileAndDataSetName(node: Types.IZoweNodeType): {
        profileName: string;
        dataSetName: string;
    } {
        ZoweLogger.trace("dataset.utils.getProfileAndDataSetName called.");
        return { profileName: node.getParent().getLabel() as string, dataSetName: node.label as string };
    }

    public static async getNodeLabels(node: Types.IZoweNodeType): Promise<
        Array<{
            memberName: string;
            contextValue: string;
            profileName: string;
            dataSetName: string;
        }>
    > {
        ZoweLogger.trace("dataset.utils.getNodeLabels called.");
        if (node.contextValue.includes(Constants.DS_MEMBER_CONTEXT)) {
            return [
                {
                    ...DatasetUtils.getProfileAndDataSetName(node.getParent()),
                    memberName: node.getLabel() as string,
                    contextValue: node.contextValue,
                },
            ];
        } else if (node.contextValue.includes(Constants.DS_PDS_CONTEXT)) {
            const arr: Array<{
                memberName: string;
                contextValue: string;
                profileName: string;
                dataSetName: string;
            }> = [];
            const children = await node.getChildren();
            for (const item of children) {
                arr.push({
                    profileName: node.getParent().label as string,
                    dataSetName: node.label as string,
                    memberName: item.getLabel() as string,
                    contextValue: node.contextValue,
                });
            }
            return arr;
        } else {
            return [{ ...DatasetUtils.getProfileAndDataSetName(node), memberName: undefined, contextValue: node.contextValue }];
        }
    }

    public static validateDataSetName(dsName: string): boolean {
        ZoweLogger.trace("dataset.utils.validateDataSetName called.");
        if (dsName.length > Constants.MAX_DATASET_LENGTH) {
            return false;
        }
        return Constants.DS_NAME_REGEX_CHECK.test(dsName);
    }

    public static validateMemberName(member: string): boolean {
        ZoweLogger.trace("dataset.utils.validateMemberName called.");
        if (member.length > Constants.MAX_MEMBER_LENGTH) {
            return false;
        }
        return Constants.MEMBER_NAME_REGEX_CHECK.test(member);
    }

    /**
     * Extracts the data set name and member name from a string like 'DATA.SET(NAME)'.
     * Returns an object with dataSetName and memberName properties.
     */
    public static extractDataSetAndMember(dsName: string): { dataSetName: string; memberName: string } {
        ZoweLogger.trace("dataset.utils.extractDataSetAndMember called.");
        const match = dsName.match(Constants.DS_HAS_MEMBER_REGEX_CHECK);
        if (match) {
            return {
                dataSetName: match[1],
                memberName: match[2],
            };
        }
        return {
            dataSetName: dsName,
            memberName: "",
        };
    }

    /**
     * Get the stats for a data set or data set member.
     * @param item - The item to get the stats for.
     * @returns The stats for the data set or data set member.
     */
    public static getDataSetStats(item: any): Partial<Types.DatasetStats> {
        const dsStats: Partial<Types.DatasetStats> = {};
        dsStats.user = item.user ?? item.id;
        if ("c4date" in item && "m4date" in item) {
            const { m4date, mtime, msec }: { m4date: string; mtime?: string; msec?: string } = item;
            dsStats.createdDate = dayjs(item.c4date).toDate();
            if (mtime) {
                const [hours, minutes, seconds] = mtime.split(":");
                dsStats.modifiedDate = dayjs(`${m4date} ${hours}:${minutes}`).toDate();

                if (seconds || msec) {
                    dsStats.modifiedDate.setSeconds(parseInt(seconds || msec, 10));
                }
            } else {
                dsStats.modifiedDate = dayjs(`${m4date}`).toDate();
            }
        }

        dsStats["dsorg"] = item.dsorg;
        dsStats["lrecl"] = item.lrecl;
        dsStats["migr"] = item.migr;
        dsStats["recfm"] = item.recfm;
        dsStats["vols"] = item.vols;
        dsStats.vol = item.vol;
        dsStats["blksz"] = item.blksz;

        return dsStats;
    }

    /**
     * Get the file extension for a Data Set (or data set member) based on its name or its PDS name.
     */
    public static getExtension(label: string): string | null {
        const limit = 5;
        const bracket = label.indexOf("(");
        const split = bracket > -1 ? label.substring(0, bracket).split(".", limit) : label.split(".", limit);
        for (let i = split.length - 1; i > 0; i--) {
            for (const [ext, matches] of DS_EXTENSION_MAP.entries()) {
                if (matches.some((match) => (match instanceof RegExp ? match.test(split[i]) : match === split[i]))) {
                    return ext;
                }
            }
        }
        return null;
    }
}
