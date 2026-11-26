/**
 * Helpers the generated code of `function*` components imports. Pure functions
 * and types over Effect UI's own values: no runtime of its own.
 */
import { Component, Query } from "@effect/ui"
import { Cause, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

/** The error type of a query service, from its variance. */
export type QueryError<Q> = Q extends { readonly [Query.TypeId]: { readonly _E: (_: infer E) => any } } ? E : never

/** A query's error Schema, which Effect UI keeps on the query's definition. */
export const errorOf = <Q extends { readonly [Query.TypeId]: unknown }>(query: Q): Schema.Codec<QueryError<Q>, any> =>
  (query as any)[Query.TypeId].error

/** The typed error of a failed result, if it failed with one. */
export const failureOf = <A, E>(result: AsyncResult.AsyncResult<A, E>): Option.Option<E> =>
  AsyncResult.isFailure(result) ? Cause.findErrorOption(result.cause) : Option.none()

/** A suspended query's value where it must be ready, such as in a message the view sent. */
export const valueOf = <A, E>(result: AsyncResult.AsyncResult<A, E>): A => {
  if (AsyncResult.isSuccess(result)) return result.value
  throw new Error("A query this component suspends on isn't ready")
}

/** What a component can fail with: the `error` of its `Failed` event, or never. */
export type FailedOf<C> = C extends { readonly [Component.TypeId]: { readonly _Events: (_: never) => infer E } }
  ? Extract<E, { readonly _tag: "Failed" }> extends infer F
    ? F extends { readonly error: infer X }
      ? X
      : never
    : never
  : never

/** A child rendered without `onFailed`: compiles only if it can't fail. */
export const mustHandle = <C>(
  component: C &
    ([FailedOf<C>] extends [never]
      ? unknown
      : { readonly "~unhandled": "This component can fail: handle its errors with onFailed" })
): C => component

/** `catchTag(tag)` on a query: compiles only if the tag covers every error of the query. */
export const coversAll = <Q, T extends string>(
  _proof: [QueryError<Q>] extends [{ readonly _tag: T }]
    ? true
    : `catchTag("${T}") doesn't cover every error of this query`
): void => {}
