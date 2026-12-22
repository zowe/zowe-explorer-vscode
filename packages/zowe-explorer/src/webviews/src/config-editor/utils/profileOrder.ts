/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Copyright Contributors to the Zowe Project.
 */

/** Only the ordered names of one sibling group travel with the draft. */
export interface ProfileOrder {
    configPath: string;
    parentKey: string;
    names: string[];
}

export const profileParent = (key: string): string => key.substring(0, key.lastIndexOf("."));
export const profileLeaf = (key: string): string => key.slice(key.lastIndexOf(".") + 1);

// JavaScript enumerates array-index keys first in numeric order.
const isIndex = (name: string): boolean => String(Number(name) >>> 0) === name && Number(name) < 0xffffffff;

export function canReorder(source: string, target: string): boolean {
    return source !== target && profileParent(source) === profileParent(target) && !isIndex(profileLeaf(source)) && !isIndex(profileLeaf(target));
}

/** Ignore removed profiles and append new siblings. Integer keys retain their SDK-defined slots. */
export function orderedProfileNames(current: string[], preferred: string[]): string[] {
    const remaining = new Set(current.filter((name) => !isIndex(name)));
    return [...current.filter(isIndex), ...preferred.filter((name) => remaining.delete(name)), ...remaining];
}
