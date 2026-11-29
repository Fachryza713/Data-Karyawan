import { randomUUID } from 'node:crypto';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { API_PREFIX } from '../../src/app.setup.js';
import { IS_PUBLIC_KEY } from '../../src/common/decorators/public.decorator.js';
import { ROLES_KEY } from '../../src/common/decorators/roles.decorator.js';
import type { Role } from '../../src/generated/prisma/enums.js';

/** Route yang tidak memakai global prefix (lihat configureApp). */
const UNPREFIXED = new Set(['health']);

export type RouteInfo = {
  /** GET, POST, ... */
  method: string;
  /** Path Express, contoh /api/v1/employees/:id */
  path: string;
  /** Contoh "PATCH /api/v1/employees/:id" */
  key: string;
  /** Role dari @Roles (method menimpa controller), undefined = tanpa @Roles. */
  roles: Role[] | undefined;
  isPublic: boolean;
  handler: string;
};

const segments = (value: unknown): string[] =>
  (typeof value === 'string' ? value : '').split('/').filter(Boolean);

/**
 * Semua route HTTP aplikasi, dibaca dari metadata decorator controller
 * (sumber yang sama dengan router Nest dan guard global). Endpoint baru
 * otomatis ikut diperiksa test keamanan.
 */
export function listRoutes(app: NestExpressApplication): RouteInfo[] {
  const discovery = app.get(DiscoveryService);
  const reflector = app.get(Reflector);
  const scanner = new MetadataScanner();
  const routes: RouteInfo[] = [];

  for (const wrapper of discovery.getControllers()) {
    const { instance, metatype } = wrapper;
    if (!instance || typeof metatype !== 'function') {
      continue;
    }
    const controllerPath = segments(
      Reflect.getMetadata(PATH_METADATA, metatype),
    );
    const prefix = UNPREFIXED.has(controllerPath.join('/'))
      ? []
      : segments(API_PREFIX);
    const prototype = Object.getPrototypeOf(instance) as Record<
      string,
      unknown
    >;

    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[name] as (...args: unknown[]) => unknown;
      const methodPath: unknown = Reflect.getMetadata(PATH_METADATA, handler);
      if (methodPath === undefined) {
        continue;
      }
      const method =
        RequestMethod[
          Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
        ];
      const path = `/${[...prefix, ...controllerPath, ...segments(methodPath)].join('/')}`;
      const targets = [handler, metatype];
      routes.push({
        method,
        path,
        key: `${method} ${path}`,
        roles: reflector.getAllAndOverride<Role[] | undefined>(
          ROLES_KEY,
          targets,
        ),
        isPublic:
          reflector.getAllAndOverride<boolean | undefined>(
            IS_PUBLIC_KEY,
            targets,
          ) === true,
        handler: `${metatype.name}.${name}`,
      });
    }
  }
  return routes.sort((a, b) => a.key.localeCompare(b.key));
}

/** Isi semua parameter path dengan UUID acak (guard jalan sebelum pipe). */
export const concretePath = (path: string) =>
  path.replace(/:[A-Za-z]+/g, () => randomUUID());

/** Path OpenAPI: /employees/:id -> /employees/{id} */
export const openApiPath = (path: string) =>
  path.replace(/:([A-Za-z]+)/g, '{$1}');
