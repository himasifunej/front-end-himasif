# Front end himasif.id (Nuxt 3)

Produksi berjalan di VPSNerds, bukan lagi di Vercel. **Merge ke `main` tidak otomatis live.** Setelah merge:

```bash
ssh enowx@vpsnerds '~/ops/himasif-fe/deploy.sh main'        # deploy
ssh enowx@vpsnerds '~/ops/himasif-fe/deploy.sh <commit>'    # rollback
ssh enowx@vpsnerds 'sudo docker logs --tail 100 himasif-fe' # log
```

Rincian (env, proxy, sertifikat, rollback cepat): [docs/vpsnerds.md](docs/vpsnerds.md).
Proxy API ke back end: [docs/api-proxy.md](docs/api-proxy.md). Alur: `fix/*` atau `feat/*` → PR ke `dev` → PR ke `main`.

Look at the [Nuxt 3 documentation](https://nuxt.com/docs/getting-started/introduction) to learn more.

## Setup

Make sure to install the dependencies:

```bash
# npm
npm install

# pnpm
pnpm install

# yarn
yarn install

# bun
bun install
```

## Development Server

Start the development server on `http://localhost:3000`:

```bash
# npm
npm run dev

# pnpm
pnpm run dev

# yarn
yarn dev

# bun
bun run dev
```

## Production

Build the application for production:

```bash
# npm
npm run build

# pnpm
pnpm run build

# yarn
yarn build

# bun
bun run build
```

Locally preview production build:

```bash
# npm
npm run preview

# pnpm
pnpm run preview

# yarn
yarn preview

# bun
bun run preview
```

Check out the [deployment documentation](https://nuxt.com/docs/getting-started/deployment) for more information.
