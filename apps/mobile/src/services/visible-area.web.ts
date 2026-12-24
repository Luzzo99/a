/**
 * The keyboard of an iPhone covers the page without making it shorter: the box where the user writes
 * would stay behind it. The other browsers shorten the page by themselves.
 */
const area = window.visualViewport;
let open = false;

function fit(): void {
  if (!area) return;
  const { style } = document.body;
  const wasOpen = open;
  // Less than this is a bar of the browser. Who enlarges the page sees less of it too.
  open = area.scale < 1.05 && document.documentElement.clientHeight - area.height > 120;
  style.height = open ? `${area.height}px` : '';
  style.transform = open ? `translateY(${area.offsetTop}px)` : '';
  if (wasOpen && !open) window.scrollTo(0, 0);
}

area?.addEventListener('resize', fit);
area?.addEventListener('scroll', fit);

export {};
