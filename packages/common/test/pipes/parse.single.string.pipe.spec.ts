import "../../src/utils/extensions/array.extensions";
import { ArgumentMetadata, BadRequestException, ExecutionContext } from "@nestjs/common";
import { ParseSingleStringPipe, SingleStringQueryGuard } from "../../src/pipes/parse.single.string.pipe";
import { splitQueryParam } from "../../src/pipes/query.param.utils";
import { ParseArrayPipe } from "../../src/pipes/parse.array.pipe";
import { ParseRecordPipe } from "../../src/pipes/parse.record.pipe";
import { ParseAddressArrayPipe } from "../../src/pipes/parse.address.array.pipe";
import { ParseCollectionArrayPipe } from "../../src/pipes/parse.collection.array.pipe";
import { ParseEnumArrayPipe } from "../../src/pipes/parse.enum.array.pipe";
import { ParseHashArrayPipe } from "../../src/pipes/parse.hash.array.pipe";
import { ParseNftArrayPipe } from "../../src/pipes/parse.nft.array.pipe";

const metadata = { type: 'query', data: 'identifiers' } as ArgumentMetadata;
const address = 'erd1qga7ze0l03chfgru0a32wxqf2226nzrxnyhzer9lmudqhjgy7ycqjjyknz';

describe('ParseSingleStringPipe', () => {
  const pipe = new ParseSingleStringPipe();

  it('passes a string or a missing value through', () => {
    expect(pipe.transform('a,b', metadata)).toBe('a,b');
    expect(pipe.transform(undefined, metadata)).toBeUndefined();
  });

  it.each([[['a', 'b']], [{ b: '1' }], [1]])('refuses %p with a 400', (value) => {
    expect(() => pipe.transform(value, metadata)).toThrow(BadRequestException);
    expect(() => pipe.transform(value, metadata)).toThrow("Query parameter 'identifiers' must be given once, as a string");
  });
});

describe('SingleStringQueryGuard', () => {
  const contextWith = (query: Record<string, unknown>) => ({
    switchToHttp: () => ({ getRequest: () => ({ query }) }),
  }) as unknown as ExecutionContext;

  it('allows the named params given once and ignores the others', () => {
    const guard = new (SingleStringQueryGuard('from', 'size'))();

    expect(guard.canActivate(contextWith({ from: '0', other: ['x', 'y'] }))).toBe(true);
  });

  it('refuses a named param given twice or as an object', () => {
    const guard = new (SingleStringQueryGuard('fields'))();

    expect(() => guard.canActivate(contextWith({ fields: ['a', 'b'] }))).toThrow("Query parameter 'fields' must be given once, as a string");
    expect(() => guard.canActivate(contextWith({ fields: { a: '1' } }))).toThrow(BadRequestException);
  });
});

describe('splitQueryParam', () => {
  it('splits a string and keeps an array of strings', () => {
    expect(splitQueryParam('a', 'x,y')).toEqual(['x', 'y']);
    expect(splitQueryParam('a', ['x', 'y'])).toEqual(['x', 'y']);
  });

  it('refuses objects and arrays with non-string items', () => {
    expect(() => splitQueryParam('a', { b: '1' })).toThrow(BadRequestException);
    expect(() => splitQueryParam('a', [{ b: '1' }])).toThrow("Query parameter 'a' must be a string of values separated by ',', or repeated with one value each");
  });
});

describe('existing pipes on repeated or object query params', () => {
  it('ParseArrayPipe and ParseRecordPipe answer 400 instead of crashing on .split', async () => {
    await expect(new ParseArrayPipe().transform(['a', 'b'] as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseRecordPipe().transform({ a: 'b' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseArrayPipe().transform('a,b,a', metadata)).resolves.toEqual(['a', 'b']);
    await expect(new ParseRecordPipe().transform('a:1;b:2', metadata)).resolves.toEqual({ a: '1', b: '2' });
  });

  it('array pipes still accept a repeated param and answer 400 for an object', async () => {
    await expect(new ParseAddressArrayPipe().transform([address, address] as any, metadata)).resolves.toEqual([address, address]);
    await expect(new ParseAddressArrayPipe().transform({ a: address } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseCollectionArrayPipe().transform({ a: 'COL-123456' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseEnumArrayPipe({ A: 'a' }).transform({ a: 'a' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseHashArrayPipe('hash', 64).transform({ a: 'x' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseNftArrayPipe().transform({ a: 'x' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseEnumArrayPipe({ A: 'a' }).transform(['a', 'a'] as any, metadata)).resolves.toEqual(['a', 'a']);
  });
});
