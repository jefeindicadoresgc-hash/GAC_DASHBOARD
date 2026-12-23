// js/core/dms-core.js — Reglas operativas de postventa, flujo de estatus, usuarios y utilidades
import { db, doc, getDoc, setDoc, onSnapshot } from './firebase.js';

export const PERSONAL_DEFAULT = {
    asesores: [
        { id: 'ase_1', nombre: 'Asesor Postventa', clave: 'ASE1', activo: true }
    ],
    tecnicos: [
        { id: 'tec_1', nombre: 'Técnico Postventa', clave: 'TEC1', bahia: 'Bahía 1', activo: true }
    ],
    rangoIdealCitas: { min: 4, max: 10 },
    metaNoShowPct: 5
};

export const ESTATUS_ORDEN = [
    'Agendada',
    'Recepcionado',
    'En Trabajo',
    'Esperando Refacción',
    'Pieza Llegó',
    'Esperando Autorización',
    'Detenido',
    'Terminado',
    'Entregado',
    'No Show',
    'Cancelada'
];

export const ESTATUS_ABIERTOS_TALLER = [
    'Recepcionado',
    'En Trabajo',
    'Esperando Refacción',
    'Pieza Llegó',
    'Esperando Autorización',
    'Detenido',
    'Terminado'
];

export const SECCIONES_ORDEN = {
    N: 'Normal',
    G: 'Garantías',
    A: 'Aseguradoras',
    V: 'Previas / Ventas',
    S: 'Seminuevos',
    I: 'Internas'
};

export const MOTIVOS_PAUSA = [
    'Falta de refacción',
    'Espera autorización del cliente',
    'Prueba de camino',
    'Comida / Fin de turno',
    'Apoyo en otra unidad',
    'Otro'
];

export const MOTIVOS_NOSHOW = [
    'Sin respuesta / No contestó',
    'Cliente reagendó',
    'Imprevisto personal / Trabajo',
    'Falta de tiempo',
    'Costo / Presupuesto',
    'Acudió a otro taller',
    'Canceló definitivamente',
    'Otro'
];

export const MOTIVOS_VENTA_PERDIDA = [
    'Precio alto',
    'Sin existencia en refacciones',
    'Tiempo de espera largo',
    'Cliente lo hará después',
    'Solo quería cotización',
    'Garantía no aprobada',
    'Otro'
];

export const HORARIOS_LV = [
    '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30',
    '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30'
];
export const HORARIOS_SAB = [
    '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30'
];

export function horariosParaFecha(isoDate) {
    const dt = parseISOFecha(isoDate);
    if (!dt) return HORARIOS_LV;
    const day = dt.getDay();
    if (day === 0) return [];
    if (day === 6) return HORARIOS_SAB;
    return HORARIOS_LV;
}

export function escapeHTML(texto) {
    return String(texto ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export const mxnFormat = new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
});

