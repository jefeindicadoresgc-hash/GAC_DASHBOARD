// js/modules/asesor.js — Recepción, Control de Órdenes, Refacciones/Presupuestos y Ventas Perdidas
import { db, collection, doc, updateDoc, getDoc, addDoc, deleteDoc, onSnapshot } from '../core/firebase.js';
import { abrirModalEditarCita } from '../core/editar-cita.js';
import { catalogoServicios } from '../core/catalogo.js';
import { generarPDFResultados } from '../core/pdf-service.js';
import {
    ESTATUS_ABIERTOS_TALLER, MOTIVOS_NOSHOW, MOTIVOS_VENTA_PERDIDA,
    hoyISO, proximoDiaLaboralISO, diffDiasCalendario, fmtFechaCorta, fmtMinutosCorto,
    escapeHTML, mxnFormat, badgeMarcaHTML, badgeEstatusHTML, badgeConfirmacionHTML, mostrarToast,
    inicializarDock, suscribirConfigPersonal, generarFolioOrdenSiguiente,
    previsualizarFolioOrdenSiguiente, confirmarConsecutivoFolio, construirPatchCambioEstatus,
    sanitizarTelefono, construirUrlWhatsApp,
    iniciarDictadoVoz, renderStepperPostventaHTML, abrirModal, cerrarModales, copiarTexto
} from '../core/dms-core.js';

const dmsRol = localStorage.getItem('dms_rol');
if (!['ASESOR', 'REFACCIONES', 'MAIN'].includes(dmsRol)) window.location.href = '../index.html';

const usuarioActual = localStorage.getItem('dms_usuario') || (dmsRol === 'REFACCIONES' ? 'Refacciones' : 'Asesor de Servicio');
document.getElementById('subAsesorTop').textContent = `${usuarioActual} · En vivo`;

let marcaFiltro = 'GLOBAL';
let fechaRecepcion = hoyISO();
let modoBusquedaGlobal = false;
let filtroOrdenes = 'ABIERTAS';
let filtroVP = 'ALL';
let tabActivo = new URLSearchParams(window.location.search).get('tab') || (dmsRol === 'REFACCIONES' ? 'presupuestos' : 'recepcion');

let todasCitas = [];
let todosPresupuestos = [];
let todasVentasPerdidas = [];
let configPersonal = { asesores: [], tecnicos: [] };
let ordenActivaId = null;

inicializarDock();

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarModales(); });
document.querySelectorAll('.fondo-modal').forEach(m => {
    m.addEventListener('click', (e) => { if (e.target === m) cerrarModales(); });
});

function cambiarTab(tab) {
    tabActivo = tab;
    ['recepcion', 'ordenes', 'presupuestos', 'vp'].forEach(t => {
        document.getElementById(`panel-${t}`)?.classList.toggle('oculto', t !== tab);
    });
    document.querySelectorAll('[data-tab]').forEach(el => {
        el.classList.toggle('activa', el.dataset.tab === tab);
    });
    renderizarTodo();
}

document.querySelectorAll('#asesorMarcaSwitch button').forEach(btn => {
    btn.addEventListener('click', () => {
        marcaFiltro = btn.dataset.marca || 'GLOBAL';
        document.querySelectorAll('#asesorMarcaSwitch button').forEach(b => {
            b.className = '';
            if (b.dataset.marca === marcaFiltro) {
                b.className = marcaFiltro === 'GAC' ? 'activo-gac' : (marcaFiltro === 'GWM' ? 'activo-gwm' : 'activo-global');
            }
        });
        renderizarTodo();
    });
});

function initDatePicker(selector, opts = {}) {
    const el = document.querySelector(selector);
    if (!el) return { setDate: () => {} };
    if (typeof window.flatpickr === 'function') {
        return window.flatpickr(el, opts);
    }
    el.type = 'date';
    if (opts.defaultDate) el.value = opts.defaultDate;
    el.addEventListener('change', () => opts.onChange?.([], el.value));
    return { setDate: (val) => { el.value = val || ''; } };
}

const fpRec = initDatePicker('#filtroFechaAsesor', {
    locale: 'es',
    defaultDate: hoyISO(),
    disable: [(d) => d.getDay() === 0],
    onChange: (_, dateStr) => {
        if (!dateStr) return;
        modoBusquedaGlobal = false;
        fechaRecepcion = dateStr;
        document.getElementById('btnRecHoy').classList.toggle('activa', dateStr === hoyISO());
        document.getElementById('btnRecManana').classList.toggle('activa', dateStr === proximoDiaLaboralISO());
        renderizarRecepcion();
    }
});

document.getElementById('btnRecHoy').addEventListener('click', () => {
    modoBusquedaGlobal = false;
    fechaRecepcion = hoyISO();
    fpRec.setDate(fechaRecepcion, false);
    document.getElementById('btnRecHoy').classList.add('activa');
    document.getElementById('btnRecManana').classList.remove('activa');
    renderizarRecepcion();
});

document.getElementById('btnRecManana').addEventListener('click', () => {
    modoBusquedaGlobal = false;
    fechaRecepcion = proximoDiaLaboralISO();
    fpRec.setDate(fechaRecepcion, false);
    document.getElementById('btnRecManana').classList.add('activa');
    document.getElementById('btnRecHoy').classList.remove('activa');
    renderizarRecepcion();
});

document.getElementById('inpBusquedaGlobal').addEventListener('input', (e) => {
    modoBusquedaGlobal = e.target.value.trim().length > 0;
    renderizarRecepcion();
});
document.getElementById('btnLimpiarBusqueda').addEventListener('click', () => {
    document.getElementById('inpBusquedaGlobal').value = '';
    modoBusquedaGlobal = false;
    renderizarRecepcion();
});

document.getElementById('ordFiltroBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ord-fil]');
    if (!b) return;
    filtroOrdenes = b.dataset.ordFil;
    document.querySelectorAll('#ordFiltroBar [data-ord-fil]').forEach(x => x.classList.toggle('activa', x === b));
    renderizarOrdenes();
});
document.getElementById('ordBuscar').addEventListener('input', renderizarOrdenes);

document.getElementById('vpFiltroBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-vp-st]');
    if (!b) return;
    filtroVP = b.dataset.vpSt;
    document.querySelectorAll('#vpFiltroBar [data-vp-st]').forEach(x => x.classList.toggle('activa', x === b));
    renderizarVentasPerdidas();
});

function filtrarMarca(arr) {
    return marcaFiltro === 'GLOBAL' ? arr : arr.filter(x => x.marca === marcaFiltro);
}

