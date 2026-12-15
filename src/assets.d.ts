// Vite bundles stylesheets imported for their side effect.
declare module '*.sass'
declare module '*?url' {
  const url: string
  export default url
}
// image imports resolve to their URL
declare module '*.png'
