import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

/** A scope the drivers own for one provider connection; closing it ends every fiber in it. */
export function makeScope() {
  const scope = Scope.makeUnsafe();
  return {
    run<A, E>(effect: Effect.Effect<A, E, Scope.Scope>): Promise<A> {
      return Effect.runPromise(Scope.provide(scope)(effect) as Effect.Effect<A, E, never>);
    },
    close(): Promise<void> {
      return Effect.runPromise(Scope.close(scope, Exit.succeed(undefined)));
    },
  };
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}
