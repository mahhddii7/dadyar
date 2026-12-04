import type { SeatSource } from "@/types/seating";
import type { Citation, TableRow } from "../storage/types";
import { normalizeText } from "./values";

export class SeatDataIssue extends Error {}
export const normalizeField = (s: string) => normalizeText(s).replace(/[\s._\-›]/gu, "");
const states = {
  occupied: ["occupied","assigned","true","1","اشغال","اشغال شده","پر","تخصیص یافته","تخصیص داده شده","استفاده شده","مستقر"],
  vacant: ["free","vacant","empty","available","unassigned","false","0","آزاد","خالی","تخصیص نیافته","بدون تخصیص"],
  unavailable: ["unavailable","blocked","out of service","broken","خراب","غیر قابل استفاده","مسدود","خارج از سرویس"],
} as const;
const seatStates = new Map(Object.entries(states).flatMap(([state, words]) => words.map(word => [normalizeField(word), state] as const)));
export function seatOccupancy(value: unknown) {
  const raw = String(value ?? "").trim();
  return raw.startsWith("-") ? undefined : seatStates.get(normalizeField(raw));
}

const personFields = ["شناسه نفر", "شناسه پرسنل", "شناسه کارمند", "کد پرسنلی", "personId", "personnelId", "personnelCode", "employeeId", "userId"].map(normalizeField);

export function personIdColumn(columns: string[]) {
  return columns.find(c => personFields.includes(normalizeField(c)));
}

export type InventorySeat = { building: string; floor: string; seat: string; person: string; occupied: boolean };
type Roster = { source: SeatSource; rows: TableRow[] };

export function rosterDemand(rosters: Roster[], inventory: InventorySeat[], capacityOnly = false) {
  const ids = new Set<string>();
  const inventoryById = new Map<string, InventorySeat[]>();
  const inventoryPerson = new Map<string, InventorySeat>();
  const assigned = new Map<InventorySeat, string>();
  const citations: Citation[] = [];
  for (const item of inventory) {
    const list = inventoryById.get(item.seat) ?? [];
    list.push(item);
    inventoryById.set(item.seat, list);
    if (item.person) {
      if (inventoryPerson.has(item.person)) throw new SeatDataIssue(`شناسهٔ نفر «${item.person}» به چند سیت تخصیص دارد. ابتدا تخصیص را روشن کنید.`);
      inventoryPerson.set(item.person, item);
    }
  }
  const rosterSeat = new Map<string, InventorySeat>();
  let rowsRead = 0;
  for (const { source, rows } of rosters) {
    const personCol = personIdColumn(source.columns)!;
    const { seat, building, floor } = source.mapping;
    for (const [index, row] of rows.entries()) {
      const rowNumber = Number(row.__row) || index + 1;
      const ref = { sourceId: source.id, sourceName: source.name, sheet: String(row.__sheet ?? "جدول"), rowNumber };
      const problem = (reason: string) => new SeatDataIssue(`${source.name}${source.mappingKey === source.id ? "" : " / " + source.sheet}، ردیف ${rowNumber.toLocaleString("fa-IR")} — ${reason}`);
      const person = normalizeText(row[personCol]);
      if (!person) throw problem("شناسهٔ نفر خالی است. تعداد نفرات یکتا قابل تأیید نیست.");
      rowsRead++;
      ids.add(person);
      if (!index) citations.push(ref);
      const seatId = seat && normalizeText(row[seat]);
      if (!seatId || capacityOnly) continue;
      const b = building && normalizeText(row[building]), f = floor && normalizeText(row[floor]);
      const matches = (inventoryById.get(seatId) ?? []).filter(i => (!b || i.building === b) && (!f || i.floor === f));
      if (matches.length !== 1) throw problem("سیت این نفر در فهرست سیت‌ها پیدا نشد یا در چند مکان مشترک است. ساختمان و طبقهٔ تخصیص را مشخص کنید.");
      const match = matches[0];
      if (!match.occupied || (match.person && match.person !== person)
          || (assigned.has(match) && assigned.get(match) !== person) || (rosterSeat.has(person) && rosterSeat.get(person) !== match)
          || (inventoryPerson.has(person) && inventoryPerson.get(person) !== match)) {
        throw problem("تخصیص نفر و وضعیت یا مالک سیت در دو فایل هم‌خوان نیست.");
      }
      assigned.set(match, person);
      rosterSeat.set(person, match);
    }
  }
  // An occupied seat alone is not proof that an unassigned roster member is
  // the same person. Require a link before using a definitive headcount.
  for (const item of inventory) {
    if (item.occupied && !item.person && !assigned.has(item)) throw new SeatDataIssue("سیت اشغال‌شده‌ای به نفر مشخصی وصل نیست. شناسهٔ نفر یا تخصیص متناظر را تکمیل کنید تا کسی دوباره شمرده نشود.");
  }
  const demand = new Set([...inventoryPerson.keys(), ...ids]).size;
  return { demand, rowsRead, citations, rosterSize: ids.size };
}
