import React, { useEffect, useState } from 'react';
import {
  Sprout,
  LayoutDashboard,
  Users,
  User,
  ShoppingBag,
  ShoppingCart,
  Wallet,
  Coins,
  BarChart3,
  Calendar,
  ArrowLeftRight,
  ClipboardList,
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Clock,
  RefreshCw,
  Lock,
  Unlock,
  X,
} from 'lucide-react';
import { api, setCsrfToken } from './api';
import logoFinca from './assets/recursos/logo_finca.png';
import hojasHero from './assets/recursos/hojas_hero.png';
import ramaSidebar from './assets/recursos/rama_sidebar.png';
import ramaSuperior from './assets/recursos/rama_superior.png';
import footerIzquierda from './assets/recursos/footer_izquierda.png';
import footerDerecha from './assets/recursos/footer_derecha.png';
import iconoGranoCafe from './assets/recursos/icono_grano_cafe.png';
import iconoCarrito from './assets/recursos/icono_carrito.png';
import iconoMonedas from './assets/recursos/icono_monedas.png';
import iconoBilletera from './assets/recursos/icono_billetera.png';
import iconoEstadisticas from './assets/recursos/icono_estadisticas.png';

const TODAY = new Date().toISOString().slice(0, 10);

function formatCOP(value) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);
}

function formatKg(kg) {
  const num = Number(kg) || 0;
  const arrobas = (num / 12.5).toFixed(1);
  return `${num.toLocaleString('es-CO')} kg (${arrobas} @)`;
}

function addDaysToDate(dateStr, days) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

const TABS = [
  { id: 'resumen', label: 'Resumen', icon: LayoutDashboard },
  { id: 'trabajadores', label: 'Trabajadores', icon: Users },
  { id: 'recoleccion', label: 'Recolección', icon: ClipboardList },
  { id: 'ventas', label: 'Ventas', icon: ShoppingBag },
  { id: 'dinero', label: 'Dinero', icon: Wallet },
  { id: 'transacciones', label: 'Transacciones', icon: ArrowLeftRight },
  { id: 'abonados', label: 'Abonos', icon: Sprout },
];

const METODOS_PAGO = [
  'Efectivo',
  'Transferencia bancaria',
  'Nequi / Daviplata',
  'Consignación',
  'Cheque',
  'Otro',
];

const CATEGORIAS_INGRESO = ['Venta de café', 'Préstamo', 'Aporte propio', 'Subsidio / Apoyo', 'Otro ingreso'];
const CATEGORIAS_EGRESO = [
  'Pago a trabajadores',
  'Abonos y adelantos',
  'Compra de insumos / Abonos',
  'Herramientas / Mantenimiento',
  'Transporte / Fletes',
  'Alimentación',
  'Servicios / Otros gastos',
];

