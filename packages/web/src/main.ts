import type { ApiModel } from 'postman-collection-create-core/browser';
import { buildCollection, buildEnvironment, fileNameFor } from 'postman-collection-create-core/write';
import { fromDrop, fromFile, fromFolderInput } from './files.js';
import type { Request, Response } from './protocol.js';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const drop = get('drop');
const status = get('status');
const result = get('result');
const nameInput = get<HTMLInputElement>('name');
const baseUrlInput = get<HTMLInputElement>('base-url');

let current: ApiModel | undefined;
let worker: Worker | undefined;
let run = 0;

async function start(reading: Promise<Request>): Promise<void> {
  // Only the latest choice counts when a new one is made while another is being read.
  const id = ++run;
  worker?.terminate();
  result.hidden = true;
  show('Reading files…');
  try {
    const request = await reading;
    if (id !== run) return;
    show(request.kind === 'project' ? `Scanning ${request.files.length} files…` : 'Converting…');
    const response = await convert(request);
    if (id !== run) return;
    if ('error' in response) throw new Error(response.error);
    if (response.model.endpoints.length === 0) throw new Error('No endpoints found. Choose the folder that contains your NestJS app.');
    render(response.name, response.model);
  } catch (error) {
    if (id === run) show((error as Error).message, true);
  }
}

function convert(request: Request): Promise<Response> {
  return new Promise((resolve, reject) => {
    const active = new Worker('worker.js', { type: 'module' });
    worker = active;
    active.onmessage = ({ data }: MessageEvent<Response>) => {
      active.terminate();
      resolve(data);
    };
    active.onerror = (event) => reject(new Error(event.message || 'The scanner could not start'));
    active.postMessage(request);
  });
}

function show(text: string, isError = false): void {
  status.textContent = text;
  status.classList.toggle('error', isError);
}

function render(name: string, model: ApiModel): void {
  current = model;
  nameInput.value = name;
  baseUrlInput.value = model.baseUrl;
  const count = model.endpoints.length;
  show(`Found ${count} ${count === 1 ? 'request' : 'requests'}`);

  const warnings = get('warnings');
  warnings.hidden = model.warnings.length === 0;
  get('warning-count').textContent = `${model.warnings.length} to check`;
  get('warning-list').replaceChildren(...model.warnings.map((text) => element('li', text)));

  const folders = Map.groupBy(model.endpoints, (endpoint) => endpoint.folder);
  get('requests').replaceChildren(
    ...[...folders].map(([folder, endpoints]) => {
      const list = element('ul');
      for (const endpoint of endpoints) {
        const item = element('li');
        const method = element('span', endpoint.method, 'method');
        method.dataset.method = endpoint.method;
        item.append(method, element('code', endpoint.path));
        if (endpoint.auth !== 'none') item.append(element('span', endpoint.auth, 'auth'));
        list.append(item);
      }
      const section = element('section');
      section.append(element('h3', folder), list);
      return section;
    }),
  );
  result.hidden = false;
}

function element(tag: string, text = '', className = ''): HTMLElement {
  const created = document.createElement(tag);
  created.textContent = text;
  created.className = className;
  return created;
}

function download(kind: 'collection' | 'environment'): void {
  if (!current) return;
  const name = nameInput.value.trim() || 'collection';
  const model = { ...current, baseUrl: baseUrlInput.value.trim().replace(/\/+$/, '') || current.baseUrl };
  const content = kind === 'collection' ? buildCollection(model, name) : buildEnvironment(model, name);
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileNameFor(name)}.postman_${kind}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

for (const type of ['dragover', 'dragleave', 'drop']) {
  // On the whole page, so that a missed drop does not open the file instead.
  document.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.toggle('over', type === 'dragover');
  });
}
document.addEventListener('drop', (event) => {
  if (event.dataTransfer) void start(fromDrop(event.dataTransfer.items));
});
for (const [button, input] of [['pick-folder', 'folder'], ['pick-file', 'file']] as const) {
  get(button).addEventListener('click', () => get<HTMLInputElement>(input).click());
}
get<HTMLInputElement>('folder').addEventListener('change', ({ target }) => {
  const input = target as HTMLInputElement;
  if (input.files?.length) void start(fromFolderInput(input.files));
  input.value = '';
});
get<HTMLInputElement>('file').addEventListener('change', ({ target }) => {
  const input = target as HTMLInputElement;
  if (input.files?.[0]) void start(fromFile(input.files[0]));
  input.value = '';
});
get('download-collection').addEventListener('click', () => download('collection'));
get('download-environment').addEventListener('click', () => download('environment'));
