/** PostgreSQL for one person, in the memory of a phone. */
export const SETTINGS = {
  max_connections: '5',
  shared_buffers: '16MB',
  wal_level: 'minimal',
  max_wal_senders: '0',
  wal_recycle: 'off',
  wal_init_zero: 'off',
  // The files are always copied to the disk of the browser all together: no page is half-written.
  full_page_writes: 'off',
};

/** The same settings, for who starts it. */
export const START_PARAMS = Object.entries(SETTINGS).flatMap(([name, value]) => [
  '-c',
  `${name}=${value}`,
]);
