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

import type { TestFramework } from "jest-mock-vscode";
import { it, vi } from "vitest";
import { createTextDocument } from "../../../__mocks__/mockCreators/shared";
import { ConfigEditorCodeLensProvider } from "../../../../src/utils/ConfigEditorCodeLensProvider";

vi.mock("vscode", async (importOriginal) => {
    const original = await importOriginal<typeof import("vscode")>();
    const { createVSCodeMock } = await import("jest-mock-vscode");
    const { CodeLens, Range } = createVSCodeMock(vi as unknown as TestFramework);
    return { ...original, CodeLens, Range };
});

describe("ConfigEditorCodeLensProvider", () => {
    const provider = new ConfigEditorCodeLensProvider();

    it("links the file and nested profiles to their original lines in a commented configuration", () => {
        const document = createTextDocument("file:///workspace/zowe.config.json");
        vi.mocked(document.getText).mockReturnValue(String.raw`{
  // "profiles": { "ignored": {} }
  "profiles": {
    "parent": {
      "properties": { "description": "A \"quoted\" value with braces {}" },
      /* Keep the line numbers
         of nested profiles. */
      "profiles": {
        "child": { "type": "zosmf" }
      }
    }
  }
}`);

        const lenses = provider.provideCodeLenses(document);

        expect(lenses.map((lens) => lens.range.start.line)).toEqual([0, 3, 8]);
        expect(lenses[0].command).toMatchObject({ command: "zowe.configEditor", arguments: [document.uri] });
        expect(lenses[1].command).toMatchObject({ command: "zowe.configEditorWithProfile", arguments: ["parent", document.uri.fsPath, undefined] });
        expect(lenses[2].command).toMatchObject({
            command: "zowe.configEditorWithProfile",
            arguments: ["parent.child", document.uri.fsPath, "zosmf"],
        });
    });

    it.each([
        ['{"profiles": {"draft": {"type":', 0],
        ['{"profiles": {"draft": {"type": "unfinished\\', 0],
        ['{"description": "two\nlines", "profiles": {"draft": {}}}', 1],
        ['{"profiles": {"draft": {}}}}', 0],
    ] as const)("keeps the profile link while editing invalid JSON %s", (text, line) => {
        const document = createTextDocument("file:///workspace/zowe.config.json");
        vi.mocked(document.getText).mockReturnValue(text);

        const lenses = provider.provideCodeLenses(document);

        expect(lenses).toHaveLength(2);
        expect(lenses[1].range.start.line).toBe(line);
        expect(lenses[1].command?.arguments).toEqual(["draft", document.uri.fsPath, undefined]);
    });
});
