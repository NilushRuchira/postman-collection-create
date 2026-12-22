import { type ApiModel, readOpenApi, scanSources } from 'postman-collection-create-core/browser';
import type { Request, Response } from './protocol.js';

const scope = self as unknown as { onmessage: (event: MessageEvent<Request>) => void; postMessage(data: Response): void };

scope.onmessage = ({ data }) => {
  try {
    const model: ApiModel = data.kind === 'project' ? scanSources(data.files) : readOpenApi(data.text);
    scope.postMessage({ name: model.title ?? data.name, model });
  } catch (error) {
    scope.postMessage({ error: (error as Error).message });
  }
};
