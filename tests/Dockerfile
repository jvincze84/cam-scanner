FROM mcr.microsoft.com/playwright:v1.56.0-noble
WORKDIR /work
COPY package.json package-lock.json ./
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund
