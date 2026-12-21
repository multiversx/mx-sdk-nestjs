import { ArgumentMetadata, BadRequestException } from "@nestjs/common";
import { ParseSingleStringPipe } from "../../src/pipes/parse.single.string.pipe";

const metadata = { type: 'query', data: 'identifiers' } as ArgumentMetadata;

describe('ParseSingleStringPipe', () => {
  const pipe = new ParseSingleStringPipe();

  it('passes a string or a missing value through', () => {
    expect(pipe.transform('a,b', metadata)).toBe('a,b');
    expect(pipe.transform(undefined, metadata)).toBeUndefined();
  });

  it.each([[['a', 'b']], [{ b: '1' }], [1]])('refuses %p with a 400', (value) => {
    expect(() => pipe.transform(value, metadata)).toThrow(BadRequestException);
    expect(() => pipe.transform(value, metadata)).toThrow("Validation failed for argument 'identifiers' (a single string value is expected)");
  });
});
