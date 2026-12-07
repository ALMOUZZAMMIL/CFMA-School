'use strict';
// Server-side data access rules. Every route that loads a class, student or teaching
// assignment goes through these checks, so changing an id in a URL never exposes data.
const db = require('./db');
const positions = require('./positions');
const teacherAccess = require('./teacher-access');

const STAFF = ['admin', 'teacher'];

function assignment(id) {
  return db.get().prepare(`SELECT ta.*, c.name AS class_name, c.level, c.section_id, c.year_id,
      s.name_en AS subject_en, s.name_fr AS subject_fr, u.full_name AS teacher_name
    FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    JOIN users u ON u.id = ta.teacher_id WHERE ta.id = ?`).get(id);
}

// Can this user record sessions / progress for this teaching assignment (need 'full'), or look
// at it (need 'view')? The teacher of the assignment, or a position holder for teaching hours
// (limited to their section's classes where the position has a section). A teacher may change
// their own records only while the administration allows it (Settings, src/teacher-access.js).
function canManageAssignment(user, a, need = 'full') {
  if (!a || !user) return false;
  if (positions.can(user, 'teaching', need) && positions.sectionAllows(user, a.section_id)) return true;
  return user.role === 'teacher' && a.teacher_id === user.id && (need === 'view' || teacherAccess.teacherWrites());
}

// A teacher's own assignment that they may look at but not change, because the administration
// has paused teacher changes (Settings).
function teacherReadOnly(user, a) {
  return !!a && !!user && user.role === 'teacher' && a.teacher_id === user.id && !canManageAssignment(user, a, 'full');
}

const classSection = (classId) => (db.get().prepare('SELECT section_id FROM classes WHERE id = ?').get(classId) || {}).section_id;

// Can this user take attendance for this class? Admins, or teachers who teach the class.
function canTakeAttendance(user, classId, need = 'full') {
  if (!user) return false;
  if (positions.can(user, 'attendance', need) && positions.sectionAllows(user, classSection(classId))) return true;
  if (user.role !== 'teacher') return false;
  // Class lists are student information: only classes of the current school year.
  return !!db.get().prepare(`SELECT 1 FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id
    JOIN academic_years y ON y.id = c.year_id AND y.is_current = 1
    WHERE ta.teacher_id = ? AND ta.class_id = ? LIMIT 1`).get(user.id, classId);
}

// Student ids this user is allowed to view.
function visibleStudentIds(user) {
  if (!user) return [];
  if (user.role === 'parent') {
    return db.get().prepare('SELECT student_id FROM guardians WHERE parent_user_id = ?').all(user.id).map((r) => r.student_id);
  }
  if (user.role === 'student') {
    const s = db.get().prepare('SELECT id FROM students WHERE user_id = ?').get(user.id);
    return s ? [s.id] : [];
  }
  return null; // staff: decided per class below
}

function canViewStudent(user, studentId) {
  if (!user) return false;
  if (positions.can(user, 'students', 'view')) {
    const limit = positions.sectionLimit(user);
    if (limit === null) return true;
    if (db.get().prepare(`SELECT 1 FROM enrollments e JOIN classes c ON c.id = e.class_id
      JOIN academic_years y ON y.id = c.year_id AND y.is_current = 1 WHERE e.student_id = ? AND c.section_id = ? LIMIT 1`).get(studentId, limit)) return true;
  }
  if (user.role === 'parent' || user.role === 'student') return visibleStudentIds(user).includes(studentId);
  if (user.role === 'teacher') {
    // Only students in a class the teacher teaches in the current school year.
    return !!db.get().prepare(`SELECT 1 FROM enrollments e JOIN teaching_assignments ta ON ta.class_id = e.class_id
      JOIN classes c ON c.id = e.class_id JOIN academic_years y ON y.id = c.year_id AND y.is_current = 1
      WHERE e.student_id = ? AND ta.teacher_id = ? LIMIT 1`).get(studentId, user.id);
  }
  return false; // bursar has no access to academic records
}

function studentClass(studentId, yearId) {
  return db.get().prepare(`SELECT c.* FROM enrollments e JOIN classes c ON c.id = e.class_id
    WHERE e.student_id = ? AND c.year_id = ? LIMIT 1`).get(studentId, yearId);
}

function teacherAssignments(teacherId, yearId) {
  return db.get().prepare(`SELECT ta.*, c.name AS class_name, c.level, c.section_id, s.name_en AS subject_en, s.name_fr AS subject_fr
    FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    WHERE ta.teacher_id = ? AND c.year_id = ? ORDER BY c.name, s.name_en`).all(teacherId, yearId);
}

module.exports = { STAFF, assignment, canManageAssignment, teacherReadOnly, canTakeAttendance, visibleStudentIds, canViewStudent, studentClass, teacherAssignments };
