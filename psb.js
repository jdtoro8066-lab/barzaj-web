'use strict';

const { exportBarzajPsb, renderBarzajBoard } = (() => {
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

  function drawLabel(ctx, text, x, y, width) {
    if (width <= 0) return;
    let label = text;
    if (ctx.measureText(label).width > width) {
      while (label && ctx.measureText(label + '…').width > width) label = label.slice(0, -1);
      label += '…';
    }
    ctx.fillText(label, x, y);
  }

  function card(ctx, item, w, h) {
    ctx.save();
    const section = item.kind === 'section';
    ctx.beginPath();
    ctx.roundRect(1, 1, Math.max(0, w - 2), Math.max(0, h - 2), 9);
    ctx.clip();
    ctx.fillStyle = section ? '#79528a22' : '#2c2333';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#392c43';
    ctx.fillRect(0, 0, w, 40);
    ctx.strokeStyle = section ? '#79528a' : '#5a4765';
    ctx.setLineDash(section ? [5, 4] : []);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = section ? '#edd7f8' : '#f4ecf6';
    ctx.font = '700 14px system-ui';
    drawLabel(ctx, item.name, 11, 25, w - 22);
    if (item.kind === 'note') {
      ctx.font = '14px system-ui';
      ctx.fillStyle = '#bfb0c7';
      let y = 63;
      for (const line of (item.body || '').split('\n')) {
        let row = '';
        for (const part of line.match(/\S+\s*|\s+/g) || []) {
          if (row && ctx.measureText(row + part).width > w - 22) {
            ctx.fillText(row.trimEnd(), 11, y);
            y += 19;
            row = '';
          }
          for (const character of part) {
            if (row && ctx.measureText(row + character).width > w - 22) {
              ctx.fillText(row, 11, y);
              y += 19;
              row = '';
            }
            row += character;
          }
        }
        if (y <= h + 19) ctx.fillText(row.trimEnd(), 11, y);
        y += 19;
        if (y > h + 19) break;
      }
    }
    if (item.kind === 'file' && !item.preview) {
      ctx.font = '24px Georgia';
      ctx.fillStyle = '#e9bf89';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((item.original || '').split('.').pop().toUpperCase(), w / 2, (h + 40) / 2, Math.max(1, w - 22));
    }
    ctx.restore();
  }

  async function readImage(url, name) {
    const image = new Image();
    image.src = await url;
    try {
      await image.decode();
      return image;
    } catch {
      throw Error('No se pudo leer la imagen de «' + name + '».');
    }
  }

  const imageFormats = {
    png: 'PNGf', jpg: 'JPEG', jpeg: 'JPEG', webp: 'WEBP',
    gif: 'GIFf', bmp: 'BMPf', avif: 'AVIF', psd: '8BPS', psb: '8BPB'
  };

  async function embeddedImage(item, asset) {
    if (item.kind !== 'file') return null;
    const extension = (item.original || '').split('.').pop().toLowerCase();
    const type = imageFormats[extension];
    if (!type && !item.preview) return null;

    const original = type ? await asset(item.asset) : await asset(item.preview);
    const data = new Uint8Array(await original.arrayBuffer());
    const isPhotoshop = extension === 'psd' || extension === 'psb';
    let image;
    let width;
    let height;
    if (isPhotoshop) {
      if (data.length < 26 || String.fromCharCode(...data.subarray(0, 4)) !== '8BPS') {
        throw Error('El archivo de Photoshop de «' + item.name + '» no se pudo leer.');
      }
      const header = new DataView(data.buffer);
      width = header.getUint32(18);
      height = header.getUint32(14);
      if (item.preview) {
        image = await decodeBlob(await asset(item.preview), item.name);
      } else {
        if (width * height > 24_000_000) {
          throw Error('Adjunta una vista previa a «' + item.name + '» para exportar su original como objeto inteligente.');
        }
        image = window.agPsd.readPsd(data, { skipLayerImageData: true, skipThumbnail: true,
          skipLinkedFilesData: true }).canvas;
        if (!image) throw Error('Adjunta una vista previa a «' + item.name + '».');
      }
    } else {
      image = await decodeBlob(original, item.name);
      width = image.naturalWidth;
      height = image.naturalHeight;
    }

    const name = type ? item.original : (original.name || item.name + '.png');
    const previewType = { 'image/png': 'PNGf', 'image/jpeg': 'JPEG', 'image/webp': 'WEBP',
      'image/gif': 'GIFf', 'image/bmp': 'BMPf', 'image/avif': 'AVIF' }[original.type];
    return { image, width, height, file: { id: crypto.randomUUID(), name,
      type: type || previewType, data } };
  }

  async function decodeBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    try {
      return await readImage(url, name);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function renderBarzajBoard(items, asset, progress = () => {}, options = {}) {
    const {
      collectLayers = false,
      maxDimension = 16384,
      maxTotalPixels = 36_000_000,
      scaleToFit = false
    } = options;

    if (!items.length) throw Error('Añade al menos una capa para exportar el tablero.');
    const bounds = items.reduce((box, item) => ({
      left: Math.min(box.left, Math.floor(item.x) - 16),
      top: Math.min(box.top, Math.floor(item.y) - 16),
      right: Math.max(box.right, Math.ceil(item.x + item.w) + 16),
      bottom: Math.max(box.bottom, Math.ceil(item.y + item.h) + 16)
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    const largest = items.reduce((total, item) => total + Math.ceil(item.w) * Math.ceil(item.h), 0);

    let scale = 1;
    if (scaleToFit) {
      if (!Number.isFinite(width + height) || width <= 0 || height <= 0 || items.length > 16000) {
        throw Error('El tablero supera el tamaño que el navegador puede exportar de una sola vez.');
      }
      scale = Math.min(
        1,
        maxDimension / width,
        maxDimension / height,
        Math.sqrt(maxTotalPixels / (width * height))
      );
    } else if (!Number.isFinite(width + height + largest) || width > maxDimension || height > maxDimension ||
        width * height + largest > maxTotalPixels || items.length > 16000) {
      throw Error('El tablero supera el tamaño que el navegador puede exportar de una sola vez.');
    }

    const composite = canvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const merged = composite.getContext('2d', { willReadFrequently: collectLayers });
    if (scale !== 1) merged.scale(scale, scale);

    const drawBackground = ctx => {
      ctx.fillStyle = '#171419';
      ctx.fillRect(0, 0, width, height);
      const tile = canvas(24, 24).getContext('2d');
      tile.fillStyle = '#49394b';
      tile.beginPath();
      tile.arc(1, 1, 1, 0, Math.PI * 2);
      tile.fill();
      ctx.save();
      ctx.translate(-bounds.left, -bounds.top);
      ctx.fillStyle = ctx.createPattern(tile.canvas, 'repeat');
      ctx.fillRect(bounds.left, bounds.top, width, height);
      ctx.restore();
    };

    const children = [];
    const linkedFiles = [];
    if (collectLayers) {
      const background = canvas(width, height);
      drawBackground(background.getContext('2d', { willReadFrequently: true }));
      merged.drawImage(background, 0, 0);
      children.push({ name: 'Fondo del tablero', left: 0, top: 0, canvas: background });
    } else {
      drawBackground(merged);
    }

    function add(layer) {
      if (!layer.hidden) merged.drawImage(layer.canvas, layer.left, layer.top);
      if (collectLayers) children.push(layer);
    }

    for (const [i, item] of items.entries()) {
      progress(i, items.length);
      const left = Math.floor(item.x) - bounds.left;
      const top = Math.floor(item.y) - bounds.top;
      const w = Math.max(1, Math.round(item.w));
      const h = Math.max(1, Math.round(item.h));
      const source = await embeddedImage(item, asset);
      if (!item.joined || !source) {
        const frame = canvas(w, h);
        card(frame.getContext('2d', { willReadFrequently: collectLayers }), item, w, h);
        add({ name: source ? item.name + ' · Tarjeta' : item.name,
          left, top, hidden: item.hidden, canvas: frame });
      }
      if (source) {
        const rotation = ((item.rotation || 0) % 360 + 360) % 360;
        const quarter = rotation === 90 || rotation === 270;
        const srcW = quarter ? source.height : source.width;
        const srcH = quarter ? source.width : source.height;
        const fit = Math.min(Math.max(1, w - 2) / srcW, Math.max(1, h - 42) / srcH);
        const iw = item.joined ? w : Math.max(1, Math.round(srcW * fit));
        const ih = item.joined ? h : Math.max(1, Math.round(srcH * fit));
        const x = left + Math.floor((w - iw) / 2);
        const y = item.joined ? top : top + Math.min(h - ih, 40 + Math.floor((h - 40 - ih) / 2));
        const placedX = item.joined ? item.x - bounds.left : x;
        const placedY = item.joined ? item.y - bounds.top : y;
        const proxy = canvas(iw, ih);
        const ctx = proxy.getContext('2d', { willReadFrequently: collectLayers });
        ctx.imageSmoothingQuality = 'high';
        if (rotation) {
          ctx.translate(iw / 2, ih / 2);
          ctx.rotate(rotation * Math.PI / 180);
          const drawW = quarter ? ih : iw;
          const drawH = quarter ? iw : ih;
          ctx.drawImage(source.image, -drawW / 2, -drawH / 2, drawW, drawH);
        } else {
          ctx.drawImage(source.image, 0, 0, iw, ih);
        }
        const layer = { name: item.name, left: x, top: y, canvas: proxy, hidden: item.hidden };
        if (collectLayers) {
          const corners = [
            [placedX, placedY],
            [placedX + iw, placedY],
            [placedX + iw, placedY + ih],
            [placedX, placedY + ih]
          ];
          const shifted = rotation === 90 ? [corners[1], corners[2], corners[3], corners[0]]
            : rotation === 180 ? [corners[2], corners[3], corners[0], corners[1]]
            : rotation === 270 ? [corners[3], corners[0], corners[1], corners[2]]
            : corners;
          layer.placedLayer = { id: source.file.id, type: 'raster', width: source.width, height: source.height,
            transform: shifted.flat() };
          linkedFiles.push(source.file);
        }
        add(layer);
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }

    progress(items.length, items.length);
    await new Promise(resolve => setTimeout(resolve, 0));
    return { width, height, canvas: composite, children, linkedFiles };
  }

  async function exportBarzajPsb(items, asset, progress = () => {}) {
    const { width, height, canvas: composite, children, linkedFiles } = await renderBarzajBoard(
      items, asset, progress, { collectLayers: true }
    );
    const bytes = window.agPsd.writePsdUint8Array({ width, height, canvas: composite, children, linkedFiles },
      { psb: true });
    return new Blob([bytes], { type: 'application/octet-stream' });
  }
  return { exportBarzajPsb, renderBarzajBoard };
})();
window.exportBarzajPsb = exportBarzajPsb;
window.renderBarzajBoard = renderBarzajBoard;
