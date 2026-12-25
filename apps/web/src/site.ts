/** 網站標題：部署時的 Actions Variable SITE_TITLE（建置時帶成 VITE_SITE_TITLE）；之後改由伺服器的網站設定提供 */
export const SITE_TITLE = (import.meta.env.VITE_SITE_TITLE as string | undefined)?.trim() || '板橋高中學聯會數位系統';

/** 「開放功能」打開的功能代號；之後改由伺服器的網站設定提供，這一輪還沒有可以鎖的系統 */
export const OPEN_FEATURES: readonly string[] = [];
