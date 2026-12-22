/** Framework-neutral description of an API. Scanners produce it, writers consume it. */
export interface ApiModel {
  /** Name of the API, when the source states one. */
  title?: string;
  baseUrl: string;
  endpoints: Endpoint[];
  /** Things the scanner could not work out and the user should check. */
  warnings: string[];
}

export type AuthKind = 'none' | 'bearer' | 'basic' | 'apikey';

export interface Endpoint {
  name: string;
  description?: string;
  /** Collection folder, one per controller. */
  folder: string;
  method: string;
  /** Starts with a slash; path parameters are written as `:name`. */
  path: string;
  pathParams: Param[];
  query: Param[];
  headers: Param[];
  body?: Body;
  auth: AuthKind;
  /** Where to send the key when `auth` is `apikey`. Defaults to an `x-api-key` header. */
  apiKey?: { name: string; in: 'header' | 'query' };
}

export interface Param {
  name: string;
  value: string;
  optional: boolean;
}

export type Body =
  | { kind: 'json'; example: unknown }
  | { kind: 'urlencoded'; fields: { name: string; value: string }[] }
  | { kind: 'form'; fields: { name: string; value: string }[]; files: string[] };
