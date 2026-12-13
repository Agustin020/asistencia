# Servicio de OCR (lectura de listas impresas). En Coolify: Base Directory /ocr, puerto 8000, sin dominio.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8000
WORKDIR /app

# Los modelos de lectura vienen dentro del paquete: no descarga nada al arrancar.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY servidor.py ./
RUN useradd --system ocr
USER ocr

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/salud', timeout=4)" || exit 1

CMD ["python", "servidor.py"]
