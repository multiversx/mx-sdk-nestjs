import { DynamicModule } from "@nestjs/common";

/**
 * Nest identifies dynamic modules by object reference: every `forRoot` / `forRootAsync` call returns a new object, so a
 * module registered from several places becomes several instances (each with its own Redis pool, HTTP agent...).
 * `MemoizedModules.get` returns one object per name, so every importer shares one instance. Existing `forRootAsync`
 * methods are unchanged: use this where the sharing is wanted.
 */
export class MemoizedModules {
  private static readonly modules = new Map<string, DynamicModule>();

  /** The module registered under `name`, created by `create` on the first call only. */
  static get(name: string, create: () => DynamicModule): DynamicModule {
    let module = MemoizedModules.modules.get(name);
    if (!module) {
      module = create();
      MemoizedModules.modules.set(name, module);
    }

    return module;
  }

  /** Forgets every registration, e.g. between test suites that build different modules under the same names. */
  static clear(): void {
    MemoizedModules.modules.clear();
  }
}
