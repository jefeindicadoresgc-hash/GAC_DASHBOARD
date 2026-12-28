// js/modules/main.js — Panel Gerencial DMS (KPIs, Gráficas sin parpadeo, Reporte de Órdenes Excel, Área Técnica y Personal)
import { db, collection, doc, onSnapshot } from '../core/firebase.js';
import { abrirModalEditarCita } from '../core/editar-cita.js';
import { parsearExcelOrdenes, guardarReporteOrdenesFirebase } from './ordenes-excel.js';
import {
    ESTATUS_ABIERTOS_TALLER, SECCIONES_ORDEN, hoyISO, proximoDiaLaboralISO, esHoraConfirmacion3PM,
    diffDiasCalendario, fmtFechaCorta,
    fmtMinutosCorto, escapeHTML, mxnFormat, badgeMarcaHTML, badgeEstatusHTML, mostrarToast,
    inicializarDock, suscribirConfigPersonal, guardarConfigPersonal, clasificarGrupoServicio,
    renderStepperPostventaHTML, abrirModal, cerrarModales
} from '../core/dms-core.js';

const dmsRol = localStorage.getItem('dms_rol');
if (dmsRol !== 'MAIN') window.location.href = '../index.html';

inicializarDock();

const PALETA = {
    negro: '#181818',
    verde: '#256d47',
    rojo: '#b83227',
    alerta: '#b7791f',
    azul: '#1d4ed8',
    bordeGrid: '#ece8dc'
};

let marcaFiltro = 'GLOBAL';
let vistaActual = 'kpi';
let filtroOrdMain = 'ALL';
let origenOrdenes = 'DMS'; // 'DMS' | 'EXCEL'
let todasCitas = [];
let todosKpiTaller = [];
let todasVP = [];
let reporteOrdenesMes = null;
let unsubReporteMes = null;
let configPersonal = { asesores: [], tecnicos: [], rangoIdealCitas: { min: 4, max: 10 } };

const charts = {};
const chartsAnimadas = new Set();
let primerRenderListo = false;
let timerRender = null;

const hoy = new Date();
const elMes = document.getElementById('mainMes');
const elAnio = document.getElementById('mainAnio');
const anioActual = hoy.getFullYear();
if (elAnio) {
    elAnio.innerHTML = [anioActual - 1, anioActual, anioActual + 1]
        .map(y => `<option value="${y}">${y}</option>`).join('');
}
elMes.value = String(hoy.getMonth() + 1).padStart(2, '0');
elAnio.value = String(anioActual);

function claveMesActual() {
    return `${elAnio.value}_${elMes.value}`;
}

function suscribirReporteOrdenesMes() {
    if (unsubReporteMes) unsubReporteMes();
    const clave = claveMesActual();
    unsubReporteMes = onSnapshot(doc(db, 'ordenes_reporte', clave), (snap) => {
        reporteOrdenesMes = snap.exists() ? snap.data() : null;
        programarRender(false);
    }, () => {
        reporteOrdenesMes = null;
    });
}

// ================= NAVEGACIÓN Y FILTROS =================
function cambiarVista(v) {
    vistaActual = v;
    ['kpi', 'citas', 'ordenes', 'taller', 'config'].forEach(id => {
        document.getElementById(`mview-${id}`)?.classList.toggle('oculto', id !== v);
    });
    document.querySelectorAll('[data-mview]').forEach(el => {
        el.classList.toggle('activa', el.dataset.mview === v);
    });
    programarRender(true);
}

document.addEventListener('click', (e) => {
    const vBtn = e.target.closest('[data-mview]');
    if (vBtn && vBtn.dataset.mview) { cambiarVista(vBtn.dataset.mview); return; }

    const uBtn = e.target.closest('[data-du-id]');
    if (uBtn) {
        const c = todasCitas.find(x => x.id === uBtn.dataset.duId);
        if (c) abrirDetalleUnidad(c);
        return;
    }

    const origBtn = e.target.closest('[data-ord-origen]');
    if (origBtn) {
        origenOrdenes = origBtn.dataset.ordOrigen;
        document.querySelectorAll('[data-ord-origen]').forEach(b => b.classList.toggle('activa', b === origBtn));
        document.getElementById('panelOrdDMS').classList.toggle('oculto', origenOrdenes !== 'DMS');
        document.getElementById('panelOrdExcel').classList.toggle('oculto', origenOrdenes !== 'EXCEL');
        renderizarOrdenesMain();
        renderizarExcelOrdenes();
    }
});

document.querySelectorAll('#mainMarcaSwitch button').forEach(btn => {
    btn.addEventListener('click', () => {
        marcaFiltro = btn.dataset.marca || 'GLOBAL';
        document.querySelectorAll('#mainMarcaSwitch button').forEach(b => {
            b.className = '';
            if (b.dataset.marca === marcaFiltro) {
                b.className = marcaFiltro === 'GAC' ? 'activo-gac' : (marcaFiltro === 'GWM' ? 'activo-gwm' : 'activo-global');
            }
        });
        document.getElementById('mainTitulo').textContent = marcaFiltro === 'GLOBAL'
            ? 'Main Gerencial · GAC Motor & GWM'
            : `Main Gerencial · ${marcaFiltro}`;
        programarRender(true);
    });
});

const btnPop = document.getElementById('btnFiltrosMain');
const popEl = document.getElementById('popoverFiltrosMain');
btnPop.addEventListener('click', (e) => { e.stopPropagation(); popEl.classList.toggle('oculto'); });
popEl.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', () => popEl.classList.add('oculto'));
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        popEl.classList.add('oculto');
        cerrarModales();
    }
});
document.getElementById('btnCerrarDU')?.addEventListener('click', cerrarModales);
document.getElementById('modalDetalleUnidad')?.addEventListener('click', (e) => {
    if (e.target.id === 'modalDetalleUnidad') cerrarModales();
});

function poblarSemanasMes() {
    const mes = elMes.value;
    const anio = Number(elAnio.value);
    const mesIdx = Number(mes) - 1;
    const totalDias = new Date(anio, mesIdx + 1, 0).getDate();
    const sel = document.getElementById('selSemanaMain');
    const prev = sel.value;

    const opts = ['<option value="ALL">Mes completo</option>'];
    let ini = 1, num = 1;
    while (ini <= totalDias) {
        const dSem = new Date(anio, mesIdx, ini).getDay();
        const fin = Math.min(totalDias, ini + (dSem === 0 ? 0 : 7 - dSem));
        opts.push(`<option value="${ini}-${fin}">Sem ${num} (${String(ini).padStart(2, '0')}–${String(fin).padStart(2, '0')}/${mes})</option>`);
        ini = fin + 1;
        num++;
    }
    sel.innerHTML = opts.join('');
    sel.value = [...sel.options].some(o => o.value === prev) ? prev : 'ALL';
    actualizarEtiquetaFiltro();
}

function actualizarEtiquetaFiltro() {
    const selSem = document.getElementById('selSemanaMain');
    const selTipo = document.getElementById('selTipoMain');
    const txtSem = selSem.value === 'ALL' ? 'Mes completo' : selSem.options[selSem.selectedIndex].text.split('(')[0].trim();
    const mapT = { todos: 'Todos', mantenimiento: 'Mant.', diag_rep: 'Diag./Rep.' };
    document.getElementById('lblFiltrosMain').textContent = `⚙ ${txtSem} · ${mapT[selTipo.value] || 'Todos'}`;
}

