<script lang="ts" module>
  // Simple line icons on a 24×24 grid, stroked with currentColor.
  const PATHS = {
    select: 'M6 3.5v15.5l4.2-4.1 2.9 6.3 2.6-1.2-2.9-6.2h5.8z',
    hand: 'M8 12.5V6.2a1.5 1.5 0 0 1 3 0V11M11 10.5V4.7a1.5 1.5 0 0 1 3 0v5.8M14 10.5V5.9a1.5 1.5 0 0 1 3 0v6.6M17 9.4a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1.2a6 6 0 0 1-4.9-2.6L4.1 14.3a1.6 1.6 0 0 1 2.6-1.8L8 14.2',
    highlight: 'M14.5 4.5l5 5-8.2 8.2H6.3v-5zM6.3 17.7l-2.3 2.3h5M12 7l5 5',
    underline: 'M7 4v7a5 5 0 0 0 10 0V4M5 20h14',
    pen: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4zM14.5 5.5l3 3',
    text: 'M5 6V4h14v2M12 4v16M9 20h6',
    note: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8.5 9h7M8.5 12.5h4',
    image: 'M4 5h16v14H4zM4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 18M15.5 9.5h.01',
    shape: 'M4 4h9v9H4zM17 11a4 4 0 1 1 0 8 4 4 0 0 1 0-8z',
    signature: 'M3 17c3-1 4.5-9 7-9 2 0-.5 8 1.5 8s2-3.5 3.5-3.5 1 2.5 2.5 2.5S20 14 21 14M3 21h18',
    eraser: 'M8.5 20H20M4.6 14.6l9-9a2 2 0 0 1 2.8 0l3 3a2 2 0 0 1 0 2.8L12 18.8a4 4 0 0 1-5.6 0l-1.8-1.4a2 2 0 0 1 0-2.8zM9 10l5 5',
    pages: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    outline: 'M4 6h.01M8 6h12M7 12h.01M11 12h9M7 18h.01M11 18h9',
    search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.3 15.3L20 20',
    comments: 'M4 5h16v11H9l-5 4z',
    up: 'M6 15l6-6 6 6',
    down: 'M6 9l6 6 6-6',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    fit: 'M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3M4 4v16M20 4v16',
    sun: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
    moon: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z',
    info: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 11v5.5M12 7.5h.01',
    panel: 'M4 5h16v14H4zM15 5v14',
    open: 'M4 6.5A1.5 1.5 0 0 1 5.5 5H10l2 2h6.5A1.5 1.5 0 0 1 20 8.5V17.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z',
    save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
    close: 'M6 6l12 12M18 6L6 18',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 18, stroke = 1.6 }: { name: IconName; size?: number; stroke?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d={PATHS[name]} />
</svg>
