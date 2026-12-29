// js/modules/citas.js — Control de Citas BDC (Lun-Sáb, Móvil-First, Pre-picking, Rescate y Pieza Llegó)
import { db, collection, addDoc, doc, updateDoc, onSnapshot } from '../core/firebase.js';
import { abrirModalEditarCita } from '../core/editar-cita.js';
import {
    catalogoServicios, obtenerPrecioServicio, obtenerPreciosServicio,
    obtenerKmsModelo, obtenerPaquetesMarca, obtenerPaqueteDefault, nombrePaqueteServicio
} from '../core/catalogo.js';
import {
    hoyISO, proximoDiaLaboralISO, horariosParaFecha, diffDiasCalendario, escapeHTML, mxnFormat,
    fmtFechaCorta, fmtFechaLarga, esHoraConfirmacion3PM, badgeMarcaHTML, badgeEstatusHTML,
    badgeConfirmacionHTML, generarSpeechConfirmacion, mostrarToast, inicializarDock,
    suscribirConfigPersonal, parseISOFecha, sanitizarTelefono, construirUrlWhatsApp
} from '../core/dms-core.js';

const dmsRol = localStorage.getItem('dms_rol');
if (!['CITAS', 'MAIN'].includes(dmsRol)) window.location.href = '../index.html';

let marcaFiltro = localStorage.getItem('dms_marca') || 'GLOBAL';
let todasLasCitas = [];
let configPersonal = { asesores: [], tecnicos: [] };
suscribirConfigPersonal((cfg) => { configPersonal = cfg; });
let prepModoDia = 'hoy';
let fechaAgendaActiva = hoyISO();
let fechaPrepManual = '';

inicializarDock();

const uiFechaSub = document.getElementById('uiFechaSub');
if (uiFechaSub) {
    const fHoy = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    uiFechaSub.textContent = `Lunes a Sábado · ${fHoy}`;
}

const selectMarcaCita = document.getElementById('marcaCita');
const selectModelo = document.getElementById('modeloVehiculo');
const selectKm = document.getElementById('kmServicio');
const chkMant = document.getElementById('chkMant');
const chkRep = document.getElementById('chkRep');
const chkDiag = document.getElementById('chkDiag');
const chkGarantia = document.getElementById('chkGarantia');
const boxKm = document.getElementById('boxKm');
const boxPaquete = document.getElementById('boxPaquete');
const pkgGrid = document.getElementById('pkgGrid');
const boxDiag = document.getElementById('boxDiag');
const displayPrecio = document.getElementById('precioEstimadoDisplay');
let paqueteSeleccionado = obtenerPaqueteDefault('GAC') || 'paquete2';

function poblarKmsModelo(marca, modelo) {
    const prev = selectKm.value;
    const lista = obtenerKmsModelo(marca, modelo);
    selectKm.innerHTML = '<option value="">Seleccione kilometraje...</option>';
    lista.forEach(item => selectKm.appendChild(new Option(item.etiqueta, item.km)));
    if (prev && lista.some(item => String(item.km) === String(prev))) {
        selectKm.value = prev;
    }
}

function poblarCatalogoMarca(marca) {
    const m = catalogoServicios[marca] ? marca : 'GAC';
    selectModelo.innerHTML = '<option value="">Seleccione modelo...</option>';
    catalogoServicios[m].modelos.forEach(mod => selectModelo.appendChild(new Option(mod, mod)));
    paqueteSeleccionado = obtenerPaqueteDefault(m) || 'paquete2';
    poblarKmsModelo(m, '');
    evaluarFormulario();
}

function aplicarFiltroMarcaUI() {
    document.querySelectorAll('#citasMarcaSwitch button').forEach(btn => {
        const m = btn.dataset.marca;
        btn.className = '';
        if (m === marcaFiltro) {
            btn.className = m === 'GAC' ? 'activo-gac' : (m === 'GWM' ? 'activo-gwm' : 'activo-global');
        }
    });
    if (marcaFiltro === 'GAC' || marcaFiltro === 'GWM') {
        selectMarcaCita.value = marcaFiltro;
        poblarCatalogoMarca(marcaFiltro);
    }
    const tit = document.getElementById('uiBrandName');
    if (tit) tit.textContent = marcaFiltro === 'GLOBAL' ? 'Control de Citas · GAC & GWM' : `Control de Citas · ${marcaFiltro}`;
}

document.querySelectorAll('#citasMarcaSwitch button').forEach(btn => {
    btn.addEventListener('click', () => {
        marcaFiltro = btn.dataset.marca || 'GLOBAL';
        aplicarFiltroMarcaUI();
        renderizarTodoCitas();
    });
});

selectMarcaCita.addEventListener('change', () => poblarCatalogoMarca(selectMarcaCita.value));
selectModelo.addEventListener('change', () => {
    poblarKmsModelo(selectMarcaCita.value, selectModelo.value);
    evaluarFormulario();
});
poblarCatalogoMarca(marcaFiltro === 'GWM' ? 'GWM' : 'GAC');
aplicarFiltroMarcaUI();

function evaluarFormulario() {
    const isMant = chkMant.checked;
    const isRep = chkRep.checked;
    const isDiag = chkDiag.checked;
    const isGar = chkGarantia.checked;
    const marca = selectMarcaCita.value;
    const modelo = selectModelo.value;
    const km = parseInt(selectKm.value, 10) || 0;
    const paquetes = obtenerPaquetesMarca(marca);

    boxKm.classList.toggle('oculto', !isMant);
    selectKm.required = isMant;

    const pideDesc = isRep || isDiag || isGar;
    boxDiag.classList.toggle('oculto', !pideDesc);
    document.getElementById('descDiagnostico').required = pideDesc;

    const preciosObj = (isMant && modelo && km) ? obtenerPreciosServicio(marca, modelo, km) : null;
    const mostrarPaquetes = isMant && paquetes.length > 1 && preciosObj && preciosObj.paquete1 != null && preciosObj.paquete2 != null;
    if (boxPaquete) boxPaquete.classList.toggle('oculto', !mostrarPaquetes);

    if (pkgGrid) {
        if (mostrarPaquetes) {
            if (!paquetes.some(pq => pq.id === paqueteSeleccionado)) {
                paqueteSeleccionado = obtenerPaqueteDefault(marca) || paquetes[paquetes.length - 1].id;
            }
            pkgGrid.innerHTML = paquetes.map(pq => {
                const activo = pq.id === paqueteSeleccionado;
                const val = Number(preciosObj[pq.id]) || 0;
                return `<button type="button" class="pkg-card ${activo ? 'activa' : ''}" data-pkg="${pq.id}">
                    <span class="pkg-top"><span>${escapeHTML(pq.nombre)}</span><span>${activo ? '✓' : ''}</span></span>
                    <span class="pkg-price">${mxnFormat.format(val)}</span>
                </button>`;
            }).join('');
        } else {
            pkgGrid.innerHTML = '';
        }
    }

    let precioBase = 0;
    if (isMant && modelo && km) {
        precioBase = obtenerPrecioServicio(marca, modelo, km, paqueteSeleccionado);
    }

    if (!isMant && !pideDesc) {
        displayPrecio.style.display = 'none';
        return;
    }
    const lblPaq = mostrarPaquetes ? ` (${escapeHTML(nombrePaqueteServicio(marca, paqueteSeleccionado))})` : '';
    displayPrecio.style.display = 'block';
    if (isGar && !isMant) {
        displayPrecio.innerHTML = 'Costo Estimado: <strong>Garantía ($0 sujeto a dictamen)</strong>';
    } else if (precioBase > 0 && pideDesc) {
        displayPrecio.innerHTML = `Costo Estimado${lblPaq}: <strong>${mxnFormat.format(precioBase)} + Revisión</strong>`;
    } else if (precioBase > 0) {
        displayPrecio.innerHTML = `Costo Estimado${lblPaq}: <strong>${mxnFormat.format(precioBase)} MXN</strong>`;
    } else {
        displayPrecio.innerHTML = 'Costo Estimado: <strong>Por definir en revisión técnica</strong>';
    }
}
[chkMant, chkRep, chkDiag, chkGarantia, selectKm].forEach(el => el.addEventListener('change', evaluarFormulario));
pkgGrid?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-pkg]');
    if (!btn) return;
    paqueteSeleccionado = btn.dataset.pkg;
    evaluarFormulario();
});

