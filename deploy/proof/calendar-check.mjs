import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {calendarKeys} from "../engine/calendar.ts";

const rows = readFileSync(new URL("reference/calendar.tsv", import.meta.url), "utf8").trimEnd().split(/\r?\n/);
assert.equal(rows.length, 146097);
for (const row of rows) {
  const [y, m, d, dow, sanctoral, office, mass] = row.split("\t");
  const keys = calendarKeys(+y, +m, +d);
  assert.deepEqual(keys, {week:office, weekday:+dow, sanctoral}, row);
  assert.equal(calendarKeys(+y, +m, +d, true).week, mass, row);
}
console.log("146.097 datas conferidas contra Date.pm (1800–2199), incluindo as semanas distintas da Missa.");
