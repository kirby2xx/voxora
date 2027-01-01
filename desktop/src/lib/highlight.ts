import { common, createLowlight } from 'lowlight';
const low = createLowlight(common);
export const highlight = (lang: string, text: string) => (low.registered(lang) ? low.highlight(lang, text) : null);
