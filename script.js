/******************************************************************
 * Contas Pro — PWA Offline + IndexedDB
 * - Armazenamento: IndexedDB (dados de clientes)
 * - Filtros, busca, ordenação
 * - ✔ Marcar como paga / recorrência automática
 * - Estatísticas + gráfico canvas
 * - Exportar/Importar JSON
 * - Tema escuro/claro persistente
 ******************************************************************/

// ---------- Utils ----------
const fmtMoney = (v) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

const todayISO = () => new Date().toISOString().slice(0,10);

const parseAmount = (s) => {
  if (typeof s === "number") return s;
  if (!s) return 0;
  const n = Number(String(s).replace(/\./g,"").replace(",","."));
  return isNaN(n) ? 0 : n;
};

const daysDiff = (isoDate) => {
  const d1 = new Date(isoDate + "T00:00:00");
  const d2 = new Date();
  return Math.ceil((d1 - d2) / (1000*60*60*24));
};

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())+Math.random());

const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => Array.from(root.querySelectorAll(s));

const storage = {
  get(k, fb){ try{ return JSON.parse(localStorage.getItem(k)) ?? fb }catch{ return fb } },
  set(k, v){ localStorage.setItem(k, JSON.stringify(v)) }
};

const toast = (msg) => {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(()=> el.classList.remove("show"), 1800);
};

// ---------- Estado ----------
const STATE = {
  bills: [],
  prefs: storage.get("prefs", { theme:"dark" }),
  view: { status:"todas", search:"", category:"", sortBy:"dueAsc" }
};

// ---------- IndexedDB ----------
const DB_NAME = "ContasProDB";
const DB_VER = 1;
const STORE = "contas";

function openDB() {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open(DB_NAME, DB_VER);
    rq.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    rq.onsuccess = (ev) => resolve(ev.target.result);
    rq.onerror = (ev) => reject(ev.target.error);
  });
}

async function dbGetAll() {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, "readonly");
    const rq = tx.objectStore(STORE).getAll();
    rq.onsuccess = () => res(rq.result || []);
    rq.onerror = () => rej(rq.error);
  });
}

async function dbPutMany(items){
  const db = await openDB();
  return new Promise((res, rej)=>{
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    items.forEach(it => os.put(it));
    tx.oncomplete = () => res(true);
    tx.onerror = (e) => rej(e);
  });
}

async function dbPut(item){ return dbPutMany([item]); }

async function dbDelete(id){
  const db = await openDB();
  return new Promise((res, rej)=>{
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => res(true);
    tx.onerror = (e) => rej(e);
  });
}

async function dbClear(){
  const db = await openDB();
  return new Promise((res, rej)=>{
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => res(true);
    tx.onerror = (e) => rej(e);
  });
}

// ---------- Tema ----------
const toggleDark = $("#toggleDark");
const applyTheme = () => {
  document.documentElement.classList.toggle("light", STATE.prefs.theme === "light");
  toggleDark.checked = STATE.prefs.theme !== "light" ? true : false;
};
toggleDark.addEventListener("change", ()=>{
  STATE.prefs.theme = toggleDark.checked ? "dark" : "light";
  storage.set("prefs", STATE.prefs);
  applyTheme();
});
applyTheme();

// ---------- Elementos ----------
const statusFilter = $("#statusFilter");
const searchInput = $("#search");
const categorySelect = $("#category");
const sortBySelect = $("#sortBy");
const btnAdd = $("#btnAdd");
const btnExport = $("#btnExport");
const inputImport = $("#inputImport");

const tbody = $("#tbody");
const emptyState = $("#emptyState");
const sumPending = $("#sumPending");
const sumPaid = $("#sumPaid");
const sumSoon = $("#sumSoon");
const sumOverdue = $("#sumOverdue");
const chartCanvas = $("#chartCanvas");

const modal = $("#modal");
const form = $("#form");
const modalTitle = $("#modalTitle");
const modalClose = $("#modalClose");
const btnDelete = $("#btnDelete");

