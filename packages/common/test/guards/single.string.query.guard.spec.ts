import { BadRequestException, ExecutionContext } from "@nestjs/common";
import { SingleStringQueryGuard } from "../../src/guards/single.string.query.guard";

describe('SingleStringQueryGuard', () => {
  const contextWith = (query: Record<string, unknown>) => ({
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ query }) }),
  }) as unknown as ExecutionContext;

  it('allows the named params given once and ignores the others', () => {
    const guard = new (SingleStringQueryGuard('from', 'size'))();

    expect(guard.canActivate(contextWith({ from: '0', other: ['x', 'y'] }))).toBe(true);
  });

  it('refuses a named param given twice or as an object', () => {
    const guard = new (SingleStringQueryGuard('fields'))();

    expect(() => guard.canActivate(contextWith({ fields: ['a', 'b'] }))).toThrow("Validation failed for argument 'fields' (a single string value is expected)");
    expect(() => guard.canActivate(contextWith({ fields: { a: '1' } }))).toThrow(BadRequestException);
  });

  it('allows a context without an http request', () => {
    const guard = new (SingleStringQueryGuard('fields'))();
    const rpcContext = { getType: () => 'rpc', switchToHttp: () => ({ getRequest: () => undefined }) } as unknown as ExecutionContext;

    expect(guard.canActivate(rpcContext)).toBe(true);
  });
});
