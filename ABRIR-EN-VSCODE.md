# Barzaj Web en Visual Studio Code

1. Extrae el ZIP completo y abre la carpeta Barzaj-Web en Visual Studio Code con Archivo > Abrir carpeta.
2. En Terminal > Nueva terminal, ejecuta en Windows:

   py -m http.server 8000 --bind 127.0.0.1

   En macOS o Linux, usa python3 en lugar de py. El comando requiere Python 3.
3. Abre http://localhost:8000 y recarga la página después de guardar cambios.
4. Detén el servidor con Ctrl+C.

## Archivos

- index.html: interfaz.
- style.css: estilos.
- board.js: tablero y capas.
- browser.js: guardado y archivos del navegador.
- psb.js: exportación con objetos inteligentes.
- escenarios.json y escenarios/: distribución y originales incluidos.

El tablero local tiene su propio almacenamiento en el navegador. Empieza con los escenarios incluidos. Los cambios y archivos importados en la página publicada viven en el almacenamiento de esa página.
