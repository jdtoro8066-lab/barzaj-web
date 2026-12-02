'use strict';

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('barzaj-web', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('board');
    request.result.createObjectStore('files');
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transact(store, mode, operation) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = operation(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || Error('No se pudo guardar en el navegador.'));
  });
}

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/avif']);

async function storeFile(file) {
  const id = crypto.randomUUID();
  await transact('files', 'readwrite', files => files.put(file, id));
  return { id, name: file.name, preview: imageTypes.has(file.type) ? id : '' };
}

function projectAsset(id) {
  return /^escenarios\/[\w-]+\.png$/.test(id);
}

function readFile(id) {
  return transact('files', 'readonly', files => files.get(id));
}

function selectFiles(imagesOnly) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !imagesOnly;
    if (imagesOnly) input.accept = [...imageTypes].join(',');
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

// Open the file picker in the click event, before the shared renderer yields.
let selection;
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button?.id === 'import' || button?.dataset.browserPreview === 'true') {
    selection = selectFiles(button.id !== 'import');
  }
}, true);

let sessionKey = '';

async function callProvider(endpoint, route, body, authorize = false) {
  const base = new URL(endpoint);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.username || base.password || base.search || base.hash ||
      !(base.protocol === 'https:' || (local && base.protocol === 'http:'))) {
    throw Error('Usa HTTPS o una dirección local de Ollama.');
  }
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (authorize && sessionKey) headers.Authorization = 'Bearer ' + sessionKey;
  let response;
  try {
    response = await fetch(base.href.replace(/\/$/, '') + route, {
      headers,
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(local ? 300000 : 120000)
    });
  } catch {
    throw Error('No se pudo conectar. Comprueba la URL y que el proveedor permita solicitudes desde este sitio (CORS).');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Error(data?.error?.message || 'El proveedor respondió con código ' + response.status + '.');
  return data;
}

async function ask(settings, messages, image) {
  if (!image) {
    const data = await callProvider(settings.endpoint, '/chat/completions', {
      model: settings.model, messages
    }, true);
    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string') throw Error('El proveedor devolvió una respuesta incompatible.');
    return reply;
  }
  const data = await callProvider(settings.endpoint, '/images/generations', {
    model: settings.imageModel, prompt: messages[0].content, n: 1
  }, true);
  const encoded = data?.data?.[0]?.b64_json;
  if (!encoded) throw Error('La API debe devolver la imagen como b64_json.');
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  return storeFile(new File([bytes], 'Imagen generada.png', { type: 'image/png' }));
}

window.desktop = {
  'store-file': storeFile,
  load: () => transact('board', 'readonly', board => board.get('current')),
  save: state => {
    const snapshot = structuredClone(state);
    return transact('board', 'readwrite', board => board.put(snapshot, 'current'));
  },
  import: async imagesOnly => {
    const chosen = selection || selectFiles(imagesOnly);
    selection = undefined;
    const outcomes = await Promise.allSettled((await chosen).map(storeFile));
    return {
      files: outcomes.filter(result => result.status === 'fulfilled').map(result => result.value),
      errors: outcomes.filter(result => result.status === 'rejected').map(result => result.reason.message)
    };
  },
  'asset-blob': async id => {
    if (!projectAsset(id)) {
      const file = await readFile(id);
      if (file) return file;
    } else {
      const response = await fetch(id);
      if (response.ok) return response.blob();
    }
    throw Error('No se encontró un archivo original del tablero.');
  },
  'asset-url': async id => projectAsset(id) ? id : URL.createObjectURL(await readFile(id)),
  download: async (id, name) => {
    const bundled = projectAsset(id);
    const url = bundled ? id : URL.createObjectURL(await readFile(id));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    if (!bundled) setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
  key: key => { sessionKey = String(key).trim(); },
  ai: ask,
  'ollama-models': async endpoint => {
    const data = await callProvider(new URL(endpoint).origin, '/api/tags');
    return data.models.map(model => model.name);
  },
  'ollama-warm': async (endpoint, model) => {
    const data = await callProvider(new URL(endpoint).origin, '/api/generate', { model, stream: false, keep_alive: '15m' });
    return data?.done === true;
  },
  'copy-text': text => navigator.clipboard.writeText(text),
  'read-text': () => navigator.clipboard.readText(),
  reference: async (settings, id, brief) => {
    const file = projectAsset(id) ? await fetch(id).then(response => response.ok ? response.blob() : null) : await readFile(id);
    if (!file || !imageTypes.has(file.type) || file.size > 20_000_000) {
      throw Error('Selecciona una imagen de hasta 20 MB.');
    }
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    return ask(settings, [{ role: 'user', content: [
      { type: 'text', text: 'Redacta una instrucción en español conservando la paleta, el estilo y los rasgos visibles de la referencia. Cambio solicitado: ' + brief },
      { type: 'image_url', image_url: { url } }
    ] }], false);
  }
};
