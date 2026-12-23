# Unmodified upstream source, retained in the image alongside its AGPL license.
# Narrow local-development exception: docs/DECISIONS.md. Never used in production.
FROM golang:1.24.8-bookworm@sha256:4ed690d6649d63c312b99a6120025ec79ce3b542968a37da53d6236c7c61a848 AS build
ARG MINIO_COMMIT=7aac2a2c5b7c882e68c1ce017d8256be2feea27f
RUN git clone https://github.com/minio/minio.git /src \
    && cd /src && git checkout --detach "$MINIO_COMMIT" \
    && test "$(git rev-parse HEAD)" = "$MINIO_COMMIT"
WORKDIR /src
RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -o /out/minio . \
    && git archive --format=tar.gz --output=/out/source.tar.gz HEAD
RUN tar -C /go/pkg/mod -czf /out/modules.tar.gz .

FROM debian:bookworm-slim@sha256:734a72b3d6142a71993b4bc580ca01d8ca687f77a2c422d96a961d3376b179bc
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* && useradd --uid 10002 --create-home minio \
    && mkdir /data && chown minio:minio /data
COPY --from=build /out/minio /usr/local/bin/minio
COPY --from=build /out/source.tar.gz /usr/share/minio/source.tar.gz
COPY --from=build /out/modules.tar.gz /usr/share/minio/modules.tar.gz
COPY --from=build /usr/local/go/LICENSE /usr/share/minio/GO-LICENSE
COPY --from=build /src/LICENSE /usr/share/minio/LICENSE
USER minio
EXPOSE 9000 9001
ENTRYPOINT ["minio"]
