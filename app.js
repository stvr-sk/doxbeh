import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { addDoc, updateDoc, setDoc, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, orderBy, query, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { setupDatePickers } from "./date-picker.js?v=4";
import { personalInsights, monthContributions, canEditRun, isMemberActive, localDate } from "./insights.js?v=12";

import { monthWeeks } from "./weeks.js";

import { renderRunOverview } from "./run-overview.js?v=7";
import { avatars, memberPhoto } from "./avatars.js";

import { installmentKey, paymentInstallments, memberPaymentBalance, renderPaymentTable, applyPaymentWaivers } from "./payment-ledger.js?v=3";

import { renderWeeklyOverview } from "./weekly-overview.js?v=2";

import { creditedDistance, distanceBreakdown, originalRegistrationDate, registrationDate } from "./run-distance.js?v=3";

import { comparisonRows } from "./chart-display.js?v=2";

import { renderPrizes } from "./prizes.js?v=3";

import { setupNavigation } from "./navigation.js?v=1";

import { renderRecentActivity } from "./dashboard-activity.js?v=6";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = (id) => document.getElementById(id);
const state = { user: null, member: null, isAdmin: false, members: [], runs: [], unsubscribe: [] };
state.payments = new Map();
state.paymentItems = new Map();
state.paymentItemsReady = false;
state.paymentItemsFailed = false;
state.paymentsReady = false;
state.paymentsFailed = false;
const pendingPayments = new Map();
const isAdminLogin = /\/admin(?:\/index\.html)?\/?$/.test(location.pathname);
$("memberLoginPanel").classList.toggle("hidden", isAdminLogin);
$("adminLoginPanel").classList.toggle("hidden", !isAdminLogin);
const navigation = setupNavigation({isAdminLogin});
const openedRunMembers = new Set();
const selectedWeeks = new Map();
let editingRunId = null;
let savingRun = false;
const km = (value) => Number(value).toLocaleString("sk", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const editable = (run) => canEditRun(run, state.user?.uid, state.member?.id, state.isAdmin);
const monthValue = () => $("monthInput").value;
const validMonth = (month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
const money = (value) => `${value.toFixed(2).replace(".", ",")} €`;
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c]));
const initials = (name) => name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
const signedInMember = () => state.user?.isAnonymous && state.member
  ? state.members.find((member) => member.id === state.member.id) ?? state.member
  : null;
let savingAvatar = false;

function renderHeaderAvatar() {
  const member = signedInMember();
  const button = $("avatarButton");
  button.classList.toggle("hidden", !member);
  if (!member) return;
  const photo = memberPhoto(member);
  button.innerHTML = `<span aria-hidden="true">${escapeHtml(initials(member.name))}</span>${photo ? `<img src="${photo}" alt="" onerror="this.remove()">` : ""}`;
}

$("avatarButton").addEventListener("click", () => {
  const member = signedInMember();
  if (!member || savingAvatar) return;
  $("avatarError").textContent = "";
  $("avatarChoices").innerHTML = avatars.map(([id, label]) => `<button type="button" class="avatar-choice" data-avatar-id="${id}" aria-label="${escapeHtml(label)}" aria-pressed="${member.avatarId === id}"><img src="${memberPhoto({avatarId:id})}" alt=""></button>`).join("");
  $("avatarDialog").showModal();
});

$("avatarChoices").addEventListener("click", async (event) => {
  const id = event.target.closest("[data-avatar-id]")?.dataset.avatarId;
  const member = signedInMember();
  if (!member || !memberPhoto({avatarId:id}) || savingAvatar) return;
  const userId = state.user.uid;
  savingAvatar = true;
  $("avatarChoices").disabled = true;
  $("avatarError").textContent = "";
  try {
    await updateDoc(doc(db, "members", member.id), {avatarId:id});
    if (state.user?.uid === userId && state.member?.id === member.id) $("avatarDialog").close();
  } catch (error) {
    if (state.user?.uid === userId) $("avatarError").textContent = "Avatar sa nepodarilo uložiť. Skús to znova.";
    console.error(error);
  } finally {
    savingAvatar = false;
    $("avatarChoices").disabled = false;
  }
});

