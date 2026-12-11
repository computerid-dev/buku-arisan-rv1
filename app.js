'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

let tab = 'home';
let groupId = null;
let memberId = null;
let formMode = null; // { type: 'group' | 'member', id: string | null }
let billFilter = 'all';
let memberQuery = '';
let pickSeat = 1;
let schedMonth = '';
const roundSel = {};
let toastTimer = null;

/* ---------- Umum ---------- */

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

const commit = () => {
  if (Store.save()) return true;
  toast('Data gagal disimpan, penyimpanan HP mungkin penuh.');
  return false;
};

// Kolom nominal otomatis diberi titik ribuan saat mengetik (1.000.000)
function formatMoneyInput(el) {
  const digitsBefore = digitsOf(el.value.slice(0, el.selectionStart == null ? el.value.length : el.selectionStart)).length;
  const raw = digitsOf(el.value).replace(/^0+(?=\d)/, '').slice(0, 12);
  const out = raw ? fmtNum(Number(raw)) : '';
  el.value = out;
  let seen = 0; let pos = 0;
  while (pos < out.length && seen < digitsBefore) { if (/\d/.test(out[pos])) seen += 1; pos += 1; }
  try { el.setSelectionRange(pos, pos); } catch (e) { /* tipe input tidak mendukung */ }
}

const initial = (name) => (String(name).trim()[0] || '?').toUpperCase();
const avatar = (name) => `<span class="avatar"><b>${esc(initial(name))}</b></span>`;
const clampRound = (g, r) => Math.min(g.slots, Math.max(1, r));
const selectedRound = (g) => clampRound(g, roundSel[g.id] || currentRound(g) || 1);
const shortDate = (s) => s.split('-').reverse().join('-');
const sortedMembers = () => members().slice().sort((a, b) => a.name.localeCompare(b.name, 'id'));

