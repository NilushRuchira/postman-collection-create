import { parentPort, workerData } from 'node:worker_threads';
import { buildCollection, buildEnvironment, readSource } from 'postman-collection-create-core';

// Reading a project takes seconds of CPU time, which would freeze other extensions
// if it ran in the extension host itself.
const { model, name } = readSource(workerData as string);
parentPort!.postMessage({
  count: model.endpoints.length,
  warnings: model.warnings,
  collection: buildCollection(model, name),
  environment: buildEnvironment(model, name),
});
