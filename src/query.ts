import {
  buildSchema,
  getNamedType,
  GraphQLError,
  isCompositeType,
  isLeafType,
  isObjectType,
  isInterfaceType,
  Kind,
  Lexer,
  parse,
  Source,
  TokenKind,
  validate,
  visit,
} from "graphql";
import type {
  DocumentNode,
  FragmentDefinitionNode,
  GraphQLCompositeType,
  GraphQLField,
  GraphQLNamedType,
  GraphQLSchema,
  OperationDefinitionNode,
  SelectionSetNode,
} from "graphql";

import { LIMITS } from "./limits.js";

export type QueryIssueCode =
  | "syntax"
  | "schema"
  | "directive"
  | "restricted-field"
  | "cost"
  | "size"
  | "list-length";

export interface QueryIssue {
  code: QueryIssueCode;
  message: string;
}

export interface QueryFieldCost {
  /** Response path, for example `cart.lines.merchandise.product.hasTags`. */
  path: string;
  cost: number;
}

export interface QueryReport {
  kind: "query-report";
  target: string | null;
  cost: number;
  maxCost: number;
  /** Size with comments removed, which is how Shopify counts it. */
  bytes: number;
  maxBytes: number;
  /** Every field that costs something, most expensive first. */
  fields: QueryFieldCost[];
  /** Reasons Shopify would reject the query. Empty means none were found. */
  issues: QueryIssue[];
}

export interface AnalyzeQueryOptions {
  /** Enables the check for fields that only some targets may query. */
  target?: string;
}

/** Selecting any field on these types is free. */
const FREE_PARENTS = new Set([
  "Metafield",
  "MetaobjectField",
  "HasTagResponse",
  "CollectionMembership",
]);

const MEMBERSHIP_FIELDS = new Set([
  "hasAnyTag",
  "hasTags",
  "inAnyCollection",
  "inCollections",
]);

function fieldCost(
  schema: GraphQLSchema,
  parent: GraphQLCompositeType,
  field: GraphQLField<unknown, unknown>,
): number {
  if (FREE_PARENTS.has(parent.name)) return 0;
  if (parent.name === "Metaobject") return field.name === "field" ? 3 : 0;

  const type = getNamedType(field.type);
  if (type.name === "Metafield") return 3;
  if (MEMBERSHIP_FIELDS.has(field.name)) return 3;
  if (parent === schema.getQueryType()) {
    if (field.name === "metaobject") return 1;
    if (field.name === "metaobjects") return 5;
  }
  return isLeafType(type) ? 1 : 0;
}

/** Targets allowed to query a field, or null when every target may. */
function allowedTargets(
  field: GraphQLField<unknown, unknown>,
): string[] | null {
  const only = field.astNode?.directives
    ?.find((directive) => directive.name.value === "restrictTarget")
    ?.arguments?.find((argument) => argument.name.value === "only")?.value;
  if (only?.kind !== Kind.LIST) return null;
  return only.values.flatMap((value) =>
    value.kind === Kind.STRING ? [value.value] : [],
  );
}

export function fragmentsOf(
  document: DocumentNode,
): Map<string, FragmentDefinitionNode> {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }
  return fragments;
}

export function operationOf(
  document: DocumentNode,
): OperationDefinitionNode | undefined {
  return document.definitions.find(
    (definition): definition is OperationDefinitionNode =>
      definition.kind === Kind.OPERATION_DEFINITION,
  );
}

export function fieldOf(
  type: GraphQLNamedType,
  name: string,
): GraphQLField<unknown, unknown> | undefined {
  return isObjectType(type) || isInterfaceType(type)
    ? type.getFields()[name]
    : undefined;
}

/** Byte size of a query once its comments are removed. */
function sizeWithoutComments(source: string): number {
  const lexer = new Lexer(new Source(source));
  let bytes = Buffer.byteLength(source);
  let token = lexer.token;
  while (token.kind !== TokenKind.EOF) {
    // `lookahead` links every token, comments included, through `next`.
    lexer.advance();
    let next = token.next;
    while (next !== null && next !== lexer.token) {
      if (next.kind === TokenKind.COMMENT) {
        bytes -= Buffer.byteLength(source.slice(next.start, next.end));
      }
      next = next.next;
    }
    token = lexer.token;
  }
  return bytes;
}

