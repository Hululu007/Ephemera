<template>
  <label class="sw"><input type="checkbox" :checked="modelValue" @change="$emit('update:modelValue', $event.target.checked); $emit('change', $event.target.checked)" /><i></i></label>
</template>

<script setup>
defineProps({ modelValue: Boolean });
defineEmits(['update:modelValue', 'change']);
</script>
