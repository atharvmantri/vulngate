import type { LanguageAdapter, SymbolInfo } from "../types.js";

// Top-level HCL block headers. Labels are quoted; the opening brace may be on the same line.
const RESOURCE_RE = /^\s*(resource|data)\s+"([^"]+)"\s+"([^"]+)"\s*\{/;
const NAMED_RE = /^\s*(module|variable|output)\s+"([^"]+)"\s*\{/;
const LOCALS_RE = /^\s*locals\s*\{/;
const LOCAL_KEY_RE = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*=/;

// Blank out `#` and `//` line comments, slash-star block comments and heredoc bodies, and mask braces inside
// quoted strings, while keeping every line in place so line numbers stay correct.
function cleanHcl(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const out: string[] = [];
  let inBlockComment = false;
  let heredocEnd: string | null = null;

  for (const line of lines) {
    if (heredocEnd !== null) {
      if (line.trim() === heredocEnd) heredocEnd = null;
      out.push("");
      continue;
    }

    let cleaned = "";
    let inString = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      const next = line[i + 1];
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (inString) {
        if (ch === "\\") {
          cleaned += "  ";
          i++;
        } else if (ch === '"') {
          inString = false;
          cleaned += ch;
        } else {
          cleaned += ch === "{" || ch === "}" ? " " : ch;
        }
        continue;
      }
      if (ch === "#" || (ch === "/" && next === "/")) break;
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === '"') inString = true;
      cleaned += ch;
    }

    const heredoc = /<<-?\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(cleaned);
    if (heredoc) heredocEnd = heredoc[1]!;
    out.push(heredoc ? cleaned.slice(0, heredoc.index) : cleaned);
  }
  return out;
}

function braceDelta(line: string): number {
  let delta = 0;
  let inString = false;
  for (const ch of line) {
    if (ch === '"') inString = !inString;
    else if (!inString && ch === "{") delta++;
    else if (!inString && ch === "}") delta--;
  }
  return delta;
}

/**
 * Symbol adapter for Terraform / HCL (`.tf`): top-level `resource`, `data`, `module`, `variable` and `output`
 * blocks, and the keys of `locals`. Qualified names follow Terraform addresses (`aws_s3_bucket.logs`,
 * `data.aws_ami.ubuntu`, `module.vpc`, `var.region`, `output.id`, `local.name`).
 */
export class TerraformAdapter implements LanguageAdapter {
  readonly name = "terraform";
  readonly extensions = [".tf"] as const;

  extractSymbols(content: string, relativePath: string): SymbolInfo[] {
    const lines = cleanHcl(content);
    const symbols: SymbolInfo[] = [];
    let depth = 0;
    // Blocks and locals keys that are still open: their end line is where the depth drops back
    let open: { symbol: SymbolInfo; closesAt: number }[] = [];
    let inLocals = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const lineNo = i + 1;
      const make = (name: string, qualifiedName: string, kind: SymbolInfo["kind"]): SymbolInfo => ({
        name,
        qualifiedName,
        kind,
        filePath: relativePath,
        startLine: lineNo,
        endLine: lineNo,
      });

      if (depth === 0) {
        const resource = RESOURCE_RE.exec(line);
        const named = resource ? null : NAMED_RE.exec(line);
        if (resource) {
          const [, kindWord, type, name] = resource;
          const symbol = make(name!, kindWord === "data" ? `data.${type}.${name}` : `${type}.${name}`, "class");
          symbols.push(symbol);
          open.push({ symbol, closesAt: 0 });
        } else if (named) {
          const [, kindWord, name] = named;
          const prefix = kindWord === "variable" ? "var" : kindWord;
          const symbol = make(name!, `${prefix}.${name}`, kindWord === "module" ? "class" : "const");
          symbols.push(symbol);
          open.push({ symbol, closesAt: 0 });
        } else if (LOCALS_RE.test(line)) {
          inLocals = true;
        }
      } else if (depth === 1 && inLocals) {
        const key = LOCAL_KEY_RE.exec(line);
        if (key) {
          const symbol = make(key[1]!, `local.${key[1]}`, "const");
          symbols.push(symbol);
          open.push({ symbol, closesAt: 1 });
        }
      }

      depth = Math.max(0, depth + braceDelta(line));
      open = open.filter((entry) => {
        if (depth <= entry.closesAt) {
          entry.symbol.endLine = lineNo;
          return false;
        }
        return true;
      });
      if (depth === 0) inLocals = false;
    }

    // Blocks that never close (truncated file) end on the last line
    for (const entry of open) entry.symbol.endLine = lines.length;
    return symbols;
  }
}
