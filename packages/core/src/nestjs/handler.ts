import type { AuthKind, Body, Endpoint, Param } from '../model.js';
import { pathValue } from '../shared.js';

/** What the source says about a route handler, apart from its URL. */
export interface HandlerDetails {
  name: string;
  description?: string;
  folder: string;
  pathParams: Param[];
  query: Param[];
  headers: Param[];
  body?: Body;
  auth: AuthKind;
}

export interface Route {
  method: string;
  /** Starts with a slash; parameters are written as `:name`. */
  path: string;
  /** Headers that select the route, such as a version header. */
  headers: Param[];
  /** Tells routes of the same handler apart; empty when there is only one. */
  label: string;
}

export function toEndpoint(details: HandlerDetails, route: Route): Endpoint {
  const { pathParams, headers, name, ...rest } = details;
  const names = route.path
    .split('/')
    .filter((segment) => segment.startsWith(':'))
    .map((segment) => segment.slice(1));
  return {
    ...rest,
    name: route.label ? `${name} (${route.label})` : name,
    method: route.method,
    path: route.path,
    pathParams: names.map(
      (param) =>
        pathParams.find((p) => p.name === param) ?? {
          name: param,
          value: pathValue(param, 'string'),
          optional: false,
        },
    ),
    headers: [...route.headers, ...headers],
  };
}