function poblarSelectsPersonal() {
    const selAse = document.getElementById('recAsesor');
    const selTec = document.getElementById('recTecnico');
    const listaA = (configPersonal.asesores || []).filter(a => a.activo !== false);
    const listaT = (configPersonal.tecnicos || []).filter(t => t.activo !== false);
    if (selAse) {
        selAse.innerHTML = listaA.map(a => `<option value="${escapeHTML(a.nombre)}">${escapeHTML(a.nombre)}</option>`).join('');
        if (listaA.length === 1) {
            selAse.value = listaA[0].nombre;
        } else {
            if (!listaA.some(a => a.nombre === usuarioActual) && usuarioActual) {
                selAse.insertAdjacentHTML('afterbegin', `<option value="${escapeHTML(usuarioActual)}">${escapeHTML(usuarioActual)}</option>`);
            }
            selAse.value = usuarioActual;
        }
    }
    if (selTec) {
        if (listaT.length === 1) {
            selTec.innerHTML = `<option value="${escapeHTML(listaT[0].nombre)}" selected>${escapeHTML(listaT[0].nombre)} (${escapeHTML(listaT[0].bahia || 'Bahía 1')})</option>`;
        } else {
            selTec.innerHTML = '<option value="">Libre (Cualquier bahía)</option>' +
                listaT.map(t => `<option value="${escapeHTML(t.nombre)}">${escapeHTML(t.nombre)} (${escapeHTML(t.bahia || 'Taller')})</option>`).join('');
        }
    }
}

function poblarModelosSinCita() {
    const m = document.getElementById('scMarca').value || 'GAC';
    const sel = document.getElementById('scModelo');
    sel.innerHTML = '<option value="">Seleccione modelo...</option>';
    (catalogoServicios[m]?.modelos || []).forEach(mod => sel.appendChild(new Option(mod, mod)));
}
document.getElementById('scMarca').addEventListener('change', poblarModelosSinCita);
poblarModelosSinCita();

function renderizarKPIs() {
    const hoy = hoyISO();
    const base = filtrarMarca(todasCitas);
    const delDia = base.filter(c => c.fecha === fechaRecepcion && c.status !== 'Cancelada');
    const recDia = delDia.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status) || c.status === 'Entregado');
    const nsDia = delDia.filter(c => c.status === 'No Show');

    const abiertas = base.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status));
    const terminadas = abiertas.filter(c => c.status === 'Terminado').length;
    const espRef = abiertas.filter(c => c.status === 'Esperando Refacción').length;
    const piezaL = abiertas.filter(c => c.status === 'Pieza Llegó').length;
    const sleeping = abiertas.filter(c => c.fecha && c.fecha < hoy).length;
    const presPend = filtrarMarca(todosPresupuestos).filter(p => ['Solicitado', 'Cotizado'].includes(p.estatus)).length;

    document.getElementById('kpi-citas').textContent = delDia.length;
    document.getElementById('kpi-asist-sub').textContent = `Rec: ${recDia.length}`;
    document.getElementById('kpi-taller').textContent = abiertas.length;
    document.getElementById('kpi-terminadas-sub').textContent = `Term: ${terminadas}`;
    document.getElementById('kpi-espref').textContent = espRef;
    document.getElementById('kpi-piezal-sub').textContent = `Llegó: ${piezaL}`;
    document.getElementById('kpi-sleeping').textContent = sleeping;
    document.getElementById('kpi-noshow').textContent = nsDia.length;

    ['badgeOrdenesDock', 'badgeOrdenesTab', 'badgeOrdenesMob'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = sleeping;
        el.classList.toggle('oculto', sleeping === 0);
    });
    ['badgePresDock', 'badgePresTab', 'badgePresMob'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = presPend;
        el.classList.toggle('oculto', presPend === 0);
    });
}

function renderizarRecepcion() {
    const tbody = document.getElementById('tbodyAsesor');
    const q = (document.getElementById('inpBusquedaGlobal').value || '').trim().toLowerCase();
    let lista = filtrarMarca(todasCitas);

    if (modoBusquedaGlobal && q) {
        lista = lista.filter(c =>
            `${c.nombreCliente || ''} ${c.vin || ''} ${c.placas || ''} ${c.numeroOrden || ''} ${c.modelo || ''} ${c.detalle || ''}`.toLowerCase().includes(q)
        ).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')).slice(0, 60);
    } else {
        lista = lista.filter(c => c.fecha === fechaRecepcion && c.status !== 'Cancelada')
            .sort((a, b) => (a.hora || '').localeCompare(b.hora || ''));
    }

    if (!lista.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="padding:18px; color:var(--texto-secundario);">Sin registros para mostrar.</td></tr>';
        return;
    }

    tbody.innerHTML = lista.map(c => {
        const etq = (c.etiquetas || []).join('');
        const det = c.detalle ? (c.detalle.length > 48 ? `${c.detalle.slice(0, 47)}…` : c.detalle) : 'Sin detalle';
        const refTag = c.refaccionesStatus === 'Confirmada'
            ? '<span class="dms-badge st-terminado">✓ Conf.</span>'
            : (c.refaccionesStatus === 'Rechazada'
                ? `<span class="dms-badge st-noshow">✕ Rech.</span><div style="font-size:0.66rem; color:var(--color-error);">${escapeHTML(c.refaccionesFaltante || '')}</div>`
                : '<span class="dms-badge st-agendada">⏳ Pend.</span>');

        const btnEdit = dmsRol === 'MAIN'
            ? `<button type="button" class="btn-pildora btn-sm" data-act="editar" data-id="${c.id}" title="Editar datos de cita">✏️</button>`
            : '';
        const btns = c.status === 'Agendada'
            ? `<div style="display:flex; gap:6px; justify-content:center; flex-wrap:wrap;">
                <button type="button" class="btn-oscuro btn-sm" data-act="recepcionar" data-id="${c.id}">Recepcionar</button>
                ${btnEdit}
                <button type="button" class="btn-pildora btn-sm" style="color:var(--color-error);" data-act="noshow" data-id="${c.id}">No Show</button>
               </div>`
            : (c.status === 'No Show'
                ? `<div style="display:flex; gap:6px; justify-content:center; flex-wrap:wrap;">
                    <button type="button" class="btn-pildora btn-sm" style="color:var(--color-ok); border-color:var(--color-ok);" data-act="revertir_noshow" data-id="${c.id}">↩ Revertir</button>
                    ${btnEdit}
                   </div>`
                : `<div style="display:flex; gap:6px; justify-content:center; flex-wrap:wrap;">
                    <button type="button" class="btn-pildora btn-sm" data-act="gestionar" data-id="${c.id}">⚙ Gestionar</button>
                    ${btnEdit}
                   </div>`);

        return `<tr style="${c.status === 'No Show' ? 'opacity:0.72;' : ''}">
            <td data-label="Hora / Orden">
                <strong>${escapeHTML(c.hora || 'S/H')}</strong>
                ${modoBusquedaGlobal ? `<div style="font-size:0.66rem; color:var(--texto-secundario);">${fmtFechaCorta(c.fecha)}</div>` : ''}
                ${c.numeroOrden ? `<div style="font-size:0.67rem; font-weight:700; color:var(--color-info);">${escapeHTML(c.numeroOrden)}</div>` : ''}
            </td>
            <td data-label="Vehículo" style="text-align:left;">
                ${badgeMarcaHTML(c.marca)} <strong>${escapeHTML(c.modelo || '')}</strong>
                <div style="font-size:0.69rem; color:var(--texto-secundario);">${escapeHTML(c.placas || 'S/P')} · …${escapeHTML((c.vin || '').slice(-6))}</div>
            </td>
            <td data-label="Cliente" style="text-align:left;">
                <strong>${escapeHTML(c.nombreCliente || '')}</strong>
                <div style="font-size:0.69rem; color:var(--texto-secundario);">${escapeHTML(c.telefono || '')}</div>
            </td>
            <td data-label="Servicio" style="text-align:left; font-size:0.75rem;">${etq} ${escapeHTML(det)}</td>
            <td data-label="Refacciones">${refTag}</td>
            <td data-label="Estatus">${badgeEstatusHTML(c.status)}${c.status === 'Agendada' ? `<div style="margin-top:3px;">${badgeConfirmacionHTML(c)}</div>` : ''}</td>
            <td data-label="Acción">${btns}</td>
        </tr>`;
    }).join('');
}

