import { describe, expect, it } from "vitest";
import { SolidityAdapter } from "../src/languages/solidity.js";
import { createDefaultLanguageRegistry } from "../src/languages/registry.js";
import { extractClaimsFromMarkdown } from "../src/extractor/markdown-extractor.js";

describe("SolidityAdapter", () => {
  const adapter = new SolidityAdapter();
  const summary = (content: string) =>
    adapter.extractSymbols(content, "contracts/Vault.sol").map((s) => [s.qualifiedName, s.kind, s.startLine, s.endLine]);

  it("extracts contracts, structs, enums, events, modifiers and functions with brace-depth qualified names", () => {
    const sol = [
      "// SPDX-License-Identifier: MIT", // 1
      "pragma solidity ^0.8.20;", // 2
      "", // 3
      "interface IERC20 {", // 4
      "    function transfer(address to, uint256 amount) external returns (bool);", // 5
      "    event Transfer(address indexed from, address indexed to, uint256 value);", // 6
      "}", // 7
      "", // 8
      "contract Vault {", // 9
      "    struct Position {", // 10
      "        uint256 amount;", // 11
      "        address owner;", // 12
      "    }", // 13
      "    enum State { Open, Closed }", // 14
      "    event Deposit(address indexed user, uint256 amount);", // 15
      "    modifier onlyOwner() {", // 16
      '        require(msg.sender == owner, "not { owner");', // 17
      "        _;", // 18
      "    }", // 19
      "    function withdraw(uint256 amount, address to) external onlyOwner {", // 20
      "        if (amount > 0) {", // 21
      "            payable(to).transfer(amount);", // 22
      "        }", // 23
      "    }", // 24
      "}", // 25
    ].join("\n");
    expect(summary(sol)).toEqual([
      ["IERC20", "interface", 4, 7],
      ["IERC20.transfer", "method", 5, 5],
      ["IERC20.Transfer", "method", 6, 6],
      ["Vault", "class", 9, 25],
      ["Vault.Position", "type", 10, 13],
      ["Vault.State", "type", 14, 14],
      ["Vault.Deposit", "method", 15, 15],
      ["Vault.onlyOwner", "method", 16, 19],
      ["Vault.withdraw", "method", 20, 24],
    ]);
    const withdraw = adapter.extractSymbols(sol, "contracts/Vault.sol").find((s) => s.qualifiedName === "Vault.withdraw");
    expect(withdraw).toMatchObject({ name: "withdraw", paramCount: 2, filePath: "contracts/Vault.sol" });
  });

  it("handles abstract contracts, libraries, free functions and multi-line headers", () => {
    const sol = [
      "function helper(uint256 a) pure returns (uint256) {", // 1
      "    return a;", // 2
      "}", // 3
      "abstract contract Base {", // 4
      "    function init() internal virtual;", // 5
      "}", // 6
      "library MathLib {", // 7
      "    function mul(", // 8
      "        uint256 a,", // 9
      "        uint256 b", // 10
      "    ) internal pure returns (uint256) {", // 11
      "        return a * b;", // 12
      "    }", // 13
      "}", // 14
    ].join("\n");
    expect(summary(sol)).toEqual([
      ["helper", "function", 1, 3],
      ["Base", "class", 4, 6],
      ["Base.init", "method", 5, 5],
      ["MathLib", "class", 7, 14],
      ["MathLib.mul", "method", 8, 13],
    ]);
    expect(adapter.extractSymbols(sol, "a.sol").find((s) => s.name === "mul")?.paramCount).toBe(2);
  });

  it("skips single-line and block comments and braces inside strings", () => {
    const sol = [
      "// contract Commented {",
      "/*",
      "contract InBlock {",
      "*/",
      "contract Real {", // 5
      '    string constant S = "}{ function fake() {";',
      "    // function ghost() external {}",
      "    function real() external {}", // 8
      "}", // 9
      "contract After {}", // 10
    ].join("\n");
    expect(summary(sol)).toEqual([
      ["Real", "class", 5, 9],
      ["Real.real", "method", 8, 8],
      ["After", "class", 10, 10],
    ]);
  });

  it("is registered for .sol files, recognized in report text, and safe on empty or truncated input", () => {
    expect(createDefaultLanguageRegistry().resolve("contracts/Vault.sol")?.name).toBe("solidity");
    expect(extractClaimsFromMarkdown("Reentrancy in `contracts/Vault.sol:20`").lineRefs).toEqual([
      { path: "contracts/Vault.sol", startLine: 20 },
    ]);
    expect(adapter.extractSymbols("", "a.sol")).toEqual([]);
    expect(adapter.extractSymbols("contract A {\n  function f() external {\n", "a.sol")).toMatchObject([
      { qualifiedName: "A", startLine: 1, endLine: 3 },
      { qualifiedName: "A.f", startLine: 2, endLine: 3 },
    ]);
  });
});
