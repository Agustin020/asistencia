"""Servicio de OCR: recibe una foto o un PDF y devuelve el texto impreso, renglón por renglón.

Corre aparte de la app, en la red interna, sin dominio público. No guarda nada ni manda datos afuera.

  GET  /salud  → {"ok": true}
  POST /leer   → cuerpo: los bytes de la imagen (JPG, PNG, WebP) o del PDF
                 cabecera: Authorization: Bearer <OCR_TOKEN>
                 {"paginas": [{"renglones": ["Apellido\tNombre\tDNI", …], "columnas": 3, "dudosos": ["…"]}], "segundos": 4.2}

Si la hoja es una tabla, cada renglón trae las celdas separadas por tabulaciones, con las vacías en su lugar.
`dudosos` son los textos que el motor leyó con poca seguridad.
"""
import hmac
import json
import logging
import math
import os
import signal
import sys
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(60_000_000))  # una imagen trampa no puede agotar la memoria
os.environ["ORT_DISABLE_TELEMETRY"] = "1"  # el motor trae estadísticas de uso para Microsoft: de acá no sale nada

import cv2
import numpy as np
import onnxruntime
import pypdfium2 as pdfium
from rapidocr import RapidOCR

TOKEN = os.environ.get("OCR_TOKEN", "")
PUERTO = int(os.environ.get("PORT", "8000"))
HILOS = int(os.environ.get("OCR_HILOS", "2"))  # sin este tope abre un hilo por núcleo y se traba si el contenedor tiene menos CPU
MAX_BYTES = 8 * 1024 * 1024
MAX_PAGINAS = 10
MAX_LADO = 2400
MAX_EN_ESPERA = 6
SEGURO = 0.9  # por debajo, el texto se informa como dudoso

onnxruntime.disable_telemetry_events()
onnxruntime.set_default_logger_severity(3)
motor = RapidOCR(
    params={
        "Global.log_level": "error",
        "EngineConfig.onnxruntime.intra_op_num_threads": HILOS,
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
        "EngineConfig.onnxruntime.enable_cpu_mem_arena": False,
        "Global.text_score": 0.3,  # lo poco claro se informa como dudoso en vez de perderse
    }
)
turno = threading.Lock()  # de a una hoja por vez: más rápido y con memoria acotada
en_espera = threading.BoundedSemaphore(MAX_EN_ESPERA)


class Aviso(Exception):
    """Error con un mensaje para mostrarle a la persona."""

    def __init__(self, mensaje, estado=400):
        super().__init__(mensaje)
        self.estado = estado


# ───────── Imagen ─────────


def abrir(datos):
    """Los bytes recibidos → lista de funciones que devuelven cada hoja como imagen (se abren de a una)."""
    if datos[:5] == b"%PDF-":
        try:
            pdf = pdfium.PdfDocument(datos)
            total = len(pdf)
        except pdfium.PdfiumError:
            raise Aviso("No se pudo abrir el PDF: puede estar dañado o tener contraseña")
        if total > MAX_PAGINAS:
            raise Aviso(f"El PDF tiene {total} hojas y el máximo es {MAX_PAGINAS}. Dividilo en partes.", 413)

        def hoja(k):
            pagina = pdf[k]
            escala = min(200 / 72, MAX_LADO / max(pagina.get_size()))
            return cv2.cvtColor(pagina.render(scale=escala).to_numpy()[:, :, :3], cv2.COLOR_BGR2GRAY)

        return [lambda k=k: hoja(k) for k in range(total)]
    if not (datos[:3] == b"\xff\xd8\xff" or datos[:8] == b"\x89PNG\r\n\x1a\n" or (datos[:4] == b"RIFF" and datos[8:12] == b"WEBP")):
        raise Aviso("Subí una foto (JPG, PNG o WebP) o un PDF", 415)
    try:
        img = cv2.imdecode(np.frombuffer(datos, np.uint8), cv2.IMREAD_GRAYSCALE)
    except cv2.error:
        img = None
    if img is None:
        raise Aviso("La imagen está dañada o es demasiado grande")
    return [lambda: img]


def preparar(img):
    alto, ancho = img.shape
    escala = MAX_LADO / max(alto, ancho)
    if escala < 1:
        img = cv2.resize(img, None, fx=escala, fy=escala, interpolation=cv2.INTER_AREA)
    # Fotocopia con motas: un filtro suave las saca. En una foto limpia sólo borronearía la letra.
    filtrada = cv2.medianBlur(img, 3)
    if (cv2.absdiff(img, filtrada) > 90).mean() > 0.004:
        img = filtrada
    return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)


def limpiar(texto):
    """El motor también conoce otros alfabetos: "，" pasa a "," y se descartan los caracteres que no son latinos."""
    texto = unicodedata.normalize("NFKC", texto)
    return " ".join("".join(c for c in texto if ord(c) < 0x250 or c in "–—‘’“”•✓✔").split())