const paymentsAvailable = () => state.paymentsReady && !state.paymentsFailed && state.paymentItemsReady && !state.paymentItemsFailed;
function contributionsFor(month) {
  const contribution = monthContributions(state.members, state.runs, month);
  return paymentsAvailable() ? applyPaymentWaivers(contribution, month, state.paymentItems, state.payments, pendingPayments) : contribution;
}

function renderPayment(member, month) {
  if (!paymentsAvailable()) return '<div class="payment-status payment-unknown">Stav platieb nedostupn&#253;</div>';
  const row = monthContributions([member], state.runs, month).rows[0];
  const balance = memberPaymentBalance(row,month,state.paymentItems,state.payments.get(`${month}_${member.id}`),pendingPayments);
  const text = balance.remaining === 0
    ? balance.waived ? 'Vyrovnan&#233;' : 'Zaplaten&#233;'
    : balance.paid > 0 || balance.waived > 0 ? `Zost&#225;va ${money(balance.remaining)}` : 'Nezaplaten&#233;';
  return `<div class="payment-status ${balance.remaining === 0 ? 'paid' : 'unpaid'}"><span class="payment-dot" aria-hidden="true"></span>${text}</div>`;
}

document.addEventListener("change", async (event) => {
  const checkbox = event.target.closest(".installment-checkbox, .installment-waive");
  if (!checkbox || !state.isAdmin || !paymentsAvailable()) return;
  const {memberId, month, itemId} = checkbox.dataset;
  if (!validMonth(month)) return;
  const member = state.members.find(member => member.id === memberId);
  if (!isMemberActive(member, month)) return;
  const row = monthContributions([member], state.runs, month).rows[0];
  const item = paymentInstallments(row).find(item => item.itemId === itemId);
  if (!item || !item.closed || item.amount <= 0) return;
  const key = installmentKey(memberId, month, itemId);
  if (pendingPayments.has(key)) return;
  const userId = state.user.uid;
  const waiving = checkbox.classList.contains("installment-waive");
  const data = {
    memberId, month, itemId, amount:item.amount,
    paid:!waiving && checkbox.checked,
    ...(waiving && checkbox.checked ? {waived:true} : {}),
    updatedBy:userId, updatedAt:serverTimestamp()
  };
  pendingPayments.set(key, data);
  $("paymentError").textContent = "";
  render();
  try {
    await setDoc(doc(db, "paymentItems", key), data);
  } catch (error) {
    if (state.user?.uid === userId) $("paymentError").textContent = "Stav položky sa nepodarilo uložiť. Skús to znova.";
    console.error(error);
  } finally {
    pendingPayments.delete(key);
    if (state.user?.uid === userId) render();
  }
});

function renderRunMembers() {
  const select = $("memberSelect");
  const previous = select.value;
  const run = state.runs.find((item) => item.id === editingRunId);
  const month = $("runDateInput").value.slice(0, 7);
  const members = state.members.filter((member) => run
    ? member.id === run.memberId
    : isMemberActive(member, month) && (state.isAdmin || member.id === state.member?.id));
  select.innerHTML = '<option value="">Vyber člena</option>' + members.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join("");
  select.value = run?.memberId ?? (members.some((member) => member.id === previous) ? previous : members.length === 1 ? members[0].id : "");
  select.disabled = !state.isAdmin || !!editingRunId;
}

