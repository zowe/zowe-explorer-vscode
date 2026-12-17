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

import { useCallback } from "react";
import * as l10n from "@vscode/l10n";
import { VscodeSingleSelect, VscodeOption } from "@vscode-elements/react-elements";
import { useEditorFields } from "../context/EditorStoreContext";
import { useUtilityHelpers } from "../hooks/useUtilityHelpers";

interface RenderDefaultsProps {
  defaults: Record<string, unknown>;
}

export const RenderDefaults = ({ defaults }: RenderDefaultsProps) => {
  const { handleDefaultsChange } = useEditorFields("handleDefaultsChange");

  const { configurations, selectedTab, pendingDefaults, defaultsDeletions, renames } = useEditorFields(
    "configurations",
    "selectedTab",
    "pendingDefaults",
    "defaultsDeletions",
    "renames"
  );

  const { getWizardTypeOptions, getAvailableProfilesByType } = useUtilityHelpers();
  const renderDefaults = useCallback(
    (defaults: { [key: string]: any }) => {
      if (!defaults || typeof defaults !== "object") return null;

      const availableTypes = getWizardTypeOptions();
      const completeDefaults = { ...defaults };
      availableTypes.forEach((type: string) => {
        // Filter out empty strings - empty profile types should not have defaults entries
        if (type.trim() !== "" && !(type in completeDefaults)) {
          completeDefaults[type] = "";
        }
      });

      const combinedDefaults = {
        ...completeDefaults,
        ...Object.fromEntries(
          Object.entries(pendingDefaults[configurations[selectedTab!]!.configPath] ?? {})
            .filter(([key]) => !(key in completeDefaults))
            .map(([key, entry]) => [key, entry.value])
        ),
      };

      return (
        <div>
          {/* Render defaults */}
          {Object.entries(combinedDefaults)
            .sort(([keyA], [keyB]) => keyA.localeCompare(keyB))
            .map(([key, value]) => {
              const currentPath = [key];
              const fullKey = currentPath.join(".");
              if (defaultsDeletions[configurations[selectedTab!]!.configPath]?.includes(fullKey)) return null;
              const isParent = typeof value === "object" && value !== null && !Array.isArray(value);
              const isArray = Array.isArray(value);
              const getEffectiveDefaultValue = (profileType: string): string => {
                const configPath = configurations[selectedTab!]!.configPath;

                const pendingDefault = pendingDefaults[configPath]?.[profileType];
                if (pendingDefault) {
                  return pendingDefault.value;
                }

                const config = configurations[selectedTab!].properties;
                const defaults = config.defaults || {};
                let defaultValue = defaults[profileType];

                if (defaultValue) {
                  const configRenames = renames[configPath] || {};
                  for (const [originalKey, newKey] of Object.entries(configRenames)) {
                    if (defaultValue === originalKey) {
                      defaultValue = newKey;
                      break;
                    }
                  }
                }

                return defaultValue || "";
              };

              const pendingValue = (pendingDefaults[configurations[selectedTab!]!.configPath] ?? {})[fullKey]?.value ?? getEffectiveDefaultValue(key);

              if (isParent) {
                return (
                  <div key={fullKey} className="config-item parent">
                    <h3 className={`header-level-${currentPath.length}`}>{key}</h3>
                    {renderDefaults(value)}
                  </div>
                );
              } else if (isArray) {
                return (
                  <div key={fullKey} className="config-item">
                    <h3 className={`header-level-${currentPath.length}`}>
                      <span className="config-label" style={{ fontWeight: "bold" }}>
                        {key}
                      </span>
                    </h3>
                    <div>
                      {value
                        .sort((a: any, b: any) => String(a).localeCompare(String(b)))
                        .map((item: any, index: number) => (
                          <div className="list-item" key={index}>
                            {item}
                          </div>
                        ))}
                    </div>
                  </div>
                );
              } else {
                const availableProfiles = getAvailableProfilesByType(key);
                const selectedProfileExists = availableProfiles.includes(String(pendingValue));
                const displayValue = String(pendingValue);
                const hasInvalidValue = displayValue && !selectedProfileExists;
                const hasPendingEdit = (pendingDefaults[configurations[selectedTab!]!.configPath] ?? {})[fullKey] !== undefined;

                return (
                  <div key={fullKey} className="config-item">
                    <div className="config-item-container defaults-container">
                      {/* Status icons live in the label cell so the dropdown keeps the same width on every row. */}
                      <span className="config-label">
                        {key}
                        {hasPendingEdit && (
                          <span className="codicon codicon-circle-filled pending-change-indicator" title={l10n.t("Unsaved change")} />
                        )}
                        {hasInvalidValue ? (
                          <span
                            className="codicon codicon-warning invalid-default-icon"
                            role="img"
                            title={l10n.t("Profile '{0}' does not exist", displayValue)}
                          />
                        ) : null}
                      </span>
                      <VscodeSingleSelect
                        id={`default-dropdown-${key}`}
                        className={`config-input ${!displayValue ? "placeholder-style" : ""} ${hasInvalidValue ? "invalid-default" : ""}`}
                        value={displayValue || ""}
                        onChange={(e: any) => handleDefaultsChange(fullKey, e.target!.value as string)}
                        style={{
                          width: "100%",
                          height: "28px",
                          fontSize: "0.9em",
                          minWidth: "150px",
                          border: hasInvalidValue ? "1px solid var(--ce-error-border)" : undefined,
                          color: hasInvalidValue ? "var(--vscode-input-foreground)" : undefined,
                        }}
                        title={hasInvalidValue ? l10n.t("Warning: Profile '{0}' is not a valid option", displayValue) : undefined}
                      >
                        {/* The select rebuilds its selection from the options when an invalid entry is added or removed. */}
                        <VscodeOption value="" selected={!displayValue}>
                          {l10n.t("Select a profile")}
                        </VscodeOption>
                        {hasInvalidValue ? (
                          <VscodeOption value={displayValue} selected>
                            {displayValue}
                          </VscodeOption>
                        ) : null}
                        {availableProfiles.map((profile) => (
                          <VscodeOption key={profile} value={profile} selected={profile === displayValue}>
                            {profile === "root" ? "/" : profile}
                          </VscodeOption>
                        ))}
                      </VscodeSingleSelect>
                    </div>
                  </div>
                );
              }
            })}
        </div>
      );
    },
    [
      getWizardTypeOptions,
      pendingDefaults,
      configurations,
      selectedTab,
      defaultsDeletions,
      handleDefaultsChange,
      l10n,
      renames,
      getAvailableProfilesByType,
    ]
  );

  return renderDefaults(defaults);
};
