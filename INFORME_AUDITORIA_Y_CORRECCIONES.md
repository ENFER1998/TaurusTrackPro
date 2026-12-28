# Informe de Auditoría, Correcciones y Endurecimiento de Seguridad — Taurus Track Pro

Fecha: 2026-12-28

## 1. Fallas Críticas y Vulnerabilidades Corregidas

### Seguridad y Control de Acceso
- **`firestore.rules`**:
  - Se cerró la lectura global de `/usuarios/{userEmail}` (antes cualquier usuario autenticado podía leer usuarios y metadatos de todas las estancias). Ahora el acceso queda restringido estrictamente al propio usuario, al propietario/dueño secundario de la misma estancia y a SuperAdmin.
  - Se corrigió la **escalación de privilegios** en la creación de documentos de usuario (`resource == null` permitía auto-asignarse rol `SuperAdmin` o `Admin`).
  - Se agregaron validaciones `exists(...)` en helpers para evitar errores de evaluación y una regla explícita de denegación por defecto (`match /{document=**} { allow read, write: if false; }`).
  - Se bloquearon cambios no autorizados en `rol`, `maestroId`, `vencimiento` y `features`.
- **`code.gs` (Google Apps Script)**:
  - Se agregó validación de secreto compartido (`TAURUS_SHARED_SECRET`) con comparación en tiempo constante (`timingSafeEqual`).
  - Se implementó una lista blanca estricta (`ACCIONES_PERMITIDAS`) para `accion`.
  - Se eliminó el `ONESIGNAL_APP_ID` hardcodeado como fallback.
  - Se dejó de exponer `error.toString()` en las respuestas JSON (ahora se registra en `Logger.log` y se devuelve un mensaje genérico).
- **`index.html` y `pc.html`**:
  - Se eliminó el **bypass de autenticación** del mock offline de Firebase (`signInWithEmailAndPassword` antes devolvía éxito para cualquier correo/clave si fallaba el CDN).
  - Se dejó de guardar contraseñas en texto plano dentro de `localStorage` (`tc_perfiles_locales`).
  - Se escaparon con `window.escapeHTML(...)` múltiples puntos de inyección **XSS** en `innerHTML`: `renderizarSelectMasiva`, `poblarSelectHaciendasEditar`, `llenarSelectMapeo` (encabezados Excel), `cargarEventosCargaMasiva` (`bId`, `labelLote`, `err.message`) y `verTrazabilidad_internal` (`rp`, `r.accion`, `r.valor`, `r.detalles`, `regId`).
- **`main.js` (Electron)**:
  - Se corrigió el bypass en `will-navigate` (usaba `.includes('taurus-cbd59.firebaseapp.com')` en lugar de validar el `hostname` exacto).
  - Se endureció `setWindowOpenHandler` validando protocolo `https:` y `hostname === 'wa.me'`.
  - Se sanitizó el nombre de archivo en `will-download` para prevenir *Path Traversal*.
  - Se agregó límite máximo de 50 MB y normalización de extensión en el IPC `guardar-reporte-local`.
  - Se dejó de auto-confirmar todos los emparejamientos BLE incondicionalmente y de auto-conectar dispositivos Bluetooth ajenos al vencer el timeout de 10 s.
- **`sw.js` y `OneSignalSDKWorker.js`**:
  - Se reemplazó `.origin.includes(...)` por coincidencia exacta/sufijo de hostname (`esHostNoCacheable`).
  - Se agregó validación de respuesta cacheable (`basic` / `cors`, status `200`).
  - Se actualizó `CACHE_NAME` a `taurus-track-pro-v31` y ambos archivos quedaron sincronizados.
- **`run_audit.py` y `test_mobile.py`**:
  - Se eliminaron credenciales en texto plano hardcodeadas (`enfer1998`, `123456`). Ahora se leen desde variables de entorno (`TAURUS_ADMIN_EMAIL`, `TAURUS_ADMIN_PASS`, `TAURUS_DEMO_EMAIL`, `TAURUS_DEMO_PASS`, `TAURUS_PEON_PASS`).