def reconocer(img):
    """Lee la hoja y, si está de costado o cabeza abajo, la endereza y la lee de nuevo."""

    def leer(im):
        r = motor(im, use_cls=False)
        if r.boxes is None or not r.txts:
            return [], 0.0
        piezas = [(np.array(c, float), limpiar(t), float(s)) for c, t, s in zip(r.boxes, r.txts, r.scores)]
        piezas = [p for p in piezas if p[1]]
        letras = sum(len(t) for _, t, _ in piezas) or 1
        return piezas, sum(s * len(t) for _, t, s in piezas) / letras

    piezas, nota = leer(img)
    lado = lambda c: (np.linalg.norm(c[1] - c[0]), np.linalg.norm(c[3] - c[0]))
    largas = [c for c, t, _ in piezas if len(t) > 3]
    if len(largas) > 2 and sum(lado(c)[1] > 1.5 * lado(c)[0] for c in largas) > len(largas) / 2:
        img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
        piezas, nota = leer(img)
    if len(piezas) > 2 and nota < 0.8:
        otras, otra_nota = leer(cv2.rotate(img, cv2.ROTATE_180))
        if otra_nota > nota:
            piezas = otras
    return piezas


# ───────── De piezas sueltas a renglones y columnas ─────────


def en_renglones(piezas):
    """Agrupa las piezas por renglón aunque la foto esté torcida o en perspectiva."""
    if not piezas:
        return []
    angulos = sorted((math.atan2(*(c[1] - c[0])[::-1]), np.linalg.norm(c[1] - c[0])) for c, _, _ in piezas)
    mitad, suma = sum(p for _, p in angulos) / 2, 0
    for angulo, peso in angulos:  # mediana ponderada por el largo del texto
        suma += peso
        if suma >= mitad:
            break
    giro = np.array([[math.cos(angulo), math.sin(angulo)], [-math.sin(angulo), math.cos(angulo)]])
    celdas = []
    for caja, texto, nota in piezas:
        c = caja @ giro.T
        izq, der = (c[0] + c[3]) / 2, (c[1] + c[2]) / 2
        celdas.append(
            dict(x0=izq[0], x1=der[0], yi=izq[1], yd=der[1], alto=(np.linalg.norm(c[3] - c[0]) + np.linalg.norm(c[2] - c[1])) / 2, texto=texto, nota=nota)
        )
    # De izquierda a derecha, cada pieza sigue el renglón cuya última pieza termina a su misma altura.
    renglones = []
    for c in sorted(celdas, key=lambda c: c["x0"]):
        mejor, distancia = None, 0.55
        for r in renglones:
            u = r[-1]
            if c["x0"] < u["x1"] - 0.6 * u["alto"]:
                continue
            ancho = u["x1"] - u["x0"]
            pendiente = (u["yd"] - u["yi"]) / ancho if ancho > 4 * u["alto"] else 0
            esperado = u["yd"] + max(-0.06, min(0.06, pendiente)) * (c["x0"] - u["x1"])
            d = abs(c["yi"] - esperado) / max(1, min(c["alto"], u["alto"]))
            if d < distancia:
                mejor, distancia = r, d
        if mejor is None:
            renglones.append([c])
        else:
            mejor.append(c)
    renglones.sort(key=lambda r: sum(c["yi"] + c["yd"] for c in r) / len(r))
    # Lo que está casi pegado es la misma celda
    salida = []
    for r in renglones:
        fila = [dict(r[0])]
        for c in r[1:]:
            u = fila[-1]
            if c["x0"] - u["x1"] < 0.9 * min(c["alto"], u["alto"]):
                u.update(x1=c["x1"], yd=c["yd"], texto=f"{u['texto']} {c['texto']}", nota=min(u["nota"], c["nota"]))
            else:
                fila.append(dict(c))
        salida.append(fila)
    return salida


