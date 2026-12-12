import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

export const safeParseDate = (value: any): Date | null => {
  try {
    if (value === null || value === undefined || value === '') return null;
    let d: Date;
    if (value instanceof Date) {
      d = value;
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) return null;
      d = new Date(value);
    } else if (typeof value === 'object') {
      if (typeof value.toDate === 'function') {
        d = value.toDate();
      } else if (typeof value.toMillis === 'function') {
        d = new Date(value.toMillis());
      } else if (typeof value.seconds === 'number') {
        d = new Date(value.seconds * 1000);
      } else if (typeof value._seconds === 'number') {
        d = new Date(value._seconds * 1000);
      } else {
        return null;
      }
    } else {
      const str = String(value).trim();
      if (!str) return null;
      const brDateMatch = str.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/);
      if (brDateMatch) {
        const [, day, month, year, timePart] = brDateMatch;
        d = new Date(`${year}-${month}-${day}T${timePart || '12:00:00'}`);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        d = new Date(`${str}T12:00:00`);
      } else {
        d = new Date(str);
      }
    }
    if (!(d instanceof Date) || isNaN(d.getTime())) return null;
    return d;
  } catch {
    return null;
  }
};

export const safeToISODate = (value: any, fallback?: string): string => {
  const d = safeParseDate(value);
  if (d) return d.toISOString().split('T')[0];
  return fallback !== undefined ? fallback : new Date().toISOString().split('T')[0];
};

export const safeToISOString = (value: any, fallback?: string): string => {
  const d = safeParseDate(value);
  if (d) return d.toISOString();
  return fallback !== undefined ? fallback : new Date().toISOString();
};

export const safeFormat = (date: any, formatStr: string, options?: any) => {
  try {
    const d = safeParseDate(date);
    if (!d) return '---';
    return format(d, formatStr, { locale: ptBR, ...options });
  } catch (error) {
    console.error('Date formatting error:', error, date);
    return '---';
  }
};

export const safeFormatISO = (dateStr: any, formatStr: string, options?: any) => {
  try {
    const d = safeParseDate(dateStr);
    if (!d) return '---';
    return format(d, formatStr, { locale: ptBR, ...options });
  } catch (error) {
    console.error('ISO Date formatting error:', error, dateStr);
    return '---';
  }
};

export const addBusinessDays = (startDate: Date | string = new Date(), daysToAdd: number = 10): string => {
  try {
    let current = new Date(startDate);
    if (isNaN(current.getTime())) current = new Date();
    let added = 0;
    while (added < daysToAdd) {
      current.setDate(current.getDate() + 1);
      const day = current.getDay();
      if (day !== 0 && day !== 6) {
        added++;
      }
    }
    return format(current, 'yyyy-MM-dd');
  } catch (err) {
    return format(new Date(), 'yyyy-MM-dd');
  }
};

