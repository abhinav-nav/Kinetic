FROM node:24-bookworm-slim AS runtime
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 KINETIC_STORE=/data KINETIC_PORT=8080
WORKDIR /app
COPY studio/requirements.txt /tmp/requirements.txt
RUN python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: -r /tmp/requirements.txt
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libstdc++6 libatomic1 ca-certificates \
 && rm -rf /var/lib/apt/lists/* && mkdir /data && chown 10001:10001 /data
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
RUN node -v && ffprobe -version >/dev/null
COPY studio/ ./studio/
COPY .runtime/ ./.runtime/
COPY src/mined.json ./src/mined.json
RUN mkdir -p public && ln -s ../.runtime/public-build/site/assets public/assets
USER 10001:10001
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=6s --start-period=10s --retries=3 CMD python -m studio.launch --check
ENTRYPOINT ["python","-m","studio.launch","--container"]
