// In-memory ring buffer of events and errors for the Diagnostics report.
// Never log image data or document / file names.
import { LOG_BUFFER_SIZE } from './config.js';

export function createLog(size = LOG_BUFFER_SIZE, sink = console) {
  const entries = [];
  const serialize = (data) => {
    if (data instanceof Error || (data && typeof data === 'object' && 'stack' in data && 'message' in data)) {
      return { name: data.name, message: data.message, stack: data.stack };
    }
    return data;
  };
  const add = (level, event, data) => {
    const entry = { time: new Date().toISOString(), level, event };
    if (data !== undefined) entry.data = serialize(data);
    entries.push(entry);
    if (entries.length > size) entries.splice(0, entries.length - size);
    sink?.[level]?.(`[${event}]`, data ?? '');
  };
  return {
    info: (event, data) => add('info', event, data),
    warn: (event, data) => add('warn', event, data),
    error: (event, data) => add('error', event, data),
    getEntries: () => entries.slice(),
  };
}

export const log = createLog();
