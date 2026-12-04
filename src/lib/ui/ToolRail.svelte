<script lang="ts" module>
  import type { IconName } from './Icon.svelte';

  export type ToolId =
    | 'select'
    | 'hand'
    | 'highlight'
    | 'underline'
    | 'pen'
    | 'eraser'
    | 'text'
    | 'note'
    | 'image'
    | 'shape'
    | 'signature';

  export interface Tool {
    id: ToolId;
    icon: IconName;
    label: string;
    key?: string;
    /** Milestone that brings the tool, while it isn't built yet. */
    comingIn?: string;
  }

  // Keys follow PLAN.md §4. Hand is also available by holding Space.
  export const TOOL_GROUPS: Tool[][] = [
    [
      { id: 'select', icon: 'select', label: 'Select', key: 'V' },
      { id: 'hand', icon: 'hand', label: 'Hand (hold Space)' },
    ],
    [
      { id: 'highlight', icon: 'highlight', label: 'Highlight', key: 'H', comingIn: 'M2' },
      { id: 'underline', icon: 'underline', label: 'Underline', key: 'U', comingIn: 'M2' },
      { id: 'pen', icon: 'pen', label: 'Pen', key: 'P', comingIn: 'M3' },
      { id: 'eraser', icon: 'eraser', label: 'Eraser', key: 'E', comingIn: 'M3' },
    ],
    [
      { id: 'text', icon: 'text', label: 'Text box', key: 'T', comingIn: 'M4' },
      { id: 'note', icon: 'note', label: 'Sticky note', key: 'N', comingIn: 'M4' },
      { id: 'image', icon: 'image', label: 'Image', key: 'I', comingIn: 'M4' },
      { id: 'signature', icon: 'signature', label: 'Signature', key: 'S', comingIn: 'M4' },
      { id: 'shape', icon: 'shape', label: 'Shapes', key: 'R', comingIn: 'M5' },
    ],
  ];
</script>

<script lang="ts">
  // Acrobat-style vertical tool rail on the left edge of the document.
  import Icon from './Icon.svelte';

  let { tool, onselect }: { tool: ToolId; onselect: (t: ToolId) => void } = $props();
</script>

<div class="rail" role="toolbar" aria-orientation="vertical" aria-label="Tools">
  {#each TOOL_GROUPS as group, g (g)}
    {#if g > 0}<div class="sep"></div>{/if}
    {#each group as t (t.id)}
      <button
        class:active={tool === t.id}
        class:soon={!!t.comingIn}
        aria-pressed={tool === t.id}
        aria-disabled={!!t.comingIn}
        title={t.comingIn ? `${t.label}: coming in ${t.comingIn}` : t.key ? `${t.label} (${t.key})` : t.label}
        onclick={() => !t.comingIn && onselect(t.id)}
      >
        <Icon name={t.icon} size={19} />
      </button>
    {/each}
  {/each}
</div>

<style>
  .rail {
    width: 46px;
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 8px 0;
    background: var(--chrome);
    border-right: 1px solid var(--border);
    overflow-y: auto;
  }
  button {
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--fg);
    cursor: default;
  }
  button:hover {
    background: var(--chrome-2);
  }
  button.active {
    background: var(--accent-soft);
    color: var(--accent);
  }
  button.soon {
    color: var(--muted);
    opacity: 0.55;
  }
  button.soon:hover {
    background: none;
  }
  .sep {
    width: 22px;
    height: 1px;
    margin: 6px 0;
    background: var(--border);
  }
</style>