function renderizarOrdenes() {
    const tbody = document.getElementById('tbodyOrdenes');
    const hoy = hoyISO();
    const mesPref = hoy.slice(0, 7);
    const q = (document.getElementById('ordBuscar').value || '').trim().toLowerCase();

    let lista = filtrarMarca(todasCitas);
    if (filtroOrdenes === 'ABIERTAS') lista = lista.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status));
    else if (filtroOrdenes === 'SLEEPING') lista = lista.filter(c => ESTATUS_ABIERTOS_TALLER.includes(c.status) && c.fecha && c.fecha < hoy);
    else if (filtroOrdenes === 'ESPERA_REF') lista = lista.filter(c => ['Esperando Refacción', 'Pieza Llegó', 'Esperando Autorización'].includes(c.status));
    else if (filtroOrdenes === 'ENTREGADAS') lista = lista.filter(c => c.status === 'Entregado' && String(c.fechaEntrega || c.fecha || '').startsWith(mesPref));

    if (q) {
        lista = lista.filter(c => `${c.numeroOrden || ''} ${c.nombreCliente || ''} ${c.placas || ''} ${c.vin || ''} ${c.modelo || ''} ${c.tecnicoNombre || ''}`.toLowerCase().includes(q));
    }
    lista.sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));

    if (!lista.length) {
        tbody.innerHTML = '<tr><td colspan="8" style="padding:18px; color:var(--texto-secundario);">Sin órdenes en este filtro.</td></tr>';
        return;
    }

    tbody.innerHTML = lista.map(c => {
        const dias = c.status === 'Entregado'
            ? Math.max(0, diffDiasCalendario(c.fecha, c.fechaEntrega || c.fecha))
            : Math.max(0, diffDiasCalendario(c.fecha, hoy));
        const clsDias = dias >= 3 ? 'd-err' : (dias >= 1 ? 'd-warn' : 'd-ok');
        const bit = Array.isArray(c.bitacora) && c.bitacora.length ? c.bitacora[c.bitacora.length - 1] : null;
        const ultObs = bit ? `${bit.texto} (${bit.autor})` : (c.observacionesRecepcion || '—');
        const tiempoTxt = c.tiempoAcumulado ? fmtMinutosCorto(c.tiempoAcumulado) : '0 min';

        const selectSt = c.status === 'Entregado'
            ? badgeEstatusHTML('Entregado')
            : `<select class="dms-select ord-st-sel" data-id="${c.id}" style="height:34px; font-size:0.75rem; padding:0 8px; min-width:142px;">
                ${ESTATUS_ABIERTOS_TALLER.map(st => `<option value="${st}" ${c.status === st ? 'selected' : ''}>${st}</option>`).join('')}
               </select>`;

        return `<tr>
            <td data-label="Orden"><strong>${escapeHTML(c.numeroOrden || 'SIN-OS')}</strong></td>
            <td data-label="Ingreso">${fmtFechaCorta(c.fecha)} <span class="sleep-dias-pill ${clsDias}">${dias === 0 ? 'Hoy' : `${dias}d`}</span></td>
            <td data-label="Vehículo" style="text-align:left;">${badgeMarcaHTML(c.marca)} <strong>${escapeHTML(c.modelo || '')}</strong><div style="font-size:0.68rem; color:var(--texto-secundario);">${escapeHTML(c.placas || 'S/P')}</div></td>
            <td data-label="Cliente" style="text-align:left;"><strong>${escapeHTML(c.nombreCliente || '')}</strong><div style="font-size:0.68rem; color:var(--texto-secundario);">${escapeHTML(c.asesorNombre || '—')}</div></td>
            <td data-label="Técnico" style="text-align:left;"><strong>${escapeHTML(c.tecnicoNombre || 'Libre')}</strong> <span style="font-size:0.7rem; color:var(--texto-secundario);">⏱ ${tiempoTxt}</span></td>
            <td data-label="Estatus">${selectSt}</td>
            <td data-label="Nota" style="text-align:left; font-size:0.73rem;">${escapeHTML(ultObs.length > 52 ? `${ultObs.slice(0, 51)}…` : ultObs)}</td>
            <td data-label="Gestión"><button type="button" class="btn-oscuro btn-sm" data-act="gestionar" data-id="${c.id}">Abrir</button></td>
        </tr>`;
    }).join('');
}