function render() {
  renderHeaderAvatar();
  const month = monthValue();
  const contribution = contributionsFor(month);
  const { rows, weeks } = contribution;
  renderPersonalOverview(month, contribution);
  $("chartMonthLabel").textContent = month;
  const chartRows = comparisonRows(rows);
  const maxDistance = Math.max(...chartRows.map(row => row.distance), 0);
  $("distanceChart").innerHTML = chartRows.length ? chartRows.map((row) => {
    const distance = row.distance;
    const width = maxDistance ? Math.max((distance / maxDistance) * 100, distance ? 3 : 0) : 0;
    const photo = memberPhoto(row.member);
    return `<div class="chart-row"><span class="chart-name">${escapeHtml(row.member.name)}</span><div class="chart-track"><div class="chart-bar" style="width:${width}%"><span class="chart-avatar"><span>${escapeHtml(initials(row.member.name))}</span>${photo ? `<img src="${photo}" alt="${escapeHtml(row.member.name)}" onerror="this.remove()">` : ""}</span></div></div><strong class="chart-value">${km(distance)} km</strong></div>`;
  }).join("") : "<p class=\"muted\">Najprv pridajte členov.</p>";
  renderRunMembers();
  $("weeklyTable").innerHTML = renderWeeklyOverview(rows,weeks,month,{selected:selectedWeeks.get(month),memberPhoto});
  $("paymentLedgerTable").innerHTML = renderPaymentTable(rows, weeks, month, {records:state.paymentItems, legacyRecords:state.payments, pending:pendingPayments, ready:paymentsAvailable(), isAdmin:state.isAdmin});
  $("monthlyTable").innerHTML = renderRunOverview(rows, month, { renderPayment, editable, opened: openedRunMembers, memberPhoto });
}

function renderPersonalOverview(month, contribution = contributionsFor(month)) {
  $("monthlyPrizes").innerHTML = renderPrizes(contribution.pool, comparisonRows(contribution.rows));
  $("recentActivity").innerHTML = renderRecentActivity(contribution.rows,{memberPhoto});
  $("monthlyPool").innerHTML = `<span class="eyebrow">Spoločný pool · ${escapeHtml(month)}</span><strong>${money(contribution.pool)}</strong><span class="pool-breakdown">Základ ${money(contribution.base)} <span>+ pokuty ${money(contribution.penalties)}</span></span><small>Pokuty iba za ukončené týždne (${contribution.closedWeeks}/${contribution.weeks.length}).</small>`;
  const select = $("personalMemberSelect");
  const previous = select.value;
  const members = contribution.rows.map((row) => row.member);
  select.innerHTML = members.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join("");
  if (members.some((member) => member.id === previous)) select.value = previous;
  $("personalMemberLabel").classList.toggle("hidden", !state.isAdmin);
  const memberId = state.isAdmin ? select.value : state.member?.id;
  const member = members.find((item) => item.id === memberId);
  if (!member) {
    $("summaryGrid").innerHTML = `<p class="muted">${state.member?.id && state.members.some((item) => item.id === memberId) ? "V tomto mesiaci nemáš aktívnu účasť." : "V tomto mesiaci nie sú k dispozícii osobné štatistiky."}</p>`;
    $("historyChart").replaceChildren();
    $("historyDescription").textContent = "";
    $("weeklyOverview").innerHTML = $("summaryGrid").innerHTML;
    return;
  }
  const stats = personalInsights(state.runs, memberId, month);
  const { completed, required } = stats.goal;
  const progress = required ? Math.min(completed / required, 1) : 1;
  const goalLabel = required ? `${completed} z ${required} behov` : "Bez povinného behu";
  const metrics = (values) => [["Kilometre", `${km(values.total)} km`], ["Počet behov", values.count], ["Priemerný beh", `${km(values.average)} km`], ["Najdlhší beh", `${km(values.longest)} km`]].map(([label, value]) => `<div class="personal-stat"><span class="muted">${label}</span><strong>${value}</strong></div>`).join("");
  $("summaryGrid").innerHTML = metrics(stats);
  $("weeklyOverview").innerHTML = isMemberActive(member, stats.goal.month)
    ? `<div class="week-goal" title="Do cie&#318;a sa po&#269;&#237;taj&#250; iba behy od 3,0 km."><span class="muted">Aktuálny týždeň <small>· ${stats.goal.start.split("-").reverse().join(".")} – ${stats.goal.end.split("-").reverse().join(".")}</small></span><strong>${goalLabel}${required && completed >= required ? ' <span class="ok">✓</span>' : ""}</strong><progress max="1" value="${progress}" aria-label="Týždenný cieľ: ${goalLabel}, behy od 3 km"></progress></div>${metrics(stats.weekly)}`
    : '<p class="muted">V aktuálnom týždni je člen neaktívny.</p>';
  const maximum = Math.max(...stats.history.map((item) => item.distance), 1);
  $("historyChart").innerHTML = stats.history.map((item) => {
    const date = new Date(`${item.month}-01T12:00:00`);
    const label = date.toLocaleDateString("sk", { month: "short" });
    const full = date.toLocaleDateString("sk", { month: "long", year: "numeric" });
    return `<div class="history-column" aria-label="${full}: ${km(item.distance)} km"><span class="history-value">${km(item.distance)}</span><div class="history-track"><div class="history-bar${item.month === month ? " selected" : ""}" style="height:${item.distance / maximum * 100}%"></div></div><span class="history-label">${label}</span></div>`;
  }).join("");
  $("historyDescription").textContent = `${stats.history[0].month} – ${month} · ${km(stats.history.reduce((sum, item) => sum + item.distance, 0))} km spolu${stats.history.every((item) => !item.distance) ? " · Zatiaľ bez záznamov." : ""}`;
}