function StatusBadge({ estado, dias }) {
  if (estado === 'vencido') {
    return (
      <span className="badge badge-red">
        <AlertTriangle size={13} /> Vencido hace {Math.abs(dias)} d
      </span>
    );
  }
  if (estado === 'proximo') {
    return (
      <span className="badge badge-amber">
        <Clock size={13} /> {dias === 0 ? 'Toca hoy' : `En ${dias} días`}
      </span>
    );
  }
  return (
    <span className="badge badge-green">
      <CheckCircle2 size={13} /> Al día ({dias} d)
    </span>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState('resumen');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState({ type: '', text: '' });
  const [appInfo, setAppInfo] = useState({ version: '1.0.0', isDesktop: false });

  const [authState, setAuthState] = useState({ lockEnabled: false, authenticated: true });
  const [loginPassword, setLoginPassword] = useState('');
  const [showSecurityModal, setShowSecurityModal] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');

  const [resumen, setResumen] = useState(null);
  const [trabajadores, setTrabajadores] = useState([]);
  const [recolecciones, setRecolecciones] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [movimientos, setMovimientos] = useState([]);
  const [abonados, setAbonados] = useState([]);
  const [abonosPagos, setAbonosPagos] = useState([]);

  const [filtroTrabajador, setFiltroTrabajador] = useState('');
  const [filtroMov, setFiltroMov] = useState('todos');
  const [busquedaVenta, setBusquedaVenta] = useState('');

  // Filtros de Historial de Transacciones
  const [txTipo, setTxTipo] = useState('todos');
  const [txOrigen, setTxOrigen] = useState('todos');
  const [txBusqueda, setTxBusqueda] = useState('');
  const [txDesde, setTxDesde] = useState('');
  const [txHasta, setTxHasta] = useState('');

  const [editTrabId, setEditTrabId] = useState(null);
  const [editRecId, setEditRecId] = useState(null);
  const [editVentaId, setEditVentaId] = useState(null);
  const [editMovId, setEditMovId] = useState(null);
  const [editAbonoPagoId, setEditAbonoPagoId] = useState(null);
  const [editAbonoLoteId, setEditAbonoLoteId] = useState(null);

  const [nuevoTrabajador, setNuevoTrabajador] = useState({ nombre: '', telefono: '', tarifa_kg: 850 });
  const [nuevaRec, setNuevaRec] = useState({
    fecha: TODAY,
    trabajador_id: '',
    lote: 'Lote El Mirador',
    kilos: '',
    tarifa_kg: '',
    pagado: false,
    metodo_pago: 'Efectivo',
    notas: '',
  });
  const [nuevaVenta, setNuevaVenta] = useState({
    fecha: TODAY,
    tipo_cafe: 'Pergamino seco',
    kilos: '',
    precio_kg: '',
    modalidad: 'Cooperativa de Caficultores',
    comprador: '',
    metodo_pago: 'Efectivo',
    estado_pago: 'Pagado',
    registrar_ingreso: true,
    notas: '',
  });
  const [nuevoMov, setNuevoMov] = useState({
    fecha: TODAY,
    tipo: 'egreso',
    categoria: CATEGORIAS_EGRESO[0],
    concepto: '',
    monto: '',
    metodo: 'Efectivo',
    tercero: '',
    notas: '',
  });
  const [nuevoAbonoPago, setNuevoAbonoPago] = useState({
    fecha_abono: TODAY,
    beneficiario: '',
    concepto: '',
    monto_total: '',
    monto_abonado: '',
    proximo_abono: addDaysToDate(TODAY, 7),
    metodo_pago: 'Efectivo',
    registrar_egreso: true,
    notas: '',
  });
  const [nuevoAbono, setNuevoAbono] = useState({
    lote: 'Lote El Mirador',
    fecha_abono: TODAY,
    producto: 'NPK 17-6-18-2',
    cantidad: '',
    costo: '',
    frecuencia_dias: 90,
    proximo_abono: addDaysToDate(TODAY, 90),
    registrar_egreso: true,
    metodo_pago: 'Efectivo',
    notas: '',
  });

  function showNotice(type, text) {
    setFeedback({ type, text });
    setTimeout(() => setFeedback({ type: '', text: '' }), 4500);
  }

  async function loadAll(customDesde = desde, customHasta = hasta) {
    setLoading(true);
    try {
      const [resData, trabData, recData, venData, movData, aboData, aboPagoData] = await Promise.all([
        api.getResumen(customDesde, customHasta),
        api.getTrabajadores(),
        api.getRecolecciones(),
        api.getVentas(),
        api.getMovimientos(),
        api.getAbonados(),
        api.getAbonosPagos(),
      ]);
      setResumen(resData);
      setTrabajadores(trabData);
      setRecolecciones(recData);
      setVentas(venData);
      setMovimientos(movData);
      setAbonados(aboData);
      setAbonosPagos(aboPagoData);
      if (trabData.length && !nuevaRec.trabajador_id) {
        setNuevaRec((prev) => ({
          ...prev,
          trabajador_id: String(trabData[0].id),
          tarifa_kg: trabData[0].tarifa_kg,
        }));
      }
    } catch (err) {
      showNotice('error', err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    api.getAppInfo().then(setAppInfo).catch(() => {});
    api
      .getAuthStatus()
      .then((status) => {
        setAuthState({ lockEnabled: status.lockEnabled, authenticated: status.authenticated });
        if (status.csrfToken) setCsrfToken(status.csrfToken);
        if (status.authenticated) {
          loadAll();
        } else {
          setLoading(false);
        }
      })
      .catch(() => loadAll());
  }, []);

  async function handleLogin(e) {
    e.preventDefault();
    try {
      const res = await api.login(loginPassword);
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setAuthState((prev) => ({ ...prev, authenticated: true }));
      setLoginPassword('');
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSavePin(e) {
    e.preventDefault();
    try {
      const res = await api.setPin(newPinInput);
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setAuthState({ lockEnabled: res.lockEnabled, authenticated: true });
      setNewPinInput('');
      setShowSecurityModal(false);
      showNotice(
        'success',
        res.lockEnabled ? 'Contraseña de acceso activada.' : 'Bloqueo por contraseña desactivado.'
      );
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSubmitTrabajador(e) {
    e.preventDefault();
    try {
      if (editTrabId) {
        await api.updateTrabajador(editTrabId, nuevoTrabajador);
        setEditTrabId(null);
        showNotice('success', 'Trabajador actualizado.');
      } else {
        await api.createTrabajador(nuevoTrabajador);
        showNotice('success', 'Trabajador agregado.');
      }
      setNuevoTrabajador({ nombre: '', telefono: '', tarifa_kg: 850 });
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSubmitRecoleccion(e) {
    e.preventDefault();
    try {
      if (editRecId) {
        await api.updateRecoleccion(editRecId, nuevaRec);
        setEditRecId(null);
        showNotice('success', 'Recolección actualizada.');
      } else {
        await api.createRecoleccion(nuevaRec);
        showNotice('success', 'Recolección registrada correctamente.');
      }
      setNuevaRec((prev) => ({ ...prev, kilos: '', notas: '', pagado: false }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handlePagarRecoleccion(id) {
    try {
      await api.pagarRecoleccion(id, { metodo: 'Efectivo', registrar_egreso: true });
      showNotice('success', 'Recolección marcada como pagada y registrada en egresos.');
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSubmitVenta(e) {
    e.preventDefault();
    try {
      if (editVentaId) {
        await api.updateVenta(editVentaId, nuevaVenta);
        setEditVentaId(null);
        showNotice('success', 'Venta actualizada.');
      } else {
        await api.createVenta(nuevaVenta);
        showNotice('success', 'Venta de café registrada.');
      }
      setNuevaVenta((prev) => ({ ...prev, kilos: '', precio_kg: '', comprador: '', notas: '' }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSubmitMovimiento(e) {
    e.preventDefault();
    try {
      if (editMovId) {
        await api.updateMovimiento(editMovId, nuevoMov);
        setEditMovId(null);
        showNotice('success', 'Movimiento actualizado.');
      } else {
        await api.createMovimiento(nuevoMov);
        showNotice('success', `${nuevoMov.tipo === 'ingreso' ? 'Ingreso' : 'Egreso'} registrado.`);
      }
      setNuevoMov((prev) => ({ ...prev, concepto: '', monto: '', tercero: '', notas: '' }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSubmitAbonoPago(e) {
    e.preventDefault();
    try {
      if (editAbonoPagoId) {
        await api.updateAbonoPago(editAbonoPagoId, nuevoAbonoPago);
        setEditAbonoPagoId(null);
        showNotice('success', 'Abono de pago actualizado.');
      } else {
        await api.createAbonoPago(nuevoAbonoPago);
        showNotice('success', 'Abono y fecha de próximo pago registrados.');
      }
      setNuevoAbonoPago((prev) => ({
        ...prev,
        beneficiario: '',
        concepto: '',
        monto_total: '',
        monto_abonado: '',
        notas: '',
      }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSubmitAbono(e) {
    e.preventDefault();
    try {
      if (editAbonoLoteId) {
        await api.updateAbonado(editAbonoLoteId, nuevoAbono);
        setEditAbonoLoteId(null);
        showNotice('success', 'Fertilización actualizada.');
      } else {
        await api.createAbonado(nuevoAbono);
        showNotice('success', 'Fertilización de lote registrada.');
      }
      setNuevoAbono((prev) => ({ ...prev, cantidad: '', costo: '', notas: '' }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleDelete(fn, label) {
    try {
      await fn();
      showNotice('success', `${label} eliminado.`);
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  if (!authState.lockEnabled) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="brand" style={{ marginBottom: 16 }}>
            <img src={logoFinca} alt="Finca Cafetera" className="brand-logo-img" />
            <div>
              <h1 style={{ color: 'var(--text)' }}>Finca Cafetera</h1>
              <p style={{ color: 'var(--text-muted)' }}>Configura tu contraseña de acceso</p>
            </div>
          </div>
          {feedback.text && (
            <div className="alert-banner alert-error">{feedback.text}</div>
          )}
          <form onSubmit={handleSavePin}>
            <div className="field">
              <label>Crea una contraseña (mínimo 4 caracteres)</label>
              <input
                type="password"
                required
                minLength={4}
                autoFocus
                value={newPinInput}
                onChange={(e) => setNewPinInput(e.target.value)}
                placeholder="Ej. 1234 o tu clave personal"
              />
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                <Lock size={16} /> Guardar contraseña y entrar
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  if (authState.lockEnabled && !authState.authenticated) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="brand" style={{ marginBottom: 16 }}>
            <img src={logoFinca} alt="Finca Cafetera" className="brand-logo-img" />
            <div>
              <h1 style={{ color: 'var(--text)' }}>Finca Cafetera</h1>
              <p style={{ color: 'var(--text-muted)' }}>Acceso protegido</p>
            </div>
          </div>
          {feedback.text && (
            <div className="alert-banner alert-error">{feedback.text}</div>
          )}
          <form onSubmit={handleLogin}>
            <div className="field">
              <label>Contraseña de acceso</label>
              <input
                type="password"
                required
                autoFocus
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Ingresa tu contraseña"
              />
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                <Lock size={16} /> Desbloquear sistema
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const maxTrabKilos = Math.max(
    1,
    ...(resumen?.cafe_por_trabajador || []).map((t) => Number(t.total_kilos) || 0)
  );
  const maxVentaModalidad = Math.max(
    1,
    ...(resumen?.ventas_por_modalidad || []).map((v) => Number(v.total) || 0)
  );

  const recFiltradas = recolecciones.filter((r) =>
    filtroTrabajador ? String(r.trabajador_id) === filtroTrabajador : true
  );
  const ventasFiltradas = ventas.filter((v) =>
    busquedaVenta
      ? `${v.tipo_cafe} ${v.modalidad} ${v.comprador}`
          .toLowerCase()
          .includes(busquedaVenta.toLowerCase())
      : true
  );
  const movFiltrados = movimientos.filter((m) =>
    filtroMov === 'todos' ? true : m.tipo === filtroMov
  );

  const txFiltradas = movimientos.filter((m) => {
    if (txTipo !== 'todos' && m.tipo !== txTipo) return false;
    if (txOrigen !== 'todos' && (m.referencia_tipo || 'manual') !== txOrigen) return false;
    if (txDesde && m.fecha < txDesde) return false;
    if (txHasta && m.fecha > txHasta) return false;
    if (txBusqueda) {
      const q = txBusqueda.toLowerCase();
      const text = `${m.categoria} ${m.concepto} ${m.tercero} ${m.metodo}`.toLowerCase();
      if (!text.includes(q)) return false;
    }
    return true;
  });
  const txEntradas = txFiltradas
    .filter((m) => m.tipo === 'ingreso')
    .reduce((acc, m) => acc + (Number(m.monto) || 0), 0);
  const txSalidas = txFiltradas
    .filter((m) => m.tipo === 'egreso')
    .reduce((acc, m) => acc + (Number(m.monto) || 0), 0);

  const saldoPreviewAbono = Math.max(
    0,
    (Number(nuevoAbonoPago.monto_total) || 0) - (Number(nuevoAbonoPago.monto_abonado) || 0)
  );

  const ultimosPorLote = Object.values(
    abonados.reduce((acc, item) => {
      if (!acc[item.lote] || item.fecha_abono > acc[item.lote].fecha_abono) {
        acc[item.lote] = item;
      }
      return acc;
    }, {})
  );
  const recordatoriosAbono = ultimosPorLote
    .filter((a) => Number(a.dias_restantes) <= 7)
    .sort((a, b) => a.dias_restantes - b.dias_restantes);
  const tieneUrgente = recordatoriosAbono.some((a) => Number(a.dias_restantes) <= 0);

  return (
    <div className={`app-shell ${appInfo.isDesktop ? 'is-desktop' : ''}`}>
      {appInfo.isDesktop && (
        <header className="desktop-titlebar">
          <div className="titlebar-brand">
            <Sprout size={15} color="#4ade80" />
            <span>Finca Cafetera — Gestión Agrícola</span>
          </div>
        </header>
      )}

      <aside className="sidebar">
        <img src={ramaSidebar} alt="" className="sidebar-decor-branch" aria-hidden="true" />
        <div className="brand" style={{ position: 'relative', zIndex: 2 }}>
          <img src={logoFinca} alt="Finca Cafetera" className="brand-logo-img" />
          <div>
            <h1>Finca Cafetera</h1>
            <p>Gestión Agrícola</p>
          </div>
        </div>

        <nav className="nav-list" style={{ position: 'relative', zIndex: 2 }}>
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                className={`nav-btn ${activeTab === t.id ? 'active' : ''}`}
                onClick={() => setActiveTab(t.id)}
              >
                <Icon size={18} />
                {t.label}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <strong>Datos cifrados en este PC</strong>
          <br />
          Versión {appInfo.version}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
            <button
              className="btn btn-secondary btn-sm"
              style={{ width: '100%' }}
              onClick={() => setShowSecurityModal(true)}
            >
              {authState.lockEnabled ? <Lock size={13} /> : <Unlock size={13} />}
              {authState.lockEnabled ? 'Contraseña activa' : 'Proteger con clave'}
            </button>
            {appInfo.isDesktop && (
              <button
                className="btn btn-secondary btn-sm"
                style={{ width: '100%' }}
                onClick={async () => {
                  try {
                    const res = await api.checkUpdates();
                    if (res?.message) showNotice('success', res.message);
                  } catch (err) {
                    showNotice('error', err.message);
                  }
                }}
              >
                <RefreshCw size={13} /> Buscar actualizaciones
              </button>
            )}
          </div>
        </div>
      </aside>

      <main className="main-content">
        <img src={ramaSuperior} alt="" className="hero-top-branch" aria-hidden="true" />
        <img src={footerIzquierda} alt="" className="footer-decor-left" aria-hidden="true" />
        <img src={footerDerecha} alt="" className="footer-decor-right" aria-hidden="true" />

        <div className="topbar" style={{ position: 'relative', zIndex: 2 }}>
          <div className="topbar-title-wrap">
            <img src={hojasHero} alt="" className="topbar-leaves-img" />
            <div>
              <h2>{TABS.find((t) => t.id === activeTab)?.label}</h2>
              <p>Control de cosecha, ventas, caja, abonos y fertilización</p>
              <div className="topbar-underline" />
            </div>
          </div>

          <div className="filter-pills">
            {activeTab === 'resumen' && (
              <>
                <div className="filter-pill">
                  <label>Desde</label>
                  <input
                    type="date"
                    value={desde}
                    onChange={(e) => {
                      setDesde(e.target.value);
                      loadAll(e.target.value, hasta);
                    }}
                  />
                </div>
                <div className="filter-pill">
                  <label>Hasta</label>
                  <input
                    type="date"
                    value={hasta}
                    onChange={(e) => {
                      setHasta(e.target.value);
                      loadAll(desde, e.target.value);
                    }}
                  />
                </div>
                {(desde || hasta) && (
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setDesde('');
                      setHasta('');
                      loadAll('', '');
                    }}
                  >
                    Limpiar
                  </button>
                )}
              </>
            )}
            <button
              className="avatar-btn"
              title="Seguridad de acceso"
              onClick={() => setShowSecurityModal(true)}
            >
              {authState.lockEnabled ? <Lock size={17} color="#15803d" /> : <User size={18} />}
            </button>
          </div>
        </div>

        {feedback.text && (
          <div className={`alert-banner ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}>
            <span>{feedback.text}</span>
          </div>
        )}

        {recordatoriosAbono.length > 0 && (
          <div className={`reminder-banner ${tieneUrgente ? 'urgent' : ''}`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <AlertTriangle size={20} />
              <div>
                <strong>
                  {tieneUrgente
                    ? 'Recordatorio: ¡Hoy toca abonar las matas (o hay lotes vencidos)!'
                    : 'Recordatorio: Faltan 7 días o menos para abonar'}
                </strong>
                <div style={{ fontSize: 13, marginTop: 2 }}>
                  {recordatoriosAbono
                    .map((a) =>
                      a.dias_restantes < 0
                        ? `${a.lote} (vencido hace ${Math.abs(a.dias_restantes)} d)`
                        : a.dias_restantes === 0
                        ? `${a.lote} (TOCA HOY)`
                        : `${a.lote} (en ${a.dias_restantes} días — ${a.proximo_abono})`
                    )
                    .join(' · ')}
                </div>
              </div>
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => setActiveTab('abonados')}>
              Ir a Abonos
            </button>
          </div>
        )}

        {showSecurityModal && (
          <div className="panel" style={{ borderColor: 'var(--green-700)' }}>
            <div className="panel-header">
              <h3 className="panel-title">
                <Lock size={17} /> Seguridad de acceso
              </h3>
              <button className="btn btn-secondary btn-sm" onClick={() => setShowSecurityModal(false)}>
                <X size={14} /> Cerrar
              </button>
            </div>
            <form onSubmit={handleSavePin} className="form-grid" style={{ alignItems: 'end' }}>
              <div className="field">
                <label>Nueva contraseña (dejar vacía para quitar bloqueo)</label>
                <input
                  type="password"
                  value={newPinInput}
                  onChange={(e) => setNewPinInput(e.target.value)}
                  placeholder="Mínimo 4 caracteres"
                />
              </div>
              <div>
                <button type="submit" className="btn btn-primary">
                  Guardar clave
                </button>
              </div>
            </form>
          </div>
        )}

        {loading && !resumen ? (
          <div className="panel empty-state">Cargando datos de la finca...</div>
        ) : (
          <>
            {activeTab === 'resumen' && resumen && (
              <>
                <div className="kpi-grid">
                  <div className="kpi-card kpi-mint">
                    <div className="kpi-header">
                      <img src={iconoGranoCafe} alt="" className="kpi-asset-icon" />
                      <span>Café recogido</span>
                    </div>
                    <div className="kpi-value">{formatKg(resumen.kpis.cafe_recogido_kg)}</div>
                    <div className="kpi-sub">
                      ↑ Por pagar a recolectores: {formatCOP(resumen.kpis.nomina_pendiente)}
                    </div>
                  </div>

                  <div className="kpi-card kpi-sky">
                    <div className="kpi-header">
                      <img src={iconoCarrito} alt="" className="kpi-asset-icon" />
                      <span>Café vendido</span>
                    </div>
                    <div className="kpi-value">{formatKg(resumen.kpis.cafe_vendido_kg)}</div>
                    <div className="kpi-sub">Facturado: {formatCOP(resumen.kpis.ventas_total)}</div>
                  </div>

                  <div className="kpi-card kpi-emerald">
                    <div className="kpi-header">
                      <img src={iconoMonedas} alt="" className="kpi-asset-icon" />
                      <span>Dinero ingresado</span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--green-700)' }}>
                      {formatCOP(resumen.kpis.total_ingresos)}
                    </div>
                    <div className="kpi-sub">Entradas totales registradas</div>
                  </div>

                  <div className="kpi-card kpi-rose">
                    <div className="kpi-header">
                      <img src={iconoBilletera} alt="" className="kpi-asset-icon" />
                      <span>Dinero salido</span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--red-700)' }}>
                      {formatCOP(resumen.kpis.total_egresos)}
                    </div>
                    <div className="kpi-sub">
                      Saldo en abonos: {formatCOP(resumen.kpis.saldo_abonos_pendiente)}
                    </div>
                  </div>

                  <div className="kpi-card kpi-hero">
                    <div className="kpi-header">
                      <img src={iconoEstadisticas} alt="" className="kpi-asset-icon" />
                      <span>Saldo neto en caja</span>
                    </div>
                    <div className="kpi-value">{formatCOP(resumen.kpis.saldo_neto)}</div>
                    <div className="kpi-sub">↑ Ingresos menos salidas</div>
                  </div>
                </div>

                <div className="two-col">
                  <div className="panel">
                    <div className="panel-header">
                      <h3 className="panel-title">
                        <Calendar size={17} /> Próximos abonos y fechas de pago
                      </h3>
                      <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('abonados')}>
                        Ver todos →
                      </button>
                    </div>
                    {resumen.abonos_pagos_proximos.length === 0 ? (
                      <div className="empty-state">
                        <div className="empty-icon"><Calendar size={20} /></div>
                        <div>No hay abonos o saldos pendientes registrados.</div>
                        <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('abonados')}>
                          <Plus size={14} /> Registrar abono
                        </button>
                      </div>
                    ) : (
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>A quién / Cuenta</th>
                              <th className="num">Saldo</th>
                              <th>Próximo</th>
                              <th>Estado</th>
                            </tr>
                          </thead>
                          <tbody>
                            {resumen.abonos_pagos_proximos.map((a) => (
                              <tr key={a.id}>
                                <td>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                                    <span
                                      style={{
                                        width: 28,
                                        height: 28,
                                        borderRadius: '999px',
                                        background: '#dcfce7',
                                        color: '#15803d',
                                        display: 'grid',
                                        placeItems: 'center',
                                        flexShrink: 0,
                                      }}
                                    >
                                      <User size={14} />
                                    </span>
                                    <div>
                                      <strong>{a.beneficiario}</strong>
                                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                        {a.concepto}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="num"><strong>{formatCOP(a.saldo_pendiente)}</strong></td>
                                <td>{a.proximo_abono}</td>
                                <td><StatusBadge estado={a.estado} dias={a.dias_restantes} /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="panel">
                    <div className="panel-header">
                      <h3 className="panel-title">
                        <Sprout size={17} /> Fertilización de lotes
                      </h3>
                      <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('abonados')}>
                        Ir a Abonos →
                      </button>
                    </div>
                    {resumen.alertas_abonado.length === 0 ? (
                      <div className="empty-state">
                        <div className="empty-icon"><Sprout size={20} /></div>
                        <div>No hay fertilizaciones de lotes registradas aún.</div>
                        <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('abonados')}>
                          <Plus size={14} /> Registrar fertilización
                        </button>
                      </div>
                    ) : (
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Lote</th>
                              <th>Última</th>
                              <th>Próxima</th>
                              <th>Estado</th>
                            </tr>
                          </thead>
                          <tbody>
                            {resumen.alertas_abonado.map((a) => (
                              <tr key={a.id}>
                                <td><strong>{a.lote}</strong></td>
                                <td>{a.fecha_abono}</td>
                                <td><strong>{a.proximo_abono}</strong></td>
                                <td><StatusBadge estado={a.estado} dias={a.dias_restantes} /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>

                <div className="two-col">
                  <div className="panel">
                    <div className="panel-header">
                      <h3 className="panel-title">
                        <BarChart3 size={17} /> Café cogido por trabajador
                      </h3>
                    </div>
                    {resumen.cafe_por_trabajador.length === 0 ? (
                      <div className="empty-state">
                        <div className="empty-icon"><Users size={20} /></div>
                        <div>Sin recolecciones registradas en este rango.</div>
                        <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('recoleccion')}>
                          <Plus size={14} /> Registrar recolección
                        </button>
                      </div>
                    ) : (
                      resumen.cafe_por_trabajador.map((t) => (
                        <div className="bar-row" key={t.id}>
                          <div className="bar-meta">
                            <span><strong>{t.nombre}</strong></span>
                            <span>
                              {formatKg(t.total_kilos)} · {formatCOP(t.total_ganado)}
                            </span>
                          </div>
                          <div className="bar-track">
                            <div
                              className="bar-fill"
                              style={{
                                width: `${Math.min(100, (t.total_kilos / maxTrabKilos) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="panel">
                    <div className="panel-header">
                      <h3 className="panel-title">
                        <ShoppingCart size={17} /> Cómo se vendió el café
                      </h3>
                    </div>
                    {resumen.ventas_por_modalidad.length === 0 ? (
                      <div className="empty-state">
                        <div className="empty-icon"><ShoppingCart size={20} /></div>
                        <div>Sin ventas registradas en este rango.</div>
                        <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('ventas')}>
                          <Plus size={14} /> Registrar venta
                        </button>
                      </div>
                    ) : (
                      resumen.ventas_por_modalidad.map((v) => (
                        <div className="bar-row" key={v.modalidad}>
                          <div className="bar-meta">
                            <span><strong>{v.modalidad}</strong> ({v.kilos} kg)</span>
                            <span>{formatCOP(v.total)}</span>
                          </div>
                          <div className="bar-track">
                            <div
                              className="bar-fill coffee"
                              style={{
                                width: `${Math.min(100, (v.total / maxVentaModalidad) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </>
            )}

            {activeTab === 'trabajadores' && (
              <>
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      {editTrabId ? <Pencil size={17} /> : <Plus size={18} />}
                      {editTrabId ? 'Editar trabajador' : 'Registrar nuevo trabajador'}
                    </h3>
                    {editTrabId && (
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setEditTrabId(null);
                          setNuevoTrabajador({ nombre: '', telefono: '', tarifa_kg: 850 });
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                  <form onSubmit={handleSubmitTrabajador}>
                    <div className="form-grid">
                      <div className="field">
                        <label>Nombre completo</label>
                        <input
                          type="text"
                          required
                          value={nuevoTrabajador.nombre}
                          onChange={(e) =>
                            setNuevoTrabajador({ ...nuevoTrabajador, nombre: e.target.value })
                          }
                          placeholder="Ej. Luis Alberto Gómez"
                        />
                      </div>
                      <div className="field">
                        <label>Teléfono / Celular</label>
                        <input
                          type="text"
                          value={nuevoTrabajador.telefono}
                          onChange={(e) =>
                            setNuevoTrabajador({ ...nuevoTrabajador, telefono: e.target.value })
                          }
                          placeholder="Ej. 312 456 7890"
                        />
                      </div>
                      <div className="field">
                        <label>Tarifa base por kilo ($)</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={nuevoTrabajador.tarifa_kg}
                          onChange={(e) =>
                            setNuevoTrabajador({ ...nuevoTrabajador, tarifa_kg: e.target.value })
                          }
                        />
                      </div>
                    </div>
                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary">
                        {editTrabId ? 'Actualizar trabajador' : 'Guardar trabajador'}
                      </button>
                    </div>
                  </form>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      <Users size={18} /> Equipo de trabajadores ({trabajadores.length})
                    </h3>
                  </div>
                  {trabajadores.length === 0 ? (
                    <div className="empty-state">No hay trabajadores activos registrados.</div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Trabajador</th>
                            <th>Teléfono</th>
                            <th className="num">Tarifa/kg</th>
                            <th className="num">Café cogido</th>
                            <th className="num">Total ganado</th>
                            <th className="num">Pendiente por pagar</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {trabajadores.map((t) => (
                            <tr key={t.id}>
                              <td><strong>{t.nombre}</strong></td>
                              <td>{t.telefono || '—'}</td>
                              <td className="num">{formatCOP(t.tarifa_kg)}</td>
                              <td className="num">{formatKg(t.total_kilos)}</td>
                              <td className="num">{formatCOP(t.total_ganado)}</td>
                              <td className="num">
                                <span className={`badge ${t.saldo_pendiente > 0 ? 'badge-amber' : 'badge-green'}`}>
                                  {formatCOP(t.saldo_pendiente)}
                                </span>
                              </td>
                              <td className="num">
                                <button
                                  className="btn btn-secondary btn-sm"
                                  style={{ marginRight: 4 }}
                                  onClick={() => {
                                    setFiltroTrabajador(String(t.id));
                                    setActiveTab('recoleccion');
                                  }}
                                >
                                  Ver recolecciones
                                </button>
                                <button
                                  className="btn btn-secondary btn-sm"
                                  style={{ marginRight: 4 }}
                                  onClick={() => {
                                    setEditTrabId(t.id);
                                    setNuevoTrabajador({
                                      nombre: t.nombre,
                                      telefono: t.telefono || '',
                                      tarifa_kg: t.tarifa_kg,
                                    });
                                  }}
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  className="btn btn-danger-ghost"
                                  onClick={() => handleDelete(() => api.deleteTrabajador(t.id), 'Trabajador')}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === 'recoleccion' && (
              <>
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      {editRecId ? <Pencil size={17} /> : <Plus size={18} />}
                      {editRecId ? 'Editar recolección' : 'Registrar café cogido'}
                    </h3>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => setActiveTab('trabajadores')}
                      >
                        <Users size={14} /> Gestionar trabajadores
                      </button>
                      {editRecId && (
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setEditRecId(null);
                            setNuevaRec((prev) => ({ ...prev, kilos: '', notas: '', pagado: false }));
                          }}
                        >
                          Cancelar
                        </button>
                      )}
                    </div>
                  </div>
                  <form onSubmit={handleSubmitRecoleccion}>
                    <div className="form-grid">
                      <div className="field">
                        <label>Fecha</label>
                        <input
                          type="date"
                          required
                          value={nuevaRec.fecha}
                          onChange={(e) => setNuevaRec({ ...nuevaRec, fecha: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Trabajador</label>
                        <select
                          required
                          value={nuevaRec.trabajador_id}
                          onChange={(e) => {
                            const t = trabajadores.find((x) => String(x.id) === e.target.value);
                            setNuevaRec({
                              ...nuevaRec,
                              trabajador_id: e.target.value,
                              tarifa_kg: t ? t.tarifa_kg : nuevaRec.tarifa_kg,
                            });
                          }}
                        >
                          <option value="">Seleccionar...</option>
                          {trabajadores.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.nombre}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Lote / Sector</label>
                        <input
                          type="text"
                          value={nuevaRec.lote}
                          onChange={(e) => setNuevaRec({ ...nuevaRec, lote: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Kilos recogidos</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0.1"
                          required
                          value={nuevaRec.kilos}
                          onChange={(e) => setNuevaRec({ ...nuevaRec, kilos: e.target.value })}
                          placeholder="Ej. 65"
                        />
                      </div>
                      <div className="field">
                        <label>Tarifa por kilo ($)</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={nuevaRec.tarifa_kg}
                          onChange={(e) => setNuevaRec({ ...nuevaRec, tarifa_kg: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Devengado estimado</label>
                        <input
                          type="text"
                          disabled
                          value={formatCOP((Number(nuevaRec.kilos) || 0) * (Number(nuevaRec.tarifa_kg) || 0))}
                        />
                      </div>
                    </div>

                    {!editRecId && (
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={nuevaRec.pagado}
                          onChange={(e) => setNuevaRec({ ...nuevaRec, pagado: e.target.checked })}
                        />
                        Ya se pagó al trabajador (registrar salida en Caja automáticamente)
                      </label>
                    )}

                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary">
                        {editRecId ? 'Actualizar registro' : 'Guardar recolección'}
                      </button>
                    </div>
                  </form>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">Historial de recolecciones</h3>
                    <select
                      value={filtroTrabajador}
                      onChange={(e) => setFiltroTrabajador(e.target.value)}
                      style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)' }}
                    >
                      <option value="">Todos los trabajadores</option>
                      {trabajadores.map((t) => (
                        <option key={t.id} value={t.id}>{t.nombre}</option>
                      ))}
                    </select>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Fecha</th>
                          <th>Trabajador</th>
                          <th>Lote</th>
                          <th className="num">Kilos</th>
                          <th className="num">Devengado</th>
                          <th>Estado</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {recFiltradas.map((r) => (
                          <tr key={r.id}>
                            <td>{r.fecha}</td>
                            <td><strong>{r.trabajador_nombre}</strong></td>
                            <td>{r.lote}</td>
                            <td className="num">{formatKg(r.kilos)}</td>
                            <td className="num"><strong>{formatCOP(r.total_pagar)}</strong></td>
                            <td>
                              {r.pagado ? (
                                <span className="badge badge-green">Pagado</span>
                              ) : (
                                <button
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => handlePagarRecoleccion(r.id)}
                                >
                                  Marcar pagado
                                </button>
                              )}
                            </td>
                            <td className="num">
                              <button
                                className="btn btn-secondary btn-sm"
                                style={{ marginRight: 4 }}
                                onClick={() => {
                                  setEditRecId(r.id);
                                  setNuevaRec({
                                    fecha: r.fecha,
                                    trabajador_id: String(r.trabajador_id),
                                    lote: r.lote,
                                    kilos: r.kilos,
                                    tarifa_kg: r.tarifa_kg,
                                    pagado: Boolean(r.pagado),
                                    metodo_pago: 'Efectivo',
                                    notas: r.notas || '',
                                  });
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                className="btn btn-danger-ghost"
                                onClick={() => handleDelete(() => api.deleteRecoleccion(r.id), 'Registro')}
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'ventas' && (
              <>
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      {editVentaId ? <Pencil size={17} /> : <Plus size={18} />}
                      {editVentaId ? 'Editar venta de café' : 'Registrar venta de café'}
                    </h3>
                    {editVentaId && (
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setEditVentaId(null);
                          setNuevaVenta((prev) => ({ ...prev, kilos: '', precio_kg: '', comprador: '' }));
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                  <form onSubmit={handleSubmitVenta}>
                    <div className="form-grid">
                      <div className="field">
                        <label>Fecha</label>
                        <input
                          type="date"
                          required
                          value={nuevaVenta.fecha}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, fecha: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Tipo / Calidad</label>
                        <select
                          value={nuevaVenta.tipo_cafe}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, tipo_cafe: e.target.value })}
                        >
                          <option>Pergamino seco</option>
                          <option>Pasilla</option>
                          <option>Café cereza</option>
                          <option>Café verde / Excelso</option>
                          <option>Otro</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>Kilos vendidos</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0.1"
                          required
                          value={nuevaVenta.kilos}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, kilos: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Precio por kilo ($)</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={nuevaVenta.precio_kg}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, precio_kg: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>¿Cómo se vendió?</label>
                        <select
                          value={nuevaVenta.modalidad}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, modalidad: e.target.value })}
                        >
                          <option>Cooperativa de Caficultores</option>
                          <option>Compra local / Intermediario</option>
                          <option>Venta directa</option>
                          <option>Tostadora / Café especial</option>
                          <option>Exportación</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>Comprador</label>
                        <input
                          type="text"
                          value={nuevaVenta.comprador}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, comprador: e.target.value })}
                          placeholder="Ej. Compra Don Pedro"
                        />
                      </div>
                      <div className="field">
                        <label>Forma de pago</label>
                        <select
                          value={nuevaVenta.metodo_pago}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, metodo_pago: e.target.value })}
                        >
                          {METODOS_PAGO.map((m) => <option key={m}>{m}</option>)}
                        </select>
                      </div>
                      <div className="field">
                        <label>Total calculado</label>
                        <input
                          type="text"
                          disabled
                          value={formatCOP((Number(nuevaVenta.kilos) || 0) * (Number(nuevaVenta.precio_kg) || 0))}
                        />
                      </div>
                    </div>

                    {!editVentaId && (
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={nuevaVenta.registrar_ingreso}
                          onChange={(e) =>
                            setNuevaVenta({ ...nuevaVenta, registrar_ingreso: e.target.checked })
                          }
                        />
                        Registrar automáticamente el dinero ingresado en Caja
                      </label>
                    )}

                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary">
                        {editVentaId ? 'Actualizar venta' : 'Guardar venta'}
                      </button>
                    </div>
                  </form>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">Historial de ventas</h3>
                    <input
                      type="text"
                      value={busquedaVenta}
                      onChange={(e) => setBusquedaVenta(e.target.value)}
                      placeholder="Buscar por tipo, comprador..."
                      style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)' }}
                    />
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Fecha</th>
                          <th>Tipo</th>
                          <th className="num">Kilos</th>
                          <th className="num">Total</th>
                          <th>Cómo se vendió</th>
                          <th>Pago</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {ventasFiltradas.map((v) => (
                          <tr key={v.id}>
                            <td>{v.fecha}</td>
                            <td><strong>{v.tipo_cafe}</strong></td>
                            <td className="num">{formatKg(v.kilos)}</td>
                            <td className="num"><strong>{formatCOP(v.total)}</strong></td>
                            <td>
                              <span className="badge badge-coffee">{v.modalidad}</span>
                              {v.comprador && (
                                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                  {v.comprador}
                                </div>
                              )}
                            </td>
                            <td>{v.metodo_pago}</td>
                            <td className="num">
                              <button
                                className="btn btn-secondary btn-sm"
                                style={{ marginRight: 4 }}
                                onClick={() => {
                                  setEditVentaId(v.id);
                                  setNuevaVenta({
                                    fecha: v.fecha,
                                    tipo_cafe: v.tipo_cafe,
                                    kilos: v.kilos,
                                    precio_kg: v.precio_kg,
                                    modalidad: v.modalidad,
                                    comprador: v.comprador || '',
                                    metodo_pago: v.metodo_pago,
                                    estado_pago: v.estado_pago,
                                    registrar_ingreso: false,
                                    notas: v.notas || '',
                                  });
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                className="btn btn-danger-ghost"
                                onClick={() => handleDelete(() => api.deleteVenta(v.id), 'Venta')}
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'dinero' && (
              <>
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      {editMovId ? <Pencil size={17} /> : <Plus size={18} />}
                      {editMovId ? 'Editar movimiento' : 'Registrar ingreso o egreso'}
                    </h3>
                    {editMovId && (
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setEditMovId(null);
                          setNuevoMov((prev) => ({ ...prev, concepto: '', monto: '' }));
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                  <form onSubmit={handleSubmitMovimiento}>
                    <div className="form-grid">
                      <div className="field">
                        <label>Tipo</label>
                        <select
                          value={nuevoMov.tipo}
                          onChange={(e) => {
                            const tipo = e.target.value;
                            setNuevoMov({
                              ...nuevoMov,
                              tipo,
                              categoria: tipo === 'ingreso' ? CATEGORIAS_INGRESO[0] : CATEGORIAS_EGRESO[0],
                            });
                          }}
                        >
                          <option value="ingreso">Ingreso (Dinero que entra)</option>
                          <option value="egreso">Egreso (Pago / Compra / Salida)</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>Fecha</label>
                        <input
                          type="date"
                          required
                          value={nuevoMov.fecha}
                          onChange={(e) => setNuevoMov({ ...nuevoMov, fecha: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Categoría</label>
                        <select
                          value={nuevoMov.categoria}
                          onChange={(e) => setNuevoMov({ ...nuevoMov, categoria: e.target.value })}
                        >
                          {(nuevoMov.tipo === 'ingreso' ? CATEGORIAS_INGRESO : CATEGORIAS_EGRESO).map((cat) => (
                            <option key={cat}>{cat}</option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Concepto</label>
                        <input
                          type="text"
                          required
                          value={nuevoMov.concepto}
                          onChange={(e) => setNuevoMov({ ...nuevoMov, concepto: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Monto ($)</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={nuevoMov.monto}
                          onChange={(e) => setNuevoMov({ ...nuevoMov, monto: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>¿Cómo ingresó / salió?</label>
                        <select
                          value={nuevoMov.metodo}
                          onChange={(e) => setNuevoMov({ ...nuevoMov, metodo: e.target.value })}
                        >
                          {METODOS_PAGO.map((m) => <option key={m}>{m}</option>)}
                        </select>
                      </div>
                    </div>

                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary">
                        {editMovId ? 'Actualizar movimiento' : 'Guardar movimiento'}
                      </button>
                    </div>
                  </form>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">Movimientos de caja</h3>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {['todos', 'ingreso', 'egreso'].map((f) => (
                        <button
                          key={f}
                          className={`btn btn-sm ${filtroMov === f ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => setFiltroMov(f)}
                        >
                          {f === 'todos' ? 'Todos' : f === 'ingreso' ? 'Ingresos' : 'Egresos'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Fecha</th>
                          <th>Tipo</th>
                          <th>Categoría</th>
                          <th>Concepto</th>
                          <th>Método</th>
                          <th className="num">Monto</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {movFiltrados.map((m) => (
                          <tr key={m.id}>
                            <td>{m.fecha}</td>
                            <td>
                              <span className={`badge ${m.tipo === 'ingreso' ? 'badge-green' : 'badge-red'}`}>
                                {m.tipo === 'ingreso' ? 'Ingreso' : 'Egreso'}
                              </span>
                            </td>
                            <td>{m.categoria}</td>
                            <td className="wrap"><strong>{m.concepto}</strong></td>
                            <td>{m.metodo}</td>
                            <td
                              className="num"
                              style={{
                                color: m.tipo === 'ingreso' ? 'var(--green-700)' : 'var(--red-700)',
                                fontWeight: 700,
                              }}
                            >
                              {m.tipo === 'ingreso' ? '+' : '-'}{formatCOP(m.monto)}
                            </td>
                            <td className="num">
                              <button
                                className="btn btn-secondary btn-sm"
                                style={{ marginRight: 4 }}
                                onClick={() => {
                                  setEditMovId(m.id);
                                  setNuevoMov({
                                    fecha: m.fecha,
                                    tipo: m.tipo,
                                    categoria: m.categoria,
                                    concepto: m.concepto,
                                    monto: m.monto,
                                    metodo: m.metodo,
                                    tercero: m.tercero || '',
                                    notas: m.notas || '',
                                  });
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                className="btn btn-danger-ghost"
                                onClick={() => handleDelete(() => api.deleteMovimiento(m.id), 'Movimiento')}
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'transacciones' && (
              <>
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-header">
                      <span>Transacciones encontradas</span>
                      <span className="kpi-icon-pill coffee"><ArrowLeftRight size={16} /></span>
                    </div>
                    <div className="kpi-value">{txFiltradas.length}</div>
                    <div className="kpi-sub">Registros según filtros aplicados</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-header">
                      <span>Total entradas</span>
                      <span className="kpi-icon-pill green"><Wallet size={16} /></span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--green-700)' }}>
                      +{formatCOP(txEntradas)}
                    </div>
                    <div className="kpi-sub">Ingresos del listado</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-header">
                      <span>Total salidas</span>
                      <span className="kpi-icon-pill red"><Wallet size={16} /></span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--red-700)' }}>
                      -{formatCOP(txSalidas)}
                    </div>
                    <div className="kpi-sub">Egresos del listado</div>
                  </div>
                  <div className="kpi-card kpi-hero">
                    <div className="kpi-header">
                      <span>Balance neto</span>
                      <span className="kpi-icon-pill hero"><ArrowLeftRight size={16} /></span>
                    </div>
                    <div className="kpi-value">{formatCOP(txEntradas - txSalidas)}</div>
                    <div className="kpi-sub">Entradas menos salidas</div>
                  </div>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      <ArrowLeftRight size={18} /> Historial completo de transacciones
                    </h3>
                  </div>

                  <div className="form-grid" style={{ marginBottom: 16 }}>
                    <div className="field">
                      <label>Buscar (concepto, persona, método)</label>
                      <input
                        type="text"
                        value={txBusqueda}
                        onChange={(e) => setTxBusqueda(e.target.value)}
                        placeholder="Ej. Cooperativa, abono, Carlos..."
                      />
                    </div>
                    <div className="field">
                      <label>Tipo</label>
                      <select value={txTipo} onChange={(e) => setTxTipo(e.target.value)}>
                        <option value="todos">Todas</option>
                        <option value="ingreso">Solo ingresos</option>
                        <option value="egreso">Solo egresos</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Origen</label>
                      <select value={txOrigen} onChange={(e) => setTxOrigen(e.target.value)}>
                        <option value="todos">Todos los orígenes</option>
                        <option value="venta">Ventas de café</option>
                        <option value="recoleccion">Pagos a trabajadores</option>
                        <option value="abono_pago">Abonos y adelantos</option>
                        <option value="abonado">Fertilización / Insumos</option>
                        <option value="manual">Registros manuales</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Desde</label>
                      <input
                        type="date"
                        value={txDesde}
                        onChange={(e) => setTxDesde(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>Hasta</label>
                      <input
                        type="date"
                        value={txHasta}
                        onChange={(e) => setTxHasta(e.target.value)}
                      />
                    </div>
                  </div>

                  {txFiltradas.length === 0 ? (
                    <div className="empty-state">No hay transacciones que coincidan con los filtros.</div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>Tipo</th>
                            <th>Origen / Categoría</th>
                            <th>Concepto</th>
                            <th>Tercero</th>
                            <th>Método</th>
                            <th className="num">Monto</th>
                          </tr>
                        </thead>
                        <tbody>
                          {txFiltradas.map((m) => (
                            <tr key={m.id}>
                              <td>{m.fecha}</td>
                              <td>
                                <span className={`badge ${m.tipo === 'ingreso' ? 'badge-green' : 'badge-red'}`}>
                                  {m.tipo === 'ingreso' ? 'Ingreso' : 'Egreso'}
                                </span>
                              </td>
                              <td>
                                <strong>{m.categoria}</strong>
                              </td>
                              <td className="wrap">{m.concepto}</td>
                              <td>{m.tercero || '—'}</td>
                              <td>{m.metodo}</td>
                              <td
                                className="num"
                                style={{
                                  color: m.tipo === 'ingreso' ? 'var(--green-700)' : 'var(--red-700)',
                                  fontWeight: 700,
                                }}
                              >
                                {m.tipo === 'ingreso' ? '+' : '-'}{formatCOP(m.monto)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === 'abonados' && (
              <>
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      {editAbonoLoteId ? <Pencil size={17} /> : <Sprout size={18} />}
                      {editAbonoLoteId ? 'Editar abono de matas' : 'Registrar abono a las matas (lote / sector)'}
                    </h3>
                    {editAbonoLoteId && (
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setEditAbonoLoteId(null);
                          setNuevoAbono({
                            lote: 'Lote El Mirador',
                            fecha_abono: TODAY,
                            producto: 'NPK 17-6-18-2',
                            cantidad: '',
                            costo: '',
                            frecuencia_dias: 90,
                            proximo_abono: addDaysToDate(TODAY, 90),
                            registrar_egreso: true,
                            metodo_pago: 'Efectivo',
                            notas: '',
                          });
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                  <form onSubmit={handleSubmitAbono}>
                    <div className="form-grid">
                      <div className="field">
                        <label>Lote / Sector de las matas</label>
                        <input
                          type="text"
                          required
                          value={nuevoAbono.lote}
                          onChange={(e) => setNuevoAbono({ ...nuevoAbono, lote: e.target.value })}
                          placeholder="Ej. Lote El Mirador"
                        />
                      </div>
                      <div className="field">
                        <label>Fecha en que se abonó</label>
                        <input
                          type="date"
                          required
                          value={nuevoAbono.fecha_abono}
                          onChange={(e) => {
                            const fecha_abono = e.target.value;
                            setNuevoAbono({
                              ...nuevoAbono,
                              fecha_abono,
                              proximo_abono: addDaysToDate(fecha_abono, nuevoAbono.frecuencia_dias),
                            });
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Abono / Fertilizante aplicado</label>
                        <input
                          type="text"
                          required
                          value={nuevoAbono.producto}
                          onChange={(e) => setNuevoAbono({ ...nuevoAbono, producto: e.target.value })}
                          placeholder="Ej. NPK 17-6-18-2 + Boro"
                        />
                      </div>
                      <div className="field">
                        <label>Cantidad aplicada</label>
                        <input
                          type="text"
                          value={nuevoAbono.cantidad}
                          onChange={(e) => setNuevoAbono({ ...nuevoAbono, cantidad: e.target.value })}
                          placeholder="Ej. 6 bultos (300 kg)"
                        />
                      </div>
                      <div className="field">
                        <label>Cada cuántos días se vuelve a abonar</label>
                        <input
                          type="number"
                          min="1"
                          value={nuevoAbono.frecuencia_dias}
                          onChange={(e) => {
                            const frecuencia_dias = Number(e.target.value) || 90;
                            setNuevoAbono({
                              ...nuevoAbono,
                              frecuencia_dias,
                              proximo_abono: addDaysToDate(nuevoAbono.fecha_abono, frecuencia_dias),
                            });
                          }}
                        />
                      </div>
                      <div className="field">
                        <label>Fecha en que se vuelve a abonar</label>
                        <input
                          type="date"
                          required
                          value={nuevoAbono.proximo_abono}
                          onChange={(e) => setNuevoAbono({ ...nuevoAbono, proximo_abono: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Costo del abono ($ opcional)</label>
                        <input
                          type="number"
                          min="0"
                          value={nuevoAbono.costo}
                          onChange={(e) => setNuevoAbono({ ...nuevoAbono, costo: e.target.value })}
                          placeholder="Ej. 960000"
                        />
                      </div>
                      <div className="field">
                        <label>Notas</label>
                        <input
                          type="text"
                          value={nuevoAbono.notas}
                          onChange={(e) => setNuevoAbono({ ...nuevoAbono, notas: e.target.value })}
                          placeholder="Opcional"
                        />
                      </div>
                    </div>

                    {!editAbonoLoteId && (
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={nuevoAbono.registrar_egreso}
                          onChange={(e) =>
                            setNuevoAbono({ ...nuevoAbono, registrar_egreso: e.target.checked })
                          }
                        />
                        Registrar el costo del abono como salida de dinero en Caja (si costo &gt; 0)
                      </label>
                    )}

                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary">
                        {editAbonoLoteId ? 'Actualizar abono' : 'Guardar abono'}
                      </button>
                    </div>
                  </form>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">Historial de abonado de matas y próximas fechas</h3>
                  </div>
                  {abonados.length === 0 ? (
                    <div className="empty-state">No hay fertilizaciones registradas aún.</div>
                  ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Lote / Sector</th>
                          <th>Fecha abonado</th>
                          <th>Abono y cantidad</th>
                          <th>Próximo abonado</th>
                          <th>Estado</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {abonados.map((a) => (
                          <tr key={a.id}>
                            <td><strong>{a.lote}</strong></td>
                            <td>{a.fecha_abono}</td>
                            <td className="wrap">
                              <strong>{a.producto}</strong>
                              {(a.cantidad || a.costo > 0) && (
                                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                  {a.cantidad} {a.costo > 0 ? `· ${formatCOP(a.costo)}` : ''}
                                </div>
                              )}
                            </td>
                            <td><strong>{a.proximo_abono}</strong></td>
                            <td><StatusBadge estado={a.estado} dias={a.dias_restantes} /></td>
                            <td className="num">
                              <button
                                className="btn btn-secondary btn-sm"
                                style={{ marginRight: 4 }}
                                onClick={() =>
                                  setNuevoAbono({
                                    ...nuevoAbono,
                                    lote: a.lote,
                                    fecha_abono: TODAY,
                                    producto: a.producto,
                                    cantidad: a.cantidad || '',
                                    costo: '',
                                    frecuencia_dias: a.frecuencia_dias || 90,
                                    proximo_abono: addDaysToDate(TODAY, a.frecuencia_dias || 90),
                                    registrar_egreso: true,
                                    notas: '',
                                  })
                                }
                              >
                                <RefreshCw size={13} /> Abonar hoy
                              </button>
                              <button
                                className="btn btn-secondary btn-sm"
                                style={{ marginRight: 4 }}
                                onClick={() => {
                                  setEditAbonoLoteId(a.id);
                                  setNuevoAbono({
                                    lote: a.lote,
                                    fecha_abono: a.fecha_abono,
                                    producto: a.producto,
                                    cantidad: a.cantidad || '',
                                    costo: a.costo || '',
                                    frecuencia_dias: a.frecuencia_dias || 90,
                                    proximo_abono: a.proximo_abono,
                                    registrar_egreso: false,
                                    metodo_pago: 'Efectivo',
                                    notas: a.notas || '',
                                  });
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                className="btn btn-danger-ghost"
                                onClick={() => handleDelete(() => api.deleteAbonado(a.id), 'Registro')}
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  )}
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      <Calendar size={17} />
                      {editAbonoPagoId ? 'Editar abono o cuota de pago' : 'Abonos y fechas de pago (adelantos o cuentas por pagar)'}
                    </h3>
                    {editAbonoPagoId && (
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setEditAbonoPagoId(null);
                          setNuevoAbonoPago({
                            fecha_abono: TODAY,
                            beneficiario: '',
                            concepto: '',
                            monto_total: '',
                            monto_abonado: '',
                            proximo_abono: addDaysToDate(TODAY, 7),
                            metodo_pago: 'Efectivo',
                            registrar_egreso: true,
                            notas: '',
                          });
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                  <form onSubmit={handleSubmitAbonoPago}>
                    <div className="form-grid">
                      <div className="field">
                        <label>Fecha del abono</label>
                        <input
                          type="date"
                          required
                          value={nuevoAbonoPago.fecha_abono}
                          onChange={(e) => setNuevoAbonoPago({ ...nuevoAbonoPago, fecha_abono: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>A quién / Cuenta</label>
                        <input
                          type="text"
                          required
                          value={nuevoAbonoPago.beneficiario}
                          onChange={(e) => setNuevoAbonoPago({ ...nuevoAbonoPago, beneficiario: e.target.value })}
                          placeholder="Ej. Agroinsumos del Sur"
                        />
                      </div>
                      <div className="field">
                        <label>Concepto</label>
                        <input
                          type="text"
                          required
                          value={nuevoAbonoPago.concepto}
                          onChange={(e) => setNuevoAbonoPago({ ...nuevoAbonoPago, concepto: e.target.value })}
                          placeholder="Ej. Crédito fertilizante"
                        />
                      </div>
                      <div className="field">
                        <label>Valor total ($)</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={nuevoAbonoPago.monto_total}
                          onChange={(e) => setNuevoAbonoPago({ ...nuevoAbonoPago, monto_total: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Monto abonado ($)</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={nuevoAbonoPago.monto_abonado}
                          onChange={(e) => setNuevoAbonoPago({ ...nuevoAbonoPago, monto_abonado: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Saldo pendiente (auto)</label>
                        <input type="text" disabled value={formatCOP(saldoPreviewAbono)} />
                      </div>
                      <div className="field">
                        <label>Próximo pago</label>
                        <input
                          type="date"
                          required
                          value={nuevoAbonoPago.proximo_abono}
                          onChange={(e) => setNuevoAbonoPago({ ...nuevoAbonoPago, proximo_abono: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Método</label>
                        <select
                          value={nuevoAbonoPago.metodo_pago}
                          onChange={(e) => setNuevoAbonoPago({ ...nuevoAbonoPago, metodo_pago: e.target.value })}
                        >
                          {METODOS_PAGO.map((m) => <option key={m}>{m}</option>)}
                        </select>
                      </div>
                    </div>

                    {!editAbonoPagoId && (
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={nuevoAbonoPago.registrar_egreso}
                          onChange={(e) =>
                            setNuevoAbonoPago({ ...nuevoAbonoPago, registrar_egreso: e.target.checked })
                          }
                        />
                        Registrar este abono como salida de dinero en Caja
                      </label>
                    )}

                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary">
                        {editAbonoPagoId ? 'Actualizar abono' : 'Guardar abono de pago'}
                      </button>
                    </div>
                  </form>

                  {abonosPagos.length === 0 ? (
                    <div className="empty-state" style={{ marginTop: 12 }}>
                      No hay abonos de pago registrados aún.
                    </div>
                  ) : (
                    <div className="table-wrap" style={{ marginTop: 18 }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>A quién / Cuenta</th>
                            <th className="num">Total</th>
                            <th className="num">Abonado</th>
                            <th className="num">Saldo</th>
                            <th>Próximo</th>
                            <th>Estado</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {abonosPagos.map((a) => (
                            <tr key={a.id}>
                              <td>{a.fecha_abono}</td>
                              <td className="wrap">
                                <strong>{a.beneficiario}</strong>
                                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{a.concepto}</div>
                              </td>
                              <td className="num">{formatCOP(a.monto_total)}</td>
                              <td className="num">{formatCOP(a.monto_abonado)}</td>
                              <td className="num"><strong>{formatCOP(a.saldo_pendiente)}</strong></td>
                              <td>{a.proximo_abono}</td>
                              <td>
                                {a.saldo_pendiente === 0 ? (
                                  <span className="badge badge-green">Saldado</span>
                                ) : (
                                  <StatusBadge estado={a.estado} dias={a.dias_restantes} />
                                )}
                              </td>
                              <td className="num">
                                <button
                                  className="btn btn-secondary btn-sm"
                                  style={{ marginRight: 4 }}
                                  onClick={() => {
                                    setEditAbonoPagoId(a.id);
                                    setNuevoAbonoPago({
                                      fecha_abono: a.fecha_abono,
                                      beneficiario: a.beneficiario,
                                      concepto: a.concepto,
                                      monto_total: a.monto_total,
                                      monto_abonado: a.monto_abonado,
                                      proximo_abono: a.proximo_abono,
                                      metodo_pago: a.metodo_pago,
                                      registrar_egreso: false,
                                      notas: a.notas || '',
                                    });
                                  }}
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  className="btn btn-danger-ghost"
                                  onClick={() => handleDelete(() => api.deleteAbonoPago(a.id), 'Abono')}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </main>

      <nav className="mobile-nav">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              className={`mobile-nav-btn ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              <Icon size={18} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
