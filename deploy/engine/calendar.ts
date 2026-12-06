// Gregorian temporal and sanctoral keys from DivinumOfficium::Date (466cc680).
const dayMs = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const utcDay = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / dayMs;
const weekday = (ordinal: number) => ((ordinal + 4) % 7 + 7) % 7;

export function easter(year: number) {
  const golden = year % 19;
  const century = Math.floor(year / 100);
  const epact = (century - Math.floor(century / 4) - Math.floor((8 * century + 13) / 25) + 19 * golden + 15) % 30;
  const correction = epact === 29 || (epact === 28 && golden > 10) ? 1 : 0;
  const moon = epact - correction;
  const sunday = (year + Math.floor(year / 4) + moon + 2 - century + Math.floor(century / 4)) % 7;
  return utcDay(year, 3, 28 + moon - sunday);
}

export function calendarKeys(year: number, month: number, day: number, mass = false) {
  if (![year, month, day].every(Number.isInteger) || year < 1582 || year > 9999) throw new RangeError("Data inválida");
  const today = utcDay(year, month, day);
  const actual = new Date(today * dayMs);
  if (actual.getUTCMonth() + 1 !== month || actual.getUTCDate() !== day) throw new RangeError("Data inválida");
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const saint = month === 2 && leap && day >= 24 ? (day === 24 ? 29 : day - 1) : day;
  const christmas = utcDay(year, 12, 25);
  const advent = christmas - (weekday(christmas) || 7) - 21;
  const ordinary = utcDay(year, 1, 13) - weekday(utcDay(year, 1, 6));
  const pascha = easter(year);
  let week: string;
  if (today >= christmas) week = "Nat" + day;
  else if (today >= advent) week = "Adv" + (1 + Math.floor((today - advent) / 7));
  else if (today < ordinary) week = "Nat" + pad(day);
  else if (today < pascha - 63) week = "Epi" + (1 + Math.floor((today - ordinary) / 7));
  else if (today < pascha - 42) week = "Quadp" + (1 + Math.floor((today - pascha + 63) / 7));
  else if (today < pascha) week = "Quad" + (1 + Math.floor((today - pascha + 42) / 7));
  else if (today < pascha + 56) week = "Pasc" + Math.floor((today - pascha) / 7);
  else {
    const afterPentecost = Math.floor((today - pascha - 49) / 7);
    const untilAdvent = Math.ceil((advent - today) / 7);
    if (afterPentecost < 23) week = "Pent" + pad(afterPentecost);
    else if (untilAdvent < 2) week = "Pent24";
    else if (afterPentecost === 23) week = "Pent23";
    else week = (mass ? "PentEpi" : "Epi") + (8 - untilAdvent);
  }
  return {week, weekday: weekday(today), sanctoral: pad(month) + "-" + pad(saint)};
}