function renderizarPresupuestos() {
    const prox = proximoDiaLaboralISO();
    document.getElementById('pillRefPrepFecha').textContent = `Próx: ${fmtFechaCorta(prox)}`;

    const citasProx = filtrarMarca(todasCitas)
        .filter(c => c.fecha === prox && c.status !== 'No Show' && c.status !== 'Cancelada')
        .sort((a, b) => (a.hora || '').localeCompare(b.hora || ''));

    const boxPrep = document.getElementById('listaRefPrepicking');
    boxPrep.innerHTML = citasProx.length === 0
        ? '<p style="font-size:0.79rem; color:var(--texto-secundario); padding:10px 0;">Sin citas programadas para el próximo día.</p>'
        : citasProx.map(c => {
            const stRef = c.refaccionesStatus || 'Pendiente';
            const tag = stRef === 'Confirmada'
                ? '<span class="dms-badge st-terminado">✓ Conf.</span>'
                : (stRef === 'Rechazada' ? '<span class="dms-badge st-noshow">✕ Rech.</span>' : '<span class="dms-badge st-agendada">⏳ Pend.</span>');
            return `<div class="agenda-card">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px; flex-wrap:wrap;">
                    <strong>${escapeHTML(c.hora)} · ${escapeHTML(c.modelo)}</strong>
                    <div style="display:flex; gap:4px;">${badgeMarcaHTML(c.marca)} ${tag}</div>
                </div>
                <div>${escapeHTML(c.nombreCliente)} · VIN …<strong>${escapeHTML((c.vin || '').slice(-8))}</strong></div>
                <div style="font-size:0.74rem; color:var(--texto-secundario); margin:3px 0;">${(c.etiquetas || []).join('')} ${escapeHTML(c.detalle || '')}</div>
                ${c.refaccionesFaltante ? `<div style="font-size:0.72rem; color:var(--color-error); font-weight:700;">Falta: ${escapeHTML(c.refaccionesFaltante)}</div>` : ''}
                <div style="display:flex; gap:6px; margin-top:8px;">
                    <button type="button" class="btn-ok btn-sm" style="flex:1;" data-ref-prep="ok" data-id="${c.id}">✓ Confirmar</button>
                    <button type="button" class="btn-error btn-sm" style="flex:1;" data-ref-prep="no" data-id="${c.id}">✕ Rechazar</button>
                </div>
            </div>`;
        }).join('');

    const listaP = filtrarMarca(todosPresupuestos).sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    const boxP = document.getElementById('listaPresupuestos');

    boxP.innerHTML = listaP.length === 0
        ? '<p style="font-size:0.79rem; color:var(--texto-secundario); padding:10px 0;">Sin solicitudes de presupuesto.</p>'
        : listaP.map(p => {
            const clsSt = p.estatus === 'Autorizado' || p.estatus === 'Pieza Llegó'
                ? 'st-terminado'
                : (p.estatus === 'Rechazado' ? 'st-noshow' : (p.estatus === 'Pedido a Planta' ? 'st-espera' : 'st-trabajo'));
            return `<div class="agenda-card">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px; flex-wrap:wrap;">
                    <strong>${escapeHTML(p.numeroOrden || 'Sin OS')} · ${escapeHTML(p.cliente || '')}</strong>
                    <div style="display:flex; gap:4px;">${badgeMarcaHTML(p.marca)} <span class="dms-badge ${clsSt}">${escapeHTML(p.estatus || 'Solicitado')}</span></div>
                </div>
                <div style="font-size:0.74rem; color:var(--texto-secundario);">${escapeHTML(p.modelo || '')} · Placas: <strong>${escapeHTML(p.placas || 'S/P')}</strong></div>
                <div style="margin:5px 0; font-weight:600; font-size:0.78rem;">🔧 ${escapeHTML(p.piezas || '')}</div>
                <div style="font-size:0.76rem; margin-bottom:7px;">Monto: <strong>${p.monto > 0 ? mxnFormat.format(p.monto) : 'Por cotizar'}</strong></div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button type="button" class="btn-pildora btn-sm" data-pres-act="cotizar" data-id="${p.id}">💲 Cotizar</button>
                    <button type="button" class="btn-ok btn-sm" data-pres-act="autorizar" data-id="${p.id}">✓ Autorizó</button>
                    <button type="button" class="btn-pildora btn-sm" data-pres-act="pedido" data-id="${p.id}">🚚 Pedido</button>
                    <button type="button" class="btn-oscuro btn-sm" data-pres-act="llego" data-id="${p.id}">📦 Llegó</button>
                    <button type="button" class="btn-error btn-sm" data-pres-act="rechazar" data-id="${p.id}">✕ VP</button>
                </div>
            </div>`;
        }).join('');
}

