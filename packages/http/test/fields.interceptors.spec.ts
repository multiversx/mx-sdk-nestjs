import { BadRequestException, CallHandler, ExecutionContext } from "@nestjs/common";
import { ApplyComplexity } from "@multiversx/sdk-nestjs-common";
import { lastValueFrom, of } from "rxjs";
import { ComplexityInterceptor, ExcludeFieldsInterceptor, FieldsInterceptor } from "../src/interceptors";

class Item { }

class ItemController {
  @ApplyComplexity({ target: Item })
  getItems() { }
}

describe('interceptors reading fields and excludeFields', () => {
  const next: CallHandler = { handle: () => of({ a: 1, b: 2, c: 3 }) };

  const contextWith = (query: Record<string, unknown>) => {
    const request = { query, res: { set: jest.fn() } };
    return {
      getType: () => 'http',
      getHandler: () => ItemController.prototype.getItems,
      getClass: () => ItemController,
      getArgByIndex: () => request,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  };

  it.each([['a,b'], [['a', 'b']], [['a,b', 'b']]])('accept %p', async (value) => {
    await expect(lastValueFrom(new FieldsInterceptor().intercept(contextWith({ fields: value }), next))).resolves.toEqual({ a: 1, b: 2 });
    await expect(lastValueFrom(new ExcludeFieldsInterceptor().intercept(contextWith({ excludeFields: value }), next))).resolves.toEqual({ c: 3 });
    expect(() => new ComplexityInterceptor().intercept(contextWith({ fields: value }), next)).not.toThrow();
  });

  it('refuse an object with a 400 before the handler runs', () => {
    const value = { x: 'a' };

    const handle = jest.fn();

    expect(() => new FieldsInterceptor().intercept(contextWith({ fields: value }), { handle })).toThrow(BadRequestException);
    expect(() => new ExcludeFieldsInterceptor().intercept(contextWith({ excludeFields: value }), { handle })).toThrow(BadRequestException);
    expect(() => new ComplexityInterceptor().intercept(contextWith({ fields: value }), { handle })).toThrow(BadRequestException);
    expect(handle).not.toHaveBeenCalled();
  });

  it('ComplexityInterceptor does not change a repeated fields param of the request', () => {
    const query = { fields: ['a', 'b'], withOperations: 'true' };

    new ComplexityInterceptor().intercept(contextWith(query), next);

    expect(query.fields).toEqual(['a', 'b']);
  });
});
