'use strict';

window.improveBarzajImage = async function (source, factor, onProgress) {
  if (![1, 2, 4].includes(factor)) throw Error('Elige una escala válida.');
  const bitmap = await createImageBitmap(source);
  const {width, height} = bitmap;
  const input = document.createElement('canvas');
  input.width = width;
  input.height = height;
  try {
    if (width * height > 5_000_000 || width * height * factor ** 2 > 24_000_000 ||
        Math.max(width, height) * factor > 8192) {
      throw Error('La imagen es demasiado grande para este modo. Elige un factor menor o usa una imagen más pequeña.');
    }
    input.getContext('2d').drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  const original = input.getContext('2d').getImageData(0, 0, width, height);
  const pixels = original.data.slice();
  const engine = new Worker('nextgenup/worker.js');
  let timeout;
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(Error('La mejora superó el tiempo máximo. Prueba con una imagen más pequeña.')), 15 * 60_000);
      engine.onerror = () => reject(Error('El motor de NextGenUp no se pudo iniciar en este navegador.'));
      engine.onmessage = ({data}) => {
        if (data.type === 'ready') {
          engine.postMessage({type:'frame', pixels:pixels.buffer, width, height}, [pixels.buffer]);
        } else if (data.type === 'tileProgress') {
          onProgress(Math.round(100 * data.done / data.total));
        } else if (data.type === 'frameResult') {
          resolve(data);
        } else if (data.type === 'error') {
          reject(Error(data.message || 'NextGenUp no pudo completar la mejora.'));
        }
      };
      engine.postMessage({type:'init', modelPath:'https://huggingface.co/OwlMaster/AllFilesRope/resolve/main/realesr-general-x4v3.onnx'});
    });
  } finally {
    clearTimeout(timeout);
    engine.terminate();
  }

  const full = document.createElement('canvas');
  full.width = result.width;
  full.height = result.height;
  const fullContext = full.getContext('2d');
  fullContext.putImageData(new ImageData(new Uint8ClampedArray(result.pixels), result.width, result.height), 0, 0);

  const output = document.createElement('canvas');
  output.width = width * factor;
  output.height = height * factor;
  const ctx = output.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, 0, 0, output.width, output.height);
  full.width = 0;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(input, 0, 0, output.width, output.height);
  ctx.globalCompositeOperation = 'source-over';
  input.width = 0;
  return new Promise((resolve, reject) => output.toBlob(
    blob => blob ? resolve(blob) : reject(Error('No se pudo guardar el PNG.')), 'image/png'
  ));
};
