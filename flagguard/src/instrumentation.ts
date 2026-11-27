export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { ensureBackgroundEngineStarted } = await import('./lib/engine');
    ensureBackgroundEngineStarted();
  }
}
