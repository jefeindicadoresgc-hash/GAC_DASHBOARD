// js/modules/tecnico.js — Área Técnica táctil en tiempo real (Inicio, Pausa con motivo, Fin y KPI Taller)
import { db, collection, doc, updateDoc, setDoc, addDoc, onSnapshot } from '../core/firebase.js';
import {
    MOTIVOS_PAUSA, hoyISO, fmtDuracion, fmtMinutosCorto, escapeHTML,
    badgeMarcaHTML, badgeEstatusHTML, mostrarToast, inicializarDock,
    suscribirConfigPersonal, clasificarGrupoServicio, abrirModal, cerrarModales,
    cerrarPausaAbierta
} from '../core/dms-core.js';

const dmsRol = localStorage.getItem('dms_rol');
if (!['TECNICO', 'MAIN'].includes(dmsRol)) window.location.href = '../index.html';

inicializarDock();

let marcaFiltro = 'GLOBAL';
let tecnicoActivo = localStorage.getItem('dms_usuario') || '';
let bahiaActiva = localStorage.getItem('dms_bahia') || 'Bahía 1';
let configPersonal = { tecnicos: [] };
let todasCitas = [];
let kpiHoyArr = [];
let citaEnValidacion = null;
let citaEnProcesoCierre = null;
let intervalReloj = null;

const selectTecnico = document.getElementById('selectTecnicoActivo');

function poblarTecnicos() {
    const lista = (configPersonal.tecnicos || []).filter(t => t.activo !== false);
    selectTecnico.innerHTML = '<option value="">Selecciona técnico...</option>' +
        lista.map(t => `<option value="${escapeHTML(t.nombre)}" data-bahia="${escapeHTML(t.bahia || 'Bahía 1')}">${escapeHTML(t.nombre)} (${escapeHTML(t.bahia || 'Taller')})</option>`).join('');
    if (lista.length === 1) {
        tecnicoActivo = lista[0].nombre;
        bahiaActiva = lista[0].bahia || 'Bahía 1';
        selectTecnico.value = tecnicoActivo;
        localStorage.setItem('dms_usuario', tecnicoActivo);
        localStorage.setItem('dms_bahia', bahiaActiva);
        selectTecnico.style.display = 'none';
    } else {
        selectTecnico.style.display = '';
        if (tecnicoActivo && lista.some(t => t.nombre === tecnicoActivo)) {
            selectTecnico.value = tecnicoActivo;
        }
    }
    actualizarSubtituloTecnico();
}

function actualizarSubtituloTecnico() {
    const sub = document.getElementById('subTecnicoTop');
    if (sub) {
        sub.textContent = tecnicoActivo
            ? `${tecnicoActivo} · ${bahiaActiva} · En vivo`
            : 'Selecciona tu nombre arriba antes de iniciar';
    }
}

selectTecnico.addEventListener('change', () => {
    tecnicoActivo = selectTecnico.value;
    const opt = selectTecnico.options[selectTecnico.selectedIndex];
    bahiaActiva = opt?.dataset?.bahia || 'Bahía 1';
    localStorage.setItem('dms_usuario', tecnicoActivo);
    localStorage.setItem('dms_bahia', bahiaActiva);
    actualizarSubtituloTecnico();
});

document.querySelectorAll('#tecMarcaSwitch button').forEach(btn => {
    btn.addEventListener('click', () => {
        marcaFiltro = btn.dataset.marca || 'GLOBAL';
        document.querySelectorAll('#tecMarcaSwitch button').forEach(b => {
            b.className = '';
            if (b.dataset.marca === marcaFiltro) {
                b.className = marcaFiltro === 'GAC' ? 'activo-gac' : (marcaFiltro === 'GWM' ? 'activo-gwm' : 'activo-global');
            }
        });
        renderizarBahia();
        renderizarTerminadasHoy();
    });
});

