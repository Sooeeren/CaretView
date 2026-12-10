<script lang="ts">
  // A screen-reader text layer. Pages are drawn on canvases, which assistive technology sees
  // as nothing, so each mounted page also carries its extracted text as visually hidden
  // paragraphs. It reuses the text the viewer already loads for the page (doc.pageData): no
  // extra worker request, and the DOM is rebuilt only when that text changes, never on
  // scroll, zoom or a canvas re-render.
  import type { DocState } from '../doc.svelte';
  import { pageLabel } from '../pagelabels';
  import { textLines } from './a11ytext';

  let { doc, page }: { doc: DocState; page: number } = $props();

  const text = $derived(doc.pageData.get(page)?.text);

  // Building a page's paragraphs costs a few ms, and page text tends to arrive while the user
  // scrolls. Doing it in idle time keeps it out of the scroll frames (AGENTS.md: ~4 ms each).
  let lines = $state<string[]>([]);
  $effect(() => {
    const t = text;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 50));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const id = idle(() => (lines = textLines(t)), { timeout: 1000 });
    return () => cancel(id);
  });
</script>

<!-- Not aria-hidden and not display:none, so it stays in the accessibility tree; clipped to
     1px and click-through so it never affects selection, editing or pointer events. -->
<div class="a11y-text" role="region" aria-label="Page {pageLabel(doc.pages, page)}">
  {#each lines as line, i (i)}<p>{line}</p>{/each}
</div>

<style>
  .a11y-text {
    position: absolute;
    left: 0;
    top: 0;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    pointer-events: none;
    user-select: none;
  }
  p {
    margin: 0;
  }
</style>
