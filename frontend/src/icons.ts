const base = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

export const ICON = {
  anchor: `<svg ${base}><circle cx="12" cy="5" r="2.2"/><path d="M12 7.2V21M5 13H2.8c.5 4.2 3.6 7.2 9.2 8 5.6-.8 8.7-3.8 9.2-8H19M8.5 10h7"/></svg>`,
  coin: `<svg ${base}><circle cx="12" cy="12" r="8.7"/><path d="M12 6.7v10.6M9.2 9.6h5.6M9.2 14.4h5.6"/><circle cx="12" cy="12" r="10" opacity=".25"/></svg>`,
  clock: `<svg ${base}><circle cx="12" cy="12" r="8.7"/><path d="M12 7.2V12l3.1 2"/></svg>`,
  fish: `<svg ${base}><path d="M3.2 12c3.4-4.2 7.8-5.1 11.6-2.8L20.8 5v14l-6-4.2C11 16.9 6.6 16 3.2 12Z"/><circle cx="8.5" cy="11" r=".85" fill="currentColor" stroke="none"/><path d="M13.6 9.5c1 .8 1.4 1.6 1.4 2.5s-.4 1.7-1.4 2.5"/></svg>`,
  shop: `<svg ${base}><path d="M5 9h14l-1 11H6L5 9Z"/><path d="M8.5 9V7a3.5 3.5 0 0 1 7 0v2"/><path d="M9 13h6"/></svg>`,
  trophy: `<svg ${base}><path d="M7.5 4h9v4.8a4.5 4.5 0 0 1-9 0V4Z"/><path d="M7.5 6H4.2v1.8a3 3 0 0 0 3 3h.8M16.5 6h3.3v1.8a3 3 0 0 1-3 3h-.8M12 13.3V18M8.2 20h7.6M9.5 18h5"/></svg>`,
  logout: `<svg ${base}><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M14 8l4 4-4 4M18 12H8"/></svg>`,
  arrowRight: `<svg ${base}><path d="M4.5 12h15M13 5.5l6.5 6.5-6.5 6.5"/></svg>`,
  arrowLeft: `<svg ${base}><path d="M19.5 12h-15M11 5.5 4.5 12l6.5 6.5"/></svg>`,
  lock: `<svg ${base}><rect x="5" y="10" width="14" height="10" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10M12 14v2.5"/></svg>`,
  users: `<svg ${base}><circle cx="9" cy="8" r="3.1"/><path d="M3 20c.3-3.6 2.5-5.6 6-5.6s5.7 2 6 5.6"/><path d="M16 5.5a3 3 0 0 1 0 5.8M17 14.8c2.3.4 3.7 2.1 4 4.7"/></svg>`,
  chat: `<svg ${base}><path d="M4 5.5h16v11H9l-4.5 3v-3H4v-11Z"/><path d="M8 10h.01M12 10h.01M16 10h.01" stroke-width="2.6"/></svg>`,
  close: `<svg ${base}><path d="m6 6 12 12M18 6 6 18"/></svg>`,
  waves: `<svg ${base}><path d="M2.5 8.2c2.4 0 2.4-1.7 4.8-1.7s2.4 1.7 4.7 1.7S14.4 6.5 16.8 6.5s2.4 1.7 4.7 1.7M2.5 13c2.4 0 2.4-1.7 4.8-1.7s2.4 1.7 4.7 1.7 2.4-1.7 4.8-1.7 2.4 1.7 4.7 1.7M2.5 17.8c2.4 0 2.4-1.7 4.8-1.7s2.4 1.7 4.7 1.7 2.4-1.7 4.8-1.7 2.4 1.7 4.7 1.7"/></svg>`,
  sparkles: `<svg ${base}><path d="m12 3 1.6 4.6L18 9.2l-4.4 1.6L12 15.4l-1.6-4.6L6 9.2l4.4-1.6L12 3ZM18.7 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2ZM5.2 14.5l.6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6.6-1.8Z"/></svg>`,
  crown: `<svg ${base}><path d="m3.5 7.5 4.8 4.2L12 5l3.7 6.7 4.8-4.2-1.6 11H5.1l-1.6-11Z"/><path d="M5.1 18.5h13.8"/></svg>`,
  send: `<svg ${base}><path d="m21 3-7.3 18-3.9-7.8L2 9.3 21 3Z"/><path d="M9.8 13.2 21 3"/></svg>`,
  check: `<svg ${base}><path d="m4.5 12.5 4.6 4.6L19.5 6.5"/></svg>`,
  menu: `<svg ${base}><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
  compass: `<svg ${base}><circle cx="12" cy="12" r="9"/><path d="m15.7 8.3-2.2 5.2-5.2 2.2 2.2-5.2 5.2-2.2Z"/></svg>`,
  shield: `<svg ${base}><path d="M12 3 4.8 6v5.3c0 4.3 2.8 7.7 7.2 9.7 4.4-2 7.2-5.4 7.2-9.7V6L12 3Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/></svg>`,
  volumeOff: `<svg ${base}><path d="M4 9.5h3.1L11 6v12l-3.9-3.5H4v-5ZM15.5 9.2l5 5.6M20.5 9.2l-5 5.6"/></svg>`,
  volumeOn: `<svg ${base}><path d="M4 9.5h3.1L11 6v12l-3.9-3.5H4v-5Z"/><path d="M14.6 8.6a4.8 4.8 0 0 1 0 6.8M17.4 6a8.5 8.5 0 0 1 0 12"/></svg>`,
  gamepad: `<svg ${base}><rect x="2.8" y="7" width="18.4" height="10.5" rx="4.5"/><path d="M7.5 10.5v3.5M5.8 12.2h3.5"/><circle cx="15.4" cy="11.2" r=".85" fill="currentColor" stroke="none"/><circle cx="17.6" cy="13.2" r=".85" fill="currentColor" stroke="none"/></svg>`,
} as const;

export type IconName = keyof typeof ICON;

export function icon(name: IconName, className = ''): string {
  return `<span class="icon ${className}" data-icon-name="${name}">${ICON[name]}</span>`;
}
