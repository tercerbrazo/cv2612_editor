// The Cloudflare copy of the site: files only, no Worker code. Deployed by scripts/deploy-cloudflare.sh.
// A plain object, as defineConfig() returns it: the cf CLI is not a dependency of this repo.
export default {
  worker: {
    name: 'editor',
    compatibilityDate: '2026-12-01',
    workersDev: true,
  },
}
