<script lang="ts">
  // Bundled, not fetched: the app stays offline and looks the same on Windows and Linux.
  import '@fontsource/ibm-plex-sans/latin-400.css';
  import '@fontsource/ibm-plex-sans/latin-500.css';
  import '@fontsource/ibm-plex-sans/latin-600.css';
  import '@fontsource/ibm-plex-mono/latin-400.css';
  // latin-ext covers file names and outlines in Polish, Czech, Turkish and the like.
  import '@fontsource/ibm-plex-sans/latin-ext-400.css';
  import '@fontsource/ibm-plex-sans/latin-ext-500.css';
  import '@fontsource/ibm-plex-sans/latin-ext-600.css';
  import '@fontsource/ibm-plex-mono/latin-ext-400.css';
  import '../app.css';
  import type { Snippet } from 'svelte';
  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