function resetRunForm() {
  editingRunId = null;
  $("runForm").reset();
  $("runDateInput").value = localDate();
  $("runDateInput").dispatchEvent(new Event("change", { bubbles: true }));
  $("runFormTitle").textContent = "Pridať beh";
  $("runEyebrow").textContent = "Nový záznam";
  $("saveRunButton").textContent = "Pridať beh";
  $("cancelEditButton").classList.add("hidden");
  $("memberSelect").disabled = !state.isAdmin;
  $("runError").textContent = "";
  updateDistancePreview();
}

$("weeklyTable").addEventListener("click", (event) => {
  const button = event.target.closest(".week-choice");
  if (!button || button.dataset.weekMonth !== monthValue()) return;
  const month = monthValue();
  const week = button.dataset.weekStart;
  if (!monthWeeks(month).some(item => item.start === week && item.requiredRuns > 0)) return;
  selectedWeeks.set(month, week);
  render();
  $("weeklyTable").querySelector(`[data-week-start="${week}"]`)?.focus();
});

$("monthlyTable").addEventListener("click", (event) => {
  const button = event.target.closest(".ledger-toggle");
  if (!button) return;
  const key = `${button.dataset.runMonth}_${button.dataset.runMember}`;
  if (openedRunMembers.has(key)) openedRunMembers.delete(key);
  else openedRunMembers.add(key);
  const open = openedRunMembers.has(key);
  document.getElementById(button.getAttribute("aria-controls")).hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  button.innerHTML = `${open ? 'Skry&#357;' : 'Zobrazi&#357;'} behy <span aria-hidden="true">${open ? '&#8722;' : '+'}</span>`;
});

