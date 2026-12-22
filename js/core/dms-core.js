// js/core/dms-core.js — Reglas operativas de postventa, flujo de estatus, usuarios y utilidades
import { db, doc, getDoc, setDoc, onSnapshot } from './firebase.js';

export const PERSONAL_DEFAULT = {
    asesores: [
        { id: 'ase_1', nombre: 'Asesor 1', clave: 'ASE1', activo: true },
        { id: 'ase_2', nombre: 'Asesor 2', clave: 'ASE2', activo: true }
    ],
    tecnicos: [
        { id: 'tec_1', nombre: 'Técnico 1', clave: 'TEC1', bahia: 'Bahía 1', activo: true },
        { id: 'tec_2', nombre: 'Técnico 2', clave: 'TEC2', bahia: 'Bahía 2', activo: true }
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
    'No Show'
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

export const HORARIOS_LV = ['08:30', '09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30', '16:30', '17:30'];
export const HORARIOS_SAB = ['08:30', '09:30', '10:30', '11:30', '12:30', '13:30'];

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
        'No Show': 'st-noshow'
    };
    return `<span class="dms-badge ${mapa[st] || 'st-agendada'}">${escapeHTML(st)}</span>`;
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

export async function generarFolioOrdenSiguiente(marca = 'GAC') {
    const prefijo = String(marca || 'GAC').toUpperCase() === 'GWM' ? 'GWM' : 'GAC';
    const anio = String(new Date().getFullYear()).slice(-2);
    try {
        const refCfg = doc(db, 'dms_config', 'consecutivos');
        const snap = await getDoc(refCfg);
        const actual = snap.exists() ? (Number(snap.data()[prefijo]) || 1000) : 1000;
        const siguiente = actual + 1;
        await setDoc(refCfg, { [prefijo]: siguiente }, { merge: true });
        return `${prefijo}-${anio}-${String(siguiente).padStart(4, '0')}`;
    } catch {
        return `${prefijo}-${anio}-${String(Math.floor(1000 + Math.random() * 8999))}`;
    }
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
    rec.start();
}

export function copiarTexto(texto, aviso = 'Copiado') {
    if (!texto) return;
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(texto).then(() => mostrarToast(aviso, 'ok')).catch(() => mostrarToast(aviso, 'ok'));
    } else {
        mostrarToast(aviso, 'ok');
    }
}
