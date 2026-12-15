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

import { getAddPropertyKeyWarning, getWizardPropertyKeyWarning } from "../../../../src/webviews/src/config-editor/utils/propertyKeyWarnings";

const EXISTS = "Property already exists in this profile";
const INHERITED = "Property is inherited from a parent profile";
const NOT_IN_SCHEMA = "Property is not defined in the schema for this profile";

describe("propertyKeyWarnings", () => {
    describe("getAddPropertyKeyWarning", () => {
        const base = {
            key: "",
            initialKey: "",
            isEditing: false,
            existingPropertyKeys: ["host", "authOrder"],
            inheritedPropertyKeys: ["rejectUnauthorized"],
            allPropertyKeys: ["host", "port", "authOrder", "rejectUnauthorized"],
        };

        it("returns undefined for an empty or whitespace key", () => {
            expect(getAddPropertyKeyWarning({ ...base, key: "" })).toBeUndefined();
            expect(getAddPropertyKeyWarning({ ...base, key: "   " })).toBeUndefined();
        });

        it("returns undefined for a new key that is in the schema", () => {
            expect(getAddPropertyKeyWarning({ ...base, key: "port" })).toBeUndefined();
        });

        it("warns when a new add uses a key the profile already has", () => {
            expect(getAddPropertyKeyWarning({ ...base, key: "host" })).toBe(EXISTS);
        });

        it("warns when a new add uses an inherited key", () => {
            expect(getAddPropertyKeyWarning({ ...base, key: "rejectUnauthorized" })).toBe(INHERITED);
        });

        it("warns when the key is not in the schema", () => {
            expect(getAddPropertyKeyWarning({ ...base, key: "madeUp" })).toBe(NOT_IN_SCHEMA);
        });

        it("skips the schema check when the schema has no keys", () => {
            expect(getAddPropertyKeyWarning({ ...base, key: "madeUp", allPropertyKeys: [] })).toBeUndefined();
        });

        it("trims the key before checking", () => {
            expect(getAddPropertyKeyWarning({ ...base, key: "  host  " })).toBe(EXISTS);
        });

        describe("when editing an existing property", () => {
            const editing = { ...base, isEditing: true, initialKey: "authOrder" };

            it("does not warn while the key is still the original key", () => {
                expect(getAddPropertyKeyWarning({ ...editing, key: "authOrder" })).toBeUndefined();
            });

            it("warns when the key is changed to another existing key", () => {
                expect(getAddPropertyKeyWarning({ ...editing, key: "host" })).toBe(EXISTS);
            });

            it("warns when the key is changed to an inherited key", () => {
                expect(getAddPropertyKeyWarning({ ...editing, key: "rejectUnauthorized" })).toBe(INHERITED);
            });

            it("does not suppress the warning for an original inherited key when not editing", () => {
                expect(getAddPropertyKeyWarning({ ...base, initialKey: "rejectUnauthorized", key: "rejectUnauthorized" })).toBe(INHERITED);
            });

            it("still reports a schema warning for a changed key that is not in the schema", () => {
                expect(getAddPropertyKeyWarning({ ...editing, key: "madeUp" })).toBe(NOT_IN_SCHEMA);
            });
        });
    });

    describe("getWizardPropertyKeyWarning", () => {
        const base = { key: "", wizardPropertyKeys: ["host"], schemaPropertyKeys: ["host", "port"] };

        it("returns undefined for an empty or whitespace key", () => {
            expect(getWizardPropertyKeyWarning({ ...base, key: "" })).toBeUndefined();
            expect(getWizardPropertyKeyWarning({ ...base, key: "  " })).toBeUndefined();
        });

        it("returns undefined for an unused schema key", () => {
            expect(getWizardPropertyKeyWarning({ ...base, key: "port" })).toBeUndefined();
        });

        it("warns when the key is already in the wizard", () => {
            expect(getWizardPropertyKeyWarning({ ...base, key: "host" })).toBe(EXISTS);
        });

        it("warns when the key is not in the schema", () => {
            expect(getWizardPropertyKeyWarning({ ...base, key: "madeUp" })).toBe(NOT_IN_SCHEMA);
        });

        it("still warns about an unknown key after every schema key has been added", () => {
            const allUsed = { ...base, wizardPropertyKeys: ["host", "port"] };
            expect(getWizardPropertyKeyWarning({ ...allUsed, key: "madeUp" })).toBe(NOT_IN_SCHEMA);
        });

        it("skips the schema check when the schema has no keys", () => {
            expect(getWizardPropertyKeyWarning({ ...base, key: "madeUp", schemaPropertyKeys: [] })).toBeUndefined();
        });

        it("reports a duplicate before a schema problem", () => {
            expect(getWizardPropertyKeyWarning({ ...base, key: "custom", wizardPropertyKeys: ["custom"] })).toBe(EXISTS);
        });
    });
});
