import {
  type ClassDeclaration,
  type Decorator,
  Node,
  type PropertyDeclaration,
  type Symbol as MorphSymbol,
  type Type,
} from 'ts-morph';
import { declarationsOf, evaluate } from './evaluate.js';

const SAMPLE_DATE = '2026-01-01T00:00:00.000Z';
const SAMPLE_UUID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const MAX_DEPTH = 8;

export interface ExampleField {
  name: string;
  value: unknown;
  optional: boolean;
}

interface ClassField {
  property: PropertyDeclaration;
  optional: boolean;
}

/** Example value for a type. `name` is the property or parameter that holds it. */
export function exampleForType(type: Type, at: Node, name = ''): unknown {
  return build(type, at, name, [], []);
}

/** Example fields for an object type, or undefined when it is not an object with known fields. */
export function fieldsOfType(type: Type, at: Node): ExampleField[] | undefined {
  const target = type.getNonNullableType();
  return isPlainObject(target) ? objectFields(target, at, []) : undefined;
}

function build(type: Type, at: Node, name: string, decorators: Decorator[], stack: Type[]): unknown {
  const target = type.getNonNullableType();
  if (target.isArray() || target.isReadonlyArray()) {
    const explicit = explicitExample(decorators);
    if (Array.isArray(explicit)) return explicit;
    const element = target.getArrayElementType();
    if (!element || stack.includes(element.getNonNullableType())) return [];
    return [build(element, at, name, decorators, stack)];
  }

  const decorated = fromDecorators(target, name, decorators);
  if (decorated !== undefined) return decorated;

  if (target.isAny() || target.isUnknown()) return null;
  if (target.isBoolean()) return true;
  if (target.isLiteral() && !target.isEnum()) return literalValue(target);
  if (target.isEnum()) {
    const declaration = target.getSymbol()?.getDeclarations().find(Node.isEnumDeclaration);
    return declaration?.getMembers()[0]?.getValue() ?? null;
  }
  if (target.isString() || target.isTemplateLiteral()) return stringFor(name);
  if (target.isNumber()) return 1;
  if (target.isBigInt()) return '1';
  if (target.isTuple()) {
    return target.getTupleElements().map((element) => build(element, at, name, [], stack));
  }
  if (target.isUnion()) {
    const first = target.getUnionTypes()[0];
    return first ? build(first, at, name, decorators, stack) : null;
  }
  if (target.getSymbol()?.getName() === 'Date') return SAMPLE_DATE;
  if (isPlainObject(target)) {
    if (stack.includes(target) || stack.length >= MAX_DEPTH) return {};
    const fields = objectFields(target, at, [...stack, target]);
    return Object.fromEntries(fields.map((field) => [field.name, field.value]));
  }
  return null;
}

function isPlainObject(type: Type): boolean {
  if (type.isArray() || type.isTuple() || type.getCallSignatures().length > 0) return false;
  if (type.getSymbol()?.getName() === 'Date') return false;
  return type.isObject() || type.isIntersection();
}

function objectFields(type: Type, at: Node, stack: Type[]): ExampleField[] {
  const classDeclaration = type.getSymbol()?.getDeclarations().find(Node.isClassDeclaration);
  if (classDeclaration && type.getTypeArguments().length === 0) {
    return [...classFields(classDeclaration)].map(([name, { property, optional }]) => ({
      name,
      optional,
      value: build(property.getType(), property, name, property.getDecorators(), stack),
    }));
  }
  return type
    .getProperties()
    .filter((symbol) => !isMethod(symbol, at))
    .map((symbol) => {
      const declaration = symbol.getDeclarations()[0];
      const decorators = Node.isPropertyDeclaration(declaration) ? declaration.getDecorators() : [];
      return {
        name: symbol.getName(),
        optional: symbol.isOptional(),
        value: build(symbol.getTypeAtLocation(at), at, symbol.getName(), decorators, stack),
      };
    });
}

function isMethod(symbol: MorphSymbol, at: Node): boolean {
  return symbol.getTypeAtLocation(at).getCallSignatures().length > 0;
}

/**
 * Fields of a DTO class, including inherited ones. PartialType, PickType, OmitType
 * and IntersectionType are read from source, so they work without node_modules and
 * keep the validation decorators of the original class.
 */
function classFields(declaration: ClassDeclaration, seen: Node[] = []): Map<string, ClassField> {
  if (seen.includes(declaration)) return new Map();
  const base = declaration.getExtends()?.getExpression();
  const fields = base ? fieldsOfBase(base, [...seen, declaration]) : new Map<string, ClassField>();
  for (const property of declaration.getInstanceProperties()) {
    if (!Node.isPropertyDeclaration(property)) continue;
    if (property.getScope() !== 'public' || property.getType().getCallSignatures().length > 0) continue;
    const optional =
      property.hasQuestionToken() ||
      property.hasInitializer() ||
      property.getDecorators().some((d) => ['IsOptional', 'ApiPropertyOptional'].includes(d.getName()));
    fields.set(property.getName(), { property, optional });
  }
  return fields;
}

