import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { LocalNotifications } from '@capacitor/local-notifications';
import {
  Sprout,
  LayoutDashboard,
  Users,
  User,
  ShoppingBag,
  ShoppingCart,
  Wallet,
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
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  Smartphone,
  Copy,
  Check,
  Download,
  LogOut,
  Settings,
  Cloud,
  Wifi,
  WifiOff,
  TrendingUp,
  TrendingDown,
  Landmark,
  Coffee,
  MapPin,
  X,
} from 'lucide-react';
import { api, setCsrfToken, isTauriApp, isNativeApp } from './api';
import {
  getOfflineQueue,
  loadLocalSyncConfig,
  saveLocalSyncConfig,
  loadOfflineSnapshot,
  computeOfflineResumen,
  getOfflineTrabajadoresWithTotals,
  getOfflineAbonadosWithStatus,
  getOfflineAbonosPagosWithStatus,
  getLocalConnectedDevices,
  resetHeartbeatCache,
} from './offline-sync';
import logoFinca from './assets/recursos/logo_finca.png';

function getLocalToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatCOP(value) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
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
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const TABS = [
  {
    id: 'resumen',
    label: 'Resumen',
    shortLabel: 'Resumen',
    subtitle: 'Control de cosecha, ventas, caja, abonos y fertilización',
    icon: LayoutDashboard,
  },
  {
    id: 'trabajadores',
    label: 'Trabajadores',
    shortLabel: 'Equipo',
    subtitle: 'Gestión de recolectores, café recogido y saldos pendientes',
    icon: Users,
  },
  {
    id: 'recoleccion',
    label: 'Recolección',
    shortLabel: 'Cosecha',
    subtitle: 'Registro diario de café cogido en kilogramos y arrobas (@)',
    icon: ClipboardList,
  },
  {
    id: 'ventas',
    label: 'Ventas',
    shortLabel: 'Ventas',
    subtitle: 'Registra el café que vendiste y cómo te lo pagaron',
    icon: ShoppingBag,
  },
  {
    id: 'dinero',
    label: 'Dinero',
    shortLabel: 'Caja',
    subtitle: 'Control de entradas, pagos, compras de insumos y flujo de efectivo',
    icon: Wallet,
  },
  {
    id: 'transacciones',
    label: 'Transacciones',
    shortLabel: 'Historial',
    subtitle: 'Auditoría completa de movimientos filtrados por origen y fecha',
    icon: ArrowLeftRight,
  },
  {
    id: 'abonados',
    label: 'Abonos',
    shortLabel: 'Abonos',
    subtitle: 'Control de fertilización de matas por lote y recordatorios automáticos',
    icon: Sprout,
  },
  {
    id: 'ajustes',
    label: 'Ajustes',
    shortLabel: 'Ajustes',
    subtitle: 'Código de verificación, descarga para celular y actualizaciones',
    icon: Settings,
  },
];

const MOBILE_PRIMARY_TABS = [
  { id: 'resumen', label: 'Resumen', icon: LayoutDashboard, match: ['resumen'] },
  { id: 'recoleccion', label: 'Cosecha', icon: ClipboardList, match: ['recoleccion', 'trabajadores'] },
  { id: 'ventas', label: 'Ventas', icon: ShoppingBag, match: ['ventas'] },
  { id: 'dinero', label: 'Caja', icon: Wallet, match: ['dinero', 'transacciones'] },
  { id: 'ajustes', label: 'Más', icon: Settings, match: ['abonados', 'ajustes'] },
];

const METODOS_PAGO = [
  'Efectivo',
  'Transferencia bancaria',
  'Nequi / Daviplata',
  'Consignación',
  'Cheque',
  'Otro',
];

const CATEGORIAS_INGRESO = [
  'Venta de café',
  'Préstamo',
  'Aporte propio',
  'Subsidio / Apoyo',
  'Otro ingreso',
];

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