/** Finds the reasons Shopify would refuse to deploy an input query. */
export function analyzeQuery(
  querySource: string,
  schemaSource: string | GraphQLSchema,
  options: AnalyzeQueryOptions = {},
): QueryReport {
  const report: QueryReport = {
    kind: "query-report",
    target: options.target ?? null,
    cost: 0,
    maxCost: LIMITS.queryCost,
    bytes: 0,
    maxBytes: LIMITS.queryBytes,
    fields: [],
    issues: [],
  };
  const { issues } = report;

  let document: DocumentNode;
  try {
    document = parse(querySource);
  } catch (error) {
    if (!(error instanceof GraphQLError)) throw error;
    report.bytes = Buffer.byteLength(querySource);
    issues.push({ code: "syntax", message: error.message });
    return report;
  }

  const schema =
    typeof schemaSource === "string" ? buildSchema(schemaSource) : schemaSource;

  for (const error of validate(schema, document)) {
    const line = error.locations?.[0]?.line;
    issues.push({
      code: "schema",
      message: error.message + (line === undefined ? "" : ` (line ${line})`),
    });
  }

  visit(document, {
    Directive(node) {
      issues.push({
        code: "directive",
        message: `Directives are not allowed in input queries: @${node.name.value} (line ${node.loc?.startToken.line})`,
      });
    },
    ListValue(node) {
      if (node.values.length > LIMITS.listItems) {
        issues.push({
          code: "list-length",
          message: `A list has ${node.values.length} items, and the maximum is ${LIMITS.listItems} (line ${node.loc?.startToken.line})`,
        });
      }
    },
  });

  const fragments = fragmentsOf(document);
  const restricted = new Set<string>();

  const walk = (
    type: GraphQLCompositeType,
    selectionSet: SelectionSetNode,
    path: string[],
    spreads: string[],
  ): void => {
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FIELD) {
        const field = fieldOf(type, selection.name.value);
        // `__typename` is free. An unknown field is already a schema issue.
        if (field === undefined) continue;

        const fieldPath = [
          ...path,
          selection.alias?.value ?? selection.name.value,
        ];
        const cost = fieldCost(schema, type, field);
        if (cost > 0) {
          report.cost += cost;
          report.fields.push({ path: fieldPath.join("."), cost });
        }

        const targets = allowedTargets(field);
        if (
          options.target !== undefined &&
          targets !== null &&
          !targets.includes(options.target)
        ) {
          restricted.add(
            `${fieldPath.join(".")} can't be queried by ${options.target}, only by ${targets.join(", ")}`,
          );
        }

        const fieldType = getNamedType(field.type);
        if (selection.selectionSet && isCompositeType(fieldType)) {
          walk(fieldType, selection.selectionSet, fieldPath, spreads);
        }
        continue;
      }

      if (selection.kind === Kind.INLINE_FRAGMENT) {
        const condition = selection.typeCondition
          ? schema.getType(selection.typeCondition.name.value)
          : type;
        if (isCompositeType(condition)) {
          walk(condition, selection.selectionSet, path, spreads);
        }
        continue;
      }

      const name = selection.name.value;
      const fragment = fragments.get(name);
      if (fragment === undefined || spreads.includes(name)) continue;
      const condition = schema.getType(fragment.typeCondition.name.value);
      if (isCompositeType(condition)) {
        walk(condition, fragment.selectionSet, path, [...spreads, name]);
      }
    }
  };

  const operation = operationOf(document);
  const queryType = schema.getQueryType();
  if (operation === undefined) {
    issues.push({ code: "schema", message: "The file has no query" });
  } else if (queryType) {
    walk(queryType, operation.selectionSet, [], []);
  }

  for (const message of restricted) {
    issues.push({ code: "restricted-field", message });
  }

  report.fields.sort((a, b) => b.cost - a.cost);
  report.bytes = sizeWithoutComments(querySource);

  if (report.cost > report.maxCost) {
    // Shopify's own wording, so that a search for either error finds the other.
    issues.push({
      code: "cost",
      message: `Query has complexity of ${report.cost}, which exceeds max complexity of ${report.maxCost}`,
    });
  }
  if (report.bytes > report.maxBytes) {
    issues.push({
      code: "size",
      message: `Query is ${report.bytes} bytes without comments, and the maximum is ${report.maxBytes}`,
    });
  }

  return report;
}
