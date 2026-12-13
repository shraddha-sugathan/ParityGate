# Isolated execution image for untrusted COBOL and Python.
#
# Build:  docker build -t paritygate-runner:latest sandbox/
# The application starts it with: --network none --read-only --cap-drop ALL
# --pids-limit 64 --memory 256m --cpus 1 --user 65534:65534
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 gnucobol3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /work
RUN chown -R 65534:65534 /work
USER 65534:65534

CMD ["/bin/sh"]