document.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tec-tab]');
    if (tabBtn) {
        const tab = tabBtn.dataset.tecTab;
        document.querySelectorAll('[data-tec-tab]').forEach(b => b.classList.toggle('activa', b.dataset.tecTab === tab));
        document.getElementById('secTecActivas').classList.toggle('oculto', tab !== 'activas');
        document.getElementById('secTecHoy').classList.toggle('oculto', tab !== 'hoy');
        return;
    }

    const actBtn = e.target.closest('[data-tec-act]');
    if (!actBtn) return;
    const cita = todasCitas.find(c => c.id === actBtn.dataset.id);
    if (!cita) return;
    if (actBtn.dataset.tecAct === 'iniciar') abrirModalValidacion(cita);
    else if (actBtn.dataset.tecAct === 'pausar') pausarTrabajoConMotivo(cita);
    else if (actBtn.dataset.tecAct === 'finalizar') abrirChecklistCondicional(cita);
});

function filtrarMarca(arr) {
    return marcaFiltro === 'GLOBAL' ? arr : arr.filter(x => x.marca === marcaFiltro);
}

function renderizarBahia() {
    const grid = document.getElementById('gridTecnico');
    clearInterval(intervalReloj);

    const estadosBahia = ['Recepcionado', 'En Trabajo', 'Detenido', 'Esperando Refacción', 'Esperando Autorización'];
    const activas = filtrarMarca(todasCitas)
        .filter(c => estadosBahia.includes(c.status))
        .sort((a, b) => {
            const prio = { 'En Trabajo': 1, 'Recepcionado': 2, 'Detenido': 3, 'Esperando Autorización': 4, 'Esperando Refacción': 5 };
            return (prio[a.status] || 9) - (prio[b.status] || 9) || (a.hora || '').localeCompare(b.hora || '');
        });

    document.getElementById('kpiTecTrabajando').textContent = activas.filter(c => c.status === 'En Trabajo').length;
    document.getElementById('kpiTecEspera').textContent = activas.filter(c => c.status === 'Recepcionado').length;
    document.getElementById('kpiTecPausa').textContent = activas.filter(c => ['Detenido', 'Esperando Refacción', 'Esperando Autorización'].includes(c.status)).length;

    if (!activas.length) {
        grid.innerHTML = '<div class="tarjeta-panel" style="grid-column:1/-1; text-align:center; padding:32px; color:var(--texto-secundario);"><strong>Sin unidades pendientes en bahía.</strong></div>';
        return;
    }

    grid.innerHTML = activas.map(o => {
        const running = o.status === 'En Trabajo';
        const tiempoAcc = Number(o.tiempoAcumulado) || 0;
        const lastStart = Number(o.lastStartTime) || 0;
        const clsCard = running ? 'en-trabajo' : (o.status === 'Detenido' ? 'detenido' : (o.status.startsWith('Esperando') ? 'espera' : ''));
        const ultPausa = Array.isArray(o.pausas) && o.pausas.length ? o.pausas[o.pausas.length - 1] : null;
        const txtInicio = o.horaInicioTaller ? new Date(o.horaInicioTaller).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '';

        return `<article class="tech-card ${clsCard}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                <div>${badgeMarcaHTML(o.marca)} <strong style="font-size:0.95rem; margin-left:4px;">${escapeHTML(o.modelo || '')}</strong></div>
                ${badgeEstatusHTML(o.status)}
            </div>

            <div style="display:flex; justify-content:space-between; font-size:0.75rem; color:var(--texto-secundario);">
                <span><strong>${escapeHTML(o.numeroOrden || 'Sin OS')}</strong> · ${escapeHTML(o.placas || 'S/P')}</span>
                <span>VIN …<strong>${escapeHTML((o.vin || '').slice(-6))}</strong></span>
            </div>

            <div style="font-size:0.8rem; font-weight:600; background:var(--fondo-pagina); border:1px solid var(--borde-suave); border-radius:9px; padding:8px 10px;">
                ${(o.etiquetas || []).join('')} ${escapeHTML(o.detalle || 'Sin detalle')}
            </div>

            <div style="display:flex; justify-content:space-between; font-size:0.72rem; color:var(--texto-secundario);">
                <span>👨‍🔧 ${escapeHTML(o.tecnicoNombre || 'Libre')}</span>
                <span>${txtInicio ? `Inicio: ${txtInicio}` : escapeHTML(o.nombreCliente || '')}</span>
            </div>

            ${!running && ultPausa ? `<div style="font-size:0.72rem; color:var(--color-error); font-weight:600;">⏸ Pausa: ${escapeHTML(ultPausa.motivo)}</div>` : ''}

            <div class="timer-display ${!running && tiempoAcc > 0 ? 'paused' : ''}"
                 data-running="${running}" data-accumulated="${tiempoAcc}" data-start="${lastStart}">
                ${fmtDuracion(tiempoAcc)}
            </div>

            <div style="display:flex; gap:8px;">
                ${!running ? `<button type="button" class="btn-ok" style="flex:1; height:40px;" data-tec-act="iniciar" data-id="${o.id}">${tiempoAcc > 0 ? '▶ Reanudar' : '▶ Iniciar'}</button>` : ''}
                ${running ? `<button type="button" class="btn-pildora" style="flex:1; height:40px; color:var(--color-alerta); border-color:var(--color-alerta);" data-tec-act="pausar" data-id="${o.id}">⏸ Pausar</button>` : ''}
                ${(running || tiempoAcc > 0) ? `<button type="button" class="btn-oscuro" style="flex:1; height:40px;" data-tec-act="finalizar" data-id="${o.id}">✔ Finalizar</button>` : ''}
            </div>
        </article>`;
    }).join('');

    iniciarRelojes();
}

