/**
 * Build-time contributions of enabled extension packages (EPG-01, EXT-17),
 * provided by `webExtensionsVitePlugin` in `vite.config.ts`. Empty when no
 * package is enabled through `EXTENSIONS`.
 */
declare module 'virtual:agento-web-extensions' {
  export const extensionPages: Record<
    string,
    () => Promise<{ default: unknown }>
  >
}