$("personalMemberSelect").addEventListener("change", () => renderPersonalOverview(monthValue()));
for (const period of ["monthly", "weekly"]) {
  $(`${period}OverviewButton`).addEventListener("click", () => {
    for (const item of ["monthly", "weekly"]) {
      $(`${item}Overview`).hidden = item !== period;
      $(`${item}OverviewButton`).setAttribute("aria-pressed", String(item === period));
    }
  });
}
let overviewDate = localDate();
setInterval(() => {
  const today = localDate();
  if (today !== overviewDate) {
    overviewDate = today;
    updateDistancePreview();
    if (state.user) render();
  }
}, 60000);
$("cancelEditButton").addEventListener("click", resetRunForm);
document.addEventListener("click", (event) => {
  const button = event.target.closest(".edit-run");
  if (!button || savingRun) return;
  const run = state.runs.find((item) => item.id === button.dataset.id);
  if (!editable(run)) return;
  editingRunId = run.id;
  $("memberSelect").value = run.memberId;
  $("memberSelect").disabled = true;
  $("runDateInput").value = run.date;
  $("runDateInput").dispatchEvent(new Event("change", { bubbles: true }));
  $("runDistanceInput").value = run.distance;
  $("runIndoorInput").checked = run.indoor === true;
  updateDistancePreview();
  $("runFormTitle").textContent = "Upraviť beh";
  $("runEyebrow").textContent = "Úprava záznamu";
  $("saveRunButton").textContent = "Uložiť zmeny";
  $("cancelEditButton").classList.remove("hidden");
  $("runError").textContent = "";
  $("runMessage").textContent = "";
  $("runCard").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
  $("runDistanceInput").focus({ preventScroll: true });
});

async function loadData() {
  state.unsubscribe.push(onSnapshot(query(collection(db, "members"), orderBy("name")), (snapshot) => {
    state.members = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    renderMembersList();
    render();
  }));
  state.unsubscribe.push(onSnapshot(collection(db, "runs"), (snapshot) => {
    state.runs = snapshot.docs.map((item) => ({ id: item.id, ...item.data({ serverTimestamps: "estimate" }) })); render();
  }));
  state.unsubscribe.push(onSnapshot(collection(db, "payments"), (snapshot) => {
    state.payments = new Map(snapshot.docs.map((item) => [item.id, item.data()]));
    state.paymentsReady = true;
    state.paymentsFailed = false;
    render();
  }, (error) => {
    state.paymentsReady = false;
    state.paymentsFailed = true;
    $("paymentError").textContent = "Stav platieb sa nepodarilo načítať.";
    render();
    console.error(error);
  }));
  state.unsubscribe.push(onSnapshot(collection(db, "paymentItems"), (snapshot) => {
    state.paymentItems = new Map(snapshot.docs.map((item) => [item.id, item.data()]));
    state.paymentItemsReady = true;
    state.paymentItemsFailed = false;
    render();
  }, (error) => {
    state.paymentItemsReady = false;
    state.paymentItemsFailed = true;
    $("paymentError").textContent = "Stav platieb sa nepodarilo načítať.";
    render();
    console.error(error);
  }));

}

onAuthStateChanged(auth, async (user) => {
  $("loadingView").classList.add("hidden");
  if (!user) {
    state.unsubscribe.splice(0).forEach((unsubscribe) => unsubscribe());
    state.user = null;
    state.isAdmin = false;
    state.members = [];
    state.runs = [];
    openedRunMembers.clear();
    selectedWeeks.clear();
    state.payments.clear();
    state.paymentItems.clear();
    state.paymentItemsReady = false;
    state.paymentItemsFailed = false;
    state.paymentsReady = false;
    state.paymentsFailed = false;
    pendingPayments.clear();
    $("paymentError").textContent = "";
    $("membersCard").classList.add("hidden");
    $("membersList").replaceChildren();
    $("loginView").classList.remove("hidden");
    $("appView").classList.add("hidden");
    $("logoutButton").classList.add("hidden");
    renderHeaderAvatar();
    if ($("avatarDialog").open) $("avatarDialog").close();
    return;
  }
  state.user = user;
  if (isAdminLogin && user.isAnonymous) {
    $("loginView").classList.remove("hidden");
    $("appView").classList.add("hidden");
    $("logoutButton").classList.add("hidden");
    return;
  }
  if (user.isAnonymous && !state.member) {
    const savedMemberId = localStorage.getItem("doxbeh-member-id");
    if (savedMemberId) {
      const savedMember = await getDoc(doc(db, "members", savedMemberId));
      if (savedMember.exists()) state.member = { id: savedMember.id, ...savedMember.data() };
      else localStorage.removeItem("doxbeh-member-id");
    }
  }
  if (user.isAnonymous && !state.member) { $("loginView").classList.remove("hidden"); $("appView").classList.add("hidden"); $("logoutButton").classList.add("hidden"); return; }
  $("loginView").classList.add("hidden"); $("appView").classList.remove("hidden"); $("logoutButton").classList.remove("hidden");
  const profile = await getDoc(doc(db, "admins", user.uid));
  if (auth.currentUser?.uid !== user.uid) return;
  state.isAdmin = profile.exists();
  $("userLabel").textContent = user.isAnonymous ? state.member.name : `${user.email}${state.isAdmin ? " · Admin" : ""}`;
  $("membersCard").classList.toggle("hidden", !state.isAdmin);
  render();
  if (!state.unsubscribe.length) await loadData();
});