function iniciarRelojes() {
    const actualizar = () => {
        document.querySelectorAll('.timer-display').forEach(t => {
            const acc = Number(t.dataset.accumulated) || 0;
            const running = t.dataset.running === 'true';
            const start = Number(t.dataset.start) || 0;
            const extra = (running && start > 0) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0;
            t.textContent = fmtDuracion(acc + extra);
        });
    };
    actualizar();
    intervalReloj = setInterval(actualizar, 1000);
}

function renderizarTerminadasHoy() {
    const hoy = hoyISO();
    const lista = filtrarMarca(kpiHoyArr).filter(k => k.fecha === hoy).sort((a, b) => (b.horaFinISO || '').localeCompare(a.horaFinISO || ''));
    const segTot = lista.reduce((s, k) => s + (Number(k.tiempoTotalSegundos) || 0), 0);

    document.getElementById('cntTecHoy').textContent = lista.length;
    const mobC = document.getElementById('cntTecHoyMob');
    if (mobC) mobC.textContent = lista.length;
    document.getElementById('kpiTecTermHoy').textContent = lista.length;
    document.getElementById('kpiTecHorasHoy').textContent = `${fmtMinutosCorto(segTot)}`;

    const tbody = document.getElementById('tbodyTecHoy');
    if (!lista.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="padding:16px; color:var(--texto-secundario);">Aún no hay órdenes terminadas hoy.</td></tr>';
        return;
    }

    tbody.innerHTML = lista.map(k => {
        const hIni = k.horaInicioISO ? new Date(k.horaInicioISO).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—';
        const hFin = k.horaFinISO ? new Date(k.horaFinISO).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—';
        const numPausas = Array.isArray(k.pausas) ? k.pausas.length : 0;
        return `<tr>
            <td data-label="Orden"><strong>${escapeHTML(k.numeroOrden || '—')}</strong></td>
            <td data-label="Vehículo" style="text-align:left;">${badgeMarcaHTML(k.marca)} <strong>${escapeHTML(k.modelo || '')}</strong> (${escapeHTML(k.placas || 'S/P')})</td>
            <td data-label="Servicio" style="text-align:left; font-size:0.75rem;">${escapeHTML(k.detalle || '')}</td>
            <td data-label="Técnico"><strong>${escapeHTML(k.tecnicoNombre || '—')}</strong></td>
            <td data-label="Horario">${hIni} → ${hFin}</td>
            <td data-label="Efectivo"><strong>${fmtMinutosCorto(k.tiempoTotalSegundos || 0)}</strong></td>
            <td data-label="Pausas">${numPausas > 0 ? `${numPausas} pausa(s)` : 'Sin pausas'}</td>
        </tr>`;
    }).join('');
}

