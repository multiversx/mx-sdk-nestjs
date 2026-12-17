import { ArgumentMetadata, BadRequestException, CanActivate, ExecutionContext, Injectable, mixin, PipeTransform, Type } from "@nestjs/common";

/*
 * With the 'extended' query parser, `?a=1&a=2` gives an array and `?a[b]=1` an object instead of a string.
 * A param read as one string (e.g. split on commas) must be refused with a 400 before it reaches `.split`.
 */

/** Throws a 400 when the query param `name` is present but not a single string. */
export function assertSingleStringQueryParam(name: string | undefined, value: unknown): void {
  if (value !== undefined && typeof value !== 'string') {
    throw new BadRequestException(`Query parameter '${name}' must be given once, as a string`);
  }
}

/**
 * Values of a query param given as a comma separated string, or as an array of strings (the param repeated).
 * Throws a 400 for anything else, e.g. an object (`?a[b]=1`).
 */
export function splitQueryParam(name: string | undefined, value: unknown, separator: string = ','): string[] {
  if (typeof value === 'string') {
    return value.split(separator);
  }

  if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
    return value;
  }

  throw new BadRequestException(`Query parameter '${name}' must be a string of values separated by '${separator}', or repeated with one value each`);
}

/** Refuses (400) a query param given more than once or as an object. Put it before the pipes that split the value. */
@Injectable()
export class ParseSingleStringPipe implements PipeTransform<unknown, string | undefined> {
  transform(value: unknown, metadata: ArgumentMetadata): string | undefined {
    assertSingleStringQueryParam(metadata.data, value);
    return value as string | undefined;
  }
}

/** Guard refusing (400) the given query params when given more than once or as an object; for params read by interceptors. */
export function SingleStringQueryGuard(...names: string[]): Type<CanActivate> {
  @Injectable()
  class SingleStringQueryGuardMixin implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      const query = context.switchToHttp().getRequest<{ query?: Record<string, unknown> }>().query ?? {};
      for (const name of names) {
        assertSingleStringQueryParam(name, query[name]);
      }

      return true;
    }
  }

  return mixin(SingleStringQueryGuardMixin);
}
