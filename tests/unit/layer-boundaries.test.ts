import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

function collectSourceFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const results: string[] = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

interface ExtractedImport {
  file: string;
  specifier: string;
  resolvedRelativeToRoot: string | null;
}

function normalizePosix(p: string): string {
  return p.split(path.sep).join("/");
}

function extractImports(filePath: string): ExtractedImport[] {
  const sourceText = fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
  const imports: ExtractedImport[] = [];

  function recordSpecifier(specifier: string): void {
    let resolvedRelativeToRoot: string | null = null;
    if (specifier.startsWith(".")) {
      const resolved = path.resolve(path.dirname(filePath), specifier);
      resolvedRelativeToRoot = normalizePosix(path.relative(REPO_ROOT, resolved));
    }
    imports.push({
      file: normalizePosix(path.relative(REPO_ROOT, filePath)),
      specifier,
      resolvedRelativeToRoot,
    });
  }

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      recordSpecifier(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      recordSpecifier(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      recordSpecifier(node.moduleReference.expression.text);
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const firstArg = node.arguments[0];
      if ((isDynamicImport || isRequire) && firstArg && ts.isStringLiteral(firstArg)) {
        recordSpecifier(firstArg.text);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return imports;
}

function readPackageDeps(pkgJsonPath: string): string[] {
  if (!fs.existsSync(pkgJsonPath)) {
    return [];
  }
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  return [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ];
}

describe("Monorepo Layer Boundary Enforcement (NFR-01 / T-14 / AGENTS.md §2)", () => {
  it("packages/shared has zero imports or package dependencies from apps/*", () => {
    const sharedFiles = collectSourceFiles(path.join(REPO_ROOT, "packages/shared/src"));
    expect(sharedFiles.length).toBeGreaterThan(0);

    const pkgDeps = readPackageDeps(path.join(REPO_ROOT, "packages/shared/package.json"));
    const forbiddenPkgDeps = pkgDeps.filter(
      (dep) =>
        dep.startsWith("@nuvortiq/api") ||
        dep.startsWith("@nuvortiq/ai") ||
        dep.startsWith("@nuvortiq/web") ||
        dep.includes("apps/"),
    );
    expect(forbiddenPkgDeps).toEqual([]);

    const violations: string[] = [];
    for (const file of sharedFiles) {
      for (const imp of extractImports(file)) {
        const isForbiddenSpec =
          imp.specifier.startsWith("@nuvortiq/api") ||
          imp.specifier.startsWith("@nuvortiq/ai") ||
          imp.specifier.startsWith("@nuvortiq/web") ||
          imp.specifier.includes("apps/");
        const isForbiddenResolved =
          imp.resolvedRelativeToRoot !== null && imp.resolvedRelativeToRoot.startsWith("apps/");

        if (isForbiddenSpec || isForbiddenResolved) {
          violations.push(`${imp.file} -> ${imp.specifier}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("apps/ai has zero imports from apps/api or apps/web and zero DB write/mutation helpers", () => {
    const aiFiles = collectSourceFiles(path.join(REPO_ROOT, "apps/ai/src"));
    expect(aiFiles.length).toBeGreaterThan(0);

    const dbClientPackages = new Set([
      "pg",
      "postgres",
      "@prisma/client",
      "prisma",
      "drizzle-orm",
      "knex",
      "typeorm",
      "sequelize",
      "better-sqlite3",
      "sqlite3",
      "mysql2",
      "mongodb",
    ]);

    const pkgDeps = readPackageDeps(path.join(REPO_ROOT, "apps/ai/package.json"));
    const forbiddenPkgDeps = pkgDeps.filter(
      (dep) =>
        dep.startsWith("@nuvortiq/api") ||
        dep.startsWith("@nuvortiq/web") ||
        dbClientPackages.has(dep),
    );
    expect(forbiddenPkgDeps).toEqual([]);

    const importViolations: string[] = [];
    const mutationViolations: string[] = [];

    const forbiddenMutationPatterns: Array<{ name: string; regex: RegExp }> = [
      { name: "SQL INSERT", regex: /\bINSERT\s+INTO\b/i },
      { name: "SQL UPDATE", regex: /\bUPDATE\s+[a-zA-Z_][a-zA-Z0-9_]*\s+SET\b/i },
      { name: "SQL DELETE", regex: /\bDELETE\s+FROM\b/i },
      { name: "SQL DDL", regex: /\b(CREATE|DROP|ALTER|TRUNCATE)\s+TABLE\b/i },
      {
        name: "Store write helper",
        regex:
          /\b(commitTurnTransaction|upsertSession|upsertLead|createEscalation|updateEscalation|insertOutboxEvent|updateOutboxEvent|insertAuditLog|tryAcquireIdempotencyKey|completeIdempotencyKey|releaseIdempotencyKey)\b/,
      },
    ];

    for (const file of aiFiles) {
      const relFile = normalizePosix(path.relative(REPO_ROOT, file));
      for (const imp of extractImports(file)) {
        const isForbiddenSpec =
          imp.specifier.startsWith("@nuvortiq/api") ||
          imp.specifier.startsWith("@nuvortiq/web") ||
          imp.specifier.includes("apps/api") ||
          imp.specifier.includes("apps/web") ||
          dbClientPackages.has(imp.specifier);
        const isForbiddenResolved =
          imp.resolvedRelativeToRoot !== null &&
          (imp.resolvedRelativeToRoot.startsWith("apps/api/") ||
            imp.resolvedRelativeToRoot.startsWith("apps/web/"));

        if (isForbiddenSpec || isForbiddenResolved) {
          importViolations.push(`${imp.file} -> ${imp.specifier}`);
        }
      }

      const content = fs.readFileSync(file, "utf8");
      for (const { name, regex } of forbiddenMutationPatterns) {
        if (regex.test(content)) {
          mutationViolations.push(`${relFile} matched ${name}`);
        }
      }
    }

    expect(importViolations).toEqual([]);
    expect(mutationViolations).toEqual([]);
  });

  it("apps/api imports @nuvortiq/ai only via its public package entrypoint (never deep apps/ai/src/* paths) and never imports apps/web", () => {
    const apiFiles = collectSourceFiles(path.join(REPO_ROOT, "apps/api/src"));
    expect(apiFiles.length).toBeGreaterThan(0);

    const violations: string[] = [];
    let publicAiImportsCount = 0;

    for (const file of apiFiles) {
      for (const imp of extractImports(file)) {
        if (imp.specifier === "@nuvortiq/ai") {
          publicAiImportsCount += 1;
          continue;
        }

        const isDeepAiPackageImport = imp.specifier.startsWith("@nuvortiq/ai/");
        const isWebImport =
          imp.specifier.startsWith("@nuvortiq/web") || imp.specifier.includes("apps/web");

        const isDeepRelativeAiImport =
          imp.resolvedRelativeToRoot !== null &&
          imp.resolvedRelativeToRoot.startsWith("apps/ai/") &&
          imp.resolvedRelativeToRoot !== "apps/ai/src/index.ts" &&
          imp.resolvedRelativeToRoot !== "apps/ai/src/index.js";

        const isRelativeWebImport =
          imp.resolvedRelativeToRoot !== null && imp.resolvedRelativeToRoot.startsWith("apps/web/");

        if (
          isDeepAiPackageImport ||
          isDeepRelativeAiImport ||
          isWebImport ||
          isRelativeWebImport
        ) {
          violations.push(`${imp.file} -> ${imp.specifier}`);
        }
      }
    }

    expect(publicAiImportsCount).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  it("apps/web (when populated) has zero imports from apps/api or apps/ai internals", () => {
    const webFiles = collectSourceFiles(path.join(REPO_ROOT, "apps/web/src"));
    expect(webFiles.length).toBeGreaterThan(0);

    const pkgDeps = readPackageDeps(path.join(REPO_ROOT, "apps/web/package.json"));
    const forbiddenPkgDeps = pkgDeps.filter(
      (dep) =>
        dep.startsWith("@nuvortiq/api") ||
        dep.startsWith("@nuvortiq/ai") ||
        dep.includes("apps/api") ||
        dep.includes("apps/ai"),
    );
    expect(forbiddenPkgDeps).toEqual([]);

    const violations: string[] = [];

    for (const file of webFiles) {
      for (const imp of extractImports(file)) {
        const isForbiddenSpec =
          imp.specifier.startsWith("@nuvortiq/api") ||
          imp.specifier.startsWith("@nuvortiq/ai") ||
          imp.specifier.includes("apps/api") ||
          imp.specifier.includes("apps/ai");
        const isForbiddenResolved =
          imp.resolvedRelativeToRoot !== null &&
          (imp.resolvedRelativeToRoot.startsWith("apps/api/") ||
            imp.resolvedRelativeToRoot.startsWith("apps/ai/"));

        if (isForbiddenSpec || isForbiddenResolved) {
          violations.push(`${imp.file} -> ${imp.specifier}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
