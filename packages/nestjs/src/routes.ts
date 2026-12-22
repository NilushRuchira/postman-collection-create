import { type INestApplication, RequestMethod, VERSION_NEUTRAL, VersioningType } from '@nestjs/common';
import { type ApplicationConfig, MetadataScanner, type ModulesContainer } from '@nestjs/core';
import { RoutePathFactory } from '@nestjs/core/router/route-path-factory.js';

export interface AppRoute {
  controller: string;
  handler: string;
  method: string;
  path: string;
  headers: { name: string; value: string; optional: boolean }[];
  version?: string;
}

// Metadata keys that NestJS stores on controllers and handlers. They are the same in
// versions 11 and 12, but are exported from different places.
const PATH = 'path';
const METHOD = 'method';
const VERSION = '__version__';
const MODULE_PATH = '__module_path__';

/** Lists the HTTP routes of an app, with paths built by NestJS's own code. */
export function readRoutes(app: INestApplication): AppRoute[] {
  // Not part of the public type; @nestjs/swagger reads the same two properties.
  const { config, container } = app as unknown as {
    config: ApplicationConfig;
    container: { getModules(): ModulesContainer };
  };
  const modules = container.getModules();
  const versioning = config.getVersioning();
  const paths = new RoutePathFactory(config);
  const scanner = new MetadataScanner();
  const routes = new Map<string, AppRoute>();

  for (const module of modules.values()) {
    const modulePath: string | undefined =
      Reflect.getMetadata(MODULE_PATH + modules.applicationId, module.metatype) ??
      Reflect.getMetadata(MODULE_PATH, module.metatype);

    for (const { metatype } of module.controllers.values()) {
      const controllerPath: string | string[] | undefined = metatype && Reflect.getMetadata(PATH, metatype);
      if (!metatype || controllerPath === undefined) continue;
      const controllerVersion = Reflect.getMetadata(VERSION, metatype) ?? versioning?.defaultVersion;

      for (const handler of scanner.getAllMethodNames(metatype.prototype)) {
        const target = metatype.prototype[handler];
        const methodPath: string | string[] | undefined = Reflect.getMetadata(PATH, target);
        if (methodPath === undefined) continue;
        const requestMethod: RequestMethod = Reflect.getMetadata(METHOD, target);
        const found = versioning ? (Reflect.getMetadata(VERSION, target) ?? controllerVersion) : undefined;

        for (const version of Array.isArray(found) ? found : [found]) {
          const pairs = [controllerPath].flat().flatMap((ctrl) => [methodPath].flat().map((sub) => [ctrl, sub] as const));
          for (const [ctrlPath, subPath] of pairs) {
            const created = paths.create(
              {
                ctrlPath,
                methodPath: subPath,
                modulePath,
                globalPrefix: config.getGlobalPrefix(),
                methodVersion: version,
                versioningOptions: versioning,
              },
              requestMethod,
            );
            for (const path of created) {
              const route: AppRoute = {
                controller: metatype.name,
                handler,
                method: RequestMethod[requestMethod] ?? 'GET',
                path,
                headers: versionHeaders(versioning, version),
                ...(typeof version === 'string' ? { version } : {}),
              };
              // A controller can be registered in more than one module.
              routes.set([route.method, path, route.version].join(' '), route);
            }
          }
        }
      }
    }
  }
  return [...routes.values()];
}

function versionHeaders(
  versioning: ReturnType<ApplicationConfig['getVersioning']>,
  version: unknown,
): AppRoute['headers'] {
  if (typeof version !== 'string' || (version as unknown) === VERSION_NEUTRAL) return [];
  if (versioning?.type === VersioningType.HEADER) {
    return [{ name: versioning.header, value: version, optional: false }];
  }
  if (versioning?.type === VersioningType.MEDIA_TYPE) {
    return [{ name: 'Accept', value: `application/json;${versioning.key}${version}`, optional: false }];
  }
  return [];
}
