import "server-only";
import { seatFields, type SeatField, type SeatMapping, type SeatMappings, type SeatReport, type SeatSource, type SeatScenario } from "@/types/seating";
import type { AnalysisResult, Citation, QueryPlan, SourceFile, TableRow } from "../storage/types";

import { createDatasets } from "./tools/datasets";
import { personIdColumn, seatOccupancy, rosterDemand, SeatDataIssue as DataIssue, type InventorySeat } from "./seat-roster";

const digits = (v: string) => v.replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const key = (v: unknown) => digits(String(v ?? "").normalize("NFKC")).toLowerCase().replace(/ي|ى/g,"ی").replace(/ك/g,"ک").replace(/[\s._\-‌ـ]+/gu,"");
// Preserve minus signs and identifier punctuation (e.g. basement -1 versus floor 1).
const identity = (v: string) => digits(v.normalize("NFKC")).trim().replace(/\s+/g," ").replace(/ي|ى/g,"ی").replace(/ك/g,"ک").toLowerCase();
const fmt = (v: number) => v.toLocaleString("fa-IR");
const aliases: Record<SeatField, string[]> = {
  building: ["ساختمان","نام ساختمان","شناسه ساختمان","کد ساختمان","building","buildingId","buildingCode","buildingName","siteName","buildingTitle","ساختمـان محل استقرار","building.name","building.title"],
  floor: ["طبقه","نام طبقه","شماره طبقه","شناسه طبقه","کد طبقه","floor","floorId","floorCode","floorName","floorNumber","floorTitle","level","floor.title"],
  capacity: ["ظرفیت","ظرفیت کل","ظرفیت سیت","تعداد کل صندلی","ظرفیت قابل استفاده","تعداد سیت","تعداد صندلی","کل سیت","تعداد کل سیت","ظرفیت صندلی","capacity","seatCapacity","totalSeats","seatCount","availableCapacityTotal","تعداد جایگاه"],
  people: ["افراد","تعداد افراد","تعداد نفرات","تعداد کارکنان","تعداد پرسنل","تعداد افراد مستقر","سیت اشغال شده","تعداد سیت اشغال شده","headcount","people","employeesCount","employeeCount","staffCount","occupiedSeats","usedSeats","personCount","requiredSeats"],
  free: ["سیت آزاد","تعداد سیت آزاد","سیت خالی","تعداد سیت خالی","صندلی خالی","freeSeats","vacantSeats","emptySeats"],
  seat: ["شناسه سیت","شماره سیت","کد سیت","شماره صندلی","شناسه صندلی","seatId","seatCode","seatNumber","deskId","deskNumber"],
  status: ["وضعیت سیت","وضعیت صندلی","وضعیت تخصیص","seatStatus","occupancyStatus","isOccupied","seat.status"],
  occupant: ["کد پرسنلی","شناسه نفر","شناسه پرسنل","شناسه کارمند","نام","نام کارمند","نام و نام خانوادگی","نام شخص مستقر","personId","personnelId","personnelCode","employeeId","employeeName","occupant","occupantName","assignedTo"],
};

export function hasSeatData(source: SourceFile) {
  return [source.columns ?? [], ...Object.values(source.sheetColumns ?? {})].some(columns => {
    const m = suggest(columns);
    return Boolean(m.building && (m.seat || m.capacity || (m.free && m.people)));
  });
}

export function isSeatReleaseQuestion(question: string) {
  const q = key(question);
  return /ساختمان|طبقه|building|floor/.test(q) && /پسبد|پسبگ|پسداد|پسمید|پسده|بفروش|فروش|واگذار|تخلیه|آزادکن|برگرد[او]|تحویل[بد]|release|vacate|giveup|close|sell/.test(q);
}