function updateBadges() {
  const count = allDue().length;
  const badge = $('#billCount');
  badge.textContent = count;
  badge.hidden = !count;
  if (navigator.setAppBadge) (count ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
}

/* ---------- Render ---------- */

function render(keepScroll) {
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $('#shopName').textContent = Store.data.settings.shop || 'Buku Arisan';
  updateBadges();
  if (formMode) (formMode.type === 'group' ? renderGroupForm() : renderMemberForm());
  else if (groupId) renderGroup();
  else if (memberId) renderMember();
  else if (tab === 'home') renderHome();
  else if (tab === 'members') renderMembers();
  else if (tab === 'schedule') renderSchedule();
  else if (tab === 'bills') renderBills();
  else renderMore();
  if (!keepScroll) window.scrollTo(0, 0);
}

function setTab(name) {
  tab = name; groupId = null; memberId = null; formMode = null;
  render();
}

function renderHome() {
  const due = allDue();
  const total = due.reduce((sum, x) => sum + sumAmount(x.items), 0);
  view.innerHTML = `
    ${noticeBlock()}
    ${due.length ? `<button class="banner link" data-goto="bills"><div><b>${due.length} anggota punya setoran belum dibayar</b>Total ${rupiah(total)}. Ketuk untuk melihat dan menagih.</div></button>` : ''}
    <div class="grid2">
      <div class="card stat soft"><b>${groups().length}</b><span>Kelompok arisan</span></div>
      <div class="card stat"><b>${members().length}</b><span>Anggota terdaftar</span></div>
    </div>
    <button class="btn" data-newgroup>Tambah kelompok</button>
    <h2>Daftar kelompok</h2>
    ${groups().length ? groups().map(groupCard).join('') : '<div class="card"><div class="empty">Belum ada kelompok. Tekan Tambah kelompok untuk memulai.</div></div>'}`;
}

function groupCard(g) {
  const cur = currentRound(g);
  const r = cur || 1;
  const st = roundStats(g, r);
  const winner = seatMember(g, r);
  return `
    <button class="entry" data-group="${esc(g.id)}">
      <span class="grow">
        <b>${esc(g.name)}</b>
        <small>${KINDS[g.kind].label} · ${groupStatus(g)}</small>
        ${cur ? `<small>Penerima: No. ${r} ${winner ? esc(winner.name) : '(belum diisi)'}</small>` : ''}
        <small>Setoran putaran ${r}: ${rupiah(st.collected)} dari ${rupiah(st.target)}</small>
      </span>
    </button>`;
}

function noticeBlock() {
  const now = today();
  const line = (x, label) => {
    const assigned = x.g.seats.filter(Boolean).length;
    const winner = seatMember(x.g, x.r);
    return `<button class="banner link${label === 'Hari ini' ? '' : ' ok'}" data-round="${esc(x.g.id)}:${x.r}"><div><b>${label} tanggal penagihan: ${esc(x.g.name)} putaran ${x.r}</b>${unpaidAssigned(x.g, x.r).length} dari ${assigned} orang belum setor. Penarik: ${winner ? `No. ${x.r} ${esc(winner.name)}` : 'belum diisi'}.</div></button>`;
  };
  return roundsOn(now).map((x) => line(x, 'Hari ini')).join('') + roundsOn(addDays(now, 1)).map((x) => line(x, 'Besok')).join('');
}

function drawTag(g, r) {
  const due = roundDue(g, r);
  if (g.given[r]) return '<span class="tag ok">Sudah diterima</span>';
  if (due === today()) return '<span class="tag">Hari ini</span>';
  return due < today() ? '<span class="tag late">Belum diserahkan</span>' : '<small>Belum waktunya</small>';
}

function renderSchedule() {
  const ym = schedMonth || today().slice(0, 7);
  const rows = [];
  groups().forEach((g) => { for (let r = 1; r <= g.slots; r++) { const due = roundDue(g, r); if (due.startsWith(ym)) rows.push({ g, r, due }); } });
  rows.sort((a, b) => a.due.localeCompare(b.due) || a.g.name.localeCompare(b.g.name));
  const byDate = {};
  rows.forEach((x) => { (byDate[x.due] = byDate[x.due] || []).push(x); });
  const totalPrize = rows.reduce((sum, x) => sum + x.g.prize, 0);
  view.innerHTML = `
    <h2>Jadwal penarikan</h2>
    <input id="sm" type="month" value="${esc(ym)}" aria-label="Pilih bulan">
    <div class="card soft stat" style="margin-top:12px"><b>${rupiah(totalPrize)}</b><span>${rows.length} penarikan di bulan ini</span></div>
    ${Object.keys(byDate).length ? Object.entries(byDate).map(([date, list]) => {
    const totals = {};
    list.forEach((x) => { const w = seatMember(x.g, x.r); if (w) { totals[w.id] = totals[w.id] || { w, n: 0, sum: 0 }; totals[w.id].n += 1; totals[w.id].sum += x.g.prize; } });
    const multi = Object.values(totals).filter((t) => t.n > 1);
    return `<div class="datehead${date === today() ? ' now' : ''}"><span>${fmtDate(date)}</span><span>${date === today() ? 'Hari ini' : ''}</span></div>
      ${list.map((x) => {
    const w = seatMember(x.g, x.r);
    const assigned = x.g.seats.filter(Boolean).length;
    return `<button class="entry" data-round="${esc(x.g.id)}:${x.r}">
        <span class="grow"><b>${esc(x.g.name)} · Putaran ${x.r}</b><small>Penarik: No. ${x.r} · ${w ? esc(w.name) : 'belum diisi'}</small><small>${unpaidAssigned(x.g, x.r).length} dari ${assigned} orang belum setor</small></span>
        <span class="side"><b>${rupiah(x.g.prize)}</b><br>${drawTag(x.g, x.r)}</span></button>`;
  }).join('')}
      ${multi.map((t) => `<p class="muted">${esc(t.w.name)} menarik di ${t.n} kelompok sekaligus, total ${rupiah(t.sum)}.</p>`).join('')}`;
  }).join('') : '<div class="card"><div class="empty">Tidak ada jadwal penarikan di bulan ini.</div></div>'}`;
}

function renderGroup() {
  const g = groupById(groupId);
  if (!g) { groupId = null; renderHome(); return; }
  const r = selectedRound(g);
  const cur = currentRound(g);
  const due = roundDue(g, r);
  const st = roundStats(g, r);
  const winner = seatMember(g, r);
  const kas = kasPerRound(g);
  const pct = st.target ? Math.round((st.collected / st.target) * 100) : 0;
  const others = winner ? holdingsOf(winner.id).filter((h) => h.seat === r && h.g.id !== g.id) : [];
  const unit = KINDS[g.kind].unit;

  const options = Array.from({ length: g.slots }, (_, i) => i + 1)
    .map((n) => `<option value="${n}"${n === r ? ' selected' : ''}>Putaran ${n} · ${shortDate(roundDue(g, n))}${n === cur ? ' (sekarang)' : ''}</option>`).join('');

  const seats = Array.from({ length: g.slots }, (_, i) => i + 1).map((s) => {
    const m = seatMember(g, s);
    const paid = isPaid(g, r, s);
    const gc = m ? gandengCount(m.id) : 0;
    return `<label class="seat${paid ? ' done' : ''}${s === r ? ' win' : ''}">
      <input type="checkbox" data-paid="${s}"${paid ? ' checked' : ''}${m ? '' : ' disabled'} aria-label="Setoran nomor ${s}">
      <span class="grow">No. ${s}${s === r ? ' (penerima)' : ''}<br><small>${m ? esc(m.name) : 'Belum ada anggota'}${gc ? ` · Gandeng ${gc}` : ''}</small></span>
      <span>${rupiah(g.fee)}${paid ? `<br><small>${shortDate(g.paid[`${r}-${s}`])}</small>` : ''}</span>
    </label>`;
  }).join('');

  const seatSelects = Array.from({ length: g.slots }, (_, i) => i + 1).map((s) => `
    <div class="seatpick"><span>No. ${s}</span>
      <select data-seat="${s}" aria-label="Anggota untuk nomor ${s}"><option value="">(kosong)</option>${sortedMembers().map((m) => `<option value="${esc(m.id)}"${g.seats[s - 1] === m.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
    </div>`).join('');

  view.innerHTML = `
    <button class="btn alt sm" data-back>&larr; Kembali</button>
    <h2>${esc(g.name)}</h2>
    <div class="card">
      <dl class="kv" style="margin-top:0">
        <dt>Jenis</dt><dd>${KINDS[g.kind].label}, ${g.slots} nomor</dd>
        <dt>Iuran per nomor</dt><dd>${rupiah(g.fee)} per ${unit}</dd>
        <dt>Hadiah penerima</dt><dd>${rupiah(g.prize)}</dd>
        <dt>Sisa kas</dt><dd>${rupiah(kas)} per putaran</dd>
        <dt>Mulai</dt><dd>${fmtDate(g.start)}</dd>
        <dt>Status</dt><dd>${groupStatus(g)}</dd>
      </dl>
      <div class="row wrap" style="margin-top:12px">
        <button class="btn alt sm" data-editgroup>Ubah kelompok</button>
        <button class="btn del sm" data-delgroup>Hapus kelompok</button>
      </div>
    </div>
    <h2>Putaran</h2>
    <div class="stepper">
      <button class="btn alt sm" data-rprev${r <= 1 ? ' disabled' : ''} aria-label="Putaran sebelumnya">&larr;</button>
      <select id="roundSel" aria-label="Pilih putaran">${options}</select>
      <button class="btn alt sm" data-rnext${r >= g.slots ? ' disabled' : ''} aria-label="Putaran berikutnya">&rarr;</button>
    </div>
    <div class="card">
      <dl class="kv" style="margin-top:0">
        <dt>Jatuh tempo</dt><dd>${fmtDate(due)}${due > today() ? ' (belum jatuh tempo)' : ''}</dd>
        <dt>Penerima</dt><dd>No. ${r} · ${winner ? esc(winner.name) : 'belum diisi'}</dd>
        <dt>Terkumpul</dt><dd>${rupiah(st.collected)} dari ${rupiah(st.target)}</dd>
        <dt>Belum setor</dt><dd>${unpaidAssigned(g, r).length} dari ${g.seats.filter(Boolean).length} orang</dd>
      </dl>
      <div class="meter" aria-hidden="true"><i style="width:${pct}%"></i></div>
      ${others.length ? `<p class="muted">Gandeng: nomor ini juga dipegang ${esc(winner.name)} di ${others.map((h) => esc(h.g.name)).join(', ')}. Total hadiah semua kelompok ${rupiah(g.prize + others.reduce((sum, h) => sum + h.g.prize, 0))}.</p>` : ''}
      <label class="check"><input type="checkbox" data-given${g.given[r] ? ' checked' : ''}${winner ? '' : ' disabled'}><span>Hadiah ${rupiah(g.prize)} sudah diserahkan${g.given[r] ? ` (${shortDate(g.given[r])})` : ''}</span></label>
    </div>
    <h2>Setoran putaran ${r}</h2>
    <div class="card">${seats}</div>
    <details class="card"><summary>Jadwal penarikan semua putaran</summary>${Array.from({ length: g.slots }, (_, i) => i + 1).map((n) => {
    const w = seatMember(g, n);
    return `<button class="entry flat" data-round="${esc(g.id)}:${n}"><span class="grow"><b>Putaran ${n} · ${fmtDate(roundDue(g, n))}</b><small>Penarik: No. ${n} · ${w ? esc(w.name) : 'belum diisi'}</small></span>${drawTag(g, n)}</button>`;
  }).join('')}</details>
    <details class="card"><summary>Atur anggota tiap nomor</summary>${seatSelects}</details>`;
}

function renderMembers() {
  view.innerHTML = `
    <h2>Anggota</h2>
    <button class="btn" data-newmember>Tambah anggota</button>
    <details class="card" style="margin-top:12px"><summary>Tambah banyak sekaligus</summary>
      <label for="bulk">Satu anggota per baris. Nomor HP boleh ditambahkan setelah koma.</label>
      <textarea id="bulk" placeholder="Siti&#10;Rina, 081234567890"></textarea>
      <button class="btn alt" id="bulkBtn">Tambah semua</button>
    </details>
    <input id="mq" type="search" placeholder="Cari nama atau nomor HP" aria-label="Cari anggota" value="${esc(memberQuery)}">
    <div id="mlist" style="margin-top:12px"></div>`;
  drawMembers();
}

function drawMembers() {
  const q = memberQuery.trim().toLowerCase();
  const qDigits = digitsOf(q);
  const rows = sortedMembers().filter((m) => !q || m.name.toLowerCase().includes(q) || (qDigits.length >= 3 && digitsOf(m.phone).includes(qDigits)));
  $('#mlist').innerHTML = rows.length ? rows.map((m) => {
    const gc = gandengCount(m.id);
    const owed = sumAmount(dueItemsOf(m.id));
    return `<button class="entry" data-member="${esc(m.id)}">${avatar(m.name)}
      <span class="grow"><b>${esc(m.name)}</b><small>${holdingsOf(m.id).length} nomor${gc ? ` · Gandeng ${gc}` : ''}</small></span>
      ${owed ? `<span class="tag late">${rupiah(owed)}</span>` : ''}</button>`;
  }).join('') : `<div class="card"><div class="empty">${members().length ? 'Tidak ada anggota yang cocok.' : 'Belum ada anggota. Tambahkan dulu, lalu pasang ke nomor kelompok.'}</div></div>`;
}

function renderMember() {
  const m = memberById(memberId);
  if (!m) { memberId = null; renderMembers(); return; }
  const hold = holdingsOf(m.id);
  const items = dueItemsOf(m.id);
  const owed = sumAmount(items);
  const link = reminderLink(m, items);
  const phone = digitsOf(m.phone);
  const wa = waNumber(m.wa);
  const perKind = Object.keys(KINDS).map((k) => {
    const sum = hold.filter((h) => h.g.kind === k).reduce((total, h) => total + h.g.fee, 0);
    return sum ? `<dt>Iuran ${KINDS[k].label.toLowerCase()}</dt><dd>${rupiah(sum)} per ${KINDS[k].unit}</dd>` : '';
  }).join('');
  const maxSlots = Math.max(1, ...groups().map((g) => g.slots));
  pickSeat = Math.min(pickSeat, maxSlots);
  const picks = groups().map((g) => {
    const owner = pickSeat <= g.slots ? seatMember(g, pickSeat) : null;
    const mine = owner && owner.id === m.id;
    const blocked = pickSeat > g.slots || (owner && !mine);
    const note = pickSeat > g.slots ? 'tidak ada nomor ini' : mine ? 'sudah dipegang' : owner ? `dipegang ${esc(owner.name)}` : 'kosong';
    return `<label class="check"><input type="checkbox" data-gpick="${esc(g.id)}"${mine ? ' checked' : ''}${blocked || mine ? ' disabled' : ''}><span>${esc(g.name)} <small>(${note})</small></span></label>`;
  }).join('');

  view.innerHTML = `
    <button class="btn alt sm" data-back>&larr; Kembali</button>
    <h2>${esc(m.name)}</h2>
    <div class="card">
      <dl class="kv" style="margin-top:0"><dt>Nomor HP</dt><dd>${esc(m.phone) || '-'}</dd><dt>Nomor WA</dt><dd>${esc(m.wa) || '-'}</dd>${perKind}</dl>
      <div class="row wrap" style="margin-top:12px">
        ${phone ? `<a class="btn alt sm" href="tel:${phone}">Telepon</a>` : ''}
        ${wa ? `<a class="btn alt sm" href="https://wa.me/${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
        ${!phone && !wa ? '<small>Nomor belum diisi.</small>' : ''}
      </div>
    </div>
    ${items.length ? `<div class="banner"><div><b>Setoran belum dibayar: ${rupiah(owed)}</b>${items.length} setoran sudah jatuh tempo.</div></div>
      <div class="row wrap">${link ? `<a class="btn sm" href="${link}" target="_blank" rel="noopener">Tagih via WhatsApp</a>` : ''}<button class="btn alt sm" data-collect="${esc(m.id)}" data-scope="all">Terima semua setoran</button></div>` : ''}
    <h2>Nomor yang dipegang${gandengCount(m.id) ? ` (gandeng ${gandengCount(m.id)})` : ''}</h2>
    <div class="card">${hold.length ? hold.map(({ g, seat }) => `
      <div class="pay"><div><b>${esc(g.name)}</b> · No. ${seat}<br><small>Iuran ${rupiah(g.fee)} · Giliran ${fmtDate(roundDue(g, seat))}</small></div><div><b>${rupiah(g.prize)}</b><br><small>${g.given[seat] ? 'Hadiah sudah diterima' : 'Hadiah'}</small></div></div>`).join('') : '<div class="empty">Belum memegang nomor.</div>'}</div>
    <h2>Pasang nomor ke kelompok</h2>
    <div class="card">
      <small>Pilih nomor, lalu centang kelompok yang mau digandeng. Satu nama memegang nomor yang sama di banyak kelompok.</small>
      <label for="pickN">Nomor</label>
      <select id="pickN">${Array.from({ length: maxSlots }, (_, i) => i + 1).map((n) => `<option${n === pickSeat ? ' selected' : ''}>${n}</option>`).join('')}</select>
      <div style="margin-top:10px">${picks || '<small>Belum ada kelompok.</small>'}</div>
      <button class="btn" data-pickgo>Pasang nomor</button>
    </div>
    <div class="row wrap" style="margin-top:12px">
      <button class="btn alt sm" data-editmember>Ubah data</button>
      <button class="btn del sm" data-delmember>Hapus anggota</button>
    </div>`;
}

function renderBills() {
  const todayStr = today();
  let rows = allDue().map((x) => ({ m: x.m, items: billFilter === 'today' ? x.items.filter((i) => i.due === todayStr) : x.items })).filter((x) => x.items.length);
  const total = rows.reduce((sum, x) => sum + sumAmount(x.items), 0);
  view.innerHTML = `
    <h2>Tagihan setoran</h2>
    ${noticeBlock()}
    <div class="chips">${[['all', 'Semua tunggakan'], ['today', 'Jatuh tempo hari ini']].map(([k, l]) => `<button class="chip${billFilter === k ? ' on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>
    <div class="card soft stat"><b>${rupiah(total)}</b><span>${rows.length} anggota belum setor</span></div>
    ${rows.length ? rows.map(({ m, items }) => {
    const byGroup = {};
    items.forEach((i) => { (byGroup[i.g.id] = byGroup[i.g.id] || []).push(i); });
    const link = reminderLink(m, items);
    const gc = gandengCount(m.id);
    return `<div class="card bill">
        <button class="entry flat" data-member="${esc(m.id)}">${avatar(m.name)}
          <span class="grow"><b>${esc(m.name)}</b><small>${items.length} setoran${gc ? ` · Gandeng ${gc}` : ''}</small></span><b>${rupiah(sumAmount(items))}</b></button>
        ${Object.values(byGroup).map((list) => `<small>${esc(list[0].g.name)} (No. ${list[0].seat}): ${list.slice(0, 4).map((i) => `putaran ${i.r} (${shortDate(i.due)})`).join(', ')}${list.length > 4 ? `, dan ${list.length - 4} lainnya` : ''}</small><br>`).join('')}
        <div class="row wrap actions">
          ${link ? `<a class="btn sm" href="${link}" target="_blank" rel="noopener">Tagih via WhatsApp</a>` : '<small>Nomor WA belum diisi</small>'}
          <button class="btn alt sm" data-collect="${esc(m.id)}" data-scope="${billFilter}">Terima setoran</button>
        </div></div>`;
  }).join('') : '<div class="card"><div class="empty">Tidak ada setoran yang perlu ditagih.</div></div>'}`;
}

function renderMore() {
  const s = Store.data.settings;
  view.innerHTML = `
    <h2>Pengaturan</h2>
    <form class="card" id="setForm">
      <label for="s_shop">Nama arisan atau pengelola (tampil di bagian atas dan pesan WhatsApp)</label>
      <input id="s_shop" type="text" maxlength="60" value="${esc(s.shop)}">
      <button class="btn" type="submit">Simpan pengaturan</button>
    </form>
    <h2>Notifikasi</h2>
    <div class="card">
      <p class="muted">Pemberitahuan penagihan selalu tampil di tab Kelompok, Jadwal, dan Tagih. Notifikasi sistem muncul sekali sehari saat aplikasi dibuka, kalau perangkat mendukung.</p>
      <p id="notifState" class="muted"></p>
      <button class="btn alt" id="notifBtn">Aktifkan notifikasi sistem</button>
    </div>
    <h2>Cadangan data</h2>
    <div class="card">
      <p class="muted">Semua data tersimpan di HP ini. Cadangan berupa file ZIP berisi data.json.</p>
      <button class="btn" id="expZip">Simpan cadangan (.zip)</button>
      <label for="impZip">Pulihkan dari file .zip</label>
      <input id="impZip" type="file" accept=".zip,application/zip">
      <details style="margin-top:12px">
        <summary>Cadangan teks</summary>
        <button class="btn alt" id="expText">Salin data sebagai teks</button>
        <label for="impText">Tempel teks cadangan</label>
        <textarea id="impText" placeholder="Tempel teks cadangan di sini"></textarea>
        <button class="btn alt" id="impTextBtn">Pulihkan dari teks</button>
      </details>
    </div>
    <p class="muted">Buku Arisan versi 1.1. Data tidak dikirim ke server mana pun.</p>`;
  const state = $('#notifState');
  if (!('Notification' in window)) { state.textContent = 'Perangkat ini tidak mendukung notifikasi sistem.'; $('#notifBtn').hidden = true; }
  else if (Notification.permission === 'granted') { state.textContent = 'Notifikasi sistem sudah aktif.'; $('#notifBtn').hidden = true; }
  else if (Notification.permission === 'denied') { state.textContent = 'Notifikasi diblokir di pengaturan perangkat.'; $('#notifBtn').hidden = true; }
}

/* ---------- Formulir ---------- */

function kasText(slots, fee, prize) {
  if (!(slots > 0 && fee > 0 && prize > 0)) return '';
  const kas = fee * slots - prize;
  return kas >= 0 ? `Total iuran per putaran ${rupiah(fee * slots)}, sisa kas ${rupiah(kas)}.` : `Total iuran per putaran ${rupiah(fee * slots)}, lebih kecil dari hadiah (kurang ${rupiah(-kas)}).`;
}

function renderGroupForm() {
  const g = formMode.id ? groupById(formMode.id) : null;
  const k = g ? g.kind : 'weekly';
  const d = KINDS[k];
  view.innerHTML = `
    <h2>${g ? 'Ubah kelompok' : 'Tambah kelompok'}</h2>
    <form class="card" id="groupForm" novalidate>
      <label for="g_name">Nama kelompok</label>
      <input id="g_name" type="text" maxlength="40" autocomplete="off" value="${esc(g ? g.name : `Kelompok ${groups().length + 1}`)}">
      <label for="g_kind">Jenis arisan</label>
      <select id="g_kind">${Object.entries(KINDS).map(([key, v]) => `<option value="${key}"${key === k ? ' selected' : ''}>${v.label}</option>`).join('')}</select>
      <label for="g_slots">Jumlah nomor (anggota)</label>
      <input id="g_slots" type="number" inputmode="numeric" min="2" max="60" value="${g ? g.slots : d.slots}">
      <label for="g_fee">Iuran per nomor tiap putaran (Rp)</label>
      <input id="g_fee" type="text" inputmode="numeric" data-money autocomplete="off" value="${fmtNum(g ? g.fee : d.fee)}">
      <label for="g_prize">Hadiah yang diterima penerima (Rp)</label>
      <input id="g_prize" type="text" inputmode="numeric" data-money autocomplete="off" value="${fmtNum(g ? g.prize : d.prize)}">
      <p class="muted" id="g_kas"></p>
      <label for="g_after">Sambung dari kelompok (boleh kosong)</label>
      <select id="g_after"><option value="">Tidak, atur tanggal sendiri</option>${groups().filter((x) => !g || x.id !== g.id).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>
      <label for="g_start">Tanggal putaran pertama</label>
      <input id="g_start" type="date" value="${g ? g.start : today()}">
      <small>Putaran berikutnya jatuh tempo tiap minggu atau tiap bulan di tanggal yang sama.</small>
      <button class="btn" type="submit">${g ? 'Simpan perubahan' : 'Simpan kelompok'}</button>
      <button class="btn alt" type="button" data-cancelform>Batal</button>
    </form>`;
  updateKas();
}

function updateKas() {
  const el = $('#g_kas');
  if (el) el.textContent = kasText(Number($('#g_slots').value), parseMoney($('#g_fee').value), parseMoney($('#g_prize').value));
}

function renderMemberForm() {
  const m = formMode.id ? memberById(formMode.id) : null;
  const same = m ? m.wa === m.phone : true;
  view.innerHTML = `
    <h2>${m ? 'Ubah anggota' : 'Tambah anggota'}</h2>
    <form class="card" id="memberForm" novalidate>
      <label for="m_name">Nama</label>
      <input id="m_name" type="text" maxlength="60" autocomplete="off" value="${esc(m && m.name)}">
      <label for="m_phone">Nomor HP</label>
      <input id="m_phone" type="tel" inputmode="tel" maxlength="20" value="${esc(m && m.phone)}">
      <label for="m_wa">Nomor WhatsApp</label>
      <input id="m_wa" type="tel" inputmode="tel" maxlength="20" value="${esc(m && m.wa)}"${same ? ' disabled' : ''}>
      <label class="check"><input type="checkbox" id="m_same"${same ? ' checked' : ''}><span>Nomor WhatsApp sama dengan nomor HP</span></label>
      <button class="btn" type="submit">${m ? 'Simpan perubahan' : 'Simpan'}</button>
      <button class="btn alt" type="button" data-cancelform>Batal</button>
    </form>`;
}

const validPhone = (n) => !n || /^\+?[\d\s-]{8,18}$/.test(n);

function saveGroupForm() {
  const existing = formMode.id ? groupById(formMode.id) : null;
  const name = $('#g_name').value.trim();
  const slots = Math.round(Number($('#g_slots').value));
  const fee = parseMoney($('#g_fee').value);
  const prize = parseMoney($('#g_prize').value);
  const start = $('#g_start').value;
  if (!name) { toast('Nama kelompok perlu diisi.'); return; }
  if (!(slots >= 2 && slots <= 60)) { toast('Jumlah nomor antara 2 dan 60.'); return; }
  if (!(fee > 0) || !(prize > 0)) { toast('Iuran dan hadiah harus lebih dari 0.'); return; }
  if (!start) { toast('Tanggal putaran pertama perlu diisi.'); return; }
  if (prize > fee * slots && !confirm('Hadiah lebih besar dari total iuran, kas jadi minus. Tetap simpan?')) return;
  if (existing && slots < existing.slots && existing.seats.slice(slots).some(Boolean) && !confirm('Nomor yang dihapus sudah ada anggotanya. Lanjutkan?')) return;

  const fields = { name, kind: $('#g_kind').value, slots, fee, prize, start };
  if (existing) {
    Object.assign(existing, fields);
    existing.seats = Array.from({ length: slots }, (_, i) => existing.seats[i] || null);
    groupId = existing.id;
  } else {
    const g = { id: Store.newId('g'), ...fields, seats: Array(slots).fill(null), paid: {}, given: {} };
    groups().push(g);
    groupId = g.id;
  }
  if (!commit()) return;
  toast('Kelompok tersimpan.');
  formMode = null; tab = 'home';
  render();
}

function saveMemberForm() {
  const existing = formMode.id ? memberById(formMode.id) : null;
  const name = $('#m_name').value.trim();
  const phone = $('#m_phone').value.trim();
  const wa = $('#m_same').checked ? phone : $('#m_wa').value.trim();
  if (!name) { toast('Nama anggota perlu diisi.'); return; }
  if (!validPhone(phone) || !validPhone(wa)) { toast('Nomor HP atau WA belum sesuai, periksa lagi.'); return; }
  let id;
  if (existing) { Object.assign(existing, { name, phone, wa }); id = existing.id; } else { id = Store.newId('m'); members().push({ id, name, phone, wa }); }
  if (!commit()) return;
  toast('Anggota tersimpan.');
  formMode = null; tab = 'members'; memberId = id;
  render();
}

function addBulk() {
  const lines = $('#bulk').value.split('\n').map((l) => l.trim()).filter(Boolean);
  let added = 0; let skipped = 0;
  lines.forEach((line) => {
    const [name, phone = ''] = line.split(/[,\t]/).map((p) => p.trim());
    if (!name || !validPhone(phone)) { skipped += 1; return; }
    members().push({ id: Store.newId('m'), name: name.slice(0, 60), phone, wa: phone });
    added += 1;
  });
  if (added && commit()) { toast(`${added} anggota ditambahkan${skipped ? `, ${skipped} baris dilewati` : ''}.`); render(true); } else if (!added) toast('Tidak ada baris yang valid.');
}

/* ---------- Aksi ---------- */

function collect(mid, scope) {
  const m = memberById(mid);
  if (!m) return;
  const now = today();
  const items = dueItemsOf(mid).filter((i) => scope !== 'today' || i.due === now);
  if (!items.length) return;
  if (!confirm(`Tandai ${items.length} setoran ${m.name} sebesar ${rupiah(sumAmount(items))} sudah dibayar?`)) return;
  items.forEach((i) => { i.g.paid[`${i.r}-${i.seat}`] = now; });
  if (commit()) { toast(`Setoran ${m.name} dicatat: ${rupiah(sumAmount(items))}.`); render(true); }
}

function pickGo() {
  const m = memberById(memberId);
  const ids = Array.from(view.querySelectorAll('[data-gpick]:checked:not(:disabled)')).map((el) => el.dataset.gpick);
  if (!ids.length) { toast('Centang dulu kelompok yang mau digandeng.'); return; }
  ids.forEach((id) => { const g = groupById(id); if (g && pickSeat <= g.slots && !g.seats[pickSeat - 1]) g.seats[pickSeat - 1] = m.id; });
  if (commit()) { toast(`Nomor ${pickSeat} dipasang di ${ids.length} kelompok.`); render(true); }
}

/* ---------- Cadangan ---------- */

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const cleanText = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const dateOk = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const backupObject = () => ({ app: 'buku-arisan', version: 1, exportedAt: new Date().toISOString(), settings: Store.data.settings, members: members(), groups: groups() });

function cleanMember(raw) {
  const id = cleanText(raw && raw.id, 30);
  const name = cleanText(raw && raw.name, 60);
  if (!/^[A-Za-z0-9]{4,30}$/.test(id) || !name) return null;
  return { id, name, phone: cleanText(raw.phone, 20), wa: cleanText(raw.wa, 20) };
}

function cleanGroup(raw) {
  const id = cleanText(raw && raw.id, 30);
  const slots = Math.round(Number(raw && raw.slots));
  const fee = Math.round(Number(raw && raw.fee));
  const prize = Math.round(Number(raw && raw.prize));
  if (!/^[A-Za-z0-9]{4,30}$/.test(id) || !cleanText(raw.name, 40) || !KINDS[raw.kind] || !(slots >= 2 && slots <= 60) || !(fee > 0) || !(prize > 0) || !dateOk(raw.start)) return null;
  const paid = {}; const given = {};
  Object.entries(raw.paid && typeof raw.paid === 'object' ? raw.paid : {}).forEach(([k, v]) => {
    const [r, s] = k.split('-').map(Number);
    if (r >= 1 && r <= slots && s >= 1 && s <= slots && dateOk(v)) paid[`${r}-${s}`] = v;
  });
  Object.entries(raw.given && typeof raw.given === 'object' ? raw.given : {}).forEach(([k, v]) => { if (Number(k) >= 1 && Number(k) <= slots && dateOk(v)) given[Number(k)] = v; });
  const seats = Array.from({ length: slots }, (_, i) => (Array.isArray(raw.seats) && typeof raw.seats[i] === 'string' ? raw.seats[i] : null));
  return { id, name: cleanText(raw.name, 40), kind: raw.kind, slots, fee, prize, start: raw.start, seats, paid, given };
}

function mergeBackup(obj) {
  if (!obj || obj.app !== 'buku-arisan' || !Array.isArray(obj.members) || !Array.isArray(obj.groups)) throw new Error('format');
  const haveM = new Set(members().map((m) => m.id));
  const haveG = new Set(groups().map((g) => g.id));
  let addedM = 0; let addedG = 0;
  obj.members.map(cleanMember).forEach((m) => { if (m && !haveM.has(m.id)) { members().push(m); haveM.add(m.id); addedM += 1; } });
  obj.groups.map(cleanGroup).forEach((g) => {
    if (!g || haveG.has(g.id)) return;
    g.seats = g.seats.map((id) => (id && haveM.has(id) ? id : null));
    groups().push(g); haveG.add(g.id); addedG += 1;
  });
  if (!Store.data.settings.shop && obj.settings) Store.data.settings.shop = cleanText(obj.settings.shop, 60);
  if (!commit()) throw new Error('simpan');
  return `${addedG} kelompok dan ${addedM} anggota dipulihkan.`;
}

async function exportZip() {
  const blob = Zip.build([{ name: 'data.json', data: encoder.encode(JSON.stringify(backupObject(), null, 2)) }]);
  const name = `buku-arisan-${today().replace(/-/g, '')}.zip`;
  const file = new File([blob], name, { type: 'application/zip' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Cadangan Buku Arisan' }); toast('Cadangan siap disimpan.'); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`Cadangan diunduh: ${name}`);
}

async function importZip(file) {
  try {
    const files = await Zip.read(await file.arrayBuffer());
    const json = files.get('data.json');
    if (!json) throw new Error('format');
    toast(mergeBackup(JSON.parse(decoder.decode(json))));
    render(true);
  } catch (e) {
    toast(e && e.message === 'zip-terkompresi' ? 'ZIP ini dikompres oleh aplikasi lain, pakai ZIP hasil cadangan aplikasi ini.' : 'File cadangan belum sesuai, periksa lagi.');
  }
}

/* ---------- Event ---------- */

$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) setTab(b.dataset.tab);
});

view.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a');
  if (!t) return;
  const ds = t.dataset;
  if (ds.goto) { setTab(ds.goto); return; }
  if (ds.group) { tab = 'home'; groupId = ds.group; render(); return; }
  if (ds.member) { memberId = ds.member; groupId = null; render(); return; }
  if (ds.back !== undefined) { groupId = null; memberId = null; render(); return; }
  if (ds.newgroup !== undefined) { formMode = { type: 'group', id: null }; render(); return; }
  if (ds.editgroup !== undefined) { formMode = { type: 'group', id: groupId }; render(); return; }
  if (ds.newmember !== undefined) { formMode = { type: 'member', id: null }; render(); return; }
  if (ds.editmember !== undefined) { formMode = { type: 'member', id: memberId }; render(); return; }
  if (ds.cancelform !== undefined) { formMode = null; render(); return; }
  if (ds.rprev !== undefined || ds.rnext !== undefined) {
    const g = groupById(groupId);
    roundSel[g.id] = clampRound(g, selectedRound(g) + (ds.rnext !== undefined ? 1 : -1));
    render(true);
    return;
  }
  if (ds.filter) { billFilter = ds.filter; render(true); return; }
  if (ds.collect) { collect(ds.collect, ds.scope); return; }
  if (ds.round) {
    const [gid, r] = ds.round.split(':');
    tab = 'home'; groupId = gid; memberId = null; roundSel[gid] = Number(r);
    render();
    return;
  }
  if (t.id === 'notifBtn') {
    const result = await Notification.requestPermission();
    toast(result === 'granted' ? 'Notifikasi sistem diaktifkan.' : 'Notifikasi tidak diaktifkan.');
    if (result === 'granted') notifyToday();
    render(true);
    return;
  }
  if (ds.pickgo !== undefined) { pickGo(); return; }
  if (ds.delgroup !== undefined) {
    const g = groupById(groupId);
    if (!g || !confirm(`Hapus ${g.name} beserta catatan setorannya? Data tidak bisa dikembalikan.`)) return;
    Store.data.groups = groups().filter((x) => x.id !== g.id);
    if (commit()) { toast('Kelompok dihapus.'); groupId = null; render(); }
    return;
  }
  if (ds.delmember !== undefined) {
    const m = memberById(memberId);
    if (!m || !confirm(`Hapus ${m.name}? Nomor yang dipegangnya jadi kosong.`)) return;
    groups().forEach((g) => { g.seats = g.seats.map((id) => (id === m.id ? null : id)); });
    Store.data.members = members().filter((x) => x.id !== m.id);
    if (commit()) { toast('Anggota dihapus.'); memberId = null; render(); }
    return;
  }
  if (t.id === 'bulkBtn') { addBulk(); return; }
  if (t.id === 'expZip') { t.disabled = true; try { await exportZip(); } catch (err) { toast('Cadangan gagal dibuat.'); } t.disabled = false; return; }
  if (t.id === 'expText') {
    const text = JSON.stringify(backupObject());
    try { await navigator.clipboard.writeText(text); toast('Teks cadangan tersalin.'); } catch (err) { $('#impText').value = text; $('#impText').select(); toast('Salin teks di kolom bawah secara manual.'); }
    return;
  }
  if (t.id === 'impTextBtn') {
    try { toast(mergeBackup(JSON.parse($('#impText').value.trim()))); $('#impText').value = ''; } catch (err) { toast('Teks cadangan belum sesuai, periksa lagi.'); }
  }
});

view.addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.money !== undefined) formatMoneyInput(t);
  if (['g_slots', 'g_fee', 'g_prize'].includes(t.id)) updateKas();
  if (t.id === 'mq') { memberQuery = t.value; drawMembers(); }
  if (t.id === 'm_phone' && $('#m_same') && $('#m_same').checked) $('#m_wa').value = t.value;
});

view.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'sm') { schedMonth = t.value; render(true); return; }
  if (t.id === 'roundSel') { roundSel[groupId] = Number(t.value); render(true); return; }
  if (t.dataset.paid) {
    const g = groupById(groupId);
    const key = `${selectedRound(g)}-${t.dataset.paid}`;
    if (t.checked) g.paid[key] = today();
    else if (confirm('Batalkan setoran ini?')) delete g.paid[key];
    commit(); render(true);
    return;
  }
  if (t.dataset.given !== undefined) {
    const g = groupById(groupId);
    const r = selectedRound(g);
    if (t.checked) g.given[r] = today();
    else if (confirm('Batalkan tanda hadiah sudah diserahkan?')) delete g.given[r];
    commit(); render(true);
    return;
  }
  if (t.dataset.seat) {
    const g = groupById(groupId);
    g.seats[Number(t.dataset.seat) - 1] = t.value || null;
    if (commit()) { toast(`Nomor ${t.dataset.seat} diperbarui.`); render(true); }
    return;
  }
  if (t.id === 'pickN') { pickSeat = Number(t.value); render(true); return; }
  if (t.id === 'g_kind' && !formMode.id) {
    const d = KINDS[t.value];
    $('#g_slots').value = d.slots; $('#g_fee').value = fmtNum(d.fee); $('#g_prize').value = fmtNum(d.prize);
    updateKas();
    return;
  }
  if (t.id === 'g_after') {
    const prev = groupById(t.value);
    if (!prev) return;
    const last = roundDue(prev, prev.slots);
    $('#g_start').value = $('#g_kind').value === 'monthly' ? addMonths(last, 1) : addDays(last, 7);
    return;
  }
  if (t.id === 'm_same') { const wa = $('#m_wa'); wa.disabled = t.checked; if (t.checked) wa.value = $('#m_phone').value; return; }
  if (t.id === 'impZip' && t.files[0]) { await importZip(t.files[0]); t.value = ''; }
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'groupForm') saveGroupForm();
  if (e.target.id === 'memberForm') saveMemberForm();
  if (e.target.id === 'setForm') {
    Store.data.settings.shop = $('#s_shop').value.trim();
    if (commit()) { toast('Pengaturan tersimpan.'); render(true); }
  }
});

async function notifyToday() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const rounds = roundsOn(today()).length;
  const owing = allDue().length;
  const stamp = today();
  try {
    if ((!rounds && !owing) || localStorage.getItem('bukuarisan_notified') === stamp) return;
    const parts = [];
    if (rounds) parts.push(`${rounds} putaran jatuh tempo hari ini`);
    if (owing) parts.push(`${owing} anggota belum setor`);
    const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
    const options = { body: `${parts.join(', ')}.`, icon: 'icons/icon-192.png', tag: 'penagihan-harian' };
    if (reg && reg.showNotification) await reg.showNotification('Penagihan arisan', options);
    else new Notification('Penagihan arisan', options);
    localStorage.setItem('bukuarisan_notified', stamp);
  } catch (e) { /* notifikasi sistem tidak tersedia, pemberitahuan dalam aplikasi tetap jalan */ }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateBadges(); notifyToday(); if (!formMode) render(true); } });
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
render();
notifyToday();