[elMes, elAnio].forEach(el => el.addEventListener('change', () => {
    poblarSemanasMes();
    suscribirReporteOrdenesMes();
    programarRender(true);
}));
['selSemanaMain', 'selTipoMain', 'inpMinCitas', 'inpMaxCitas'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => { actualizarEtiquetaFiltro(); programarRender(true); });
});

document.getElementById('mainOrdFiltros').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mord]');
    if (!b) return;
    filtroOrdMain = b.dataset.mord;
    document.querySelectorAll('#mainOrdFiltros [data-mord]').forEach(x => x.classList.toggle('activa', x === b));
    renderizarOrdenesMain();
});
document.getElementById('mainOrdBuscar').addEventListener('input', () => {
    renderizarOrdenesMain();
    renderizarExcelOrdenes();
});

// ================= CARGAR REPORTE DE ÓRDENES EXCEL =================
document.getElementById('inpExcelOrdenes').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
        const parsed = await parsearExcelOrdenes(file);
        const secHtml = Object.entries(parsed.resumenSecciones)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `<span style="display:inline-block; background:#ece8dc; padding:3px 8px; border-radius:999px; font-size:11px; font-weight:700; margin:2px;">${SECCIONES_ORDEN[k] || k}: ${n}</span>`)
            .join('');

        const conf = await window.Swal.fire({
            title: 'Confirmar Carga de Reporte',
            html: `<div style="text-align:left; font-size:13px; line-height:1.5;">
                <div><strong>Archivo:</strong> ${escapeHTML(parsed.archivo)}</div>
                <div><strong>Mes destino:</strong> ${elMes.value}/${elAnio.value}</div>
                <div><strong>Órdenes detectadas:</strong> ${parsed.totalOrdenes} (Facturadas: ${parsed.totalFacturadas} · Abiertas: ${parsed.totalAbiertas})</div>
                <div><strong>Marcas:</strong> GAC ${parsed.cntGAC} · GWM ${parsed.cntGWM}</div>
                <div><strong>Importe detectado:</strong> ${mxnFormat.format(parsed.totalImporte)}</div>
                <div style="margin-top:8px;">${secHtml}</div>
            </div>`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: 'Guardar en Main',
            cancelButtonText: 'Cancelar'
        });

        if (!conf.isConfirmed) return;

        await guardarReporteOrdenesFirebase(claveMesActual(), parsed);
        mostrarToast(`✓ ${parsed.totalOrdenes} órdenes cargadas en Main`, 'ok');
        cambiarVista('ordenes');
        origenOrdenes = 'EXCEL';
        document.querySelectorAll('[data-ord-origen]').forEach(b => b.classList.toggle('activa', b.dataset.ordOrigen === 'EXCEL'));
        document.getElementById('panelOrdDMS').classList.add('oculto');
        document.getElementById('panelOrdExcel').classList.remove('oculto');
        renderizarExcelOrdenes();
    } catch (err) {
        console.error(err);
        window.Swal.fire('No se pudo leer el archivo', err.message || 'Verifica que sea un Excel o CSV válido.', 'error');
    }
});

// ================= MOTOR DE GRÁFICAS SIN PARPADEO =================
let reintentosChart = 0;
function dibujarChart(clave, canvasId, config) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    if (typeof window.Chart === 'undefined') {
        if (reintentosChart < 12) {
            reintentosChart++;
            setTimeout(() => programarRender(true), 250);
        }
        return;
    }
    const yaAnim = chartsAnimadas.has(clave);
    config.options = config.options || {};
    config.options.animation = yaAnim ? false : { duration: 360, easing: 'easeOutQuart' };
    if (charts[clave]) charts[clave].destroy();
    charts[clave] = new window.Chart(canvas.getContext('2d'), config);
    chartsAnimadas.add(clave);
}

function filtrarMarca(arr) {
    return marcaFiltro === 'GLOBAL' ? arr : arr.filter(x => x.marca === marcaFiltro);
}

function periodoMesPref() {
    return `${elAnio.value}-${elMes.value}`;
}

function obtenerRangoSemana() {
    const val = document.getElementById('selSemanaMain').value;
    if (!val || val === 'ALL') return null;
    const [ini, fin] = val.split('-').map(Number);
    return { ini, fin };
}