document.getElementById('requiereFactura').addEventListener('change', (e) => {
    const si = e.target.value === 'Sí';
    document.getElementById('boxFacturacion').classList.toggle('oculto', !si);
    const ta = document.getElementById('datosFacturacion');
    ta.required = si;
    if (!si) ta.value = '';
});

function mapaHorasOcupadas(dateStr, excluirId = '') {
    const mapa = new Map();
    todasLasCitas
        .filter(c => c.id !== excluirId && c.fecha === dateStr && c.status !== 'No Show' && c.status !== 'Cancelada')
        .forEach(c => { if (c.hora) mapa.set(c.hora, c.marca || 'Taller'); });
    return mapa;
}

function poblarHorasDisponibles(dateStr) {
    const selectHora = document.getElementById('horaCita');
    const slots = horariosParaFecha(dateStr);
    if (!slots.length) {
        selectHora.innerHTML = '<option value="">Domingo cerrado</option>';
        return;
    }

    const ocupadas = mapaHorasOcupadas(dateStr);
    const ahora = new Date();
    const esHoy = dateStr === hoyISO();
    const horaActualStr = `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;

    selectHora.innerHTML = '<option value="">Seleccione hora...</option>';
    slots.forEach(hora => {
        const opt = document.createElement('option');
        opt.value = hora;
        const marcaOcup = ocupadas.get(hora);
        if (esHoy && hora <= horaActualStr) {
            opt.textContent = `${hora} — Pasada`;
            opt.disabled = true;
        } else if (marcaOcup) {
            opt.textContent = `${hora} — Ocupado (${marcaOcup})`;
            opt.disabled = true;
        } else {
            opt.textContent = `${hora} — Disponible`;
        }
        selectHora.appendChild(opt);
    });
}

function initDatePicker(selector, opts = {}) {
    const el = document.querySelector(selector);
    if (!el) return { setDate: () => {}, clear: () => {} };
    if (typeof window.flatpickr === 'function') {
        return window.flatpickr(el, opts);
    }
    el.type = 'date';
    if (opts.minDate === 'today') el.min = hoyISO();
    if (opts.defaultDate) el.value = opts.defaultDate;
    el.addEventListener('change', () => opts.onChange?.([], el.value));
    return {
        setDate: (val) => { el.value = val || ''; },
        clear: () => { el.value = ''; }
    };
}

const fpCita = initDatePicker('#fechaCita', {
    locale: 'es',
    minDate: 'today',
    disable: [(date) => date.getDay() === 0],
    onChange: (_, dateStr) => poblarHorasDisponibles(dateStr)
});

const fpAgenda = initDatePicker('#filtroAgendaFecha', {
    locale: 'es',
    defaultDate: hoyISO(),
    onChange: (_, dateStr) => {
        fechaAgendaActiva = dateStr || hoyISO();
        renderizarAgendaDerecha();
    }
});

initDatePicker('#prepFechaManual', {
    locale: 'es',
    onChange: (_, dateStr) => {
        if (!dateStr) return;
        prepModoDia = 'manual';
        fechaPrepManual = dateStr;
        document.querySelectorAll('[data-prep-dia]').forEach(b => b.classList.remove('activa'));
        renderizarPrepickingTabla();
    }
});

// Contador en vivo de 17 caracteres de VIN y sanitización de teléfonos en móvil
const inpVinCita = document.getElementById('vin');
const lblVinCount = document.getElementById('vinContador');
if (inpVinCita) {
    inpVinCita.addEventListener('input', () => {
        const limpio = inpVinCita.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 17);
        if (inpVinCita.value !== limpio) inpVinCita.value = limpio;
        if (lblVinCount) {
            lblVinCount.textContent = `${limpio.length}/17`;
            lblVinCount.style.color = limpio.length === 17 ? 'var(--color-ok)' : 'var(--texto-secundario)';
        }
    });
}
['telefono', 'telefonoAlt'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
        const limpio = sanitizarTelefono(el.value);
        if (el.value !== limpio) el.value = limpio;
    });
});

let ultimaAccionSubmit = 'btnGuardarPDF';
document.getElementById('btnGuardarPDF')?.addEventListener('click', () => { ultimaAccionSubmit = 'btnGuardarPDF'; });
document.getElementById('btnGuardarWA')?.addEventListener('click', () => { ultimaAccionSubmit = 'btnGuardarWA'; });

document.getElementById('btnAgendaHoy')?.addEventListener('click', () => {
    fechaAgendaActiva = hoyISO();
    fpAgenda.setDate(fechaAgendaActiva, false);
    renderizarAgendaDerecha();
});
document.getElementById('btnAgendaManana')?.addEventListener('click', () => {
    fechaAgendaActiva = proximoDiaLaboralISO();
    fpAgenda.setDate(fechaAgendaActiva, false);
    renderizarAgendaDerecha();
});

function cambiarVista(vista) {
    ['agenda', 'confirmar', 'prepiking', 'rescate'].forEach(v => {
        document.getElementById(`vista-${v}`)?.classList.toggle('oculto', v !== vista);
    });
    document.querySelectorAll('[data-vista]').forEach(el => {
        el.classList.toggle('activa', el.dataset.vista === vista);
    });
    renderizarTodoCitas();
}

document.addEventListener('click', (e) => {
    const btnVista = e.target.closest('[data-vista]');
    if (btnVista && btnVista.dataset.vista) {
        cambiarVista(btnVista.dataset.vista);
        return;
    }
    const btnPrepDia = e.target.closest('[data-prep-dia]');
    if (btnPrepDia) {
        prepModoDia = btnPrepDia.dataset.prepDia;
        document.querySelectorAll('[data-prep-dia]').forEach(b => b.classList.toggle('activa', b === btnPrepDia));
        document.getElementById('prepFechaManual').value = '';
        renderizarPrepickingTabla();
    }
});

document.getElementById('prepBuscar')?.addEventListener('input', renderizarPrepickingTabla);

document.getElementById('citaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!chkMant.checked && !chkRep.checked && !chkDiag.checked && !chkGarantia.checked) {
        return window.Swal.fire('Falta tipo de servicio', 'Marca al menos un tipo de servicio.', 'warning');
    }

    const fechaSel = document.getElementById('fechaCita').value;
    const dtSel = parseISOFecha(fechaSel);
    if (!dtSel || dtSel.getDay() === 0) {
        return window.Swal.fire('Día no laboral', 'Los domingos el taller permanece cerrado. Selecciona una fecha de Lunes a Sábado.', 'warning');
    }

    const horaSel = document.getElementById('horaCita').value;
    if (!horaSel) {
        return window.Swal.fire('Falta horario', 'Selecciona una hora disponible para la cita.', 'warning');
    }

    const actionId = e.submitter?.id || ultimaAccionSubmit || 'btnGuardarPDF';
    const vin = document.getElementById('vin').value.toUpperCase().trim();

    const dup = todasLasCitas.find(c =>
        c.vin === vin &&
        c.status !== 'No Show' &&
        c.status !== 'Cancelada' &&
        c.status !== 'Entregado' &&
        Math.abs(diffDiasCalendario(c.fecha, fechaSel)) <= 10
    );

    if (dup) {
        const res = await window.Swal.fire({
            title: 'VIN ya agendado',
            text: `Este VIN ya tiene una cita el ${dup.fecha} (${dup.status}). ¿Deseas registrarla de todos modos?`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Sí, registrar',
            cancelButtonText: 'Cancelar'
        });
        if (!res.isConfirmed) return;
    }

    await ejecutarGuardado(actionId);
});

async function exportarElementoPDFOffscreen(elOriginal, opts) {
    if (typeof window.html2pdf !== 'function') {
        window.print();
        return;
    }
    const wrapper = document.createElement('div');
    wrapper.style.position = 'fixed';
    wrapper.style.left = '-9999px';
    wrapper.style.top = '0';
    wrapper.style.background = '#ffffff';
    wrapper.style.zIndex = '-1';
    const clon = elOriginal.cloneNode(true);
    clon.style.display = 'block';
    wrapper.appendChild(clon);
    document.body.appendChild(wrapper);
    try {
        await window.html2pdf().set({
            ...opts,
            html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: opts.windowWidth || 820 }
        }).from(clon).save();
    } finally {
        if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
    }
}

async function ejecutarGuardado(actionId) {
    const btnPDF = document.getElementById('btnGuardarPDF');
    const btnWA = document.getElementById('btnGuardarWA');
    const btn = document.getElementById(actionId) || btnPDF;
    const txtOrig = btn.textContent;
    btnPDF.disabled = true;
    btnWA.disabled = true;
    btn.textContent = 'Guardando...';

    const marca = selectMarcaCita.value;
    const modelo = selectModelo.value;
    const km = parseInt(selectKm.value, 10) || 0;
    const cliente = document.getElementById('nombreCliente').value.trim();
    const vin = document.getElementById('vin').value.toUpperCase().trim();
    const placas = document.getElementById('placasCita').value.toUpperCase().trim();
    const telefono = sanitizarTelefono(document.getElementById('telefono').value);
    const telefonoAlt = sanitizarTelefono(document.getElementById('telefonoAlt').value);
    const fecha = document.getElementById('fechaCita').value;
    const hora = document.getElementById('horaCita').value;
    const metodoPago = document.getElementById('metodoPago').value;
    const requiereFactura = document.getElementById('requiereFactura').value;
    const datosFacturacion = document.getElementById('datosFacturacion').value.trim();

    let precioBase = 0;
    let paqId = '';
    let paqNombre = '';
    const etiquetas = [];
    const detalles = [];
    if (chkMant.checked) {
        const tienePaquetes = obtenerPaquetesMarca(marca).length > 1;
        paqId = tienePaquetes ? (paqueteSeleccionado || obtenerPaqueteDefault(marca)) : '';
        paqNombre = paqId ? nombrePaqueteServicio(marca, paqId) : '';
        precioBase = obtenerPrecioServicio(marca, modelo, km, paqId);
        etiquetas.push('🟢');
        detalles.push(paqNombre ? `Mant. ${km.toLocaleString()} km · ${paqNombre}` : `Mant. ${km.toLocaleString()} km`);
    }
    if (chkRep.checked) etiquetas.push('🟡');
    if (chkDiag.checked) etiquetas.push('🔴');
    if (chkGarantia.checked) detalles.push('Garantía');
    const descTxt = document.getElementById('descDiagnostico').value.trim();
    if (descTxt) detalles.push(descTxt);

    const nuevaCita = {
        marca,
        modelo,
        kmServicio: km,
        paqueteServicioId: paqId,
        paqueteServicio: paqNombre,
        nombreCliente: cliente,
        vin,
        placas,
        telefono,
        telefonoAlt,
        etiquetas,
        esGarantia: chkGarantia.checked,
        detalle: detalles.join(' | '),
        precioServicio: precioBase,
        costoExtra: chkRep.checked || chkDiag.checked,
        fecha,
        hora,
        metodoPago,
        requiereFactura,
        datosFacturacion: requiereFactura === 'Sí' ? datosFacturacion : '',
        status: 'Agendada',
        confirmacionStatus: 'Pendiente',
        refaccionesStatus: 'Pendiente',
        origen: 'CITA',
        timestamp: new Date().toISOString()
    };

    try {
        await addDoc(collection(db, 'citas'), nuevaCita);
        mostrarToast('✓ Cita agendada en tiempo real', 'ok');

        if (actionId === 'btnGuardarWA') {
            const costoTxt = precioBase > 0 ? `${mxnFormat.format(precioBase)} MXN` : 'Por definir en revisión';
            const msg = `Hola ${cliente}, confirmamos tu cita de servicio en *${marca} Coatzacoalcos*:\n` +
                `🚗 Vehículo: ${modelo}\n` +
                `🔧 Servicio: ${nuevaCita.detalle}\n` +
                `📅 Fecha: ${fecha} a las ${hora} hrs\n` +
                `💰 Estimado: ${costoTxt}\n` +
                `¡Te esperamos!`;
            const urlWa = construirUrlWhatsApp(telefono, msg);
            const win = urlWa ? window.open(urlWa, '_blank', 'noopener') : null;
            if (urlWa && !win) {
                await window.Swal.fire({
                    title: 'Cita guardada',
                    text: 'Tu navegador bloqueó la ventana emergente. Toca el botón para abrir WhatsApp:',
                    icon: 'success',
                    confirmButtonText: '💬 Abrir WhatsApp',
                    showCancelButton: true,
                    cancelButtonText: 'Cerrar'
                }).then(r => { if (r.isConfirmed) window.location.href = urlWa; });
            }
        } else if (typeof window.html2pdf === 'function') {
            document.getElementById('tkMarca').textContent = `${marca} COATZACOALCOS`;
            document.getElementById('tkCliente').textContent = cliente;
            document.getElementById('tkTel').textContent = telefono;
            document.getElementById('tkModelo').textContent = `${marca} ${modelo}`;
            document.getElementById('tkVin').textContent = vin;
            document.getElementById('tkDetalle').textContent = nuevaCita.detalle;
            document.getElementById('tkFecha').textContent = fecha;
            document.getElementById('tkHora').textContent = hora;
            document.getElementById('tkCosto').textContent = precioBase > 0 ? `${mxnFormat.format(precioBase)} MXN` : 'Por definir';
            const el = document.getElementById('ticketImpresion');
            await exportarElementoPDFOffscreen(el, {
                margin: 0.4,
                filename: `Cita_${marca}_${cliente.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`,
                windowWidth: 680
            });
        }

        document.getElementById('citaForm').reset();
        if (lblVinCount) { lblVinCount.textContent = '0/17'; lblVinCount.style.color = 'var(--texto-secundario)'; }
        document.getElementById('boxFacturacion').classList.add('oculto');
        document.getElementById('datosFacturacion').required = false;
        selectMarcaCita.value = marca;
        poblarCatalogoMarca(marca);
        fpCita.clear();
        document.getElementById('horaCita').innerHTML = '<option value="">Seleccione fecha primero...</option>';
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo guardar la cita en Firebase.', 'error');
    } finally {
        btnPDF.disabled = false;
        btnWA.disabled = false;
        btn.textContent = txtOrig;
    }
}

function filtrarPorMarca(arr) {
    return marcaFiltro === 'GLOBAL' ? arr : arr.filter(c => c.marca === marcaFiltro);
}

function renderizarKPIs() {
    const hoy = hoyISO();
    const prox = proximoDiaLaboralISO();
    const mesPref = hoy.slice(0, 7);
    const base = filtrarPorMarca(todasLasCitas);

    const hoyArr = base.filter(c => c.fecha === hoy && c.status !== 'No Show' && c.status !== 'Cancelada' && c.origen !== 'SIN_CITA');
    const proxArr = base.filter(c => c.fecha === prox && c.status !== 'No Show' && c.status !== 'Cancelada' && c.origen !== 'SIN_CITA');
    const proxConfirmar = base.filter(c => c.fecha === prox && c.status === 'Agendada' && c.origen !== 'SIN_CITA');
    const pendConfirmar = proxConfirmar.filter(c => (c.confirmacionStatus || 'Pendiente') !== 'Confirmada');

    const mesCitas = base.filter(c => String(c.fecha || '').startsWith(mesPref) && c.fecha <= hoy && c.status !== 'Cancelada' && c.origen !== 'SIN_CITA');
    const mesNoShow = mesCitas.filter(c => c.status === 'No Show' || c.tuvoNoShow);
    const pctNS = mesCitas.length > 0 ? (mesNoShow.length / mesCitas.length) * 100 : 0;

    let mantHoy = 0, diagHoy = 0;
    hoyArr.forEach(c => {
        const e = c.etiquetas || [];
        if (e.includes('🟢')) mantHoy++;
        if (e.includes('🟡') || e.includes('🔴')) diagHoy++;
    });

    const nsActivos = base.filter(c => c.status === 'No Show');
    const piezaLlego = base.filter(c => c.status === 'Pieza Llegó');
    const totAlertas = nsActivos.length + piezaLlego.length;

    document.getElementById('kpiCitasHoy').textContent = hoyArr.length;
    document.getElementById('kpiCitasMananaSub').textContent = `Próx: ${proxArr.length}`;
    document.getElementById('kpiMantenimientos').textContent = mantHoy;
    document.getElementById('kpiDiagnosticos').textContent = diagHoy;
    document.getElementById('kpiNoShowMes').textContent = mesNoShow.length;
    document.getElementById('kpiNoShowPctSub').textContent = `${pctNS.toFixed(1)}% mes`;
    document.getElementById('kpiPiezaLlego').textContent = piezaLlego.length;

    document.getElementById('cntPrepHoy').textContent = hoyArr.length;
    document.getElementById('cntPrepProx').textContent = proxArr.length;

    ['badgeConfirmarDock', 'badgeConfirmarTab', 'badgeConfirmarMob'].forEach(id => {
        const b = document.getElementById(id);
        if (!b) return;
        b.textContent = pendConfirmar.length;
        b.classList.toggle('oculto', pendConfirmar.length === 0);
    });

    const alertaEl = document.getElementById('alertaConfirm3PM');
    const alertaTxt = document.getElementById('alertaConfirm3PMTxt');
    if (alertaEl && alertaTxt) {
        const mostrarAlerta = esHoraConfirmacion3PM() && pendConfirmar.length > 0;
        alertaEl.classList.toggle('oculto', !mostrarAlerta);
        if (mostrarAlerta) {
            const scopeLbl = marcaFiltro === 'GLOBAL' ? 'GAC & GWM' : marcaFiltro;
            alertaTxt.textContent = `🕒 Confirmación 3:00 PM (${scopeLbl}): Faltan ${pendConfirmar.length} cita(s) por confirmar para ${fmtFechaLarga(prox)}.`;
        }
    }

    ['badgeRescateDock', 'badgeRescateTab', 'badgeRescateMob'].forEach(id => {
        const b = document.getElementById(id);
        if (!b) return;
        b.textContent = totAlertas;
        b.classList.toggle('oculto', totAlertas === 0);
    });
}

function renderizarConfirmacion3PM() {
    const cont = document.getElementById('listaConfirmar3PM');
    if (!cont) return;
    const prox = proximoDiaLaboralISO();
    const usuarioBDC = localStorage.getItem('dms_usuario') || (marcaFiltro === 'GLOBAL' ? 'Control de Citas' : `Citas ${marcaFiltro}`);
    const citasProx = filtrarPorMarca(todasLasCitas)
        .filter(c => c.fecha === prox && c.status === 'Agendada' && c.origen !== 'SIN_CITA')
        .sort((a, b) => (a.hora || '').localeCompare(b.hora || ''));

    const confCnt = citasProx.filter(c => c.confirmacionStatus === 'Confirmada').length;
    const envCnt = citasProx.filter(c => c.confirmacionStatus === 'Enviado').length;
    const pendCnt = citasProx.length - confCnt - envCnt;

    const fechaPill = document.getElementById('confirm3PMFechaPill');
    if (fechaPill) fechaPill.textContent = `${fmtFechaLarga(prox)} (${citasProx.length})`;
    const pPend = document.getElementById('confirm3PMPendPill');
    if (pPend) pPend.textContent = `Pendientes: ${pendCnt}`;
    const pEnv = document.getElementById('confirm3PMEnvPill');
    if (pEnv) pEnv.textContent = `WA Enviado: ${envCnt}`;
    const pConf = document.getElementById('confirm3PMConfPill');
    if (pConf) pConf.textContent = `Confirmadas: ${confCnt}`;

    const sub = document.getElementById('confirm3PMSub');
    if (sub) {
        const scope = marcaFiltro === 'GLOBAL' ? 'GAC y GWM' : marcaFiltro;
        sub.textContent = esHoraConfirmacion3PM()
            ? `🕒 Son más de las 3:00 PM — Confirma las citas de ${scope} para garantizar asistencia mañana.`
            : `Programa de confirmación 3:00 PM (${scope}) — Puedes enviar el speech de WhatsApp y confirmar aquí.`;
    }

    if (!citasProx.length) {
        cont.innerHTML = `<div class="tarjeta-panel" style="grid-column:1/-1; text-align:center; padding:24px; color:var(--texto-secundario);">
            Sin citas agendadas para ${escapeHTML(fmtFechaLarga(prox))} en esta marca.
        </div>`;
        return;
    }

    cont.innerHTML = citasProx.map(c => {
        const st = c.confirmacionStatus || 'Pendiente';
        const borde = st === 'Confirmada' ? 'var(--color-ok)' : (st === 'Enviado' ? 'var(--color-info)' : 'var(--color-alerta)');
        const tel = sanitizarTelefono(c.telefono);
        const speech = generarSpeechConfirmacion(c);
        const urlWa = construirUrlWhatsApp(tel, speech);
        const confInfo = st === 'Confirmada' && c.confirmacionAt
            ? `<div style="font-size:0.7rem; color:var(--color-ok); font-weight:700; margin-top:4px;">✓ Confirmada por ${escapeHTML(c.confirmacionPor || 'Citas')} (${new Date(c.confirmacionAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })})</div>`
            : (st === 'Enviado' && c.confirmacionEnviadaAt
                ? `<div style="font-size:0.7rem; color:var(--color-info); font-weight:600; margin-top:4px;">💬 Speech enviado (${new Date(c.confirmacionEnviadaAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}) — Esperando respuesta del cliente</div>`
                : '');

        return `<article class="tarjeta-panel" style="border-left:4px solid ${borde}; padding:14px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
                <strong style="font-size:0.95rem;">${escapeHTML(c.hora || 'S/H')} · ${escapeHTML(c.nombreCliente || '')}</strong>
                <div style="display:flex; gap:5px; align-items:center;">${badgeMarcaHTML(c.marca)} ${badgeConfirmacionHTML(c)}</div>
            </div>
            <div style="font-size:0.8rem; color:var(--texto-principal); margin-bottom:3px;">
                🚗 <strong>${escapeHTML(c.modelo || '')}</strong> · VIN …${escapeHTML((c.vin || '').slice(-6))}${c.placas ? ` · ${escapeHTML(c.placas)}` : ''}
            </div>
            <div style="font-size:0.78rem; color:var(--texto-secundario); margin-bottom:4px;">
                ${(c.etiquetas || []).join('')} ${escapeHTML(c.detalle || 'Servicio')} ${Number(c.precioServicio) > 0 ? `· <strong>${mxnFormat.format(c.precioServicio)}</strong>` : ''}
            </div>
            ${confInfo}
            <div style="display:flex; gap:6px; margin-top:10px; flex-wrap:wrap;">
                ${urlWa ? `<a class="btn-wa btn-sm" target="_blank" rel="noopener" href="${urlWa}" data-conf-act="wa" data-id="${c.id}" style="flex:1; text-align:center;">💬 Enviar Speech WA</a>` : ''}
                ${tel ? `<a class="btn-pildora btn-sm" href="tel:${encodeURIComponent(tel)}">📞 Llamar</a>` : ''}
            </div>
            <div style="display:flex; gap:6px; margin-top:7px; flex-wrap:wrap;">
                ${st !== 'Confirmada'
                    ? `<button type="button" class="btn-ok btn-sm" data-conf-act="confirmar" data-id="${c.id}" style="flex:1;">✅ Cliente Confirmó</button>`
                    : `<button type="button" class="btn-pildora btn-sm" data-conf-act="pendiente" data-id="${c.id}" style="flex:1;">↩ Quitar Confirmación</button>`}
                <button type="button" class="btn-pildora btn-sm" data-conf-act="reagendar" data-id="${c.id}">📅 Reagendar</button>
                ${dmsRol === 'MAIN' ? `<button type="button" class="btn-oscuro btn-sm" data-conf-act="editar" data-id="${c.id}">✏️ Editar</button>` : ''}
                <button type="button" class="btn-pildora btn-sm" style="color:var(--color-error);" data-conf-act="cancelar" data-id="${c.id}">✕ Canceló</button>
            </div>
        </article>`;
    }).join('');

    cont.querySelectorAll('[data-conf-act]').forEach(el => {
        el.addEventListener('click', async () => {
            const act = el.dataset.confAct;
            const id = el.dataset.id;
            const cita = todasLasCitas.find(x => x.id === id);
            if (!cita) return;

            try {
                if (act === 'editar' && dmsRol === 'MAIN') {
                    abrirModalEditarCita(cita, todasLasCitas, configPersonal);
                } else if (act === 'wa') {
                    if ((cita.confirmacionStatus || 'Pendiente') === 'Pendiente') {
                        await updateDoc(doc(db, 'citas', id), {
                            confirmacionStatus: 'Enviado',
                            confirmacionEnviadaAt: new Date().toISOString(),
                            confirmacionPor: usuarioBDC
                        });
                    }
                    mostrarToast('💬 Speech listo en WhatsApp', 'ok');
                } else if (act === 'confirmar') {
                    await updateDoc(doc(db, 'citas', id), {
                        confirmacionStatus: 'Confirmada',
                        confirmacionAt: new Date().toISOString(),
                        confirmacionPor: usuarioBDC
                    });
                    mostrarToast(`✅ Cita de ${cita.nombreCliente} confirmada`, 'ok');
                } else if (act === 'pendiente') {
                    await updateDoc(doc(db, 'citas', id), {
                        confirmacionStatus: 'Pendiente',
                        confirmacionAt: ''
                    });
                    mostrarToast('Estatus vuelto a pendiente', '');
                } else if (act === 'reagendar') {
                    await reagendarRegistro(id, 'reagendar');
                } else if (act === 'cancelar') {
                    const { value: motivo } = await window.Swal.fire({
                        title: `Cancelar cita · ${cita.nombreCliente}`,
                        input: 'text',
                        inputLabel: 'Motivo de cancelación (se liberará el horario en taller)',
                        inputPlaceholder: 'Ej. Cliente canceló por viaje',
                        showCancelButton: true,
                        confirmButtonText: 'Cancelar Cita',
                        cancelButtonText: 'Volver',
                        confirmButtonColor: '#b83227'
                    });
                    if (motivo === undefined) return;
                    await updateDoc(doc(db, 'citas', id), {
                        status: 'Cancelada',
                        confirmacionStatus: 'Cancelada',
                        motivoCancelacion: (motivo || 'Cancelada en confirmación 3 PM').trim(),
                        confirmacionPor: usuarioBDC,
                        confirmacionAt: new Date().toISOString()
                    });
                    mostrarToast('Cita cancelada y horario liberado', 'err');
                }
            } catch (err) {
                console.error(err);
                mostrarToast('No se pudo actualizar la confirmación', 'err');
            }
        });
    });
}

document.getElementById('buscarAgendaPC')?.addEventListener('input', renderizarAgendaDerecha);

function renderizarAgendaDerecha() {
    const panel = document.getElementById('listaCitasPanel');
    const pill = document.getElementById('resumenAgendaPill');
    const q = (document.getElementById('buscarAgendaPC')?.value || '').trim().toLowerCase();

    let arr = filtrarPorMarca(todasLasCitas)
        .filter(c => c.status !== 'No Show' && c.status !== 'Cancelada');

    if (q) {
        arr = arr
            .filter(c => `${c.nombreCliente || ''} ${c.telefono || ''} ${c.vin || ''} ${c.placas || ''} ${c.modelo || ''} ${c.fecha || ''}`.toLowerCase().includes(q))
            .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.hora || '').localeCompare(b.hora || ''))
            .slice(0, 50);
    } else {
        arr = arr
            .filter(c => c.fecha === fechaAgendaActiva)
            .sort((a, b) => (a.hora || '').localeCompare(b.hora || ''));
    }

    if (pill) pill.textContent = `${arr.length} cita${arr.length === 1 ? '' : 's'} · ${q ? 'búsqueda' : fmtFechaCorta(fechaAgendaActiva)}`;
    if (!arr.length) {
        panel.innerHTML = `<p style="font-size:0.78rem; color:var(--texto-secundario); padding:12px 0;">${q ? 'Sin coincidencias en agenda.' : 'Sin citas para esta fecha.'}</p>`;
        return;
    }

    panel.innerHTML = arr.map(c => {
        const etq = (c.etiquetas || []).join('');
        const det = c.detalle ? (c.detalle.length > 48 ? `${c.detalle.slice(0, 47)}…` : c.detalle) : '—';
        const refTag = c.refaccionesStatus === 'Confirmada'
            ? '<span class="dms-badge st-terminado">✓ Ref. OK</span>'
            : (c.refaccionesStatus === 'Rechazada' ? '<span class="dms-badge st-noshow">✕ Falta pieza</span>' : '');
        const telLimpio = sanitizarTelefono(c.telefono);
        const urlWa = construirUrlWhatsApp(telLimpio);
        const puedeReag = c.status === 'Agendada';
        const prefHora = q ? `${fmtFechaCorta(c.fecha)} · ${escapeHTML(c.hora || 'S/H')}` : escapeHTML(c.hora || 'S/H');
        return `<div class="agenda-card">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px; flex-wrap:wrap;">
                <strong>${prefHora} · ${escapeHTML(c.nombreCliente || '')}</strong>
                <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">${badgeMarcaHTML(c.marca)} ${badgeEstatusHTML(c.status)} ${c.status === 'Agendada' ? badgeConfirmacionHTML(c) : ''}</div>
            </div>
            <div style="color:var(--texto-secundario);">${escapeHTML(c.modelo || '')} · ${etq} ${escapeHTML(det)}</div>
            ${(telLimpio || puedeReag || dmsRol === 'MAIN') ? `<div style="display:flex; gap:6px; margin-top:7px; flex-wrap:wrap;">
                ${telLimpio ? `<a class="btn-pildora btn-sm" href="tel:${encodeURIComponent(telLimpio)}">📞 Llamar</a>
                <a class="btn-wa btn-sm" target="_blank" rel="noopener" href="${urlWa}">💬 WhatsApp</a>` : ''}
                ${puedeReag ? `<button type="button" class="btn-pildora btn-sm" data-pc-reag="${c.id}">📅 Reagendar</button>` : ''}
                ${dmsRol === 'MAIN' ? `<button type="button" class="btn-oscuro btn-sm" data-pc-edit="${c.id}">✏️ Editar</button>` : ''}
            </div>` : ''}
            ${refTag ? `<div style="margin-top:6px;">${refTag} ${c.refaccionesFaltante ? `<span style="color:var(--color-error); font-size:0.7rem;">${escapeHTML(c.refaccionesFaltante)}</span>` : ''}</div>` : ''}
        </div>`;
    }).join('');

    panel.querySelectorAll('[data-pc-reag]').forEach(btn => {
        btn.addEventListener('click', () => reagendarRegistro(btn.dataset.pcReag, 'reagendar'));
    });
    panel.querySelectorAll('[data-pc-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const cita = todasLasCitas.find(x => x.id === btn.dataset.pcEdit);
            if (cita) abrirModalEditarCita(cita, todasLasCitas, configPersonal);
        });
    });
}

function renderizarPrepickingTabla() {
    const tbody = document.getElementById('tbodyPrepCitas');
    if (!tbody) return;
    const fechaObj = prepModoDia === 'hoy' ? hoyISO() : (prepModoDia === 'proximo' ? proximoDiaLaboralISO() : fechaPrepManual);
    const q = (document.getElementById('prepBuscar')?.value || '').trim().toLowerCase();

    const lista = filtrarPorMarca(todasLasCitas)
        .filter(c => c.fecha === fechaObj && c.status !== 'Cancelada')
        .filter(c => !q || `${c.nombreCliente || ''} ${c.vin || ''} ${c.placas || ''} ${c.modelo || ''} ${c.detalle || ''} ${c.numeroOrden || ''}`.toLowerCase().includes(q))
        .sort((a, b) => (a.hora || '').localeCompare(b.hora || ''));

    const conf = lista.filter(c => c.refaccionesStatus === 'Confirmada').length;
    const rech = lista.filter(c => c.refaccionesStatus === 'Rechazada').length;
    const pill = document.getElementById('prepRefResumen');
    if (pill) pill.textContent = `Ref: ${conf} conf. · ${rech} rech.`;

    if (!lista.length) {
        tbody.innerHTML = `<tr><td colspan="7" style="padding:18px; color:var(--texto-secundario);">Sin unidades en Pre-picking para ${fmtFechaCorta(fechaObj)}.</td></tr>`;
        return;
    }

    tbody.innerHTML = lista.map(c => {
        const refBadge = c.refaccionesStatus === 'Confirmada'
            ? '<span class="dms-badge st-terminado">✓ Confirmada</span>'
            : (c.refaccionesStatus === 'Rechazada'
                ? `<span class="dms-badge st-noshow">✕ Rechazada</span><div style="font-size:0.68rem; color:var(--color-error); margin-top:2px;">${escapeHTML(c.refaccionesFaltante || 'Sin pieza')}</div>`
                : '<span class="dms-badge st-agendada">⏳ Pendiente</span>');
        const trBg = c.refaccionesStatus === 'Rechazada' ? 'background:#fff4f3;' : '';
        return `<tr style="${trBg}">
            <td data-label="Hora"><strong>${escapeHTML(c.hora || 'S/H')}</strong>${c.numeroOrden ? `<div style="font-size:0.66rem; color:var(--texto-secundario);">${escapeHTML(c.numeroOrden)}</div>` : ''}</td>
            <td data-label="Vehículo">${badgeMarcaHTML(c.marca)} <strong>${escapeHTML(c.modelo || '')}</strong></td>
            <td data-label="Cliente" style="text-align:left;"><strong>${escapeHTML(c.nombreCliente || '')}</strong><div style="font-size:0.7rem; color:var(--texto-secundario);">${escapeHTML(c.telefono || '')}</div></td>
            <td data-label="VIN / Placas"><strong>${escapeHTML(c.placas || 'S/P')}</strong> <span style="font-size:0.68rem; color:var(--texto-secundario);">…${escapeHTML((c.vin || '').slice(-6))}</span></td>
            <td data-label="Servicio" style="text-align:left;">${(c.etiquetas || []).join('')} ${escapeHTML(c.detalle || '—')}</td>
            <td data-label="Refacciones">${refBadge}</td>
            <td data-label="Estatus">${badgeEstatusHTML(c.status)}${c.status === 'Agendada' ? `<div style="margin-top:3px;">${badgeConfirmacionHTML(c)}</div><div style="margin-top:5px;"><button type="button" class="btn-pildora btn-sm" data-prep-reag="${c.id}">📅 Reagendar</button></div>` : ''}</td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-prep-reag]').forEach(btn => {
        btn.addEventListener('click', () => reagendarRegistro(btn.dataset.prepReag, 'reagendar'));
    });
}

