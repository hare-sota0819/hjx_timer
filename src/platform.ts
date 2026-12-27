// The preload bridge reports the host OS. Apple Reminders/Calendar and the
// menu-bar timer exist only on macOS; every other feature is shared.
export const platform = window.focusdesk?.platform ?? 'darwin';
export const isMac = platform === 'darwin';
export const deviceName = isMac ? 'Mac' : platform === 'web' ? '기기' : 'PC';
export const settingsLabel = isMac ? '설정 및 연동' : '설정';
// Lets the stylesheet make room for the Windows caption buttons.
document.documentElement.dataset.platform = platform;
/** "Ctrl+B" or "⌘B": how a shortcut is written on this computer. */
export const keyLabel = (key: string) => (isMac ? `⌘${key}` : `Ctrl+${key}`);