// ---------- Render helpers ----------
function computeStatus(bill){
  const diff = daysDiff(bill.due);
  if (bill.paid) return { key:"paid", label:"Paga", class:"paid" };
  if (diff < 0) return { key:"overdue", label:"Vencida", class:"overdue" };
  if (diff <= 3) return { key:"soon", label:`Vence em ${diff} dia(s)`, class:"soon" };
  return { key:"pending", label:"Pendente", class:"pending" };
}

function visibleBills(){
  const { status, search, category, sortBy } = STATE.view;
  let arr = [...STATE.bills];

  arr = arr.filter(b=>{
    const s = computeStatus(b).key;
    if (status === "todas") return true;
    if (status === "pagas") return b.paid;
    if (status === "pendentes") return !b.paid && daysDiff(b.due) >= 0;
    if (status === "vencidas") return !b.paid && daysDiff(b.due) < 0;
    if (status === "em_breve") return !b.paid && daysDiff(b.due) >= 0 && daysDiff(b.due) <= 3;
    return true;
  });

  if (search.trim()){
    const s = search.trim().toLowerCase();
    arr = arr.filter(b => (b.name+b.category+(b.notes||"")).toLowerCase().includes(s));
  }
  if (category) arr = arr.filter(b => b.category === category);

  const cmp = {
    dueAsc: (a,b)=> a.due.localeCompare(b.due),
    dueDesc:(a,b)=> b.due.localeCompare(a.due),
    amountAsc:(a,b)=> a.amount - b.amount,
    amountDesc:(a,b)=> b.amount - a.amount,
    nameAsc:(a,b)=> a.name.localeCompare(b.name, "pt-BR"),
    nameDesc:(a,b)=> b.name.localeCompare(a.name, "pt-BR"),
  }[sortBy];
  arr.sort(cmp);
  return arr;
}

function renderTable(){
  const arr = visibleBills();
  tbody.innerHTML = "";
  emptyState.classList.toggle("hidden", arr.length > 0);

  arr.forEach(bill=>{
    const tr = document.createElement("tr");

    const st = computeStatus(bill);
    const tdStatus = document.createElement("td");
    tdStatus.innerHTML = `<span class="badge ${st.class}">${bill.paid ? "✔" : st.class==="overdue" ? "⚠" : "⏳"} ${st.label}</span>`;

    const tdName = document.createElement("td"); tdName.textContent = bill.name;
    const tdCat  = document.createElement("td"); tdCat.textContent  = bill.category;
    const tdVal  = document.createElement("td"); tdVal.textContent  = fmtMoney(bill.amount);
    const tdDue  = document.createElement("td"); tdDue.textContent  = new Date(bill.due).toLocaleDateString("pt-BR");
    const tdRec  = document.createElement("td"); tdRec.textContent  = bill.recurring ? "Sim" : "Não";

    const tdAct = document.createElement("td"); tdAct.className="actions";
    const bToggle = document.createElement("button");
    bToggle.className="btn"; bToggle.textContent = bill.paid ? "Desmarcar" : "✔ Pagar";
    bToggle.title = bill.paid ? "Marcar como pendente" : "Marcar como paga";
    bToggle.addEventListener("click", ()=> togglePaid(bill.id));

    const bEdit = document.createElement("button");
    bEdit.className="btn"; bEdit.textContent="Editar";
    bEdit.addEventListener("click", ()=> openEdit(bill.id));

    const bDel = document.createElement("button");
    bDel.className="btn"; bDel.textContent="Excluir";
    bDel.addEventListener("click", ()=> removeBill(bill.id));

    tdAct.append(bToggle, bEdit, bDel);
    tr.append(tdStatus, tdName, tdCat, tdVal, tdDue, tdRec, tdAct);
    tbody.appendChild(tr);
  });
}

function renderSummary(){
  const arr = STATE.bills;
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;

  let pend = 0, pagasMes = 0, soon = 0, venc = 0;
  arr.forEach(b=>{
    const s = computeStatus(b);
    if (!b.paid && s.key !== "overdue") pend += b.amount;
    if (b.paid && b.paidAt?.startsWith(ym)) pagasMes += b.amount;
    if (!b.paid && s.key === "soon") soon++;
    if (!b.paid && s.key === "overdue") venc++;
  });

  sumPending.textContent = fmtMoney(pend);
  sumPaid.textContent = fmtMoney(pagasMes);
  sumSoon.textContent = String(soon);
  sumOverdue.textContent = String(venc);
}