$("memberLoginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("memberLoginError").textContent = "";
  try {
    if (!auth.currentUser) await signInAnonymously(auth);
    const snapshot = await getDocs(collection(db, "members"));
    const nick = $("nickInput").value.trim().toLowerCase();
    const member = snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).find((item) => item.nick?.toLowerCase() === nick);
    if (!member) throw new Error("unknown-nick");
    const access = await getDoc(doc(db, "settings", "access"));
    if (!access.exists() || access.data().memberPin !== $("memberPinInput").value) throw new Error("wrong-pin");
    state.member = member;
    state.isAdmin = false;
    localStorage.setItem("doxbeh-member-id", member.id);
    $("userLabel").textContent = member.name;
    $("loginView").classList.add("hidden");
    $("appView").classList.remove("hidden");
    $("logoutButton").classList.remove("hidden");
    if (!state.unsubscribe.length) await loadData();
    render();
  } catch (error) {
    if (error.message === "unknown-nick") $("memberLoginError").textContent = "Tento nick nepoznám. Skontroluj ho alebo kontaktuj admina.";
    else if (error.message === "wrong-pin") $("memberLoginError").textContent = "Nesprávny PIN.";
    else if (error.code === "auth/operation-not-allowed") $("memberLoginError").textContent = "Vo Firebase nie je zapnuté Anonymous prihlasovanie.";
    else if (error.code === "permission-denied") $("memberLoginError").textContent = "Firebase Rules nepovoľujú čítanie členov alebo PIN-u.";
    else $("memberLoginError").textContent = `Prihlásenie sa nepodarilo (${error.code || "neznáma chyba"}).`;
    if (auth.currentUser?.isAnonymous) await signOut(auth);
    console.error(error);
  }
});

function runFormValues() {
  const existing = editingRunId ? state.runs.find(run => run.id === editingRunId) : null;
  return {date:$("runDateInput").value, distance:Number($("runDistanceInput").value), indoor:$("runIndoorInput").checked, recordedOn:existing ? originalRegistrationDate(existing) : registrationDate(), penaltyVersion:1};
}
function updateDistancePreview() {
  const values=runFormValues();
  if (!Number.isFinite(values.distance) || values.distance <= 0 || !values.date) {
    $("runDistancePreview").innerHTML = '<span class="muted">Zadaj vzdialenos&#357; a zobraz&#237; sa po&#269;et zapo&#269;&#237;tan&#253;ch kilometrov.</span>';
    return;
  }
  const value=distanceBreakdown(values);
  $("runDistancePreview").innerHTML = `<div><span>P&#244;vodn&#225; vzdialenos&#357;</span><b>${km(value.original)} km</b></div>${value.indoorRate?`<div class="distance-penalty"><span>Interi&#233;rov&#253; beh (&minus;10 %)</span><b>&minus;${km(value.indoorLoss)} km</b></div>`:''}${value.lateRate?`<div class="distance-penalty"><span>Neskor&#253; z&#225;pis (&minus;50 % zo zvy&#353;ku)</span><b>&minus;${km(value.lateLoss)} km</b></div>`:''}<div class="distance-final"><span>Zapo&#269;&#237;ta sa</span><strong>${km(value.credited)} km</strong></div><small>${value.original>=3?'&#10003; Sp&#314;&#328;a limit 3 km pod&#318;a p&#244;vodnej vzdialenosti.':'Pod limitom 3 km pre t&#253;&#382;denn&#233; plnenie.'}${value.indoorRate&&value.lateRate?' Najprv &minus;10 % za interi&#233;r, potom &minus;50 % zo zvy&#353;ku.':''}${editingRunId?' Rozhoduje p&#244;vodn&#253; de&#328; z&#225;pisu.':''}</small>`;
}
$("runDistanceInput").addEventListener("input",updateDistancePreview);
$("runIndoorInput").addEventListener("change",updateDistancePreview);
$("runDateInput").addEventListener("change", () => {
  updateDistancePreview();
  renderRunMembers();
});
$("runForm").addEventListener("reset",()=>setTimeout(updateDistancePreview,0));

