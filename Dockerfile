# One image for both the API and the simulator; compose picks the command.
# node:22-alpine and postgres:16-alpine are multi-arch (amd64 + arm64), and
# there are no native npm dependencies, so the build is identical on both.
FROM node:22-alpine

RUN npm install -g pnpm@10.15.0
WORKDIR /repo

# Dependencies first, for layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/domain/package.json packages/domain/
COPY apps/api/package.json apps/api/
COPY apps/simulator/package.json apps/simulator/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# Dev dependencies stay in the image on purpose: tests run inside it
# (scripts/test.sh), so the reviewer needs nothing but Docker.
ENV NODE_ENV=production
CMD ["node", "apps/api/dist/server.js"]
