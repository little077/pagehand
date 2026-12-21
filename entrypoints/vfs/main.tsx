import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { applyAppearanceToDocument } from '@/lib/config/appearance';
import { loadUiSettings, UI_SETTINGS_STORAGE_KEY } from '@/lib/config/ui-settings';
import '../sidepanel/styles.css';
import { VfsPage } from './VfsPage';

// 文件页也是产品界面：跟随主题与全局字体，但不参与对话字号缩放。
function applyAppearance(): void {
  void loadUiSettings().then((settings) =>
    applyAppearanceToDocument(settings, { chatScale: false }),
  );
}

applyAppearance();
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && UI_SETTINGS_STORAGE_KEY in changes) applyAppearance();
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(<VfsPage />);
