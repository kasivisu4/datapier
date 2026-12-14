import { useData } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import { h, type FunctionalComponent } from 'vue';
import './style.css';

/** A link to the app, or to a file beside it. The docs sit in its `docs/` folder. The target keeps VitePress from opening it as one of its own pages. */
const AppLink: FunctionalComponent<{ to?: string }> = ({ to = '' }, { slots }) =>
  h('a', { href: useData().site.value.base.replace(/docs\/$/, to), target: '_self', download: to ? '' : undefined }, slots.default?.());
AppLink.props = ['to'];

const open = () => h(AppLink, { class: 'open-app' }, () => 'Open the app');

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, { 'nav-bar-content-after': open, 'nav-screen-content-after': open }),
  enhanceApp({ app }: { app: import('vue').App }) { app.component('AppLink', AppLink); },
};