export function hoyISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function proximoDiaLaboralISO() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 0) d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseISOFecha(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function fmtFechaCorta(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(iso || '—');
    return `${m[3]}/${m[2]}`;
}

export function diffDiasCalendario(isoIni, isoFin = hoyISO()) {
    const a = parseISOFecha(isoIni);
    const b = parseISOFecha(isoFin);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function fmtDuracion(totalSegundos) {
    const secs = Math.max(0, Math.round(Number(totalSegundos) || 0));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function fmtMinutosCorto(totalSegundos) {
    const mins = Math.round((Number(totalSegundos) || 0) / 60);
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function clasificarGrupoServicio(cita) {
    const etq = Array.isArray(cita?.etiquetas) ? cita.etiquetas : [];
    const detalle = String(cita?.detalle || cita?.servicio || '').toUpperCase();
    const tieneRepDiag = etq.includes('🟡') || etq.includes('🔴') || /DIAGN|REPARA|GARANT|FALLA|RUIDO/.test(detalle);
    const tieneMant = etq.includes('🟢') || /MANT|KM|SERVICIO/.test(detalle);
    if (tieneRepDiag && !tieneMant) return 'diag_rep';
    if (tieneMant && !tieneRepDiag) return 'mantenimiento';
    return tieneRepDiag ? 'diag_rep' : 'mantenimiento';
}

export function pasoPostventaIndex(status) {
    const mapa = {
        'Agendada': 0,
        'Recepcionado': 1,
        'En Trabajo': 2,
        'Detenido': 2,
        'Esperando Refacción': 3,
        'Esperando Autorización': 3,
        'Pieza Llegó': 3,
        'Terminado': 4,
        'Entregado': 5
    };
    return mapa[status] ?? 0;
}

export function renderStepperPostventaHTML(status) {
    const pasos = ['Cita', 'Recepción', 'Taller', 'Refacciones', 'Terminado', 'Entrega'];
    const idx = pasoPostventaIndex(status);
    if (status === 'No Show') {
        return `<div class="pv-stepper"><span class="dms-badge st-noshow">❌ Cita marcada como No Show</span></div>`;
    }
    return `<div class="pv-stepper" aria-label="Avance de proceso postventa">
        ${pasos.map((p, i) => {
            const cls = i < idx ? 'done' : (i === idx ? 'actual' : '');
            return `<div class="pv-step ${cls}"><span class="pv-dot">${i < idx ? '✓' : i + 1}</span><span>${p}</span></div>`;
        }).join('')}
    </div>`;
}

export function badgeEstatusHTML(status) {
    const st = String(status || 'Agendada');
    const mapa = {
        'Agendada': 'st-agendada',
        'Recepcionado': 'st-recep',
        'En Trabajo': 'st-trabajo',
        'Esperando Refacción': 'st-espera',
        'Pieza Llegó': 'st-pieza',
        'Esperando Autorización': 'st-espera',
        'Detenido': 'st-detenido',
        'Terminado': 'st-terminado',
        'Entregado': 'st-entregado',
        'No Show': 'st-noshow',
        'Cancelada': 'st-noshow'
    };
    return `<span class="dms-badge ${mapa[st] || 'st-agendada'}">${escapeHTML(st)}</span>`;
}

export function fmtFechaLarga(iso) {
    const dt = parseISOFecha(iso);
    if (!dt) return String(iso || '');
    return dt.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
}

export function esHoraConfirmacion3PM(fechaRef = new Date()) {
    return fechaRef.getHours() >= 15;
}

export function badgeConfirmacionHTML(cita) {
    const st = cita?.confirmacionStatus || 'Pendiente';
    if (st === 'Confirmada') return '<span class="dms-badge st-terminado">✅ Confirmada</span>';
    if (st === 'Enviado') return '<span class="dms-badge st-trabajo">💬 WA Enviado</span>';
    if (st === 'Cancelada') return '<span class="dms-badge st-noshow">✕ Canceló</span>';
    return '<span class="dms-badge st-espera">🕒 Sin confirmar</span>';
}

export function generarSpeechConfirmacion(cita) {
    const marca = String(cita?.marca || 'GAC').toUpperCase();
    const agencia = marca === 'GWM' ? 'GWM Coatzacoalcos' : 'GAC Motor Coatzacoalcos';
    const cliente = cita?.nombreCliente || 'estimado cliente';
    const modelo = cita?.modelo || 'su vehículo';
    const fechaTxt = fmtFechaLarga(cita?.fecha);
    const hora = cita?.hora || '';
    const servicio = cita?.detalle || 'Servicio de postventa';
    const costoLine = Number(cita?.precioServicio) > 0
        ? `\n💰 *Estimado:* ${mxnFormat.format(cita.precioServicio)} MXN`
        : '';

    return `Hola *${cliente}*, le saludamos del departamento de Citas de *${agencia}* 👋\n\n` +
        `Le escribimos para *confirmar su cita de servicio* para mañana:\n` +
        `📅 *Fecha:* ${fechaTxt}\n` +
        `🕐 *Hora:* ${hora} hrs\n` +
        `🚗 *Vehículo:* ${marca} ${modelo}\n` +
        `🔧 *Servicio:* ${servicio}${costoLine}\n\n` +
        `Le recomendamos llegar *10 minutos antes* y traer su *póliza de servicio* y *tarjeta de circulación*.\n\n` +
        `¿Nos apoya respondiendo *CONFIRMO* para garantizar su lugar en taller? En caso de requerir cambio de horario, con gusto lo reagendamos. ¡Le esperamos!`;
}

export function badgeMarcaHTML(marca) {
    const m = String(marca || 'GAC').toUpperCase();
    const cls = m === 'GWM' ? 'marca-gwm' : 'marca-gac';
    return `<span class="dms-marca ${cls}">${escapeHTML(m)}</span>`;
}

export function mostrarToast(mensaje, tipo = '') {
    let el = document.getElementById('dmsToast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'dmsToast';
        el.className = 'dms-toast';
        document.body.appendChild(el);
    }
    el.textContent = mensaje;
    el.className = `dms-toast visible ${tipo}`;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('visible'), 3000);
}

export function abrirModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('abierto');
    document.body.classList.add('modal-open');
}

export function cerrarModales() {
    document.querySelectorAll('.fondo-modal').forEach(m => m.classList.remove('abierto'));
    document.body.classList.remove('modal-open');
}

export function inicializarDock() {
    const dock = document.getElementById('dockMenu');
    const area = document.getElementById('areaTrabajo');
    const btn = document.getElementById('btnToggleDock');
    if (!dock || !area || !btn) return;
    btn.addEventListener('click', () => {
        const escondido = dock.classList.toggle('escondido');
        area.classList.toggle('dock-oculto', escondido);
    });
}

export async function cargarConfigPersonal() {
    try {
        const snap = await getDoc(doc(db, 'dms_config', 'personal'));
        if (snap.exists()) {
            const d = snap.data();
            return {
                asesores: Array.isArray(d.asesores) && d.asesores.length ? d.asesores : PERSONAL_DEFAULT.asesores,
                tecnicos: Array.isArray(d.tecnicos) && d.tecnicos.length ? d.tecnicos : PERSONAL_DEFAULT.tecnicos,
                rangoIdealCitas: d.rangoIdealCitas || PERSONAL_DEFAULT.rangoIdealCitas,
                metaNoShowPct: Number(d.metaNoShowPct) || 5
            };
        }
    } catch (err) {
        console.warn('Usando configuración de personal por defecto:', err);
    }
    return structuredClone(PERSONAL_DEFAULT);
}

export function suscribirConfigPersonal(callback) {
    return onSnapshot(doc(db, 'dms_config', 'personal'), (snap) => {
        if (snap.exists()) {
            const d = snap.data();
            callback({
                asesores: Array.isArray(d.asesores) && d.asesores.length ? d.asesores : PERSONAL_DEFAULT.asesores,
                tecnicos: Array.isArray(d.tecnicos) && d.tecnicos.length ? d.tecnicos : PERSONAL_DEFAULT.tecnicos,
                rangoIdealCitas: d.rangoIdealCitas || PERSONAL_DEFAULT.rangoIdealCitas,
                metaNoShowPct: Number(d.metaNoShowPct) || 5
            });
        } else {
            callback(structuredClone(PERSONAL_DEFAULT));
        }
    }, () => callback(structuredClone(PERSONAL_DEFAULT)));
}

export async function guardarConfigPersonal(cfg) {
    await setDoc(doc(db, 'dms_config', 'personal'), cfg, { merge: true });
}

export async function previsualizarFolioOrdenSiguiente(marca = 'GAC') {
    const prefijo = String(marca || 'GAC').toUpperCase() === 'GWM' ? 'GWM' : 'GAC';
    const anio = String(new Date().getFullYear()).slice(-2);
    try {
        const refCfg = doc(db, 'dms_config', 'consecutivos');
        const snap = await getDoc(refCfg);
        const actual = snap.exists() ? (Number(snap.data()[prefijo]) || 1000) : 1000;
        const siguiente = actual + 1;
        return `${prefijo}-${anio}-${String(siguiente).padStart(4, '0')}`;
    } catch {
        return `${prefijo}-${anio}-${String(Math.floor(1000 + Math.random() * 8999))}`;
    }
}

export async function confirmarConsecutivoFolio(marca = 'GAC', folioUsado = '') {
    const prefijo = String(marca || 'GAC').toUpperCase() === 'GWM' ? 'GWM' : 'GAC';
    const match = String(folioUsado || '').trim().toUpperCase().match(new RegExp(`^${prefijo}-\\d{2}-(\\d+)$`));
    if (!match) return;
    const numeroUsado = Number(match[1]);
    if (!Number.isFinite(numeroUsado)) return;
    try {
        const refCfg = doc(db, 'dms_config', 'consecutivos');
        const snap = await getDoc(refCfg);
        const actual = snap.exists() ? (Number(snap.data()[prefijo]) || 1000) : 1000;
        if (numeroUsado > actual) {
            await setDoc(refCfg, { [prefijo]: numeroUsado }, { merge: true });
        }
    } catch (err) {
        console.warn('No se pudo actualizar consecutivo:', err);
    }
}

export async function generarFolioOrdenSiguiente(marca = 'GAC') {
    const folio = await previsualizarFolioOrdenSiguiente(marca);
    await confirmarConsecutivoFolio(marca, folio);
    return folio;
}

export function construirPatchCambioEstatus(cita, nuevoStatus) {
    const ahoraMs = Date.now();
    const ahoraISO = new Date(ahoraMs).toISOString();
    const patch = {
        status: nuevoStatus,
        ultimaActualizacion: ahoraISO
    };

    if (!cita) return patch;

    const estabaCorriendo = cita.status === 'En Trabajo';
    const acc = Number(cita.tiempoAcumulado) || 0;
    const start = Number(cita.lastStartTime) || 0;

    if (estabaCorriendo && nuevoStatus !== 'En Trabajo') {
        const extra = start > 0 ? Math.max(0, Math.floor((ahoraMs - start) / 1000)) : 0;
        patch.tiempoAcumulado = acc + extra;
        patch.lastStartTime = 0;
    } else if (!estabaCorriendo && nuevoStatus === 'En Trabajo') {
        patch.lastStartTime = ahoraMs;
        if (!cita.horaInicioTaller) patch.horaInicioTaller = ahoraISO;
    }

    return patch;
}

export function cerrarPausaAbierta(pausasOriginal = [], ahoraMs = Date.now()) {
    const ahoraISO = new Date(ahoraMs).toISOString();
    const pausas = Array.isArray(pausasOriginal) ? pausasOriginal.map(p => ({ ...p })) : [];
    if (pausas.length && !pausas[pausas.length - 1].finISO) {
        const ult = pausas[pausas.length - 1];
        ult.finISO = ahoraISO;
        const inicioMs = ult.inicioISO ? new Date(ult.inicioISO).getTime() : ahoraMs;
        ult.duracionSeg = Number.isFinite(inicioMs) ? Math.max(0, Math.round((ahoraMs - inicioMs) / 1000)) : 0;
    }
    return pausas;
}

export function sanitizarTelefono(tel = '') {
    return String(tel || '').replace(/\D+/g, '').slice(0, 10);
}

export function construirUrlWhatsApp(telefono, mensaje = '') {
    const limpio = sanitizarTelefono(telefono);
    if (!limpio) return '';
    const base = `https://wa.me/52${limpio}`;
    return mensaje ? `${base}?text=${encodeURIComponent(mensaje)}` : base;
}

export function iniciarDictadoVoz(textareaEl, btnEl) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
        mostrarToast('Tu navegador no soporta dictado por voz.', 'err');
        return;
    }
    const rec = new SR();
    rec.lang = 'es-MX';
    rec.interimResults = false;
    const textoOriginal = btnEl.textContent;
    btnEl.textContent = '🔴 Escuchando...';
    btnEl.disabled = true;

    rec.onresult = (e) => {
        const txt = e.results?.[0]?.[0]?.transcript || '';
        if (txt && textareaEl) {
            textareaEl.value = textareaEl.value.trim() ? `${textareaEl.value.trim()} ${txt}` : txt;
        }
    };
    rec.onerror = () => mostrarToast('No se pudo capturar el audio.', 'err');
    rec.onend = () => {
        btnEl.textContent = textoOriginal;
        btnEl.disabled = false;
    };
    try {
        rec.start();
    } catch {
        btnEl.textContent = textoOriginal;
        btnEl.disabled = false;
        mostrarToast('No se pudo iniciar el micrófono.', 'err');
    }
}

export function copiarTexto(texto, aviso = 'Copiado') {
    if (!texto) return;
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(texto)
            .then(() => mostrarToast(aviso, 'ok'))
            .catch(() => copiarTextoFallback(texto, aviso));
    } else {
        copiarTextoFallback(texto, aviso);
    }
}

function copiarTextoFallback(texto, aviso) {
    try {
        const ta = document.createElement('textarea');
        ta.value = texto;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        mostrarToast(aviso, 'ok');
    } catch {
        mostrarToast('No se pudo copiar automáticamente', 'err');
    }
}