function renderizarRescateYPorCitar() {
    const base = filtrarPorMarca(todasLasCitas);
    const nsArr = base.filter(c => c.status === 'No Show').sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    const plArr = base.filter(c => c.status === 'Pieza Llegó').sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));

    document.getElementById('pillNoShowRescate').textContent = `${nsArr.length} pendiente${nsArr.length === 1 ? '' : 's'}`;
    document.getElementById('pillPiezaLlegoLista').textContent = `${plArr.length} lista${plArr.length === 1 ? '' : 's'}`;

    const nsBox = document.getElementById('listaNoShowPanel');
    nsBox.innerHTML = nsArr.length === 0
        ? '<p style="font-size:0.8rem; color:var(--color-ok); font-weight:700; padding:10px 0;">✓ Sin clientes No Show pendientes.</p>'
        : nsArr.map(c => {
            const tel = sanitizarTelefono(c.telefono);
            return `<div class="agenda-card" style="border-left:4px solid var(--color-error);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                <strong style="color:var(--color-error);">Faltó el ${escapeHTML(c.fecha)}</strong>
                ${badgeMarcaHTML(c.marca)}
            </div>
            <div><strong>${escapeHTML(c.nombreCliente)}</strong> · ${escapeHTML(c.modelo)}</div>
            <div style="font-size:0.72rem; color:var(--texto-secundario); margin:2px 0;">Motivo: ${escapeHTML(c.motivoNoShow || 'No especificado')}</div>
            <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                ${tel ? `<a class="btn-pildora btn-sm" href="tel:${encodeURIComponent(tel)}">📞 Llamar</a>
                <a class="btn-wa btn-sm" target="_blank" rel="noopener" href="${construirUrlWhatsApp(tel)}">💬 WhatsApp</a>` : ''}
                <button type="button" class="btn-oscuro btn-sm btn-reagendar-ns" data-id="${c.id}" style="flex:1;">📅 Reagendar</button>
            </div>
        </div>`;
        }).join('');

    const plBox = document.getElementById('listaPiezaLlegoPanel');
    plBox.innerHTML = plArr.length === 0
        ? '<p style="font-size:0.8rem; color:var(--texto-secundario); padding:10px 0;">No hay órdenes en espera de cita por llegada de pieza.</p>'
        : plArr.map(c => {
            const tel = sanitizarTelefono(c.telefono);
            return `<div class="agenda-card" style="border-left:4px solid var(--color-ok);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                <strong>${escapeHTML(c.numeroOrden || 'Sin OS')} · ${escapeHTML(c.nombreCliente)}</strong>
                ${badgeMarcaHTML(c.marca)}
            </div>
            <div>${escapeHTML(c.modelo)} · Placas: <strong>${escapeHTML(c.placas || 'S/P')}</strong></div>
            <div style="font-size:0.72rem; color:var(--color-ok); font-weight:700; margin-top:2px;">📦 Pieza: ${escapeHTML(c.notasRefacciones || c.detalle || 'Lista')}</div>
            <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                ${tel ? `<a class="btn-pildora btn-sm" href="tel:${encodeURIComponent(tel)}">📞 Llamar</a>
                <a class="btn-wa btn-sm" target="_blank" rel="noopener" href="${construirUrlWhatsApp(tel)}">💬 Avisar</a>` : ''}
                <button type="button" class="btn-oscuro btn-sm btn-citar-pieza" data-id="${c.id}" style="flex:1;">📅 Citar Regreso</button>
            </div>
        </div>`;
        }).join('');

    document.querySelectorAll('.btn-reagendar-ns').forEach(btn => btn.addEventListener('click', () => reagendarRegistro(btn.dataset.id, 'rescate')));
    document.querySelectorAll('.btn-citar-pieza').forEach(btn => btn.addEventListener('click', () => reagendarRegistro(btn.dataset.id, 'pieza')));
}