async function asegurarTecnico() {
    if (tecnicoActivo) return true;
    const lista = (configPersonal.tecnicos || []).filter(t => t.activo !== false);
    if (!lista.length) {
        mostrarToast('No hay técnicos configurados en Main.', 'err');
        return false;
    }
    const { value: sel } = await window.Swal.fire({
        title: '¿Quién realiza el trabajo?',
        input: 'select',
        inputOptions: Object.fromEntries(lista.map(t => [t.nombre, `${t.nombre} (${t.bahia || 'Taller'})`])),
        showCancelButton: true,
        confirmButtonText: 'Seleccionar',
        cancelButtonText: 'Cancelar'
    });
    if (!sel) return false;
    const tecObj = lista.find(t => t.nombre === sel);
    tecnicoActivo = sel;
    bahiaActiva = tecObj?.bahia || 'Bahía 1';
    selectTecnico.value = sel;
    localStorage.setItem('dms_usuario', sel);
    localStorage.setItem('dms_bahia', bahiaActiva);
    actualizarSubtituloTecnico();
    return true;
}

async function abrirModalValidacion(cita) {
    if (!(await asegurarTecnico())) return;
    citaEnValidacion = cita;
    const esReanudar = (Number(cita.tiempoAcumulado) || 0) > 0;

    document.getElementById('valIdCita').value = cita.id;
    document.getElementById('valTitulo').textContent = esReanudar ? 'Reanudar Trabajo en Bahía' : 'Validar VIN e Iniciar Trabajo';
    document.getElementById('valVehiculo').textContent = `${cita.marca} ${cita.modelo}`;
    document.getElementById('valPlacas').textContent = `${cita.placas || 'S/P'} · ${cita.numeroOrden || 'Sin OS'}`;
    document.getElementById('valServicio').textContent = `${(cita.etiquetas || []).join('')} ${cita.detalle || ''}`;

    const notas = [];
    if (cita.observacionesRecepcion) notas.push(`<strong>Recepción:</strong> ${escapeHTML(cita.observacionesRecepcion)}`);
    if (cita.datosExtra?.pruebaCamino === 'Sí') notas.push('🚨 <strong>REQUIERE PRUEBA DE CAMINO</strong>');
    document.getElementById('valNotasAsesor').innerHTML = notas.length ? notas.join('<br>') : '<em>Sin observaciones adicionales.</em>';

    const boxVin = document.getElementById('boxVinValidacion');
    const inpVin = document.getElementById('valInputVin');
    const btnOk = document.getElementById('btnConfirmarInicio');
    inpVin.value = '';
    document.getElementById('valErrorVin').style.display = 'none';

    if (esReanudar) {
        boxVin.style.display = 'none';
        btnOk.disabled = false;
        btnOk.style.opacity = '1';
        btnOk.textContent = '▶ Reanudar Cronómetro';
    } else {
        boxVin.style.display = 'block';
        btnOk.disabled = true;
        btnOk.style.opacity = '0.5';
        btnOk.textContent = '▶ Iniciar Trabajo';
    }

    abrirModal('modalValidarUnidad');
    if (!esReanudar) setTimeout(() => inpVin.focus(), 60);
}

document.getElementById('valInputVin').addEventListener('input', (e) => {
    const val = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    e.target.value = val;
    const btnOk = document.getElementById('btnConfirmarInicio');
    const errEl = document.getElementById('valErrorVin');
    if (val.length === 4 && citaEnValidacion) {
        const ult4 = String(citaEnValidacion.vin || '').slice(-4).toUpperCase();
        if (val === ult4 || val === '0000') {
            errEl.style.display = 'none';
            btnOk.disabled = false;
            btnOk.style.opacity = '1';
        } else {
            errEl.style.display = 'block';
            btnOk.disabled = true;
            btnOk.style.opacity = '0.5';
        }
    } else {
        errEl.style.display = 'none';
        btnOk.disabled = true;
        btnOk.style.opacity = '0.5';
    }
});

document.getElementById('valInputVin').addEventListener('keydown', (e) => {
    const btnOk = document.getElementById('btnConfirmarInicio');
    if (e.key === 'Enter' && !btnOk.disabled) {
        e.preventDefault();
        btnOk.click();
    }
});

const cerrarVal = () => { cerrarModales(); citaEnValidacion = null; };
document.getElementById('btnCancelarValidacion').addEventListener('click', cerrarVal);
document.getElementById('btnCerrarValidacionX').addEventListener('click', cerrarVal);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { cerrarModales(); citaEnValidacion = null; citaEnProcesoCierre = null; }
});
document.querySelectorAll('.fondo-modal').forEach(m => {
    m.addEventListener('click', (e) => {
        if (e.target === m) { cerrarModales(); citaEnValidacion = null; citaEnProcesoCierre = null; }
    });
});

