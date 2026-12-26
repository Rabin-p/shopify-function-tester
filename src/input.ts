import {
  coerceInputValue,
  getNamedType,
  getNullableType,
  isAbstractType,
  isCompositeType,
  isEnumType,
  isListType,
  isNonNullType,
  isObjectType,
  Kind,
} from "graphql";
import type {
  DocumentNode,
  GraphQLCompositeType,
  GraphQLField,
  GraphQLOutputType,
  GraphQLSchema,
  SelectionSetNode,
} from "graphql";

import { fieldOf, fragmentsOf, operationOf } from "./query.js";

interface CollectedField {
  field: GraphQLField<unknown, unknown> | "__typename";
  selectionSets: SelectionSetNode[];
  /** False when the field sits in a fragment that may not apply. */
  certain: boolean;
}

function show(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function scalarProblem(name: string, value: unknown): string | null {
  switch (name) {
    case "Int":
      return Number.isInteger(value) ? null : "an integer";
    case "Float":
      return typeof value === "number" ? null : "a number";
    case "Boolean":
      return typeof value === "boolean" ? null : "true or false";
    case "ID":
    case "String":
      return typeof value === "string" ? null : "a string";
    case "Decimal":
      return typeof value === "string"
        ? null
        : 'a string such as "10.0", because Shopify sends decimals as strings';
    default:
      return null;
  }
}

/** Lists where test input differs from what the query would return. */
export function inputProblems(
  schema: GraphQLSchema,
  document: DocumentNode,
  input: unknown,
): string[] {
  const problems: string[] = [];
  const fragments = fragmentsOf(document);
  const operation = operationOf(document);
  const queryType = schema.getQueryType();
  if (operation === undefined || !queryType) return problems;

  const collect = (
    type: GraphQLCompositeType,
    selectionSets: SelectionSetNode[],
    typename: string | null,
  ): Map<string, CollectedField> => {
    const fields = new Map<string, CollectedField>();

    const visitSet = (
      parent: GraphQLCompositeType,
      selectionSet: SelectionSetNode,
      certain: boolean,
      spreads: string[],
    ): void => {
      for (const selection of selectionSet.selections) {
        if (selection.kind === Kind.FIELD) {
          const name = selection.name.value;
          const field =
            name === "__typename" ? "__typename" : fieldOf(parent, name);
          if (field === undefined) continue;
          const key = selection.alias?.value ?? name;
          const known = fields.get(key);
          const nested = selection.selectionSet ? [selection.selectionSet] : [];
          if (known) {
            known.selectionSets.push(...nested);
            known.certain ||= certain;
          } else {
            fields.set(key, { field, selectionSets: nested, certain });
          }
          continue;
        }

        let fragment;
        let nextSpreads = spreads;
        if (selection.kind === Kind.INLINE_FRAGMENT) {
          fragment = selection;
        } else {
          const name = selection.name.value;
          fragment = fragments.get(name);
          if (fragment === undefined || spreads.includes(name)) continue;
          nextSpreads = [...spreads, name];
        }

        const condition = fragment.typeCondition
          ? schema.getType(fragment.typeCondition.name.value)
          : parent;
        if (!isCompositeType(condition)) continue;

        let applies = certain;
        if (typename !== null) {
          const runtime = schema.getType(typename);
          const matches =
            condition.name === typename ||
            (isAbstractType(condition) &&
              isObjectType(runtime) &&
              schema.isSubType(condition, runtime));
          if (!matches) continue;
        } else if (condition !== parent && isAbstractType(parent)) {
          applies = false;
        }
        visitSet(condition, fragment.selectionSet, applies, nextSpreads);
      }
    };

    for (const selectionSet of selectionSets) {
      visitSet(type, selectionSet, true, []);
    }
    return fields;
  };

  const checkObject = (
    type: GraphQLCompositeType,
    selectionSets: SelectionSetNode[],
    value: unknown,
    path: string,
  ): void => {
    const label = path === "" ? "input" : path;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      problems.push(`${label}: expected an object, got ${show(value)}`);
      return;
    }
    const object = value as Record<string, unknown>;

    // The type name can itself be aliased, so find it through the query.
    let typename: string | null = isObjectType(type) ? type.name : null;
    if (typename === null) {
      for (const [key, { field }] of collect(type, selectionSets, null)) {
        const candidate = object[key];
        if (field === "__typename" && typeof candidate === "string") {
          typename = candidate;
        }
      }
      if (typename !== null && !isObjectType(schema.getType(typename))) {
        problems.push(`${label}: the schema has no type ${show(typename)}`);
        return;
      }
    }

    const fields = collect(type, selectionSets, typename);
    for (const [key, { field, selectionSets: nested, certain }] of fields) {
      const childPath = path === "" ? key : `${path}.${key}`;
      const child = object[key];
      if (child === undefined) {
        if (certain) {
          problems.push(`${childPath}: missing, but the query selects it`);
        }
        continue;
      }
      if (field === "__typename") {
        if (typeof child !== "string") {
          problems.push(`${childPath}: expected a type name, got ${show(child)}`);
        } else if (isObjectType(type) && child !== type.name) {
          problems.push(`${childPath}: expected "${type.name}", got ${show(child)}`);
        }
        continue;
      }
      checkValue(field.type, nested, child, childPath);
    }

    for (const key of Object.keys(object)) {
      if (!fields.has(key)) {
        problems.push(
          `${path === "" ? key : `${path}.${key}`}: not selected by the query, so the function never receives it`,
        );
      }
    }
  };

  const checkValue = (
    type: GraphQLOutputType,
    selectionSets: SelectionSetNode[],
    value: unknown,
    path: string,
  ): void => {
    if (value === null) {
      if (isNonNullType(type)) problems.push(`${path}: can't be null`);
      return;
    }
    const nullable = getNullableType(type);
    if (isListType(nullable)) {
      if (!Array.isArray(value)) {
        problems.push(`${path}: expected a list, got ${show(value)}`);
        return;
      }
      const itemType = nullable.ofType as GraphQLOutputType;
      value.forEach((item, index) =>
        checkValue(itemType, selectionSets, item, `${path}[${index}]`),
      );
      return;
    }

    const named = getNamedType(nullable);
    if (isCompositeType(named)) {
      checkObject(named, selectionSets, value, path);
    } else if (isEnumType(named)) {
      if (typeof value !== "string" || !named.getValue(value)) {
        problems.push(`${path}: ${show(value)} isn't a ${named.name} value`);
      }
    } else {
      const expected = scalarProblem(named.name, value);
      if (expected !== null) {
        problems.push(`${path}: expected ${expected}, got ${show(value)}`);
      }
    }
  };

  checkObject(queryType, [operation.selectionSet], input, "");
  return problems;
}

/** Compares a function's output with the result type its target must return. */
export function outputProblems(
  schema: GraphQLSchema,
  target: string,
  output: unknown,
): string[] {
  // The schema only names the target in the mutation's description.
  const mutation = Object.values(schema.getMutationType()?.getFields() ?? {}).find(
    (field) => field.description?.includes(target),
  );
  const result = mutation?.args[0];
  if (result === undefined) return [];

  const problems: string[] = [];
  coerceInputValue(output, result.type, (path, _value, error) => {
    const location = path.reduce<string>(
      (text, key) => text + (typeof key === "number" ? `[${key}]` : `.${key}`),
      "output",
    );
    problems.push(`${location}: ${error.message}`);
  });
  return problems;
}
