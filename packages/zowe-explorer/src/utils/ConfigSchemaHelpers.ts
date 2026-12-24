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

import * as fs from "fs";
import { ZoweLogger } from "../tools/ZoweLogger";
import type { JsonSchemaFragment, SchemaProfilePropertyMeta, SchemaValidation } from "./ConfigTypes";

export type { SchemaValidation as schemaValidation };

export class ConfigSchemaHelpers {
    /**
     * Generates schema validation information from a JSON schema
     * @param schema - The JSON schema object
     * @returns Schema validation object with property schemas and valid defaults
     */
    public static generateSchemaValidation(schema: any): SchemaValidation {
        const propertySchema: SchemaValidation["propertySchema"] = {};
        const typeDescriptions: Record<string, string> = {};
        const typeTitles: Record<string, string> = {};
        const allOf = schema?.properties?.profiles?.patternProperties?.["^\\S*$"]?.allOf || [];

        for (const rule of allOf) {
            const profileType = rule?.if?.properties?.type?.const;
            const propertiesObj = rule?.then?.properties?.properties;
            const properties = propertiesObj?.properties;
            const typeDesc = propertiesObj?.description;
            const typeTitle = propertiesObj?.title;
            const secureProperties = rule?.then?.properties?.secure?.items?.enum || [];

            if (profileType) {
                if (typeDesc) {
                    typeDescriptions[profileType] = typeDesc;
                }
                if (typeTitle) {
                    typeTitles[profileType] = typeTitle;
                }
                if (properties) {
                    propertySchema[profileType] = Object.keys(properties).reduce(
                        (acc, key) => {
                            const typeValue = properties[key].type;
                            const resolvedType = !typeValue ? undefined : Array.isArray(typeValue) ? typeValue[0] : typeValue;

                            acc[key] = {
                                type: resolvedType,
                                description: properties[key].description,
                                default: properties[key].default,
                                secure: secureProperties.includes(key),
                            };
                            return acc;
                        },
                        {} as Record<string, SchemaProfilePropertyMeta>
                    );
                }
            }
        }

        const result: SchemaValidation = {
            validDefaults: Object.keys(schema?.properties?.defaults?.properties || {}) ?? [],
            propertySchema,
        };
        if (Object.keys(typeDescriptions).length > 0) {
            result.typeDescriptions = typeDescriptions;
        }
        if (Object.keys(typeTitles).length > 0) {
            result.typeTitles = typeTitles;
        }
        return result;
    }

    /**
     * Helper function that takes a schema path and returns a map of all properties
     * that are inside profile properties, where the key is the property name and the value is the type.
     * Only checks properties inside profile properties, not top-level properties.
     *
     * @param schemaPath - Path to the JSON schema file
     * @returns Map of profile properties with their types and paths
     */
    public static getProfileProperties(schemaPath: string): Map<string, { type: string | string[]; path: string; description?: string }> {
        const result = new Map<string, { type: string | string[]; path: string; description?: string }>();

        try {
            // Read and parse the schema file
            const schemaContent = fs.readFileSync(schemaPath, "utf8");
            const schema = JSON.parse(schemaContent);

            if (schema.properties && schema.properties.profiles) {
                this.processSchemaRecursive(schema.properties.profiles, "", result, {
                    profileContext: true,
                    processItems: false,
                });
            }

            return result;
        } catch {
            ZoweLogger.error("Could not read or parse the configuration schema.");
            return new Map();
        }
    }

    private static processSchemaRecursive(
        schema: JsonSchemaFragment,
        currentPath: string,
        result: Map<string, { type: string | string[]; path: string; description?: string }>,
        options: { profileContext: boolean; processItems: boolean }
    ): void {
        if (schema.properties) {
            for (const [propName, propSchema] of Object.entries(schema.properties)) {
                const propPath = currentPath ? `${currentPath}.${propName}` : propName;
                this.processProperty(propName, propSchema as JsonSchemaFragment, propPath, result, options);
            }
        }

        if (schema.patternProperties) {
            for (const [pattern, propSchema] of Object.entries(schema.patternProperties)) {
                const propPath = currentPath ? `${currentPath}[${pattern}]` : `[${pattern}]`;
                this.processProperty(pattern, propSchema as JsonSchemaFragment, propPath, result, options);
            }
        }

        if (schema.allOf) {
            for (const condition of schema.allOf as JsonSchemaFragment[]) {
                if (condition.then) {
                    this.processSchemaRecursive(condition.then as JsonSchemaFragment, currentPath, result, options);
                }
            }
        }

        if (options.processItems && schema.items) {
            this.processSchemaRecursive(schema.items as JsonSchemaFragment, `${currentPath}[]`, result, options);
        }
    }

    private static processProperty(
        propName: string,
        propSchema: JsonSchemaFragment,
        propPath: string,
        result: Map<string, { type: string | string[]; path: string; description?: string }>,
        options: { profileContext: boolean; processItems: boolean }
    ): void {
        if (propSchema.type !== undefined) {
            const type = propSchema.type as string | string[];
            const { include, resolvedType } = this.shouldIncludeType(type, options.profileContext);

            if (include) {
                result.set(propName, {
                    type: resolvedType,
                    path: propPath,
                    description: propSchema.description as string | undefined,
                });
            }
        }

        if (propSchema.properties || propSchema.patternProperties || propSchema.allOf || propSchema.items) {
            this.processSchemaRecursive(propSchema, propPath, result, options);
        }
    }

    private static shouldIncludeType(type: string | string[], profileContext: boolean): { include: boolean; resolvedType: string | string[] } {
        if (typeof type === "string") {
            const include = profileContext ? type !== "string" && type !== "object" : type !== "string";
            return { include, resolvedType: type };
        }
        const nonStringTypes = type.filter((t: string) => t !== "string");
        const include = profileContext ? !type.includes("string") : nonStringTypes.length > 0;
        const resolvedType = profileContext ? type : nonStringTypes;
        return { include, resolvedType };
    }

    public static processSchemaProperties(
        schema: JsonSchemaFragment,
        currentPath: string,
        result: Map<string, { type: string | string[]; path: string; description?: string }>
    ): void {
        this.processSchemaRecursive(schema, currentPath, result, { profileContext: false, processItems: true });
    }
}
