'use strict';

window.exportBarzajPdf = (() => {
  const encoder = new TextEncoder();

  function buildPdfFromJpeg(jpegBytes, imgWidth, imgHeight, pageWidth, pageHeight) {
    const parts = [];
    let offset = 0;
    const pushBytes = bytes => {
      parts.push(bytes);
      offset += bytes.length;
    };
    const pushText = text => pushBytes(encoder.encode(text));

    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xff, 0xff, 0xff, 0xff, 0x0a]));

    const offsets = [0];

    offsets.push(offset);
    pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    offsets.push(offset);
    pushText('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

    offsets.push(offset);
    pushText(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
    );

    offsets.push(offset);
    pushText(
      `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushText('\nendstream\nendobj\n');

    const content = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets.push(offset);
    pushText(`5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

    const xrefOffset = offset;
    let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    pushText(xref);
    pushText(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    return new Blob(parts, { type: 'application/pdf' });
  }

  async function exportBarzajPdf(items, asset, progress = () => {}) {
    const visible = items.filter(item => !item.hidden);
    if (!visible.length) throw Error('Añade o muestra al menos una capa para descargar en PDF.');

    const { width, height, canvas } = await window.renderBarzajBoard(visible, asset, progress, {
      collectLayers: false,
      maxDimension: 8192,
      maxTotalPixels: 24_000_000,
      scaleToFit: true
    });

    const jpegBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        blob => blob ? resolve(blob) : reject(Error('No se pudo generar la imagen del PDF.')),
        'image/jpeg',
        0.92
      );
    });
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());

    const ptScale = Math.min(0.75, 14400 / Math.max(width, height));
    const pageWidth = Number((width * ptScale).toFixed(2));
    const pageHeight = Number((height * ptScale).toFixed(2));

    return buildPdfFromJpeg(jpegBytes, canvas.width, canvas.height, pageWidth, pageHeight);
  }

  return exportBarzajPdf;
})();
