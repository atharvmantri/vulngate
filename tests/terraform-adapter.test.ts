import { describe, expect, it } from "vitest";
import { TerraformAdapter } from "../src/languages/terraform.js";
import { createDefaultLanguageRegistry } from "../src/languages/registry.js";
import { extractClaimsFromMarkdown } from "../src/extractor/markdown-extractor.js";

describe("TerraformAdapter", () => {
  const adapter = new TerraformAdapter();
  const summary = (content: string) =>
    adapter.extractSymbols(content, "infra/main.tf").map((s) => [s.qualifiedName, s.kind, s.startLine, s.endLine]);

  it("extracts resource, data, module, variable and output blocks with Terraform addresses and line ranges", () => {
    const tf = [
      'resource "aws_s3_bucket" "logs" {', // 1
      '  bucket = "my-logs"', // 2
      "  tags = {", // 3
      '    Name = "logs"', // 4
      "  }", // 5
      "}", // 6
      "", // 7
      'data "aws_ami" "ubuntu" {', // 8
      "  most_recent = true", // 9
      "}", // 10
      'module "vpc" {', // 11
      '  source = "./modules/vpc"', // 12
      "}", // 13
      'variable "region" {', // 14
      '  default = "eu-west-1"', // 15
      "}", // 16
      'output "bucket_arn" { value = aws_s3_bucket.logs.arn }', // 17
    ].join("\n");
    expect(summary(tf)).toEqual([
      ["aws_s3_bucket.logs", "class", 1, 6],
      ["data.aws_ami.ubuntu", "class", 8, 10],
      ["module.vpc", "class", 11, 13],
      ["var.region", "const", 14, 16],
      ["output.bucket_arn", "const", 17, 17],
    ]);
    expect(adapter.extractSymbols(tf, "infra/main.tf")[0]).toMatchObject({
      name: "logs",
      filePath: "infra/main.tf",
    });
  });

  it("extracts the keys of locals and ignores nested attributes", () => {
    const tf = [
      "locals {", // 1
      '  env  = "prod"', // 2
      "  tags = {", // 3
      '    Owner = "team"', // 4
      "  }", // 5
      '  name = "${local.env}-app"', // 6
      "}", // 7
    ].join("\n");
    expect(summary(tf)).toEqual([
      ["local.env", "const", 2, 2],
      ["local.tags", "const", 3, 5],
      ["local.name", "const", 6, 6],
    ]);
  });

  it("skips #, // and block comments and heredoc bodies, and is not fooled by braces in strings", () => {
    const tf = [
      '# resource "aws_instance" "commented" {',
      '// resource "aws_instance" "also_commented" {',
      "/*",
      'resource "aws_instance" "in_block" {',
      "*/",
      'resource "aws_instance" "web" {', // 6
      '  user_data = <<-EOF',
      '    resource "aws_instance" "in_heredoc" {',
      "    }",
      "  EOF",
      '  name = "brace { in string"',
      "}", // 12
      'resource "aws_instance" "after" {', // 13
      "}", // 14
    ].join("\n");
    expect(summary(tf)).toEqual([
      ["aws_instance.web", "class", 6, 12],
      ["aws_instance.after", "class", 13, 14],
    ]);
  });

  it("is registered for .tf files and safe on empty or truncated input", () => {
    expect(createDefaultLanguageRegistry().resolve("infra/main.tf")?.name).toBe("terraform");
    expect(adapter.extractSymbols("", "a.tf")).toEqual([]);
    expect(adapter.extractSymbols('resource "a" "b" {\n  x = 1\n', "a.tf")).toMatchObject([
      { qualifiedName: "a.b", startLine: 1, endLine: 3 },
    ]);
    expect(adapter.extractSymbols('resource "a"', "a.tf")).toEqual([]);
  });

  it("recognizes .tf paths in report text", () => {
    const claims = extractClaimsFromMarkdown("Bug in `modules/vpc/main.tf:12` and infra/s3/bucket.tf#L3-L9");
    expect(claims.filePaths).toEqual(["modules/vpc/main.tf", "infra/s3/bucket.tf"]);
    expect(claims.lineRefs).toEqual([{ path: "modules/vpc/main.tf", startLine: 12 }]);
  });
});
