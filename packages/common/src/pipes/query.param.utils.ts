import { BadRequestException } from "@nestjs/common";

/*
 * With the 'extended' query parser, `?a=1&a=2` gives an array and `?a[b]=1` an object instead of a string.
 * A param read as one string (e.g. split on commas) must be refused with a 400 before it reaches `.split`.
 */

/** Internal: not exported from the package index. */
export function assertSingleStringQueryParam(name: string | undefined, value: unknown): void {
  if (value !== undefined && typeof value !== 'string') {
    throw new BadRequestException(`Validation failed for argument '${name}' (a single string value is expected)`);
  }
}

/**
 * Values of a query param given as a comma separated string, or as an array of strings (the param repeated).
 * Throws a 400 for anything else, e.g. an object (`?a[b]=1`).
 */
export function splitQueryParam(name: string | undefined, value: unknown): string[] {
  if (typeof value === 'string') {
    return value.split(',');
  }

  if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
    return value;
  }

  throw new BadRequestException(`Validation failed for argument '${name}' (comma separated values, or the parameter repeated with one value each, are expected)`);
}
