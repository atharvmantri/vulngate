import type { LockfileAdapter, LockfileDependency } from "../types.js";

// `"phoenix": {:hex, :phoenix, "1.7.14", ...}` in mix.lock. The hex package name is the second atom.
const LOCK_HEX_RE = /"[^"\n]+"\s*:\s*\{\s*:hex\s*,\s*:([A-Za-z_][A-Za-z0-9_]*)\s*,\s*"([^"\n]+)"/g;

// `{:jason, "~> 1.4"}` or `{:plug, ">= 1.0.0 and < 2.0.0", only: :dev}`. Path, git and github
// dependencies have no version string right after the name, so they do not match.
const DEP_RE = /\{\s*:([A-Za-z_][A-Za-z0-9_]*)\s*,\s*"([^"\n]*)"/g;

// Remove `# ...` comments that are not inside a double-quoted string.
function stripComments(source: string): string {
  return source
    .split(/\r?\n/)
    .map((line) => {
      let inString = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (ch === "\\" && inString) {
          i++;
        } else if (ch === '"') {
          inString = !inString;
        } else if (ch === "#" && !inString) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join("\n");
}

// First concrete version of a Hex requirement: `~> 1.4`, `>= 1.0.0 and < 2.0.0`, `1.2.3`.
function cleanRequirementVersion(raw: string): string | null {
  const m = /\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?/.exec(raw);
  return m ? m[0] : null;
}

// The text of the `deps` list: the body of `defp deps do ... end`, or an inline `deps: [ ... ]`.
function extractDepsBlock(source: string): string | null {
  const fn = /\bdefp?\s+deps\s*(?:\(\s*\))?\s+do\b/.exec(source);
  if (fn) {
    const rest = source.slice(fn.index + fn[0].length);
    const end = /^\s{0,2}end\b/m.exec(rest);
    return end ? rest.slice(0, end.index) : rest;
  }
  const inline = /\bdeps:\s*\[/.exec(source);
  if (!inline) return null;
  let depth = 1;
  let i = inline.index + inline[0].length;
  const start = i;
  for (; i < source.length && depth > 0; i++) {
    if (source[i] === "[") depth++;
    else if (source[i] === "]") depth--;
  }
  return source.slice(start, i);
}

/**
 * Dependency adapter for Elixir Mix (`mix.exs` and `mix.lock`).
 */
export class ElixirLockfileAdapter implements LockfileAdapter {
  readonly name = "elixir";
  readonly filenames = ["mix.exs", "mix.lock"] as const;

  parse(content: string, relativePath: string): LockfileDependency[] {
    if (!content.trim()) return [];
    const base = relativePath.split("/").pop()?.toLowerCase() ?? "";
    const out: LockfileDependency[] = [];
    const seen = new Set<string>();
    const add = (name: string, version: string): void => {
      const key = `${name}@${version}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ name, version, sourceFile: relativePath, ecosystem: "other" });
    };

    if (base === "mix.lock") {
      for (const m of stripComments(content).matchAll(LOCK_HEX_RE)) {
        add(m[1]!, m[2]!);
      }
      return out;
    }

    if (base === "mix.exs") {
      const block = extractDepsBlock(stripComments(content));
      if (!block) return out;
      for (const m of block.matchAll(DEP_RE)) {
        const version = cleanRequirementVersion(m[2]!);
        if (version) add(m[1]!, version);
      }
    }
    return out;
  }
}
