const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

app.commandLine.appendSwitch('enable-web-bluetooth');
app.commandLine.appendSwitch('enable-features', 'WebBluetooth,WebBluetoothNewPermissionsBackend');

const MAX_SAVE_FILE_BYTES = 50 * 1024 * 1024; // 50 MB
const ALLOWED_NAVIGATION_HOSTS = new Set(['taurus-cbd59.firebaseapp.com']);
const ALLOWED_EXTERNAL_HOSTS = new Set(['wa.me']);

let mainWindow = null;
let bleSelectCallback = null;
let bleScanTimeout = null;

function limpiarSeleccionBlePendiente(cancelar = false) {
  if (bleScanTimeout) {
    clearTimeout(bleScanTimeout);
    bleScanTimeout = null;
  }
  if (cancelar && typeof bleSelectCallback === 'function') {
    const cb = bleSelectCallback;
    bleSelectCallback = null;
    try { cb(''); } catch (e) {}
  } else if (!cancelar) {
    bleSelectCallback = null;
  }
}

function sanitizarNombreArchivo(nombreSugerido, extFinal) {
  const base = path.basename(String(nombreSugerido || 'reporte-taurus'))
    .replace(/[^a-zA-Z0-9_\-.]/g, '_')
    .replace(/\.(pdf|xlsx|csv)$/i, '')
    .slice(0, 120);
  const limpio = base || 'reporte-taurus';
  return `${limpio}.${extFinal}`;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: "Taurus Track Pro",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  if (mainWindow.webContents.session && typeof mainWindow.webContents.session.setBluetoothPairingHandler === 'function') {
    mainWindow.webContents.session.setBluetoothPairingHandler((details, callback) => {
      if (details && (details.pairingKind === 'confirm' || details.pairingKind === 'confirmPin')) {
        callback({ confirmed: true });
      } else {
        callback({ confirmed: false });
      }
    });
  }

  if (mainWindow.webContents.session) {
    mainWindow.webContents.session.on('will-download', (event, item) => {
      const rawName = item.getFilename() || `Reporte_Taurus_${new Date().toISOString().slice(0, 10)}.pdf`;
      const extMatch = path.extname(rawName).toLowerCase().replace('.', '');
      const extFinal = ['pdf', 'xlsx', 'csv'].includes(extMatch) ? extMatch : 'pdf';
      const fileName = sanitizarNombreArchivo(rawName, extFinal);
      const downloadsDir = app.getPath('downloads');
      item.setSaveDialogOptions({
        title: "Guardar Reporte Oficial Taurus",
        defaultPath: path.join(downloadsDir, fileName),
        filters: [
          { name: `Documentos ${extFinal.toUpperCase()}`, extensions: [extFinal] },
          { name: 'Todos los archivos', extensions: ['*'] }
        ]
      });
    });
  }

  mainWindow.webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault();
    bleSelectCallback = callback;

    const lista = Array.isArray(deviceList) ? deviceList : [];

    const dispositivoTaurus = lista.find((d) => {
      const nombre = String(d.deviceName || '').trim();
      return /taurus|track\s*pro|baston|balanza|rfid|esp32|tru[\s-]*test|allflex|uart/i.test(nombre);
    });

    if (dispositivoTaurus) {
      limpiarSeleccionBlePendiente(false);
      console.log(`[Electron BLE] Conectando a: ${dispositivoTaurus.deviceName || dispositivoTaurus.deviceId}`);
      callback(dispositivoTaurus.deviceId);
      return;
    }

    if (!bleScanTimeout) {
      bleScanTimeout = setTimeout(() => {
        if (typeof bleSelectCallback === 'function') {
          const cb = bleSelectCallback;
          bleSelectCallback = null;
          bleScanTimeout = null;
          console.log('[Electron BLE] Tiempo de búsqueda agotado sin encontrar dispositivos compatibles Taurus.');
          try { cb(''); } catch (e) {}
        }
      }, 10000);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname)) {
        shell.openExternal(parsed.toString());
      }
    } catch (e) {}
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    try {
      const parsedUrl = new URL(navigationUrl);
      const isAllowed =
        parsedUrl.protocol === 'file:' ||
        (parsedUrl.protocol === 'https:' && ALLOWED_NAVIGATION_HOSTS.has(parsedUrl.hostname));
      if (!isAllowed) {
        event.preventDefault();
      }
    } catch (e) {
      event.preventDefault();
    }
  });

  mainWindow.loadFile('pc.html');
}

ipcMain.handle('cancelar-busqueda-ble', async () => {
  limpiarSeleccionBlePendiente(true);
  return { success: true };
});

ipcMain.handle('guardar-reporte-local', async (event, payload) => {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error("Ventana no disponible");
    }
    if (!payload || typeof payload !== 'object') {
      throw new Error("Solicitud inválida");
    }

    const { base64Data, nombreSugerido, extension } = payload;
    if (typeof base64Data !== 'string' || base64Data.length === 0) {
      throw new Error("Datos de archivo inválidos");
    }

    const extPermitidas = ['pdf', 'xlsx', 'csv'];
    const extNorm = String(extension || 'pdf').toLowerCase().trim();
    const extFinal = extPermitidas.includes(extNorm) ? extNorm : 'pdf';
    const nombreArchivo = sanitizarNombreArchivo(nombreSugerido, extFinal);
    const downloadsDir = app.getPath('downloads');

    const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_SAVE_FILE_BYTES) {
      throw new Error("El tamaño del archivo no es válido o excede el límite permitido (50 MB).");
    }

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: "Guardar Reporte Oficial Taurus",
      defaultPath: path.join(downloadsDir, nombreArchivo),
      filters: [{ name: extFinal.toUpperCase(), extensions: [extFinal] }]
    });

    if (canceled || !filePath) return { success: false, reason: 'canceled' };

    await fs.promises.writeFile(filePath, buffer);
    return { success: true, path: filePath };
  } catch (err) {
    console.error("[Electron IPC Save Error]:", err);
    return { success: false, error: err.message };
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  limpiarSeleccionBlePendiente(true);
  if (process.platform !== 'darwin') app.quit();
});
