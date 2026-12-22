import { Worker } from 'node:worker_threads';
import type { buildCollection, buildEnvironment } from 'postman-collection-create-core/postman';

export interface Result {
  count: number;
  warnings: string[];
  collection: ReturnType<typeof buildCollection>;
  environment: ReturnType<typeof buildEnvironment>;
}

/** Reads a project folder or OpenAPI file in a separate thread. */
export function generate(workerFile: string, source: string): Promise<Result> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData: source });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Reading the source stopped unexpectedly (code ${code})`)));
  });
}
