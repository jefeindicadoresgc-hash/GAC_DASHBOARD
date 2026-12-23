// js/modules/ordenes-excel.js — Importador inteligente de Reporte de Órdenes (.xls / .xlsx / .csv) para Main
import { db, doc, setDoc } from '../core/firebase.js';
import { detectarMarcaDesdeTexto } from '../core/catalogo.js';
import { SECCIONES_ORDEN, hoyISO } from '../core/dms-core.js';

function normalizarClave(str) {
    return String(str || '')
        .toUpperCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function parseNumero(val) {
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    const limpio = String(val ?? '').replace(/[^0-9.-]+/g, '');
    const n = parseFloat(limpio);
    return isNaN(n) ? 0 : n;
}

function normalizarFechaISO(val) {
    if (val === null || val === undefined || val === '') return hoyISO();
    if (typeof val === 'number') {
        const utc = new Date(Math.round((val - 25569) * 86400 * 1000));
        if (!isNaN(utc.getTime())) {
            return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
        }
    }
    const str = String(val).trim();
    const isoM = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoM) return `${isoM[1]}-${isoM[2].padStart(2, '0')}-${isoM[3].padStart(2, '0')}`;
    const dmyM = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
    if (dmyM) {
        const y = dmyM[3].length === 2 ? `20${dmyM[3]}` : dmyM[3];
        return `${y}-${dmyM[2].padStart(2, '0')}-${dmyM[1].padStart(2, '0')}`;
    }
    return hoyISO();
}

function detectarSeccion(orden, tipoTxt = '') {
    const t = normalizarClave(tipoTxt);
    if (t.includes('GARANT')) return 'G';
    if (t.includes('ASEGUR') || t.includes('SINIEST') || t.includes('HYP')) return 'A';
    if (t.includes('SEMINUEV')) return 'S';
    if (t.includes('PREVIA') || t.includes('VENTA')) return 'V';
    if (t.includes('INTERN')) return 'I';
    if (t.includes('NORMAL') || t.includes('PUBLICO') || t.includes('CLIENTE')) return 'N';

    const pref = String(orden || '').trim().toUpperCase().charAt(0);
    if (SECCIONES_ORDEN[pref]) return pref;
    return 'N';
}

