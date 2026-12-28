function getSecureProperty(key) {
  var value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) {
    throw new Error("Propiedad requerida faltante en ScriptProperties: " + key);
  }
  return value;
}

function sanitizeInput(str, maxLen) {
  if (!str) return "";
  var clean = String(str).replace(/[<>"'`\\]/g, "").trim();
  return clean.substring(0, maxLen || 250);
}

function timingSafeEqual(a, b) {
  var strA = String(a || "");
  var strB = String(b || "");
  var len = Math.max(strA.length, strB.length);
  var diff = strA.length ^ strB.length;
  for (var i = 0; i < len; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

var ACCIONES_PERMITIDAS = {
  "notificar_accion": true,
  "aviso_mantenimiento": true,
  "toggle_mantenimiento": true,
  "sincronizar_lote": true,
  "borrar_estancia_completa": true
};

function doPost(e) {
  try {
    var req = {};
    if (e && e.postData && e.postData.contents) {
      try {
        req = JSON.parse(e.postData.contents);
      } catch (x) {
        req = (e && e.parameter) ? e.parameter : {};
      }
    } else {
      req = (e && e.parameter) ? e.parameter : {};
    }

    var props = PropertiesService.getScriptProperties();

    // Validación de secreto compartido si está configurado en ScriptProperties
    var sharedSecret = props.getProperty('TAURUS_SHARED_SECRET');
    if (sharedSecret) {
      var providedSecret = req.secret || (e && e.parameter && e.parameter.secret) || "";
      if (!timingSafeEqual(providedSecret, sharedSecret)) {
        return jsonResponse({ "status": "error", "error": "No autorizado." });
      }
    }

    var accion = sanitizeInput(req.accion || (e && e.parameter && e.parameter.accion), 60);
    if (!accion || !ACCIONES_PERMITIDAS[accion]) {
      return jsonResponse({ "status": "error", "error": "Parámetro 'accion' inválido o no permitido." });
    }

    if (accion === 'sincronizar_lote') {
      return jsonResponse({ "status": "ok", "mensaje": "Lote recibido y registrado." });
    }

    if (accion === 'borrar_estancia_completa') {
      return jsonResponse({ "status": "ok", "mensaje": "Solicitud de purga registrada." });
    }

    var ONESIGNAL_REST_KEY = props.getProperty('ONESIGNAL_KEY');
    var ONESIGNAL_APP_ID = props.getProperty('ONESIGNAL_APP_ID');

    var mensajePush = sanitizeInput(req.mensaje || (e && e.parameter && e.parameter.mensaje), 240);
    var maestro = sanitizeInput(req.maestro || (e && e.parameter && e.parameter.maestro), 120).toLowerCase();
    var remitenteEmail = sanitizeInput(req.remitente_email || (e && e.parameter && e.parameter.remitente_email), 120).toLowerCase();
    var remitenteRol = sanitizeInput(req.remitente_rol || (e && e.parameter && e.parameter.remitente_rol), 40);

    if (ONESIGNAL_REST_KEY && ONESIGNAL_APP_ID && mensajePush) {
      var payload = null;

      if (accion === 'notificar_accion' && maestro) {
        if (remitenteRol === 'DuenoPrimario' || (remitenteEmail && remitenteEmail === maestro)) {
          return jsonResponse({ "status": "ok", "skipped": "primary_owner_action" });
        }

        var filters = [
          { "field": "tag", "key": "estancia_id", "relation": "=", "value": maestro },
          { "operator": "AND" },
          { "field": "tag", "key": "sesion_activa", "relation": "=", "value": "true" }
        ];

        if (remitenteRol === 'DuenoSecundario') {
          filters.push({ "operator": "AND" });
          filters.push({ "field": "tag", "key": "rol", "relation": "=", "value": "Propietario" });
        } else {
          filters.push({ "operator": "AND" });
          filters.push({ "field": "tag", "key": "es_dueno", "relation": "=", "value": "true" });
        }

        if (remitenteEmail) {
          filters.push({ "operator": "AND" });
          filters.push({ "field": "tag", "key": "usuario_email", "relation": "!=", "value": remitenteEmail });
        }

        payload = {
          "app_id": ONESIGNAL_APP_ID,
          "headings": { "en": "Taurus Track Pro", "es": "Taurus Track Pro" },
          "contents": { "en": mensajePush, "es": mensajePush },
          "filters": filters
        };
      } else if (accion === 'aviso_mantenimiento' || accion === 'toggle_mantenimiento') {
        payload = {
          "app_id": ONESIGNAL_APP_ID,
          "headings": { "en": "Taurus Track Pro - Aviso Oficial", "es": "Taurus Track Pro - Aviso Oficial" },
          "contents": { "en": mensajePush, "es": mensajePush },
          "filters": [
            { "field": "tag", "key": "sesion_activa", "relation": "=", "value": "true" }
          ]
        };
      }

      if (payload) {
        var resOS = UrlFetchApp.fetch("https://onesignal.com/api/v1/notifications", {
          "method": "post",
          "contentType": "application/json",
          "headers": { "Authorization": "Basic " + ONESIGNAL_REST_KEY },
          "payload": JSON.stringify(payload),
          "muteHttpExceptions": true
        });
        return jsonResponse({ "status": "ok", "onesignal_code": resOS.getResponseCode() });
      }
    }

    return jsonResponse({ "status": "ok" });
  } catch (error) {
    Logger.log("[Taurus GAS Error]: " + error.toString());
    return jsonResponse({ "status": "error", "error": "Error interno del servidor." });
  }
}
