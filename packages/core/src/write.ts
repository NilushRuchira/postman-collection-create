// Entry point without the scanner or a file system, for pages that only build documents.
export { buildCollection, buildEnvironment } from './postman/write.js';
export { fileNameFor } from './shared.js';