function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function WorkerAutocomplete({
  workers,
  value,
  onChange,
  placeholder = 'Escribe el nombre del trabajador...',
  allowAllLabel = '',
  required = false,
  ariaLabel = 'Buscar trabajador',
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef(null);

  const selected = workers.find((w) => String(w.id) === String(value));

  useEffect(() => {
    if (!open) {
      setQuery(selected ? selected.nombre : '');
    }
  }, [value, selected, open]);

  useEffect(() => {
    function onDocClick(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const normQ = normalizeText(query);
  const filtered = normQ
    ? workers.filter((w) => normalizeText(w.nombre).includes(normQ))
    : workers;

  function selectWorker(worker) {
    if (!worker) {
      onChange('');
      setQuery('');
    } else {
      onChange(String(worker.id), worker);
      setQuery(worker.nombre);
    }
    setOpen(false);
  }

  return (
    <div className="autocomplete-wrap" ref={wrapRef}>
      <input
        type="text"
        aria-label={ariaLabel}
        required={required && !value}
        value={query}
        placeholder={placeholder}
        autoComplete="off"
        onFocus={() => {
          setOpen(true);
          setActiveIdx(0);
        }}
        onChange={(e) => {
          const val = e.target.value;
          setQuery(val);
          setOpen(true);
          setActiveIdx(0);
          if (!val) onChange('');
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
            setOpen(true);
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && open && filtered[activeIdx]) {
            e.preventDefault();
            selectWorker(filtered[activeIdx]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {(query || value) && (
        <button
          type="button"
          className="autocomplete-clear"
          aria-label="Limpiar trabajador"
          onClick={() => selectWorker(null)}
        >
          <X size={15} />
        </button>
      )}
      {open && (
        <div className="autocomplete-list" role="listbox">
          {allowAllLabel && !normQ && (
            <button
              type="button"
              role="option"
              aria-selected={!value}
              className={`autocomplete-item ${!value ? 'is-selected' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                selectWorker(null);
              }}
            >
              <span>{allowAllLabel}</span>
            </button>
          )}
          {filtered.length === 0 ? (
            <div className="autocomplete-empty">No se encontró ningún trabajador</div>
          ) : (
            filtered.slice(0, 40).map((w, idx) => (
              <button
                key={w.id}
                type="button"
                role="option"
                aria-selected={String(w.id) === String(value)}
                className={`autocomplete-item ${idx === activeIdx ? 'is-active' : ''} ${
                  String(w.id) === String(value) ? 'is-selected' : ''
                }`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  selectWorker(w);
                }}
              >
                <span>{w.nombre}</span>
                {w.telefono && <small>{w.telefono}</small>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function LoteAutocomplete({
  lotes,
  value,
  onChange,
  placeholder = 'Ej. Lote El Mirador',
  required = false,
  ariaLabel = 'Lote o sector',
}) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef(null);

  useEffect(() => {
    function onDocClick(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const normQ = normalizeText(value);
  const filtered = normQ
    ? lotes.filter((l) => normalizeText(l.nombre).includes(normQ))
    : lotes;
  const exactMatch = normQ && lotes.some((l) => normalizeText(l.nombre) === normQ);

  function pick(name) {
    onChange(name);
    setOpen(false);
  }

  return (
    <div className="autocomplete-wrap" ref={wrapRef}>
      <input
        type="text"
        aria-label={ariaLabel}
        required={required}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onFocus={() => {
          setOpen(true);
          setActiveIdx(0);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActiveIdx(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && open && filtered[activeIdx]) {
            e.preventDefault();
            pick(filtered[activeIdx].nombre);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {value && (
        <button
          type="button"
          className="autocomplete-clear"
          aria-label="Limpiar lote"
          onClick={() => onChange('')}
        >
          <X size={15} />
        </button>
      )}
      {open && (filtered.length > 0 || (normQ && !exactMatch)) && (
        <div className="autocomplete-list" role="listbox">
          {filtered.map((l, idx) => (
            <button
              key={l.id || l.nombre}
              type="button"
              role="option"
              aria-selected={normalizeText(l.nombre) === normQ}
              className={`autocomplete-item ${idx === activeIdx ? 'is-active' : ''} ${
                normalizeText(l.nombre) === normQ ? 'is-selected' : ''
              }`}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(l.nombre);
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <MapPin size={14} color="#0d6e43" />
                {l.nombre}
              </span>
              <small>Guardado</small>
            </button>
          ))}
          {normQ && !exactMatch && (
            <button
              type="button"
              className="autocomplete-item autocomplete-create"
              onMouseDown={(e) => {
                e.preventDefault();
                pick(value.trim());
              }}
            >
              <span>+ Guardar nuevo lote «{value.trim()}»</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function DesktopTitlebar({ isDesktop }) {
  if (!isDesktop) return null;
  return (
    <header className="desktop-titlebar">
      <div className="titlebar-brand">
        <Sprout size={15} color="#4ade80" />
        <span>Finca Cafetera — Gestión Agrícola</span>
      </div>
    </header>
  );
}

const APK_GITHUB_URL =
  'https://github.com/Sais-gallego/gestion_finca/raw/main/server/mobile/Finca-Cafetera.apk';
const PC_GITHUB_RELEASES_URL =
  'https://github.com/Sais-gallego/gestion_finca/releases/latest';

function parseLocalDateAt8AM(dateStr, offsetDays = 0) {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + offsetDays, 8, 0, 0, 0);
  return dt;
}

function stableNotifId(key) {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) | 0;
  }
  return 2000 + (Math.abs(h) % 90000);
}

async function notifyUpcomingAbonos(alertas = []) {
  try {
    if (!Array.isArray(alertas) || alertas.length === 0) return;

    const upcoming = alertas.filter((a) => Number(a.dias_restantes) <= 7);
    const todayKey = getLocalToday();
    const cacheKey = `fc_notif_sent_${todayKey}`;
    const summaryKey = upcoming
      .map((a) => `${a.lote}:${a.proximo_abono}:${a.dias_restantes}`)
      .sort()
      .join('|');

    const lines = upcoming.slice(0, 4).map((a) => {
      const d = Number(a.dias_restantes);
      if (d < 0) return `${a.lote}: vencido hace ${Math.abs(d)} d`;
      if (d === 0) return `${a.lote}: toca abonar HOY`;
      return `${a.lote}: falta(n) ${d} día(s)`;
    });

    const isAndroidNative =
      typeof window !== 'undefined' &&
      Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());

    if (isAndroidNative) {
      const perm = await LocalNotifications.requestPermissions();
      if (perm.display !== 'granted') return;

      // Cancelar recordatorios programados anteriores para evitar duplicados
      try {
        const pending = await LocalNotifications.getPending();
        if (Array.isArray(pending?.notifications) && pending.notifications.length > 0) {
          await LocalNotifications.cancel({
            notifications: pending.notifications.map((n) => ({ id: n.id })),
          });
        }
      } catch {
        // Ignorar si no soporta getPending
      }

      const toSchedule = [];
      const nowMs = Date.now();

      // 1. Notificación inmediata (máx 1 vez al día por cada estado)
      if (upcoming.length > 0 && localStorage.getItem(cacheKey) !== summaryKey) {
        toSchedule.push({
          id: 1001,
          title: 'Recordatorio de Abonado — Finca Cafetera',
          body: lines.join(' · '),
          schedule: { at: new Date(nowMs + 1500) },
        });
        localStorage.setItem(cacheKey, summaryKey);
      }

      // 2. Programar alarmas nativas automáticas (7 días antes y el mismo día a las 8:00 AM)
      for (const a of alertas) {
        const weekBefore = parseLocalDateAt8AM(a.proximo_abono, -7);
        if (weekBefore && weekBefore.getTime() > nowMs + 60000) {
          toSchedule.push({
            id: stableNotifId(`7d:${a.lote}:${a.proximo_abono}`),
            title: `Faltan 7 días para abonar ${a.lote}`,
            body: `Próxima fecha: ${a.proximo_abono}. Prepara ${a.producto || 'el abono'}.`,
            schedule: { at: weekBefore },
          });
        }
        const dueDay = parseLocalDateAt8AM(a.proximo_abono, 0);
        if (dueDay && dueDay.getTime() > nowMs + 60000) {
          toSchedule.push({
            id: stableNotifId(`0d:${a.lote}:${a.proximo_abono}`),
            title: `Hoy toca abonar ${a.lote}`,
            body: `Fecha programada: ${a.proximo_abono} (${a.producto || 'fertilización'}).`,
            schedule: { at: dueDay },
          });
        }
      }

      if (toSchedule.length > 0) {
        await LocalNotifications.schedule({ notifications: toSchedule.slice(0, 30) });
      }
      return;
    }

    // Notificación nativa en PC (Windows / Tauri / navegador)
    if (
      upcoming.length > 0 &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      localStorage.getItem(cacheKey) !== summaryKey
    ) {
      let permission = Notification.permission;
      if (permission === 'default') {
        permission = await Notification.requestPermission().catch(() => 'denied');
      }
      if (permission === 'granted') {
        new Notification('Recordatorio de Abonado — Finca Cafetera', {
          body: lines.join(' · '),
        });
        localStorage.setItem(cacheKey, summaryKey);
      }
    }
  } catch {
    // Ignorar si el dispositivo bloquea notificaciones
  }
}

function ApkQrCode({ url, size = 196 }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    if (!url || !canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, url, {
      width: size,
      margin: 2,
      color: {
        dark: '#102820',
        light: '#FFFFFF',
      },
    }).catch(() => {});
  }, [url, size]);
  return (
    <canvas
      ref={canvasRef}
      style={{
        width: size,
        height: size,
        borderRadius: 14,
        border: '1px solid var(--border)',
        background: '#FFFFFF',
        display: 'block',
      }}
    />
  );
}

export default function App() {
  const nativeInit = isNativeApp();
  const tauriInit = isTauriApp();
  const [activeTab, setActiveTab] = useState('resumen');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [loading, setLoading] = useState(() => !nativeInit);
  const [feedback, setFeedback] = useState({ type: '', text: '' });
  const [appInfo, setAppInfo] = useState(() => ({
    version: '1.0.0',
    isDesktop: tauriInit,
    isLocalHost: tauriInit,
    mobileAccessEnabled: true,
    lanUrls: [],
  }));

  const [authState, setAuthState] = useState({ lockEnabled: false, authenticated: true });
  const [accessBlockedMsg, setAccessBlockedMsg] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [showSecurityModal, setShowSecurityModal] = useState(false);
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState('');
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [cuotaModal, setCuotaModal] = useState(null);
  const [syncCfg, setSyncCfg] = useState(() => {
    const c = loadLocalSyncConfig();
    return { syncCode: c.syncCode || '', enabled: c.enabled !== false, lastSyncAt: c.lastSyncAt || null };
  });
  const [syncCodeInput, setSyncCodeInput] = useState(() => loadLocalSyncConfig().syncCode || '');
  const [editingSyncCode, setEditingSyncCode] = useState(false);
  const [connectedDevices, setConnectedDevices] = useState(() => (tauriInit ? getLocalConnectedDevices() : []));
  const [deviceNameInput, setDeviceNameInput] = useState(() => loadLocalSyncConfig().deviceName || 'Celular');
  const [payingRecId, setPayingRecId] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [pendingQueueCount, setPendingQueueCount] = useState(() => getOfflineQueue().length);
  const loadSeqRef = useRef(0);
  const resumenRef = useRef(nativeInit ? computeOfflineResumen('', '') : null);
  const syncingRef = useRef(false);
  const autoSyncTimerRef = useRef(null);
  const syncCodeRef = useRef(
    (() => {
      const c = loadLocalSyncConfig();
      return c.enabled !== false ? String(c.syncCode || '').trim().toUpperCase() : '';
    })()
  );
  const isLocalHostRef = useRef(tauriInit);

  const [resumen, setResumen] = useState(() => (nativeInit ? computeOfflineResumen('', '') : null));
  const [lotes, setLotes] = useState(() => (nativeInit ? loadOfflineSnapshot().lotes || [] : []));
  const [trabajadores, setTrabajadores] = useState(() => (nativeInit ? getOfflineTrabajadoresWithTotals() : []));
  const [recolecciones, setRecolecciones] = useState(() => (nativeInit ? loadOfflineSnapshot().recolecciones || [] : []));
  const [ventas, setVentas] = useState(() => (nativeInit ? loadOfflineSnapshot().ventas_cafe || [] : []));
  const [movimientos, setMovimientos] = useState(() => (nativeInit ? loadOfflineSnapshot().movimientos_dinero || [] : []));
  const [abonados, setAbonados] = useState(() => (nativeInit ? getOfflineAbonadosWithStatus() : []));
  const [abonosPagos, setAbonosPagos] = useState(() => (nativeInit ? getOfflineAbonosPagosWithStatus() : []));

  const [filtroTrabajador, setFiltroTrabajador] = useState('');
  const [busquedaTrabajador, setBusquedaTrabajador] = useState('');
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
  const [nuevaRec, setNuevaRec] = useState(() => ({
    fecha: getLocalToday(),
    trabajador_id: '',
    lote: '',
    kilos: '',
    tarifa_kg: '',
    pagado: false,
    metodo_pago: 'Efectivo',
    notas: '',
  }));
  const [nuevaVenta, setNuevaVenta] = useState(() => ({
    fecha: getLocalToday(),
    tipo_cafe: 'Pergamino seco',
    kilos: '',
    precio_kg: '',
    modalidad: 'Cooperativa de Caficultores',
    comprador: '',
    metodo_pago: 'Efectivo',
    estado_pago: 'Pagado',
    registrar_ingreso: true,
    notas: '',
  }));
  const [nuevoMov, setNuevoMov] = useState(() => ({
    fecha: getLocalToday(),
    tipo: 'egreso',
    categoria: CATEGORIAS_EGRESO[0],
    concepto: '',
    monto: '',
    metodo: 'Efectivo',
    tercero: '',
    notas: '',
  }));
  const [nuevoAbonoPago, setNuevoAbonoPago] = useState(() => {
    const hoy = getLocalToday();
    return {
      fecha_abono: hoy,
      beneficiario: '',
      concepto: '',
      monto_total: '',
      monto_abonado: '',
      proximo_abono: addDaysToDate(hoy, 7),
      metodo_pago: 'Efectivo',
      registrar_egreso: true,
      notas: '',
    };
  });
  const [nuevoAbono, setNuevoAbono] = useState(() => {
    const hoy = getLocalToday();
    return {
      lote: '',
      fecha_abono: hoy,
      producto: 'NPK 17-6-18-2',
      cantidad: '',
      costo: '',
      frecuencia_dias: 90,
      proximo_abono: addDaysToDate(hoy, 90),
      registrar_egreso: true,
      metodo_pago: 'Efectivo',
      notas: '',
    };
  });

  function showNotice(type, text) {
    setFeedback({ type, text });
    setTimeout(() => setFeedback({ type: '', text: '' }), 4500);
  }

  async function refreshAppInfo() {
    try {
      const info = await api.getAppInfo();
      setAppInfo((prev) => ({ ...prev, ...info }));
    } catch {
      // Ignore info refresh errors
    }
  }

  useEffect(() => {
    resumenRef.current = resumen;
  }, [resumen]);

  useEffect(() => {
    syncCodeRef.current =
      syncCfg.enabled !== false ? String(syncCfg.syncCode || '').trim().toUpperCase() : '';
  }, [syncCfg.syncCode, syncCfg.enabled]);

  useEffect(() => {
    isLocalHostRef.current = Boolean(appInfo.isLocalHost);
  }, [appInfo.isLocalHost]);

  function scheduleAutoSync(delayMs = 1200) {
    if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    autoSyncTimerRef.current = setTimeout(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine && syncCodeRef.current.length >= 4) {
        handleSyncNow(true);
      }
    }, delayMs);
  }

  async function loadAll(customDesde = desde, customHasta = hasta, { silent = false } = {}) {
    if (customDesde && customHasta && customDesde > customHasta) {
      showNotice('error', 'La fecha "Desde" no puede ser mayor que "Hasta".');
      return;
    }
    const seq = ++loadSeqRef.current;
    // Solo mostrar estado de carga en el arranque inicial (nunca dejar la pantalla en blanco al guardar)
    if (!silent && !resumenRef.current) {
      setLoading(true);
    }
    try {
      const [resData, trabData, recData, venData, movData, aboData, aboPagoData, lotesData] = await Promise.all([
        api.getResumen(customDesde, customHasta),
        api.getTrabajadores(),
        api.getRecolecciones(),
        api.getVentas(),
        api.getMovimientos(),
        api.getAbonados(),
        api.getAbonosPagos(),
        api.getLotes().catch(() => []),
      ]);
      if (seq !== loadSeqRef.current) return;
      setResumen(resData);
      notifyUpcomingAbonos(resData?.alertas_abonado || []);
      setTrabajadores(trabData);
      setRecolecciones(recData);
      setVentas(venData);
      setMovimientos(movData);
      setAbonados(aboData);
      setAbonosPagos(aboPagoData);
      setLotes(Array.isArray(lotesData) ? lotesData : []);
      if (trabData.length && !nuevaRec.trabajador_id) {
        setNuevaRec((prev) => ({
          ...prev,
          trabajador_id: String(trabData[0].id),
          tarifa_kg: trabData[0].tarifa_kg,
        }));
      }
      refreshAppInfo();
      if (isLocalHostRef.current) {
        api.getSyncDevices().then((d) => setConnectedDevices(Array.isArray(d?.devices) ? d.devices : [])).catch(() => {});
      }
      if (!silent) {
        scheduleAutoSync(1200);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err.status === 401) {
        setCsrfToken(null);
        setAuthState((prev) => ({ ...prev, authenticated: false }));
      } else {
        showNotice('error', err.message);
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }

  async function initStartup() {
    setAccessBlockedMsg('');
    if (!resumenRef.current) {
      setLoading(true);
    }
    try {
      const [infoRes, status, cfgRes] = await Promise.allSettled([
        api.getAppInfo(),
        api.getAuthStatus(),
        api.getSyncConfig(),
      ]);
      if (infoRes.status === 'fulfilled' && infoRes.value) {
        setAppInfo((prev) => ({ ...prev, ...infoRes.value }));
      }
      if (status.status === 'rejected') {
        const err = status.reason;
        setAccessBlockedMsg(
          err?.message ||
            'No se pudo iniciar la aplicación. Intenta cerrarla y volverla a abrir.'
        );
        setLoading(false);
        return;
      }
      const s = status.value;
      const resolvedLocalHost = Boolean(
        infoRes.status === 'fulfilled' && infoRes.value?.isLocalHost !== undefined
          ? infoRes.value.isLocalHost
          : s.isLocalHost
      );
      isLocalHostRef.current = resolvedLocalHost;
      setAppInfo((prev) => ({ ...prev, isLocalHost: resolvedLocalHost }));
      setAuthState({ lockEnabled: s.lockEnabled, authenticated: s.authenticated });
      if (s.csrfToken) setCsrfToken(s.csrfToken);

      if (cfgRes.status === 'fulfilled' && cfgRes.value) {
        const cfg = cfgRes.value;
        let validCode = String(cfg.syncCode || '').trim().toUpperCase();
        if (validCode.length >= 4 && typeof navigator !== 'undefined' && navigator.onLine) {
          try {
            await api.verifySyncCode(validCode);
          } catch (verifyErr) {
            if (/inválido|incorrecto/i.test(verifyErr?.message || '')) {
              await api.saveSyncConfig({ syncCode: '', enabled: false }).catch(() => {});
              validCode = '';
            }
          }
        }
        const normalizedCfg = {
          ...cfg,
          syncCode: validCode,
          enabled: validCode ? cfg.enabled !== false : false,
        };
        syncCodeRef.current = normalizedCfg.enabled ? validCode : '';
        setSyncCfg(normalizedCfg);
        setSyncCodeInput(validCode);
      }

      if (s.authenticated) {
        await loadAll(desde, hasta, { silent: true });
        if (syncCodeRef.current.length >= 4 && typeof navigator !== 'undefined' && navigator.onLine) {
          handleSyncNow(true, syncCodeRef.current);
        }
      } else {
        setLoading(false);
      }
    } catch (err) {
      setAccessBlockedMsg(err.message || 'No se pudo abrir la aplicación. Intenta cerrarla y volverla a abrir.');
      setLoading(false);
    }
  }

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const onUnauthorized = () => {
      setCsrfToken(null);
      setAuthState((prev) => ({ ...prev, authenticated: false }));
    };
    const onOnline = () => {
      setIsOnline(true);
      setPendingQueueCount(getOfflineQueue().length);
      handleSyncNow(true);
    };
    const onOffline = () => setIsOnline(false);
    const onQueued = () => {
      setPendingQueueCount(getOfflineQueue().length);
      scheduleAutoSync(1200);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowSecurityModal(false);
        setShowMobileModal(false);
        setConfirmDialog(null);
        setCuotaModal(null);
      }
    };
    const onVisibilityOrFocus = () => {
      if (
        typeof document !== 'undefined' &&
        !document.hidden &&
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        syncCodeRef.current.length >= 4 &&
        !syncingRef.current
      ) {
        handleSyncNow(true);
      }
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('fc:unauthorized', onUnauthorized);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('fc:offline-queued', onQueued);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);

    setPendingQueueCount(getOfflineQueue().length);
    initStartup();

    // Sincronización adaptativa de bajo consumo cada 8 segundos (solo con pantalla activa e internet)
    const rtTimer = setInterval(() => {
      if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        !(typeof document !== 'undefined' && document.hidden) &&
        syncCodeRef.current.length >= 4 &&
        !syncingRef.current
      ) {
        handleSyncNow(true);
      }
    }, 8000);

    return () => {
      clearInterval(rtTimer);
      if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('fc:unauthorized', onUnauthorized);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('fc:offline-queued', onQueued);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
    };
  }, []);

  async function handleLogin(e) {
    e.preventDefault();
    try {
      const res = await api.login(loginPassword);
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setAuthState((prev) => ({ ...prev, authenticated: true }));
      setLoginPassword('');
      setShowPassword(false);
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleFirstTimeSetupPin(e) {
    e.preventDefault();
    if (newPinInput !== newPinInput.trim()) {
      showNotice('error', 'La contraseña no debe comenzar ni terminar con espacios.');
      return;
    }
    if (newPinInput.length < 4) {
      showNotice('error', 'La contraseña debe tener al menos 4 caracteres.');
      return;
    }
    if (newPinInput !== confirmPinInput) {
      showNotice('error', 'Las contraseñas no coinciden. Verifícalas.');
      return;
    }
    try {
      const res = await api.setPin(newPinInput);
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setAuthState({ lockEnabled: res.lockEnabled, authenticated: true });
      setNewPinInput('');
      setConfirmPinInput('');
      setShowPassword(false);
      showNotice('success', 'Contraseña configurada correctamente.');
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleUpdatePinModal(e) {
    e.preventDefault();
    if (newPinInput !== newPinInput.trim()) {
      showNotice('error', 'La contraseña no debe comenzar ni terminar con espacios.');
      return;
    }
    if (newPinInput.length < 4) {
      showNotice('error', 'La nueva contraseña debe tener mínimo 4 caracteres.');
      return;
    }
    if (newPinInput !== confirmPinInput) {
      showNotice('error', 'Las contraseñas nuevas no coinciden.');
      return;
    }
    try {
      const res = await api.setPin(newPinInput, currentPinInput);
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setAuthState({ lockEnabled: res.lockEnabled, authenticated: true });
      setCurrentPinInput('');
      setNewPinInput('');
      setConfirmPinInput('');
      setShowPassword(false);
      setShowSecurityModal(false);
      showNotice('success', 'Contraseña de acceso actualizada.');
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSaveSyncConfig(nextEnabled = true) {
    try {
      const code = syncCodeInput.trim().toUpperCase();
      if (code.length < 4) {
        showNotice('error', 'Ingresa el código único de acceso de la finca.');
        return false;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        setSyncing(true);
        try {
          await api.verifySyncCode(code);
        } finally {
          setSyncing(false);
        }
      }
      const saved = await api.saveSyncConfig({ syncCode: code, enabled: nextEnabled });
      const resolvedCode = String(saved.syncCode || code).trim().toUpperCase();
      syncCodeRef.current = nextEnabled !== false ? resolvedCode : '';
      setSyncCfg({ ...saved, syncCode: resolvedCode, enabled: nextEnabled !== false });
      setSyncCodeInput(resolvedCode);
      return true;
    } catch (err) {
      showNotice('error', err.message);
      return false;
    }
  }

  async function handleSyncNow(silent = false, explicitCode = '') {
    if (syncingRef.current) return;
    if (!navigator.onLine) {
      if (!silent) showNotice('error', 'Sin internet. Tus cambios quedan guardados y se subirán solos al volver la señal.');
      return;
    }
    const code = String(
      explicitCode || syncCodeRef.current || (syncCfg.enabled !== false ? syncCfg.syncCode : '') || ''
    )
      .trim()
      .toUpperCase();
    if (code.length < 4) {
      if (!silent) showNotice('error', 'Ingresa el código único de la finca en Ajustes.');
      return;
    }
    syncingRef.current = true;
    if (!silent) setSyncing(true);
    try {
      const res = await api.syncNow(isLocalHostRef.current || appInfo.isLocalHost, code);
      const hadChanges = Boolean(res?.pulledCount > 0 || res?.pushedCount > 0 || res?.pulledSnapshot || res?.pushed);
      setPendingQueueCount(getOfflineQueue().length);
      if (hadChanges || !silent) {
        setSyncCfg((prev) => ({ ...prev, syncCode: code, enabled: true, lastSyncAt: res.lastSyncAt || new Date().toISOString() }));
      }
      if (!silent) {
        showNotice('success', 'Conectado y datos actualizados.');
      }
      if (hadChanges || !silent) {
        loadAll(desde, hasta, { silent: true });
      }
    } catch (err) {
      if (/inválido|incorrecto/i.test(err?.message || '')) {
        syncCodeRef.current = '';
        await api.saveSyncConfig({ syncCode: '', enabled: false }).catch(() => {});
        setSyncCfg({ syncCode: '', enabled: false, lastSyncAt: null });
        setSyncCodeInput('');
      }
      if (!silent) showNotice('error', err.message);
    } finally {
      syncingRef.current = false;
      if (!silent) setSyncing(false);
    }
  }

  async function handleDisablePin() {
    if (!currentPinInput) {
      showNotice('error', 'Ingresa tu contraseña actual para desactivarla.');
      return;
    }
    try {
      const res = await api.disablePin(currentPinInput);
      setCsrfToken(null);
      setAuthState({ lockEnabled: Boolean(res.lockEnabled), authenticated: true });
      setCurrentPinInput('');
      setNewPinInput('');
      setConfirmPinInput('');
      setShowSecurityModal(false);
      showNotice('success', 'Contraseña opcional desactivada. La app ahora entra directo.');
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Cerrar sesión localmente incluso si el token ya expiró
    } finally {
      setCsrfToken(null);
      setAuthState((prev) => ({ ...prev, authenticated: false }));
      setShowSecurityModal(false);
    }
  }

  async function handleToggleMobileAccess(nextEnabled) {
    try {
      const res = await api.setMobileAccess(nextEnabled);
      setAppInfo((prev) => ({ ...prev, mobileAccessEnabled: res.mobileAccessEnabled }));
      showNotice(
        'success',
        res.mobileAccessEnabled
          ? 'Acceso desde celular por Wi-Fi habilitado.'
          : 'Acceso desde celular por Wi-Fi pausado.'
      );
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleCopyUrl(url) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(''), 2200);
    } catch {
      showNotice('error', 'No se pudo copiar automáticamente. Copia la dirección manualmente.');
    }
  }

  async function handleInstallPwa() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => {});
    setDeferredInstallPrompt(null);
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
    const payload = {
      ...nuevaRec,
      kilos: Number(String(nuevaRec.kilos).replace(',', '.')),
      tarifa_kg: Number(String(nuevaRec.tarifa_kg).replace(',', '.')),
    };
    try {
      if (editRecId) {
        await api.updateRecoleccion(editRecId, payload);
        setEditRecId(null);
        showNotice('success', 'Recolección actualizada.');
      } else {
        await api.createRecoleccion(payload);
        showNotice('success', 'Recolección registrada correctamente.');
      }
      setNuevaRec((prev) => ({ ...prev, kilos: '', notas: '', pagado: false }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handlePagarRecoleccion(id) {
    if (payingRecId === id) return;
    setPayingRecId(id);
    // Actualización instantánea en pantalla mientras guarda en segundo plano
    setRecolecciones((prev) => prev.map((r) => (r.id === id ? { ...r, pagado: 1 } : r)));
    try {
      await api.pagarRecoleccion(id, { metodo: 'Efectivo', registrar_egreso: true });
      showNotice('success', 'Recolección marcada como pagada y anotada en gastos.');
      await loadAll(desde, hasta, { silent: true });
      scheduleAutoSync(500);
    } catch (err) {
      setRecolecciones((prev) => prev.map((r) => (r.id === id ? { ...r, pagado: 0 } : r)));
      showNotice('error', err.message);
    } finally {
      setPayingRecId(null);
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
      setNuevaVenta((prev) => ({
        ...prev,
        fecha: getLocalToday(),
        kilos: '',
        precio_kg: '',
        comprador: '',
        estado_pago: 'Pagado',
        registrar_ingreso: true,
        notas: '',
      }));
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
        showNotice('success', `${nuevoMov.tipo === 'ingreso' ? 'Entrada' : 'Salida'} guardada.`);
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
      const hoy = getLocalToday();
      setNuevoAbonoPago((prev) => ({
        ...prev,
        fecha_abono: hoy,
        beneficiario: '',
        concepto: '',
        monto_total: '',
        monto_abonado: '',
        proximo_abono: addDaysToDate(hoy, 7),
        registrar_egreso: true,
        notas: '',
      }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  async function handleSubmitCuota(e) {
    e.preventDefault();
    if (!cuotaModal) return;
    try {
      await api.abonarCuotaPago(cuotaModal.id, {
        monto_cuota: cuotaModal.monto_cuota,
        fecha_abono: cuotaModal.fecha_abono,
        proximo_abono: cuotaModal.proximo_abono,
        metodo_pago: cuotaModal.metodo_pago,
        registrar_egreso: cuotaModal.registrar_egreso,
      });
      setCuotaModal(null);
      showNotice('success', 'Cuota registrada y saldo actualizado.');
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
      const hoy = getLocalToday();
      setNuevoAbono((prev) => ({
        ...prev,
        fecha_abono: hoy,
        cantidad: '',
        costo: '',
        proximo_abono: addDaysToDate(hoy, prev.frecuencia_dias || 90),
        registrar_egreso: true,
        notas: '',
      }));
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  function requestDelete(fn, label, detail = '') {
    setConfirmDialog({ fn, label, detail });
  }

  async function executeConfirmedDelete() {
    if (!confirmDialog) return;
    const { fn, label } = confirmDialog;
    setConfirmDialog(null);
    try {
      await fn();
      showNotice('success', `${label} eliminado.`);
      loadAll();
    } catch (err) {
      showNotice('error', err.message);
    }
  }

  // --- PANTALLA DE ACCESO PAUSADO O SIN CONEXIÓN (MÓVIL WI-FI) ---
  if (accessBlockedMsg) {
    return (
      <div className={`login-screen ${appInfo.isDesktop ? 'is-desktop' : ''}`}>
        <DesktopTitlebar isDesktop={appInfo.isDesktop} />
        <div className="login-backdrop" aria-hidden="true" />
        <main className="login-split-card" style={{ maxWidth: 460, gridTemplateColumns: '1fr' }}>
          <section className="login-form-panel">
            <div className="login-form-body">
              <div className="login-form-header">
                <div className="login-status-badge">
                  <AlertTriangle size={13} />
                  <span>Conexión no disponible</span>
                </div>
                <h2>No se pudo conectar</h2>
                <p>{accessBlockedMsg}</p>
              </div>
              <button type="button" className="btn btn-primary btn-login-cta" onClick={initStartup}>
                <RefreshCw size={17} /> Reintentar conexión
              </button>
            </div>
            <footer className="login-footer">
              <span>Finca Cafetera · Gestión Agrícola</span>
              <span className="tabular">Versión {appInfo.version}</span>
            </footer>
          </section>
        </main>
      </div>
    );
  }

  // --- PANTALLA DE ACCESO (SOLO SI EL USUARIO ACTIVÓ CONTRASEÑA OPCIONAL EN AJUSTES) ---
  if (authState.lockEnabled && !authState.authenticated) {
    const isSetup = false;
    const pinLenOk = newPinInput.trim().length >= 4;
    const pinMatchOk = pinLenOk && newPinInput === confirmPinInput;

    return (
      <div className={`login-screen ${appInfo.isDesktop ? 'is-desktop' : ''}`}>
        <DesktopTitlebar isDesktop={appInfo.isDesktop} />
        <div className="login-backdrop" aria-hidden="true" />

        <main className="login-split-card">
          <section className="login-hero-panel">
            <div className="login-hero-brand">
              <div className="login-hero-logo-box">
                <img src={logoFinca} alt="Finca Cafetera" />
              </div>
              <div>
                <p className="login-hero-brand-title">Finca Cafetera</p>
                <p className="login-hero-brand-sub">Gestión Agrícola Profesional</p>
              </div>
            </div>

            <div className="login-hero-copy">
              <h1>Control total de su finca cafetera</h1>
              <p>
                Administre recolección en kilogramos y arrobas (@), liquidación de trabajadores,
                ventas, flujo de caja y fertilización de lotes de forma segura.
              </p>

              <div className="login-trust-list">
                <div className="login-trust-pill">
                  <ShieldCheck size={16} color="#86efac" />
                  <span>Guardado automáticamente en este equipo</span>
                </div>
                <div className="login-trust-pill">
                  <Smartphone size={16} color="#86efac" />
                  <span>Optimizado para PC, Android y iPhone</span>
                </div>
              </div>
            </div>
          </section>

          <section className="login-form-panel">
            <div className="login-form-body">
              <div className="login-form-header">
                <div className="login-status-badge">
                  <Lock size={13} />
                  <span>{isSetup ? 'Configuración inicial de seguridad' : 'Bóveda local protegida'}</span>
                </div>
                <h2>{isSetup ? 'Crea tu contraseña' : 'Acceso Protegido'}</h2>
                <p>
                  {isSetup
                    ? appInfo.isLocalHost === false
                      ? 'Por seguridad, la contraseña inicial debe crearse primero en el computador principal.'
                      : 'Define una contraseña para proteger los datos financieros y agrícolas en este equipo.'
                    : 'Ingresa tu contraseña de administrador para desbloquear los registros de la finca.'}
                </p>
              </div>

              {feedback.text && (
                <div className={`alert-banner ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}>
                  <span>{feedback.text}</span>
                </div>
              )}

              {isSetup ? (
                <form onSubmit={handleFirstTimeSetupPin} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
                  <div className="field">
                    <label htmlFor="setup-pwd">Nueva contraseña del sistema</label>
                    <div className="pwd-input-wrap">
                      <span className="pwd-lead-icon"><KeyRound size={18} /></span>
                      <input
                        id="setup-pwd"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={4}
                        autoFocus
                        autoComplete="new-password"
                        disabled={appInfo.isLocalHost === false}
                        value={newPinInput}
                        onChange={(e) => setNewPinInput(e.target.value)}
                        placeholder="Ej. 1234 o tu clave personal"
                      />
                      <button
                        type="button"
                        className="pwd-toggle-btn"
                        aria-label="Mostrar u ocultar contraseña"
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                    <span className={`pwd-hint ${pinLenOk ? 'valid' : ''}`}>
                      <CheckCircle2 size={14} /> Mínimo 4 caracteres
                    </span>
                  </div>

                  <div className="field">
                    <label htmlFor="setup-pwd-confirm">Confirmar contraseña</label>
                    <div className="pwd-input-wrap">
                      <span className="pwd-lead-icon"><Lock size={17} /></span>
                      <input
                        id="setup-pwd-confirm"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={4}
                        autoComplete="new-password"
                        disabled={appInfo.isLocalHost === false}
                        value={confirmPinInput}
                        onChange={(e) => setConfirmPinInput(e.target.value)}
                        placeholder="Repite la contraseña"
                      />
                    </div>
                    {confirmPinInput.length > 0 && (
                      <span className={`pwd-hint ${pinMatchOk ? 'valid' : ''}`}>
                        <CheckCircle2 size={14} />
                        {pinMatchOk ? 'Las contraseñas coinciden' : 'Aún no coinciden'}
                      </span>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary btn-login-cta"
                    disabled={appInfo.isLocalHost === false}
                  >
                    <ShieldCheck size={18} /> Guardar contraseña y entrar
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div className="field">
                    <label htmlFor="login-pwd">Contraseña del sistema</label>
                    <div className="pwd-input-wrap">
                      <span className="pwd-lead-icon"><KeyRound size={18} /></span>
                      <input
                        id="login-pwd"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoFocus
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Ingresa tu contraseña"
                      />
                      <button
                        type="button"
                        className="pwd-toggle-btn"
                        aria-label="Mostrar u ocultar contraseña"
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>

                  <button type="submit" className="btn btn-primary btn-login-cta">
                    <Unlock size={18} /> Desbloquear sistema
                  </button>
                </form>
              )}
            </div>

            <footer className="login-footer">
              <span>Finca Cafetera · Gestión Agrícola</span>
              <span className="tabular">Versión {appInfo.version} · Sin conexión a terceros</span>
            </footer>
          </section>
        </main>
      </div>
    );
  }

  const currentTabMeta = TABS.find((t) => t.id === activeTab) || TABS[0];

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
  const trabajadoresFiltrados = trabajadores.filter((t) => {
    const q = normalizeText(busquedaTrabajador);
    if (!q) return true;
    return normalizeText(`${t.nombre} ${t.telefono || ''}`).includes(q);
  });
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
      const key = (item.lote || '').trim().toLowerCase();
      const prev = acc[key];
      if (
        !prev ||
        item.fecha_abono > prev.fecha_abono ||
        (item.fecha_abono === prev.fecha_abono && Number(item.id) > Number(prev.id))
      ) {
        acc[key] = item;
      }
      return acc;
    }, {})
  );
  const recordatoriosAbono = ultimosPorLote
    .filter((a) => Number(a.dias_restantes) <= 7)
    .sort((a, b) => a.dias_restantes - b.dias_restantes);
  const tieneUrgente = recordatoriosAbono.some((a) => Number(a.dias_restantes) <= 0);

  return (
    <div className={`app-shell ${appInfo.isDesktop ? 'is-desktop' : ''} ${activeTab === 'resumen' ? 'is-resumen' : ''}`}>
      {/* CABECERA SUPERIOR NATIVA EN CELULAR (ANDROID / IPHONE) */}
      <header className="mobile-topbar">
        <div className="mobile-topbar-brand">
          <div className="mobile-topbar-logo">
            <img src={logoFinca} alt="Finca Cafetera" />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 className="mobile-topbar-title">{currentTabMeta.label}</h1>
            <p className="mobile-topbar-sub">Finca Cafetera · v{appInfo.version}</p>
          </div>
        </div>

        <div className="mobile-topbar-actions">
          <button
            type="button"
            className="mobile-icon-btn"
            title="Ajustes"
            aria-label="Abrir Ajustes"
            onClick={() => setActiveTab('ajustes')}
          >
            <Settings size={19} />
          </button>
        </div>
      </header>

      {/* BARRA LATERAL DE ESCRITORIO */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo-wrap">
            <img src={logoFinca} alt="Finca Cafetera" className="brand-logo-img" />
          </div>
          <div>
            <h1>Finca Cafetera</h1>
            <p>Gestión Agrícola</p>
          </div>
        </div>

        <nav className="nav-list" aria-label="Menú principal">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                aria-current={activeTab === t.id ? 'page' : undefined}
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
          <strong>Guardado en este PC</strong>
          <br />
          Versión {appInfo.version}
          <div className="sidebar-footer-actions">
            <button
              className="btn btn-secondary btn-sm"
              style={{ width: '100%' }}
              onClick={() => {
                refreshAppInfo();
                setShowMobileModal(true);
              }}
            >
              <Smartphone size={13} /> Descargar en celular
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

      {/* CONTENIDO PRINCIPAL */}
      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title-wrap">
            <div className="topbar-icon-badge" aria-hidden="true">
              {React.createElement(currentTabMeta.icon, { size: 22 })}
            </div>
            <div>
              <h2>{currentTabMeta.label}</h2>
              <p>{currentTabMeta.subtitle}</p>
            </div>
          </div>

          <div className="filter-pills">
            {activeTab === 'resumen' && (
              <>
                <div className="filter-pill">
                  <label htmlFor="filtro-desde">Desde</label>
                  <input
                    id="filtro-desde"
                    type="date"
                    value={desde}
                    onChange={(e) => {
                      setDesde(e.target.value);
                      loadAll(e.target.value, hasta);
                    }}
                  />
                </div>
                <div className="filter-pill">
                  <label htmlFor="filtro-hasta">Hasta</label>
                  <input
                    id="filtro-hasta"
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
              type="button"
              className={`status-pill desktop-only ${syncing ? 'syncing' : !isOnline ? 'offline' : ''}`}
              title="Toca para actualizar los datos ahora"
              onClick={() => handleSyncNow(false)}
            >
              {syncing ? (
                <RefreshCw size={14} className="fc-spin" />
              ) : isOnline ? (
                <Cloud size={14} />
              ) : (
                <WifiOff size={14} />
              )}
              <span>
                {syncing
                  ? 'Actualizando...'
                  : !isOnline
                  ? `Sin internet${pendingQueueCount > 0 ? ` (${pendingQueueCount})` : ''}`
                  : pendingQueueCount > 0
                  ? `${pendingQueueCount} por subir`
                  : 'Con internet'}
              </span>
            </button>

            <button
              type="button"
              className="avatar-btn desktop-only"
              title="Recargar datos y pantalla"
              onClick={() => {
                handleSyncNow(false);
                loadAll(desde, hasta, { silent: true });
              }}
            >
              <RefreshCw size={16} className={syncing ? 'fc-spin' : ''} />
            </button>

            <button
              type="button"
              className="topbar-action-pill desktop-only"
              title="Conectar Android o iPhone"
              onClick={() => {
                refreshAppInfo();
                setShowMobileModal(true);
              }}
            >
              <Smartphone size={16} color="#15803d" />
              <span>Celular</span>
            </button>

            <button
              type="button"
              className="avatar-btn desktop-only"
              title="Seguridad y bloqueo de sesión"
              onClick={() => setShowSecurityModal(true)}
            >
              {authState.lockEnabled ? <Lock size={17} color="#15803d" /> : <User size={18} />}
            </button>
          </div>
        </div>

        {feedback.text && (
          <div role="alert" className={`alert-banner ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}>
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

        {loading && !resumen ? (
          <div className="panel empty-state">Cargando datos de la finca...</div>
        ) : (
          <>
            {activeTab === 'resumen' && resumen && (
              <div className="resumen-screen">
                <div className="kpi-grid">
                  <div className="kpi-card kpi-mint">
                    <div className="kpi-header space-between">
                      <span>Café recogido</span>
                      <span className="kpi-icon-pill coffee"><Coffee size={18} /></span>
                    </div>
                    <div className="kpi-value">{formatKg(resumen.kpis.cafe_recogido_kg)}</div>
                    <div className="kpi-sub">
                      Por pagar: {formatCOP(resumen.kpis.nomina_pendiente)}
                    </div>
                  </div>

                  <div className="kpi-card kpi-sky">
                    <div className="kpi-header space-between">
                      <span>Café vendido</span>
                      <span className="kpi-icon-pill amber"><ShoppingBag size={18} /></span>
                    </div>
                    <div className="kpi-value">{formatKg(resumen.kpis.cafe_vendido_kg)}</div>
                    <div className="kpi-sub">Facturado: {formatCOP(resumen.kpis.ventas_total)}</div>
                  </div>

                  <div className="kpi-card kpi-emerald">
                    <div className="kpi-header space-between">
                      <span>Dinero ingresado</span>
                      <span className="kpi-icon-pill green"><TrendingUp size={18} /></span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--green-700)' }}>
                      {formatCOP(resumen.kpis.total_ingresos)}
                    </div>
                    <div className="kpi-sub">Entradas registradas</div>
                  </div>

                  <div className="kpi-card kpi-rose">
                    <div className="kpi-header space-between">
                      <span>Dinero salido</span>
                      <span className="kpi-icon-pill red"><TrendingDown size={18} /></span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--red-700)' }}>
                      {formatCOP(resumen.kpis.total_egresos)}
                    </div>
                    <div className="kpi-sub">Pagos, compras y gastos</div>
                  </div>

                  <div className="kpi-card kpi-hero">
                    <div className="kpi-header space-between">
                      <span>Saldo neto en caja</span>
                      <span className="kpi-icon-pill hero"><Landmark size={18} /></span>
                    </div>
                    <div className="kpi-value">{formatCOP(resumen.kpis.saldo_neto)}</div>
                    <div className="kpi-sub">Ingresos menos salidas</div>
                  </div>
                </div>

                {/* ACCIONES RÁPIDAS TÁCTILES EN CELULAR (STITCH MOBILE) */}
                <div className="mobile-quick-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setActiveTab('recoleccion')}
                  >
                    <Plus size={17} /> Registrar recolección
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setActiveTab('ventas')}
                  >
                    <Plus size={17} color="#15803d" /> Registrar venta
                  </button>
                </div>

                <div className="single-panel-row">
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
                        <table className="responsive-table">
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
                                <td data-label="Lote"><strong>{a.lote}</strong></td>
                                <td data-label="Última">{a.fecha_abono}</td>
                                <td data-label="Próxima"><strong>{a.proximo_abono}</strong></td>
                                <td data-label="Estado">
                                  <StatusBadge estado={a.estado} dias={a.dias_restantes} />
                                </td>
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
                            <span><strong>{v.modalidad}</strong> ({formatKg(v.kilos)})</span>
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
              </div>
            )}

            {activeTab === 'trabajadores' && (
              <>
                <div className="mobile-subtabs" role="tablist" aria-label="Secciones de cosecha">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className="mobile-subtab-btn"
                    onClick={() => setActiveTab('recoleccion')}
                  >
                    Recolección
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    className="mobile-subtab-btn active"
                    onClick={() => setActiveTab('trabajadores')}
                  >
                    Trabajadores
                  </button>
                </div>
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
                    <div className="form-grid form-grid-2">
                      <div className="field">
                        <label htmlFor="trab-nombre">Nombre completo</label>
                        <input
                          id="trab-nombre"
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
                        <label htmlFor="trab-tel">Teléfono / Celular</label>
                        <input
                          id="trab-tel"
                          type="tel"
                          value={nuevoTrabajador.telefono}
                          onChange={(e) =>
                            setNuevoTrabajador({ ...nuevoTrabajador, telefono: e.target.value })
                          }
                          placeholder="Ej. 312 456 7890"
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
                      <Users size={18} /> Equipo de trabajadores ({trabajadoresFiltrados.length})
                    </h3>
                    {trabajadores.length > 0 && (
                      <input
                        type="text"
                        aria-label="Buscar trabajador"
                        value={busquedaTrabajador}
                        onChange={(e) => setBusquedaTrabajador(e.target.value)}
                        placeholder="Buscar por nombre o teléfono..."
                      />
                    )}
                  </div>
                  {trabajadoresFiltrados.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-icon"><Users size={20} /></div>
                      <div>
                        {busquedaTrabajador
                          ? 'No se encontraron trabajadores con ese nombre.'
                          : 'No hay trabajadores activos registrados.'}
                      </div>
                      {busquedaTrabajador && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setBusquedaTrabajador('')}
                        >
                          Limpiar búsqueda
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Trabajador</th>
                            <th>Teléfono</th>
                            <th className="num">Café cogido</th>
                            <th className="num">Total ganado</th>
                            <th className="num">Pendiente por pagar</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {trabajadoresFiltrados.map((t) => (
                            <tr key={t.id}>
                              <td data-label="Trabajador"><strong>{t.nombre}</strong></td>
                              <td data-label="Teléfono">{t.telefono || '—'}</td>
                              <td data-label="Café cogido" className="num">{formatKg(t.total_kilos)}</td>
                              <td data-label="Total ganado" className="num">{formatCOP(t.total_ganado)}</td>
                              <td data-label="Pendiente" className="num">
                                <span className={`badge ${t.saldo_pendiente > 0 ? 'badge-amber' : 'badge-green'}`}>
                                  {formatCOP(t.saldo_pendiente)}
                                </span>
                              </td>
                              <td className="num actions-cell">
                                <div className="row-actions">
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setFiltroTrabajador(String(t.id));
                                      setActiveTab('recoleccion');
                                    }}
                                  >
                                    Ver cosecha
                                  </button>
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    title="Editar trabajador"
                                    onClick={() => {
                                      setEditTrabId(t.id);
                                      setNuevoTrabajador({
                                        nombre: t.nombre,
                                        telefono: t.telefono || '',
                                        tarifa_kg: t.tarifa_kg,
                                      });
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                  <button
                                    className="btn btn-danger-ghost"
                                    title="Eliminar trabajador"
                                    onClick={() =>
                                      requestDelete(
                                        () => api.deleteTrabajador(t.id),
                                        'Trabajador',
                                        `¿Deseas retirar a "${t.nombre}" de la lista activa?`
                                      )
                                    }
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                </div>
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
                <div className="mobile-subtabs" role="tablist" aria-label="Secciones de cosecha">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    className="mobile-subtab-btn active"
                    onClick={() => setActiveTab('recoleccion')}
                  >
                    Recolección
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className="mobile-subtab-btn"
                    onClick={() => setActiveTab('trabajadores')}
                  >
                    Trabajadores
                  </button>
                </div>
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      {editRecId ? <Pencil size={17} /> : <Plus size={18} />}
                      {editRecId ? 'Editar recolección' : 'Registrar café cogido'}
                    </h3>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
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
                            setNuevaRec((prev) => ({
                              ...prev,
                              fecha: getLocalToday(),
                              kilos: '',
                              notas: '',
                              pagado: false,
                            }));
                          }}
                        >
                          Cancelar
                        </button>
                      )}
                    </div>
                  </div>
                  {trabajadores.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-icon"><Users size={22} /></div>
                      <div><strong>Primero registra un trabajador</strong> para empezar a anotar la recolección.</div>
                      <button className="btn btn-primary btn-sm" onClick={() => setActiveTab('trabajadores')}>
                        <Plus size={14} /> Agregar primer trabajador
                      </button>
                    </div>
                  ) : (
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
                        <WorkerAutocomplete
                          workers={trabajadores}
                          value={nuevaRec.trabajador_id}
                          required
                          ariaLabel="Seleccionar trabajador"
                          placeholder="Escribe el nombre para buscar..."
                          onChange={(id, t) =>
                            setNuevaRec((prev) => ({
                              ...prev,
                              trabajador_id: id,
                              tarifa_kg: t ? t.tarifa_kg : prev.tarifa_kg,
                            }))
                          }
                        />
                      </div>
                      <div className="field">
                        <label>Lote / Sector</label>
                        <LoteAutocomplete
                          lotes={lotes}
                          value={nuevaRec.lote}
                          ariaLabel="Lote o sector de recolección"
                          placeholder="Ej. Lote El Mirador"
                          onChange={(val) => setNuevaRec((prev) => ({ ...prev, lote: val }))}
                        />
                      </div>
                      <div className="field">
                        <label>Kilos recogidos</label>
                        <input
                          type="number"
                          inputMode="decimal"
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
                          step="any"
                          inputMode="decimal"
                          required
                          placeholder="Ej. 900"
                          value={nuevaRec.tarifa_kg}
                          onChange={(e) => setNuevaRec({ ...nuevaRec, tarifa_kg: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Total a pagar</label>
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
                  )}
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">Historial de recolecciones ({recFiltradas.length})</h3>
                    <div className="header-autocomplete-box">
                      <WorkerAutocomplete
                        workers={trabajadores}
                        value={filtroTrabajador}
                        allowAllLabel="Todos los trabajadores"
                        ariaLabel="Filtrar recolecciones por trabajador"
                        placeholder="Filtrar por trabajador..."
                        onChange={(id) => setFiltroTrabajador(id)}
                      />
                    </div>
                  </div>
                  {recFiltradas.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-icon"><ClipboardList size={20} /></div>
                      <div>
                        {filtroTrabajador
                          ? 'No hay recolecciones para el trabajador seleccionado.'
                          : 'No hay recolecciones registradas todavía.'}
                      </div>
                      {filtroTrabajador && (
                        <button className="btn btn-secondary btn-sm" onClick={() => setFiltroTrabajador('')}>
                          Limpiar filtro
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>Trabajador</th>
                            <th>Lote</th>
                            <th className="num">Kilos</th>
                            <th className="num">Total a pagar</th>
                            <th>Estado</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recFiltradas.map((r) => (
                            <tr key={r.id}>
                              <td data-label="Fecha">{r.fecha}</td>
                              <td data-label="Trabajador"><strong>{r.trabajador_nombre}</strong></td>
                              <td data-label="Lote">{r.lote}</td>
                              <td data-label="Kilos" className="num">{formatKg(r.kilos)}</td>
                              <td data-label="Total a pagar" className="num">
                                <strong>{formatCOP(r.total_pagar)}</strong>
                              </td>
                              <td data-label="Estado">
                                {r.pagado ? (
                                  <span className="badge badge-green">Pagado</span>
                                ) : (
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    disabled={payingRecId === r.id}
                                    onClick={() => handlePagarRecoleccion(r.id)}
                                  >
                                    {payingRecId === r.id && <RefreshCw size={13} className="fc-spin" />}
                                    {payingRecId === r.id ? 'Guardando...' : 'Marcar pagado'}
                                  </button>
                                )}
                              </td>
                              <td className="num actions-cell">
                                <div className="row-actions">
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    title="Editar recolección"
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
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                  <button
                                    className="btn btn-danger-ghost"
                                    title="Eliminar registro"
                                    onClick={() =>
                                      requestDelete(
                                        () => api.deleteRecoleccion(r.id),
                                        'Registro de recolección',
                                        `¿Eliminar la recolección de ${r.trabajador_nombre} (${r.kilos} kg)?`
                                      )
                                    }
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                </div>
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
                          setNuevaVenta((prev) => ({
                            ...prev,
                            fecha: getLocalToday(),
                            kilos: '',
                            precio_kg: '',
                            comprador: '',
                            estado_pago: 'Pagado',
                            registrar_ingreso: true,
                          }));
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
                          inputMode="decimal"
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
                        <label>Estado del pago</label>
                        <select
                          value={nuevaVenta.estado_pago}
                          onChange={(e) => setNuevaVenta({ ...nuevaVenta, estado_pago: e.target.value })}
                        >
                          <option value="Pagado">Pagado</option>
                          <option value="Pendiente">Pendiente por cobrar</option>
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
                    <h3 className="panel-title">Historial de ventas ({ventasFiltradas.length})</h3>
                    <input
                      type="text"
                      aria-label="Buscar ventas"
                      value={busquedaVenta}
                      onChange={(e) => setBusquedaVenta(e.target.value)}
                      placeholder="Buscar por tipo, comprador..."
                    />
                  </div>
                  {ventasFiltradas.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-icon"><ShoppingBag size={20} /></div>
                      <div>
                        {busquedaVenta
                          ? 'Sin coincidencias para tu búsqueda.'
                          : 'No hay ventas registradas aún.'}
                      </div>
                      {busquedaVenta && (
                        <button className="btn btn-secondary btn-sm" onClick={() => setBusquedaVenta('')}>
                          Limpiar búsqueda
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>Tipo</th>
                            <th className="num">Kilos</th>
                            <th className="num">Total</th>
                            <th>Cómo se vendió</th>
                            <th>Pago</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ventasFiltradas.map((v) => (
                            <tr key={v.id}>
                              <td data-label="Fecha">{v.fecha}</td>
                              <td data-label="Tipo"><strong>{v.tipo_cafe}</strong></td>
                              <td data-label="Kilos" className="num">{formatKg(v.kilos)}</td>
                              <td data-label="Total" className="num"><strong>{formatCOP(v.total)}</strong></td>
                              <td data-label="Cómo se vendió">
                                <div>
                                  <span className="badge badge-coffee">{v.modalidad}</span>
                                  {v.comprador && (
                                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                                      {v.comprador}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td data-label="Pago">{v.metodo_pago}</td>
                              <td className="num actions-cell">
                                <div className="row-actions">
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    title="Editar venta"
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
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                  <button
                                    className="btn btn-danger-ghost"
                                    title="Eliminar venta"
                                    onClick={() =>
                                      requestDelete(
                                        () => api.deleteVenta(v.id),
                                        'Venta',
                                        `¿Eliminar la venta de ${v.kilos} kg (${formatCOP(v.total)})?`
                                      )
                                    }
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                </div>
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

            {activeTab === 'dinero' && (
              <>
                <div className="mobile-subtabs" role="tablist" aria-label="Secciones de caja">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    className="mobile-subtab-btn active"
                    onClick={() => setActiveTab('dinero')}
                  >
                    Movimientos de caja
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className="mobile-subtab-btn"
                    onClick={() => setActiveTab('transacciones')}
                  >
                    Historial
                  </button>
                </div>
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">
                      {editMovId ? <Pencil size={17} /> : <Plus size={18} />}
                      {editMovId ? 'Editar movimiento' : 'Registrar entrada o salida'}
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
                          <option value="egreso">Salida (Pago / Compra / Gasto)</option>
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
                          placeholder="Ej. Compra fertilizante o pago flete"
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
                      <div className="field">
                        <label>Persona o tienda (opcional)</label>
                        <input
                          type="text"
                          value={nuevoMov.tercero}
                          onChange={(e) => setNuevoMov({ ...nuevoMov, tercero: e.target.value })}
                          placeholder="Ej. Agroinsumos o nombre"
                        />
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
                    <h3 className="panel-title">Movimientos de caja ({movFiltrados.length})</h3>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {['todos', 'ingreso', 'egreso'].map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={`btn btn-sm ${filtroMov === f ? 'btn-filter-active' : 'btn-filter-idle'}`}
                          onClick={() => setFiltroMov(f)}
                        >
                          {f === 'todos' ? 'Todos' : f === 'ingreso' ? 'Entradas' : 'Salidas'}
                        </button>
                      ))}
                    </div>
                  </div>
                  {movFiltrados.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-icon"><Wallet size={20} /></div>
                      <div>
                        {filtroMov !== 'todos'
                          ? 'No hay movimientos de este tipo.'
                          : 'No hay movimientos de dinero registrados aún.'}
                      </div>
                      {filtroMov !== 'todos' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => setFiltroMov('todos')}>
                          Ver todos
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>Tipo</th>
                            <th>Categoría</th>
                            <th>Concepto</th>
                            <th>Método</th>
                            <th className="num">Monto</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {movFiltrados.map((m) => (
                            <tr key={m.id}>
                              <td data-label="Fecha">{m.fecha}</td>
                              <td data-label="Tipo">
                                <span className={`badge ${m.tipo === 'ingreso' ? 'badge-green' : 'badge-red'}`}>
                                  {m.tipo === 'ingreso' ? 'Entrada' : 'Salida'}
                                </span>
                              </td>
                              <td data-label="Categoría">{m.categoria}</td>
                              <td data-label="Concepto" className="wrap"><strong>{m.concepto}</strong></td>
                              <td data-label="Método">{m.metodo}</td>
                              <td
                                data-label="Monto"
                                className="num"
                                style={{
                                  color: m.tipo === 'ingreso' ? 'var(--green-700)' : 'var(--red-700)',
                                  fontWeight: 700,
                                }}
                              >
                                {m.tipo === 'ingreso' ? '+' : '-'}{formatCOP(m.monto)}
                              </td>
                              <td className="num actions-cell">
                                <div className="row-actions">
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    title="Editar movimiento"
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
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                  <button
                                    className="btn btn-danger-ghost"
                                    title="Eliminar movimiento"
                                    onClick={() =>
                                      requestDelete(
                                        () => api.deleteMovimiento(m.id),
                                        'Movimiento',
                                        `¿Eliminar "${m.concepto}" por ${formatCOP(m.monto)}?`
                                      )
                                    }
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                </div>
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

            {activeTab === 'transacciones' && (
              <>
                <div className="mobile-subtabs" role="tablist" aria-label="Secciones de caja">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className="mobile-subtab-btn"
                    onClick={() => setActiveTab('dinero')}
                  >
                    Movimientos de caja
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    className="mobile-subtab-btn active"
                    onClick={() => setActiveTab('transacciones')}
                  >
                    Historial
                  </button>
                </div>
                <div className="kpi-grid kpi-grid-4">
                  <div className="kpi-card">
                    <div className="kpi-header space-between">
                      <span>Transacciones</span>
                      <span className="kpi-icon-pill coffee"><ArrowLeftRight size={16} /></span>
                    </div>
                    <div className="kpi-value">{txFiltradas.length}</div>
                    <div className="kpi-sub">Registros según filtros</div>
                  </div>
                  <div className="kpi-card kpi-emerald">
                    <div className="kpi-header space-between">
                      <span>Total entradas</span>
                      <span className="kpi-icon-pill green"><Wallet size={16} /></span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--green-700)' }}>
                      +{formatCOP(txEntradas)}
                    </div>
                    <div className="kpi-sub">Ingresos del listado</div>
                  </div>
                  <div className="kpi-card kpi-rose">
                    <div className="kpi-header space-between">
                      <span>Total salidas</span>
                      <span className="kpi-icon-pill red"><Wallet size={16} /></span>
                    </div>
                    <div className="kpi-value" style={{ color: 'var(--red-700)' }}>
                      -{formatCOP(txSalidas)}
                    </div>
                    <div className="kpi-sub">Salidas del listado</div>
                  </div>
                  <div className="kpi-card kpi-hero">
                    <div className="kpi-header space-between">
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
                        <option value="egreso">Solo salidas</option>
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
                    <div className="empty-state">
                      <div className="empty-icon"><ArrowLeftRight size={20} /></div>
                      <div>No hay transacciones que coincidan con los filtros.</div>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>Tipo</th>
                            <th>Origen / Categoría</th>
                            <th>Concepto</th>
                            <th>Persona o tienda</th>
                            <th>Método</th>
                            <th className="num">Monto</th>
                          </tr>
                        </thead>
                        <tbody>
                          {txFiltradas.map((m) => (
                            <tr key={m.id}>
                              <td data-label="Fecha">{m.fecha}</td>
                              <td data-label="Tipo">
                                <span className={`badge ${m.tipo === 'ingreso' ? 'badge-green' : 'badge-red'}`}>
                                  {m.tipo === 'ingreso' ? 'Entrada' : 'Salida'}
                                </span>
                              </td>
                              <td data-label="Categoría">
                                <strong>{m.categoria}</strong>
                              </td>
                              <td data-label="Concepto" className="wrap">{m.concepto}</td>
                              <td data-label="Persona o tienda">{m.tercero || '—'}</td>
                              <td data-label="Método">{m.metodo}</td>
                              <td
                                data-label="Monto"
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
                <div className="mobile-subtabs" role="tablist" aria-label="Abonos y ajustes">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    className="mobile-subtab-btn active"
                    onClick={() => setActiveTab('abonados')}
                  >
                    Abonos y lotes
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className="mobile-subtab-btn"
                    onClick={() => setActiveTab('ajustes')}
                  >
                    Ajustes
                  </button>
                </div>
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
                          const hoy = getLocalToday();
                          setEditAbonoLoteId(null);
                          setNuevoAbono({
                            lote: '',
                            fecha_abono: hoy,
                            producto: 'NPK 17-6-18-2',
                            cantidad: '',
                            costo: '',
                            frecuencia_dias: 90,
                            proximo_abono: addDaysToDate(hoy, 90),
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
                        <LoteAutocomplete
                          lotes={lotes}
                          value={nuevoAbono.lote}
                          required
                          ariaLabel="Lote o sector de las matas"
                          placeholder="Ej. Lote El Mirador"
                          onChange={(val) => setNuevoAbono((prev) => ({ ...prev, lote: val }))}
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
                      <div className="field field-span-2">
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
                    <div className="empty-state">
                      <div className="empty-icon"><Sprout size={20} /></div>
                      <div>No hay fertilizaciones registradas aún.</div>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Lote / Sector</th>
                            <th>Fecha abonado</th>
                            <th>Abono y cantidad</th>
                            <th>Próximo abonado</th>
                            <th>Estado</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {abonados.map((a) => (
                            <tr key={a.id}>
                              <td data-label="Lote / Sector"><strong>{a.lote}</strong></td>
                              <td data-label="Fecha abonado">{a.fecha_abono}</td>
                              <td data-label="Fertilizante" className="wrap">
                                <div>
                                  <strong>{a.producto}</strong>
                                  {(a.cantidad || a.costo > 0) && (
                                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                      {a.cantidad} {a.costo > 0 ? `· ${formatCOP(a.costo)}` : ''}
                                    </div>
                                  )}
                                  {a.notas && (
                                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                                      {a.notas}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td data-label="Próximo abonado"><strong>{a.proximo_abono}</strong></td>
                              <td data-label="Estado">
                                <StatusBadge estado={a.estado} dias={a.dias_restantes} />
                              </td>
                              <td className="num actions-cell">
                                <div className="row-actions">
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      const hoy = getLocalToday();
                                      setEditAbonoLoteId(null);
                                      setNuevoAbono({
                                        ...nuevoAbono,
                                        lote: a.lote,
                                        fecha_abono: hoy,
                                        producto: a.producto,
                                        cantidad: a.cantidad || '',
                                        costo: '',
                                        frecuencia_dias: a.frecuencia_dias || 90,
                                        proximo_abono: addDaysToDate(hoy, a.frecuencia_dias || 90),
                                        registrar_egreso: true,
                                        notas: '',
                                      });
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                  >
                                    <RefreshCw size={13} /> Abonar hoy
                                  </button>
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    title="Editar fertilización"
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
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                  <button
                                    className="btn btn-danger-ghost"
                                    title="Eliminar fertilización"
                                    onClick={() =>
                                      requestDelete(
                                        () => api.deleteAbonado(a.id),
                                        'Fertilización',
                                        `¿Eliminar el registro de abonado de "${a.lote}"?`
                                      )
                                    }
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                </div>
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

            {activeTab === 'ajustes' && (
              <>
                <div className="mobile-subtabs" role="tablist" aria-label="Abonos y ajustes">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    className="mobile-subtab-btn"
                    onClick={() => setActiveTab('abonados')}
                  >
                    Abonos y lotes
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    className="mobile-subtab-btn active"
                    onClick={() => setActiveTab('ajustes')}
                  >
                    Ajustes
                  </button>
                </div>

                <div className="settings-grid">
                  {/* 1. Sincronización PC ↔ Celular (Supabase Cifrado y Comprimido) */}
                  <div className="panel" style={{ marginBottom: 0 }}>
                    <div className="panel-header">
                      <h3 className="panel-title">
                        <Cloud size={17} /> Conectar PC y celular
                      </h3>
                      <span className={`badge ${isOnline ? 'badge-green' : 'badge-amber'}`}>
                        {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
                        {isOnline ? 'En línea' : 'Sin internet'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
                      <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                        Los cambios se guardan en ambos equipos y se actualizan solos en tiempo real.
                        Sin internet quedan guardados y se suben automáticamente al abrir la app.
                      </p>

                      {syncCfg.syncCode && !editingSyncCode ? (
                        <>
                          <div className="sync-code-box">
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 700, color: '#102820' }}>
                                PC y celular conectados
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                Última actualización:{' '}
                                <strong>
                                  {syncCfg.lastSyncAt
                                    ? new Date(syncCfg.lastSyncAt).toLocaleString('es-CO')
                                    : 'En curso'}
                                </strong>
                              </div>
                            </div>
                            <span className="badge badge-green">Activo</span>
                          </div>

                          {pendingQueueCount > 0 && (
                            <span className="badge badge-amber" style={{ width: 'fit-content' }}>
                              {pendingQueueCount} cambio(s) pendiente(s) por subir
                            </span>
                          )}

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => {
                                setSyncCodeInput(syncCfg.syncCode || '');
                                setEditingSyncCode(true);
                              }}
                            >
                              <Pencil size={15} /> Modificar
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-ghost"
                              style={{ border: '1px solid rgba(180, 67, 55, 0.25)', borderRadius: 12, padding: '0 16px' }}
                              onClick={async () => {
                                try {
                                  if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
                                  syncCodeRef.current = '';
                                  await api.saveSyncConfig({ syncCode: '', enabled: false, lastSyncAt: null });
                                  setSyncCfg({ syncCode: '', enabled: false, lastSyncAt: null });
                                  setSyncCodeInput('');
                                  setEditingSyncCode(false);
                                  showNotice('success', 'Conexión eliminada.');
                                } catch (err) {
                                  showNotice('error', err.message);
                                }
                              }}
                            >
                              <Trash2 size={15} /> Eliminar
                            </button>
                          </div>

                          {appInfo.isDesktop ? (
                            <div style={{ marginTop: 6, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text)', marginBottom: 8 }}>
                                Celulares conectados ({connectedDevices.length})
                              </div>
                              {connectedDevices.length === 0 ? (
                                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                                  Aún no se ha conectado ningún celular con este código.
                                </div>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {connectedDevices.map((dev) => {
                                    const minsAgo = dev.lastSeen
                                      ? Math.max(0, Math.round((Date.now() - new Date(dev.lastSeen).getTime()) / 60000))
                                      : 999;
                                    const onlineNow = minsAgo <= 2;
                                    return (
                                      <div
                                        key={dev.deviceId}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          gap: 8,
                                          padding: '8px 11px',
                                          borderRadius: 11,
                                          background: 'var(--surface-alt)',
                                          border: '1px solid var(--border)',
                                          fontSize: 13,
                                        }}
                                      >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                          <Smartphone size={15} color="#4C6444" />
                                          <div>
                                            <div style={{ fontWeight: 600 }}>{dev.deviceName || 'Celular'}</div>
                                            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                              {onlineNow ? 'En línea ahora' : `Hace ${minsAgo} min`}
                                            </div>
                                          </div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                          <span className={`badge ${onlineNow ? 'badge-green' : 'badge-coffee'}`}>
                                            {onlineNow ? 'En línea' : 'Inactivo'}
                                          </span>
                                          <button
                                            type="button"
                                            className="btn btn-danger-ghost btn-sm"
                                            title="Quitar celular de la lista"
                                            onClick={async () => {
                                              try {
                                                const r = await api.removeSyncDevice(dev.deviceId);
                                                setConnectedDevices(r.devices || []);
                                              } catch {
                                                // Ignore
                                              }
                                            }}
                                          >
                                            <Trash2 size={14} />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="field" style={{ marginTop: 6 }}>
                              <label htmlFor="device-name-input">Nombre de este celular (visible en el PC)</label>
                              <div style={{ display: 'flex', gap: 8 }}>
                                <input
                                  id="device-name-input"
                                  type="text"
                                  value={deviceNameInput}
                                  onChange={(e) => setDeviceNameInput(e.target.value)}
                                  placeholder="Ej. Celular de Carlos"
                                />
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  onClick={() => {
                                    const name = (deviceNameInput || 'Celular').trim().slice(0, 60);
                                    saveLocalSyncConfig({ deviceName: name });
                                    resetHeartbeatCache();
                                    scheduleAutoSync(200);
                                    showNotice('success', 'Nombre guardado.');
                                  }}
                                >
                                  Guardar
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="field">
                            <label htmlFor="sync-code-input">Código único de acceso a la base de datos</label>
                            <input
                              id="sync-code-input"
                              type="text"
                              autoComplete="off"
                              spellCheck={false}
                              value={syncCodeInput}
                              onChange={(e) => setSyncCodeInput(e.target.value.toUpperCase())}
                              placeholder="Ingresa el código único de tu finca"
                            />
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            <button
                              type="button"
                              className="btn btn-primary"
                              disabled={syncing}
                              onClick={async () => {
                                const targetCode = syncCodeInput.trim().toUpperCase();
                                const ok = await handleSaveSyncConfig(true);
                                if (ok) {
                                  setEditingSyncCode(false);
                                  await handleSyncNow(false, targetCode);
                                }
                              }}
                            >
                              <Check size={15} /> {syncing ? 'Verificando...' : 'Conectar'}
                            </button>
                            {syncCfg.syncCode && (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => {
                                  setSyncCodeInput(syncCfg.syncCode || '');
                                  setEditingSyncCode(false);
                                }}
                              >
                                Cancelar
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 2. Descarga para Celular (QR) */}
                  <div className="panel" style={{ marginBottom: 0 }}>
                    <div className="panel-header">
                      <h3 className="panel-title">
                        <Smartphone size={17} /> Descargar app en el celular
                      </h3>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                      <ApkQrCode url={APK_GITHUB_URL} size={172} />
                      <div className="mobile-guide-card" style={{ width: '100%' }}>
                        <div><strong>Cómo descargar:</strong></div>
                        <div>1. Escanea el código QR con la cámara de tu celular.</div>
                        <div>2. Toca <strong>Descargar</strong>.</div>
                        <div>3. Abre el archivo y pulsa <strong>Instalar</strong>.</div>
                      </div>
                    </div>
                  </div>

                  {/* 4. Actualizaciones y Versión */}
                  <div className="panel" style={{ marginBottom: 0 }}>
                    <div className="panel-header">
                      <h3 className="panel-title">
                        <RefreshCw size={17} /> Actualizaciones y sistema
                      </h3>
                      <span className="badge badge-green">v{appInfo.version}</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                        La aplicación abre directamente sin pedir contraseña. Tus datos se guardan
                        en este equipo y se conservan automáticamente en cada actualización.
                      </p>
                      {appInfo.isDesktop ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={async () => {
                              try {
                                const res = await api.checkUpdates();
                                if (res?.message) showNotice('success', res.message);
                              } catch (err) {
                                showNotice('error', err.message);
                              }
                            }}
                          >
                            <RefreshCw size={15} /> Buscar actualizaciones de PC
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => handleCopyUrl(PC_GITHUB_RELEASES_URL)}
                          >
                            {copiedUrl === PC_GITHUB_RELEASES_URL ? <Check size={15} color="#4C6444" /> : <Download size={15} />}
                            {copiedUrl === PC_GITHUB_RELEASES_URL ? 'Enlace de PC copiado' : 'Copiar enlace para descargar en PC'}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            window.open(APK_GITHUB_URL, '_blank', 'noopener,noreferrer');
                            showNotice('success', 'Descargando la última versión de la app para celular.');
                          }}
                        >
                          <Download size={15} /> Buscar actualización del celular
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </main>

      {/* BARRA DE NAVEGACIÓN INFERIOR EN CELULAR (5 PESTAÑAS, SAFE-AREA ANDROID & IPHONE) */}
      <nav className="mobile-nav" aria-label="Navegación principal móvil">
        {MOBILE_PRIMARY_TABS.map((t) => {
          const Icon = t.icon;
          const isActive = t.match.includes(activeTab);
          return (
            <button
              key={t.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              className={`mobile-nav-btn ${isActive ? 'active' : ''}`}
              onClick={() => {
                setActiveTab(t.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              <Icon size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* MODAL DE SEGURIDAD Y BLOQUEO DE SESIÓN */}
      {showSecurityModal && (
        <div className="modal-backdrop" onClick={() => setShowSecurityModal(false)}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="security-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="security-modal-title">
                <ShieldCheck size={18} /> Seguridad de acceso
              </h3>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Cerrar"
                onClick={() => setShowSecurityModal(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="mobile-guide-card">
                <strong>Guardado local activo:</strong> Todos tus registros se guardan automáticamente en este computador.
              </div>

              {appInfo.isLocalHost ? (
                <form onSubmit={handleUpdatePinModal} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {authState.lockEnabled && (
                    <div className="field">
                      <label htmlFor="sec-current-pwd">Contraseña actual</label>
                      <div className="pwd-input-wrap">
                        <span className="pwd-lead-icon"><Lock size={16} /></span>
                        <input
                          id="sec-current-pwd"
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete="current-password"
                          value={currentPinInput}
                          onChange={(e) => setCurrentPinInput(e.target.value)}
                          placeholder="Ingresa tu contraseña actual"
                        />
                        <button
                          type="button"
                          className="pwd-toggle-btn"
                          aria-label="Mostrar u ocultar contraseña"
                          onClick={() => setShowPassword((v) => !v)}
                        >
                          {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="sec-new-pwd">
                      {authState.lockEnabled ? 'Nueva contraseña' : 'Crear contraseña de acceso'}
                    </label>
                    <div className="pwd-input-wrap">
                      <span className="pwd-lead-icon"><KeyRound size={17} /></span>
                      <input
                        id="sec-new-pwd"
                        type={showPassword ? 'text' : 'password'}
                        minLength={4}
                        required
                        autoComplete="new-password"
                        value={newPinInput}
                        onChange={(e) => setNewPinInput(e.target.value)}
                        placeholder="Mínimo 4 caracteres"
                      />
                      {!authState.lockEnabled && (
                        <button
                          type="button"
                          className="pwd-toggle-btn"
                          aria-label="Mostrar u ocultar contraseña"
                          onClick={() => setShowPassword((v) => !v)}
                        >
                          {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="sec-confirm-pwd">Confirmar contraseña</label>
                    <div className="pwd-input-wrap">
                      <span className="pwd-lead-icon"><CheckCircle2 size={16} /></span>
                      <input
                        id="sec-confirm-pwd"
                        type={showPassword ? 'text' : 'password'}
                        minLength={4}
                        required
                        autoComplete="new-password"
                        value={confirmPinInput}
                        onChange={(e) => setConfirmPinInput(e.target.value)}
                        placeholder="Repite la contraseña"
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    {authState.lockEnabled && (
                      <>
                        <button type="button" className="btn btn-secondary" onClick={handleDisablePin}>
                          <Unlock size={15} /> Desactivar clave
                        </button>
                        <button type="button" className="btn btn-secondary" onClick={handleLogout}>
                          <LogOut size={15} /> Bloquear sesión
                        </button>
                      </>
                    )}
                    <button type="submit" className="btn btn-primary">
                      <Lock size={15} /> {authState.lockEnabled ? 'Actualizar clave' : 'Activar clave'}
                    </button>
                  </div>
                </form>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="mobile-guide-card">
                    Por seguridad, el cambio de contraseña solo puede realizarse desde el computador principal.
                  </div>
                  {authState.lockEnabled && (
                    <button type="button" className="btn btn-primary" onClick={handleLogout}>
                      <LogOut size={16} /> Bloquear sesión en este celular
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE CONEXIÓN E INSTALACIÓN EN CELULAR (ANDROID & IPHONE) */}
      {showMobileModal && (
        <div className="modal-backdrop" onClick={() => setShowMobileModal(false)}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="mobile-modal-title">
                <Smartphone size={18} /> Usar en Celular (Android y iPhone)
              </h3>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Cerrar"
                onClick={() => setShowMobileModal(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ alignItems: 'center' }}>
              <ApkQrCode url={APK_GITHUB_URL} size={220} />

              <div className="mobile-guide-card" style={{ width: '100%' }}>
                <div><strong>Cómo descargar:</strong></div>
                <div style={{ marginTop: 6 }}>1. Escanea este código QR con la cámara de tu celular.</div>
                <div style={{ marginTop: 4 }}>2. Toca <strong>Descargar</strong>.</div>
                <div style={{ marginTop: 4 }}>3. Abre el archivo y pulsa <strong>Instalar</strong>.</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL PARA ABONAR CUOTA INCREMENTAL */}
      {cuotaModal && (
        <div className="modal-backdrop" onClick={() => setCuotaModal(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 440 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cuota-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="cuota-modal-title">
                <Plus size={18} /> Abonar cuota
              </h3>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Cerrar"
                onClick={() => setCuotaModal(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="mobile-guide-card">
                <strong>{cuotaModal.beneficiario}</strong> — {cuotaModal.concepto}
                <div style={{ marginTop: 4 }}>
                  Saldo pendiente actual: <strong>{formatCOP(cuotaModal.saldo_pendiente)}</strong>
                </div>
              </div>
              <form onSubmit={handleSubmitCuota} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="field">
                  <label htmlFor="cuota-monto">Valor de la cuota ($)</label>
                  <input
                    id="cuota-monto"
                    type="number"
                    min="1"
                    max={cuotaModal.saldo_pendiente}
                    required
                    value={cuotaModal.monto_cuota}
                    onChange={(e) => setCuotaModal({ ...cuotaModal, monto_cuota: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cuota-fecha">Fecha del pago</label>
                  <input
                    id="cuota-fecha"
                    type="date"
                    required
                    value={cuotaModal.fecha_abono}
                    onChange={(e) => setCuotaModal({ ...cuotaModal, fecha_abono: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cuota-proxima">Próximo pago</label>
                  <input
                    id="cuota-proxima"
                    type="date"
                    required
                    value={cuotaModal.proximo_abono}
                    onChange={(e) => setCuotaModal({ ...cuotaModal, proximo_abono: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cuota-metodo">Método de pago</label>
                  <select
                    id="cuota-metodo"
                    value={cuotaModal.metodo_pago}
                    onChange={(e) => setCuotaModal({ ...cuotaModal, metodo_pago: e.target.value })}
                  >
                    {METODOS_PAGO.map((m) => <option key={m}>{m}</option>)}
                  </select>
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={cuotaModal.registrar_egreso}
                    onChange={(e) => setCuotaModal({ ...cuotaModal, registrar_egreso: e.target.checked })}
                  />
                  Registrar salida en Caja automáticamente
                </label>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setCuotaModal(null)}>
                    Cancelar
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Guardar cuota
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMACIÓN ANTES DE ELIMINAR */}
      {confirmDialog && (
        <div className="modal-backdrop" onClick={() => setConfirmDialog(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 420 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="confirm-modal-title">
                <AlertTriangle size={18} /> Confirmar eliminación
              </h3>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Cerrar"
                onClick={() => setConfirmDialog(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
                {confirmDialog.detail || `¿Estás seguro de eliminar este registro (${confirmDialog.label})?`}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setConfirmDialog(null)}>
                  Cancelar
                </button>
                <button type="button" className="btn btn-danger" onClick={executeConfirmedDelete}>
                  <Trash2 size={15} /> Eliminar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
