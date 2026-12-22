import { Node, SyntaxKind } from 'ts-morph';

/** Stands in for NestJS's VERSION_NEUTRAL, which is a symbol at runtime. */
export const VERSION_NEUTRAL = Symbol('VERSION_NEUTRAL');

/** Declarations an identifier or property access refers to, following imports. */
export function declarationsOf(node: Node): Node[] {
  const symbol = node.getSymbol();
  return (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations() ?? [];
}

/**
 * Works out the value of an expression without running it. Returns undefined
 * when the value is not known statically.
 */
export function evaluate(node: Node | undefined, depth = 0): unknown {
  if (!node || depth > 20) return undefined;
  const next = (n: Node | undefined) => evaluate(n, depth + 1);

  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return node.getLiteralValue();
  }
  if (Node.isNumericLiteral(node)) return node.getLiteralValue();
  if (Node.isTrueLiteral(node)) return true;
  if (Node.isFalseLiteral(node)) return false;
  if (Node.isNullLiteral(node)) return null;
  if (
    Node.isAsExpression(node) ||
    Node.isSatisfiesExpression(node) ||
    Node.isParenthesizedExpression(node)
  ) {
    return next(node.getExpression());
  }
  if (Node.isPrefixUnaryExpression(node) && node.getOperatorToken() === SyntaxKind.MinusToken) {
    const value = next(node.getOperand());
    return typeof value === 'number' ? -value : undefined;
  }
  if (Node.isTemplateExpression(node)) {
    let text = node.getHead().getLiteralText();
    for (const span of node.getTemplateSpans()) {
      const value = next(span.getExpression());
      if (typeof value !== 'string' && typeof value !== 'number') return undefined;
      text += value + span.getLiteral().getLiteralText();
    }
    return text;
  }
  if (Node.isBinaryExpression(node) && node.getOperatorToken().getText() === '+') {
    const left = next(node.getLeft());
    const right = next(node.getRight());
    return typeof left === 'string' && typeof right === 'string' ? left + right : undefined;
  }
  if (Node.isArrayLiteralExpression(node)) return node.getElements().map(next);
  if (Node.isObjectLiteralExpression(node)) {
    const result: Record<string, unknown> = {};
    for (const property of node.getProperties()) {
      if (Node.isPropertyAssignment(property)) {
        const nameNode = property.getNameNode();
        const key = Node.isStringLiteral(nameNode) ? nameNode.getLiteralValue() : property.getName();
        result[key] = next(property.getInitializer());
      }
    }
    return result;
  }
  if (Node.isIdentifier(node) || Node.isPropertyAccessExpression(node)) {
    if (node.getText().endsWith('VERSION_NEUTRAL')) return VERSION_NEUTRAL;
    for (const declaration of declarationsOf(node)) {
      if (Node.isEnumMember(declaration)) return declaration.getValue();
      if (Node.isVariableDeclaration(declaration)) {
        const isConst = declaration.getVariableStatement()?.getDeclarationKind() === 'const';
        return isConst ? next(declaration.getInitializer()) : undefined;
      }
      if (Node.isPropertyAssignment(declaration)) return next(declaration.getInitializer());
      if (Node.isPropertyDeclaration(declaration) && declaration.isStatic()) {
        return next(declaration.getInitializer());
      }
    }
  }
  return undefined;
}
