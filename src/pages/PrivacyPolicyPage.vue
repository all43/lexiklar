<template>
  <f7-page name="privacy-policy">
    <f7-navbar :title="t('settings.privacyPolicy')" back-link />
    <f7-block class="privacy-content" v-html="privacyBody" />
  </f7-page>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { t } from "../js/i18n.js";
import privacyHtml from "../../public/privacy.html?raw";

const privacyBody = computed(() => {
  const match = privacyHtml.match(/<body>([\s\S]*?)<\/body>/i);
  let html = match ? match[1] : privacyHtml;
  // Remove standalone web nav and redundant <h1> since the Framework7 navbar provides them
  html = html.replace(/<nav[\s\S]*?<\/nav>/i, "");
  html = html.replace(/<h1>.*?<\/h1>/i, "");
  return html.trim();
});
</script>

<style scoped>
.privacy-content :deep(h2) {
  font-size: 1.15rem;
  margin-top: 1.5rem;
  margin-bottom: 0.5rem;
}

.privacy-content :deep(p),
.privacy-content :deep(ul) {
  margin: 0.5rem 0;
  line-height: 1.5;
}

.privacy-content :deep(ul) {
  padding-left: 1.25rem;
}

.privacy-content :deep(.updated) {
  color: var(--f7-text-color-gray, #636366);
  font-size: 0.9rem;
  margin-bottom: 1.25rem;
}
</style>
