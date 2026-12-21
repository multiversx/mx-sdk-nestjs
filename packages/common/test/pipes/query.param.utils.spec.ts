import "../../src/utils/extensions/array.extensions";
import { ArgumentMetadata, BadRequestException } from "@nestjs/common";
import { splitQueryParam } from "../../src/pipes/query.param.utils";
import { ParseArrayPipe } from "../../src/pipes/parse.array.pipe";
import { ParseRecordPipe } from "../../src/pipes/parse.record.pipe";
import { ParseAddressArrayPipe } from "../../src/pipes/parse.address.array.pipe";
import { ParseEnumArrayPipe } from "../../src/pipes/parse.enum.array.pipe";
import { ParseHashArrayPipe } from "../../src/pipes/parse.hash.array.pipe";

const metadata = { type: 'query', data: 'identifiers' } as ArgumentMetadata;
const address = 'erd1qga7ze0l03chfgru0a32wxqf2226nzrxnyhzer9lmudqhjgy7ycqjjyknz';

describe('splitQueryParam', () => {
  it('splits a string and every string of an array', () => {
    expect(splitQueryParam('a', 'x,y')).toEqual(['x', 'y']);
    expect(splitQueryParam('a', ['x', 'y'])).toEqual(['x', 'y']);
    expect(splitQueryParam('a', ['x,y', 'z'])).toEqual(['x', 'y', 'z']);
  });

  it('refuses objects and arrays with non-string items', () => {
    expect(() => splitQueryParam('a', { b: '1' })).toThrow(BadRequestException);
    expect(() => splitQueryParam('a', [{ b: '1' }])).toThrow("Validation failed for argument 'a' (comma separated values are expected)");
  });
});

describe('pipes on repeated or object query params', () => {
  it('ParseArrayPipe and ParseRecordPipe answer 400 instead of crashing on .split', async () => {
    await expect(new ParseArrayPipe().transform(['a', 'b'] as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseRecordPipe().transform({ a: 'b' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseArrayPipe().transform('a,b,a', metadata)).resolves.toEqual(['a', 'b']);
    await expect(new ParseRecordPipe().transform('a:1;b:2', metadata)).resolves.toEqual({ a: '1', b: '2' });
  });

  it('array pipes still accept a repeated param and answer 400 for an object', async () => {
    await expect(new ParseAddressArrayPipe().transform([address, address] as any, metadata)).resolves.toEqual([address, address]);
    await expect(new ParseAddressArrayPipe().transform({ a: address } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseEnumArrayPipe({ A: 'a' }).transform(['a', 'a'] as any, metadata)).resolves.toEqual(['a', 'a']);
    await expect(new ParseEnumArrayPipe({ A: 'a' }).transform({ a: 'a' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(new ParseHashArrayPipe('hash', 64).transform({ a: 'x' } as any, metadata)).rejects.toBeInstanceOf(BadRequestException);
  });
});
