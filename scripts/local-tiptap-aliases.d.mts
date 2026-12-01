export interface LocalTiptapPackage {
  name: string;
  dir: string;
  exports: Record<string, string>;
}

export interface LocalTiptapAlias {
  find: string;
  replacement: string;
}

export function listLocalTiptapPackages(repoRoot: string): LocalTiptapPackage[];
export function createLocalTiptapAliases(repoRoot: string): LocalTiptapAlias[];
export function createLocalTiptapPaths(repoRoot: string): Record<string, string[]>;
