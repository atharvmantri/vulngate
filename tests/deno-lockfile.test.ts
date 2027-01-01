import { describe, expect, it } from "vitest";
import { DenoLockfileAdapter } from "../src/lockfiles/deno.js";

describe("DenoLockfileAdapter", () => {
  const adapter = new DenoLockfileAdapter();

  it("reads npm: and jsr: imports from deno.json and skips https, node and relative imports", () => {
    const config = JSON.stringify({
      imports: {
        chalk: "npm:chalk@5.3.0",
        "@std/assert": "jsr:@std/assert@^1.0.6",
        express: "npm:express@^4.18.2/index.js",
        loose: "npm:loose",
        wild: "npm:wild@*",
        oak: "https://deno.land/x/oak@v12.6.1/mod.ts",
        fs: "node:fs",
        local: "./src/mod.ts",
      },
    });
    expect(adapter.parse(config, "deno.json")).toEqual([
      { name: "chalk", version: "5.3.0", sourceFile: "deno.json", ecosystem: "npm" },
      { name: "@std/assert", version: "1.0.6", sourceFile: "deno.json", ecosystem: "other" },
      { name: "express", version: "4.18.2", sourceFile: "deno.json", ecosystem: "npm" },
    ]);
  });

  it("strips // and /* */ comments and trailing commas in deno.jsonc without touching strings", () => {
    const jsonc = [
      "{",
      "  // the import map",
      '  "tasks": { "start": "deno run https://example.com/x.ts" },',
      "  /* block",
      '     comment */ "imports": {',
      '    "zod": "npm:zod@3.23.8", // validation',
      '    "url": "npm:url-pkg@1.0.0", /* inline */',
      "  },",
      "}",
    ].join("\n");
    expect(adapter.parse(jsonc, "deno.jsonc")).toEqual([
      { name: "zod", version: "3.23.8", sourceFile: "deno.jsonc", ecosystem: "npm" },
      { name: "url-pkg", version: "1.0.0", sourceFile: "deno.jsonc", ecosystem: "npm" },
    ]);
  });

  it("reads resolved packages from a version 4 deno.lock", () => {
    const lock = JSON.stringify({
      version: "4",
      specifiers: { "jsr:@std/assert@^1.0.6": "1.0.6", "npm:chalk@5.3.0": "5.3.0" },
      jsr: { "@std/assert@1.0.6": { integrity: "abc" } },
      npm: {
        "chalk@5.3.0": { integrity: "def" },
        "@types/node@22.5.4": { integrity: "ghi" },
        "react-dom@18.3.1_react@18.3.1": { integrity: "jkl" },
      },
    });
    expect(adapter.parse(lock, "deno.lock")).toEqual([
      { name: "@std/assert", version: "1.0.6", sourceFile: "deno.lock", ecosystem: "other" },
      { name: "chalk", version: "5.3.0", sourceFile: "deno.lock", ecosystem: "npm" },
      { name: "@types/node", version: "22.5.4", sourceFile: "deno.lock", ecosystem: "npm" },
      { name: "react-dom", version: "18.3.1", sourceFile: "deno.lock", ecosystem: "npm" },
    ]);
  });

  it("reads resolved packages from a version 3 deno.lock, where the maps are under packages", () => {
    const lock = JSON.stringify({
      version: "3",
      packages: { specifiers: { "npm:chalk@5.3.0": "npm:chalk@5.3.0" } },
    });
    expect(adapter.parse(lock, "deno.lock")).toEqual([]);

    const v3 = JSON.stringify({
      version: "3",
      packages: { specifiers: {}, jsr: { "@std/fs@1.0.3": {} }, npm: { "chalk@5.3.0": {} } },
    });
    expect(adapter.parse(v3, "deno.lock")).toEqual([
      { name: "@std/fs", version: "1.0.3", sourceFile: "deno.lock", ecosystem: "other" },
      { name: "chalk", version: "5.3.0", sourceFile: "deno.lock", ecosystem: "npm" },
    ]);
  });

  it("returns an empty list for empty, malformed or unrelated input", () => {
    expect(adapter.parse("", "deno.lock")).toEqual([]);
    expect(adapter.parse("   ", "deno.json")).toEqual([]);
    expect(adapter.parse("{ not json", "deno.jsonc")).toEqual([]);
    expect(adapter.parse("[1, 2]", "deno.json")).toEqual([]);
    expect(adapter.parse('{"imports": {"a": 5, "b": null}}', "deno.json")).toEqual([]);
    expect(adapter.parse('{"imports": {"a": "npm:a@1.0.0"}}', "other.json")).toEqual([]);
  });
});
