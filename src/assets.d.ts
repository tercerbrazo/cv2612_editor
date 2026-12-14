// Vite bundles stylesheets imported for their side effect.
declare module '*.sass'
declare module '*?url' {
  const url: string
  export default url
}
