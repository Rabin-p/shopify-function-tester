import { getNamedType, isCompositeType, Kind } from "graphql";
import type {
  DocumentNode,
  GraphQLCompositeType,
  GraphQLField,
  GraphQLSchema,
  SelectionSetNode,
} from "graphql";

import { fieldOf, fragmentsOf, operationOf } from "./query.js";

const MIN_SCALE = 1;
const MAX_SCALE = 10;

function rateOf(field: GraphQLField<unknown, unknown>): number | null {
  const rate = field.astNode?.directives
    ?.find((directive) => directive.name.value === "scaleLimits")
    ?.arguments?.find((argument) => argument.name.value === "rate")?.value;
  return rate?.kind === Kind.FLOAT ? Number(rate.value) : null;
}

function read(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/** How far this input raises the limits, worked out like Shopify's function-runner. */
export function scaleFactor(
  schema: GraphQLSchema,
  document: DocumentNode,
  input: unknown,
): number {
  const queryType = schema.getQueryType();
  const operation = operationOf(document);
  if (!queryType || operation === undefined) return MIN_SCALE;

  const fragments = fragmentsOf(document);
  /** Path to the increment of each parent value, by the parent's index. */
  const rates = new Map<string, Map<number, number>>();

  const walk = (
    type: GraphQLCompositeType,
    selectionSet: SelectionSetNode,
    values: unknown[],
    path: string,
  ): void => {
    for (const selection of selectionSet.selections) {
      if (selection.kind !== Kind.FIELD) {
        const fragment =
          selection.kind === Kind.INLINE_FRAGMENT
            ? selection
            : fragments.get(selection.name.value);
        if (fragment === undefined) continue;
        const condition = fragment.typeCondition
          ? schema.getType(fragment.typeCondition.name.value)
          : type;
        if (isCompositeType(condition)) {
          walk(condition, fragment.selectionSet, values, path);
        }
        continue;
      }

      const field = fieldOf(type, selection.name.value);
      if (field === undefined) continue;
      const key = selection.alias?.value ?? selection.name.value;
      const fieldPath = `${path}.${key}`;
      const rate = rateOf(field);
      const nested: unknown[] = [];

      values.forEach((parent, index) => {
        const value = read(parent, key);
        if (rate !== null) {
          const length = Array.isArray(value)
            ? value.length
            : typeof value === "string"
              ? Buffer.byteLength(value)
              : 1;
          const byIndex = rates.get(fieldPath) ?? new Map<number, number>();
          byIndex.set(
            index,
            Math.max(byIndex.get(index) ?? 0, length * rate),
          );
          rates.set(fieldPath, byIndex);
        }
        if (Array.isArray(value)) for (const item of value) nested.push(item);
        else if (value !== undefined) nested.push(value);
      });

      const fieldType = getNamedType(field.type);
      if (selection.selectionSet && isCompositeType(fieldType)) {
        walk(fieldType, selection.selectionSet, nested, fieldPath);
      }
    }
  };

  walk(queryType, operation.selectionSet, [input], "");

  let factor = MIN_SCALE;
  for (const byIndex of rates.values()) {
    let sum = 0;
    for (const increment of byIndex.values()) sum += increment;
    factor = Math.max(factor, sum);
  }
  return Math.min(factor, MAX_SCALE);
}
