'use strict';
// Navigation for the signed-in portal, per role. Every entry mirrors a route the role can
// already open (the routes check permissions themselves): this file only decides what is
// shown, never what is allowed.

// key: translation key; icon: symbol in public/icons.svg; match: path prefixes that mark the item active.
const ITEMS = {
  home: { href: '/', key: 'nav.dashboard', icon: 'home', match: [] },
  teaching: { href: '/teaching', key: 'nav.teaching', icon: 'clock', match: ['/teaching', '/sessions'] },
  attendance: { href: '/attendance', key: 'nav.attendance', icon: 'attendance', match: ['/attendance'] },
  progress: { href: '/progress', key: 'nav.progress', icon: 'progress', match: ['/progress'] },
  plans: { href: '/plans', key: 'nav.plans', icon: 'book', match: ['/plans'], count: 'planRequests' },
  timetable: { href: '/timetable', key: 'nav.timetable', icon: 'calendar', match: ['/timetable'] },
  calendar: { href: '/calendar', key: 'nav.calendar', icon: 'flag', match: ['/calendar'] },
  adminTimetable: { href: '/admin/timetable', key: 'nav.timetable', icon: 'calendar', match: ['/admin/timetable'] },
  teachers: { href: '/admin/teachers', key: 'teachers.title', icon: 'users', match: ['/admin/teachers'] },
  staff: { href: '/admin/staff', key: 'staff.title', icon: 'user', match: ['/admin/staff'] },
  scanner: { href: '/admin/scanner/calendar', key: 'nav.scanner', icon: 'fingerprint', match: ['/admin/scanner'] },
  myScans: { href: '/my-scans', key: 'nav.myScans', icon: 'fingerprint', match: ['/my-scans'] },
  reports: { href: '/reports/hours', key: 'nav.reports', icon: 'chart', match: ['/reports'] },
  myRecord: { href: '/me', key: 'nav.myRecord', icon: 'file', match: ['/me', '/students'] },
  announcements: { href: '/announcements', key: 'nav.announcements', icon: 'megaphone', match: ['/announcements'] },
  notifications: { href: '/notifications', key: 'nav.notifications', icon: 'bell', match: ['/notifications'], count: 'unread' },
  students: { href: '/admin/students', key: 'admin.students', icon: 'users', match: ['/admin/students', '/admin/guardians', '/students'] },
  accounts: { href: '/admin/users', key: 'admin.users', icon: 'user', match: ['/admin/users'] },
  requests: { href: '/admin/requests', key: 'nav.requests', icon: 'inbox', match: ['/admin/requests'], count: 'requests' },
  structure: { href: '/admin/structure', key: 'nav.structure', icon: 'structure', match: ['/admin/structure'] },
  settings: { href: '/admin/settings', key: 'admin.settings', icon: 'settings', match: ['/admin/settings'] },
  outbox: { href: '/admin/outbox', key: 'outbox.title', icon: 'send', match: ['/admin/outbox'] },
  audit: { href: '/admin/audit', key: 'nav.audit', icon: 'history', match: ['/admin/audit'] },
  updates: { href: '/admin/updates', key: 'updates.title', icon: 'download', match: ['/admin/updates'] },
};

// Sidebar groups per role (group title key, or null for the ungrouped top entries).
const MENUS = {
  admin: [
    [null, ['home']],
    ['nav.groupTeaching', ['teaching', 'teachers', 'scanner', 'attendance', 'progress', 'plans', 'adminTimetable', 'calendar', 'reports']],
    ['nav.groupPeople', ['staff', 'students', 'accounts', 'announcements', 'requests']],
    ['nav.groupSchool', ['structure', 'settings', 'updates', 'outbox', 'audit']],
  ],
  teacher: [[null, ['home', 'teaching', 'myScans', 'attendance', 'progress', 'plans', 'timetable', 'calendar', 'reports', 'announcements']]],
  parent: [[null, ['home', 'timetable', 'calendar', 'announcements', 'notifications']]],
  student: [[null, ['home', 'myRecord', 'timetable', 'calendar', 'announcements']]],
  bursar: [[null, ['home', 'calendar']]],
};

