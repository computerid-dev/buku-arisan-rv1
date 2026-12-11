'use strict';

/* Pembantu umum dan perhitungan arisan. Tidak menyentuh tampilan. */

const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

// Nilai awal saat membuat kelompok baru; semuanya bisa diubah per kelompok.
const KINDS = {
  weekly: { label: 'Mingguan', unit: 'minggu', slots: 21, fee: 50000, prize: 1000000 },
  monthly: { label: 'Bulanan', unit: 'bulan', slots: 11, fee: 300000, prize: 3000000 }
};

const pad = (n) => String(n).padStart(2, '0');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const digitsOf = (s) => String(s || '').replace(/\D/g, '');
const fmtNum = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const rupiah = (n) => `Rp ${fmtNum(n)}`;
const parseMoney = (s) => Number(digitsOf(s)) || 0;
const waNumber = (s) => {
  const n = digitsOf(s);
  return n.startsWith('0') ? `62${n.slice(1)}` : n;
};

const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parseDate = (s) => new Date(`${s}T12:00:00`);
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return ymd(d); };
const addMonths = (s, n) => {
  const d = parseDate(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return ymd(d);
};
const fmtDate = (s) => { const d = parseDate(s); return `${DAYS[d.getDay()]}, ${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };

/* ---------- Model ----------
   member: { id, name, phone, wa }
   group : { id, name, kind, slots, fee, prize, start, seats: [memberId|null], paid: {"r-s": "YYYY-MM-DD"}, given: {r: "YYYY-MM-DD"} }
   Nomor (seat) n menerima hadiah pada putaran n, urutan sudah ditentukan dari awal. */

const members = () => Store.data.members;
const groups = () => Store.data.groups;
const memberById = (id) => members().find((m) => m.id === id) || null;
const groupById = (id) => groups().find((g) => g.id === id) || null;

const roundDue = (g, r) => (g.kind === 'monthly' ? addMonths(g.start, r - 1) : addDays(g.start, 7 * (r - 1)));

// 0 = belum dimulai
const currentRound = (g) => {
  const now = today();
  let cur = 0;
  for (let r = 1; r <= g.slots; r++) if (roundDue(g, r) <= now) cur = r;
  return cur;
};

const kasPerRound = (g) => g.fee * g.slots - g.prize;
const seatMember = (g, seat) => memberById(g.seats[seat - 1]);
const isPaid = (g, r, s) => Boolean(g.paid[`${r}-${s}`]);

function roundStats(g, r) {
  let count = 0;
  for (let s = 1; s <= g.slots; s++) if (isPaid(g, r, s)) count += 1;
  return { count, collected: count * g.fee, target: g.slots * g.fee };
}

const holdingsOf = (memberId) => {
  const out = [];
  groups().forEach((g) => g.seats.forEach((id, i) => { if (id === memberId) out.push({ g, seat: i + 1 }); }));
  return out;
};

// Gandeng: satu orang memegang nomor di 2 kelompok atau lebih
const gandengCount = (memberId) => {
  const n = holdingsOf(memberId).length;
  return n >= 2 ? n : 0;
};

// Setoran yang sudah jatuh tempo (sampai hari ini) dan belum dibayar
function dueItemsOf(memberId) {
  const now = today();
  const items = [];
  holdingsOf(memberId).forEach(({ g, seat }) => {
    for (let r = 1; r <= g.slots; r++) {
      const due = roundDue(g, r);
      if (due > now) break;
      if (!isPaid(g, r, seat)) items.push({ g, r, seat, due, amount: g.fee });
    }
  });
  return items.sort((a, b) => a.due.localeCompare(b.due) || a.g.name.localeCompare(b.g.name));
}

function allDue() {
  return members().map((m) => ({ m, items: dueItemsOf(m.id) })).filter((x) => x.items.length)
    .sort((a, b) => b.items.reduce((s, i) => s + i.amount, 0) - a.items.reduce((s, i) => s + i.amount, 0));
}

const sumAmount = (items) => items.reduce((total, i) => total + i.amount, 0);

function groupStatus(g) {
  const cur = currentRound(g);
  if (cur === 0) return `Mulai ${fmtDate(g.start)}`;
  if (cur >= g.slots && Array.from({ length: g.slots }, (_, i) => i + 1).every((r) => g.given[r] && roundStats(g, r).count === g.slots)) return 'Selesai';
  return `Putaran ${cur} dari ${g.slots}`;
}

function reminderLink(m, items) {
  const num = waNumber(m.wa || m.phone);
  if (!num || !items.length) return '';
  const shop = Store.data.settings.shop;
  const lines = [`Halo ${m.name}, ini pengingat setoran arisan${shop ? ` ${shop}` : ''}.`];
  items.slice(0, 6).forEach((i) => lines.push(`- ${i.g.name}, putaran ${i.r} (nomor ${i.seat}), jatuh tempo ${fmtDate(i.due)}: ${rupiah(i.amount)}`));
  if (items.length > 6) lines.push(`- dan ${items.length - 6} setoran lainnya`);
  lines.push(`Total: ${rupiah(sumAmount(items))}`, 'Terima kasih.');
  return `https://wa.me/${num}?text=${encodeURIComponent(lines.join('\n'))}`;
}

// Putaran yang jatuh tempo tepat pada tanggal tertentu (tanggal penagihan)
function roundsOn(date) {
  const out = [];
  groups().forEach((g) => {
    for (let r = 1; r <= g.slots; r++) {
      const due = roundDue(g, r);
      if (due === date) out.push({ g, r, due });
      if (due >= date) break;
    }
  });
  return out;
}

// Nomor yang sudah ada anggotanya tetapi belum setor di putaran itu
const unpaidAssigned = (g, r) => Array.from({ length: g.slots }, (_, i) => i + 1).filter((s) => seatMember(g, s) && !isPaid(g, r, s));
