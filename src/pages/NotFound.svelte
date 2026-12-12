<script lang="ts">
  let { path }: { path: string } = $props();
</script>

<h1>Page not found</h1>
<p class="my-4 wrap-anywhere">{path}</p>
<a class="underline" href="#/">Return home</a>
