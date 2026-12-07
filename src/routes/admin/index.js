'use strict';
// Administrator configuration: school structure, users, students, teaching assignments,
// timetables, access requests and settings. Every route here requires the admin role on the
// server: the guard below runs first, and each section file repeats it as a safety net.
const express = require('express');
const auth = require('../../auth');

const r = express.Router();
r.use('/admin', require('./shared').adminGuard);

r.get('/admin', (req, res) => res.render('admin/index', { title: req.t('admin.title'), appVersion: require('../../../package.json').version }));

// Same order as before the split, so route matching is unchanged.
r.use(require('./structure'));
r.use(require('./users'));
r.use(require('./students'));
r.use(require('./timetable'));
r.use(require('./teachers'));
r.use(require('./staff'));
r.use(require('./requests'));
r.use(require('./settings'));
r.use(require('./scanner'));
r.use(require('./updates'));

module.exports = r;
