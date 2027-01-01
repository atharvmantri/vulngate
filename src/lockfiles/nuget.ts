import type { LockfileAdapter, LockfileDependency } from "../types.js";

// `<PackageVersion Include="Newtonsoft.Json" Version="13.0.3" />`, attributes in either order.
const PACKAGE_VERSION_RE = /<PackageVersion\b([^>]*?)\/?>/gi;

function attr(attributes: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attributes);
  return m ? (m[1] ?? m[2] ?? "").trim() : null;
}

// NuGet version ranges: `13.0.3`, `[13.0.3]`, `[13.0.0, 14.0.0)`. Property references such as `$(Ver)` and
// floating versions such as `13.*` have no concrete version and are skipped.
function cleanVersion(raw: string): string | null {
  if (raw.includes("$(") || raw.includes("*")) return null;
  const m = /\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?/.exec(raw);
  return m ? m[0] : null;
}

/**
 * Dependency adapter for .NET NuGet (`packages.lock.json` and `Directory.Packages.props`).
 */
export class NugetLockfileAdapter implements LockfileAdapter {
  readonly name = "nuget";
  readonly filenames = ["packages.lock.json", "Directory.Packages.props"] as const;

  parse(content: string, relativePath: string): LockfileDependency[] {
    if (!content.trim()) return [];
    const base = relativePath.split("/").pop()?.toLowerCase() ?? "";
    const out: LockfileDependency[] = [];
    const seen = new Set<string>();
    const add = (name: string, version: string): void => {
      const key = `${name.toLowerCase()}@${version}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ name, version, sourceFile: relativePath, ecosystem: "other" });
    };

    if (base === "packages.lock.json") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        return out;
      }
      const frameworks = (parsed as { dependencies?: unknown } | null)?.dependencies;
      if (!frameworks || typeof frameworks !== "object" || Array.isArray(frameworks)) return out;
      for (const packages of Object.values(frameworks as Record<string, unknown>)) {
        if (!packages || typeof packages !== "object" || Array.isArray(packages)) continue;
        for (const [name, entry] of Object.entries(packages as Record<string, unknown>)) {
          if (!entry || typeof entry !== "object") continue;
          // Project references have no `resolved` version
          const resolved = (entry as { resolved?: unknown }).resolved;
          if (typeof resolved !== "string" || !name.trim()) continue;
          const version = cleanVersion(resolved);
          if (version) add(name.trim(), version);
        }
      }
      return out;
    }

    if (base === "directory.packages.props") {
      const xml = content.replace(/<!--[\s\S]*?-->/g, "");
      for (const m of xml.matchAll(PACKAGE_VERSION_RE)) {
        const name = attr(m[1]!, "Include");
        const rawVersion = attr(m[1]!, "Version");
        if (!name || !rawVersion) continue;
        const version = cleanVersion(rawVersion);
        if (version) add(name, version);
      }
    }
    return out;
  }
}
