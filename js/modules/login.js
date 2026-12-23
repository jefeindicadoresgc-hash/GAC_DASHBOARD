// js/modules/login.js — Control de acceso unificado DMS (GAC Motor & GWM)
import { cargarConfigPersonal } from '../core/dms-core.js';

const inputCode = document.getElementById('loginCode');
const btnLogin = document.getElementById('btnLogin');
const errorMsg = document.getElementById('errorMsg');

function mostrarError(msg) {
    errorMsg.textContent = msg || '⚠️ Clave no reconocida. Verifica tu acceso.';
    errorMsg.style.display = 'block';
    setTimeout(() => { errorMsg.style.display = 'none'; }, 3200);
}

async function validarAcceso() {
    const code = (inputCode.value || '').toUpperCase().trim();
    if (!code) {
        inputCode.focus();
        return;
    }

    btnLogin.disabled = true;
    btnLogin.textContent = 'Validando...';

    try {
        // 1. MAIN GERENCIAL / ADMINISTRADOR / LÍDER
        if (code === 'MAIN' || code === 'LIDER' || code === '0520' || code === 'ADMIN') {
            localStorage.setItem('dms_rol', 'MAIN');
            localStorage.setItem('dms_usuario', 'Gerencia Postventa');
            localStorage.setItem('dms_marca', 'GLOBAL');
            window.location.href = 'pages/main.html';
            return;
        }

        // 2. ÁREA DE CITAS (BDC) — Global o por marca
        if (code === 'CITAS' || code === 'CITASGAC' || code === 'CITASGWM') {
            const marca = code === 'CITASGAC' ? 'GAC' : (code === 'CITASGWM' ? 'GWM' : 'GLOBAL');
            localStorage.setItem('dms_rol', 'CITAS');
            localStorage.setItem('dms_usuario', marca === 'GLOBAL' ? 'Control de Citas' : `Citas ${marca}`);
            localStorage.setItem('dms_marca', marca);
            window.location.href = 'pages/citas.html';
            return;
        }

        // 3. REFACCIONES Y PRESUPUESTOS
        if (code === 'REFACCIONES' || code === 'REF') {
            localStorage.setItem('dms_rol', 'REFACCIONES');
            localStorage.setItem('dms_usuario', 'Refacciones');
            localStorage.setItem('dms_marca', 'GLOBAL');
            window.location.href = 'pages/asesor.html?tab=presupuestos';
            return;
        }

        // 4. ASESOR GENÉRICO
        if (code === 'ASESOR') {
            localStorage.setItem('dms_rol', 'ASESOR');
            localStorage.setItem('dms_usuario', 'Asesor de Servicio');
            localStorage.setItem('dms_marca', 'GLOBAL');
            window.location.href = 'pages/asesor.html';
            return;
        }

        // 5. TÉCNICO GENÉRICO
        if (code === 'TECNICO') {
            localStorage.setItem('dms_rol', 'TECNICO');
            localStorage.setItem('dms_usuario', '');
            localStorage.setItem('dms_tecnico_id', '');
            window.location.href = 'pages/tecnico.html';
            return;
        }

        // 6. CLAVES PERSONALES CONFIGURADAS EN MAIN (Firestore dms_config/personal)
        const cfg = await cargarConfigPersonal();

        const aseMatch = (cfg.asesores || []).find(a => a.activo !== false && String(a.clave || '').toUpperCase().trim() === code);
        if (aseMatch) {
            localStorage.setItem('dms_rol', 'ASESOR');
            localStorage.setItem('dms_usuario', aseMatch.nombre);
            localStorage.setItem('dms_marca', 'GLOBAL');
            window.location.href = 'pages/asesor.html';
            return;
        }

        const tecMatch = (cfg.tecnicos || []).find(t => t.activo !== false && String(t.clave || '').toUpperCase().trim() === code);
        if (tecMatch) {
            localStorage.setItem('dms_rol', 'TECNICO');
            localStorage.setItem('dms_usuario', tecMatch.nombre);
            localStorage.setItem('dms_tecnico_id', tecMatch.id || '');
            localStorage.setItem('dms_bahia', tecMatch.bahia || 'Bahía 1');
            window.location.href = 'pages/tecnico.html';
            return;
        }

        mostrarError('⚠️ Clave no reconocida. Verifica tu acceso.');
        inputCode.value = '';
        inputCode.focus();
    } catch (err) {
        console.error(err);
        mostrarError('⚠️ Error de conexión con Firebase.');
    } finally {
        btnLogin.disabled = false;
        btnLogin.textContent = 'Ingresar al Sistema';
    }
}

btnLogin.addEventListener('click', validarAcceso);
inputCode.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') validarAcceso();
});