$("monthInput").value = localDate().slice(0, 7);
$("runDateInput").value = localDate();
$("monthInput").addEventListener("change", render);
setupDatePickers([$("monthInput"), $("runDateInput")]);
updateDistancePreview();
$("logoutButton").addEventListener("click", async () => {
  localStorage.removeItem("doxbeh-member-id");
  state.member = null;
  state.isAdmin = false;
  resetRunForm();
  await signOut(auth);
  await navigation.showOverview();
});
$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault(); $("loginError").textContent = "";
  try { await signInWithEmailAndPassword(auth, $("emailInput").value, $("passwordInput").value); }
  catch (error) { $("loginError").textContent = "Prihlásenie sa nepodarilo. Skontrolujte e-mail a heslo."; console.error(error); }
});
$("runForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (savingRun) return;
  const date = $("runDateInput").value;
  const distance = Number($("runDistanceInput").value);
  if (!date || !Number.isFinite(distance) || distance < 0.1 || distance > 500) return;
  const runId = editingRunId;
  const values = runFormValues();
  savingRun = true;
  $("saveRunButton").disabled = true;
  $("cancelEditButton").disabled = true;
  $("runError").textContent = "";
  try {
    const run = state.runs.find((item) => item.id === runId);
    if (runId && !editable(run)) throw new Error("run-not-editable");
    const memberId = run?.memberId ?? (state.isAdmin ? $("memberSelect").value : state.member?.id);
    const member = state.members.find((item) => item.id === memberId);
    if ((!run || date !== run.date) && !isMemberActive(member, date.slice(0, 7))) {
      $("runError").textContent = "Na tento dátum vyber aktívneho člena.";
      return;
    }
    if (runId) {
      await updateDoc(doc(db, "runs", runId), values);
    } else {
      await addDoc(collection(db, "runs"), { memberId, ...values, createdBy: state.user.uid, createdAt: serverTimestamp() });
    }
    resetRunForm();
    render();
    $("runMessage").textContent = runId ? "Zmeny boli uložené." : "Beh bol uložený.";
    setTimeout(() => $("runMessage").textContent = "", 3500);
  } catch (error) {
    $("runError").textContent = runId && error.code === "permission-denied" ? "Úpravu nepovoľujú pravidlá databázy. Kontaktuj admina; tvoje zmeny zostali vo formulári." : "Beh sa nepodarilo uložiť. Skús to znova.";
    console.error(error);
  } finally {
    savingRun = false;
    $("saveRunButton").disabled = false;
    $("cancelEditButton").disabled = false;
  }
});
function renderMembersList() {
  if (!state.isAdmin) return;
  $("membersList").innerHTML = state.members.map((member) => `<div class="member-row">
    <span><strong>${escapeHtml(member.name)}</strong><small class="member-nick">@${escapeHtml(member.nick || "bez nicku")}</small></span>
    <form class="member-activity-form" data-id="${escapeHtml(member.id)}">
      <label>Neaktívny od mesiaca<input name="inactiveFrom" type="month" pattern="[0-9]{4}-(0[1-9]|1[0-2])" placeholder="RRRR-MM" value="${escapeHtml(member.inactiveFrom || "")}" aria-label="Neaktívny od mesiaca – ${escapeHtml(member.name)}"></label>
      <button class="button secondary" type="submit">Uložiť</button>
    </form>
    <button class="button danger delete-member" data-id="${escapeHtml(member.id)}" aria-label="Odstrániť člena ${escapeHtml(member.name)}">Odstrániť</button>
  </div>`).join("");
}