export async function parsearExcelOrdenes(file) {
    if (typeof window.XLSX === 'undefined') {
        throw new Error('La librería de Excel (SheetJS) aún no termina de cargar.');
    }

    const buffer = await file.arrayBuffer();
    const wb = window.XLSX.read(new Uint8Array(buffer), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

    if (!Array.isArray(rows) || rows.length < 2) {
        throw new Error('El archivo no contiene filas válidas.');
    }

    // Buscar automáticamente la fila de encabezados en las primeras 15 filas
    let headerIdx = -1;
    for (let i = 0; i < Math.min(15, rows.length); i++) {
        const txts = (rows[i] || []).map(normalizarClave);
        const tieneOrden = txts.some(c => c.includes('ORDEN') || c === 'FOLIO' || c === 'OS');
        const tieneOtro = txts.some(c => c.includes('CLIENTE') || c.includes('PLACA') || c.includes('AUTO') || c.includes('MODELO') || c.includes('FACTURA') || c.includes('IMPORTE') || c.includes('SERIE'));
        if (tieneOrden && tieneOtro) {
            headerIdx = i;
            break;
        }
    }
    if (headerIdx === -1) headerIdx = 0;

    const headers = (rows[headerIdx] || []).map(normalizarClave);
    const col = (...patrones) => headers.findIndex(h => patrones.some(p => p.test(h)));

    const idxOrden = col(/NO\.?\s*ORDEN/, /^ORDEN/, /^OS$/, /FOLIO/);
    const idxFactura = col(/FACTURA/);
    const idxCliente = col(/CLIENTE/, /NOMBRE/);
    const idxAsesor = col(/ASESOR/);
    const idxTecnico = col(/TECNICO/, /MECANICO/);
    const idxDias = col(/^DIAS/, /ANTIG/);
    const idxStatus = col(/STATUS/, /ESTATUS/, /ESTADO/);
    const idxMarca = col(/^MARCA/);
    const idxAuto = col(/^AUTO/, /VEHICULO/, /MODELO/, /UNIDAD/);
    const idxPlacas = col(/PLACA/);
    const idxVin = col(/^VIN/, /^NIV/, /SERIE/, /CHASIS/);
    const idxFecha = col(/FECHA/);
    const idxTipo = col(/TIPO/, /SECCION/, /CARGO/);
    const idxImporte = col(/IMPORTE/, /VENTA/, /SUBTOTAL/, /TOTAL/, /MONTO/);

    const ordenes = [];
    const resumenSecciones = { N: 0, G: 0, A: 0, V: 0, S: 0, I: 0 };
    let totalImporte = 0;
    let totalFacturadas = 0;
    let totalAbiertas = 0;
    let cntGAC = 0;
    let cntGWM = 0;

    for (let i = headerIdx + 1; i < rows.length; i++) {
        const fila = rows[i] || [];
        const ordenRaw = String(idxOrden >= 0 ? fila[idxOrden] : fila[0] || '').trim().toUpperCase();
        if (!ordenRaw || ordenRaw.length < 3 || ordenRaw.includes('TOTAL')) continue;

        const factura = idxFactura >= 0 ? String(fila[idxFactura] || '').trim().toUpperCase() : '';
        const cliente = idxCliente >= 0 ? String(fila[idxCliente] || '').trim() : '';
        const auto = idxAuto >= 0 ? String(fila[idxAuto] || '').trim() : '';
        const marcaRaw = idxMarca >= 0 ? String(fila[idxMarca] || '').trim().toUpperCase() : '';
        const marca = (marcaRaw.includes('GWM') || marcaRaw.includes('GREAT'))
            ? 'GWM'
            : (marcaRaw.includes('GAC') ? 'GAC' : detectarMarcaDesdeTexto(`${ordenRaw} ${auto} ${cliente}`));

        const tipoTxt = idxTipo >= 0 ? String(fila[idxTipo] || '').trim() : '';
        const seccion = detectarSeccion(ordenRaw, tipoTxt);
        const importe = idxImporte >= 0 ? parseNumero(fila[idxImporte]) : 0;
        const estatusRaw = idxStatus >= 0 ? String(fila[idxStatus] || '').trim() : '';
        const esFacturada = Boolean(factura) || /FACTUR|CERRAD|ENTREG/.test(normalizarClave(estatusRaw));

        if (esFacturada) totalFacturadas++; else totalAbiertas++;
        if (marca === 'GWM') cntGWM++; else cntGAC++;
        resumenSecciones[seccion] = (resumenSecciones[seccion] || 0) + 1;
        totalImporte += importe;

        ordenes.push({
            orden: ordenRaw,
            factura,
            seccion,
            seccionNombre: SECCIONES_ORDEN[seccion] || 'Normal',
            marca,
            fecha: idxFecha >= 0 ? normalizarFechaISO(fila[idxFecha]) : hoyISO(),
            cliente: cliente || 'Sin cliente',
            asesor: idxAsesor >= 0 ? String(fila[idxAsesor] || '').trim() : '',
            tecnico: idxTecnico >= 0 ? String(fila[idxTecnico] || '').trim() : '',
            auto: auto || 'Unidad',
            placas: idxPlacas >= 0 ? String(fila[idxPlacas] || '').trim().toUpperCase() : '',
            vin: idxVin >= 0 ? String(fila[idxVin] || '').trim().toUpperCase() : '',
            dias: idxDias >= 0 ? Math.max(0, Math.round(parseNumero(fila[idxDias]))) : 0,
            estatus: estatusRaw || (esFacturada ? 'Facturada' : 'Abierta'),
            esFacturada,
            importe
        });
    }

    if (!ordenes.length) {
        throw new Error('No se detectaron filas de órdenes válidas. Verifica que tenga columna "No. Orden" o "Orden".');
    }

    return {
        archivo: file.name,
        fechaCargaISO: new Date().toISOString(),
        totalOrdenes: ordenes.length,
        totalFacturadas,
        totalAbiertas,
        cntGAC,
        cntGWM,
        totalImporte,
        resumenSecciones,
        ordenes
    };
}

export async function guardarReporteOrdenesFirebase(claveMes, reporteData) {
    const aproxBytes = new Blob([JSON.stringify(reporteData)]).size;
    if (aproxBytes > 920000) {
        throw new Error(`El reporte es demasiado grande (${Math.round(aproxBytes / 1024)} KB, límite 900 KB). Filtra solo el mes actual antes de subirlo.`);
    }
    const refDoc = doc(db, 'ordenes_reporte', claveMes);
    await setDoc(refDoc, reporteData);
}