def en_columnas(renglones):
    """Renglones → (textos, cantidad de columnas). Si es una tabla, alinea las celdas y deja las vacías en su lugar."""
    corridos = [" ".join(c["texto"] for c in r) for r in renglones]
    con_celdas = [r for r in renglones if len(r) > 1]
    if len(con_celdas) < 3 or len(con_celdas) < len(renglones) / 2:
        return corridos, 1
    # Se parte del primer renglón con más celdas y se avanza hacia abajo y hacia arriba, siguiendo el corrimiento
    # de las columnas que produce la perspectiva.
    inicio = max(range(len(renglones)), key=lambda k: (len(renglones[k]), -k))
    base = [(c["x0"], c["x1"]) for c in renglones[inicio]]
    n = len(base)
    textos = [None] * len(renglones)
    for recorrido in (range(inicio, len(renglones)), range(inicio - 1, -1, -1)):
        cols = list(base)
        anchos = [(a, b) for a, b in base]  # zona ocupada por cada columna hasta ahora
        for k in recorrido:
            fila = [""] * n
            # Un título suelto que cruza varias columnas no es una celda
            if len(renglones[k]) == 1 and n > 2:
                c = renglones[k][0]
                if sum(min(c["x1"], b) - max(c["x0"], a) > 0.5 * c["alto"] for a, b in anchos) > 1:
                    textos[k] = c["texto"]
                    continue
            corrimientos = []
            for c in renglones[k]:
                solape = [min(c["x1"], b) - max(c["x0"], a) for a, b in anchos]
                j = int(np.argmax(solape))
                fila[j] = f"{fila[j]} {c['texto']}".strip()
                a, b = cols[j]
                # izquierda, centro o derecha: lo que menos se movió es como está alineada la columna
                corrimientos.append(min((c["x0"] - a, c["x1"] - b, (c["x0"] + c["x1"] - a - b) / 2), key=abs))
                cols[j] = (c["x0"], c["x1"])
                anchos[j] = (min(anchos[j][0], c["x0"]), max(anchos[j][1], c["x1"]))
            if len(corrimientos) > 1:
                d = float(np.median(corrimientos))
                anchos = [(a + d, b + d) for a, b in anchos]
            textos[k] = "\t".join(fila)
    return textos, n


def leer_hoja(img):
    renglones = en_renglones(reconocer(preparar(img)))
    textos, columnas = en_columnas(renglones)
    dudosos = [c["texto"] for r in renglones for c in r if c["nota"] < SEGURO]
    return {"renglones": textos, "columnas": columnas, "dudosos": dudosos}


def leer(datos):
    if not en_espera.acquire(blocking=False):
        raise Aviso("Hay muchas lecturas en curso. Probá de nuevo en un minuto.", 503)
    try:
        with turno:
            inicio = time.monotonic()
            paginas = [leer_hoja(hoja()) for hoja in abrir(datos)]
            return {"paginas": paginas, "segundos": round(time.monotonic() - inicio, 1)}
    finally:
        en_espera.release()


# ───────── HTTP ─────────


class Servicio(BaseHTTPRequestHandler):
    server_version = "ocr"
    sys_version = ""
    timeout = 30  # corta las conexiones que no terminan de mandar el archivo

    def responder(self, estado, cuerpo):
        b = json.dumps(cuerpo, ensure_ascii=False).encode()
        self.send_response(estado)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(b)
        self.close_connection = True

    def do_GET(self):
        self.responder(*((200, {"ok": True}) if self.path == "/salud" else (404, {"error": "No existe"})))

    def do_POST(self):
        if self.path != "/leer":
            return self.responder(404, {"error": "No existe"})
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), f"Bearer {TOKEN}".encode()):
            return self.responder(401, {"error": "Clave incorrecta"})
        try:
            largo = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            largo = 0
        if largo <= 0:
            return self.responder(400, {"error": "El archivo llegó vacío"})
        if largo > MAX_BYTES:
            return self.responder(413, {"error": "El archivo es demasiado grande"})
        try:
            datos = self.rfile.read(largo)
            if len(datos) < largo:
                return self.responder(400, {"error": "El archivo llegó incompleto"})
            r = leer(datos)
            # Sólo números en el registro: nunca el contenido de la lista
            print(f"leído: {len(r['paginas'])} hojas, {sum(len(p['renglones']) for p in r['paginas'])} renglones, {r['segundos']} s", flush=True)
            self.responder(200, r)
        except Aviso as e:
            self.responder(e.estado, {"error": str(e)})
        except TimeoutError:
            self.close_connection = True
        except Exception as e:
            print(f"error: {type(e).__name__}", file=sys.stderr, flush=True)
            self.responder(500, {"error": "No se pudo leer el archivo"})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    if len(TOKEN) < 16:
        sys.exit("Falta OCR_TOKEN (una clave de 16 caracteres o más, la misma que en la app)")
    signal.signal(signal.SIGTERM, lambda *_: os._exit(0))  # apagado inmediato al redesplegar
    prueba = np.full((200, 600, 3), 255, np.uint8)
    cv2.putText(prueba, "LISTA 123", (40, 120), cv2.FONT_HERSHEY_SIMPLEX, 2, (0, 0, 0), 4)
    if not reconocer(prueba):  # carga los modelos antes de aceptar pedidos y confirma que leen
        sys.exit("El motor de lectura no funciona en este servidor")
    print(f"OCR listo en el puerto {PUERTO} ({HILOS} hilos)", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PUERTO), Servicio).serve_forever()