$("membersList").addEventListener("submit", async (event) => {
  const form = event.target.closest(".member-activity-form");
  if (!form) return;
  event.preventDefault();
  if (!state.isAdmin) return;
  const inactiveFrom = form.elements.inactiveFrom.value.trim();
  if (inactiveFrom && !validMonth(inactiveFrom)) {
    $("memberError").textContent = "Zadaj mesiac vo formáte RRRR-MM.";
    return;
  }
  $("memberError").textContent = "";
  const button = form.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  try {
    await updateDoc(doc(db, "members", form.dataset.id), {inactiveFrom:inactiveFrom || null});
  } catch (error) {
    $("memberError").textContent = "Neaktivitu člena sa nepodarilo uložiť.";
    console.error(error);
  } finally {
    button.disabled = false;
  }
});

$("memberForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("memberError").textContent = "";
  try {
    const name = $("memberNameInput").value.trim();
    const nick = $("memberNickInput").value.trim().toLowerCase();
    const existing = await getDocs(collection(db, "members"));
    if (existing.docs.some((item) => item.data().nick?.toLowerCase() === nick)) throw new Error("duplicate-nick");
    await addDoc(collection(db, "members"), { name, nick, createdAt: serverTimestamp() });
    $("memberNameInput").value = "";
    $("memberNickInput").value = "";
  } catch (error) {
    $("memberError").textContent = error.message === "duplicate-nick" ? "Tento nick už používa iný člen." : "Člena sa nepodarilo pridať. Skontrolujte administrátorské oprávnenia.";
    console.error(error);
  }
});
let pendingDelete = null;
const confirmDialog = $("confirmDialog");
document.addEventListener("click", (event) => {
  const runButton = event.target.closest(".delete-run");
  const memberButton = event.target.closest(".delete-member");
  if (!runButton && !memberButton) return;
  if (runButton && !editable(state.runs.find((run) => run.id === runButton.dataset.id))) return;
  if (memberButton && !state.isAdmin) return;
  pendingDelete = runButton
    ? { collection: "runs", id: runButton.dataset.id, message: "Naozaj zmazať tento beh?" }
    : { collection: "members", id: memberButton.dataset.id, message: "Odstránením člen zmizne aj z prehľadov starších mesiacov. Jeho behy zostanú v databáze." };
  $("confirmMessage").textContent = pendingDelete.message;
  $("confirmTitle").textContent = runButton ? "Odstrániť beh?" : "Odstrániť člena?";
  confirmDialog.showModal();
});
confirmDialog.addEventListener("close", async () => {
  if (confirmDialog.returnValue !== "confirm" || !pendingDelete) {
    pendingDelete = null;
    return;
  }
  const target = pendingDelete;
  pendingDelete = null;
  if (target.collection === "runs") {
    if (!editable(state.runs.find((run) => run.id === target.id))) return;
  } else if (!state.isAdmin) return;
  try {
    await deleteDoc(doc(db, target.collection, target.id));
    if (target.collection === "runs" && editingRunId === target.id) resetRunForm();
    $("recordsError").textContent = "";
  } catch (error) {
    $("recordsError").textContent = error.code === "permission-denied"
      ? "Odstránenie nepovoľujú pravidlá databázy. Treba publikovať aktuálne pravidlá Firebase alebo overiť vlastníctvo záznamu." : "Záznam sa nepodarilo odstrániť. Skús to znova.";
    console.error(error);
  }
});