function renderChart(){
  const ctx = chartCanvas.getContext("2d");
  ctx.clearRect(0,0,chartCanvas.width, chartCanvas.height);

  const pending = STATE.bills.filter(b=>!b.paid && daysDiff(b.due)>=0).length;
  const overdue = STATE.bills.filter(b=>!b.paid && daysDiff(b.due)<0).length;
  const paid = STATE.bills.filter(b=>b.paid).length;

  const labels = ["Pagas", "Pendentes", "Vencidas"];
  const values = [paid, pending, overdue];
  const max = Math.max(1, ...values);

  const w = chartCanvas.width - 80;
  const h = chartCanvas.height - 40;
  const x0 = 60, y0 = 20;

  // eixos
  ctx.strokeStyle = getCss("--border");
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, y0+h); ctx.lineTo(x0+w, y0+h); ctx.stroke();

  const barW = w / (values.length*2);
  const base = y0 + h;

  values.forEach((v,i)=>{
    const x = x0 + (i*2+1)*barW;
    const bh = h * (v/max);
    ctx.fillStyle = i===0 ? getCss("--green") : i===1 ? getCss("--amber") : getCss("--red");
    ctx.fillRect(x, base - bh, barW, bh);
    ctx.fillStyle = getCss("--text");
    ctx.textAlign = "center";
    ctx.font = "14px Inter, sans-serif";
    ctx.fillText(labels[i], x + barW/2, base + 18);
    ctx.font = "bold 14px Inter, sans-serif";
    ctx.fillText(v, x + barW/2, base - bh - 8);
  });

  function getCss(name){ return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
}

function renderAll(){ renderTable(); renderSummary(); renderChart(); }

// ---------- CRUD ----------
async function addBill(data){
  const bill = {
    id: uid(),
    name: String(data.name).trim(),
    category: data.category,
    amount: parseAmount(data.amount),
    due: data.due,
    recurring: !!data.recurring,
    paid: !!data.paid,
    paidAt: data.paid ? new Date().toISOString() : null,
    notes: (data.notes||"").trim()
  };
  STATE.bills.push(bill);
  await dbPut(bill);
  renderAll();
  toast("Conta adicionada.");
}

async function updateBill(id, data){
  const i = STATE.bills.findIndex(b=>b.id===id);
  if (i<0) return;
  const prev = STATE.bills[i];
  const updated = {
    ...prev,
    name: String(data.name).trim(),
    category: data.category,
    amount: parseAmount(data.amount),
    due: data.due,
    recurring: !!data.recurring,
    paid: !!data.paid,
    paidAt: data.paid ? (prev.paid ? prev.paidAt : new Date().toISOString()) : null,
    notes: (data.notes||"").trim()
  };
  STATE.bills[i] = updated;
  await dbPut(updated);
  renderAll();
  toast("Conta atualizada.");
}

async function removeBill(id){
  if (!confirm("Deseja excluir esta conta?")) return;
  STATE.bills = STATE.bills.filter(b=>b.id!==id);
  await dbDelete(id);
  renderAll();
  toast("Conta excluída.");
}

async function togglePaid(id){
  const b = STATE.bills.find(x=>x.id===id);
  if (!b) return;
  b.paid = !b.paid;
  b.paidAt = b.paid ? new Date().toISOString() : null;

  // recorrência: ao pagar, gera próxima parcela
  if (b.recurring && b.paid){
    const d = new Date(b.due + "T00:00:00");
    d.setMonth(d.getMonth()+1);
    const next = { ...b, id: uid(), paid:false, paidAt:null, due: d.toISOString().slice(0,10) };
    STATE.bills.push(next);
    await dbPut(next);
    toast("Recorrente: próxima parcela criada.");
  }

  await dbPut(b);
  renderAll();
}

