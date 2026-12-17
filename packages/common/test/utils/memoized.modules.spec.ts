import { DynamicModule } from "@nestjs/common";
import { MemoizedModules } from "../../src/utils/memoized.modules";

describe('MemoizedModules', () => {
  afterEach(() => MemoizedModules.clear());

  class TestModule { }

  it('creates a module once per name and returns the same object afterwards', () => {
    const create = jest.fn((): DynamicModule => ({ module: TestModule }));

    const first = MemoizedModules.get('test', create);
    const second = MemoizedModules.get('test', create);
    const other = MemoizedModules.get('other', create);

    expect(second).toBe(first);
    expect(other).not.toBe(first);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('creates the module again after clear', () => {
    const first = MemoizedModules.get('test', () => ({ module: TestModule }));
    MemoizedModules.clear();

    expect(MemoizedModules.get('test', () => ({ module: TestModule }))).not.toBe(first);
  });
});
