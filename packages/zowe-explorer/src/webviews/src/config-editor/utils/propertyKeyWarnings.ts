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

interface AddPropertyKeyWarningParams {
    key: string;
    /** The key the modal was opened with. When editing a property, this is that property's own key. */
    initialKey: string;
    /** True when the modal was opened to edit an existing property rather than add a new one. */
    isEditing: boolean;
    existingPropertyKeys: string[];
    inheritedPropertyKeys: string[];
    allPropertyKeys: string[];
}

/** Warning shown under the key box of the Add Property modal, or undefined when the key is fine. */
export function getAddPropertyKeyWarning(params: AddPropertyKeyWarningParams): string | undefined {
    const { initialKey, isEditing, existingPropertyKeys, inheritedPropertyKeys, allPropertyKeys } = params;
    const key = params.key.trim();
    if (!key) return undefined;

    // Editing a property is expected to hit that property's own key; any other key is a new add or overwrite.
    const isEditingOriginalKey = isEditing && key === initialKey.trim();

    if (existingPropertyKeys.includes(key)) {
        return isEditingOriginalKey ? undefined : l10n.t("Property already exists in this profile");
    }
    if (inheritedPropertyKeys.includes(key)) {
        return isEditingOriginalKey ? undefined : l10n.t("Property is inherited from a parent profile");
    }
    if (allPropertyKeys.length > 0 && !allPropertyKeys.includes(key)) {
        return l10n.t("Property is not defined in the schema for this profile");
    }
    return undefined;
}

interface WizardPropertyKeyWarningParams {
    key: string;
    /** Keys already added to the wizard's property list. */
    wizardPropertyKeys: string[];
    /** Every key the schema defines for the selected type, not just the ones still left in the dropdown. */
    schemaPropertyKeys: string[];
}

/** Warning shown under the key box of the Profile Wizard, or undefined when the key is fine. */
export function getWizardPropertyKeyWarning(params: WizardPropertyKeyWarningParams): string | undefined {
    const { wizardPropertyKeys, schemaPropertyKeys } = params;
    const key = params.key.trim();
    if (!key) return undefined;

    if (wizardPropertyKeys.includes(key)) {
        return l10n.t("Property already exists in this profile");
    }
    if (schemaPropertyKeys.length > 0 && !schemaPropertyKeys.includes(key)) {
        return l10n.t("Property is not defined in the schema for this profile");
    }
    return undefined;
}