// ---------- Modal ----------
function openCreate(){
  form.reset();
  form.id.value = "";
  form.due.value = todayISO();
  modalTitle.textContent = "Nova conta";
  btnDelete.hidden = true;
  modal.showModal();
}
function openEdit(id){
  const b = STATE.bills.find(x=>x.id===id);
  if (!b) return;
  form.reset();
  form.id.value = b.id;
  form.name.value = b.name;
  form.category.value = b.category;
  form.amount.value = b.amount.toFixed(2).replace(".",",");
  form.due.value = b.due;
  form.recurring.checked = !!b.recurring;
  form.paid.checked = !!b.paid;
  form.notes.value = b.notes || "";
  modalTitle.textContent = "Editar conta";
  btnDelete.hidden = false;
  modal.showModal();
}
$("#modalClose").addEventListener("click", ()=> modal.close());

form.addEventListener("submit", async (e)=>{
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  data.recurring = !!form.recurring.checked;
  data.paid = !!form.paid.checked;

  if (!String(data.name).trim()) return alert("Informe o nome.");
  const amount = parseAmount(data.amount);
  if (!(amount>0)) return alert("Informe um valor maior que zero.");
  if (!data.due) return alert("Informe uma data de vencimento.");

  const id = form.id.value;
  if (id) await updateBill(id, data); else await addBill(data);
  modal.close();
});
btnDelete.addEventListener("click", async ()=>{
  const id = form.id.value;
  if (id){ modal.close(); await removeBill(id); }
});

// ---------- Filtros / Busca / Ordenação ----------
statusFilter.addEventListener("click", (e)=>{
  const btn = e.target.closest("button");
  if (!btn) return;
  $$(".segmented button", statusFilter).forEach(b=>b.classList.remove("active"));
  btn.classList.add("active");
  STATE.view.status = btn.dataset.status;
  renderAll();
});
searchInput.addEventListener("input", ()=>{ STATE.view.search = searchInput.value; renderAll(); });
categorySelect.addEventListener("change", ()=>{ STATE.view.category = categorySelect.value; renderAll(); });
sortBySelect.addEventListener("change", ()=>{ STATE.view.sortBy = sortBySelect.value; renderAll(); });
btnAdd.addEventListener("click", openCreate);

// ---------- Exportar / Importar ----------
$("#btnExport").addEventListener("click", ()=>{
  const blob = new Blob([JSON.stringify(STATE.bills, null, 2)], {type:"application/json"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `contas_${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});
$("#inputImport").addEventListener("change", async (e)=>{
  const f = e.target.files?.[0]; if (!f) return;
  try{
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data)) throw new Error("Formato inválido");
    const normalized = data.map(x=>({
      id: x.id || uid(),
      name: String(x.name||"Sem nome").slice(0,60),
      category: String(x.category||"Outros"),
      amount: parseAmount(x.amount),
      due: String(x.due||todayISO()).slice(0,10),
      recurring: !!x.recurring,
      paid: !!x.paid,
      paidAt: x.paid ? (x.paidAt || new Date().toISOString()) : null,
      notes: String(x.notes||"")
    }));
    await dbClear();
    await dbPutMany(normalized);
    STATE.bills = normalized;
    renderAll();
    toast("Importação concluída.");
  }catch(err){
    alert("Falha ao importar: " + err.message);
  }finally{
    e.target.value = "";
  }
});

// ---------- Bootstrap ----------
async function bootstrap(){
  try{
    const items = await dbGetAll();
    if (items.length){
      STATE.bills = items;
    } else {
      // opcional: carrega seed se existir
      try{
        const res = await fetch("./contas.json", { cache: "no-store" });
        if (res.ok){
          const data = await res.json();
          const normalized = (Array.isArray(data)?data:[]).map(x=>({
            id: x.id || uid(),
            name: String(x.name||"Sem nome"),
            category: String(x.category||"Outros"),
            amount: parseAmount(x.amount),
            due: String(x.due||todayISO()).slice(0,10),
            recurring: !!x.recurring,
            paid: !!x.paid,
            paidAt: x.paid ? (x.paidAt || new Date().toISOString()) : null,
            notes: String(x.notes||"")
          }));
          STATE.bills = normalized;
          if (normalized.length) await dbPutMany(normalized);
        }
      }catch(_){}
    }
  }catch(e){
    console.error("Erro IndexedDB:", e);
  }finally{
    renderAll();
  }
}
bootstrap();

// Acessibilidade: ESC fecha modal
window.addEventListener("keydown", (e)=>{
  if (e.key === "Escape" && modal.open) modal.close();
});