// Some JSON exports store building and employee as nested objects. Preserve a
// readable field path and use the same paths for automatic and manual mapping.
function prepareRows(source: SourceFile) {
  const base = source.rows ?? [];
  if (!base.some(row => Object.values(row).some(v => v !== null && typeof v === "object"))) {
    return { rows: base, columns: source.columns ?? [] };
  }
  const columns = new Set<string>();
  const rows = base.map(row => {
    const flat: TableRow = { ...row };
    function expand(value: unknown, path: string, depth: number) {
      if (!value || typeof value !== "object" || Array.isArray(value) || depth > 6) return;
      for (const [child,v] of Object.entries(value)) {
        const field = path + " › " + child;
        if (field in flat) continue;
        if (v !== null && typeof v === "object") expand(v,field,depth+1);
        else { flat[field] = v; columns.add(field); }
      }
    }
    for (const [field,v] of Object.entries(row)) {
      if (v !== null && typeof v === "object") expand(v,field,1);
      else if (v !== null && v !== undefined) columns.add(field);
    }
    return flat;
  });
  return { rows, columns: [...columns].filter(c => !c.startsWith("__")) };
}

function suggest(columns: string[]): SeatMapping {
  const mapping: SeatMapping = { mode: "counts" };
  for (const field of Object.keys(seatFields) as SeatField[]) {
    const accepted = new Set(aliases[field].map(key));
    const matches = columns.filter(c => accepted.has(key(c.replaceAll(" › ","."))));
    if (matches.length === 1) mapping[field] = matches[0];
  }
  // Prefer identity columns when both a label and an ID are present. A fuzzy
  // match is accepted only when unique; column order must not decide a join.
  const field = (pattern: RegExp, excluded: RegExp = /$^/) => {
    const matches = columns.filter(c => pattern.test(key(c)) && !excluded.test(key(c)));
    return matches.length === 1 ? matches[0] : undefined;
  };
  if (!mapping.building) mapping.building = field(/^(buildingid|buildingcode|شناسهساختمان|کدساختمان)$/u) ?? field(/building|ساختمان/u, /تعداد|ظرفیت|capacity/u);
  if (!mapping.floor) mapping.floor = field(/^(floorid|floorcode|شناسهطبقه|کدطبقه)$/u) ?? field(/floor|طبقه/u, /تعداد|ظرفیت|capacity/u);
  if (!mapping.seat) mapping.seat = field(/^(seat|desk|سیت|صندلی|جایگاه)$|(?:seat|desk)(?:id|code|number)$|(?:شناسه|کد|شماره)(?:سیت|صندلی|جایگاه)$/u);
  mapping.occupant = personIdColumn(columns) ?? mapping.occupant;
  if (mapping.seat && !mapping.status) mapping.status = field(/^(status|وضعیت)$/u);
  if (!mapping.capacity && mapping.seat && !(mapping.free && mapping.people)) mapping.mode = "seats";
  return mapping;
}

function requireData(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DataIssue(message);
}
function count(value: unknown, column: string) {
  const s = digits(String(value ?? "").trim());
  requireData(/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)(?:[.٫]0+)?$/.test(s), `«${column}» باید تعداد صحیح و نامنفی داشته باشد.`);
  const n = Number(s.replace(/[,٬]/g,"").replace("٫","."));
  requireData(Number.isSafeInteger(n), `مقدار «${column}» از محدوده محاسبه خارج است.`);
  return n;
}
function label(v: unknown) {
  return typeof v === "number" || typeof v === "string" ? String(v).trim() : "";
}

function readCounts(row: TableRow, m: SeatMapping, hasRoster: boolean) {
  if (m.mode === "counts") {
    const used = m.people ? count(row[m.people],m.people) : undefined;
    const free = m.free ? count(row[m.free],m.free) : undefined;
    const cap = m.capacity ? count(row[m.capacity],m.capacity) : used! + free!;
    requireData(free === undefined || free <= cap, "تعداد صندلی آزاد از ظرفیت بیشتر است.");
    requireData(used === undefined || free === undefined || used + free === cap, "جمع افراد و سیت‌های خالی با ظرفیت ثبت‌شده سازگار نیست.");
    return { cap, people: used ?? (free !== undefined ? cap - free : 0) };
  }
  const person = m.occupant ? row[m.occupant] : undefined;
  if (m.occupant) requireData(person == null || typeof person === "string" || typeof person === "number", `«${m.occupant}» باید نام یا شناسه باشد.`);
  const assigned = label(person) !== "";
  if (!m.status) return { cap: 1, people: Number(assigned) };
  const status = seatOccupancy(row[m.status]);
  requireData(status, `وضعیت «${String(row[m.status] ?? "")}» در ستون «${m.status}» مشخص نیست. از وضعیت آزاد، اشغال یا خارج از سرویس استفاده کنید.`);
  requireData(!m.occupant || assigned === (status === "occupied") || (hasRoster && !assigned && status === "occupied"), "وضعیت سیت با شخص مستقر سازگار نیست.");
  return { cap: Number(status !== "unavailable"), people: Number(status === "occupied") };
}

