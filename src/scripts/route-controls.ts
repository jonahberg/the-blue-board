// These tools do all work in-page. Keep native validity and keyboard activation
// without attempting navigation under the site's form-action 'none' policy.
export function bindComparison(group: HTMLElement, compare: () => void) {
  const button = group.querySelector<HTMLButtonElement>('[data-compare]')!;
  button.disabled = false;
  button.addEventListener('click', () => {
    for (const input of group.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
      if (!input.reportValidity()) return;
    }
    compare();
  });
  group.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      button.click();
    }
  });
}
