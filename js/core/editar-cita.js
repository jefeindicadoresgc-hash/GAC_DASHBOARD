// js/core/editar-cita.js — Modal de edición completa de citas (exclusivo para perfil MAIN / LÍDER)
import { db, doc, updateDoc } from './firebase.js';
import {
    catalogoServicios, obtenerPrecioServicio, obtenerPreciosServicio,
    obtenerKmsModelo, obtenerPaquetesMarca, obtenerPaqueteDefault, nombrePaqueteServicio
} from './catalogo.js';
import {
    ESTATUS_ABIERTOS_TALLER, hoyISO, horariosParaFecha, parseISOFecha,
    escapeHTML, mxnFormat, sanitizarTelefono, construirPatchCambioEstatus,
    abrirModal, cerrarModales, mostrarToast
} from './dms-core.js';

function mapaHorasOcupadasPC(todasLasCitas, fechaStr, excluirId) {
    const mapa = new Map();
    (todasLasCitas || []).forEach(c => {
        if (c.id !== excluirId && c.fecha === fechaStr && c.status !== 'No Show' && c.status !== 'Cancelada' && c.hora) {
            mapa.set(c.hora, c.marca || 'OCUP');
        }
    });
    return mapa;
}

function asegurarContenedorModal() {
    let modal = document.getElementById('modalEditarCitaLider');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'modalEditarCitaLider';
    modal.className = 'fondo-modal';
    modal.innerHTML = `<div class="caja-modal" style="max-width:640px;" id="modalEditarCitaBody"></div>`;
    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.remove('abierto');
    });
    document.body.appendChild(modal);
    return modal;
}

