// 先引入全局样式，组件自己的样式排在后面，优先级更高
import './style/tokens.css';
import './style/glass.css';
import { createApp } from 'vue';
import App from './App.vue';
import { glow, tilt, ink, pill, installRipple } from './lib/fx.js';
import { installScrollbar } from './lib/scrollbar.js';

installRipple();
createApp(App).directive('glow', glow).directive('tilt', tilt).directive('ink', ink).directive('pill', pill).mount('#app');
installScrollbar();
