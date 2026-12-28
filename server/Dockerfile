# Build from the repository root: docker build -f server/Dockerfile -t flick-server .
FROM rust:1-bookworm AS flick
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src src
COPY assets assets
COPY docs docs
COPY examples examples
COPY skill skill
RUN cargo build --profile dist --locked -j 4

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tini && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir pocket-tts==4.0.1 "tokenizers<1"

# The speech model and every voice go into the image: nothing is downloaded at run time.
ENV HF_HOME=/opt/hf
COPY src/tts.rs assets/tts_worker.py /tmp/bake/
RUN sed -n 's/^    ("\([a-z_]*\)", .*/{"text": "Hello.", "voice": "\1", "out": "\/tmp\/bake\/x.wav"}/p' /tmp/bake/tts.rs > /tmp/bake/voices \
 && python /tmp/bake/tts_worker.py < /tmp/bake/voices > /tmp/bake/log; cat /tmp/bake/log \
 && test "$(grep -c '"ok": true' /tmp/bake/log)" = "$(wc -l < /tmp/bake/voices)" \
 && test "$(wc -l < /tmp/bake/voices)" -gt 5 && rm -rf /tmp/bake && chmod -R a+rX /opt/hf

COPY server/requirements.txt /app/
RUN pip install --no-cache-dir -r /app/requirements.txt
COPY --from=flick /src/target/dist/flick /usr/local/bin/flick
COPY server/*.py server/widget.html /app/

RUN useradd --uid 10001 flick && install -d -o flick /data
USER flick
VOLUME /data
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1 FLICK_TTS_CMD=python3 FLICK_DATA=/data PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8080/healthz', timeout=4)"]
ENTRYPOINT ["tini", "--"]
CMD ["python", "app.py"]
