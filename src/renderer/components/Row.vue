<template>
  <div class="line"><div class="lab">{{ label }}<small v-if="hint">{{ hint }}</small></div><div class="grow row" style="justify-content:flex-end;min-width:0"><slot /></div></div>
</template>

<script setup>
defineProps({ label: String, hint: String });
</script>