type Place = { name: string; cap: number; people: number; citation: Citation };
function add(places: Map<string,Place>, id: string, name: string, cap: number, people: number, citation: Citation) {
  const place = places.get(id) ?? { name, cap: 0, people: 0, citation };
  place.cap += cap;
  place.people += people;
  places.set(id, place);
}
function scenario(label: string, places: Map<string,Place>, capacity: number, people: number): SeatScenario {
  const sorted = [...places.values()].sort((a,b) => a.cap - b.cap || a.people - b.people || a.name.localeCompare(b.name,"fa"));
  const result: SeatScenario = { label, steps: [] };
  let remaining = capacity;
  for (const place of sorted) {
    const after = remaining - place.cap;
    if (after < people) {
      result.next = { place: place.name, shortfall: people-after };
      break;
    }
    remaining = after;
    result.steps.push({ place: place.name, citation: place.citation, released: place.cap, remaining, spare: remaining-people });
  }
  return result;
}

function validateMapping(s: SeatSource, hasRoster = false) {
  const m = s.mapping;
  const fields: SeatField[] = m.mode === "counts" ? ["building","floor","capacity","people","free"] : ["building","floor","seat","status","occupant"];
  const used = fields.map(f => m[f]).filter((c): c is string => Boolean(c));
  requireData(used.every(c => s.columns.includes(c)) && new Set(used).size === used.length, "ستون‌های انتخاب‌شده باید موجود و متمایز باشند.");
  requireData(m.building, "ستون نام ساختمان مشخص نیست.");
  if (m.mode === "counts") {
    requireData((hasRoster && m.capacity && !m.people && !m.free) || [m.capacity,m.people,m.free].filter(Boolean).length >= 2, "برای ردیف‌های تعدادی، دو ستون از «ظرفیت قابل استفاده»، «تعداد افراد» و «سیت خالی» لازم است.");
  } else {
    requireData(m.status || m.occupant, "برای هر صندلی، وضعیت اشغال یا شخص مستقر لازم است.");
  }
}

function seatTables(files: SourceFile[]) {
  return files.flatMap(file => {
    const datasets = createDatasets([file]);
    const multi = datasets.size > 1;
    return [...datasets.values()].map(dataset => ({
      ...file, rows: dataset.rows, columns: dataset.columns,
      mappingKey: multi ? dataset.id : file.id, sheet: dataset.citations[0].sheet,
    }));
  });
}

