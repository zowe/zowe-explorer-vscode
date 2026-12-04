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

import * as l10n from "@vscode/l10n";
import { getProfileTypeBadgeStyle } from "../utils/profileColors";

interface ProfileTypeBadgeProps {
  profileType: string;
  isLightTheme: boolean;
  disabled?: boolean;
  /** Whether this type is the currently active filter (changes the tooltip). */
  filterActive: boolean;
  onToggleFilter: () => void;
}

/**
 * A colored profile-type pill shared by the tree and flat lists. The pressed state identifies
 * the active type filter; preview rows can disable the control.
 */
export function ProfileTypeBadge({ profileType, isLightTheme, disabled, filterActive, onToggleFilter }: ProfileTypeBadgeProps) {
  return (
    <button
      type="button"
      className="profile-type-badge"
      style={getProfileTypeBadgeStyle(profileType, isLightTheme)}
      aria-pressed={filterActive}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggleFilter();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // Let the button activate natively without selecting or dragging its parent row.
        if (e.key === "Enter" || e.key === " ") e.stopPropagation();
      }}
      title={filterActive ? l10n.t("Clear {0} filter", profileType) : l10n.t("Filter by {0} type", profileType)}
    >
      {profileType}
    </button>
  );
}
