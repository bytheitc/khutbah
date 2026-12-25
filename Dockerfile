# khutbah web app, with audio transcription.
#   docker build -t khutbah .
#   docker run -p 8000:8000 khutbah
# Build with --build-arg WHISPER_MODEL=medium for better Arabic (bigger image, slower, more memory).
FROM python:3.12-slim

ARG WHISPER_MODEL=small
ENV PYTHONUNBUFFERED=1 \
    KHUTBAH_WHISPER_MODEL=${WHISPER_MODEL} \
    HF_HOME=/models \
    PORT=8000

WORKDIR /app
COPY pyproject.toml README.md LICENSE ./
COPY khutbah ./khutbah
RUN pip install --no-cache-dir ".[all]" \
 && python -c "from faster_whisper import WhisperModel; WhisperModel('${WHISPER_MODEL}', device='cpu', compute_type='int8')" \
 && useradd --create-home app && chown -R app /models
USER app

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request,os; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/api/health')"
CMD ["sh", "-c", "khutbah serve --host 0.0.0.0 --port ${PORT}"]
