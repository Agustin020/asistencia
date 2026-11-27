// Catálogo fijo de permisos. Los roles se arman combinando estos códigos.
export const PERMISOS = {
  'asistencia.ver': 'Ver la planilla de asistencia',
  'asistencia.marcar': 'Marcar entrada y salida del personal',
  'asistencia.corregir': 'Corregir o anular horarios ya marcados',
  'reportes.exportar': 'Copiar resumen y exportar CSV',
  'turnos.ver': 'Ver la plantilla de horarios',
  'turnos.gestionar': 'Crear y editar turnos y asignar personal',
  'personal.ver': 'Ver el padrón de personal',
  'personal.gestionar': 'Alta, baja y modificación de personal',
  'usuarios.gestionar': 'Alta, baja y modificación de usuarios',
  'roles.gestionar': 'Alta, baja y modificación de roles y permisos',
  'auditoria.ver': 'Ver el registro de actividad',
  'invitados.ver': 'Ver invitados, panel de ingresos e historial de escaneos',
  'invitados.gestionar': 'Alta, baja y edición de invitados, importación, QR y ajustes',
  'puerta.escanear': 'Escanear QR y registrar ingresos en la puerta',
  'clientes.gestionar': 'Administrar clientes (sólo administradores generales)',
};

// Permisos que sólo tienen sentido para administradores generales: a un usuario de un cliente se le quitan siempre.
export const SOLO_PLATAFORMA = ['roles.gestionar', 'clientes.gestionar'];

export const TODOS = Object.keys(PERMISOS);

// Roles que se crean la primera vez que arranca el sistema.
export const ROLES_INICIALES = [
  {
    nombre: 'Jefe',
    descripcion: 'Gestiona personal, horarios, usuarios y asistencia',
    permisos: TODOS.filter((p) => !['roles.gestionar', 'clientes.gestionar'].includes(p)),
  },
  {
    nombre: 'Supervisor',
    descripcion: 'Marca entradas y salidas en la puerta',
    permisos: ['asistencia.ver', 'asistencia.marcar', 'reportes.exportar', 'turnos.ver', 'personal.ver'],
  },
  {
    nombre: 'Operador de puerta',
    descripcion: 'Escanea los QR de los invitados en la puerta',
    permisos: ['puerta.escanear'],
  },
];
