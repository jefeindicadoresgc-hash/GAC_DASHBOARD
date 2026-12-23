// js/core/pdf-service.js — Generador PDF seguro para Inspección Técnica y Reporte de Servicio
import { escapeHTML, fmtMinutosCorto } from './dms-core.js';

export async function generarPDFResultados(cita, tecnicoData) {
    if (typeof window.html2pdf !== 'function') {
        window.print();
        return;
    }

    const pdfContenedor = document.createElement('div');
    pdfContenedor.style.padding = '34px';
    pdfContenedor.style.background = '#ffffff';
    pdfContenedor.style.fontFamily = "'Helvetica Neue', Helvetica, Arial, sans-serif";
    pdfContenedor.style.color = '#181818';
    pdfContenedor.style.width = '780px';

    const fechaImpresion = new Date().toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' });

    let tablaMultipuntos = '';
    if (Array.isArray(tecnicoData?.puntos) && tecnicoData.puntos.length > 0) {
        tablaMultipuntos = `
            <h3 style="color:#181818; font-size:13px; border-bottom:2px solid #dfd9c8; padding-bottom:5px; margin-top:20px;">INSPECCIÓN DE PUNTOS DE SEGURIDAD</h3>
            <table style="width:100%; border-collapse:collapse; font-size:11.5px; margin-top:8px;">
                <tr style="background:#ece8dc; text-align:left;">
                    <th style="padding:7px; border:1px solid #dfd9c8;">Sistema</th>
                    <th style="padding:7px; border:1px solid #dfd9c8;">Elemento</th>
                    <th style="padding:7px; border:1px solid #dfd9c8;">Condición</th>
                </tr>
                ${tecnicoData.puntos.map(p => {
                    const color = p.estado === 'Verde' ? '#256d47' : (p.estado === 'Amarillo' ? '#b7791f' : (p.estado === 'Rojo' ? '#b83227' : '#5c5950'));
                    const texto = p.estado === 'Verde' ? 'Óptimo' : (p.estado === 'Amarillo' ? 'Atención' : (p.estado === 'Rojo' ? 'Urgente' : 'N/A'));
                    return `<tr>
                        <td style="padding:7px; border:1px solid #dfd9c8; color:#5c5950;">${escapeHTML(p.cat)}</td>
                        <td style="padding:7px; border:1px solid #dfd9c8; font-weight:700;">${escapeHTML(p.nombre)}</td>
                        <td style="padding:7px; border:1px solid #dfd9c8; color:${color}; font-weight:700;">${texto}</td>
                    </tr>`;
                }).join('')}
            </table>`;

        if (tecnicoData.llantas || tecnicoData.frenos) {
            const ll = tecnicoData.llantas || {};
            const fr = tecnicoData.frenos || {};
            tablaMultipuntos += `
                <div style="display:flex; gap:16px; margin-top:14px; font-size:11.5px;">
                    <div style="flex:1; background:#f5f3ec; padding:12px; border:1px solid #dfd9c8; border-radius:8px;">
                        <strong>Presión Llantas (PSI):</strong><br>
                        Del. Izq: ${escapeHTML(ll.di || '—')} | Del. Der: ${escapeHTML(ll.dd || '—')}<br>
                        Tra. Izq: ${escapeHTML(ll.ti || '—')} | Tra. Der: ${escapeHTML(ll.td || '—')}
                    </div>
                    <div style="flex:1; background:#f5f3ec; padding:12px; border:1px solid #dfd9c8; border-radius:8px;">
                        <strong>Frenos (mm):</strong><br>
                        Del. Izq: ${escapeHTML(fr.di || '—')} | Del. Der: ${escapeHTML(fr.dd || '—')}<br>
                        Tra. Izq: ${escapeHTML(fr.ti || '—')} | Tra. Der: ${escapeHTML(fr.td || '—')}
                    </div>
                </div>`;
        }
    }

    let bloqueDiag = '';
    if (tecnicoData?.causaFallo) {
        bloqueDiag = `
            <div style="margin-top:16px; border-left:4px solid #b83227; background:#fff4f3; padding:12px 14px; font-size:12px;">
                <strong style="color:#b83227;">DICTAMEN DE DIAGNÓSTICO</strong>
                <p style="margin:4px 0;"><strong>Causa:</strong> ${escapeHTML(tecnicoData.causaFallo)}</p>
                <p style="margin:0;"><strong>Solución sugerida:</strong> ${escapeHTML(tecnicoData.remedioFallo || '—')}</p>
            </div>`;
    }

    pdfContenedor.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-end; border-bottom:3px solid #181818; padding-bottom:12px; margin-bottom:18px;">
            <div>
                <h1 style="margin:0; font-size:21px; letter-spacing:0.5px;">REPORTE DE SERVICIO POSTVENTA</h1>
                <p style="margin:4px 0 0; font-size:12px; color:#5c5950; font-weight:700;">${escapeHTML(cita.marca || 'GAC')} COATZACOALCOS</p>
            </div>
            <div style="text-align:right; font-size:11.5px; color:#5c5950;">
                <strong>Fecha:</strong> ${escapeHTML(fechaImpresion)}<br>
                <strong>Orden:</strong> ${escapeHTML(cita.numeroOrden || 'Sin OS')} · <strong>Placas:</strong> ${escapeHTML(cita.placas || 'S/P')}
            </div>
        </div>

        <div style="background:#f5f3ec; border:1px solid #dfd9c8; border-radius:10px; padding:12px 14px; display:flex; justify-content:space-between; font-size:12px;">
            <div>
                <div style="color:#5c5950; font-size:10px; text-transform:uppercase;">Cliente</div>
                <strong style="font-size:14px;">${escapeHTML(cita.nombreCliente || '—')}</strong>
                <div style="color:#5c5950; font-size:11px; margin-top:2px;">Técnico: ${escapeHTML(tecnicoData?.tecnicoNombre || cita.tecnicoNombre || '—')} · Tiempo: ${fmtMinutosCorto(tecnicoData?.tiempoTotalSegundos || 0)}</div>
            </div>
            <div style="text-align:right;">
                <div style="color:#5c5950; font-size:10px; text-transform:uppercase;">Vehículo</div>
                <strong>${escapeHTML(cita.modelo || '—')}</strong>
                <div style="color:#5c5950; font-size:11px;">VIN: ${escapeHTML(cita.vin || '—')}</div>
            </div>
        </div>

        ${tablaMultipuntos}
        ${bloqueDiag}

        <div style="margin-top:20px;">
            <h3 style="font-size:12.5px; border-bottom:2px solid #dfd9c8; padding-bottom:4px;">OBSERVACIONES DEL TALLER</h3>
            <p style="font-size:12px; line-height:1.5; background:#f5f3ec; padding:12px; border:1px solid #dfd9c8; border-radius:8px;">
                ${escapeHTML(tecnicoData?.comentarios || 'Servicio concluido satisfactoriamente.')}
            </p>
        </div>`;

    const wrapper = document.createElement('div');
    wrapper.style.position = 'fixed';
    wrapper.style.left = '-9999px';
    wrapper.style.top = '0';
    wrapper.style.width = '780px';
    wrapper.style.background = '#ffffff';
    wrapper.style.zIndex = '-1';
    wrapper.appendChild(pdfContenedor);
    document.body.appendChild(wrapper);
    try {
        await window.html2pdf().set({
            margin: 0.4,
            filename: `Reporte_${(cita.numeroOrden || cita.placas || 'Servicio').replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`,
            image: { type: 'jpeg', quality: 0.96 },
            html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: 820 },
            jsPDF: { unit: 'in', format: 'letter', orientation: 'portrait' }
        }).from(pdfContenedor).save();
    } finally {
        if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
    }
}
