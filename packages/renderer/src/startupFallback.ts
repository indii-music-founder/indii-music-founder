export interface StartupFallbackOptions {
  /** The headline under the brand. */
  message?: string;
  /** Whether to offer a reload; pointless when reloading cannot help. */
  reload?: boolean;
}

export function renderStartupFallback(
  reason: string,
  { message = 'The app took too long to start.', reload = true }: StartupFallbackOptions = {},
): void {
  const root = document.getElementById('root');
  if (!root) return;

  if (root.querySelector('[data-startup-fallback="true"]')) return;

  // Dismiss the static boot splash so the failure card is the visible surface.
  document.getElementById('boot-splash')?.remove();

  root.innerHTML = `
    <div class="startup-fallback" data-startup-fallback="true">
      <div class="startup-fallback__card">
        <h1 class="startup-fallback__title">indii.music</h1>
        <p class="startup-fallback__message">${message}</p>
        <p class="startup-fallback__reason">${reason}</p>
        ${reload ? '<button id="startup-reload" class="startup-fallback__reload" type="button">Reload App</button>' : ''}
      </div>
    </div>`;

  root.querySelector<HTMLButtonElement>('#startup-reload')?.addEventListener('click', () => {
    window.location.reload();
  });
}
