// User settings (P1–P2: localStorage, SPEC §12).
const get = (key, fallback) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const set = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode: the setting lasts for this session only
    memory[key] = value;
  }
};
const memory = {};

export const getAutoCrop = () => (memory.autoCrop ?? get('autoCrop', '1')) !== '0';
export const setAutoCrop = (on) => set('autoCrop', on ? '1' : '0');
// Live outline on the camera preview (default off: detection runs after each shot anyway, and
// the preview loop costs battery and CPU on weak phones).
export const getLiveOutline = () => (memory.liveOutline ?? get('liveOutline', '0')) === '1';
export const setLiveOutline = (on) => set('liveOutline', on ? '1' : '0');
// Filter for new pages (SPEC §6.6): 'enhance' removes shadows and the lamp's colour cast (D31).
export const FILTERS = ['original', 'enhance', 'gray', 'bw'];
export const getDefaultFilter = () => {
  const value = memory.filter ?? get('filter', 'enhance');
  return FILTERS.includes(value) ? value : 'enhance';
};
export const setDefaultFilter = (value) => set('filter', value);
