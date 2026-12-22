<script lang="ts" module>
  // Simple line icons on a 24×24 grid, stroked with currentColor.
  const PATHS = {
    select: 'M6 3.5v15.5l4.2-4.1 2.9 6.3 2.6-1.2-2.9-6.2h5.8z',
    hand: 'M8 12.5V6.2a1.5 1.5 0 0 1 3 0V11M11 10.5V4.7a1.5 1.5 0 0 1 3 0v5.8M14 10.5V5.9a1.5 1.5 0 0 1 3 0v6.6M17 9.4a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1.2a6 6 0 0 1-4.9-2.6L4.1 14.3a1.6 1.6 0 0 1 2.6-1.8L8 14.2',
    highlight: 'M14.5 4.5l5 5-8.2 8.2H6.3v-5zM6.3 17.7l-2.3 2.3h5M12 7l5 5',
    underline: 'M7 4v7a5 5 0 0 0 10 0V4M5 20h14',
    pen: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4zM14.5 5.5l3 3',
    // A text cursor between brackets: the text already on the page, made editable.
    editText: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M12 8v8M10 8h4M10 16h4',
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
    // A page with a folded corner: an open document (the tabs in the title bar).
    file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 15.5h6M9 9h2',
    strike: 'M5 12h14M16 6.5C15 5 13.5 4.5 12 4.5c-2.5 0-4.5 1.3-4.5 3.5 0 1.3.7 2.3 2 3M8 17c1 1.6 2.5 2.5 4.3 2.5 2.6 0 4.5-1.4 4.5-3.6 0-1-.4-1.8-1.1-2.4',
    squiggly: 'M7 4v6a5 5 0 0 0 10 0V4M4 20c1.3-1.6 2.7-1.6 4 0s2.7 1.6 4 0 2.7-1.6 4 0 2.7 1.6 4 0',
    area: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 9h8v6H8z',
    marker: 'M15 4.5l4.5 4.5-7 7H8v-4.5zM8 16l-3.5 3.5M4 20h16',
    lasso: 'M12 4c4.4 0 8 2.2 8 5s-3.6 5-8 5-8-2.2-8-5 3.6-5 8-5zM7 13.2c-.7.7-1 1.5-1 2.3 0 1.4 1.3 2.5 3 2.5 1.4 0 2 1 2 2.5',
    typewriter: 'M4 9h16v8H4zM7 9V4h10v5M8 13h.01M12 13h.01M16 13h.01M7 20h10',
    callout: 'M4 4h16v10H11l-5 5v-5H4z',
    stamp: 'M8 20h8M6 16h12v4H6zM9 16v-3.5C9 11 8 10 8 8.5a4 4 0 0 1 8 0c0 1.5-1 2.5-1 4V16',
    crop: 'M7 3v14h14M3 7h14v14',
    ellipse: 'M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z',
    line: 'M5 19L19 5',
    arrow: 'M5 19L19 5M10 5h9v9',
    // An irregular outline, since the tool draws any polygon, not a regular pentagon.
    polygon: 'M4.5 17.5L7 6l9-2.5 4 9.5-7 5.5z',
    // A revision cloud (a scalloped box, which is what the tool draws), not a weather cloud.
    cloud: 'M6 8a2 2 0 0 1 4 0a2 2 0 0 1 4 0a2 2 0 0 1 4 0a2 2 0 0 1 0 4a2 2 0 0 1 0 4a2 2 0 0 1-4 0a2 2 0 0 1-4 0a2 2 0 0 1-4 0a2 2 0 0 1 0-4a2 2 0 0 1 0-4z',
    ruler: 'M3 15.5L15.5 3 21 8.5 8.5 21zM7 11.5l2 2M10 8.5l2 2M13 5.5l2 2',
    calendar: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4',
    layers: 'M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    quote: 'M6 17c2-1 3-3 3-6V7H5v4h4M15 17c2-1 3-3 3-6V7h-4v4h4',
    trash: 'M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
    chevron: 'M9 6l6 6-6 6',
    left: 'M15 6l-6 6 6 6',
    right: 'M9 6l6 6-6 6',
    download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    ocr: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 9h8M8 12h8M8 15h5',
    close: 'M6 6l12 12M18 6L6 18',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    alignLeft: 'M4 3v18M8 7h10v4H8zM8 14h6v4H8z',
    alignHCenter: 'M12 3v18M6 7h12v4H6zM8 14h8v4H8z',
    alignRight: 'M20 3v18M6 7h10v4H6zM10 14h6v4h-6z',
    alignTop: 'M3 4h18M7 8v10h4V8zM14 8v6h4V8z',
    alignVCenter: 'M3 12h18M7 6v12h4V6zM14 8v8h4V8z',
    alignBottom: 'M3 20h18M7 6v10h4V6zM14 10v6h4v-6z',
    distributeH: 'M4 3v18M20 3v18M9 8h6v8H9z',
    distributeV: 'M3 4h18M3 20h18M8 9v6h8V9z',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    bookmark: 'M7 4h10v16l-5-4-5 4z',
    rotateLeft: 'M4 4v5h5M4.6 9A8 8 0 1 1 6 16.5',
    rotateRight: 'M20 4v5h-5M19.4 9A8 8 0 1 0 18 16.5',
    // Touch interface
    menu: 'M4 7h16M4 12h16M4 17h16',
    dots: 'M12 5.5h.01M12 12h.01M12 18.5h.01',
    more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
    undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
    redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
    sliders: 'M4 8h8M18 8h2M4 16h2M12 16h8M15 5.5v5M9 13.5v5',
    share: 'M12 15V4M8 8l4-4 4 4M5 12v8h14v-8',
    read: 'M12 6.5C10 5 7.5 4.5 4 4.5v13.5c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V4.5c-3.5 0-6 .5-8 2zM12 6.5V20',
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
