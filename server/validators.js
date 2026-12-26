const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function cleanText(value, { required = false, max = 160, field = 'campo' } = {}) {
  const str = typeof value === 'string' ? value.trim() : '';
  if (required && !str) {
    throw new ValidationError(`El campo "${field}" es obligatorio.`);
  }
  if (str.length > max) {
    throw new ValidationError(`El campo "${field}" supera el máximo de ${max} caracteres.`);
  }
  return str;
}

function positiveNumber(value, { field = 'valor', allowZero = false, max = 1_000_000_000 } = {}) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new ValidationError(`El campo "${field}" debe ser un número válido.`);
  }
  if (allowZero ? num < 0 : num <= 0) {
    throw new ValidationError(
      `El campo "${field}" debe ser ${allowZero ? 'mayor o igual a 0' : 'mayor que 0'}.`
    );
  }
  if (num > max) {
    throw new ValidationError(`El campo "${field}" excede el límite permitido.`);
  }
  return num;
}

function positiveIntId(value, field = 'id') {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new ValidationError(`Identificador "${field}" inválido.`);
  }
  return num;
}

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

module.exports = {
  DATE_RE,
  isValidDate,
  cleanText,
  positiveNumber,
  positiveIntId,
  ValidationError,
};
