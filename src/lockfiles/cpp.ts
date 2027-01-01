import type { LockfileAdapter, LockfileDependency } from "../types.js";

const VERSION_RE = /^\d+(?:\.\d+)*(?:-[0-9A-Za-z.]+)?$/;
// `v1.2.3`, `release-1.2.3` and `1.2.3` are pins. Branch names (`main`) and commit SHAs are not.
const TAG_RE = /^(?:v|release-|version-)?(\d+(?:\.\d+)+(?:-[0-9A-Za-z.]+)?)$/i;

function isConcreteVersion(raw: string): boolean {
  return !raw.includes("${") && VERSION_RE.test(raw);
}

function stripHashComments(source: string): string {
  return source
    .split(/\r?\n/)
    .map((line) => {
      let quote = false;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"') quote = !quote;
        else if (line[i] === "#" && !quote) return line.slice(0, i);
      }
      return line;
    })
    .join("\n");
}

/**
 * Dependency adapter for common C/C++ manifests: `vcpkg.json`, `conanfile.txt` and `CMakeLists.txt`.
 * Only pinned versions are returned; `${...}` expressions, branch names and commit SHAs are skipped.
 */
export class CppLockfileAdapter implements LockfileAdapter {
  readonly name = "cpp";
  readonly filenames = ["vcpkg.json", "conanfile.txt", "CMakeLists.txt"] as const;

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

    if (base === "vcpkg.json") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        return out;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
      const manifest = parsed as { dependencies?: unknown; overrides?: unknown };
      const read = (list: unknown, keys: string[]): void => {
        if (!Array.isArray(list)) return;
        for (const item of list) {
          if (!item || typeof item !== "object") continue;
          const entry = item as Record<string, unknown>;
          if (typeof entry.name !== "string") continue;
          for (const key of keys) {
            const version = entry[key];
            if (typeof version === "string" && isConcreteVersion(version.trim())) {
              add(entry.name.trim(), version.trim());
              break;
            }
          }
        }
      };
      read(manifest.dependencies, ["version>="]);
      read(manifest.overrides, ["version", "version-string", "version-semver"]);
      return out;
    }

    if (base === "conanfile.txt") {
      let inRequires = false;
      for (const rawLine of stripHashComments(content).split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const section = /^\[([^\]]+)\]$/.exec(line);
        if (section) {
          inRequires = section[1]!.trim().toLowerCase() === "requires";
          continue;
        }
        if (!inRequires) continue;
        // `openssl/3.2.1`, `zlib/1.3.1@user/channel`, `pkg/[>=1.0]` (a range, skipped)
        const m = /^([A-Za-z0-9_.+-]+)\/([^@\s]+)/.exec(line);
        if (m && isConcreteVersion(m[2]!)) add(m[1]!, m[2]!);
      }
      return out;
    }

    if (base === "cmakelists.txt") {
      const cmake = stripHashComments(content);
      for (const m of cmake.matchAll(/FetchContent_Declare\s*\(\s*([A-Za-z0-9_.+-]+)([^)]*)\)/gi)) {
        const name = m[1]!;
        const tag = /\bGIT_TAG\s+("?)([^\s")]+)\1/i.exec(m[2]!);
        if (!tag || tag[2]!.includes("${")) continue;
        const pinned = TAG_RE.exec(tag[2]!);
        if (pinned) add(name, pinned[1]!);
      }
      for (const m of cmake.matchAll(/\bfind_package\s*\(\s*([A-Za-z0-9_.+-]+)\s+(\d+(?:\.\d+)*)(?=[\s)])/gi)) {
        add(m[1]!, m[2]!);
      }
    }
    return out;
  }
}
