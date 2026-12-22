import type { ApiModel, SourceFile } from 'postman-collection-create-core/browser';

export type Request =
  | { kind: 'project'; name: string; files: SourceFile[] }
  | { kind: 'openapi'; name: string; text: string };

export type Response = { error: string } | { name: string; model: ApiModel };