function ejecutarRender() {
    const mesPref = periodoMesPref();
    const hoyStr = hoyISO();
    const mesNum = Number(elMes.value) - 1;
    const anioNum = Number(elAnio.value);
    const tipoFiltro = document.getElementById('selTipoMain').value || 'todos';
    const rangoSem = obtenerRangoSemana();
    const LCI = Math.max(0, Number(document.getElementById('inpMinCitas').value) || 0);
    const LCS = Math.max(LCI + 1, Number(document.getElementById('inpMaxCitas').value) || 10);
    const metaNS = Number(configPersonal.metaNoShowPct) || 5;

    const citasMarca = filtrarMarca(todasCitas);
    const citasMesHastaHoy = citasMarca.filter(c => String(c.fecha || '').startsWith(mesPref) && c.fecha <= hoyStr && c.status !== 'Cancelada');
    const citasProgMes = citasMesHastaHoy.filter(c => c.origen !== 'SIN_CITA');
    const noShowMes = citasProgMes.filter(c => c.status === 'No Show' || c.tuvoNoShow);
    const recibidasMes = citasProgMes.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status) || c.status === 'Entregado');
    const entregadasMes = citasMesHastaHoy.filter(c => c.status === 'Entregado');
    const abiertasTaller = citasMarca.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status));
    const kpiTallerMes = filtrarMarca(todosKpiTaller).filter(k => String(k.fecha || '').startsWith(mesPref));
    const vpMes = filtrarMarca(todasVP).filter(v => String(v.fecha || '').startsWith(mesPref));

    const proxDia = proximoDiaLaboralISO();
    const citasProxAg = citasMarca.filter(c => c.fecha === proxDia && c.status === 'Agendada' && c.origen !== 'SIN_CITA');
    const proxConf = citasProxAg.filter(c => c.confirmacionStatus === 'Confirmada').length;
    const proxPend = citasProxAg.length - proxConf;

    const excelOrdenes = filtrarMarca(reporteOrdenesMes?.ordenes || []);
    document.getElementById('cntOrdExcel').textContent = excelOrdenes.length;

    const pctRec = citasProgMes.length > 0 ? Math.round((recibidasMes.length / citasProgMes.length) * 100) : 0;
    const pctNS = citasProgMes.length > 0 ? (noShowMes.length / citasProgMes.length) * 100 : 0;
    const reagMes = noShowMes.filter(c => c.reagendado).length;

    let cntMant = 0, cntRep = 0, cntDiag = 0;
    citasMesHastaHoy.filter(c => c.status !== 'Agendada' && c.status !== 'No Show').forEach(c => {
        const e = c.etiquetas || [];
        if (e.includes('🟢')) cntMant++;
        if (e.includes('🟡')) cntRep++;
        if (e.includes('🔴')) cntDiag++;
    });

    const segProm = kpiTallerMes.length > 0 ? kpiTallerMes.reduce((s, k) => s + (Number(k.tiempoTotalSegundos) || 0), 0) / kpiTallerMes.length : 0;
    const montoVP = vpMes.reduce((s, v) => s + (Number(v.monto) || 0), 0);
    const impExcel = excelOrdenes.reduce((s, o) => s + (Number(o.importe) || 0), 0);

    document.getElementById('m-kpi-citas').textContent = citasProgMes.length;
    const elCitasSub = document.getElementById('m-kpi-citas-sub');
    const confirmTag = citasProxAg.length > 0
        ? ` · Conf. próx: ${proxConf}/${citasProxAg.length}${esHoraConfirmacion3PM() && proxPend > 0 ? ' ⚠️' : ''}`
        : '';
    elCitasSub.textContent = `Recibidas: ${recibidasMes.length} (${pctRec}%)${confirmTag}`;
    elCitasSub.style.color = (esHoraConfirmacion3PM() && proxPend > 0) ? 'var(--color-error)' : '';
    document.getElementById('m-kpi-ordenes').textContent = `${entregadasMes.length} / ${abiertasTaller.length}`;
    document.getElementById('m-kpi-ordenes-sub').textContent = excelOrdenes.length > 0
        ? `Excel: ${excelOrdenes.length} órd. (${mxnFormat.format(impExcel)})`
        : `Mant: ${cntMant} · Rep: ${cntRep} · Diag: ${cntDiag}`;
    const elNS = document.getElementById('m-kpi-noshow');
    elNS.textContent = `${pctNS.toFixed(1)}%`;
    elNS.style.color = pctNS > metaNS ? 'var(--color-error)' : 'var(--color-ok)';
    document.getElementById('m-kpi-noshow-sub').textContent = `${noShowMes.length} faltas · ${reagMes} reag.`;
    document.getElementById('m-kpi-tiempo').textContent = fmtMinutosCorto(segProm);
    document.getElementById('m-kpi-vp-sub').textContent = `Ventas perdidas: ${mxnFormat.format(montoVP)}`;

    // Sleeping Over tablas (SOLO abiertas en taller >= 1 día)
    const abiertasSleep = abiertasTaller
        .filter(c => c.fecha && c.fecha < hoyStr)
        .map(c => ({ ...c, diasEst: diffDiasCalendario(c.fecha, hoyStr), grupo: clasificarGrupoServicio(c) }))
        .sort((a, b) => b.diasEst - a.diasEst);

    const sleepMant = abiertasSleep.filter(c => c.grupo === 'mantenimiento');
    const sleepDR = abiertasSleep.filter(c => c.grupo === 'diag_rep');
    const promAb = abiertasSleep.length > 0 ? abiertasSleep.reduce((s, u) => s + u.diasEst, 0) / abiertasSleep.length : 0;

    const pillRes = document.getElementById('m-sleep-resumen-pill');
    pillRes.textContent = abiertasSleep.length > 0 ? `${abiertasSleep.length} en taller · Prom: ${promAb.toFixed(1)} d` : '✓ 0 rezagadas';
    pillRes.style.color = abiertasSleep.length > 0 ? 'var(--color-error)' : 'var(--color-ok)';
    document.getElementById('m-sleep-grid').classList.toggle('oculto', abiertasSleep.length === 0);

    const pintarSleepTabla = (tbodyId, pillId, arr, vacio) => {
        const prom = arr.length > 0 ? arr.reduce((s, u) => s + u.diasEst, 0) / arr.length : 0;
        const pEl = document.getElementById(pillId);
        if (pEl) {
            pEl.textContent = arr.length > 0 ? `${arr.length} uds · ${prom.toFixed(1)} d` : '0 uds';
            pEl.style.color = arr.length > 0 ? 'var(--color-error)' : 'var(--color-ok)';
        }
        const tb = document.getElementById(tbodyId);
        if (!tb) return;
        tb.innerHTML = arr.length === 0
            ? `<tr><td colspan="4" style="padding:12px; color:var(--texto-secundario);">${vacio}</td></tr>`
            : arr.map(u => {
                const cls = u.diasEst >= 3 ? 'd-err' : (u.diasEst === 2 ? 'd-warn' : 'd-ok');
                return `<tr>
                    <td data-label="Vehículo" style="text-align:left;">
                        <button type="button" class="link-btn" data-du-id="${u.id}">
                            ${badgeMarcaHTML(u.marca)} <strong>${escapeHTML(u.modelo)}</strong>
                            <div style="font-size:0.68rem; color:var(--texto-secundario);">${escapeHTML(u.placas || 'S/P')} · ${escapeHTML(u.numeroOrden || 'Sin OS')}</div>
                        </button>
                    </td>
                    <td data-label="Cliente" style="text-align:left;">
                        <button type="button" class="link-btn" data-du-id="${u.id}">
                            <strong>${escapeHTML(u.nombreCliente)}</strong>
                            <div style="font-size:0.68rem; color:var(--texto-secundario);">${escapeHTML(u.tecnicoNombre || u.asesorNombre || 'Taller')}</div>
                        </button>
                    </td>
                    <td data-label="Ingreso">${fmtFechaCorta(u.fecha)}</td>
                    <td data-label="Días"><span class="sleep-dias-pill ${cls}">${u.diasEst} ${u.diasEst === 1 ? 'día' : 'días'}</span></td>
                </tr>`;
            }).join('');
    };
    pintarSleepTabla('m-tbody-sleep-mant', 'm-pill-sleep-mant', sleepMant, 'Sin mantenimientos rezagados.');
    pintarSleepTabla('m-tbody-sleep-dr', 'm-pill-sleep-dr', sleepDR, 'Sin reparaciones/diagnósticos rezagados.');

    // Series diarias
    const totalDiasMes = new Date(anioNum, mesNum + 1, 0).getDate();
    const esMesActual = hoy.getFullYear() === anioNum && hoy.getMonth() === mesNum;
    const ultDia = esMesActual ? hoy.getDate() : totalDiasMes;
    const nombresDia = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

    const citasFiltradasTipo = tipoFiltro === 'todos' ? citasProgMes : citasProgMes.filter(c => clasificarGrupoServicio(c) === tipoFiltro);
    const diasMes = [];
    for (let d = 1; d <= ultDia; d++) {
        const dt = new Date(anioNum, mesNum, d);
        const sem = dt.getDay();
        if (sem === 0) continue;
        const iso = `${anioNum}-${String(mesNum + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const delDia = citasFiltradasTipo.filter(c => c.fecha === iso);
        const nsDia = delDia.filter(c => c.status === 'No Show' || c.tuvoNoShow).length;
        diasMes.push({ d, sem, iso, lbl: `${nombresDia[sem]} ${d}`, citas: delDia.length, ns: nsDia });
    }

    const diasVis = rangoSem ? diasMes.filter(x => x.d >= rangoSem.ini && x.d <= rangoSem.fin) : diasMes;
    const labelsD = diasVis.map(x => x.lbl);
    const conteosD = diasVis.map(x => x.citas);
    const pctNSD = diasVis.map(x => x.citas > 0 ? Number(((x.ns / x.citas) * 100).toFixed(1)) : 0);

    const porSem = { 1: { l: 'Lun', c: 0, n: 0 }, 2: { l: 'Mar', c: 0, n: 0 }, 3: { l: 'Mié', c: 0, n: 0 }, 4: { l: 'Jue', c: 0, n: 0 }, 5: { l: 'Vie', c: 0, n: 0 }, 6: { l: 'Sáb', c: 0, n: 0 } };
    diasMes.forEach(x => { if (porSem[x.sem]) { porSem[x.sem].c += x.citas; porSem[x.sem].n += x.ns; } });
    document.getElementById('stripNoShowDias').innerHTML = [1, 2, 3, 4, 5, 6].map(k => {
        const s = porSem[k];
        if (!s.c) return `<div class="ns-dia-chip"><span>${s.l}</span><strong>—</strong></div>`;
        const p = (s.n / s.c) * 100;
        return `<div class="ns-dia-chip ${p > metaNS ? 'ns-alerta' : 'ns-ok'}" title="${s.n} de ${s.c} citas"><span>${s.l}</span><strong>${p.toFixed(1)}%</strong></div>`;
    }).join('');

    const totCVis = diasVis.reduce((s, x) => s + x.citas, 0);
    const totNSVis = diasVis.reduce((s, x) => s + x.ns, 0);
    document.getElementById('pillNoShowProm').textContent = `Prom: ${(totCVis > 0 ? (totNSVis / totCVis) * 100 : 0).toFixed(1)}%`;
    document.getElementById('pillCitasRango').textContent = `Ideal: ${LCI}–${LCS}`;

    const sufTipo = tipoFiltro === 'mantenimiento' ? ' · Mantenimientos' : (tipoFiltro === 'diag_rep' ? ' · Rep. y Diag.' : '');
    document.getElementById('titChartCitas').textContent = `Control de Citas Diarias${sufTipo}`;
    document.getElementById('titChartNoShow').textContent = `No Show Diario (%)${sufTipo}`;
    document.getElementById('titChartSleep').textContent = `Autos sin Entregar (Sleeping Over)${sufTipo}`;
    document.getElementById('titChartMotivos').textContent = `Motivos de No Show${sufTipo}`;

    if (vistaActual === 'kpi') {
        dibujarChart('citas', 'chartMainCitas', {
            type: 'line',
            data: {
                labels: labelsD.length ? labelsD : ['Sin datos'],
                datasets: [{
                    label: 'Citas',
                    data: conteosD.length ? conteosD : [0],
                    borderColor: PALETA.azul,
                    backgroundColor: PALETA.azul,
                    borderWidth: 2,
                    tension: 0,
                    pointRadius: conteosD.map(v => (v < LCI || v > LCS) ? 5 : 3.5),
                    pointBackgroundColor: conteosD.map(v => (v < LCI || v > LCS) ? PALETA.rojo : PALETA.azul)
                }]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { x: { grid: { display: false } }, y: { beginAtZero: true, suggestedMax: Math.max(...conteosD, LCS) + 2, grid: { color: PALETA.bordeGrid }, ticks: { stepSize: 2 } } }
            }
        });

        dibujarChart('noshow', 'chartMainNoShow', {
            type: 'line',
            data: {
                labels: labelsD.length ? labelsD : ['Sin datos'],
                datasets: [{
                    label: '% No Show',
                    data: pctNSD.length ? pctNSD : [0],
                    borderColor: PALETA.rojo,
                    backgroundColor: 'rgba(184,50,39,0.09)',
                    fill: true,
                    borderWidth: 2,
                    pointBackgroundColor: pctNSD.map(p => p > metaNS ? PALETA.rojo : PALETA.verde)
                }]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { x: { grid: { display: false } }, y: { beginAtZero: true, suggestedMax: Math.max(...pctNSD, 10) + 5, grid: { color: PALETA.bordeGrid }, ticks: { callback: v => `${v}%` } } }
            }
        });

        const totMix = cntMant + cntRep + cntDiag;
        document.getElementById('pillMixTotal').textContent = `${totMix} servicios`;
        dibujarChart('mix', 'chartMainMix', {
            type: 'doughnut',
            data: {
                labels: ['Mantenimiento', 'Reparación', 'Diagnóstico'],
                datasets: [{ data: totMix > 0 ? [cntMant, cntRep, cntDiag] : [1], backgroundColor: totMix > 0 ? [PALETA.negro, PALETA.alerta, PALETA.rojo] : [PALETA.bordeGrid] }]
            },
            options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'right' } } }
        });

        const porTec = new Map();
        kpiTallerMes.forEach(k => {
            const nom = k.tecnicoNombre || 'Sin nombre';
            if (!porTec.has(nom)) porTec.set(nom, { count: 0, seg: 0 });
            const st = porTec.get(nom);
            st.count++;
            st.seg += Number(k.tiempoTotalSegundos) || 0;
        });
        const tecLabels = [...porTec.keys()];
        document.getElementById('pillTecProm').textContent = `${kpiTallerMes.length} órdenes term.`;

        dibujarChart('tecnicos', 'chartMainTecnicos', {
            type: 'bar',
            data: {
                labels: tecLabels.length ? tecLabels : ['Sin datos'],
                datasets: [{ label: 'Órdenes', data: tecLabels.length ? tecLabels.map(l => porTec.get(l).count) : [0], backgroundColor: PALETA.negro, borderRadius: 6, maxBarThickness: 38 }]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { afterLabel: (ctx) => { const info = porTec.get(ctx.label); return info ? ` Promedio: ${fmtMinutosCorto(info.seg / info.count)}` : ''; } } }
                },
                scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { stepSize: 1 } } }
            }
        });
    }

    if (vistaActual === 'citas') {
        const sleepHistorico = citasMesHastaHoy
            .filter(c => c.status !== 'No Show' && c.status !== 'Agendada')
            .map(c => {
                const fin = c.status === 'Entregado' && c.fechaEntrega ? c.fechaEntrega : hoyStr;
                return { ...c, fechaFin: fin, dEst: diffDiasCalendario(c.fecha, fin), grupo: clasificarGrupoServicio(c) };
            })
            .filter(c => c.dEst >= 1);

        const sleepVis = tipoFiltro === 'todos' ? sleepHistorico : sleepHistorico.filter(u => u.grupo === tipoFiltro);
        const abFilt = sleepVis.filter(u => u.status !== 'Entregado').length;
        const promSF = sleepVis.length ? sleepVis.reduce((s, u) => s + u.dEst, 0) / sleepVis.length : 0;
        document.getElementById('pillSleepGraf').textContent = `Abiertos: ${abFilt} · Prom: ${promSF.toFixed(1)} d`;

        const sMant = [], sDR = [], carrosDia = [];
        diasVis.forEach(x => {
            let m = 0, dr = 0;
            const list = [];
            sleepVis.forEach(u => {
                if (u.fecha <= x.iso && x.iso < u.fechaFin) {
                    const diaN = diffDiasCalendario(u.fecha, x.iso) + 1;
                    if (u.grupo === 'mantenimiento') m++; else dr++;
                    list.push(`${u.marca} ${u.modelo} (${u.placas || 'S/P'}) · Día ${diaN}`);
                }
            });
            sMant.push(m); sDR.push(dr); carrosDia.push(list);
        });

        const dsSleep = [];
        if (tipoFiltro === 'todos' || tipoFiltro === 'mantenimiento') dsSleep.push({ label: 'Mantenimientos', data: sMant, backgroundColor: PALETA.azul, borderRadius: 4, maxBarThickness: 26 });
        if (tipoFiltro === 'todos' || tipoFiltro === 'diag_rep') dsSleep.push({ label: 'Rep. y Diagnóstico', data: sDR, backgroundColor: PALETA.alerta, borderRadius: 4, maxBarThickness: 26 });

        dibujarChart('sleeping', 'chartMainSleeping', {
            type: 'bar',
            data: { labels: labelsD.length ? labelsD : ['Sin datos'], datasets: dsSleep },
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: { tooltip: { callbacks: { afterBody: (items) => { const arr = carrosDia[items[0]?.dataIndex] || []; return arr.length ? ['\nUnidades esa noche:', ...arr.slice(0, 6).map(t => `• ${t}`)] : ''; } } } },
                scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { stepSize: 1 } } }
            }
        });

        const nsFilt = citasFiltradasTipo
            .filter(c => c.status === 'No Show' || c.tuvoNoShow)
            .filter(c => !rangoSem || (Number(c.fecha.slice(8, 10)) >= rangoSem.ini && Number(c.fecha.slice(8, 10)) <= rangoSem.fin));

        const mapMot = {};
        nsFilt.forEach(c => {
            const m = c.motivoNoShow || 'No especificado';
            if (!mapMot[m]) mapMot[m] = { reag: 0, perd: 0, tot: 0 };
            mapMot[m].tot++;
            if (c.reagendado) mapMot[m].reag++; else mapMot[m].perd++;
        });
        const motArr = Object.entries(mapMot).map(([m, v]) => ({ m, ...v })).sort((a, b) => b.tot - a.tot).slice(0, 8);
        const totR = nsFilt.filter(c => c.reagendado).length;
        document.getElementById('pillMotivosReag').textContent = `Reagendados: ${totR} de ${nsFilt.length} (${nsFilt.length ? Math.round((totR / nsFilt.length) * 100) : 0}%)`;

        dibujarChart('motivos', 'chartMainMotivos', {
            type: 'bar',
            data: {
                labels: motArr.length ? motArr.map(x => x.m) : ['Sin No Show'],
                datasets: [
                    { label: 'Reagendó', data: motArr.length ? motArr.map(x => x.reag) : [0], backgroundColor: PALETA.verde, borderRadius: 4, maxBarThickness: 20 },
                    { label: 'Perdida', data: motArr.length ? motArr.map(x => x.perd) : [0], backgroundColor: PALETA.rojo, borderRadius: 4, maxBarThickness: 20 }
                ]
            },
            options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true, beginAtZero: true, ticks: { stepSize: 1 } }, y: { stacked: true, grid: { display: false } } } }
        });
    }

    if (vistaActual === 'ordenes') { renderizarOrdenesMain(); renderizarExcelOrdenes(); }
    if (vistaActual === 'taller') renderizarTallerMain(kpiTallerMes, abiertasTaller);
    if (vistaActual === 'config') renderizarConfigYVP(vpMes);

    if (!primerRenderListo) {
        primerRenderListo = true;
        document.getElementById('mainChartsGrid')?.classList.remove('charts-loading');
    }
}

function renderizarOrdenesMain() {
    const mesPref = periodoMesPref();
    const hoyStr = hoyISO();
    const q = (document.getElementById('mainOrdBuscar').value || '').trim().toLowerCase();
    let lista = filtrarMarca(todasCitas).filter(c => String(c.fecha || '').startsWith(mesPref) || ESTATUS_ABIERTOS_TALLER.includes(c.status));

    if (filtroOrdMain === 'ABIERTAS') lista = lista.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status));
    else if (filtroOrdMain === 'SLEEPING') lista = lista.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status) && c.fecha < hoyStr);
    else if (filtroOrdMain === 'ESPERA') lista = lista.filter(c => ['Esperando Refacción', 'Pieza Llegó', 'Esperando Autorización'].includes(c.status));
    else if (filtroOrdMain === 'ENTREGADAS') lista = lista.filter(c => c.status === 'Entregado');

    if (q) lista = lista.filter(c => `${c.numeroOrden || ''} ${c.nombreCliente || ''} ${c.placas || ''} ${c.modelo || ''} ${c.tecnicoNombre || ''}`.toLowerCase().includes(q));
    lista.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));

    const tb = document.getElementById('tbodyMainOrdenes');
    tb.innerHTML = lista.length === 0
        ? '<tr><td colspan="8" style="padding:18px; color:var(--texto-secundario);">Sin órdenes en este filtro.</td></tr>'
        : lista.map(c => {
            const dias = Math.max(0, diffDiasCalendario(c.fecha, c.status === 'Entregado' ? (c.fechaEntrega || c.fecha) : hoyStr));
            return `<tr>
                <td data-label="Orden"><button type="button" class="link-btn" data-du-id="${c.id}"><strong>${escapeHTML(c.numeroOrden || 'Sin OS')}</strong></button></td>
                <td data-label="Fecha">${fmtFechaCorta(c.fecha)} · <strong>${dias}d</strong></td>
                <td data-label="Vehículo" style="text-align:left;">${badgeMarcaHTML(c.marca)} <strong>${escapeHTML(c.modelo)}</strong> (${escapeHTML(c.placas || 'S/P')})</td>
                <td data-label="Cliente" style="text-align:left;"><strong>${escapeHTML(c.nombreCliente)}</strong><div style="font-size:0.68rem; color:var(--texto-secundario);">${escapeHTML(c.asesorNombre || '—')}</div></td>
                <td data-label="Técnico">${escapeHTML(c.tecnicoNombre || '—')}</td>
                <td data-label="Tiempo">${fmtMinutosCorto(c.tiempoAcumulado || 0)}</td>
                <td data-label="Estatus">${badgeEstatusHTML(c.status)}</td>
                <td data-label="Calif.">${escapeHTML(c.calificacionCliente || '—')}</td>
            </tr>`;
        }).join('');
}

function renderizarExcelOrdenes() {
    const metaEl = document.getElementById('repExcelMeta');
    const subEl = document.getElementById('repExcelSub');
    const secEl = document.getElementById('repExcelSecciones');
    const tb = document.getElementById('tbodyMainExcel');
    if (!tb) return;

    if (!reporteOrdenesMes || !Array.isArray(reporteOrdenesMes.ordenes)) {
        metaEl.textContent = `Sin reporte de órdenes cargado para ${elMes.value}/${elAnio.value}.`;
        subEl.textContent = 'Usa el botón "⬆ Subir Excel Órdenes" para cargar tu archivo (.xls, .xlsx o .csv).';
        secEl.innerHTML = '';
        tb.innerHTML = '<tr><td colspan="7" style="padding:18px; color:var(--texto-secundario);">Sin datos cargados.</td></tr>';
        return;
    }

    const q = (document.getElementById('mainOrdBuscar').value || '').trim().toLowerCase();
    const lista = filtrarMarca(reporteOrdenesMes.ordenes).filter(o =>
        !q || `${o.orden} ${o.cliente} ${o.placas} ${o.vin} ${o.auto} ${o.asesor} ${o.factura}`.toLowerCase().includes(q)
    );

    const totImp = lista.reduce((s, o) => s + (Number(o.importe) || 0), 0);
    const fechaTxt = reporteOrdenesMes.fechaCargaISO ? new Date(reporteOrdenesMes.fechaCargaISO).toLocaleString('es-MX') : '';
    metaEl.textContent = `📄 ${reporteOrdenesMes.archivo} · ${lista.length} órdenes · ${mxnFormat.format(totImp)}`;
    subEl.textContent = `Cargado el ${fechaTxt} · Facturadas: ${lista.filter(o => o.esFacturada).length} · Abiertas: ${lista.filter(o => !o.esFacturada).length}`;

    const secMap = {};
    lista.forEach(o => { secMap[o.seccion] = (secMap[o.seccion] || 0) + 1; });
    secEl.innerHTML = Object.entries(secMap).map(([k, n]) =>
        `<span class="status-pill">${escapeHTML(SECCIONES_ORDEN[k] || k)}: <strong>${n}</strong></span>`
    ).join('');

    // Índice rápido de cruce con DMS (por orden, VIN o placa)
    const setOrdenesDMS = new Set(todasCitas.map(c => String(c.numeroOrden || '').toUpperCase().trim()).filter(Boolean));
    const setVinsDMS = new Set(todasCitas.map(c => String(c.vin || '').toUpperCase().trim()).filter(v => v.length >= 6).map(v => v.slice(-8)));
    const setPlacasDMS = new Set(todasCitas.map(c => String(c.placas || '').toUpperCase().trim()).filter(Boolean));

    tb.innerHTML = lista.length === 0
        ? '<tr><td colspan="7" style="padding:16px; color:var(--texto-secundario);">Sin coincidencias en el reporte.</td></tr>'
        : lista.map(o => {
            const ordNorm = String(o.orden || '').toUpperCase().trim();
            const vinNorm = String(o.vin || '').toUpperCase().trim();
            const plcNorm = String(o.placas || '').toUpperCase().trim();
            const enDms = (ordNorm && setOrdenesDMS.has(ordNorm))
                || (vinNorm.length >= 6 && setVinsDMS.has(vinNorm.slice(-8)))
                || (plcNorm && setPlacasDMS.has(plcNorm));
            const cruceHtml = enDms
                ? '<span class="dms-badge st-terminado">✓ En DMS</span>'
                : '<span class="dms-badge st-agendada">Solo Excel</span>';
            return `<tr>
                <td data-label="Orden"><strong>${escapeHTML(o.orden)}</strong><div style="font-size:0.67rem; color:var(--texto-secundario);">${escapeHTML(o.seccionNombre)}</div></td>
                <td data-label="Fecha">${fmtFechaCorta(o.fecha)}${o.dias ? ` · ${o.dias}d` : ''}</td>
                <td data-label="Vehículo" style="text-align:left;">${badgeMarcaHTML(o.marca)} <strong>${escapeHTML(o.auto)}</strong><div style="font-size:0.68rem; color:var(--texto-secundario);">${escapeHTML(o.placas || 'S/P')}${o.vin ? ` · …${escapeHTML(o.vin.slice(-6))}` : ''}</div></td>
                <td data-label="Cliente" style="text-align:left;"><strong>${escapeHTML(o.cliente)}</strong><div style="font-size:0.68rem; color:var(--texto-secundario);">${escapeHTML(o.asesor || '—')}</div></td>
                <td data-label="Factura">${o.factura ? `<strong>${escapeHTML(o.factura)}</strong>` : '<span class="dms-badge st-trabajo">Abierta</span>'}</td>
                <td data-label="Importe"><strong>${mxnFormat.format(Number(o.importe) || 0)}</strong></td>
                <td data-label="Cruce DMS">${cruceHtml}</td>
            </tr>`;
        }).join('');
}

function renderizarTallerMain(kpiMes, abiertas) {
    const segTot = kpiMes.reduce((s, k) => s + (Number(k.tiempoTotalSegundos) || 0), 0);
    const mantArr = kpiMes.filter(k => k.grupo === 'mantenimiento');
    const drArr = kpiMes.filter(k => k.grupo === 'diag_rep');
    const pMant = mantArr.length ? mantArr.reduce((s, k) => s + (Number(k.tiempoTotalSegundos) || 0), 0) / mantArr.length : 0;
    const pDR = drArr.length ? drArr.reduce((s, k) => s + (Number(k.tiempoTotalSegundos) || 0), 0) / drArr.length : 0;

    const mapPausas = {};
    kpiMes.forEach(k => (k.pausas || []).forEach(p => { mapPausas[p.motivo] = (mapPausas[p.motivo] || 0) + 1; }));
    const topPausa = Object.entries(mapPausas).sort((a, b) => b[1] - a[1])[0];

    document.getElementById('mt-term').textContent = kpiMes.length;
    document.getElementById('mt-bahia-sub').textContent = `En bahía: ${abiertas.filter(c => c.status === 'En Trabajo').length}`;
    document.getElementById('mt-horas').textContent = `${(segTot / 3600).toFixed(1)} h`;
    document.getElementById('mt-prom-mant').textContent = fmtMinutosCorto(pMant);
    document.getElementById('mt-prom-dr').textContent = fmtMinutosCorto(pDR);
    document.getElementById('mt-pausa-top').textContent = `Pausa top: ${topPausa ? `${topPausa[0]} (${topPausa[1]})` : 'Ninguna'}`;

    const porTec = new Map();
    kpiMes.forEach(k => {
        const nom = k.tecnicoNombre || 'Sin nombre';
        if (!porTec.has(nom)) porTec.set(nom, { ord: 0, m: 0, dr: 0, seg: 0, pausas: 0 });
        const st = porTec.get(nom);
        st.ord++;
        if (k.grupo === 'mantenimiento') st.m++; else st.dr++;
        st.seg += Number(k.tiempoTotalSegundos) || 0;
        st.pausas += Array.isArray(k.pausas) ? k.pausas.length : 0;
    });

    document.getElementById('tbodyMainTecResumen').innerHTML = porTec.size === 0
        ? '<tr><td colspan="7" style="padding:16px; color:var(--texto-secundario);">Sin órdenes terminadas en este mes.</td></tr>'
        : [...porTec.entries()].map(([nom, st]) => `<tr>
            <td data-label="Técnico" style="text-align:left; font-weight:700;">${escapeHTML(nom)}</td>
            <td data-label="Órdenes"><strong>${st.ord}</strong></td>
            <td data-label="Mant.">${st.m}</td>
            <td data-label="Rep/Diag">${st.dr}</td>
            <td data-label="Total"><strong>${fmtMinutosCorto(st.seg)}</strong></td>
            <td data-label="Promedio">${fmtMinutosCorto(st.seg / st.ord)}</td>
            <td data-label="Pausas">${st.pausas}</td>
        </tr>`).join('');

    const ordDet = [...kpiMes].sort((a, b) => (b.horaFinISO || '').localeCompare(a.horaFinISO || ''));
    document.getElementById('tbodyMainTecDetalle').innerHTML = ordDet.length === 0
        ? '<tr><td colspan="8" style="padding:16px; color:var(--texto-secundario);">Sin registros de inicio y fin.</td></tr>'
        : ordDet.map(k => {
            const hI = k.horaInicioISO ? new Date(k.horaInicioISO).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—';
            const hF = k.horaFinISO ? new Date(k.horaFinISO).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—';
            const motP = (k.pausas || []).map(p => p.motivo).join(', ') || 'Sin pausas';
            return `<tr>
                <td data-label="Fecha">${fmtFechaCorta(k.fecha)}</td>
                <td data-label="Orden"><strong>${escapeHTML(k.numeroOrden || '—')}</strong></td>
                <td data-label="Vehículo" style="text-align:left;">${badgeMarcaHTML(k.marca)} ${escapeHTML(k.modelo)}</td>
                <td data-label="Servicio" style="text-align:left; font-size:0.74rem;">${escapeHTML(k.detalle || '')}</td>
                <td data-label="Técnico"><strong>${escapeHTML(k.tecnicoNombre || '')}</strong></td>
                <td data-label="Horario">${hI} → ${hF}</td>
                <td data-label="Efectivo"><strong>${fmtMinutosCorto(k.tiempoTotalSegundos || 0)}</strong></td>
                <td data-label="Pausas" style="font-size:0.72rem; color:var(--texto-secundario);">${escapeHTML(motP)}</td>
            </tr>`;
        }).join('');
}

function renderizarConfigYVP(vpMes) {
    const tot = vpMes.reduce((s, v) => s + (Number(v.monto) || 0), 0);
    document.getElementById('mainVpResumenPill').textContent = `${vpMes.length} registros · ${mxnFormat.format(tot)}`;

    document.getElementById('tbodyMainVP').innerHTML = vpMes.length === 0
        ? '<tr><td colspan="6" style="padding:16px; color:var(--texto-secundario);">Sin ventas perdidas este mes.</td></tr>'
        : vpMes.map(v => `<tr>
            <td data-label="Fecha">${fmtFechaCorta(v.fecha)}</td>
            <td data-label="Cliente" style="text-align:left;">${badgeMarcaHTML(v.marca)} <strong>${escapeHTML(v.cliente)}</strong> (${escapeHTML(v.modelo)})</td>
            <td data-label="Concepto" style="text-align:left;">${escapeHTML(v.piezas)}</td>
            <td data-label="Motivo" style="text-align:left; color:var(--color-error);">${escapeHTML(v.motivo)}</td>
            <td data-label="Monto"><strong>${mxnFormat.format(Number(v.monto) || 0)}</strong></td>
            <td data-label="Seguimiento">${escapeHTML(v.seguimiento || 'Sin contacto')}</td>
        </tr>`).join('');

    renderizarListaPersonal();
}

function sincronizarPersonalDesdeDOM() {
    const nomAse = [...document.querySelectorAll('.cfg-ase-nom')];
    const claAse = [...document.querySelectorAll('.cfg-ase-cla')];
    if (nomAse.length) {
        configPersonal.asesores = nomAse.map((el, i) => ({
            id: configPersonal.asesores[i]?.id || `ase_${Date.now()}_${i}`,
            nombre: el.value,
            clave: (claAse[i]?.value || '').toUpperCase(),
            activo: true
        }));
    }
    const nomTec = [...document.querySelectorAll('.cfg-tec-nom')];
    const claTec = [...document.querySelectorAll('.cfg-tec-cla')];
    const bahTec = [...document.querySelectorAll('.cfg-tec-bah')];
    if (nomTec.length) {
        configPersonal.tecnicos = nomTec.map((el, i) => ({
            id: configPersonal.tecnicos[i]?.id || `tec_${Date.now()}_${i}`,
            nombre: el.value,
            clave: (claTec[i]?.value || '').toUpperCase(),
            bahia: bahTec[i]?.value || `Bahía ${i + 1}`,
            activo: true
        }));
    }
}

function renderizarListaPersonal() {
    document.getElementById('listaCfgAsesores').innerHTML = (configPersonal.asesores || []).map((a, i) => `
        <div class="cfg-row-ase">
            <input class="dms-input cfg-ase-nom" value="${escapeHTML(a.nombre)}" placeholder="Nombre asesor">
            <input class="dms-input cfg-ase-cla" value="${escapeHTML(a.clave)}" placeholder="Clave" style="text-transform:uppercase;">
            <button type="button" class="btn-pildora btn-sm cfg-del-btn" style="color:var(--color-error);" data-del-ase="${i}" title="Quitar">✕</button>
        </div>`).join('');

    document.getElementById('listaCfgTecnicos').innerHTML = (configPersonal.tecnicos || []).map((t, i) => `
        <div class="cfg-row-tec">
            <input class="dms-input cfg-tec-nom" value="${escapeHTML(t.nombre)}" placeholder="Nombre técnico">
            <input class="dms-input cfg-tec-cla" value="${escapeHTML(t.clave)}" placeholder="PIN" style="text-transform:uppercase;">
            <input class="dms-input cfg-tec-bah" value="${escapeHTML(t.bahia || 'Bahía 1')}" placeholder="Bahía">
            <button type="button" class="btn-pildora btn-sm cfg-del-btn" style="color:var(--color-error);" data-del-tec="${i}" title="Quitar">✕</button>
        </div>`).join('');
}

document.getElementById('btnAddAsesor').addEventListener('click', () => {
    sincronizarPersonalDesdeDOM();
    configPersonal.asesores.push({ id: `ase_${Date.now()}`, nombre: '', clave: '', activo: true });
    renderizarListaPersonal();
});
document.getElementById('btnAddTecnico').addEventListener('click', () => {
    sincronizarPersonalDesdeDOM();
    configPersonal.tecnicos.push({ id: `tec_${Date.now()}`, nombre: '', clave: '', bahia: `Bahía ${configPersonal.tecnicos.length + 1}`, activo: true });
    renderizarListaPersonal();
});
document.addEventListener('click', (e) => {
    const delA = e.target.closest('[data-del-ase]');
    if (delA) {
        sincronizarPersonalDesdeDOM();
        configPersonal.asesores.splice(Number(delA.dataset.delAse), 1);
        renderizarListaPersonal();
        return;
    }
    const delT = e.target.closest('[data-del-tec]');
    if (delT) {
        sincronizarPersonalDesdeDOM();
        configPersonal.tecnicos.splice(Number(delT.dataset.delTec), 1);
        renderizarListaPersonal();
    }
});

const CLAVES_RESERVADAS = new Set(['MAIN', '0520', 'ADMIN', 'CITAS', 'CITASGAC', 'CITASGWM', 'ASESOR', 'REF', 'REFACCIONES', 'TECNICO']);

async function guardarTodoPersonal(btnTrigger) {
    sincronizarPersonalDesdeDOM();

    const asesores = (configPersonal.asesores || []).map((a, i) => ({
        id: a.id || `ase_${i}`,
        nombre: String(a.nombre || '').trim(),
        clave: String(a.clave || '').toUpperCase().trim(),
        activo: true
    })).filter(a => a.nombre && a.clave);

    const tecnicos = (configPersonal.tecnicos || []).map((t, i) => ({
        id: t.id || `tec_${i}`,
        nombre: String(t.nombre || '').trim(),
        clave: String(t.clave || '').toUpperCase().trim(),
        bahia: String(t.bahia || `Bahía ${i + 1}`).trim(),
        activo: true
    })).filter(t => t.nombre && t.clave);

    const usadas = new Set();
    for (const persona of [...asesores, ...tecnicos]) {
        if (CLAVES_RESERVADAS.has(persona.clave)) {
            window.Swal.fire('Clave reservada', `La clave "${persona.clave}" está reservada por el sistema. Usa una clave distinta para ${persona.nombre}.`, 'warning');
            return;
        }
        if (usadas.has(persona.clave)) {
            window.Swal.fire('Clave duplicada', `La clave "${persona.clave}" está repetida. Cada colaborador debe tener una clave única.`, 'warning');
            return;
        }
        usadas.add(persona.clave);
    }

    const txtOrig = btnTrigger ? btnTrigger.textContent : '';
    if (btnTrigger) { btnTrigger.disabled = true; btnTrigger.textContent = 'Guardando...'; }

    try {
        await guardarConfigPersonal({
            asesores,
            tecnicos,
            rangoIdealCitas: {
                min: Number(document.getElementById('inpMinCitas').value) || 4,
                max: Number(document.getElementById('inpMaxCitas').value) || 10
            }
        });
        mostrarToast('✓ Personal y claves guardados', 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo guardar el personal en Firebase.', 'error');
    } finally {
        if (btnTrigger) { btnTrigger.disabled = false; btnTrigger.textContent = txtOrig; }
    }
}

document.getElementById('btnGuardarPersonal')?.addEventListener('click', (e) => guardarTodoPersonal(e.currentTarget));
document.getElementById('btnGuardarPersonalTec')?.addEventListener('click', (e) => guardarTodoPersonal(e.currentTarget));

function abrirDetalleUnidad(c) {
    document.getElementById('duTitulo').textContent = `${c.marca} ${c.modelo} · ${c.placas || 'S/P'}`;
    document.getElementById('duSub').textContent = `Orden ${c.numeroOrden || 'Sin OS'} · VIN ${c.vin || '—'}`;
    document.getElementById('duStepper').innerHTML = renderStepperPostventaHTML(c.status);
    const dias = Math.max(0, diffDiasCalendario(c.fecha, c.status === 'Entregado' ? (c.fechaEntrega || c.fecha) : hoyISO()));
    document.getElementById('duMeta').innerHTML = [
        { l: 'Cliente', v: `${c.nombreCliente || '—'} ${c.telefono ? `(${c.telefono})` : ''}` },
        { l: 'Estatus / Estancia', v: `${c.status} · ${dias} día(s) (Ing. ${fmtFechaCorta(c.fecha)})` },
        { l: 'Asesor', v: c.asesorNombre || 'Sin asignar' },
        { l: 'Técnico / Tiempo', v: `${c.tecnicoNombre || 'Libre'} · ${fmtMinutosCorto(c.tiempoAcumulado || 0)}` }
    ].map(x => `<div class="meta-chip"><span>${x.l}</span><strong>${escapeHTML(x.v)}</strong></div>`).join('');

    document.getElementById('duServicio').textContent = `${(c.etiquetas || []).join('')} ${c.detalle || 'Sin detalle'}`;

    const notas = [];
    if (c.observacionesRecepcion) notas.push(`Recepción: ${c.observacionesRecepcion}`);
    (c.bitacora || []).forEach(b => notas.push(`[${b.fechaHora}] ${b.autor}: ${b.texto}`));
    const wrap = document.getElementById('duObsWrap');
    if (notas.length) {
        document.getElementById('duObs').textContent = notas.join('\n');
        wrap.classList.remove('oculto');
    } else {
        wrap.classList.add('oculto');
    }
    const btnEd = document.getElementById('btnEditarDU');
    if (btnEd) {
        btnEd.onclick = () => abrirModalEditarCita(c, todasCitas, configPersonal);
    }
    abrirModal('modalDetalleUnidad');
}

document.getElementById('btnExportExcel').addEventListener('click', () => {
    if (typeof window.XLSX === 'undefined') return mostrarToast('Cargando motor Excel...', 'err');
    const mesPref = periodoMesPref();
    const citasExp = filtrarMarca(todasCitas)
        .filter(c => String(c.fecha || '').startsWith(mesPref))
        .map(c => ({
            Fecha: c.fecha, Hora: c.hora, Orden: c.numeroOrden || '', Marca: c.marca, Modelo: c.modelo,
            Placas: c.placas || '', VIN: c.vin || '', Cliente: c.nombreCliente || '', Asesor: c.asesorNombre || '',
            Tecnico: c.tecnicoNombre || '', Servicio: c.detalle || '', Estatus: c.status,
            TiempoMin: Math.round((Number(c.tiempoAcumulado) || 0) / 60), Calif: c.calificacionCliente || ''
        }));
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(citasExp.length ? citasExp : [{ Info: 'Sin datos' }]), 'DMS_Citas_Ordenes');
    const repExp = filtrarMarca(reporteOrdenesMes?.ordenes || []);
    if (repExp.length) {
        window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(repExp), 'Reporte_Excel');
    }
    window.XLSX.writeFile(wb, `DMS_${marcaFiltro}_${mesPref}.xlsx`);
    mostrarToast('✓ Excel descargado', 'ok');
});

function programarRender(inmediato = false) {
    clearTimeout(timerRender);
    const delay = primerRenderListo ? (inmediato ? 50 : 200) : 420;
    timerRender = setTimeout(ejecutarRender, delay);
}

poblarSemanasMes();
suscribirReporteOrdenesMes();

suscribirConfigPersonal((cfg) => {
    configPersonal = cfg;
    if (cfg.rangoIdealCitas) {
        document.getElementById('inpMinCitas').value = cfg.rangoIdealCitas.min ?? 4;
        document.getElementById('inpMaxCitas').value = cfg.rangoIdealCitas.max ?? 10;
    }
    if (vistaActual === 'config') renderizarListaPersonal();
});

onSnapshot(collection(db, 'citas'), (snap) => {
    todasCitas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    programarRender(false);
}, (err) => {
    console.error('Error escuchando citas:', err);
    mostrarToast('Error de conexión con Firebase', 'err');
});
onSnapshot(collection(db, 'kpi_taller'), (snap) => {
    todosKpiTaller = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    programarRender(false);
}, (err) => {
    console.error('Error escuchando KPI taller:', err);
});
onSnapshot(collection(db, 'ventas_perdidas'), (snap) => {
    todasVP = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    programarRender(false);
}, (err) => {
    console.error('Error escuchando ventas perdidas:', err);
});

setTimeout(() => { if (!primerRenderListo) ejecutarRender(); }, 1200);