export function planSeating(question: string, plan: QueryPlan, files: SourceFile[], overrides: SeatMappings): AnalysisResult {
  const tables = seatTables(files);
  const prepared = tables.map(prepareRows);
  const mappings = tables.map((s,i) => overrides[s.mappingKey] ?? suggest(prepared[i].columns));
  const inventoryTable = (m: SeatMapping, rows: TableRow[]) => Boolean(m.mode === "seats" && m.seat && (m.status ||
    (m.occupant && rows.length && rows.every(row => label(row[m.seat!])) && rows.some(row => !label(row[m.occupant!])))));
  const hasSeatInventory = mappings.some((m, i) => inventoryTable(m, prepared[i].rows));
  const sources = tables.map((s,i) => {
    const columns = prepared[i].columns;
    const mapping = mappings[i];
    const role: SeatSource["role"] = inventoryTable(mapping, prepared[i].rows) ? "seat_inventory"
      : personIdColumn(columns) && !mapping.capacity && !mapping.people && !mapping.free ? "people_roster"
      : mapping.mode === "counts" && (mapping.capacity || (mapping.people && mapping.free)) ? "capacity"
      : columns.some(c => ["نامساختمان","نامطبقه","buildingname","floorname"].includes(key(c))) ? "building_lookup" : "supporting";
    return { id: s.id, mappingKey: s.mappingKey, sheet: s.sheet, name: s.name, columns, mapping, role };
  });
  const report: SeatReport = { kind: "seating", sources, answer: "", scenarios: [] };
  const buildings = new Map<string,Place>(), floors = new Map<string,Place>();
  const seatKeys = new Set<string>();
  const occupantIds = new Set<string>();
  const inventory: InventorySeat[] = [];
  const proofs: AnalysisResult["citations"] = [];
  const rosters = sources.flatMap((s,i) => s.role === "people_roster" ? [{ source: s, rows: prepared[i].rows }] : []);
  const locationOwners = new Map<string, { id: string; counts: boolean }>();
  let capacity = 0, people = 0, matchedRows = 0, floorsComplete = true;
  let location = "";
  try {
    requireData(sources.length, "برای این محاسبه یک فایل جدولی انتخاب کنید.");
    const activeSources = hasSeatInventory ? sources.map((source,i) => ({ source, table: tables[i], rows: prepared[i].rows })).filter(x => x.source.role === "seat_inventory")
      : sources.map((source,i) => ({ source, table: tables[i], rows: prepared[i].rows })).filter(x => x.source.role === "capacity");
    requireData(activeSources.length > 0, "فایل ظرفیت سیت یا فایل فهرست سیت‌ها پیدا نشد. ستون‌های ظرفیت یا شناسهٔ سیت و تخصیص در فایل‌های انتخاب‌شده قابل تشخیص نیست. فایل نفرات به‌تنهایی ظرفیت کل و سیت خالی را مشخص نمی‌کند.");
    const buildingNames = new Map<string,string>(), floorNames = new Map<string,string>();
    if (hasSeatInventory) for (const [i,source] of sources.entries()) {
      if (source.role !== "building_lookup") continue;
      const cols = source.columns;
      const idColumn = cols.find(c => ["شناسهساختمان","کدساختمان","buildingid","buildingcode"].includes(key(c)));
      const nameColumn = cols.find(c => ["نامساختمان","buildingname","buildingtitle"].includes(key(c)));
      const floorIdColumn = cols.find(c => ["شناسهطبقه","کدطبقه","floorid","floorcode"].includes(key(c)));
      const floorNameColumn = cols.find(c => ["نامطبقه","شمارهطبقه","floorname","floortitle"].includes(key(c)));
      for (const row of prepared[i].rows) {
        const buildingId = idColumn ? label(row[idColumn]) : "";
        const floorId = floorIdColumn ? label(row[floorIdColumn]) : "";
        if (buildingId && nameColumn && label(row[nameColumn])) buildingNames.set(identity(buildingId),label(row[nameColumn]));
        if (buildingId && floorId && floorNameColumn && label(row[floorNameColumn])) floorNames.set(JSON.stringify([identity(buildingId),identity(floorId)]),label(row[floorNameColumn]));
      }
    }
    for (const {source:s,table:source,rows:sourceRows} of activeSources) {
      const m = s.mapping;
      location = s.name;
      if (!overrides[s.mappingKey] && m.seat && m.status && (m.capacity || m.free || m.people)) {
        throw new DataIssue("هم ستون‌های صندلی و هم مقادیر تعدادی وجود دارند. در تنظیم ستون‌ها مشخص کنید هر ردیف یک صندلی است یا یک گروه مستقل.");
      }
      validateMapping(s, rosters.length > 0);
      requireData(sourceRows.length, "جدول ردیفی ندارد.");
      requireData(!source.warnings?.some(w => /متوقف شد|محدود شد|بارگذاری نشدند/.test(w)), "بارگذاری این جدول به سقف ردیف رسید. بخش‌های مستقل و کامل داده را انتخاب کنید.");
      for (const [index,row] of sourceRows.entries()) {
        location = `${s.name}${s.mappingKey === s.id ? "" : " / " + s.sheet}، ردیف ${fmt(Number(row.__row) || index + 1)}`;
        const buildingId = label(row[m.building!]), floorId = m.floor ? label(row[m.floor]) : "";
        const building = buildingNames.get(identity(buildingId)) ?? buildingId;
        const floor = floorId ? floorNames.get(JSON.stringify([identity(buildingId),identity(floorId)])) ?? floorId : "";
        requireData(building, "نام ساختمان خالی یا نامعتبر است.");
        requireData(![building,floor].some(x => /^(?:جمع|جمعکل|مجموع|کل|total|grandtotal|subtotal)$/.test(key(x))), "ردیف جمع با ردیف‌های جزئی مخلوط شده است.");
        const placeKey = JSON.stringify([identity(buildingId),identity(floorId)]);
        const owner = hasSeatInventory ? undefined : locationOwners.get(placeKey);
        const noSeatId = m.mode === "counts" || !m.seat;
        requireData(!owner || owner.id === s.mappingKey || (!owner.counts && !noSeatId), "این مکان در چند فایل انتخاب شده و شناسه سیت برای تطبیق آن‌ها وجود ندارد. گزارش‌های هم‌پوشان را جدا انتخاب کنید.");
        if (!hasSeatInventory) locationOwners.set(placeKey, { id: s.mappingKey, counts: noSeatId });
        if (m.mode === "seats" && m.seat) {
          const id = label(row[m.seat]);
          requireData(id, "شناسه سیت خالی است.");
          const seatKey = JSON.stringify([identity(buildingId),identity(floorId),identity(id)]);
          requireData(!seatKeys.has(seatKey), "شناسه سیت در همین ساختمان و طبقه تکراری است.");
          seatKeys.add(seatKey);
        }
        const n = readCounts(row, m, rosters.length > 0);
        if (rosters.length && m.seat) inventory.push({ building: identity(buildingId), floor: identity(floorId),
          seat: identity(label(row[m.seat])), occupied: n.people > 0,
          person: m.occupant && personIdColumn([m.occupant]) ? identity(label(row[m.occupant])) : "" });
        if (m.mode === "seats" && m.occupant && personIdColumn([m.occupant])) {
          const occupant = identity(label(row[m.occupant]));
          requireData(!occupant || !occupantIds.has(occupant), "یک شناسهٔ نفر به چند سیت تخصیص داده شده است.");
          if (occupant) occupantIds.add(occupant);
        }
        const ref = { sourceId: source.id, sourceName: source.name, sheet: s.sheet, rowNumber: Number(row.__row) || index + 1 };
        if (!index) proofs.push(ref);
        capacity += n.cap;
        people += n.people;
        requireData(Number.isSafeInteger(capacity) && Number.isSafeInteger(people), "مجموع از محدوده محاسبه خارج است.");
        add(buildings,identity(buildingId),building,n.cap,n.people,ref);
        if (floor) add(floors,placeKey,`${building}، طبقه ${floor}`,n.cap,n.people,ref);
        else floorsComplete = false;
        matchedRows++;
      }
    }
    location = "";
    if (!hasSeatInventory && rosters.length && activeSources.some(item => item.source.mapping.people || item.source.mapping.free)) {
      throw new DataIssue("هم تعداد اشغال تجمیعی و هم فهرست نفرات وجود دارد؛ ارتباط آن‌ها برای جلوگیری از دوباره‌شماری مشخص نیست.");
    }
    const roster = rosters.length ? rosterDemand(rosters, inventory, !hasSeatInventory) : undefined;
    const occupiedSeats = people;
    if (roster) { people = roster.demand; matchedRows += roster.rowsRead; proofs.push(...roster.citations); }
    const ignored = sources.filter(s => hasSeatInventory && s.role !== "seat_inventory" && s.role !== "people_roster").map(s => s.name);
    const lines = [hasSeatInventory
      ? `از ${fmt(matchedRows - (roster?.rowsRead ?? 0))} ردیف فهرست سیت‌ها، ${fmt(capacity)} سیت قابل استفاده و ${fmt(occupiedSeats)} سیت اشغال‌شده محاسبه شد.`
      : `از ${fmt(matchedRows)} ردیف ظرفیت، ${fmt(capacity)} سیت قابل استفاده و نیاز به ${fmt(people)} سیت محاسبه شد.`];
    if (roster) lines.push(`فهرست نفرات ${fmt(roster.rosterSize)} نفر یکتا دارد. با احتساب اشغال‌های ثبت‌شده، برای ${fmt(people)} نفر سیت لازم است.`);
    if (hasSeatInventory && activeSources.some(item => item.source.mapping.mode === "seats" && !item.source.mapping.status)) lines.push("ستون وضعیت سیت در فایل موجود نیست؛ سیت‌های دارای شناسه که شخصی به آن‌ها تخصیص ندارد، آزاد فرض شدند. اگر سیت خراب یا غیرقابل‌استفاده دارید، فایل وضعیت را اضافه کنید.");
    if (ignored.length) lines.push(`فایل‌های تکمیلی برای شمارش ظرفیت دوباره شمرده نشدند: ${ignored.join("، ")}.`);
    if (!roster && activeSources.some(s => s.source.mapping.mode === "seats")) lines.push("در فایل سیت‌ها، هر سیت اشغال‌شده معادل یک نفر در نظر گرفته شد.");
    if (activeSources.some(s => s.source.mapping.mode === "counts")) lines.push("تعدادهای هر ردیف ظرفیت به‌عنوان یک گروه مستقل جمع شدند.");
    const findings: string[] = [];
    if (capacity < people) findings.push(`هم‌اکنون ${fmt(people-capacity)} سیت کم است. واگذاری پیشنهاد نمی‌شود.`);
    else {
      lines.push(`ظرفیت مازاد ${fmt(capacity-people)} سیت است. فرض محاسبه این است که هر نفر یک سیت می‌خواهد و جابه‌جایی بین مکان‌ها آزاد است.`);
      const q = key(question), wantFloors = /طبقه|floor/.test(q);
      if (!wantFloors || /ساختمان|building/.test(q)) report.scenarios.push(scenario("واگذاری ساختمان",buildings,capacity,people));
      if (wantFloors && floorsComplete) report.scenarios.push(scenario("واگذاری طبقه",floors,capacity,people));
      if (wantFloors && !floorsComplete) lines.push("برای محاسبه جداگانه طبقات، نام طبقه باید برای تمام ردیف‌ها مشخص باشد.");
      if (report.scenarios.length) lines.push("برای واگذاری بیشترین تعداد مکان، ابتدا مکان‌های کم‌ظرفیت‌تر بررسی شدند." + (report.scenarios.length > 1 ? " دو برنامه جایگزین هم هستند. فقط یکی را اجرا کنید." : ""));
      for (const sc of report.scenarios) {
        const first = sc.steps[0], last = sc.steps.at(-1);
        if (first) proofs.unshift(first.citation);
        findings.push(first && last ? `${sc.label} از «${first.place}» شروع می‌شود. پس از ${fmt(sc.steps.length)} واگذاری، ${fmt(last.remaining)} سیت باقی می‌ماند.` : `${sc.label} ممکن نیست. با واگذاری «${sc.next?.place}» هم ${fmt(sc.next?.shortfall ?? 0)} سیت کم می‌آید.`);
      }
    }
    report.capacity = capacity;
    report.demand = people;
    report.answer = [...findings, ...lines].join("\n");
  } catch (error) {
    if (!(error instanceof DataIssue)) throw error;
    report.issue = true;
    report.answer = location && !error.message.includes("—") ? location + " — " + error.message : error.message;
  }
  return { plan, answerData: report, matchedRows, citations: report.issue ? [] : [...proofs, ...sources.filter(s => s.role === "building_lookup").map(s => ({ sourceId: s.id, sourceName: s.name, sheet: s.sheet }))] };
}