export function abrirModalEditarCita(cita, todasLasCitas = [], configPersonal = null) {
    const rol = localStorage.getItem('dms_rol');
    if (!cita || rol !== 'MAIN') {
        mostrarToast('Solo el Líder / Main puede editar los datos de una cita.', 'err');
        return;
    }

    cerrarModales();
    const modal = asegurarContenedorModal();
    const box = modal.querySelector('#modalEditarCitaBody');

    const marcaIni = catalogoServicios[cita.marca] ? cita.marca : 'GAC';
    const etq = Array.isArray(cita.etiquetas) ? cita.etiquetas : [];
    const tieneMant = etq.includes('🟢') || Number(cita.kmServicio) > 0;
    const tieneRep = etq.includes('🟡');
    const tieneDiag = etq.includes('🔴');
    const tieneGar = Boolean(cita.esGarantia);
    const asesores = (configPersonal?.asesores || []).filter(a => a.activo !== false);
    const tecnicos = (configPersonal?.tecnicos || []).filter(t => t.activo !== false);
    const estatusOpts = ['Agendada', ...ESTATUS_ABIERTOS_TALLER, 'Entregado', 'No Show', 'Cancelada'];
    const confOpts = ['Pendiente', 'Enviado', 'Confirmada', 'Cancelada'];
    const pagoOpts = ['Efectivo', 'Tarjeta', 'Transferencia', 'Garantía'];
    let paqSel = cita.paqueteServicioId || obtenerPaqueteDefault(marcaIni) || 'paquete2';

    box.innerHTML = `
        <div class="modal-head">
            <div>
                <h3>✏️ Editar Datos de Cita</h3>
                <div style="font-size:0.75rem; color:var(--texto-secundario);">${escapeHTML(cita.numeroOrden || 'Cita')} · Solo Líder / Main</div>
            </div>
            <button type="button" class="btn-pildora btn-sm" id="btnCerrarEditCita">✕</button>
        </div>

        <form id="pcEditCitaForm" class="form-grid">
            <div class="form-group full-width">
                <label for="pcEcCliente">Nombre Completo del Cliente *</label>
                <input type="text" id="pcEcCliente" class="dms-input" value="${escapeHTML(cita.nombreCliente || '')}" required>
            </div>

            <div class="form-group">
                <label for="pcEcTel">WhatsApp (10 dígitos)</label>
                <input type="tel" id="pcEcTel" class="dms-input" inputmode="numeric" maxlength="10" value="${escapeHTML(sanitizarTelefono(cita.telefono || ''))}">
            </div>
            <div class="form-group">
                <label for="pcEcPago">Método de Pago</label>
                <select id="pcEcPago" class="dms-select">
                    ${pagoOpts.map(p => `<option value="${p}" ${(cita.metodoPago || 'Efectivo') === p ? 'selected' : ''}>${p}</option>`).join('')}
                </select>
            </div>

            <div class="form-group">
                <label for="pcEcMarca">Marca *</label>
                <select id="pcEcMarca" class="dms-select" required>
                    <option value="GAC" ${marcaIni === 'GAC' ? 'selected' : ''}>GAC Motor</option>
                    <option value="GWM" ${marcaIni === 'GWM' ? 'selected' : ''}>GWM</option>
                </select>
            </div>
            <div class="form-group">
                <label for="pcEcModelo">Modelo *</label>
                <select id="pcEcModelo" class="dms-select" required></select>
            </div>

            <div class="form-group">
                <label for="pcEcPlacas">Placas</label>
                <input type="text" id="pcEcPlacas" class="dms-input" style="text-transform:uppercase;" value="${escapeHTML(cita.placas || '')}" placeholder="S/P">
            </div>
            <div class="form-group">
                <label for="pcEcOrden">No. Orden (Opcional)</label>
                <input type="text" id="pcEcOrden" class="dms-input" style="text-transform:uppercase;" value="${escapeHTML(cita.numeroOrden || '')}" placeholder="Sin OS">
            </div>

            <div class="form-group full-width">
                <label for="pcEcVin" style="display:flex; justify-content:space-between;">
                    <span>VIN (17 caracteres)</span>
                    <span id="pcEcVinCnt">${(cita.vin || '').length}/17</span>
                </label>
                <input type="text" id="pcEcVin" class="dms-input" maxlength="17" style="text-transform:uppercase;" value="${escapeHTML(cita.vin || '')}">
            </div>

            <div class="form-group">
                <label for="pcEcFecha">Fecha (Lun–Sáb) *</label>
                <input type="date" id="pcEcFecha" class="dms-input" value="${escapeHTML(cita.fecha || hoyISO())}" required>
            </div>
            <div class="form-group">
                <label for="pcEcHora">Hora (c/30 min) *</label>
                <select id="pcEcHora" class="dms-select" required></select>
            </div>

            <div class="form-group full-width">
                <label>Tipo de Servicio</label>
                <div style="display:flex; gap:12px; flex-wrap:wrap; background:var(--fondo-pagina); border:1px solid var(--borde-suave); border-radius:10px; padding:9px 12px;">
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:0.8rem; text-transform:none;"><input type="checkbox" id="pcEcMant" ${tieneMant ? 'checked' : ''}> 🟢 Mantenimiento</label>
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:0.8rem; text-transform:none;"><input type="checkbox" id="pcEcRep" ${tieneRep ? 'checked' : ''}> 🟡 Reparación</label>
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:0.8rem; text-transform:none;"><input type="checkbox" id="pcEcDiag" ${tieneDiag ? 'checked' : ''}> 🔴 Diagnóstico</label>
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:0.8rem; text-transform:none;"><input type="checkbox" id="pcEcGar" ${tieneGar ? 'checked' : ''}> 🛡️ Garantía</label>
                </div>
            </div>

            <div class="form-group full-width ${tieneMant ? '' : 'oculto'}" id="pcEcBoxKm">
                <label for="pcEcKm">Kilometraje del Servicio</label>
                <select id="pcEcKm" class="dms-select"></select>
            </div>

            <div class="form-group full-width oculto" id="pcEcBoxPaq">
                <label>Paquete de Servicio GAC</label>
                <div class="pkg-grid" id="pcEcPkgGrid"></div>
            </div>

            <div class="form-group full-width">
                <label for="pcEcDetalle">Detalle del Servicio</label>
                <textarea id="pcEcDetalle" class="dms-textarea" rows="2">${escapeHTML(cita.detalle || '')}</textarea>
            </div>

            <div class="form-group">
                <label for="pcEcPrecio">Precio Estimado (MXN)</label>
                <input type="number" id="pcEcPrecio" class="dms-input" step="0.01" min="0" value="${Number(cita.precioServicio) || 0}">
            </div>
            <div class="form-group">
                <label for="pcEcConf">Confirmación 3 PM</label>
                <select id="pcEcConf" class="dms-select">
                    ${confOpts.map(st => `<option value="${st}" ${(cita.confirmacionStatus || 'Pendiente') === st ? 'selected' : ''}>${st}</option>`).join('')}
                </select>
            </div>

            <div class="form-group">
                <label for="pcEcEstatus">Estatus</label>
                <select id="pcEcEstatus" class="dms-select">
                    ${estatusOpts.map(st => `<option value="${st}" ${(cita.status || 'Agendada') === st ? 'selected' : ''}>${st}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label for="pcEcAsesor">Asesor</label>
                <select id="pcEcAsesor" class="dms-select">
                    <option value="">Sin asignar</option>
                    ${asesores.map(a => `<option value="${escapeHTML(a.nombre)}" ${cita.asesorNombre === a.nombre ? 'selected' : ''}>${escapeHTML(a.nombre)}</option>`).join('')}
                    ${cita.asesorNombre && !asesores.some(a => a.nombre === cita.asesorNombre) ? `<option value="${escapeHTML(cita.asesorNombre)}" selected>${escapeHTML(cita.asesorNombre)}</option>` : ''}
                </select>
            </div>

            <div class="form-group full-width">
                <label for="pcEcTecnico">Técnico Asignado</label>
                <select id="pcEcTecnico" class="dms-select">
                    <option value="">Libre (Cualquier bahía)</option>
                    ${tecnicos.map(t => `<option value="${escapeHTML(t.nombre)}" ${cita.tecnicoNombre === t.nombre ? 'selected' : ''}>${escapeHTML(t.nombre)} (${escapeHTML(t.bahia || 'Bahía 1')})</option>`).join('')}
                    ${cita.tecnicoNombre && !tecnicos.some(t => t.nombre === cita.tecnicoNombre) ? `<option value="${escapeHTML(cita.tecnicoNombre)}" selected>${escapeHTML(cita.tecnicoNombre)}</option>` : ''}
                </select>
            </div>

            <div class="form-group full-width" style="display:flex; gap:8px; margin-top:4px;">
                <button type="button" class="btn-pildora" id="btnCancelarEditCita" style="flex:1;">Cancelar</button>
                <button type="submit" class="btn-oscuro" id="pcEcBtnGuardar" style="flex:2;">💾 Guardar Cambios de la Cita</button>
            </div>
        </form>
    `;

    const selMarca = box.querySelector('#pcEcMarca');
    const selMod = box.querySelector('#pcEcModelo');
    const selKm = box.querySelector('#pcEcKm');
    const inpFecha = box.querySelector('#pcEcFecha');
    const selHora = box.querySelector('#pcEcHora');
    const chkM = box.querySelector('#pcEcMant');
    const chkR = box.querySelector('#pcEcRep');
    const chkD = box.querySelector('#pcEcDiag');
    const chkG = box.querySelector('#pcEcGar');
    const boxKm = box.querySelector('#pcEcBoxKm');
    const boxPaq = box.querySelector('#pcEcBoxPaq');
    const pkgGrid = box.querySelector('#pcEcPkgGrid');
    const inpPrecio = box.querySelector('#pcEcPrecio');
    const txtDet = box.querySelector('#pcEcDetalle');
    const inpVin = box.querySelector('#pcEcVin');
    const lblVin = box.querySelector('#pcEcVinCnt');
    const inpTel = box.querySelector('#pcEcTel');

    const poblarModelos = (m, modDeseado = '') => {
        const cat = catalogoServicios[m] || catalogoServicios.GAC;
        const mods = [...cat.modelos];
        if (modDeseado && !mods.includes(modDeseado)) mods.unshift(modDeseado);
        selMod.innerHTML = '<option value="">Seleccione modelo...</option>' +
            mods.map(x => `<option value="${escapeHTML(x)}" ${x === modDeseado ? 'selected' : ''}>${escapeHTML(x)}</option>`).join('');
    };

    const poblarKms = (m, mod, kmDeseado = '') => {
        const lista = obtenerKmsModelo(m, mod);
        selKm.innerHTML = '<option value="">Seleccione kilometraje...</option>' +
            lista.map(k => `<option value="${k.km}" ${String(k.km) === String(kmDeseado) ? 'selected' : ''}>${escapeHTML(k.etiqueta)}</option>`).join('');
    };

    const poblarHoras = (fStr, horaDeseada = '') => {
        const slots = horariosParaFecha(fStr);
        if (!slots.length) {
            selHora.innerHTML = '<option value="">Domingo cerrado</option>';
            return;
        }
        const ocupadas = mapaHorasOcupadasPC(todasLasCitas, fStr, cita.id);
        const opts = [];
        if (horaDeseada && !slots.includes(horaDeseada)) {
            opts.push(`<option value="${escapeHTML(horaDeseada)}" selected>${escapeHTML(horaDeseada)} — Actual</option>`);
        }
        slots.forEach(h => {
            const marcaOcu = ocupadas.get(h);
            const sel = h === horaDeseada ? 'selected' : '';
            const dis = marcaOcu && !sel ? 'disabled' : '';
            const tag = sel ? ' — Actual' : (marcaOcu ? ` — Ocupado (${marcaOcu})` : ' — Disponible');
            opts.push(`<option value="${h}" ${sel} ${dis}>${h}${tag}</option>`);
        });
        selHora.innerHTML = opts.join('');
    };

    const actualizarPaquetesYPrecio = (autoActualizarPrecio = false) => {
        const isM = chkM.checked;
        const marca = selMarca.value;
        const modelo = selMod.value;
        const km = Number(selKm.value) || 0;
        const paquetes = obtenerPaquetesMarca(marca);

        boxKm.classList.toggle('oculto', !isM);
        const preciosObj = (isM && modelo && km) ? obtenerPreciosServicio(marca, modelo, km) : null;
        const mostrarPaq = isM && paquetes.length > 1 && preciosObj && preciosObj.paquete1 != null && preciosObj.paquete2 != null;
        boxPaq.classList.toggle('oculto', !mostrarPaq);

        if (mostrarPaq) {
            if (!paquetes.some(pq => pq.id === paqSel)) {
                paqSel = obtenerPaqueteDefault(marca) || 'paquete2';
            }
            pkgGrid.innerHTML = paquetes.map(pq => {
                const act = pq.id === paqSel;
                const val = Number(preciosObj[pq.id]) || 0;
                return `<button type="button" class="pkg-card ${act ? 'activa' : ''}" data-pcepkg="${pq.id}">
                    <span class="pkg-top"><span>${escapeHTML(pq.nombre)}</span><span>${act ? '✓' : ''}</span></span>
                    <span class="pkg-price">${mxnFormat.format(val)}</span>
                </button>`;
            }).join('');
        } else {
            pkgGrid.innerHTML = '';
        }

        if (autoActualizarPrecio && isM && modelo && km) {
            const nuevoP = obtenerPrecioServicio(marca, modelo, km, paqSel);
            if (nuevoP > 0) inpPrecio.value = nuevoP;
            const paqNom = mostrarPaq ? nombrePaqueteServicio(marca, paqSel) : '';
            const prefMant = paqNom ? `Mant. ${km.toLocaleString()} km · ${paqNom}` : `Mant. ${km.toLocaleString()} km`;
            const partes = (txtDet.value || '').split('|').map(s => s.trim()).filter(Boolean);
            const resto = partes.filter(s => !/^Mant\.\s/i.test(s));
            txtDet.value = [prefMant, ...resto].join(' | ');
        }
    };

    poblarModelos(marcaIni, cita.modelo || '');
    poblarKms(marcaIni, cita.modelo || '', cita.kmServicio || '');
    poblarHoras(cita.fecha || hoyISO(), cita.hora || '');
    actualizarPaquetesYPrecio(false);

    box.querySelector('#btnCerrarEditCita').addEventListener('click', cerrarModales);
    box.querySelector('#btnCancelarEditCita').addEventListener('click', cerrarModales);

    selMarca.addEventListener('change', () => {
        paqSel = obtenerPaqueteDefault(selMarca.value) || 'paquete2';
        poblarModelos(selMarca.value, '');
        poblarKms(selMarca.value, '', '');
        actualizarPaquetesYPrecio(false);
    });
    selMod.addEventListener('change', () => {
        poblarKms(selMarca.value, selMod.value, selKm.value);
        actualizarPaquetesYPrecio(true);
    });
    selKm.addEventListener('change', () => actualizarPaquetesYPrecio(true));
    chkM.addEventListener('change', () => actualizarPaquetesYPrecio(true));
    pkgGrid.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-pcepkg]');
        if (!btn) return;
        paqSel = btn.dataset.pcepkg;
        actualizarPaquetesYPrecio(true);
    });
    inpFecha.addEventListener('change', () => poblarHoras(inpFecha.value, inpFecha.value === cita.fecha ? (cita.hora || '') : ''));

    inpVin.addEventListener('input', () => {
        const v = inpVin.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 17);
        inpVin.value = v;
        lblVin.textContent = `${v.length}/17`;
        lblVin.style.color = v.length === 17 ? 'var(--color-ok)' : 'var(--texto-secundario)';
    });
    inpTel.addEventListener('input', () => { inpTel.value = sanitizarTelefono(inpTel.value); });

    box.querySelector('#pcEditCitaForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fechaN = inpFecha.value;
        const dt = parseISOFecha(fechaN);
        if (!dt || dt.getDay() === 0) {
            mostrarToast('Domingos cerrado. Selecciona Lunes a Sábado.', 'err');
            return;
        }
        const horaN = selHora.value;
        if (!horaN) {
            mostrarToast('Selecciona una hora disponible.', 'err');
            return;
        }

        const btn = box.querySelector('#pcEcBtnGuardar');
        btn.disabled = true;
        btn.textContent = 'Guardando...';

        const marcaN = selMarca.value;
        const modeloN = selMod.value;
        const kmN = chkM.checked ? (Number(selKm.value) || 0) : 0;
        const tienePaq = chkM.checked && obtenerPaquetesMarca(marcaN).length > 1 && kmN > 0;
        const paqIdN = tienePaq ? paqSel : '';
        const paqNomN = paqIdN ? nombrePaqueteServicio(marcaN, paqIdN) : '';
        const nuevasEtq = [];
        if (chkM.checked) nuevasEtq.push('🟢');
        if (chkR.checked) nuevasEtq.push('🟡');
        if (chkD.checked) nuevasEtq.push('🔴');

        const nuevoSt = box.querySelector('#pcEcEstatus').value;
        const bit = Array.isArray(cita.bitacora) ? [...cita.bitacora] : [];
        bit.push({
            autor: localStorage.getItem('dms_usuario') || 'Líder',
            fechaHora: new Date().toLocaleString('es-MX'),
            texto: 'Datos de cita modificados por Líder'
        });

        const patch = {
            ...construirPatchCambioEstatus(cita, nuevoSt),
            nombreCliente: box.querySelector('#pcEcCliente').value.trim(),
            telefono: sanitizarTelefono(inpTel.value),
            metodoPago: box.querySelector('#pcEcPago').value,
            marca: marcaN,
            modelo: modeloN,
            placas: box.querySelector('#pcEcPlacas').value.toUpperCase().trim(),
            numeroOrden: box.querySelector('#pcEcOrden').value.toUpperCase().trim(),
            vin: inpVin.value.toUpperCase().trim(),
            fecha: fechaN,
            hora: horaN,
            kmServicio: kmN,
            paqueteServicioId: paqIdN,
            paqueteServicio: paqNomN,
            etiquetas: nuevasEtq,
            esGarantia: chkG.checked,
            detalle: txtDet.value.trim(),
            precioServicio: Math.max(0, Number(inpPrecio.value) || 0),
            costoExtra: chkR.checked || chkD.checked,
            confirmacionStatus: box.querySelector('#pcEcConf').value,
            asesorNombre: box.querySelector('#pcEcAsesor').value,
            tecnicoNombre: box.querySelector('#pcEcTecnico').value,
            bitacora: bit,
            editadoPorLiderAt: new Date().toISOString()
        };

        if (nuevoSt === 'Entregado' && !cita.fechaEntrega) {
            patch.fechaEntrega = hoyISO();
            patch.timestampEntrega = Date.now();
        }
        if (nuevoSt === 'Agendada' && cita.status === 'No Show') {
            patch.tuvoNoShow = false;
            patch.motivoNoShow = '';
        }

        try {
            await updateDoc(doc(db, 'citas', cita.id), patch);
            cerrarModales();
            mostrarToast('✓ Datos de cita actualizados por Líder', 'ok');
        } catch (err) {
            console.error(err);
            mostrarToast('Error al guardar cambios en Firebase', 'err');
            btn.disabled = false;
            btn.textContent = '💾 Guardar Cambios de la Cita';
        }
    });

    abrirModal('modalEditarCitaLider');
}
