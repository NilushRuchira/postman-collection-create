import { type CallExpression, type ClassDeclaration, type Decorator, Node, type Project, SyntaxKind } from 'ts-morph';
import type { AuthKind } from '../model.js';
import { declarationsOf } from './evaluate.js';

type GuardKind = AuthKind | 'local' | 'unknown';

export interface AuthResult {
  auth: AuthKind;
  /** The endpoint signs in with a username and password in the body. */
  localLogin: boolean;
  unknownGuards: string[];
}

/** Guards that apply to every endpoint. */
export function findGlobalGuards(project: Project): Node[] {
  const guards: Node[] = [];
  for (const file of project.getSourceFiles()) {
    if (file.isInNodeModules()) continue;
    for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (call.getExpression().getText().endsWith('.useGlobalGuards')) guards.push(...call.getArguments());
    }
    for (const object of file.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)) {
      const provide = object.getProperty('provide');
      if (!Node.isPropertyAssignment(provide) || provide.getInitializer()?.getText() !== 'APP_GUARD') continue;
      for (const key of ['useClass', 'useExisting', 'useFactory', 'useValue']) {
        const property = object.getProperty(key);
        const value = Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
        if (value) guards.push(value);
      }
    }
  }
  return guards;
}

export function resolveAuth(
  globalGuards: Node[],
  controller: ClassDeclaration,
  methodDecorators: Decorator[],
): AuthResult {
  const classDecorators = controller.getDecorators();
  const isPublic = [...classDecorators, ...methodDecorators].some(marksPublic);
  const kinds = methodDecorators.flatMap(decoratorAuth);
  // A public marker cancels inherited guards, but not guards on the method itself.
  if (!isPublic) {
    kinds.push(...classDecorators.flatMap(decoratorAuth), ...globalGuards.map(classify));
  }
  const auth = (['bearer', 'basic', 'apikey'] as const).find((kind) => kinds.some((k) => k.kind === kind));
  return {
    auth: auth ?? 'none',
    localLogin: !auth && kinds.some((k) => k.kind === 'local'),
    unknownGuards: kinds.filter((k) => k.kind === 'unknown').map((k) => k.name),
  };
}

function decoratorAuth(decorator: Decorator): { kind: GuardKind; name: string }[] {
  const name = decorator.getName();
  if (name === 'UseGuards') return decorator.getArguments().map(classify);
  if (name === 'ApiBearerAuth') return [{ kind: 'bearer', name }];
  if (name === 'ApiBasicAuth') return [{ kind: 'basic', name }];
  // Project decorators such as @Auth() often wrap UseGuards with applyDecorators.
  return customDeclarations(decorator).flatMap((declaration) =>
    declaration
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter((call: CallExpression) => call.getExpression().getText() === 'UseGuards')
      .flatMap((call) => call.getArguments().map(classify)),
  );
}

function marksPublic(decorator: Decorator): boolean {
  if (/^((is|allow)?public|publicroute|skipauth|noauth|allowanonymous|anonymous)$/i.test(decorator.getName())) {
    return true;
  }
  const setsPublic = /SetMetadata\(\s*['"\w.]*public/i;
  return (
    setsPublic.test(decorator.getText()) ||
    customDeclarations(decorator).some((declaration) => setsPublic.test(declaration.getText()))
  );
}

function customDeclarations(decorator: Decorator): Node[] {
  return declarationsOf(decorator.getNameNode()).filter(
    (declaration) => !declaration.getSourceFile().isInNodeModules() && !Node.isImportSpecifier(declaration),
  );
}

function classify(guard: Node): { kind: GuardKind; name: string } {
  const target = Node.isNewExpression(guard) ? guard.getExpression() : guard;
  const base = declarationsOf(target).find(Node.isClassDeclaration)?.getExtends()?.getText() ?? '';
  const text = `${target.getText()} ${base}`;
  const kind: GuardKind = /local(auth|guard)|['"]local['"]/i.test(text)
    ? 'local'
    : /api[-_]?key/i.test(text)
      ? 'apikey'
      : /basic/i.test(text)
        ? 'basic'
        : /auth|jwt|bearer|token|passport/i.test(text)
          ? 'bearer'
          : 'unknown';
  return { kind, name: target.getText() };
}
