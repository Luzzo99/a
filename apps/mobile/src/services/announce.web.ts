let region: HTMLElement | undefined;

/** Has the screen reader, if there is one, say something that appeared by itself. */
export function announce(text: string): void {
  if (!region) {
    region = document.createElement('div');
    region.setAttribute('role', 'status');
    region.style.cssText =
      'position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
    document.body.append(region);
  }
  // Only what changes in a region that is already there is read.
  setTimeout(() => region && (region.textContent = text), 100);
}
