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

import type { CSSProperties } from "react";

// Color map for profile types
const profileTypeColorMap = new Map<string, string>();

export const PROFILE_TYPE_COLORS: string[] = [
    "#810D49",
    "#00735C",
    "#AB0D61",
    "#009175",
    "#D80D7B",
    "#00CBA7",
    "#FF78AD",
    "#00EBC1",
    "#00489E",
    "#8E06CD",
    "#0079FA",
    "#ED0DFD",
    "#00C2F9",
    "#86081C",
    "#B20725",
    "#DE0D2E",
    "#FF4235",
    "#FF8735",
    "#00F407",
    "#FFB935",
    "#AFFF2A",
];

export const coreTypeColors: { [key: string]: string } = {
    zosmf: "#1d4ed8",
    tso: "#15803d",
    ssh: "#6b21a8",
    base: "#854d0e",
    rse: "#0e7490",
};

export const getProfileTypeIcon = (profileType: string | null, isParent: boolean = false): string => {
    if (isParent || profileType?.toLowerCase() === "base") {
        return "codicon-type-hierarchy-super";
    }
    return "codicon-account";
};

export const coreColors = new Set(Object.values(coreTypeColors));

// Get available colors (non-core colors) as a sorted array for deterministic selection
const getAvailableColors = (): string[] => {
    return PROFILE_TYPE_COLORS.filter((color) => !coreColors.has(color)).sort();
};

// Simple hash function to convert string to number deterministically
const hashString = (str: string): number => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = (hash << 5) - hash + char;
        hash = hash & hash; // Convert to 32-bit integer
    }
    return Math.abs(hash);
};

export const getColorForProfileType = (profileType: string): string => {
    // Check if it's a core type first
    if (coreTypeColors[profileType]) {
        return coreTypeColors[profileType];
    }

    if (!profileTypeColorMap.has(profileType)) {
        // Get available colors (non-core colors)
        const availableColors = getAvailableColors();
        // Use hash of profile type to deterministically select a color
        const hash = hashString(profileType);
        const colorIndex = hash % availableColors.length;
        const color = availableColors[colorIndex];

        profileTypeColorMap.set(profileType, color);
    }
    return profileTypeColorMap.get(profileType)!;
};


/**
 * The inline style for a profile-type badge/pill, matching the current VS Code theme.
 * Shared by the tree and flat profile lists so the badge looks identical in both.
 */
export function getProfileTypeBadgeStyle(profileType: string, _isLightTheme?: boolean): CSSProperties {
    const bgColor = getColorForProfileType(profileType);

    return {
        fontSize: "10px",
        color: "#ffffff",
        backgroundColor: bgColor,
        border: "none",
        padding: "2px 8px",
        borderRadius: "10px",
        fontWeight: "700",
        textTransform: "uppercase",
        whiteSpace: "nowrap",
        flexShrink: 0,
        cursor: "pointer",
        transition: "opacity 0.2s ease",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        lineHeight: "1.2",
        letterSpacing: "0.5px",
    };
}