function fieldsOfBase(node: Node, seen: Node[]): Map<string, ClassField> {
  if (!Node.isCallExpression(node)) {
    const declaration = declarationsOf(node).find(Node.isClassDeclaration);
    return declaration ? classFields(declaration, seen) : new Map();
  }
  const [first, second] = node.getArguments();
  if (!first) return new Map();
  const helper = node.getExpression().getText();
  if (helper === 'IntersectionType') {
    return new Map(node.getArguments().flatMap((argument) => [...fieldsOfBase(argument, seen)]));
  }
  const fields = [...fieldsOfBase(first, seen)];
  if (helper === 'PartialType') {
    return new Map(fields.map(([name, field]) => [name, { ...field, optional: true }]));
  }
  if (helper === 'PickType' || helper === 'OmitType') {
    const names = evaluate(second);
    const listed = Array.isArray(names) ? names : [];
    return new Map(fields.filter(([name]) => listed.includes(name) === (helper === 'PickType')));
  }
  return new Map();
}

function argument(decorators: Decorator[], name: string, index = 0): unknown {
  return evaluate(decorators.find((d) => d.getName() === name)?.getArguments()[index]);
}

/** Value given by the developer in a Swagger decorator. */
function explicitExample(decorators: Decorator[]): unknown {
  for (const name of ['ApiProperty', 'ApiPropertyOptional']) {
    const options = argument(decorators, name) as Record<string, unknown> | undefined;
    const value = options?.example ?? options?.default;
    if (value !== undefined) return value;
  }
  return undefined;
}

function fromDecorators(type: Type, name: string, decorators: Decorator[]): unknown {
  if (decorators.length === 0) return undefined;
  const has = (...names: string[]) => decorators.some((d) => names.includes(d.getName()));

  const explicit = explicitExample(decorators);
  if (explicit !== undefined) return explicit;

  const allowed = argument(decorators, 'IsIn');
  if (Array.isArray(allowed) && allowed[0] !== undefined) return allowed[0];

  const enumNode = decorators.find((d) => d.getName() === 'IsEnum')?.getArguments()[0];
  if (enumNode) {
    const declaration = declarationsOf(enumNode).find(Node.isEnumDeclaration);
    const value =
      declaration?.getMembers()[0]?.getValue() ??
      Object.values((evaluate(enumNode) as object | undefined) ?? {})[0];
    if (value !== undefined) return value;
  }

  if (has('IsEmail')) return 'user@example.com';
  if (has('IsUUID')) return SAMPLE_UUID;
  if (has('IsMongoId')) return '507f1f77bcf86cd799439011';
  if (has('IsUrl')) return 'https://example.com';
  if (has('IsDateString', 'IsISO8601', 'IsDate')) return SAMPLE_DATE;
  if (has('IsPhoneNumber', 'IsMobilePhone')) return '+14155552671';
  if (has('IsNumberString')) return '1';
  if (type.isBoolean() || has('IsBoolean')) return true;

  if (type.isNumber() || has('IsInt', 'IsNumber')) {
    const min = argument(decorators, 'Min');
    const max = argument(decorators, 'Max');
    if (typeof min === 'number') return Math.max(min, typeof max === 'number' && max < 1 ? min : 1);
    return typeof max === 'number' && max < 1 ? max : 1;
  }

  if (type.isString() || has('IsString')) {
    const min = argument(decorators, 'MinLength') ?? argument(decorators, 'Length');
    const max = argument(decorators, 'MaxLength') ?? argument(decorators, 'Length', 1);
    let text = stringFor(name);
    if (typeof min === 'number' && text.length < min) text = text.padEnd(min, text);
    return typeof max === 'number' ? text.slice(0, max) : text;
  }
  return undefined;
}

function literalValue(type: Type): unknown {
  if (type.isBooleanLiteral()) return type.getText() === 'true';
  const value = type.getLiteralValue();
  return typeof value === 'object' ? null : value;
}

function stringFor(name: string): string {
  if (/email/i.test(name)) return 'user@example.com';
  if (/password/i.test(name)) return 'Password123!';
  if (/phone|mobile/i.test(name)) return '+14155552671';
  if (/ur[il]$/i.test(name)) return 'https://example.com';
  if (/uuid|guid/i.test(name)) return SAMPLE_UUID;
  if (/(date|At)$/.test(name)) return SAMPLE_DATE;
  return 'string';
}
