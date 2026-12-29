<template>
  <Teleport :to="state.full || 'body'">
    <Transition name="sheet">
      <div v-if="open" class="scrim" :class="{ quick }" @pointerdown.self="$emit('close')">
        <div class="sheet-body glass strong" :style="{ width: width ? `min(${width}px, 100%)` : undefined }">
          <!-- bare：不要标题那一行，里面的内容自己安排（连关闭键在内） -->
          <div v-if="!bare" class="sheet-head">
            <div class="h2 grow ell">{{ title }}</div>
            <slot name="head" />
            <button class="btn icon sm ghost" @click="$emit('close')"><Icon name="close" /></button>
          </div>
          <div class="sheet-main" :class="{ bare }"><slot /></div>
          <div v-if="$slots.foot" class="sheet-foot"><slot name="foot" /></div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { onBeforeUnmount, watch } from 'vue';
import Icon from './Icon.vue';
import { state } from '../lib/store.js';

const props = defineProps({ open: Boolean, title: String, width: Number, bare: Boolean, quick: Boolean });
const emit = defineEmits(['close']);
function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); emit('close'); } }
watch(() => props.open, (v) => document[v ? 'addEventListener' : 'removeEventListener']('keydown', onKey, true), { immediate: true });
onBeforeUnmount(() => document.removeEventListener('keydown', onKey, true));
</script>