function renderizarVentasPerdidas() {
    const tbody = document.getElementById('tbodyVP');
    let lista = filtrarMarca(todasVentasPerdidas);
    if (filtroVP !== 'ALL') lista = lista.filter(v => (v.seguimiento || 'Sin contacto') === filtroVP);
    lista.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));

    const totalMonto = lista.reduce((s, v) => s + (Number(v.monto) || 0), 0);
    document.getElementById('vpTotalMontoPill').textContent = `Potencial: ${mxnFormat.format(totalMonto)} (${lista.length})`;

    if (!lista.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="padding:18px; color:var(--texto-secundario);">Sin ventas perdidas en este filtro.</td></tr>';
        return;
    }

    tbody.innerHTML = lista.map(v => {
        const tel = sanitizarTelefono(v.telefono);
        return `<tr>
        <td data-label="Fecha">${fmtFechaCorta(v.fecha)}</td>
        <td data-label="Cliente" style="text-align:left;">${badgeMarcaHTML(v.marca)} <strong>${escapeHTML(v.cliente || '')}</strong><div style="font-size:0.69rem; color:var(--texto-secundario);">${escapeHTML(v.modelo || '')} · ${escapeHTML(v.placas || 'S/P')}</div></td>
        <td data-label="Concepto" style="text-align:left; font-size:0.75rem;">${escapeHTML(v.piezas || '')}</td>
        <td data-label="Motivo" style="text-align:left; color:var(--color-error); font-weight:600;">${escapeHTML(v.motivo || '—')}</td>
        <td data-label="Monto"><strong>${mxnFormat.format(Number(v.monto) || 0)}</strong></td>
        <td data-label="Seguimiento">
            <select class="dms-select vp-seg-sel" data-id="${v.id}" style="height:34px; font-size:0.75rem; padding:0 8px;">
                ${['Sin contacto', 'En seguimiento', 'Recuperada', 'Perdida'].map(st => `<option value="${st}" ${(v.seguimiento || 'Sin contacto') === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
        </td>
        <td data-label="Contacto">
            ${tel ? `<div style="display:flex; gap:6px; justify-content:center;"><a class="btn-pildora btn-sm" href="tel:${encodeURIComponent(tel)}">📞</a><a class="btn-wa btn-sm" target="_blank" rel="noopener" href="${construirUrlWhatsApp(tel)}">💬</a></div>` : '—'}
        </td>
    </tr>`;
    }).join('');
}

document.addEventListener('change', async (e) => {
    const selOrd = e.target.closest('.ord-st-sel');
    if (selOrd) {
        const cita = todasCitas.find(c => c.id === selOrd.dataset.id);
        const patch = construirPatchCambioEstatus(cita, selOrd.value);
        selOrd.disabled = true;
        try {
            await updateDoc(doc(db, 'citas', selOrd.dataset.id), patch);
            mostrarToast(`Estatus: ${selOrd.value}`, 'ok');
        } catch (err) {
            console.error(err);
            mostrarToast('No se pudo actualizar el estatus', 'err');
            renderizarOrdenes();
        } finally {
            selOrd.disabled = false;
        }
        return;
    }
    const selVp = e.target.closest('.vp-seg-sel');
    if (selVp) {
        selVp.disabled = true;
        try {
            await updateDoc(doc(db, 'ventas_perdidas', selVp.dataset.id), { seguimiento: selVp.value });
            mostrarToast('Seguimiento guardado', 'ok');
        } catch (err) {
            console.error(err);
            mostrarToast('Error al guardar seguimiento', 'err');
        } finally {
            selVp.disabled = false;
        }
    }
});

document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close-modal]')) { cerrarModales(); return; }

    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn && tabBtn.dataset.tab) { cambiarTab(tabBtn.dataset.tab); return; }

    const copyBtn = e.target.closest('[data-copy-vin]');
    if (copyBtn) { copiarTexto(copyBtn.dataset.copyVin, 'VIN copiado'); return; }

    const delAdminBtn = e.target.closest('[data-admin-del]');
    if (delAdminBtn && dmsRol === 'MAIN') {
        await eliminarOrdenAdmin(delAdminBtn.dataset.adminDel);
        return;
    }

    const btnAct = e.target.closest('[data-act]');
    if (btnAct) {
        const cita = todasCitas.find(c => c.id === btnAct.dataset.id);
        if (!cita) return;
        if (btnAct.dataset.act === 'editar' && dmsRol === 'MAIN') abrirModalEditarCita(cita, todasCitas, configPersonal);
        else if (btnAct.dataset.act === 'recepcionar') abrirModalRecepcion(cita);
        else if (btnAct.dataset.act === 'noshow') marcarNoShow(cita);
        else if (btnAct.dataset.act === 'revertir_noshow') revertirNoShow(cita);
        else if (btnAct.dataset.act === 'gestionar') abrirModalGestionOrden(cita);
        return;
    }

    const btnRef = e.target.closest('[data-ref-prep]');
    if (btnRef) {
        const id = btnRef.dataset.id;
        try {
            if (btnRef.dataset.refPrep === 'ok') {
                await updateDoc(doc(db, 'citas', id), { refaccionesStatus: 'Confirmada', refaccionesFaltante: '' });
                mostrarToast('✓ Refacciones confirmadas', 'ok');
            } else {
                const { value: faltante } = await window.Swal.fire({
                    title: 'Rechazar Pre-picking',
                    input: 'text',
                    inputLabel: '¿Qué pieza falta? (Se avisará a Citas)',
                    showCancelButton: true,
                    confirmButtonText: 'Rechazar',
                    cancelButtonText: 'Cancelar'
                });
                if (!faltante) return;
                await updateDoc(doc(db, 'citas', id), { refaccionesStatus: 'Rechazada', refaccionesFaltante: faltante.trim() });
                mostrarToast('Alerta enviada a Citas', 'err');
            }
        } catch (err) {
            console.error(err);
            mostrarToast('Error al actualizar pre-picking', 'err');
        }
        return;
    }

    const btnPres = e.target.closest('[data-pres-act]');
    if (btnPres) {
        const p = todosPresupuestos.find(x => x.id === btnPres.dataset.id);
        if (p) manejarAccionPresupuesto(p, btnPres.dataset.presAct);
    }
});

async function abrirModalRecepcion(cita) {
    document.getElementById('recIdCita').value = cita.id;
    document.getElementById('recSubtitulo').textContent = `${cita.marca} ${cita.modelo} · ${cita.nombreCliente}`;
    document.getElementById('recNumeroOrden').value = cita.numeroOrden || await previsualizarFolioOrdenSiguiente(cita.marca);
    document.getElementById('recPlacas').value = cita.placas || '';
    document.getElementById('recKmActual').value = cita.kmActual || cita.kmServicio || '';
    document.getElementById('recPruebaCamino').value = 'No';
    document.getElementById('recObs').value = cita.observacionesRecepcion || '';
    poblarSelectsPersonal();
    abrirModal('modalRecepcion');
}

document.getElementById('formRecepcion').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btnSub = form.querySelector('button[type="submit"]');
    const txtOrig = btnSub ? btnSub.textContent : '';
    if (btnSub) { btnSub.disabled = true; btnSub.textContent = 'Guardando...'; }

    const id = document.getElementById('recIdCita').value;
    const citaObj = todasCitas.find(c => c.id === id);
    const numeroOrden = document.getElementById('recNumeroOrden').value.toUpperCase().trim();
    const placas = document.getElementById('recPlacas').value.toUpperCase().trim();
    const kmActual = Number(document.getElementById('recKmActual').value) || 0;
    const asesorNombre = document.getElementById('recAsesor').value;
    const tecnicoAsignado = document.getElementById('recTecnico').value;
    const pruebaCamino = document.getElementById('recPruebaCamino').value;
    const obs = document.getElementById('recObs').value.trim();

    try {
        await updateDoc(doc(db, 'citas', id), {
            numeroOrden,
            placas,
            kmActual,
            asesorNombre,
            tecnicoNombre: tecnicoAsignado || '',
            observacionesRecepcion: obs,
            datosExtra: { pruebaCamino, obsRecepcion: obs },
            status: 'Recepcionado',
            horaRecepcion: new Date().toISOString()
        });
        await confirmarConsecutivoFolio(citaObj?.marca || 'GAC', numeroOrden);
        cerrarModales();
        mostrarToast(`✓ Orden ${numeroOrden} enviada a Taller`, 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo abrir la orden en Firebase.', 'error');
    } finally {
        if (btnSub) { btnSub.disabled = false; btnSub.textContent = txtOrig; }
    }
});

async function marcarNoShow(cita) {
    const { value: motivo } = await window.Swal.fire({
        title: `No Show · ${cita.nombreCliente}`,
        input: 'select',
        inputOptions: Object.fromEntries(MOTIVOS_NOSHOW.map(m => [m, m])),
        showCancelButton: true,
        confirmButtonText: 'Confirmar',
        cancelButtonText: 'Cancelar'
    });
    if (!motivo) return;
    try {
        await updateDoc(doc(db, 'citas', cita.id), {
            status: 'No Show',
            motivoNoShow: motivo,
            tuvoNoShow: true,
            timestampNoShow: new Date().toISOString()
        });
        mostrarToast('Marcado como No Show', 'err');
    } catch (err) {
        console.error(err);
        mostrarToast('Error al marcar No Show', 'err');
    }
}

async function revertirNoShow(cita) {
    const res = await window.Swal.fire({
        title: '¿El cliente llegó tarde?',
        text: `Se restaurará la cita de ${cita.nombreCliente} al estatus "Agendada" para poder recepcionarlo.`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Sí, restaurar',
        cancelButtonText: 'Cancelar'
    });
    if (!res.isConfirmed) return;
    try {
        await updateDoc(doc(db, 'citas', cita.id), {
            status: 'Agendada',
            tuvoNoShow: false,
            motivoNoShow: ''
        });
        mostrarToast('✓ Cita restaurada a Agendada', 'ok');
    } catch (err) {
        console.error(err);
        mostrarToast('No se pudo restaurar la cita', 'err');
    }
}

async function eliminarOrdenAdmin(citaId) {
    const res = await window.Swal.fire({
        title: '¿Eliminar registro definitivamente?',
        text: 'Se borrará la orden y su inspección técnica. Esta acción no se puede deshacer.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Sí, eliminar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#b83227'
    });
    if (!res.isConfirmed) return;
    try {
        await deleteDoc(doc(db, 'citas', citaId));
        try { await deleteDoc(doc(db, 'inspecciones_tecnicas', citaId)); } catch { /* opcional */ }
        cerrarModales();
        mostrarToast('Registro eliminado', 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo eliminar el registro.', 'error');
    }
}

document.getElementById('btnAbrirSinCita').addEventListener('click', () => {
    document.getElementById('formSinCita').reset();
    poblarModelosSinCita();
    abrirModal('modalSinCita');
});

document.getElementById('scTel')?.addEventListener('input', (e) => {
    const limpio = sanitizarTelefono(e.target.value);
    if (e.target.value !== limpio) e.target.value = limpio;
});

document.getElementById('formSinCita').addEventListener('submit', async (e) => {
    e.preventDefault();
    const etq = [];
    if (document.getElementById('scMant').checked) etq.push('🟢');
    if (document.getElementById('scRep').checked) etq.push('🟡');
    if (document.getElementById('scDiag').checked) etq.push('🔴');
    const esGar = document.getElementById('scGar').checked;
    if (!etq.length && !esGar) return window.Swal.fire('Falta tipo', 'Selecciona al menos un tipo de ingreso.', 'warning');

    const btnSub = e.currentTarget.querySelector('button[type="submit"]');
    const txtOrig = btnSub ? btnSub.textContent : '';
    if (btnSub) { btnSub.disabled = true; btnSub.textContent = 'Creando...'; }

    try {
        const marca = document.getElementById('scMarca').value;
        const numeroOrden = await generarFolioOrdenSiguiente(marca);
        const ahora = new Date();
        const hora = `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
        const listaA = (configPersonal.asesores || []).filter(a => a.activo !== false);
        const listaT = (configPersonal.tecnicos || []).filter(t => t.activo !== false);
        const asesorAuto = listaA.length === 1 ? listaA[0].nombre : usuarioActual;
        const tecnicoAuto = listaT.length === 1 ? listaT[0].nombre : '';

        await addDoc(collection(db, 'citas'), {
            marca,
            modelo: document.getElementById('scModelo').value,
            nombreCliente: document.getElementById('scCliente').value.trim(),
            vin: document.getElementById('scVin').value.toUpperCase().trim(),
            placas: document.getElementById('scPlacas').value.toUpperCase().trim(),
            telefono: sanitizarTelefono(document.getElementById('scTel').value),
            kmActual: Number(document.getElementById('scKm').value) || 0,
            etiquetas: etq,
            esGarantia: esGar,
            detalle: document.getElementById('scDetalle').value.trim(),
            numeroOrden,
            asesorNombre: asesorAuto,
            tecnicoNombre: tecnicoAuto,
            fecha: hoyISO(),
            hora,
            origen: esGar ? 'GARANTIA' : 'SIN_CITA',
            status: 'Recepcionado',
            refaccionesStatus: 'Pendiente',
            horaRecepcion: ahora.toISOString(),
            timestamp: ahora.toISOString()
        });
        cerrarModales();
        mostrarToast(`✓ Orden ${numeroOrden} enviada a Bahía`, 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo crear la orden en Firebase.', 'error');
    } finally {
        if (btnSub) { btnSub.disabled = false; btnSub.textContent = txtOrig; }
    }
});

async function abrirModalGestionOrden(cita) {
    ordenActivaId = cita.id;
    document.getElementById('goTitulo').textContent = `${cita.numeroOrden || 'Sin OS'} · ${cita.marca} ${cita.modelo}`;
    document.getElementById('goSubtitulo').textContent = `${cita.nombreCliente} · Placas ${cita.placas || 'S/P'}`;
    document.getElementById('goStepperWrap').innerHTML = renderStepperPostventaHTML(cita.status);

    const tel = sanitizarTelefono(cita.telefono);
    document.getElementById('goContactoRapido').innerHTML = `
        ${tel ? `<a class="btn-pildora btn-sm" href="tel:${encodeURIComponent(tel)}">📞 Llamar</a>
        <a class="btn-wa btn-sm" target="_blank" rel="noopener" href="${construirUrlWhatsApp(tel)}">💬 WhatsApp</a>` : ''}
        ${cita.vin ? `<button type="button" class="btn-pildora btn-sm" data-copy-vin="${escapeHTML(cita.vin)}">📋 Copiar VIN</button>` : ''}
        ${dmsRol === 'MAIN' ? `<button type="button" class="btn-oscuro btn-sm" data-act="editar" data-id="${cita.id}">✏️ Editar Cita</button>` : ''}
        ${dmsRol === 'MAIN' ? `<button type="button" class="btn-pildora btn-sm" style="color:var(--color-error);" data-admin-del="${cita.id}">🗑 Eliminar</button>` : ''}`;

    const dias = Math.max(0, diffDiasCalendario(cita.fecha, cita.status === 'Entregado' ? (cita.fechaEntrega || cita.fecha) : hoyISO()));
    document.getElementById('goMetaGrid').innerHTML = [
        { l: 'Estatus', v: cita.status },
        { l: 'Permanencia', v: `${dias} día(s) · Ing. ${fmtFechaCorta(cita.fecha)}` },
        { l: 'Asesor', v: cita.asesorNombre || usuarioActual },
        { l: 'Técnico / Tiempo', v: `${cita.tecnicoNombre || 'Libre'} · ${fmtMinutosCorto(cita.tiempoAcumulado || 0)}` }
    ].map(x => `<div class="meta-chip"><span>${x.l}</span><strong>${escapeHTML(x.v)}</strong></div>`).join('');

    document.getElementById('goServicio').textContent = `${(cita.etiquetas || []).join('')} ${cita.detalle || 'Sin detalle'}`;

    let inspData = null;
    try {
        const snap = await getDoc(doc(db, 'inspecciones_tecnicas', cita.id));
        if (snap.exists()) inspData = snap.data();
    } catch { /* sin inspección */ }

    const inspEl = document.getElementById('goInspeccionResumen');
    if (inspData) {
        const diagTxt = inspData.causaFallo ? `<div><strong>Diagnóstico:</strong> ${escapeHTML(inspData.causaFallo)} → ${escapeHTML(inspData.remedioFallo || '')}</div>` : '';
        inspEl.innerHTML = `<div style="color:var(--color-ok); font-weight:700;">✓ Inspección concluida (${fmtMinutosCorto(inspData.tiempoTotalSegundos || 0)})</div>
            ${diagTxt}
            <div><strong>Notas técnico:</strong> ${escapeHTML(inspData.comentarios || 'Sin observaciones')}</div>`;
    } else {
        inspEl.innerHTML = '<em>El área técnica aún no registra el cierre de inspección.</em>';
    }

    document.getElementById('btnGoPDF').onclick = async () => {
        if (!inspData) return window.Swal.fire('Sin inspección', 'El técnico aún no cierra la orden.', 'info');
        await generarPDFResultados(cita, inspData);
    };

    const bit = Array.isArray(cita.bitacora) ? cita.bitacora : [];
    document.getElementById('goBitacoraLista').innerHTML = bit.length === 0
        ? '<span style="font-size:0.74rem; color:var(--texto-secundario);">Sin notas en la bitácora.</span>'
        : bit.map(b => `<div style="background:#fff; border:1px solid var(--borde-suave); border-radius:8px; padding:6px 8px; font-size:0.75rem;">
            <strong>${escapeHTML(b.autor)}</strong> <span style="color:var(--texto-secundario); font-size:0.68rem;">${escapeHTML(b.fechaHora)}</span>
            <div>${escapeHTML(b.texto)}</div>
        </div>`).join('');

    document.getElementById('goNuevaNota').value = '';
    document.getElementById('goEntregaBox').classList.toggle('oculto', cita.status === 'Entregado');
    document.getElementById('goCalificacion').value = 'Excelente';
    document.getElementById('goMotivoCalifWrap').classList.add('oculto');
    document.getElementById('goMotivoCalif').value = '';
    document.getElementById('goMontoFinal').value = cita.precioServicio || '';

    abrirModal('modalGestionOrden');
}

document.getElementById('goCalificacion').addEventListener('change', (e) => {
    document.getElementById('goMotivoCalifWrap').classList.toggle('oculto', e.target.value === 'Excelente');
});
document.getElementById('btnGoVoz').addEventListener('click', (e) => iniciarDictadoVoz(document.getElementById('goNuevaNota'), e.currentTarget));
document.getElementById('btnGoCalifVoz').addEventListener('click', (e) => iniciarDictadoVoz(document.getElementById('goMotivoCalif'), e.currentTarget));

document.getElementById('btnGoGuardarNota').addEventListener('click', async (e) => {
    const txt = document.getElementById('goNuevaNota').value.trim();
    if (!txt || !ordenActivaId) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    const cita = todasCitas.find(c => c.id === ordenActivaId);
    const bit = Array.isArray(cita?.bitacora) ? [...cita.bitacora] : [];
    bit.push({ autor: usuarioActual, fechaHora: new Date().toLocaleString('es-MX'), texto: txt });
    try {
        await updateDoc(doc(db, 'citas', ordenActivaId), { bitacora: bit });
        mostrarToast('✓ Nota guardada', 'ok');
        abrirModalGestionOrden({ ...cita, bitacora: bit });
    } catch (err) {
        console.error(err);
        mostrarToast('No se pudo guardar la nota', 'err');
    } finally {
        btn.disabled = false;
    }
});

document.getElementById('btnGoAdicional').addEventListener('click', async () => {
    const cita = todasCitas.find(c => c.id === ordenActivaId);
    if (!cita) return;
    const { value: extra } = await window.Swal.fire({
        title: 'Agregar Trabajo Adicional',
        input: 'text',
        inputPlaceholder: 'Ej. Balatas delanteras + alineación',
        showCancelButton: true,
        confirmButtonText: 'Agregar',
        cancelButtonText: 'Cancelar'
    });
    if (!extra) return;
    const nuevoDet = `${cita.detalle || ''} | + ADICIONAL: ${extra.trim()}`;
    try {
        await updateDoc(doc(db, 'citas', cita.id), { detalle: nuevoDet });
        mostrarToast('✓ Adicional agregado', 'ok');
        abrirModalGestionOrden({ ...cita, detalle: nuevoDet });
    } catch (err) {
        console.error(err);
        mostrarToast('No se pudo agregar el adicional', 'err');
    }
});

document.getElementById('btnGoPresupuesto').addEventListener('click', async () => {
    const cita = todasCitas.find(c => c.id === ordenActivaId);
    if (cita) await crearSolicitudPresupuesto(cita);
});

document.getElementById('btnGoEntregar').addEventListener('click', async (e) => {
    const cita = todasCitas.find(c => c.id === ordenActivaId);
    if (!cita) return;
    const calif = document.getElementById('goCalificacion').value;
    const motivo = document.getElementById('goMotivoCalif').value.trim();
    if (calif !== 'Excelente' && !motivo) {
        return window.Swal.fire('Falta motivo', 'Escribe o dicta el motivo de calificación menor a Excelente.', 'warning');
    }
    const btn = e.currentTarget;
    const txtOrig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Cerrando...';

    const montoFinal = Number(document.getElementById('goMontoFinal').value) || 0;
    const bit = Array.isArray(cita.bitacora) ? [...cita.bitacora] : [];
    if (motivo) bit.push({ autor: usuarioActual, fechaHora: new Date().toLocaleString('es-MX'), texto: `Entrega (${calif}): ${motivo}` });

    const basePatch = construirPatchCambioEstatus(cita, 'Entregado');
    try {
        await updateDoc(doc(db, 'citas', cita.id), {
            ...basePatch,
            calificacionCliente: calif,
            motivoCalificacion: motivo,
            montoFinal,
            bitacora: bit,
            fechaEntrega: hoyISO(),
            timestampEntrega: Date.now()
        });
        cerrarModales();
        mostrarToast('✓ Unidad entregada y orden cerrada', 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo registrar la entrega en Firebase.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = txtOrig;
    }
});

async function crearSolicitudPresupuesto(cita = null) {
    const { value: form } = await window.Swal.fire({
        title: 'Solicitar Presupuesto',
        html: `
            <input id="sw-p-cli" class="swal2-input" placeholder="Cliente" value="${escapeHTML(cita?.nombreCliente || '')}">
            <input id="sw-p-mod" class="swal2-input" placeholder="Modelo" value="${escapeHTML(cita?.modelo || '')}">
            <textarea id="sw-p-pzs" class="swal2-textarea" placeholder="Piezas o trabajos a cotizar..."></textarea>`,
        showCancelButton: true,
        confirmButtonText: 'Solicitar',
        cancelButtonText: 'Cancelar',
        preConfirm: () => {
            const piezas = document.getElementById('sw-p-pzs').value.trim();
            if (!piezas) return window.Swal.showValidationMessage('Escribe las piezas a cotizar');
            return {
                cliente: document.getElementById('sw-p-cli').value.trim() || 'Cliente',
                modelo: document.getElementById('sw-p-mod').value.trim() || 'Unidad',
                piezas
            };
        }
    });
    if (!form) return;

    try {
        await addDoc(collection(db, 'presupuestos'), {
            idCita: cita?.id || '',
            numeroOrden: cita?.numeroOrden || '',
            marca: cita?.marca || (marcaFiltro === 'GWM' ? 'GWM' : 'GAC'),
            cliente: form.cliente,
            telefono: cita?.telefono || '',
            modelo: cita?.modelo || form.modelo,
            placas: cita?.placas || 'S/P',
            piezas: form.piezas,
            monto: 0,
            estatus: 'Solicitado',
            fecha: hoyISO(),
            timestamp: new Date().toISOString()
        });
        mostrarToast('✓ Solicitud creada', 'ok');
    } catch (err) {
        console.error(err);
        mostrarToast('Error al crear solicitud', 'err');
    }
}

document.getElementById('btnNuevoPresupuesto').addEventListener('click', () => crearSolicitudPresupuesto(null));

async function manejarAccionPresupuesto(p, acc) {
    const citaRel = p.idCita ? todasCitas.find(c => c.id === p.idCita) : null;
    try {
        if (acc === 'cotizar') {
            const { value: monto } = await window.Swal.fire({
                title: 'Cotización ($ MXN)',
                input: 'number',
                inputValue: p.monto || '',
                showCancelButton: true,
                confirmButtonText: 'Guardar',
                cancelButtonText: 'Cancelar'
            });
            if (monto === undefined || monto === '') return;
            await updateDoc(doc(db, 'presupuestos', p.id), { monto: Number(monto) || 0, estatus: 'Cotizado' });
            if (p.idCita) {
                await updateDoc(doc(db, 'citas', p.idCita), construirPatchCambioEstatus(citaRel, 'Esperando Autorización'));
            }
            mostrarToast('✓ Cotizado', 'ok');
        } else if (acc === 'autorizar') {
            await updateDoc(doc(db, 'presupuestos', p.id), { estatus: 'Autorizado' });
            mostrarToast('✓ Autorizado', 'ok');
        } else if (acc === 'pedido') {
            await updateDoc(doc(db, 'presupuestos', p.id), { estatus: 'Pedido a Planta' });
            if (p.idCita) {
                await updateDoc(doc(db, 'citas', p.idCita), {
                    ...construirPatchCambioEstatus(citaRel, 'Esperando Refacción'),
                    notasRefacciones: p.piezas
                });
            }
            mostrarToast('En Esperando Refacción', 'ok');
        } else if (acc === 'llego') {
            await updateDoc(doc(db, 'presupuestos', p.id), { estatus: 'Pieza Llegó' });
            if (p.idCita) {
                await updateDoc(doc(db, 'citas', p.idCita), {
                    ...construirPatchCambioEstatus(citaRel, 'Pieza Llegó'),
                    notasRefacciones: p.piezas
                });
            }
            mostrarToast('📦 Pieza Llegó — Visible en Citas', 'ok');
        } else if (acc === 'rechazar') {
            const { value: motivo } = await window.Swal.fire({
                title: 'Registrar Venta Perdida',
                input: 'select',
                inputOptions: Object.fromEntries(MOTIVOS_VENTA_PERDIDA.map(m => [m, m])),
                showCancelButton: true,
                confirmButtonText: 'Guardar VP',
                cancelButtonText: 'Cancelar'
            });
            if (!motivo) return;
            await updateDoc(doc(db, 'presupuestos', p.id), { estatus: 'Rechazado', motivoRechazo: motivo });
            await addDoc(collection(db, 'ventas_perdidas'), {
                idPresupuesto: p.id,
                idCita: p.idCita || '',
                numeroOrden: p.numeroOrden || '',
                marca: p.marca || 'GAC',
                cliente: p.cliente || '',
                telefono: p.telefono || '',
                modelo: p.modelo || '',
                placas: p.placas || 'S/P',
                piezas: p.piezas || '',
                monto: Number(p.monto) || 0,
                motivo,
                seguimiento: 'Sin contacto',
                asesor: usuarioActual,
                fecha: hoyISO(),
                timestamp: new Date().toISOString()
            });
            mostrarToast('Registrado en Ventas Perdidas', 'err');
        }
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo completar la acción en Firebase.', 'error');
    }
}

function renderizarTodo() {
    renderizarKPIs();
    renderizarRecepcion();
    renderizarOrdenes();
    renderizarPresupuestos();
    renderizarVentasPerdidas();
}

suscribirConfigPersonal((cfg) => { configPersonal = cfg; poblarSelectsPersonal(); });
onSnapshot(collection(db, 'citas'), (snap) => {
    todasCitas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderizarTodo();
}, (err) => {
    console.error('Error escuchando citas:', err);
    mostrarToast('Error de conexión con Firebase', 'err');
});
onSnapshot(collection(db, 'presupuestos'), (snap) => {
    todosPresupuestos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderizarKPIs();
    renderizarPresupuestos();
}, (err) => {
    console.error('Error escuchando presupuestos:', err);
});
onSnapshot(collection(db, 'ventas_perdidas'), (snap) => {
    todasVentasPerdidas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderizarVentasPerdidas();
}, (err) => {
    console.error('Error escuchando ventas perdidas:', err);
});

cambiarTab(tabActivo);