// Area of the portal behind each entry (see positions.js). An entry with an area shows only to
// someone whose position opens that area; teachers keep their own entries (their classes).
const AREA_OF = {
  teaching: 'teaching', scanner: 'scanner', attendance: 'attendance', progress: 'plans', plans: 'plans',
  adminTimetable: 'timetable', teachers: 'timetable', staff: 'accounts', reports: 'reports', students: 'students', accounts: 'accounts',
  requests: 'requests', structure: 'structure', settings: 'settings', outbox: 'announcements', audit: 'audit',
};
// Administration entries that a teacher or the bursar with a position gets in an extra group.
const POSITION_EXTRA = ['teachers', 'staff', 'scanner', 'adminTimetable', 'students', 'accounts', 'requests', 'structure', 'settings', 'audit'];

// Bottom tab bar on phones (at most four entries; 'more' opens the full menu).
const TABS = {
  teacher: ['home', 'attendance', 'progress', 'more'],
  parent: ['home', 'timetable', 'announcements', 'notifications'],
  student: ['home', 'myRecord', 'timetable', 'announcements'],
};

// The "+" button in the header: shortcuts to the forms each role uses most.
const QUICK_ADD = {
  admin: [
    { href: '/admin/students#add-student', key: 'admin.addStudent', icon: 'users', area: 'students' },
    { href: '/admin/students/import', key: 'students.importButton', icon: 'users', area: 'students' },
    { href: '/admin/teachers#add-teacher', key: 'teachers.add', icon: 'user', area: 'timetable' },
    { href: '/admin/staff#add-staff', key: 'staff.add', icon: 'user', area: 'accounts' },
    { href: '/admin/users#add-user', key: 'admin.addUser', icon: 'user', area: 'accounts' },
    { href: '/announcements/new', key: 'announcements.new', icon: 'megaphone', area: 'announcements' },
  ],
  teacher: [
    { href: '/teaching', key: 'teaching.recordSession', icon: 'clock' },
    { href: '/attendance', key: 'attendance.take', icon: 'attendance' },
  ],
};

// The bell in the header: where it leads and which counter it shows.
const BELL = {
  admin: { href: '/admin/requests', key: 'nav.requests', count: 'requests' },
  parent: { href: '/notifications', key: 'nav.notifications', count: 'unread' },
};

function isActive(item, path) {
  if (item.href === '/') return path === '/';
  return item.match.some((p) => path === p || path.startsWith(`${p}/`));
}

// Entries only a technical manager sees (see migration 11).
const TECHNICAL = ['updates'];

function build(userOrRole, path, counts = {}) {
  const user = typeof userOrRole === 'string' ? { role: userOrRole, is_technical: userOrRole === 'admin' ? 0 : 0 } : userOrRole;
  const role = user.role;
  const positions = require('./positions');
  const technical = role === 'admin' && !!user.is_technical;
  const allowed = (k) => {
    if (TECHNICAL.includes(k)) return technical;
    if (role !== 'admin' || !AREA_OF[k]) return true;
    return positions.can(user, AREA_OF[k], 'view');
  };
  const menu = (MENUS[role] || []).map(([title, keys]) => [title, keys]);
  // A teacher or bursar who holds a position: the administration pages of that position.
  if (role !== 'admin' && positions.positionOf(user)) {
    const own = new Set(menu.flatMap(([, keys]) => keys));
    const extra = POSITION_EXTRA.filter((k) => !own.has(k) && positions.can(user, AREA_OF[k], 'view'));
    if (role === 'bursar') for (const k of ['teaching', 'reports', 'announcements']) if (!own.has(k) && positions.can(user, AREA_OF[k] || k, 'view')) extra.push(k);
    if (extra.length) menu.push(['nav.groupAdministration', extra]);
  }
  const groups = menu.map(([title, keys]) => ({
    title,
    items: keys.filter(allowed).map((k) => {
      const it = ITEMS[k];
      return { id: k, href: it.href, key: it.key, icon: it.icon, active: isActive(it, path), count: it.count ? counts[it.count] || 0 : 0 };
    }),
  })).filter((g) => g.items.length);
  const all = groups.flatMap((g) => g.items);
  const tabs = (TABS[role] || []).map((k) => (k === 'more' ? { id: 'more', href: '#menu', key: 'nav.more', icon: 'menu', active: false, count: 0 } : all.find((i) => i.id === k)));
  const bell = BELL[role] && (role !== 'admin' || positions.can(user, 'requests', 'full')) ? { ...BELL[role], count: counts[BELL[role].count] || 0 } : null;
  return { groups, tabs, quickAdd: (QUICK_ADD[role] || []).filter((q) => !q.area || positions.can(user, q.area, 'full')), bell };
}

module.exports = { build, ITEMS, MENUS, TABS, QUICK_ADD, BELL, AREA_OF };
