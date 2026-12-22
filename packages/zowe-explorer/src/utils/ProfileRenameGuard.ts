/**
 * This program and the accompanying materials are made available under the terms of the
 * Eclipse Public License v2.0 which accompanies this distribution, and is available at
 * https://www.eclipse.org/legal/epl-v20.html
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Copyright Contributors to the Zowe Project.
 */

import type { ProfileRenameEntry } from "./ConfigTypes";

/** Watchers can refresh the trees between committing a rename and rebuilding its nodes. */
export class ProfileRenameGuard {
    private static readonly pending = new Set<ProfileRenameGuard>();
    private committed = false;

    private constructor(private readonly renames: ProfileRenameEntry[]) {}

    public static async run(renames: ProfileRenameEntry[], commit: () => Promise<void>, rebuild: () => Promise<void>): Promise<void> {
        if (!renames.length) {
            return commit();
        }
        const guard = new ProfileRenameGuard(renames);
        this.pending.add(guard);
        try {
            await commit();
            guard.committed = true;
            await rebuild();
        } finally {
            this.pending.delete(guard);
        }
    }

    private matches(name: string): boolean {
        return this.renames.some(
            ({ originalKey, newKey }) =>
                name === originalKey || name.startsWith(originalKey + ".") || name === newKey || name.startsWith(newKey + ".")
        );
    }

    public static includes(name: string): boolean {
        for (const guard of this.pending) {
            if (guard.matches(name)) return true;
        }
        return false;
    }

    /** Background tree updates can serialize the old name or an incomplete set of children. */
    public static mergeFavorites(stored: string[], visible: string[]): string[] {
        if (!this.pending.size) return visible;
        const protectedEntry = (line: string): boolean => {
            const name = line.slice(1, line.indexOf("]"));
            for (const guard of this.pending) {
                if (guard.committed && guard.matches(name)) return true;
            }
            return false;
        };
        return [...visible.filter((line) => !protectedEntry(line)), ...stored.filter(protectedEntry)];
    }
}
