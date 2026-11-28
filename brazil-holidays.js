/* Feriados nacionais: Lei 662/1949, Lei 6.802/1980, Lei 10.607/2002,
   Lei 14.759/2023 e calendário federal anual (Sexta-feira da Paixão). */
((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AldeckotBrazilHolidays = api;
})(typeof window !== 'undefined' ? window : null, () => {
  const years = new Map();
  const pad = number => String(number).padStart(2, '0');
  const key = (year, month, day) => `${year}-${pad(month)}-${pad(day)}`;
  function easter(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    return { month, day: (h + l - 7 * m + 114) % 31 + 1 };
  }
  function forYear(year) {
    year = Number(year);
    if (!Number.isInteger(year) || year < 1583 || year > 9999) return new Map();
    if (years.has(year)) return years.get(year);
    const fixed = [
      [1, 1, 'Confraternização Universal'], [4, 21, 'Tiradentes'],
      [5, 1, 'Dia Mundial do Trabalho'], [9, 7, 'Independência do Brasil'],
      [10, 12, 'Nossa Senhora Aparecida'], [11, 2, 'Finados'],
      [11, 15, 'Proclamação da República'], [12, 25, 'Natal']
    ];
    if (year >= 2024) fixed.push([11, 20, 'Dia Nacional de Zumbi e da Consciência Negra']);
    const holidays = new Map(fixed.map(([month, day, name]) =>
      [key(year, month, day), Object.freeze({ name, type: 'Feriado nacional' })]));
    const resurrection = easter(year);
    const goodFriday = new Date(Date.UTC(year, resurrection.month - 1, resurrection.day - 2));
    holidays.set(key(goodFriday.getUTCFullYear(), goodFriday.getUTCMonth() + 1, goodFriday.getUTCDate()),
      Object.freeze({ name: 'Paixão de Cristo', type: 'Feriado nacional' }));
    years.set(year, holidays);
    return holidays;
  }
  const on = date => forYear(Number(String(date).slice(0, 4))).get(String(date)) || null;
  return Object.freeze({ forYear, on });
});
