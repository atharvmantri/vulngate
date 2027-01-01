import type { LockfileAdapter, LockfileDependency } from "../types.js";

// Remove `//` and `/* */` comments (and trailing commas) that are outside double-quoted strings.
function stripJsonc(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== '"') {
        j += source[j] === "\\" ? 2 : 1;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

function parseJsonObject(content: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(stripJsonc(content)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

// Split `name@version` or `@scope/name@version`. The version ends at a `/` (subpath) or at `_`
// (the peer-dependency suffix that deno.lock appends to npm versions).
function splitNameVersion(spec: string, stripPeerSuffix: boolean): { name: string; version: string } | null {
  const at = spec.indexOf("@", 1);
  if (at === -1) return null;
  const name = spec.slice(0, at);
  let version = spec.slice(at + 1).split("/")[0] ?? "";
  if (stripPeerSuffix) version = version.split("_")[0] ?? "";
  return name && version ? { name, version } : null;
}

// `^1.2.0` -> `1.2.0`, `~2.1` -> `2.1`, `>=1.0.0` -> `1.0.0`. Tags and wildcards (`latest`, `*`) are skipped.
function cleanConstraintVersion(raw: string): string | null {
  const first = raw.trim().split(/[\s|]+/)[0] ?? "";
  if (/(^|\.)[xX*](\.|$)/.test(first.replace(/^[~^>=<v]+/, ""))) return null;
  const cleaned = first.replace(/^[~^>=<v]+/, "");
  return /^\d/.test(cleaned) ? cleaned : null;
}

/**
 * Dependency adapter for Deno (`deno.json`, `deno.jsonc` and `deno.lock`). `npm:` and `jsr:` specifiers are
 * read; `https:`, `node:` and relative imports are skipped.
 */
export class DenoLockfileAdapter implements LockfileAdapter {
  readonly name = "deno";
  readonly filenames = ["deno.json", "deno.jsonc", "deno.lock"] as const;

  parse(content: string, relativePath: string): LockfileDependency[] {
    if (!content.trim()) return [];
    const parsed = parseJsonObject(content);
    if (!parsed) return [];
    const base = relativePath.split("/").pop()?.toLowerCase() ?? "";
    const out: LockfileDependency[] = [];
    const seen = new Set<string>();
    const add = (name: string, version: string, ecosystem: "npm" | "other"): void => {
      const key = `${ecosystem}:${name}@${version}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ name, version, sourceFile: relativePath, ecosystem });
    };

    if (base === "deno.lock") {
      // Lock file versions 3 and below keep the maps under `packages`; version 4 has them at the top level.
      const root = asRecord(parsed.packages) ?? parsed;
      for (const [section, ecosystem] of [["jsr", "other"], ["npm", "npm"]] as const) {
        const entries = asRecord(root[section]);
        if (!entries) continue;
        for (const key of Object.keys(entries)) {
          const dep = splitNameVersion(key, section === "npm");
          if (dep) add(dep.name, dep.version, ecosystem);
        }
      }
      return out;
    }

    if (base === "deno.json" || base === "deno.jsonc") {
      const imports = asRecord(parsed.imports);
      if (!imports) return out;
      for (const value of Object.values(imports)) {
        if (typeof value !== "string") continue;
        const m = /^(npm|jsr):(.+)$/.exec(value.trim());
        if (!m) continue;
        const dep = splitNameVersion(m[2]!, false);
        if (!dep) continue;
        const version = cleanConstraintVersion(dep.version);
        if (version) add(dep.name, version, m[1] === "npm" ? "npm" : "other");
      }
    }
    return out;
  }
}
