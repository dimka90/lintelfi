FROM node:22-bookworm-slim

# Native build deps for @meshsdk/core + curl/tar for Aiken v1.1.24
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# Install pinned Aiken v1.1.24 (supports both x86_64 and arm64 Linux builders)
RUN ARCH="$(uname -m)" \
    && case "$ARCH" in \
         x86_64) AIKEN_TARGET="x86_64-unknown-linux-musl" ;; \
         aarch64|arm64) AIKEN_TARGET="aarch64-unknown-linux-musl" ;; \
         *) echo "Unsupported arch: $ARCH" >&2; exit 1 ;; \
       esac \
    && curl -fsSL "https://github.com/aiken-lang/aiken/releases/download/v1.1.24/aiken-${AIKEN_TARGET}.tar.gz" \
       | tar -xz -C /usr/local/bin --strip-components=1 "aiken-${AIKEN_TARGET}/aiken" \
    && chmod +x /usr/local/bin/aiken \
    && aiken --version

WORKDIR /app
COPY . .

# 1. Compile Plutus V3 blueprint
RUN cd on-chain && aiken build && mkdir -p ../blueprint && cp -f plutus.json ../blueprint/plutus.json

# 2. Build off-chain MeshJS library (bundles blueprint/plutus.json)
RUN cd off-chain && npm ci --no-fund --no-audit && npm run build

# 3. Build Next.js frontend
RUN cd frontend && npm ci --no-fund --no-audit && npm run build

ENV NODE_ENV=production
ENV CARDANO_NETWORK=preprod
ENV NODE_OPTIONS="--dns-result-order=ipv4first"
ENV PORT=3000

EXPOSE 3000
WORKDIR /app/frontend
CMD ["sh", "-c", "npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