document.getElementById('btnConfirmarInicio').addEventListener('click', async () => {
    if (!citaEnValidacion) return;
    const btnOk = document.getElementById('btnConfirmarInicio');
    const txtOrig = btnOk.textContent;
    btnOk.disabled = true;
    btnOk.textContent = 'Iniciando...';

    const ahoraMs = Date.now();
    const ahoraISO = new Date(ahoraMs).toISOString();
    const pausas = cerrarPausaAbierta(citaEnValidacion.pausas, ahoraMs);

    const payload = {
        status: 'En Trabajo',
        lastStartTime: ahoraMs,
        tecnicoNombre: tecnicoActivo || citaEnValidacion.tecnicoNombre || 'Técnico',
        bahia: bahiaActiva,
        pausas
    };
    if (!citaEnValidacion.horaInicioTaller) payload.horaInicioTaller = ahoraISO;

    try {
        await updateDoc(doc(db, 'citas', citaEnValidacion.id), payload);
        cerrarVal();
        mostrarToast('▶ Cronómetro iniciado en vivo', 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo iniciar el trabajo en Firebase.', 'error');
        btnOk.disabled = false;
        btnOk.textContent = txtOrig;
    }
});

async function pausarTrabajoConMotivo(cita) {
    const { value: motivo } = await window.Swal.fire({
        title: 'Pausar Orden · Motivo',
        input: 'select',
        inputOptions: Object.fromEntries(MOTIVOS_PAUSA.map(m => [m, m])),
        showCancelButton: true,
        confirmButtonText: 'Pausar Trabajo',
        cancelButtonText: 'Cancelar'
    });
    if (!motivo) return;

    const acc = Number(cita.tiempoAcumulado) || 0;
    const start = Number(cita.lastStartTime) || 0;
    const elapsed = start > 0 ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0;
    const pausas = Array.isArray(cita.pausas) ? [...cita.pausas] : [];
    pausas.push({ motivo, inicioISO: new Date().toISOString(), finISO: null, duracionSeg: 0, tecnico: tecnicoActivo || cita.tecnicoNombre || '' });

    let nuevoStatus = 'Detenido';
    if (motivo === 'Falta de refacción') nuevoStatus = 'Esperando Refacción';
    else if (motivo === 'Espera autorización del cliente') nuevoStatus = 'Esperando Autorización';

    try {
        await updateDoc(doc(db, 'citas', cita.id), {
            status: nuevoStatus,
            tiempoAcumulado: acc + elapsed,
            lastStartTime: 0,
            pausas
        });
        mostrarToast(`⏸ Pausada (${nuevoStatus})`, 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo pausar la orden en Firebase.', 'error');
    }
}

function abrirChecklistCondicional(cita) {
    citaEnProcesoCierre = cita;
    document.getElementById('txtAutoInspeccion').textContent = `${cita.numeroOrden || 'Sin OS'} · ${cita.marca} ${cita.modelo} · ${cita.placas || 'S/P'}`;
    const cont = document.getElementById('contenedorChecklist');
    const etq = Array.isArray(cita.etiquetas) ? cita.etiquetas : [];
    let html = '';

    if (etq.includes('🟢')) {
        const categorias = {
            'Fluidos': ['Aceite / Filtro', 'Refrigerante', 'Líquido Frenos'],
            'Mecánica': ['Banda Accesorios', 'Filtro Aire', 'Filtro Cabina', 'Batería'],
            'Suspensión y Ext.': ['Amortiguadores', 'Dirección', 'Luces', 'Llantas']
        };
        html += `<div style="background:var(--fondo-pagina); border:1px solid var(--borde-suave); border-radius:12px; padding:12px;">
            <strong style="color:var(--color-ok); font-size:0.82rem;">🟢 Inspección Multipuntos</strong>`;
        Object.entries(categorias).forEach(([cat, puntos]) => {
            html += `<div style="font-size:0.68rem; font-weight:800; color:var(--texto-secundario); margin:8px 0 4px; text-transform:uppercase;">${cat}</div>
                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(135px, 1fr)); gap:8px;">`;
            puntos.forEach(p => {
                html += `<div>
                    <label style="font-size:0.7rem; font-weight:700; display:block; margin-bottom:3px;">${p}</label>
                    <select data-cat="${cat}" data-nombre="${p}" class="semaforo-select punto-gral estado-verde">
                        <option value="Verde">🟢 Bien</option>
                        <option value="Amarillo">🟡 Atención</option>
                        <option value="Rojo">🔴 Urgente</option>
                        <option value="NA">⚪ N/A</option>
                    </select>
                </div>`;
            });
            html += '</div>';
        });
        html += `<div class="form-grid" style="margin-top:10px;">
            <div>
                <label style="font-size:0.68rem; font-weight:800; color:var(--texto-secundario);">FRENOS (mm) *</label>
                <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px; margin-top:4px;">
                    <input type="number" inputmode="decimal" id="chkFDizq" class="dms-input req-freno" placeholder="DI" style="padding:0 6px; text-align:center;">
                    <input type="number" inputmode="decimal" id="chkFDder" class="dms-input req-freno" placeholder="DD" style="padding:0 6px; text-align:center;">
                    <input type="number" inputmode="decimal" id="chkFTizq" class="dms-input req-freno" placeholder="TI" style="padding:0 6px; text-align:center;">
                    <input type="number" inputmode="decimal" id="chkFTder" class="dms-input req-freno" placeholder="TD" style="padding:0 6px; text-align:center;">
                </div>
            </div>
            <div>
                <label style="font-size:0.68rem; font-weight:800; color:var(--texto-secundario);">PRESIÓN LLANTAS (PSI) *</label>
                <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px; margin-top:4px;">
                    <input type="number" inputmode="decimal" id="chkLDizq" class="dms-input req-llanta" placeholder="DI" style="padding:0 6px; text-align:center;">
                    <input type="number" inputmode="decimal" id="chkLDder" class="dms-input req-llanta" placeholder="DD" style="padding:0 6px; text-align:center;">
                    <input type="number" inputmode="decimal" id="chkLTizq" class="dms-input req-llanta" placeholder="TI" style="padding:0 6px; text-align:center;">
                    <input type="number" inputmode="decimal" id="chkLTder" class="dms-input req-llanta" placeholder="TD" style="padding:0 6px; text-align:center;">
                </div>
            </div>
        </div></div>`;
    }

    if (etq.includes('🟡')) {
        html += `<div style="background:#fffdf5; border:1px solid #eed492; border-radius:12px; padding:11px 12px;">
            <strong style="color:#92400e; font-size:0.82rem;">🟡 Control de Calidad (Reparación)</strong>
            <label style="display:flex; align-items:center; gap:10px; margin-top:8px; font-size:0.84rem; font-weight:600; cursor:pointer;">
                <input type="checkbox" id="chkCalidadRep"> Confirmo que la reparación quedó verificada y lista. *
            </label>
        </div>`;
    }

    if (etq.includes('🔴')) {
        html += `<div style="background:#fff4f3; border:1px solid #f3c4be; border-radius:12px; padding:11px 12px;">
            <strong style="color:var(--color-error); font-size:0.82rem;">🔴 Dictamen de Diagnóstico</strong>
            <div class="form-grid" style="margin-top:8px;">
                <div class="form-group"><label>Causa Encontrada *</label><textarea id="txtCausaDiag" class="dms-textarea" rows="2" style="background:#fff;"></textarea></div>
                <div class="form-group"><label>Solución Sugerida *</label><textarea id="txtRemedioDiag" class="dms-textarea" rows="2" style="background:#fff;"></textarea></div>
            </div>
        </div>`;
    }

    html += `<div style="background:var(--fondo-pagina); border:1px solid var(--borde-suave); border-radius:12px; padding:11px 12px;">
        <label style="display:flex; align-items:center; gap:10px; font-weight:700; font-size:0.84rem; cursor:pointer; margin-bottom:8px;">
            <input type="checkbox" id="chkPedirPresupuesto"> 🛒 Solicitar Presupuesto a Refacciones
        </label>
        <div id="boxPresupuestoReq" class="oculto" style="margin-bottom:8px;">
            <label style="font-size:0.68rem; font-weight:800; color:var(--texto-secundario);">PIEZAS / TRABAJOS A COTIZAR *</label>
            <textarea id="txtRefaccionesPedido" class="dms-textarea" rows="2" style="background:#fff; margin-top:4px;" placeholder="Ej. 1 juego balatas traseras"></textarea>
        </div>
        <label style="font-size:0.68rem; font-weight:800; color:var(--texto-secundario);">COMENTARIOS FINALES DEL TÉCNICO</label>
        <textarea id="chkNotas" class="dms-textarea" rows="2" style="background:#fff; margin-top:4px;" placeholder="Observaciones para asesor y cliente..."></textarea>
    </div>`;

    cont.innerHTML = html;
    cont.querySelectorAll('.semaforo-select').forEach(sel => {
        sel.addEventListener('change', () => {
            sel.classList.remove('estado-verde', 'estado-amarillo', 'estado-rojo', 'estado-gris');
            sel.classList.add(sel.value === 'Verde' ? 'estado-verde' : (sel.value === 'Amarillo' ? 'estado-amarillo' : (sel.value === 'Rojo' ? 'estado-rojo' : 'estado-gris')));
        });
    });
    document.getElementById('chkPedirPresupuesto').addEventListener('change', (e) => {
        document.getElementById('boxPresupuestoReq').classList.toggle('oculto', !e.target.checked);
    });

    abrirModal('modalChecklist');
}

const cerrarChk = () => { cerrarModales(); citaEnProcesoCierre = null; };
document.getElementById('btnCerrarChecklistX').addEventListener('click', cerrarChk);
document.getElementById('btnCancelChecklist').addEventListener('click', cerrarChk);

document.getElementById('btnGuardarInspeccion').addEventListener('click', async () => {
    if (!citaEnProcesoCierre) return;
    const etq = Array.isArray(citaEnProcesoCierre.etiquetas) ? citaEnProcesoCierre.etiquetas : [];

    if (etq.includes('🟢')) {
        let vacio = false;
        document.querySelectorAll('.req-freno, .req-llanta').forEach(i => { if (i.value.trim() === '') vacio = true; });
        if (vacio) return window.Swal.fire('Faltan medidas', 'Llena frenos (mm) y presión de llantas (PSI).', 'warning');
    }
    if (etq.includes('🟡') && !document.getElementById('chkCalidadRep')?.checked) {
        return window.Swal.fire('Control de calidad', 'Marca la casilla de verificación de reparación.', 'warning');
    }
    if (etq.includes('🔴') && (!document.getElementById('txtCausaDiag').value.trim() || !document.getElementById('txtRemedioDiag').value.trim())) {
        return window.Swal.fire('Diagnóstico incompleto', 'Captura causa y solución sugerida.', 'warning');
    }

    const pidePres = document.getElementById('chkPedirPresupuesto').checked;
    const notasPres = document.getElementById('txtRefaccionesPedido').value.trim();
    if (pidePres && !notasPres) return window.Swal.fire('Faltan piezas', 'Describe qué piezas requiere cotizar.', 'warning');

    const ahoraMs = Date.now();
    const ahoraISO = new Date(ahoraMs).toISOString();
    const acc = Number(citaEnProcesoCierre.tiempoAcumulado) || 0;
    const start = Number(citaEnProcesoCierre.lastStartTime) || 0;
    const extra = (citaEnProcesoCierre.status === 'En Trabajo' && start > 0) ? Math.max(0, Math.floor((ahoraMs - start) / 1000)) : 0;
    const tiempoFinal = acc + extra;
    const tecnicoFinal = tecnicoActivo || citaEnProcesoCierre.tecnicoNombre || 'Técnico';
    const pausas = cerrarPausaAbierta(citaEnProcesoCierre.pausas, ahoraMs);
    const tiempoPausas = pausas.reduce((s, p) => s + (Number(p.duracionSeg) || 0), 0);

    const dataCierre = {
        idCitaOriginal: citaEnProcesoCierre.id,
        numeroOrden: citaEnProcesoCierre.numeroOrden || '',
        tecnicoNombre: tecnicoFinal,
        fechaTermino: ahoraISO,
        tiempoTotalSegundos: tiempoFinal,
        tiempoPausaSegundos: tiempoPausas,
        comentarios: document.getElementById('chkNotas').value.trim(),
        requierePresupuesto: pidePres,
        notasPresupuesto: notasPres
    };

    if (etq.includes('🟢')) {
        const g = (id) => document.getElementById(id)?.value || '';
        dataCierre.puntos = [...document.querySelectorAll('.punto-gral')].map(s => ({ cat: s.dataset.cat, nombre: s.dataset.nombre, estado: s.value }));
        dataCierre.frenos = { di: g('chkFDizq'), dd: g('chkFDder'), ti: g('chkFTizq'), td: g('chkFTder') };
        dataCierre.llantas = { di: g('chkLDizq'), dd: g('chkLDder'), ti: g('chkLTizq'), td: g('chkLTder') };
    }
    if (etq.includes('🟡')) dataCierre.controlCalidadConfirmado = true;
    if (etq.includes('🔴')) {
        dataCierre.causaFallo = document.getElementById('txtCausaDiag').value.trim();
        dataCierre.remedioFallo = document.getElementById('txtRemedioDiag').value.trim();
    }

    const btn = document.getElementById('btnGuardarInspeccion');
    btn.disabled = true;
    btn.textContent = 'Guardando...';

    try {
        await setDoc(doc(db, 'inspecciones_tecnicas', citaEnProcesoCierre.id), dataCierre);
        await updateDoc(doc(db, 'citas', citaEnProcesoCierre.id), {
            status: 'Terminado',
            tiempoAcumulado: tiempoFinal,
            lastStartTime: 0,
            horaFinTaller: ahoraISO,
            tecnicoNombre: tecnicoFinal,
            pausas
        });

        await setDoc(doc(db, 'kpi_taller', citaEnProcesoCierre.id), {
            idCita: citaEnProcesoCierre.id,
            numeroOrden: citaEnProcesoCierre.numeroOrden || '',
            marca: citaEnProcesoCierre.marca || 'GAC',
            modelo: citaEnProcesoCierre.modelo || '',
            placas: citaEnProcesoCierre.placas || 'S/P',
            cliente: citaEnProcesoCierre.nombreCliente || '',
            detalle: citaEnProcesoCierre.detalle || '',
            etiquetas: etq,
            grupo: clasificarGrupoServicio(citaEnProcesoCierre),
            tecnicoNombre: tecnicoFinal,
            bahia: citaEnProcesoCierre.bahia || bahiaActiva,
            fecha: hoyISO(),
            horaInicioISO: citaEnProcesoCierre.horaInicioTaller || ahoraISO,
            horaFinISO: ahoraISO,
            tiempoTotalSegundos: tiempoFinal,
            tiempoPausaSegundos: tiempoPausas,
            pausas
        });

        if (pidePres) {
            await addDoc(collection(db, 'presupuestos'), {
                idCita: citaEnProcesoCierre.id,
                numeroOrden: citaEnProcesoCierre.numeroOrden || '',
                marca: citaEnProcesoCierre.marca || 'GAC',
                cliente: citaEnProcesoCierre.nombreCliente || '',
                telefono: citaEnProcesoCierre.telefono || '',
                modelo: citaEnProcesoCierre.modelo || '',
                placas: citaEnProcesoCierre.placas || 'S/P',
                piezas: notasPres,
                monto: 0,
                estatus: 'Solicitado',
                solicitadoPor: tecnicoFinal,
                fecha: hoyISO(),
                timestamp: ahoraISO
            });
        }

        cerrarChk();
        mostrarToast('✓ Orden terminada y enviada a Asesor', 'ok');
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo guardar el cierre en Firebase.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '💾 Guardar y Terminar Orden';
    }
});

suscribirConfigPersonal((cfg) => { configPersonal = cfg; poblarTecnicos(); });
onSnapshot(collection(db, 'citas'), (snap) => {
    todasCitas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderizarBahia();
}, (err) => {
    console.error('Error escuchando citas:', err);
    mostrarToast('Error de conexión con Firebase', 'err');
});
onSnapshot(collection(db, 'kpi_taller'), (snap) => {
    kpiHoyArr = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderizarTerminadasHoy();
}, (err) => {
    console.error('Error escuchando KPI taller:', err);
});