### Bugs Funcionales y de Estabilidad
- **`pc.html` — Recursión infinita en historial/trazabilidad**: Se eliminó la declaración duplicada de `function verHistorial()` que provocaba un bucle `verHistorial -> verTrazabilidad -> verHistorial` y se corrigió `verTrazabilidad()` para invocar `verTrazabilidad_internal()`.
- **`index.html` y `pc.html` — Sincronización Offline (`sincronizarPendientesAuto`)**: Antes enviaba toda la cola en un solo batch (rompía si había > 500 registros offline). Ahora divide la cola en bloques de **400** documentos, usa `batch.set(..., { merge: true })` (evita error `not-found` en ediciones offline) y elimina de `localStorage` únicamente los IDs confirmados tras cada commit exitoso.
- **`index.html` — Fuga de `secondaryApp` en `crearCliente`**: Se movió `secondaryApp.delete()` al bloque `finally` con nombre único para evitar el error `app/duplicate-app` tras un fallo previo.
- **`pc.html` — Carga masiva (`enviarCargaMasivaEnBloques`)**: Homologado en bloques de 400 con seguimiento de `batch_id`, `bloquesExitosos` y limpieza del input.
- **`index.html` y `pc.html` — Descarga de PDF**: Se agregó soporte directo para `window.TaurusPdfBridge.savePdf(base64, fileName)` (WebView de Android) y se eliminó la doble descarga simultánea (`blob:` + `data:`).
- **`index.html` y `pc.html` — `db.settings`**: Se quitó la opción obsoleta `merge: true` en Firebase v10.
- **`esp32_c3_lector_balanza_espnow.cpp`**:
  - Terminación nula obligatoria en `paqueteEntrante.rfid` al recibir por ESP-NOW.
  - Corrección de `extraerNumeroDeTrama` para formatos con separador de miles y coma decimal (ej. `1.234,50` → `1234.50`).
  - `WIFI_PS_NONE` para mejorar la latencia del ACK dentro de la ventana de 180 ms.
- **`esp32_c3_lector_rfid_ble.cpp`**:
  - Terminación nula obligatoria en `paqueteEntrante.rfid`.
  - Se eliminó la condición de carrera en `RxUartCallbacks::onWrite` (el comando `SIM:` ahora se encola con bandera `volatile` y se procesa de forma segura en `loop()`).
  - Inicialización de `ultimaSecuenciaPesoProcesada` a `0xFFFFFFFFUL` para evitar reprocesar paquetes duplicados con secuencia `0`.

### Limpieza
- Se excluyó del paquete final el archivo duplicado obsoleto `index (16).html`.

## 2. Pasos Pendientes en Tu Entorno (Acción Manual Recomendada)
1. **Rotar contraseñas expuestas**: Cambiá inmediatamente las contraseñas que estaban en `run_audit.py` / `test_mobile.py` y en las cuentas de prueba.
2. **Desplegar `firestore.rules`**:
   ```bash
   firebase deploy --only firestore:rules
   ```
3. **Configurar propiedades en Google Apps Script (`code.gs`)**:
   - `ONESIGNAL_KEY`
   - `ONESIGNAL_APP_ID`
   - `TAURUS_SHARED_SECRET` (si lo activás, acordate de enviar el parámetro `secret` desde el cliente o proxearlo por backend; mientras migres, dejá claro quién puede invocar el Web App).
4. **Migración futura del campo `password` en Firestore**: Actualmente el flujo de acciones "Ghost" del panel SuperAdmin (`cambiarClaveMaestroGhost`, `borrarUsuarioMaestroGhost`) aún lee `password` desde `/usuarios/`. Cuando migres esas dos acciones a Cloud Functions / Firebase Admin SDK, descomentá la validación `!request.resource.data.keys().hasAny(['password'])` en `firestore.rules` y borrá el campo `password` de todos los documentos.
5. **Android Studio WebView (`MainActivity.java`)**: El frontend ya llama a `window.TaurusPdfBridge.savePdf(base64, fileName)` si está registrado; agregá el `@JavascriptInterface` correspondiente en `MainActivity.java` para habilitar la descarga nativa de PDF en el APK.