async function reagendarRegistro(docId, modo = 'reagendar') {
    const cita = todasLasCitas.find(c => c.id === docId);
    const esRescateNoShow = modo === 'rescate' || modo === true;
    const esPieza = modo === 'pieza';
    const prox = proximoDiaLaboralISO();
    const fechaIni = (cita?.fecha && cita.fecha >= hoyISO()) ? cita.fecha : prox;
    const tel = sanitizarTelefono(cita?.telefono || '');

    const poblarSwalHoras = (fechaStr, selEl) => {
        if (!selEl) return;
        const slots = horariosParaFecha(fechaStr);
        if (!slots.length) {
            selEl.innerHTML = '<option value="">Domingo cerrado</option>';
            return;
        }
        const ocupadas = mapaHorasOcupadas(fechaStr, docId);
        const ahora = new Date();
        const esHoy = fechaStr === hoyISO();
        const horaActual = `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
        selEl.innerHTML = slots.map(h => {
            const pasada = esHoy && h <= horaActual;
            const marcaOcup = ocupadas.get(h);
            const dis = (pasada || marcaOcup) ? 'disabled' : '';
            const esActual = cita && fechaStr === cita.fecha && h === cita.hora;
            const tag = esActual ? ' — Actual' : (pasada ? ' — Pasada' : (marcaOcup ? ` — Ocupado (${marcaOcup})` : ' — Disponible'));
            return `<option value="${h}" ${dis} ${esActual ? 'selected' : ''}>${h}${tag}</option>`;
        }).join('');
        if (!selEl.value || selEl.options[selEl.selectedIndex]?.disabled) {
            const firstAvail = [...selEl.options].find(o => !o.disabled);
            if (firstAvail) selEl.value = firstAvail.value;
        }
    };

    const swalRes = await window.Swal.fire({
        title: esRescateNoShow ? 'Reagendar Cliente (Rescate)' : (esPieza ? 'Citar Regreso por Pieza' : '📅 Reagendar Cita'),
        html: `
            ${cita ? `<div style="font-size:0.82rem; color:#5c5950; margin-bottom:8px;"><strong>${escapeHTML(cita.nombreCliente || '')}</strong> · ${escapeHTML(cita.marca || '')} ${escapeHTML(cita.modelo || '')}<br>Actual: <strong>${fmtFechaCorta(cita.fecha)} ${escapeHTML(cita.hora || '')}</strong></div>` : ''}
            <input type="date" id="sw-f" class="swal2-input" value="${fechaIni}" min="${hoyISO()}">
            <select id="sw-h" class="swal2-input"></select>`,
        showCancelButton: true,
        showDenyButton: Boolean(tel),
        confirmButtonText: '✓ Confirmar Fecha',
        denyButtonText: '💬 Guardar + WhatsApp',
        denyButtonColor: '#25d366',
        cancelButtonText: 'Cancelar',
        didOpen: () => {
            const fEl = document.getElementById('sw-f');
            const hEl = document.getElementById('sw-h');
            poblarSwalHoras(fEl.value, hEl);
            fEl.addEventListener('change', () => poblarSwalHoras(fEl.value, hEl));
        },
        preConfirm: () => {
            const f = document.getElementById('sw-f').value;
            const hEl = document.getElementById('sw-h');
            const h = hEl.value;
            if (!f) return window.Swal.showValidationMessage('Selecciona una fecha');
            const dt = parseISOFecha(f);
            if (!dt || dt.getDay() === 0) return window.Swal.showValidationMessage('Domingos cerrado');
            if (!h || hEl.options[hEl.selectedIndex]?.disabled) return window.Swal.showValidationMessage('Selecciona una hora disponible');
            return { fecha: f, hora: h };
        },
        preDeny: () => {
            const f = document.getElementById('sw-f').value;
            const hEl = document.getElementById('sw-h');
            const h = hEl.value;
            if (!f) return window.Swal.showValidationMessage('Selecciona una fecha');
            const dt = parseISOFecha(f);
            if (!dt || dt.getDay() === 0) return window.Swal.showValidationMessage('Domingos cerrado');
            if (!h || hEl.options[hEl.selectedIndex]?.disabled) return window.Swal.showValidationMessage('Selecciona una hora disponible');
            return { fecha: f, hora: h };
        }
    });
    if (!swalRes.isConfirmed && !swalRes.isDenied) return;
    const res = swalRes.value;
    if (!res) return;

    const bit = Array.isArray(cita?.bitacora) ? [...cita.bitacora] : [];
    bit.push({
        autor: localStorage.getItem('dms_usuario') || 'Citas',
        fechaHora: new Date().toLocaleString('es-MX'),
        texto: `Cita reagendada de ${fmtFechaCorta(cita?.fecha)} ${cita?.hora || ''} a ${fmtFechaCorta(res.fecha)} ${res.hora}`
    });
    const payload = {
        fecha: res.fecha,
        hora: res.hora,
        status: 'Agendada',
        confirmacionStatus: 'Pendiente',
        confirmacionAt: '',
        confirmacionEnviadaAt: '',
        reagendado: true,
        fechaAnterior: cita?.fecha || '',
        horaAnterior: cita?.hora || '',
        fechaReagendo: res.fecha,
        bitacora: bit
    };
    if (esRescateNoShow) payload.tuvoNoShow = true;
    if (esPieza) payload.regresoPorPieza = true;

    try {
        await updateDoc(doc(db, 'citas', docId), payload);
        mostrarToast(`✓ Cita reagendada al ${fmtFechaCorta(res.fecha)} ${res.hora}`, 'ok');
        if (swalRes.isDenied && tel && cita) {
            const marca = cita.marca || 'GAC';
            const agencia = marca === 'GWM' ? 'GWM Coatzacoalcos' : 'GAC Motor Coatzacoalcos';
            const msg = `Hola *${cita.nombreCliente || ''}*, confirmamos el cambio de tu cita de servicio en *${agencia}*:\n` +
                `🚗 *Vehículo:* ${marca} ${cita.modelo || ''}\n` +
                `🔧 *Servicio:* ${cita.detalle || 'Servicio'}\n` +
                `📅 *Nueva fecha:* ${fmtFechaLarga(res.fecha)} a las ${res.hora} hrs\n` +
                `📌 Te recomendamos llegar 10 min antes y traer tu póliza de servicio y tarjeta de circulación.\n¡Te esperamos!`;
            const url = construirUrlWhatsApp(tel, msg);
            const win = url ? window.open(url, '_blank', 'noopener') : null;
            if (url && !win) window.location.href = url;
        }
    } catch (err) {
        console.error(err);
        window.Swal.fire('Error', 'No se pudo reprogramar la cita en Firebase.', 'error');
    }
}

async function descargarPrepickingPDF() {
    const { value: fechaElegida } = await window.Swal.fire({
        title: 'Pre-picking Taller PDF',
        input: 'date',
        inputValue: proximoDiaLaboralISO(),
        showCancelButton: true,
        confirmButtonText: 'Generar PDF',
        cancelButtonText: 'Cancelar'
    });
    if (!fechaElegida) return;

    const citas = filtrarPorMarca(todasLasCitas)
        .filter(c => c.fecha === fechaElegida && c.status !== 'No Show' && c.status !== 'Cancelada')
        .sort((a, b) => (a.hora || '').localeCompare(b.hora || ''));

    document.getElementById('prepFechaPDF').textContent = fechaElegida;
    const tbody = document.getElementById('prepTablaBodyPDF');
    tbody.innerHTML = citas.length === 0
        ? '<tr><td colspan="7" style="text-align:center; padding:12px;">Sin citas programadas</td></tr>'
        : citas.map(c => {
            const est = c.precioServicio > 0 ? mxnFormat.format(c.precioServicio) : 'Por def.';
            const ref = c.refaccionesStatus || 'Pendiente';
            return `<tr>
                <td style="padding:7px; border:1px solid #333;">${escapeHTML(c.hora || '')}</td>
                <td style="padding:7px; border:1px solid #333;"><strong>${escapeHTML(c.marca)}</strong><br>${escapeHTML(c.modelo || '')}</td>
                <td style="padding:7px; border:1px solid #333;">${escapeHTML(c.nombreCliente || '')}<br>${escapeHTML(c.telefono || '')}</td>
                <td style="padding:7px; border:1px solid #333;">${escapeHTML(c.detalle || '')}</td>
                <td style="padding:7px; border:1px solid #333; font-size:10px;">${escapeHTML(c.vin || '')}</td>
                <td style="padding:7px; border:1px solid #333;">${escapeHTML(ref)}</td>
                <td style="padding:7px; border:1px solid #333;">${est}</td>
            </tr>`;
        }).join('');

    const box = document.getElementById('prepickingPlantilla');
    try {
        await exportarElementoPDFOffscreen(box, {
            margin: 0.4,
            filename: `Prepicking_${fechaElegida}.pdf`,
            jsPDF: { orientation: 'landscape' },
            windowWidth: 1000
        });
    } catch (err) {
        console.error(err);
        mostrarToast('No se pudo generar el PDF', 'err');
    }
}

['btnPrepickingPDF', 'btnImprimirPrepDock', 'btnMobPrepPDF'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', descargarPrepickingPDF);
});

function renderizarTodoCitas() {
    renderizarKPIs();
    renderizarConfirmacion3PM();
    renderizarAgendaDerecha();
    renderizarPrepickingTabla();
    renderizarRescateYPorCitar();
    const fForm = document.getElementById('fechaCita')?.value;
    if (fForm) poblarHorasDisponibles(fForm);
}

onSnapshot(collection(db, 'citas'), (snap) => {
    todasLasCitas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderizarTodoCitas();
}, (err) => {
    console.error('Error escuchando citas:', err);
    mostrarToast('Error de conexión con Firebase', 'err');
});
